/**
 * Cryogenic tanks breathing off: a relief valve puffs white vapor each time the pressure in a tank has built up. Looks
 * only (what is really lost is boil-off's business). Heat gets in by the temperature outside the tank wall, far more
 * through air than through a vacuum, against the fuel's own cold; falling outside pressure adds to the pressure inside,
 * and engines drawing on the tank let it down again. In thick air a puff is a white cloud that lingers and sinks; in a
 * vacuum, a faint quick spray. All of it is kept about the middle of the ship, so that it goes along with it.
 */
import * as THREE from "three/webgpu";
import {
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  uv,
  vec4,
} from "three/tsl";
import { fxMaterial, toFx } from "./fx";
import { ventBreath } from "../audio/triggers";
import { Vec3, add, norm, scale } from "../sim/vec";

const _at = new THREE.Vector3();
/** Puffs a second at full heat, and the K the fuel boils at (the coldest of what is in it). */
const CRYO: Record<string, { rate: number; boil: number }> = {
  hydrogen: { rate: 0.25, boil: 20 },
  hydrolox: { rate: 0.16, boil: 20 },
  methalox: { rate: 0.08, boil: 90 },
  kerolox: { rate: 0.07, boil: 90 },
};
/** Outside pressure falling by this much, kPa, is worth one puff. */
const KPA_A_PUFF = 30;
/** A tank losing more than this, kg/s, is being drawn on: no pressure builds. */
const DRAWN = 0.5;
const N = 900;

export interface VentTank {
  pool: number;
  fuel: string;
  /** kg left in its pool. */
  prop: number;
  /** Its vents (sim/boiloff.ts ventsOf): from the middle of the ship, world axes, and the way each faces. */
  valves: { at: Vec3; out: Vec3 }[];
  /** m, the tank's radius: a wide tank has a bigger valve. */
  r: number;
}
export interface VentAir {
  /** Outside, kPa, and against the sea, 0..1. */
  kPa: number;
  thick: number;
  /** K, of the air (where there is some) and of the ship's skin. */
  airT: number;
  skinT: number;
  /** Sunlight on the ship, 0..1. */
  light: number;
  up: Vec3;
  mach: number;
  nose: Vec3;
  /** How loose things fall against the ship, m/s² (thrust, the ground; nothing coasting), and how much that is. */
  fall: Vec3;
  weight: number;
  /** Standing on the ground; all its engines, thrusters and leaks have pushed (m/s); how it turns (rad/s), world axes. */
  stands: boolean;
  dv: Vec3;
  spin: Vec3;
  /** m/s: the air going by the ship. */
  stream: Vec3;
  /** On the pad before the countdown the tanks are being topped up; late in it they are shut. */
  pad: "topping" | "shut" | null;
}
/** How much more often a tank being topped up breathes. */
const TOPPING = 3;

export class Venting {
  readonly mesh: THREE.Sprite;
  private pos = new Float32Array(N * 3);
  private size = new Float32Array(N);
  private col = new Float32Array(N * 4);
  private vel = new Float32Array(N * 3);
  private age = new Float32Array(N);
  private life = new Float32Array(N);
  private grow = new Float32Array(N * 2);
  private dense = new Float32Array(N);
  private attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  private alive = 0;
  /** By pool: how near its valve is to opening (1: now), and what was in it. */
  private built = new Map<number, { p: number; prop: number }>();
  private kPa: number | null = null;

  constructor() {
    const p = new THREE.InstancedBufferAttribute(this.pos, 3);
    const s = new THREE.InstancedBufferAttribute(this.size, 1);
    const c = new THREE.InstancedBufferAttribute(this.col, 4);
    this.attrs = [p, s, c];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    mat.positionNode = instancedDynamicBufferAttribute(p);
    mat.scaleNode = instancedDynamicBufferAttribute(s);
    const tint = instancedDynamicBufferAttribute(c) as unknown as ReturnType<
      typeof vec4
    >;
    mat.colorNode = tint.xyz;
    mat.opacityNode = smoothstep(1, 0, length(uv().sub(0.5)).mul(2)).mul(
      tint.w,
    );
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  private puff(t: VentTank, air: VentAir) {
    const thin = 1 - air.thick;
    // (from the first of its valves: from the middle of the ship, which is where the wisps hang)
    ventBreath(
      t.r,
      air.thick,
      _at.fromArray(t.valves[0].at).add(this.mesh.position),
    );
    // (fast air strips the cloud off and leaves it behind)
    const strip = Math.min(1, air.mach);
    const big = Math.max(0.8, t.r);
    const n = 35 * t.valves.length;
    for (let k = 0; k < n; k++) {
      const valve = t.valves[k % t.valves.length];
      const i = this.next;
      this.next = (i + 1) % N;
      const rnd = norm([
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5,
      ]);
      const speed =
        (4 + 8 * thin) * (0.6 + 0.6 * Math.random()) * Math.sqrt(big);
      const way = norm(add(valve.out, scale(rnd, 0.2 + 0.6 * thin)));
      const v = add(
        scale(way, speed),
        scale(air.nose, -40 * strip * air.thick),
      );
      this.pos.set(valve.at, i * 3);
      this.vel.set(v, i * 3);
      this.age[i] = -1.6 * (k / n); // the valve stays open a moment: a jet, then a drifting cloud
      this.life[i] =
        (0.8 + 2.2 * air.thick * (1 - 0.8 * strip)) *
        (0.6 + 0.6 * Math.random());
      this.grow.set([0.15 * big, (0.45 + 0.55 * air.thick) * big], i * 2);
      this.dense[i] = 0.14 + 0.4 * air.thick;
      this.alive = Math.max(this.alive, this.life[i] + 1.6);
    }
  }

  private build(dt: number, tanks: VentTank[], air: VentAir) {
    const fell = this.kPa === null ? 0 : this.kPa - air.kPa;
    this.kPa = air.kPa;
    // Heat comes in through air; a vacuum keeps a tank like a flask, but for the sun on it.
    const space = 150 + 150 * air.light;
    const outside = Math.max(
      air.thick * air.airT + (1 - air.thick) * space,
      air.skinT,
    );
    for (const t of tanks) {
      const c = CRYO[t.fuel];
      if (!c || t.prop < 1 || air.pad === "shut") continue;
      let b = this.built.get(t.pool);
      if (!b) this.built.set(t.pool, (b = { p: Math.random(), prop: t.prop }));
      const drawn = b.prop - t.prop > DRAWN * dt;
      b.prop = t.prop;
      if (drawn) {
        b.p = 0;
        continue;
      }
      const heat =
        (Math.max(0, outside - c.boil) / 200) * (0.35 + 0.65 * air.thick);
      const rate = c.rate * (air.pad === "topping" ? TOPPING : 1);
      b.p = Math.max(0, b.p + rate * heat * dt + fell / KPA_A_PUFF);
      if (b.p < 1) continue;
      b.p = 0;
      this.puff(t, air);
    }
  }

  /** Each frame. dt: s of the ship's time. where: the middle of the ship flown, in the scene. */
  update(dt: number, tanks: VentTank[], air: VentAir, where: THREE.Vector3) {
    this.mesh.position.copy(where);
    if (dt > 0) this.build(dt, tanks, air);
    this.mesh.visible = this.alive > 0;
    if (this.alive <= 0) return;
    this.alive -= dt;
    // Cold vapor is heavy: where there is air to sink in, it falls.
    const sink = scale(air.up, -3 * air.thick * dt);
    const lit = 0.12 + 0.88 * air.light;
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) continue;
      this.age[i] += dt;
      if (this.age[i] < 0) continue;
      const u = this.age[i] / this.life[i];
      if (u >= 1) {
        this.life[i] = 0;
        this.size[i] = 0;
        continue;
      }
      for (let k = 0; k < 3; k++) {
        this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
        this.vel[i * 3 + k] =
          this.vel[i * 3 + k] * Math.max(0, 1 - 0.8 * air.thick * dt) + sink[k];
      }
      this.size[i] =
        this.grow[i * 2] + (this.grow[i * 2 + 1] - this.grow[i * 2]) * u;
      this.col.set(
        [lit, lit, lit * 1.05, this.dense[i] * Math.min(1, u * 8) * (1 - u)],
        i * 4,
      );
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.size.fill(0);
    this.alive = 0;
    this.built.clear();
    this.kPa = null;
    for (const a of this.attrs) a.needsUpdate = true;
  }
}
