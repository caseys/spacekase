import * as THREE from "three/webgpu";
import { claimPoint } from "./sharedLights";
import { fxMaterial, toFx } from "./fx";
import {
  Break,
  Fn,
  If,
  Loop,
  cameraPosition,
  dot,
  exp,
  float,
  instancedDynamicBufferAttribute,
  interleavedGradientNoise,
  length,
  max,
  min,
  mix,
  modelWorldMatrixInverse,
  normalize,
  positionGeometry,
  screenCoordinate,
  select,
  smoothstep,
  sqrt,
  texture3D,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import { cloudShape } from "./sky";
import { strongly } from "./vivid";

type Node = any;
/** The end that meets the air: its tip radius and how far behind it the full width is, both in full-width radii R (m); the hull's narrowing after that, and its length, likewise. */
export interface Lead {
  R: number;
  tip: number;
  L: number;
  taper: number;
  len: number;
  nose: boolean;
}

const SPARKS = 600;
/** How bright the glowing air is, times what the eye's line gathers of it, and a spark as it leaves; sunlit white is 1. */
const GAS = 5;
const SPARK = 6.4;
const TURN = new THREE.Quaternion(1, 0, 0, 0); // end over end

/** Glow colour of a surface at temperature T (K), roughly blackbody, for an additive layer. */
export function hotColor(T: number, out = new THREE.Color()): THREE.Color {
  const k: [number, number, number, number][] = [
    [700, 0.25, 0.02, 0.0],
    [1000, 0.8, 0.12, 0.01],
    [1400, 1, 0.35, 0.06],
    [1900, 1, 0.6, 0.25],
    [2600, 1, 0.85, 0.6],
  ];
  if (T <= k[0][0]) return out.setRGB(k[0][1], k[0][2], k[0][3]);
  for (let i = 1; i < k.length; i++) {
    if (T < k[i][0]) {
      const a = k[i - 1];
      const b = k[i];
      const f = (T - a[0]) / (b[0] - a[0]);
      return out.setRGB(
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
      );
    }
  }
  const l = k[k.length - 1];
  return out.setRGB(l[1], l[2], l[3]);
}

/**
 * Re-entry plasma: air glowing against the end that meets it, thickest there and drawn out along the hull into a wake. A
 * short march through a layer that follows the hull (a blunt cone, then a shaft), so it has no surface of its own and no
 * edge. It is there only while there is air to heat; what the skin still glows after that is a film on the tip.
 * Group +Y points upstream; its origin is the leading end of the vessel. Scaled by vessel radius.
 */
export class Plasma {
  readonly group = new THREE.Group();
  private readonly uI = uniform(0); // plasma intensity 0..1 (from heat flux)
  private readonly uHot = uniform(0); // skin glow 0..1 (from temperature)
  private readonly uHotCol = uniform(new THREE.Color());
  private readonly uTip = uniform(1);
  private readonly uL = uniform(0.1);
  private readonly uTaper = uniform(0);
  private readonly uLen = uniform(4);
  private readonly uTail = uniform(4); // the wake, behind the full width
  private readonly uWind = uniform(new THREE.Vector2()); // sideways drift of the air per radius downstream
  private readonly uFlow = uniform(0);
  private readonly uSteps = uniform(20, "int");
  private readonly air = new THREE.Group(); // the glowing air, along the hull rather than the flow
  private readonly lightAt = new THREE.Object3D(); // where the shared point light goes
  // Sparks shed from the shock rim, in the group's frame (units of vessel radius, +Y upstream).
  private readonly sparks: THREE.Sprite;
  private readonly sp = new Float32Array(SPARKS * 3);
  private readonly sv = new Float32Array(SPARKS * 3);
  private readonly ss = new Float32Array(SPARKS);
  private readonly sc = new Float32Array(SPARKS * 4);
  private readonly age = new Float32Array(SPARKS);
  private readonly life = new Float32Array(SPARKS).fill(-1);
  private readonly big = new Uint8Array(SPARKS);
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  private shoulderY = 0; // where the shock meets full width, in vessel radii (−: behind the tip)
  private carry = 0;
  private live = 0;

  constructor() {
    // Drawn on the box's front, or on its back when the eye is inside it (from the cabin, the walls then hide it).
    const box = new THREE.CylinderGeometry(1, 1, 1, 24, 1, false).translate(
      0,
      -0.5,
      0,
    );
    for (const side of [THREE.FrontSide, THREE.BackSide] as const) {
      const mesh = new THREE.Mesh(box, this.glowing(side === THREE.BackSide));
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.air.add(mesh);
    }
    this.group.add(this.air);
    this.group.add(this.lightAt);

    const pA = new THREE.InstancedBufferAttribute(this.sp, 3);
    const sA = new THREE.InstancedBufferAttribute(this.ss, 1);
    const cA = new THREE.InstancedBufferAttribute(this.sc, 4);
    this.attrs = [pA, sA, cA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const sm = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    sm.positionNode = instancedDynamicBufferAttribute(pA);
    sm.scaleNode = instancedDynamicBufferAttribute(sA);
    const col = instancedDynamicBufferAttribute(cA) as unknown as ReturnType<
      typeof vec4
    >;
    sm.colorNode = col.xyz.mul(SPARK);
    sm.opacityNode = smoothstep(0.5, 0.0, length(uv().sub(0.5)))
      .pow(1.5)
      .mul(col.w);
    this.sparks = new THREE.Sprite(sm);
    this.sparks.count = SPARKS;
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 3;
    this.group.add(this.sparks);
    // Glow on the effects layer: composited over the atmosphere and clouds. In the world pass (no
    // depth written) the sky pass took these pixels for the terrain behind and hazed them, so the
    // glow looked behind the mountains.
    toFx(this.group);
    this.group.visible = false;
  }

  private glowing(within: boolean) {
    const mat = fxMaterial(
      new THREE.MeshBasicNodeMaterial({
        side: within ? THREE.BackSide : THREE.FrontSide,
      }),
      "add",
    );
    const AHEAD = 1.1;
    const W = this.uWind.length().mul(1.5).add(3.2);
    const end = this.uL.add(this.uTail); // the box: upstream, round, downstream
    const at = positionGeometry
      .mul(vec3(W, end.add(AHEAD), W))
      .add(vec3(0, AHEAD, 0));
    mat.positionNode = at;
    const pLocal: Node = varying(at);
    const noise = cloudShape();
    mat.colorNode = Fn(() => {
      const ro: Node = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const rd: Node = normalize(pLocal.sub(ro));
      const a = dot(rd.xz, rd.xz).max(1e-6);
      const b = dot(ro.xz, rd.xz);
      const rr = dot(ro.xz, ro.xz);
      const sq = sqrt(max(b.mul(b).sub(a.mul(rr.sub(W.mul(W)))), 0));
      const ry = select(rd.y.abs().lessThan(1e-5), float(1e-5), rd.y);
      const y0 = float(AHEAD).sub(ro.y).div(ry);
      const y1 = end.negate().sub(ro.y).div(ry);
      const t0 = max(max(b.negate().sub(sq).div(a), min(y0, y1)), 0);
      const t1 = min(b.negate().add(sq).div(a), max(y0, y1));
      const inside: Node = rr
        .lessThan(W.mul(W))
        .and(ro.y.lessThan(AHEAD))
        .and(ro.y.greaterThan(end.negate()));
      const lit: Node = vec3(0).toVar();
      const t: Node = t0.toVar();
      const out: Node = float(0).toVar();
      If((within ? inside : inside.not()).and(t1.greaterThan(t0)), () => {
        const jit = interleavedGradientNoise(screenCoordinate.xy)
          .mul(0.7)
          .add(0.65);
        Loop(this.uSteps, ({ i }: { i: Node }) => {
          const p: Node = ro.add(rd.mul(t));
          const s: Node = p.y.negate();
          const r = length(p.xz);
          // How far off the hull: round its tip in front, straight out from its side behind.
          const back = s.sub(this.uL);
          const wide = mix(this.uTip, float(1), s.div(this.uL).clamp(0, 1))
            .sub(this.uTaper.mul(back.max(0)))
            .max(0.2);
          const d: Node = select(
            s.lessThan(0),
            length(vec2(max(r.sub(this.uTip), 0), p.y)),
            r.sub(wide),
          );
          const hull = d.lessThan(0).and(s.lessThan(this.uLen));
          If(hull.and(out.greaterThan(0)), () => {
            Break();
          });
          If(hull.not(), () => {
            out.assign(1);
          });
          const thick = wide
            .mul(0.16)
            .add(0.05)
            .add(s.max(0).mul(0.07))
            .min(0.75);
          const step = max(d.abs().mul(0.5), thick.mul(0.24)).mul(
            select(i.equal(0), jit, float(1)),
          );
          If(hull.not(), () => {
            // Streaks, drawn out along the flow and carried down it.
            const c = p.xz.sub(this.uWind.mul(s.max(0)));
            const off = max(length(c).sub(wide), 0);
            const n = texture3D(
              noise,
              vec3(c.x.mul(0.55), p.y.mul(0.1).add(this.uFlow), c.y.mul(0.55)),
            )
              .level(float(0))
              .r.mul(0.6)
              .add(
                texture3D(
                  noise,
                  vec3(
                    c.x.mul(1.6),
                    p.y.mul(0.22).add(this.uFlow.mul(2)),
                    c.y.mul(1.6),
                  ),
                )
                  .level(float(0))
                  .r.mul(0.4),
              );
            const reach: Node = select(
              s.lessThan(0),
              d,
              mix(d, off, smoothstep(0, 1, back)),
            ).div(thick);
            const ends = smoothstep(W, W.mul(0.7), r)
              .mul(smoothstep(0, 0.45, end.sub(s).div(this.uTail)))
              .mul(smoothstep(AHEAD, AHEAD * 0.5, p.y));
            const far = back.max(0).div(this.uTail);
            const gas: Node = exp(reach.max(0).pow(1.3).negate())
              .mul(exp(far.mul(-2.6)))
              .mul(
                mix(
                  float(1),
                  smoothstep(0.3, 0.75, n).mul(1.7),
                  smoothstep(-0.3, 1.2, s),
                ),
              )
              .mul(ends);
            // White-hot where the air is stopped, orange round it, red as it streams away.
            const heat = exp(reach.max(0).mul(-1.2)).mul(
              exp(s.max(0).div(this.uL.add(0.6)).mul(-1.5)),
            );
            const col: Node = mix(
              mix(vec3(1, 0.2, 0.12), vec3(1, 0.4, 0.13), exp(far.mul(-3))),
              vec3(1, 0.78, 0.5),
              heat.mul(this.uI),
            );
            const film = exp(d.max(0).div(0.09).negate()).mul(
              exp(s.max(0).div(this.uL.mul(0.35).add(0.12)).negate()),
            );
            lit.addAssign(
              col
                .mul(gas)
                .mul(this.uI)
                .mul(1.5)
                .add(this.uHotCol.mul(film).mul(this.uHot).mul(1.3))
                .mul(step.min(thick.mul(1.5))),
            );
          });
          t.addAssign(step);
          If(t.greaterThan(t1), () => {
            Break();
          });
        });
      });
      return vec4(lit.mul(GAS), 1);
    })();
    return strongly(mat);
  }

  /** s of the shower of sparks a shot asks for still to go. */
  burst = 0;
  /** Spawn and move sparks: rate from plasma intensity I, glowing debris from skin glow hot. */
  private stepSparks(dt: number, I: number, hot: number) {
    dt = Math.min(dt, 0.1);
    // A shot of the first glow: a shower of big bright ones, more than the heat alone would make.
    const burst = Math.min(1, this.burst);
    this.burst = Math.max(0, this.burst - dt);
    this.carry += (I * 700 + hot * 80 + burst * 260) * dt;
    for (; this.carry >= 1; this.carry--) {
      const i = this.next;
      this.next = (this.next + 1) % SPARKS;
      const a = Math.random() * Math.PI * 2;
      const rr = 0.7 + Math.random() * 0.5;
      const big = Math.random() < 0.12 * hot + 0.35 * burst ? 1 : 0;
      this.big[i] = big;
      // Shed from the bow-shock rim; on a pointed nose, along the cone shock toward the shoulder.
      const u = this.shoulderY < 0 ? Math.random() ** 0.5 : 1;
      this.sp.set(
        [
          Math.cos(a) * rr * u,
          this.shoulderY * u + Math.random() * 0.3,
          Math.sin(a) * rr * u,
        ],
        i * 3,
      );
      // Swept back by the flow; debris is heavier, so it lags less sideways and falls back slower.
      const back = big ? 5 + 6 * Math.random() : 9 + 16 * Math.random();
      const out = big ? 0.3 + Math.random() : 0.8 + 2.2 * Math.random();
      this.sv.set([Math.cos(a) * out, -back, Math.sin(a) * out], i * 3);
      this.age[i] = 0;
      this.life[i] = big
        ? 0.8 + Math.random() * 0.9
        : 0.25 + Math.random() * 0.6;
    }
    const c = new THREE.Color();
    this.live = 0;
    for (let i = 0; i < SPARKS; i++) {
      if (this.life[i] < 0) {
        this.ss[i] = 0;
        this.sc[i * 4 + 3] = 0;
        continue;
      }
      this.age[i] += dt;
      const f = this.age[i] / this.life[i];
      if (f >= 1) {
        this.life[i] = -1;
        this.ss[i] = 0;
        this.sc[i * 4 + 3] = 0;
        continue;
      }
      this.live++;
      for (let k = 0; k < 3; k++) this.sp[i * 3 + k] += this.sv[i * 3 + k] * dt;
      this.sv[i * 3] *= 1 - 0.8 * dt;
      this.sv[i * 3 + 2] *= 1 - 0.8 * dt;
      // Cool from white-yellow to dull red as they fly back.
      hotColor(2600 - 1700 * f, c);
      this.sc.set(
        [c.r, c.g, c.b, (1 - f) * (1 - f) * (this.big[i] ? 1 : 0.85)],
        i * 4,
      );
      this.ss[i] = (this.big[i] ? 0.5 : 0.22) * (1 - 0.5 * f);
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }

  /**
   * flux W/m² on the leading end, skin K there; upstream: unit vector toward the oncoming air
   * in the parent's frame; R vessel radius, m; lead: the shape of the end that meets it.
   */
  update(
    dt: number,
    flux: number,
    skin: number,
    upstream: THREE.Vector3 | null,
    R: number,
    lead: Lead | null = null,
  ) {
    const I = upstream ? THREE.MathUtils.smoothstep(flux, 40_000, 450_000) : 0;
    const hot = upstream ? THREE.MathUtils.smoothstep(skin, 650, 1400) : 0;
    const gas = I > 0.003;
    const glow = gas || hot > 0.003;
    if (gas || this.live > 0) this.stepSparks(dt, I, gas ? hot : 0);
    this.group.visible = glow || this.live > 0;
    this.air.visible = glow && !!lead;
    if (glow)
      claimPoint(
        this.lightAt.getWorldPosition(new THREE.Vector3()),
        0xff8040,
        (I * 3 + hot) * R * R * 40,
        0,
      );
    if (!glow || !upstream || !lead) return;
    this.uI.value = I;
    this.uHot.value = hot;
    hotColor(skin, this.uHotCol.value);
    this.group.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      upstream,
    );
    this.group.scale.setScalar(R);
    this.shoulderY = lead.tip < 0.8 ? (-lead.L * lead.R) / R : 0;
    this.uTip.value = lead.tip;
    this.uL.value = Math.max(0.05, lead.L);
    this.uTaper.value = lead.taper;
    this.uLen.value = lead.len;
    this.uTail.value = 1.5 + 8 * I; // a short glow at first, a long streak at peak heating
    this.uFlow.value = ((performance.now() / 1000) * 1.5) % 100; // whole turns of the noise: no jump
    this.uSteps.value = 14 + Math.round(1.4 * Q().plumeSteps);
    this.air.scale.setScalar(lead.R / R);
    this.air.quaternion.copy(this.group.quaternion).invert();
    if (!lead.nose) this.air.quaternion.multiply(TURN);
    this.uWind.value
      .set(-upstream.x, lead.nose ? -upstream.z : upstream.z)
      .multiplyScalar(0.5 / Math.max(0.35, Math.abs(upstream.y)));
  }

  /** Back to idle (for reuse by the next vessel). */
  reset() {
    this.life.fill(-1);
    this.live = 0;
    this.ss.fill(0);
    this.sc.fill(0);
    for (const a of this.attrs) a.needsUpdate = true;
    this.group.visible = false;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}
