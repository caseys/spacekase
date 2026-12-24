/**
 * Leaks seen from outside: what comes out of each hole (sim/leaks.ts), told apart by color and shape. Fuel goes in
 * orange-brown bubbles, heavy, that sink; oxidizer in a bright blue jet that turns to white steam; the cabin's air in
 * white wisps; other propellants have colors of their own, never purple (that is illness). Looks only. What comes out
 * goes by what the ship feels: coasting, it floats; under thrust it falls aft, on the ground down; fast air tears it
 * back along the ship into fine spray. It keeps the
 * ship's pace as it was when it got out: left behind by the ship's pushes and flung by its turns, a little more than is
 * true so that it can be seen. The liquids are
 * drawn as blobs that merge into one surface (liquid.ts); wisps, and everything in a headset, as they are. In a vacuum
 * a liquid freezes as it goes: it turns white, slows, breaks into brittle flakes and is gone. In thick air it
 * slows, sinks and is blown away by the ship's speed, as venting.ts does it; all of it is kept about the middle of the ship.
 */
import * as THREE from "three/webgpu";
import {
  abs,
  instancedDynamicBufferAttribute,
  length,
  mix,
  sin,
  smoothstep,
  step,
  uv,
  vec2,
  vec4,
} from "three/tsl";
import { LIQUID_LAYER, fxMaterial, liquid, toFx } from "./fx";
import type { GasHaze } from "./gasHaze";
import type { VentAir } from "./venting";
import { Vec3, add, cross, norm, scale, sub as minus } from "../sim/vec";

const DOT = 0;
const BUBBLE = 1;
const WISP = 2;
const SHARD = 3;
/** What a liquid freezes to, how far along its way it breaks up (of its life), and how long a flake lasts, s. */
const ICE: [number, number, number] = [0.86, 0.93, 1];
const BREAKS_AT = 0.55;
const ICE_LIFE = 1.8;
/** m/s of air past the ship that strips a leak away altogether, and how hard it drags it then, m/s². */
const TORN = 300;
const DRAG = 45;
/** By how much the ship's push on what is loose is made more of, and the m/s² that doing so stops at. */
const SWAY = 3;
const SWAYS = 20;
type RGB = [number, number, number];
interface Look {
  color: RGB;
  /** What it turns into as it goes. */
  to?: RGB;
  shape: number;
  /** m/s out of the hole, and how much it fans out. */
  speed: number;
  fan: number;
  /** m/s² toward the ground (under 0: it rises). */
  sink: number;
  /** s. */
  life: number;
  /** m across, at the hole and at the end; and how high for its width. */
  size: [number, number];
  flat: number;
  alpha: number;
  /** It is a liquid: its blobs merge. */
  wet?: true;
}
const FUEL: Look = {
  wet: true,
  color: [0.55, 0.17, 0.015],
  shape: BUBBLE,
  speed: 1.6,
  fan: 0.5,
  sink: 1.2,
  life: 3,
  size: [0.12, 0.32],
  flat: 1,
  alpha: 0.95,
};
const OXIDIZER: Look = {
  wet: true,
  color: [0.02, 0.35, 1],
  to: [0.85, 0.9, 0.95],
  shape: DOT,
  speed: 3,
  fan: 0.35,
  sink: 0.2,
  life: 2.4,
  size: [0.14, 1.1],
  flat: 1,
  alpha: 0.75,
};
const AIR: Look = {
  color: [0.9, 0.93, 0.97],
  shape: WISP,
  speed: 5,
  fan: 0.35,
  sink: 0,
  life: 1.5,
  size: [0.4, 1.7],
  flat: 0.5,
  alpha: 0.7,
};
/** By what it is (vessel/propellants.ts, a mixture as what it is mixed from). */
const LOOKS: Record<string, Look> = {
  air: AIR,
  oxygen: OXIDIZER,
  oxidizer: OXIDIZER,
  kerosene: FUEL,
  methane: { ...FUEL, color: [0.8, 0.48, 0.04], size: [0.09, 0.26] },
  // (light: small bubbles that rise)
  hydrogen: {
    ...FUEL,
    color: [0.9, 0.55, 0.42],
    size: [0.07, 0.2],
    sink: -0.8,
  },
  hydrazine: { ...FUEL, color: [0.4, 0.38, 0.02] },
  mono: { ...FUEL, color: [0.6, 0.75, 0.12], size: [0.07, 0.18] },
  xenon: { ...AIR, color: [0.08, 0.7, 0.55] },
  // (a solid motor's grain crumbling: dark grit)
  solid: { ...FUEL, color: [0.07, 0.05, 0.04], shape: DOT, size: [0.08, 0.3] },
};
/** One that a mod has added. */
const OTHER: Look = { ...FUEL, color: [0.6, 0.5, 0.28] };

/**
 * By the size of the leak, 1 to 3 (a dribble, a stream, a gush): particles a second from the hole, how big each is and
 * how fast it goes against the look's own, and motes of the sunlit haze (gasHaze.ts).
 */
const RATE = [0, 8, 20, 40];
const BIG = [0, 0.3, 0.55, 0.85];
const FAST = [0, 0.4, 0.7, 1];
const MOTES = [0, 3, 7, 15];
const N = 1400;
/** As liquid: more blobs, each this much wider than it shows, drawn long by up to this along its way. */
const WET_MORE = 1.8;
const WET_WIDE = 2.4;
const WET_LONG = 1.6;

export interface LeakHole {
  /** Its own, for as long as it leaks. */
  key: string;
  /** A propellant or a part of a mixture, or "air". */
  what: string;
  size: number;
  /** From the middle of the ship, world axes, and the way it faces. */
  at: Vec3;
  out: Vec3;
}

export class LeakSpray {
  readonly mesh = new THREE.Group();
  private pos = new Float32Array(N * 3);
  /** Width, height, how it is turned, and its shape. */
  private form = new Float32Array(N * 4);
  private col = new Float32Array(N * 4);
  /** Its own way, and what the ship's motion has given it, which freezing doesn't slow. */
  private vel = new Float32Array(N * 3);
  private drift = new Float32Array(N * 3);
  /** All the ship had been pushed by, the frame before. */
  private pushed: Vec3 | null = null;
  private age = new Float32Array(N);
  private life = new Float32Array(N);
  private turn = new Float32Array(N);
  private big = new Float32Array(N);
  /** The age at which it froze to a flake; 0: it hasn't. */
  private froze = new Float32Array(N);
  private look: Look[] = new Array<Look>(N);
  private attrs: THREE.InstancedBufferAttribute[];
  private readonly away = new THREE.Quaternion();
  private readonly way = new THREE.Vector3();
  private readonly pull = new THREE.Vector3();
  private next = 0;
  private alive = 0;
  /** By hole: particles and motes not yet whole. */
  private owed = new Map<string, [number, number]>();

  constructor() {
    const p = new THREE.InstancedBufferAttribute(this.pos, 3);
    const f = new THREE.InstancedBufferAttribute(this.form, 4);
    const c = new THREE.InstancedBufferAttribute(this.col, 4);
    this.attrs = [p, f, c];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const form = instancedDynamicBufferAttribute(f) as unknown as ReturnType<
      typeof vec4
    >;
    const tint = instancedDynamicBufferAttribute(c) as unknown as ReturnType<
      typeof vec4
    >;
    const q = uv().sub(0.5);
    const d = length(q).mul(2);
    const dot = smoothstep(1, 0, d);
    // a bubble: thin in the middle, strong at the rim, with a glint
    const bubble = smoothstep(1, 0.85, d)
      .mul(smoothstep(0.35, 0.85, d).mul(0.65).add(0.35))
      .add(smoothstep(0.12, 0.04, length(q.sub(vec2(-0.15, 0.15)))))
      .min(1);
    // a wisp: a thin curl
    const wisp = smoothstep(0.5, 0.1, abs(q.x)).mul(
      smoothstep(0.22, 0, abs(q.y.sub(sin(q.x.mul(7)).mul(0.18)))),
    );
    // a flake of ice: a hard-edged sliver
    const shard = step(abs(q.x).mul(2.4).add(abs(q.y)), 0.48);
    // a blob of liquid: fades out smoothly to nothing (Wyvill's curve)
    const blob = d.mul(d).oneMinus().max(0).pow(3);
    // Two sprites over the same numbers, each showing only its kind (form.w: under 0, a liquid's).
    const made = (wet: boolean) => {
      const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
      mat.positionNode = instancedDynamicBufferAttribute(p);
      mat.scaleNode = form.xy.mul(
        wet ? step(form.w, -0.5) : step(-0.5, form.w),
      );
      mat.rotationNode = form.z;
      mat.colorNode = tint.xyz;
      mat.opacityNode = wet
        ? blob.mul(tint.w)
        : mix(
            mix(mix(dot, bubble, step(0.5, form.w)), wisp, step(1.5, form.w)),
            shard,
            step(2.5, form.w),
          ).mul(tint.w);
      const sprite = new THREE.Sprite(mat);
      sprite.count = N;
      sprite.frustumCulled = false;
      sprite.renderOrder = 6;
      return sprite;
    };
    const wet = made(true);
    this.mesh.add(made(false), wet);
    this.mesh.visible = false;
    toFx(this.mesh);
    wet.layers.set(LIQUID_LAYER);
  }

  private one(h: LeakHole, look: Look, air: VentAir, dt: number, wet: boolean) {
    const i = this.next;
    this.next = (i + 1) % N;
    const rnd = norm([
      Math.random() - 0.5,
      Math.random() - 0.5,
      Math.random() - 0.5,
    ]);
    const strip = this.torn(air);
    const speed = look.speed * (0.6 + 0.8 * Math.random()) * FAST[h.size];
    const way = norm(add(h.out, scale(rnd, look.fan)));
    this.pos.set(h.at, i * 3);
    this.vel.set(scale(way, speed), i * 3);
    this.drift.set(cross(air.spin, h.at), i * 3); // (its hole was going round)
    this.age[i] = -dt * Math.random();
    this.life[i] = look.life * (0.6 + 0.6 * Math.random()) * (1 - 0.7 * strip);
    this.turn[i] = Math.random() - 0.5;
    this.look[i] = look;
    this.big[i] = BIG[h.size] * (1 - 0.6 * strip); // (atomized)
    this.froze[i] = 0;
    this.form.set(
      [0, 0, Math.random() * 6.3, wet && look.wet ? -1 : look.shape],
      i * 4,
    );
    this.alive = Math.max(this.alive, this.life[i] + dt);
  }

  /** How much the air going by tears at it, 0..1. */
  private torn(air: VentAir) {
    return air.thick * Math.min(1, Math.hypot(...air.stream) / TORN);
  }

  /** m/s the ship has gained on what is loose since the last frame. */
  private push(dt: number, air: VentAir): Vec3 {
    const was = this.pushed;
    this.pushed = [...air.dv];
    if (!was) return [0, 0, 0];
    const d = minus(air.dv, was);
    const n = Math.hypot(...d);
    if (n >= 100 || n === 0) return [0, 0, 0]; // (more at once: another ship, or one loaded)
    return scale(d, Math.max(1, Math.min(SWAY, (SWAYS * dt) / n)));
  }

  private emit(
    dt: number,
    holes: LeakHole[],
    air: VentAir,
    haze: GasHaze,
    wet: boolean,
  ) {
    for (const h of holes) {
      const look = LOOKS[h.what] ?? OTHER;
      let o = this.owed.get(h.key);
      if (!o) this.owed.set(h.key, (o = [0, 0]));
      // (less gets out of the cabin against the air outside)
      const press = h.what === "air" ? 1 - 0.7 * air.thick : 1;
      o[0] += RATE[h.size] * press * (wet && look.wet ? WET_MORE : 1) * dt;
      for (; o[0] >= 1; o[0]--) this.one(h, look, air, dt, wet);
      o[1] += MOTES[h.size] * press * dt;
      const n = Math.floor(o[1]);
      o[1] -= n;
      if (n) haze.out(h.at, h.out, n, 1.2);
    }
  }

  /**
   * Each frame. dt: s of the ship's time. where: the middle of the ship flown, in the scene. eye: the camera, when
   * liquids can be drawn as such (not in a headset, which draws straight into the picture).
   */
  update(
    dt: number,
    holes: LeakHole[],
    air: VentAir,
    where: THREE.Vector3,
    haze: GasHaze,
    eye: THREE.Camera | null,
  ) {
    const push = this.push(dt, air);
    for (let i = 0; i < N * 3; i++) this.drift[i] -= push[i % 3];
    if (dt > 0) this.emit(dt, holes, air, haze, !!eye);
    this.mesh.position.copy(where);
    this.mesh.visible = this.alive > 0;
    liquid.value = eye && this.alive > 0 ? 1 : 0;
    if (this.alive <= 0) return;
    this.alive -= dt;
    const away = eye ? this.away.copy(eye.quaternion).invert() : null;
    const lit = 0.3 + 0.7 * air.light;
    const drag = Math.max(0, 1 - 0.8 * air.thick * dt);
    const strip = this.torn(air);
    const past = Math.hypot(...air.stream) || 1;
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) continue;
      this.age[i] += dt;
      if (this.age[i] < 0) continue;
      if (this.froze[i]) {
        this.flake(i, dt, lit);
        continue;
      }
      const u = this.age[i] / this.life[i];
      if (u >= 1) {
        this.life[i] = 0;
        this.form[i * 4] = this.form[i * 4 + 1] = 0;
        continue;
      }
      const look = this.look[i];
      // (a liquid with nothing round it freezes: whiter and slower, until it breaks up)
      const cold = look.wet ? 1 - air.thick : 0;
      const ice = cold * THREE.MathUtils.smoothstep(u, 0.2, BREAKS_AT);
      if (cold > 0.5 && u > BREAKS_AT) {
        this.freeze(i);
        continue;
      }
      // (heavy or light against the air, where there is air and something to weigh it)
      const sink = (-look.sink * 2 * air.thick * dt * air.weight) / 9.8;
      // (standing, it is weight that pulls at it; flying, the ship's pushes, above)
      const fall = air.stands ? air.fall : [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        this.pos[i * 3 + k] +=
          (this.vel[i * 3 + k] + this.drift[i * 3 + k]) * dt;
        this.drift[i * 3 + k] *= drag;
        this.vel[i * 3 + k] =
          this.vel[i * 3 + k] * drag * Math.max(0, 1 - 1.6 * ice * dt) +
          (fall[k] + (air.stream[k] / past) * DRAG * strip) * dt +
          air.up[k] * sink;
      }
      const wide =
        (look.size[0] + (look.size[1] - look.size[0]) * u) * this.big[i];
      const wet = this.form[i * 4 + 3] < 0;
      if (wet && away) this.drop(i, wide, u, away);
      else {
        this.form[i * 4] = wide;
        this.form[i * 4 + 1] = wide * look.flat;
        this.form[i * 4 + 2] += this.turn[i] * dt;
      }
      const t = look.to ? THREE.MathUtils.smoothstep(u, 0.4, 0.85) : 0;
      const [r, g, b] = look.color;
      const [tr, tg, tb] = look.to ?? look.color;
      this.col.set(
        [
          THREE.MathUtils.lerp(r + (tr - r) * t, ICE[0], ice) * lit,
          THREE.MathUtils.lerp(g + (tg - g) * t, ICE[1], ice) * lit,
          THREE.MathUtils.lerp(b + (tb - b) * t, ICE[2], ice) * lit,
          // (a drop keeps its strength and shrinks away; the rest thins)
          wet
            ? 0.9
            : look.alpha * Math.min(1, u * 10) * Math.min(1, (1 - u) * 2),
        ],
        i * 4,
      );
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }

  /** It turns to a flake of ice, which leaves the liquid: hard-edged, tumbling, knocked a little off its way. */
  private freeze(i: number) {
    this.froze[i] = this.age[i];
    const size = (0.08 + 0.2 * Math.random()) * (0.5 + this.big[i]);
    this.form.set([size, size, Math.random() * 6.3, SHARD], i * 4);
    this.turn[i] = (Math.random() - 0.5) * 9;
    for (let k = 0; k < 3; k++)
      this.vel[i * 3 + k] =
        this.vel[i * 3 + k] * 0.45 + (Math.random() - 0.5) * 0.7;
    this.col.set([...ICE, 0], i * 4);
    this.alive = Math.max(this.alive, ICE_LIFE);
  }

  private flake(i: number, dt: number, lit: number) {
    const u = (this.age[i] - this.froze[i]) / ICE_LIFE;
    if (u >= 1) {
      this.life[i] = 0;
      this.form[i * 4] = this.form[i * 4 + 1] = 0;
      return;
    }
    for (let k = 0; k < 3; k++)
      this.pos[i * 3 + k] += (this.vel[i * 3 + k] + this.drift[i * 3 + k]) * dt;
    this.form[i * 4 + 2] += this.turn[i] * dt;
    // (a face catching the sun as it tumbles)
    const shine =
      lit * (1 + 1.2 * Math.max(0, Math.sin(this.form[i * 4 + 2] * 2)) ** 6);
    const fade = 0.9 * Math.min(1, (1 - u) * 2);
    this.col.set([ICE[0] * shine, ICE[1] * shine, ICE[2] * shine, fade], i * 4);
  }

  /** A blob of liquid: long along the way it goes on the screen, shrinking at its end. */
  private drop(i: number, wide: number, u: number, away: THREE.Quaternion) {
    const v = this.way
      .fromArray(this.vel, i * 3)
      .add(this.pull.fromArray(this.drift, i * 3))
      .applyQuaternion(away);
    const across = Math.hypot(v.x, v.y);
    const size = wide * WET_WIDE * (1 - u * u * u);
    const long = 1 + Math.min(WET_LONG, across * 0.35);
    this.form[i * 4] = size * long;
    this.form[i * 4 + 1] = size / Math.sqrt(long);
    this.form[i * 4 + 2] = Math.atan2(v.y, v.x);
  }

  clear() {
    liquid.value = 0;
    this.life.fill(0);
    this.form.fill(0);
    this.alive = 0;
    this.pushed = null;
    this.owed.clear();
    for (const a of this.attrs) a.needsUpdate = true;
  }
}
