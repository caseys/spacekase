import * as THREE from "three/webgpu";
import {
  Fn,
  attribute,
  exp,
  float,
  mix,
  positionLocal,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Vec3, add, cross, norm, scale, sub } from "../sim/vec";
import { Q } from "../quality";
import { bakedNoise } from "./noiseTex";
import { fxMaterial, toFx } from "./fx";

type Node = any;

/**
 * The front of a blast running out over the ground: a flat disc of dust behind a bright edge, laid over the land as it lies.
 * It keeps pace with the wind that bends the grass (windPush.ts, shockPush).
 */
const ROUND = 64;
const OUT = 14;

export class ShockRing {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private front = uniform(0);
  private reach = uniform(1);
  private light = uniform(1);
  private air = uniform(1);
  private R = 1;

  constructor() {
    const g = new THREE.BufferGeometry();
    const n = (ROUND + 1) * (OUT + 1);
    g.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(n * 3), 3),
    );
    // How far out (0..1) and where round (a point on the unit circle, so that the dust has no seam).
    const at = new Float32Array(n * 3);
    const index: number[] = [];
    for (let i = 0; i <= OUT; i++) {
      for (let j = 0; j <= ROUND; j++) {
        const k = i * (ROUND + 1) + j;
        const f = (j / ROUND) * 2 * Math.PI;
        at.set([i / OUT, Math.cos(f), Math.sin(f)], k * 3);
        if (i < OUT && j < ROUND)
          index.push(
            k,
            k + 1,
            k + ROUND + 1,
            k + 1,
            k + ROUND + 2,
            k + ROUND + 1,
          );
      }
    }
    g.setAttribute("ringAt", new THREE.BufferAttribute(at, 3));
    // 0 where the ground falls away (the sides of the pad): the disc would hang there like a cloth.
    g.setAttribute(
      "ringFlat",
      new THREE.BufferAttribute(new Float32Array(n).fill(1), 1),
    );
    g.setIndex(index);
    const mat = fxMaterial(new THREE.MeshBasicNodeMaterial(), "over");
    mat.blendSrc = THREE.OneFactor;
    mat.side = THREE.DoubleSide;
    mat.positionNode = positionLocal;
    const rich = Q().blast > 0;
    const look = Fn((): Node => {
      const p: Node = attribute("ringAt", "vec3");
      const r: Node = p.x.mul(this.reach);
      const u: Node = this.front.div(this.reach);
      const left: Node = float(1).sub(u).max(0);
      const d: Node = r.sub(this.front); // < 0: behind the front
      const wide: Node = this.front.mul(0.05).add(0.8);
      const edge: Node = exp(d.div(wide).pow(2).negate());
      const streaks: Node = rich
        ? bakedNoise(vec2(p.y, p.z).mul(9))
            .add(bakedNoise(vec2(p.y, p.z).mul(p.x.mul(5).add(2))))
            .mul(0.7)
            .add(0.75)
            .clamp(0.1, 1.4)
        : float(0.8);
      // Dust: thick right behind the front, thinning towards the middle.
      const dust: Node = smoothstep(wide, wide.negate(), d)
        .mul(exp(d.div(this.front.mul(0.3).add(2))))
        .mul(streaks)
        .mul(left.pow(0.8))
        .mul(attribute("ringFlat", "float"))
        .mul(0.75);
      const bright: Node = edge
        .mul(left.pow(2))
        .mul(this.air)
        .mul(attribute("ringFlat", "float"));
      const sand = vec3(0.46, 0.41, 0.35).mul(this.light.mul(0.8).add(0.12));
      const lit: Node = mix(vec3(1, 0.6, 0.28), vec3(1, 1, 1), u.mul(2).min(1));
      const a: Node = dust.clamp(0, 0.8);
      const seen: Node = sand
        .mul(a)
        .add(lit.mul(bright).mul(this.light.mul(0.55).add(0.25)));
      return vec4(seen, a);
    })();
    mat.colorNode = look.xyz;
    mat.opacityNode = look.w;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 4.5;
    toFx(this.mesh);
  }

  /** anchor: the middle, from the world's; ground: how far from there the ground is in a direction; R: how far it runs, m. */
  start(anchor: Vec3, ground: (d: Vec3) => number, R: number, air: boolean) {
    const up = norm(anchor);
    const e = norm(cross(Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], up));
    const n = cross(up, e);
    const pos = this.mesh.geometry.getAttribute("position");
    const flat = this.mesh.geometry.getAttribute("ringFlat");
    const high = new Float32Array(flat.count);
    for (let i = 0; i <= OUT; i++) {
      for (let j = 0; j <= ROUND; j++) {
        const f = (j / ROUND) * 2 * Math.PI;
        const r = (i / OUT) * R;
        const d = norm(
          add(
            anchor,
            add(scale(e, Math.cos(f) * r), scale(n, Math.sin(f) * r)),
          ),
        );
        const k = i * (ROUND + 1) + j;
        high[k] = ground(d);
        const p = sub(scale(d, high[k] + 0.6 + r * 0.012), anchor);
        pos.setXYZ(k, p[0], p[1], p[2]);
      }
    }
    const steep = (k: number) =>
      [k - ROUND - 1, k + ROUND + 1, k - 1, k + 1].some(
        (x) => Math.abs((high[x] ?? high[k]) - high[k]) > (R / OUT) * 0.18,
      );
    for (let k = 0; k < flat.count; k++)
      flat.setX(k, steep(k) || steep(k - 1) || steep(k + 1) ? 0 : 1);
    pos.needsUpdate = flat.needsUpdate = true;
    this.R = this.reach.value = R;
    this.front.value = 0.5;
    this.air.value = air ? 1 : 0;
    this.mesh.visible = true;
  }

  step(dt: number, light: number) {
    if (!this.mesh.visible) return;
    this.light.value = light;
    this.front.value += dt * 75 * Math.max(0.15, 1 - this.front.value / this.R);
    if (this.front.value >= this.R) this.mesh.visible = false;
  }

  clear() {
    this.mesh.visible = false;
  }
}
