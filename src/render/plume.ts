import * as THREE from "three/webgpu";
import { fxMaterial, toFx } from "./fx";
import {
  Fn,
  If,
  Loop,
  abs,
  cameraPosition,
  exp2,
  float,
  floor,
  fract,
  interleavedGradientNoise,
  inverseSqrt,
  length,
  max,
  min,
  mix,
  modelWorldMatrixInverse,
  normalize,
  positionGeometry,
  pow,
  screenCoordinate,
  sin,
  smoothstep,
  sqrt,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import { strongly } from "./vivid";
import type { Exhaust } from "../vessel/catalog";
import type { EngineSound } from "../vessel/sound";

type Node = any;

/**
 * A rocket exhaust plume: a short ray march through an analytic jet inside a proxy cylinder.
 *
 * The jet: a hot potential core from the nozzle exit, then a mixing layer that spreads (fast in
 * thin air, the plume balloons in vacuum); centreline strength (1 + (x/core)⁴)^-¼. In air, a
 * mismatched exhaust pressure makes a train of shock diamonds spaced ≈ 1.3·D·√(M²−1), fading
 * downstream, and the jet boundary necks in and out with them. The mixing layer is ragged with
 * eddies that ride downstream and grow with the jet (a few octaves of warped sines in jet-scaled
 * coordinates, so they stay the same size on screen whether the plume is 10 m or 500 m wide).
 * Colour runs along a three-stop temperature ramp per propellant:
 * kerolox orange-yellow, its cooler fringe broken into dark soot patches;
 * methalox blue and violet with pink diamonds;
 * hydrolox nearly clear, violet-blue streaks with bright white diamonds;
 * hypergolic a smooth salmon-pink;
 * solid a blinding white-yellow core in a billowing, sparkling (burning aluminium) envelope.
 * Per-kind features are left out of the shader graph entirely for kinds that don't use them.
 * Local frame: nozzle exit at the origin, plume along −Y.
 */
type RGB = [number, number, number];
interface Look {
  cool: RGB;
  mid: RGB;
  hot: RGB; // temperature ramp
  bright: number;
  tcore: number;
  diamonds: number;
  soot: number; // patchy dark breakup of the cooler outer flame
  turb: number; // eddy raggedness of the boundary
  streak: number; // lengthwise striations
  sparkle: number; // burning particles
  throat: number; // glow right at the nozzle exit
  flicker: number; // whole-plume brightness flutter
}
const LOOKS: Record<Exhaust, Look> = {
  kerolox: {
    cool: [0.75, 0.14, 0.01],
    mid: [1.0, 0.42, 0.05],
    hot: [1.0, 0.8, 0.45],
    bright: 0.5,
    tcore: 1,
    diamonds: 1.3,
    soot: 0.75,
    turb: 0.3,
    streak: 0,
    sparkle: 0,
    throat: 0.5,
    flicker: 0.06,
  },
  hydrolox: {
    cool: [0.22, 0.1, 0.65],
    mid: [0.42, 0.42, 1.0],
    hot: [0.88, 0.9, 1.0],
    bright: 0.3,
    tcore: 0.8,
    diamonds: 1.8,
    soot: 0,
    turb: 0.1,
    streak: 0.45,
    sparkle: 0,
    throat: 1.4,
    flicker: 0.02,
  },
  methalox: {
    cool: [0.3, 0.1, 0.5],
    mid: [0.5, 0.36, 0.95],
    hot: [1.0, 0.78, 0.8],
    bright: 0.36,
    tcore: 0.9,
    diamonds: 1.7,
    soot: 0.1,
    turb: 0.16,
    streak: 0.35,
    sparkle: 0,
    throat: 1.1,
    flicker: 0.03,
  },
  hypergolic: {
    cool: [0.6, 0.12, 0.22],
    mid: [1.0, 0.42, 0.36],
    hot: [1.0, 0.82, 0.72],
    bright: 0.42,
    tcore: 0.85,
    diamonds: 0.5,
    soot: 0.15,
    turb: 0.16,
    streak: 0.25,
    sparkle: 0,
    throat: 0.6,
    flicker: 0.03,
  },
  solid: {
    cool: [0.85, 0.32, 0.06],
    mid: [1.0, 0.72, 0.36],
    hot: [1.0, 0.97, 0.9],
    bright: 1.25,
    tcore: 1.3,
    diamonds: 0.25,
    soot: 0.35,
    turb: 0.45,
    streak: 0,
    sparkle: 1,
    throat: 0.3,
    flicker: 0.1,
  },
  jet: {
    cool: [0.16, 0.12, 0.3],
    mid: [0.5, 0.3, 0.3],
    hot: [0.9, 0.7, 0.6],
    bright: 0.05,
    tcore: 0.7,
    diamonds: 0.2,
    soot: 0,
    turb: 0.12,
    streak: 0.2,
    sparkle: 0,
    throat: 1.6,
    flicker: 0.02,
  }, // hardly a flame: a glow in the pipe
};
const v3 = (c: RGB) => vec3(c[0], c[1], c[2]);
/** How many times longer than the jet it stands for a plume is drawn. */
const OPENS = 1.5;
/** Vacuum plumes fill the screen: march fewer steps as the air thins. */
const vacSteps = (base: number, vac: number) =>
  Math.max(6, Math.round(base * (1 - 0.4 * vac)));

/** The biggest that burns: where it ends, and what it sounds like if its engine says. */
export interface Burning {
  y: number;
  R: number;
  kind: Exhaust;
  sound?: EngineSound;
}
export class Plume {
  readonly mesh: THREE.Mesh;
  private readonly uR = uniform(0.5); // nozzle exit radius, m
  private readonly uL = uniform(10); // plume length, m
  private readonly uW = uniform(3); // bounding radius, m
  private readonly uCore = uniform(4); // potential core length, m
  private readonly uNear = uniform(0.08); // spread rate in the core region
  private readonly uFar = uniform(0.2); // spread rate past the core
  private readonly uSpacing = uniform(3); // shock cell spacing, m
  private readonly uShock = uniform(0); // shock diamond strength
  private readonly uBright = uniform(1);
  private readonly uFlow = uniform(0); // eddy convection phase (wrapped seconds × rate)
  private readonly uSteps = uniform(Q().plumeSteps, "int");
  private readonly seed = Math.random() * 100;

  /**
   * The jet for what it does to things (smoke, chutes): how long it is, how wide at its far end, how long its core, m. It is
   * drawn OPENS times as long.
   */
  length = 10;
  endRadius = 3;
  core = 4;
  /** Its spread rates near and past the core. */
  get spreadNear() {
    return this.uNear.value;
  }
  get spreadFar() {
    return this.uFar.value;
  }

  constructor(readonly kind: Exhaust = "kerolox") {
    const look = LOOKS[kind];
    const geo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, false).translate(
      0,
      -0.5,
      0,
    );
    const mat = fxMaterial(
      new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide }),
      "add",
    );
    const size = vec3(this.uW, this.uL, this.uW);
    mat.positionNode = positionGeometry.mul(size);
    const pLocal: Node = varying(positionGeometry.mul(size));
    const seed = this.seed;

    mat.colorNode = Fn(() => {
      const ro: Node = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const rd: Node = normalize(pLocal.sub(ro));
      // Ray against the bounding cylinder (radius W around Y) and the slab −L ≤ y ≤ 0.
      const a = rd.x.mul(rd.x).add(rd.z.mul(rd.z)).max(1e-6);
      const b = ro.x.mul(rd.x).add(ro.z.mul(rd.z));
      const c = ro.x.mul(ro.x).add(ro.z.mul(ro.z)).sub(this.uW.mul(this.uW));
      const disc = max(b.mul(b).sub(a.mul(c)), 0);
      const sq = sqrt(disc);
      const tc0 = b.negate().sub(sq).div(a);
      const tc1 = b.negate().add(sq).div(a);
      const ty0 = float(0).sub(ro.y).div(rd.y);
      const ty1 = this.uL.negate().sub(ro.y).div(rd.y);
      const t0 = max(max(tc0, min(ty0, ty1)), 0);
      const t1 = min(tc1, max(ty0, ty1));
      const acc = vec3(0).toVar();
      const diam = vec3(0).toVar();
      If(t1.greaterThan(t0), () => {
        const dt = t1.sub(t0).div(float(this.uSteps));
        const jit = interleavedGradientNoise(screenCoordinate.xy);
        // Beyond this many jet radii nothing shows (even where eddies pull the edge out): skip the sample.
        const reach = 1.5 / ((1 - look.turb) * 0.95);
        Loop(this.uSteps, ({ i }: { i: Node }) => {
          const p = ro.add(rd.mul(t0.add(dt.mul(float(i).add(jit)))));
          const x = max(p.y.negate(), 0);
          const rr = length(p.xz);
          // Jet width: core region, then the far mixing layer.
          const w0 = this.uR
            .add(this.uNear.mul(min(x, this.uCore)))
            .add(this.uFar.mul(max(x.sub(this.uCore), 0)));
          const body = () => {
            // Shock cells: position within the current cell, and how strongly they neck the jet here.
            const cells = x.div(this.uSpacing).sub(0.55);
            const behind = fract(cells);
            const cellFade = smoothstep(-0.2, 0.05, cells)
              .mul(exp2(x.div(this.uSpacing.mul(4.5)).negate()))
              .mul(this.uShock);
            // In air the boundary necks in at each Mach disk and bulges between.
            const w = w0.mul(
              abs(behind.sub(0.5)).mul(4).sub(1).mul(cellFade).mul(0.05).add(1),
            );
            const xc = x.div(this.uCore);
            const xc2 = xc.mul(xc);
            const centre = inverseSqrt(sqrt(xc2.mul(xc2).add(1))); // (1 + (x/core)⁴)^-¼
            // Eddies: warped sines in jet-scaled coordinates, convected downstream.
            const sc = w0.mul(0.8);
            const u = vec3(
              p.x.div(sc),
              x.div(sc).sub(this.uFlow.div(sc.add(1))),
              p.z.div(sc),
            );
            const n1 = sin(
              u.x.mul(1.3).add(u.y.mul(0.9)).add(u.z.mul(0.4)).add(seed),
            );
            const n2 = sin(
              u.z
                .mul(2.3)
                .sub(u.x.mul(0.6))
                .sub(u.y.mul(2.1))
                .add(n1.mul(1.5))
                .add(seed * 0.37),
            );
            // A third, finer octave only where the edge is ragged enough to show it.
            const n: Node =
              look.turb > 0.25
                ? n1
                    .mul(0.5)
                    .add(n2.mul(0.3))
                    .add(
                      sin(
                        u.x
                          .mul(2.9)
                          .sub(u.z.mul(3.3))
                          .add(u.y.mul(1.7))
                          .add(n2.mul(1.3))
                          .add(seed * 0.71),
                      ).mul(0.2),
                    )
                : n1.mul(0.55).add(n2.mul(0.45));
            const rag = min(xc, 1).mul(0.6).add(0.4);
            const q = rr.div(w).mul(n.mul(look.turb).mul(rag).add(1));
            // Fade out smoothly over the last ~45% of the length (the march box ends at L), and at the box radius.
            const tail = smoothstep(this.uL, this.uL.mul(0.55), x).mul(
              smoothstep(this.uW, this.uW.mul(0.8), rr),
            );
            let dens: Node = centre.mul(exp2(q.mul(q).mul(-2.2))).mul(tail);
            let hot: Node = float(0);
            if (look.throat > 0) {
              hot = hot.add(
                exp2(x.div(this.uR.mul(0.7)).negate())
                  .mul(smoothstep(this.uR.mul(1.05), this.uR.mul(0.2), rr))
                  .mul(look.throat),
              );
            }
            // Temperature-ish: 1 at the core, cooling outward and downstream; diamonds reheat the gas.
            const temp = dens.mul(look.tcore).add(hot.mul(0.5));
            const col = mix(
              mix(v3(look.cool), v3(look.mid), temp.mul(3).clamp(0, 1)),
              v3(look.hot),
              temp.sub(0.35).mul(1.7).clamp(0, 1),
            );
            if (look.streak > 0) {
              // Lengthwise striations: cos 8θ from the unit radial direction, wobbled by the eddies.
              const d = p.xz.div(rr.max(1e-4));
              const c2 = d.x.mul(d.x).sub(d.y.mul(d.y));
              const s2 = d.x.mul(d.y).mul(2);
              const c4 = c2.mul(c2).sub(s2.mul(s2));
              const s4 = c2.mul(s2).mul(2);
              dens = dens.mul(
                c4
                  .mul(c4)
                  .sub(s4.mul(s4))
                  .mul(0.7)
                  .add(n.mul(0.6))
                  .mul(look.streak)
                  .add(1),
              );
            }
            // Soot: the cooler flame breaks into dark patches past the core.
            if (look.soot > 0) {
              dens = dens.mul(
                mix(
                  float(1),
                  smoothstep(-0.5, 0.7, n).mul(smoothstep(0, 0.4, temp)),
                  smoothstep(0.3, 1.2, xc).mul(look.soot),
                ),
              );
            }
            if (look.sparkle > 0) {
              // Fixed-size cells (≈ r/4) near the nozzle, so they stay sparks however wide the plume grows.
              const cell = floor(
                vec3(p.x, x.sub(this.uFlow.mul(2)), p.z).div(this.uR.mul(0.25)),
              );
              const h = fract(
                sin(
                  cell.x
                    .mul(12.99)
                    .add(cell.y.mul(78.23))
                    .add(cell.z.mul(37.72))
                    .add(seed),
                ).mul(43758.5),
              );
              hot = hot.add(
                smoothstep(0.96, 1, h)
                  .mul(dens)
                  .mul(smoothstep(2.5, 1, xc))
                  .mul(look.sparkle * 3),
              );
            }
            acc.addAssign(
              col
                .mul(dens)
                .add(vec3(1, 0.97, 0.92).mul(hot.mul(0.6)))
                .mul(dt.div(w0.mul(2).add(0.5))),
            );
          };
          If(rr.lessThan(w0.mul(reach)), body);
        });
        // Shock diamonds, solved exactly per pixel rather than sampled by the march (a cell is only
        // a few steps long, so sampled diamonds came out soft and shimmering). Each cell: a thin,
        // white-hot Mach disk, then a glowing teardrop behind it; both ellipsoids on the axis, fading
        // cell by cell downstream. The ray's depth through an ellipsoid, as a fraction of its widest,
        // is 1 − m² (m: closest approach in the ellipsoid's unit-sphere space).
        const glow = (xc: Node, a: Node, b: Node, pointed = false) => {
          const o = ro.add(vec3(0, xc, 0));
          const po = vec3(o.x.div(a), o.y.div(b), o.z.div(a));
          const dv = vec3(rd.x.div(a), rd.y.div(b), rd.z.div(a));
          const A = dv.dot(dv);
          const B = po.dot(dv);
          const m2 = po.dot(po).sub(B.mul(B).div(A));
          let g: Node = max(float(1).sub(m2), 0).mul(
            B.lessThan(0).select(1, 0),
          ); // only ahead of the eye
          // Pointed ends: narrow the glow toward the tips by where along the axis the ray passes closest.
          if (pointed) {
            g = g.mul(
              float(1)
                .sub(abs(po.y.sub(dv.y.mul(B).div(A))))
                .max(0),
            );
          }
          return g;
        };
        const S = this.uSpacing;
        const white = vec3(1, 0.98, 0.95);
        for (let k = 0; k < 5; k++) {
          const xs = S.mul(k + 0.55); // the k-th Mach disk, m behind the nozzle
          const fade = smoothstep(this.uL.mul(0.8), this.uL.mul(0.35), xs).mul(
            Math.pow(0.6, k),
          );
          const disk = pow(
            glow(xs, this.uR.mul(0.62 - 0.05 * k), S.mul(0.05)),
            2,
          );
          const body = glow(
            xs.add(S.mul(0.32)),
            this.uR.mul(0.95 - 0.07 * k),
            S.mul(0.38),
            true,
          );
          diam.addAssign(
            mix(v3(look.hot), white, 0.7)
              .mul(disk.mul(1.6))
              .add(mix(v3(look.mid), v3(look.hot), 0.75).mul(body.mul(2.4)))
              .mul(fade),
          );
        }
      });
      const all = acc
        .mul(this.uBright)
        .mul(look.bright * 7)
        .add(diam.mul(this.uShock).mul(this.uBright).mul(2))
        .toVar();
      // The denser and hotter, the more it outshines its thin edge: a core far above white, in its own color.
      const much = max(max(all.r, all.g), all.b).max(1e-5);
      return all.mul(pow(much, 0.6)).mul(3);
    })();
    mat.opacityNode = float(1);
    strongly(mat);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    toFx(this.mesh);
  }

  /** Off: other flames are drawn in its place, and only its shape counts, for what it hits. */
  show(on: boolean) {
    (this.mesh.material as THREE.Material).visible = on;
  }
  /**
   * throttle 0..1, pa: ambient pressure ratio (1 sea level .. 0 vacuum), r: nozzle exit radius.
   * Sizes the jet from simple scalings: the core lengthens with throttle and in thin air; the
   * far field spreads ever faster as the air thins until it balloons in vacuum.
   */
  update(throttle: number, pa: number, r: number) {
    const vac = 1 - pa;
    const t = 0.35 + 0.65 * throttle;
    const solid = this.kind === "solid";
    this.uR.value = r;
    this.uSteps.value = vacSteps(Q().plumeSteps, vac);
    this.core = r * (5 + 7 * t) * (1 + 1.5 * vac) * (solid ? 1.3 : 1);
    this.uNear.value = 0.05 + 0.45 * vac ** 2;
    this.uFar.value = 0.12 + 0.75 * vac ** 1.5;
    this.length = r * (16 + 16 * t) * (1 + 1.1 * vac) * (solid ? 1.4 : 1);
    const wide = (longer: number) =>
      r * 1.3 +
      longer *
        (this.uNear.value * this.core +
          this.uFar.value * Math.max(0, this.length - this.core));
    this.endRadius = wide(1);
    // It opens at the same rates as it leaves the nozzle, for longer: so it ends as much wider, too.
    this.uCore.value = this.core * OPENS;
    this.uL.value = this.length * OPENS;
    this.uW.value = wide(OPENS);
    // Exit Mach ~3: cells ≈ 1.3 · D · √(M² − 1) ≈ 7.4 r. Diamonds need air to push back on the jet.
    this.uSpacing.value = 7.4 * r * (1 + 0.6 * vac);
    this.uShock.value =
      LOOKS[this.kind].diamonds * THREE.MathUtils.smoothstep(pa, 0.08, 0.6) * t;
    // Vacuum plumes are thin, faint and wide; brightness tracks throttle.
    const look = LOOKS[this.kind];
    const now = performance.now() / 1000;
    const flutter =
      1 +
      look.flicker *
        (Math.sin(now * 53 + this.seed) * 0.6 +
          Math.sin(now * 31.7 + this.seed * 2) * 0.4);
    this.uBright.value = (0.25 + 0.75 * t) * (0.1 + 0.9 * pa ** 0.5) * flutter;
    // Eddies drift downstream at a rate that reads as fast gas; wrapped to keep the phase precise.
    this.uFlow.value = (now % 1000) * 30 * (0.5 + 0.5 * t);
  }
}
