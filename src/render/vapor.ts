import * as THREE from "three/webgpu";
import {
  Break,
  Fn,
  If,
  Loop,
  cameraPosition,
  dot,
  exp,
  float,
  interleavedGradientNoise,
  length,
  max,
  min,
  mix,
  modelWorldMatrixInverse,
  normalize,
  positionGeometry,
  screenCoordinate,
  smoothstep,
  sqrt,
  texture3D,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import { fxMaterial, sunWorld, toFx } from "./fx";
import { cloudShape } from "./sky";

type Node = any;

/** Where the air speeds up round the vessel: its widest edge, seen from the end that meets the air. */
export interface Shoulder {
  y: number;
  R: number;
  /** How fast the hull narrows downstream of there (radius lost per metre). */
  taper: number;
}

/**
 * Vapour cone: near the speed of sound the air speeding up round the vessel's widest edge drops below its dew
 * point and flashes into cloud, which ends at once at the shock a little downstream. A short march (one 3D texture,
 * 7 to 10 steps) through a collar of cloud, stopping at the hull, which it knows as a cone. Seen at an angle to
 * the air, the cloud trails downwind and gathers on the sheltered side.
 * Local frame, in radii of that edge: the edge at the origin, the hull's axis along Y, +Y toward the oncoming air.
 */
export class VaporCollar {
  readonly mesh: THREE.Mesh;
  private readonly uI = uniform(0);
  private readonly uLight = uniform(1);
  private readonly uL = uniform(1); // how far downstream the shock is
  private readonly uSpread = uniform(0.6); // how steeply the cloud flares
  private readonly uW = uniform(2); // radius of the box it's marched in
  private readonly uTaper = uniform(0);
  private readonly uWind = uniform(new THREE.Vector2()); // sideways drift of the air per radius downstream
  private readonly uSun = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uFlow = uniform(0);
  private readonly uSteps = uniform(8, "int");
  private readonly q = new THREE.Quaternion();

  constructor() {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, false).translate(
      0,
      -0.5,
      0,
    );
    // Drawn on the box's front, or on its back when the eye is inside it.
    this.mesh = new THREE.Mesh(geo, this.cloud(false));
    const within = new THREE.Mesh(geo, this.cloud(true));
    this.mesh.add(within);
    for (const m of [this.mesh, within]) {
      m.frustumCulled = false;
      m.renderOrder = 3;
    }
    toFx(this.mesh);
    this.mesh.visible = false;
  }

  private cloud(within: boolean) {
    const mat = fxMaterial(
      new THREE.MeshBasicNodeMaterial({
        side: within ? THREE.BackSide : THREE.FrontSide,
      }),
      "over",
    );
    const at = positionGeometry.mul(vec3(this.uW, this.uL, this.uW));
    mat.positionNode = at;
    const pLocal: Node = varying(at);
    const noise = cloudShape();
    mat.colorNode = Fn(() => {
      const ro: Node = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const rd: Node = normalize(pLocal.sub(ro));
      const a = dot(rd.xz, rd.xz).max(1e-6);
      const b = dot(ro.xz, rd.xz);
      const rr = dot(ro.xz, ro.xz);
      // In and out of the box.
      const sq = sqrt(
        max(b.mul(b).sub(a.mul(rr.sub(this.uW.mul(this.uW)))), 0),
      );
      const y0 = ro.y.negate().div(rd.y);
      const y1 = this.uL.negate().sub(ro.y).div(rd.y);
      const t0 = max(max(b.negate().sub(sq).div(a), min(y0, y1)), 0);
      const tOut = min(b.negate().add(sq).div(a), max(y0, y1));
      // The hull, a cone of radius 1 + taper·y: nothing behind it shows.
      const k: Node = this.uTaper;
      const rb = ro.y.mul(k).add(1);
      const A = a.sub(k.mul(k).mul(rd.y).mul(rd.y));
      const B = b.sub(k.mul(rb).mul(rd.y));
      const D = B.mul(B).sub(A.mul(rr.sub(rb.mul(rb))));
      const tHull = B.negate()
        .sub(sqrt(max(D, 0)))
        .div(max(A, 1e-3));
      const t1 = A.greaterThan(1e-3)
        .and(D.greaterThan(0))
        .and(tHull.greaterThan(t0))
        .select(min(tOut, tHull), tOut);
      const T = float(1).toVar();
      const lit = float(0).toVar();
      const inside: Node = rr
        .lessThan(this.uW.mul(this.uW))
        .and(ro.y.lessThan(0))
        .and(ro.y.greaterThan(this.uL.negate()));
      If((within ? inside : inside.not()).and(t1.greaterThan(t0)), () => {
        const dt = t1.sub(t0).div(float(this.uSteps));
        const jit = interleavedGradientNoise(screenCoordinate.xy);
        Loop(this.uSteps, ({ i }: { i: Node }) => {
          const p = ro.add(rd.mul(t0.add(dt.mul(float(i).add(jit)))));
          const s = max(p.y.negate(), 0);
          const hull = float(1).sub(k.mul(s)).max(0);
          If(length(p.xz).lessThan(hull.mul(0.9)), () => {
            Break();
          });
          const c = p.xz.sub(this.uWind.mul(s));
          const r = length(c);
          const edge = this.uSpread.mul(s.add(0.02).pow(0.7)).add(1.04); // the cloud's outside
          // Billows and streaks carried downstream: one read for the shape, one for the detail.
          const f = vec3(c.x, p.y.mul(0.45).add(this.uFlow), c.y);
          const n = texture3D(noise, f.mul(0.55))
            .level(float(0))
            .r.mul(0.65)
            .add(
              texture3D(noise, f.mul(1.7).add(0.37))
                .level(float(0))
                .r.mul(0.35),
            );
          const u = s.div(this.uL);
          const ragged = u.add(n.sub(0.5).mul(0.5)); // the back edge is sharp, not straight
          const shape = smoothstep(1, 0.15, r.sub(hull).div(edge.sub(hull)))
            .mul(smoothstep(0, 0.4, u))
            .mul(smoothstep(0.95, 0.72, ragged))
            .mul(smoothstep(1, 0.93, u));
          const lee = dot(c.div(r.max(1e-3)), this.uWind)
            .mul(0.9)
            .add(1)
            .clamp(0.15, 1.8);
          const d = shape
            .mul(lee)
            .sub(float(0.97).sub(n).mul(1.02))
            .clamp(0, 1)
            .mul(this.uI);
          const dT = exp(d.mul(dt).mul(-6));
          // Sunlit outside, shaded by its own bulk on the far side.
          const sun = dot(normalize(vec3(c.x, 0.15, c.y)), this.uSun)
            .mul(0.5)
            .add(0.5);
          lit.addAssign(T.mul(float(1).sub(dT)).mul(sun));
          T.mulAssign(dT);
          If(T.lessThan(0.03), () => {
            Break();
          });
        });
      });
      const alpha = float(1).sub(T);
      return vec4(
        mix(
          vec3(0.56, 0.64, 0.75),
          vec3(1.08, 1.06, 1.02),
          lit.div(alpha.max(1e-3)).mul(1.15).clamp(0, 1),
        ).mul(this.uLight),
        alpha,
      );
    })();
    return mat;
  }

  /**
   * at: the edge the cloud forms on, in stack coordinates; air: the way the oncoming air comes from, in vessel axes;
   * humid: 0..1 moisture available (none high up); light: 0 night .. 1 day.
   */
  update(
    at: Shoulder,
    air: THREE.Vector3,
    mach: number,
    humid: number,
    light: number,
  ) {
    // Side-on, the air meets no edge that runs all the way round.
    const along = Math.abs(air.y);
    const I =
      Math.exp(-(((mach - 0.98) / 0.085) ** 2)) *
      humid *
      THREE.MathUtils.smoothstep(along, 0.4, 0.75);
    this.mesh.visible = I > 0.02;
    if (!this.mesh.visible) return;
    this.uI.value = Math.min(1, I * 1.3);
    this.uLight.value = 0.15 + 0.85 * light;
    // Below Mach 1 a short, wide ring; past it, the shock moves aft and the cone lies back.
    const k = THREE.MathUtils.smoothstep(mach, 0.9, 1.08);
    const nose = air.y >= 0;
    const L = (this.uL.value = 1.1 + 1.3 * k);
    const spread = (this.uSpread.value = 0.95 - 0.35 * k);
    this.uTaper.value = at.taper;
    this.mesh.position.set(0, at.y, 0);
    this.mesh.scale.setScalar(at.R);
    this.mesh.rotation.set(nose ? 0 : Math.PI, 0, 0);
    // Downstream is −air; per radius along the hull. Half of it: the hull turns the air along itself.
    this.uWind.value
      .set(-air.x, nose ? -air.z : air.z)
      .multiplyScalar(0.5 / along);
    this.uW.value = 1.06 + spread * L ** 0.7 + this.uWind.value.length() * L;
    this.mesh.getWorldQuaternion(this.q).invert();
    this.uSun.value.copy(sunWorld).applyQuaternion(this.q);
    this.uFlow.value = ((performance.now() / 1000) * 3.5) % 200; // whole turns of the noise at both scales: no jump
    this.uSteps.value = Math.round(4 + Q().plumeSteps * 0.4);
  }
}
