import * as THREE from "three/webgpu";
import {
  attribute,
  cos,
  exp,
  float,
  length,
  mix,
  sin,
  smoothstep,
  step,
  uniform,
  uv,
  vec3,
} from "three/tsl";
import { Q } from "../quality";
import type { Vec3 } from "../sim/vec";
import { fxMaterial, toFx } from "./fx";

/**
 * The gas a ship has let out in space, lit by the sun: fine motes that come a moment after the puff, curl about and thin
 * away. Looks only. It builds up while thrusters and vents go on and is always going. One draw, and nothing to do for a
 * mote after it is let out: where it is is worked out as it is drawn. How many at most: Quality.haze (none on low). With
 * few, they are soft and faint; with many, much finer. A mote goes on as the ship was going when it was let out: the ship
 * burning leaves it behind, and one that turns as it lets gas out flings it round. No two puffs are alike, and a slow
 * gusting runs over them all, or a steady leak or a timed vent would trail a string of the same shape.
 */
const MOST = 10_000;
/** At this many and up they are fine ones. */
const FINE = 2000;
/** Of a mote, soft or fine: m across as it is let out, how much more as it ages, and how much it shows. */
const SOFT = [0.22, 0.5, 0.13 / 3];
const SMALL = [0.07, 0.15, 0.13];
/** s from a puff to the first of its motes, and how much later the last. */
const LATE = 0.6;
const SPREAD = 0.9;
/** s a mote lasts, at least, and how much longer some do. */
const LIFE = 5;
const LONGER = 5;
/** For a jetpack: everything this much smaller, narrower and sooner over, how a mote looks, and how many at most. */
const PACK = { size: 0.3, tight: 0.7, soon: 0.5, most: 1500 };
const PUFFS = [0.2, 1.4, 0.03];
/** Smooth noise along a line, 0..1. */
const hash = (i: number) => {
  const s = Math.sin(i * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
function noise(t: number) {
  const i = Math.floor(t);
  const u = t - i;
  return hash(i) + (hash(i + 1) - hash(i)) * u * u * (3 - 2 * u);
}

/** Thrusters firing: where their mouths are and which way their gas goes, in the craft's axes, and how hard. */
export interface Firing {
  at: THREE.Vector3;
  out: THREE.Vector3;
  k: number;
}

export class GasHaze {
  readonly mesh: THREE.Sprite;
  /** 0..1: how much sun there is on it, and whether it is out of the air. */
  light = 0;
  /** Where each mote was let out (from the middle of the ship, world axes) and when; how it goes and how long it lasts. */
  private from: Float32Array;
  private way: Float32Array;
  private attrs: THREE.InstancedBufferAttribute[];
  /** What the ship has been pushed by (m/s), and how far that has taken it, since there was last nothing to see. */
  private gained = new THREE.Vector3();
  private moved = new THREE.Vector3();
  private dv: Vec3 | null = null;
  private spin = new THREE.Vector3();
  /** Of each mote, what says how far the ship has since gone from it. */
  private back: Float32Array;
  private pace: Float32Array;
  private readonly uMoved = uniform(new THREE.Vector3());
  private next = 0;
  private now = 0;
  /** s, never started over as `now` is: where the gusting has got to. */
  private clock = 0;
  private until = 0;
  /** Motes owed by thrusters that fire too gently for a whole one a frame. */
  private owed = 0;
  private level: number[] = [];
  private readonly uNow = uniform(0);
  private readonly uLight = uniform(0);
  private readonly uSize = uniform(SOFT[0]);
  private readonly uGrow = uniform(SOFT[1]);
  private readonly uShows = uniform(SOFT[2]);

  private readonly most: number;
  private readonly by: { size: number; tight: number; soon: number };
  /** pack: what a jetpack lets out, not a ship. */
  constructor(private readonly pack = false) {
    this.by = pack ? PACK : { size: 1, tight: 1, soon: 1 };
    const { size } = this.by;
    this.most = pack ? PACK.most : MOST;
    this.from = new Float32Array(this.most * 4);
    this.way = new Float32Array(this.most * 4);
    this.back = new Float32Array(this.most * 3);
    this.pace = new Float32Array(this.most * 3);
    const from = new THREE.InstancedBufferAttribute(this.from, 4);
    const way = new THREE.InstancedBufferAttribute(this.way, 4);
    const back = new THREE.InstancedBufferAttribute(this.back, 3);
    const pace = new THREE.InstancedBufferAttribute(this.pace, 3);
    this.attrs = [from, way, back, pace];
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.setAttribute("hazeBorn", from);
    geo.setAttribute("hazeDrift", way);
    geo.setAttribute("hazeBack", back);
    geo.setAttribute("hazePace", pace);
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "add");
    const a = attribute("hazeBorn", "vec4");
    const b = attribute("hazeDrift", "vec4");
    const age = this.uNow.sub(a.w);
    const gone = age.div(b.w).clamp(0, 1);
    const alive = step(0, age).mul(step(age, b.w));
    // It slows, and is carried round by a flow that never heaps up (each part of it turns without the others).
    const at = a.xyz.add(
      b.xyz.mul(
        float(1)
          .sub(exp(age.max(0).mul(-0.5)))
          .div(0.5),
      ),
    );
    const flow = (p: THREE.Node<"vec3">) =>
      vec3(
        sin(p.z).add(cos(p.y)),
        sin(p.x).add(cos(p.z)),
        sin(p.y).add(cos(p.x)),
      );
    const one = flow(
      at.mul(0.9 / size).add(vec3(0, this.uNow.mul(0.2), this.uNow.mul(0.13))),
    );
    const two = flow(at.mul(2 / size).add(one));
    const swirl = age
      .max(0)
      .div(age.max(0).mul(0.2).add(1))
      .mul(0.6 * size);
    // (and left behind by whatever the ship has been pushed by since)
    const left = attribute("hazeBack", "vec3")
      .add(attribute("hazePace", "vec3").mul(this.uNow))
      .sub(this.uMoved);
    mat.positionNode = at.add(one.add(two.mul(0.5)).mul(swirl)).add(left);
    mat.scaleNode = gone.mul(this.uGrow).add(this.uSize).mul(alive);
    // (pale blue, with a little of a soap bubble's colors as it ages)
    const sheen = vec3(0, 2.1, 4.2).add(gone.mul(7)).cos().mul(0.18);
    mat.colorNode = vec3(0.45, 0.72, 1).add(sheen);
    mat.opacityNode = smoothstep(1, 0, length(uv().sub(0.5)).mul(2)).mul(
      mix(float(0), this.uShows, smoothstep(0, 0.2, gone))
        .mul(float(1).sub(gone))
        .mul(alive)
        .mul(this.uLight),
    );
    this.mesh = new THREE.Sprite(mat);
    this.mesh.geometry = geo;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  /**
   * Gas let out at `at` (from the middle of the ship, world axes), going `out` at about `speed` m/s. About n motes of it,
   * wait s from now.
   */
  out(at: Vec3, out: Vec3, n: number, speed: number, wait = 0) {
    const most = Math.min(this.most, Q().haze);
    const { size, tight, soon } = this.by;
    if (!most || this.light <= 0 || n < 1) return;
    // (fine ones are many more to the same gas)
    const t = this.clock;
    const much =
      (0.5 + 0.8 * Math.random()) * (0.2 + 1.6 * noise(t * 1.3) ** 2);
    const many = (most >= FINE ? n * 8 : n) * much;
    const count = Math.min(most, Math.floor(many + Math.random()));
    if (!count) return;
    // (how widely it scatters, over how long it comes out and after how long, and which way the whole puff leans)
    const wide = (0.7 + 2.3 * Math.random() ** 2) * tight;
    const over = SPREAD * (0.4 + 3 * Math.random()) * soon;
    const after = wait + (LATE + 1.4 * Math.random() ** 2) * soon;
    const [lx, ly, lz] = [1, 2, 3].map(
      (k) => 1.4 * (noise(t * 0.9 + 7.3 * k) - 0.5),
    );
    const lean = [lx, ly, lz];
    const push = speed * (0.5 + noise(t * 0.7 + 3.1));
    const first = this.next % most;
    for (let k = 0; k < count; k++) {
      const i = this.next++ % most;
      const born = this.now + after + Math.random() * over;
      const life = (LIFE + Math.random() * LONGER) * soon;
      const fast = push * (0.3 + Math.random());
      this.from.set(
        [...at.map((x) => x + (Math.random() - 0.5) * 1.4 * wide * size), born],
        i * 4,
      );
      const [x, y, z] = out.map(
        (c, j) =>
          (c + lean[j] * tight + (Math.random() - 0.5) * 1.6 * wide) * fast,
      );
      // (its mouth was going round with the ship)
      const [sx, sy, sz] = this.spin
        .clone()
        .cross(new THREE.Vector3(...at))
        .toArray();
      this.way.set([x + sx, y + sy, z + sz, life], i * 4);
      const v = this.gained;
      this.back.set(
        this.moved.clone().addScaledVector(v, -this.now).toArray(),
        i * 3,
      );
      this.pace.set(v.toArray(), i * 3);
      this.until = Math.max(this.until, born + life);
    }
    this.next %= most;
    this.mesh.count = most;
    // (only what was written is sent to the graphics chip: at the end of the ring and, gone round, at its start)
    const to = Math.min(most, first + count);
    for (const a of this.attrs) {
      const w = a.itemSize;
      a.addUpdateRange(first * w, (to - first) * w);
      if (first + count > most) a.addUpdateRange(0, (first + count - most) * w);
      a.needsUpdate = true;
    }
  }

  /**
   * How strongly it shows, in space: most at sunrise and sunset, half as much under a high sun, and at night only by the
   * ship's own lamps. sunlit: how much of the sun is on the ship (0..1); over: how far the sun stands above the horizon
   * seen from here; vacuum: 0 in air, 1 clear of it.
   */
  shows(sunlit: number, over: number, vacuum: number, lamps: boolean) {
    const sun = sunlit * (1 - 0.5 * THREE.MathUtils.smoothstep(over, 0, 0.6));
    this.light = vacuum * Math.max(sun, lamps ? 0.5 : 0);
  }

  /** How the flown ship is going: all its engines and thrusters have pushed it (world axes, m/s) and how it turns (rad/s). */
  goes(dv: Vec3, turning: Vec3, q: THREE.Quaternion) {
    const was = this.dv;
    this.dv = [...dv];
    this.spin.set(...turning).applyQuaternion(q);
    if (!was) return;
    const push = new THREE.Vector3(...dv).sub(new THREE.Vector3(...was));
    if (push.length() < 100) this.gained.add(push); // (more at once: another ship, or one loaded)
  }

  /**
   * What the flown ship lets out that nothing else tells of: thrusters firing, and engines lighting and going out.
   * `middle`: how far up the craft its middle is; q: how it is turned. level: each engine's push, 0..1.
   */
  ship(
    dt: number,
    jets: readonly Firing[],
    engines: readonly { pos: Vec3 }[],
    level: readonly number[] | undefined,
    q: THREE.Quaternion,
    middle: number,
  ) {
    const from = (p: Vec3 | THREE.Vector3, o: THREE.Vector3): [Vec3, Vec3] => {
      const at = Array.isArray(p)
        ? new THREE.Vector3(...p)
        : new THREE.Vector3().copy(p);
      at.y -= middle;
      return [at.applyQuaternion(q).toArray(), o.applyQuaternion(q).toArray()];
    };
    for (const j of jets) {
      this.owed += 45 * j.k * dt;
      const n = Math.floor(this.owed);
      this.owed -= n;
      this.out(...from(j.at, j.out.clone()), n, 1.2);
    }
    const was = this.level;
    this.level = [...(level ?? [])];
    if (was.length !== this.level.length) return; // (another ship: nothing lit just now)
    const changed = engines.filter(
      (_, i) => this.level[i] > 0.01 !== was[i] > 0.01,
    );
    for (const e of changed)
      this.out(
        ...from(e.pos, new THREE.Vector3(0, -1, 0)),
        Math.ceil(300 / changed.length),
        2.2,
      );
  }

  /** Its shader is made when it is first drawn, which takes a moment: with nothing to see, long before there is gas. */
  warm() {
    this.way[3] = -1; // (a mote that never was)
    this.cold = true;
    this.mesh.onAfterRender = () => {
      this.cold = false;
      this.mesh.onAfterRender = () => {};
    };
  }
  cold = false;
  /** Each frame, dt s on. False: there is nothing to see. */
  update(dt: number) {
    this.now += dt;
    this.clock += dt;
    this.moved.addScaledVector(this.gained, dt);
    if (this.now >= this.until) {
      // (nothing left: counted from the start again, so the numbers stay small)
      this.now = this.until = 0;
      this.gained.set(0, 0, 0);
      this.moved.set(0, 0, 0);
    }
    this.uNow.value = this.now;
    this.uMoved.value.copy(this.moved);
    this.uLight.value = this.light;
    [this.uSize.value, this.uGrow.value, this.uShows.value] = this.pack
      ? PUFFS
      : Q().haze >= FINE
        ? SMALL
        : SOFT;
    this.uSize.value *= this.by.size;
    this.uGrow.value *= this.by.size;
    if (this.cold) this.mesh.count = Math.max(1, this.mesh.count);
    this.mesh.visible = this.cold || (this.now < this.until && this.light > 0);
    return this.now < this.until;
  }
  clear() {
    this.until = 0;
    this.dv = null;
    this.level = [];
    this.from.fill(0);
    this.way.fill(0);
    this.mesh.count = 0;
    this.mesh.visible = false;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.needsUpdate = true;
    }
  }
}
