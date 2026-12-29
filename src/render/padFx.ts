import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  float,
  instancedDynamicBufferAttribute,
  length,
  mix,
  select,
  smoothstep,
  step,
  uniform,
  uv,
  vec2,
} from "three/tsl";
import type { PadState } from "../sim/protocol";
import { LIQUID_LAYER, PadSeam, fxMaterial, toFx } from "./fx";
import { blobAt, CLARITY, liquidAt } from "./liquid";
import { PadPool } from "./padPool";
import { HILL, hillUp } from "../terrain/hill";
import { RING, ringUp } from "../terrain/ring";
import { PAD_KINDS, type PadKind, floorOf } from "../terrain/ground";
import { bakedNoise, NOISE_PERIOD } from "./noiseTex";
import { Q } from "../quality";

type Node = any;

const N = 10000;
/** 0 vent vapour (sinks, spreads), 1 water (falls), 2 steam (rises, billows), 3 spray mist (hangs, drifts). (What has landed: padPool.ts.) */
type Kind = 0 | 1 | 2 | 3;
/**
 * The water as separate streaks, and as blobs that join: drops a second from the jets and from the walls, how wide one is
 * as it leaves and at the end, m (a blob shows about half of that), and how much of what is behind it hides.
 */
const STREAKS = {
  jets: 380,
  walls: 800,
  jet: [0.2, 0.34, 0.55],
  wall: [0.1, 0.2, 0.32],
} as const;
/**
 * (As a blob it is a lump of water full of air: it leaves small and swells, by the second number as it lands, m, give or
 * take, until it is absurdly big. That is how much water it is.)
 */
const BLOBS = {
  jets: 760,
  walls: 800,
  jet: [0.6, 5.6, 0.62],
  wall: [1, 4.2, 0.82],
} as const;
/** The same with more of them, where the computer is fast enough. */
const FINE = {
  jets: 1200,
  walls: 1300,
  jet: [0.5, 5.4, 0.55],
  wall: [0.8, 4, 0.78],
} as const;
/** s after it left that a blob is as big as that, and s it takes to flatten out where it lands. */
const SWELLS = 1.3;
/** How clear it is (liquid.ts): more so than plain water, being half air. */
const AIRY = 1.35;
const FLATTENS = 0.5;
/** Of the blobs, those that stay small and fly further: how many, and how wide they get, m. What lands throws up more. */
const BITS = 0.35;
const BIT = 0.75;
/** As one flattens out, steam comes up where it was: one faint puff for so many of them, as each is large and see-through. */
const STEAMS = 1 / 35;
/** Drops a second that land on the deck (each stands for many). */
const FLUNG = 110;
const CLEAR = [0.42, 0.56, 0.66];
const FOAM = [0.93, 0.97, 1];
/** m/s the jets go up at, and in over the deck: a low, heavy gush about 1.5 m high, not a fountain. */
const JET_UP = 4.6;
const JET_IN = 3.6;
/** The walls' water comes out of slots this far apart, m, with gaps between, or it closes into one slab. */
const SLOT = 2.6;

/**
 * Pad effects in the launch gear's frame (X north, Y up, Z east, vehicle on the Y axis, deck at y = 0, flame trench
 * along X, |z| < 4.5, floor ~7 m down): the water deluge, and steam where the exhaust meets the
 * water. (Tanks venting before the countdown: venting.ts.)
 *
 * Eight nozzles round the launch table throw low jets, in under the ship and out over the deck, that tear and fall;
 * sheets pour from the walls of what the fire goes out by. The water is drawn as the ship's leaks are (liquid.ts): blobs
 * that join into one liquid, stretch along their way and pinch off. On Low and in a headset each drop is a streak of its
 * own, stretched along its way on the screen. What lands lies on the ground as a sheet that runs off and dries (padPool.ts). Where the exhaust reaches it, it is thrown outward and turns to steam.
 * Mist and steam are soft noise blobs.
 */
export class PadFx {
  readonly mesh = new THREE.Group();
  private readonly wet: THREE.Sprite;
  private pos = new Float32Array(N * 3);
  private vel = new Float32Array(N * 3);
  private size = new Float32Array(N * 2); // sprite width, height (height stretched along motion)
  private rot = new Float32Array(N);
  private col = new Float32Array(N * 4); // rgb, w = floor(alpha·1000) + seed fraction
  private kindA = new Float32Array(N); // kind, for the shader; under 0: a blob of liquid
  private age = new Float32Array(N).fill(-1);
  private life = new Float32Array(N);
  private s0 = new Float32Array(N);
  private s1 = new Float32Array(N);
  private a0 = new Float32Array(N);
  private kind = new Uint8Array(N);
  private slow = new Float32Array(N); // s it takes to come into sight (steam and mist)
  private flat = new Float32Array(N).fill(-1); // s since this blob landed (-1: it flies)
  private attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  private acc = [0, 0, 0, 0, 0, 0];
  private delugeLeft = 0; // s the deluge keeps running after liftoff
  private delugeOn = 0; // s since the deluge started (jets build up)
  private live = 0;
  /** Its water is drawn as one liquid. */
  private blobs = false;
  /** A water tower feeds it: more water. */
  flood = false;
  /** Its water runs. */
  get flowing() {
    return this.delugeOn > 0;
  }
  private readonly dry: THREE.Sprite;
  private readonly seam = new PadSeam();
  /** What has landed. */
  private readonly pools = [
    new PadPool(PAD_KINDS[2]),
    new PadPool(PAD_KINDS[2], true),
  ];
  private then = -Infinity; // the world's time it was
  private readonly uLight = uniform(1);
  private h = 30;
  private r = 1.85;
  private readonly m3 = new THREE.Matrix3();
  private readonly tv = new THREE.Vector3();

  constructor() {
    const pA = new THREE.InstancedBufferAttribute(this.pos, 3);
    const sA = new THREE.InstancedBufferAttribute(this.size, 2);
    const rA = new THREE.InstancedBufferAttribute(this.rot, 1);
    const cA = new THREE.InstancedBufferAttribute(this.col, 4);
    const kA = new THREE.InstancedBufferAttribute(this.kindA, 1);
    this.attrs = [pA, sA, rA, cA, kA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const k: Node = instancedDynamicBufferAttribute(kA);
    // (a streak of water is no puff)
    const card = this.seam.card(
      instancedDynamicBufferAttribute(pA),
      (instancedDynamicBufferAttribute(sA) as Node).x,
      step(0.5, k.sub(1).abs()),
    );
    // Two sprites over the same numbers, each showing only its kind.
    const made = (wet: boolean) => {
      const m = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
      const size: Node = instancedDynamicBufferAttribute(sA);
      m.positionNode = card.position;
      m.scaleNode = size
        .mul(wet ? step(k, -0.5) : step(-0.5, k))
        .mul(card.scale);
      m.rotationNode = instancedDynamicBufferAttribute(rA);
      const sprite = new THREE.Sprite(m);
      sprite.count = N;
      sprite.frustumCulled = false;
      sprite.renderOrder = 2;
      this.mesh.add(sprite);
      return sprite;
    };
    this.dry = made(false);
    const mat = this.dry.material as unknown as THREE.SpriteNodeMaterial;
    this.wet = made(true);
    const c: Node = instancedDynamicBufferAttribute(cA);
    const p = uv().sub(0.5).mul(2);
    const r = length(p);
    const seed = c.w.fract();
    const lump = bakedNoise(
      uv()
        .mul(2.6)
        .add(
          vec2(seed.mul(NOISE_PERIOD), seed.mul(5.1).fract().mul(NOISE_PERIOD)),
        ),
    );
    // Soft billow (vapour, steam, mist): a noisy round blob.
    const blob = smoothstep(1, 0.15, r.add(lump.sub(0.5).mul(0.6))).mul(
      smoothstep(1, 0.3, r), // (nothing left at the card's own edge)
    );
    // Water streak: a hard core with a slightly brighter rim (a falling drop catches the light on
    // its edges), ragged along its length by the noise so a rope of drops reads as breaking up.
    const streak = smoothstep(1, 0.55, r.add(lump.sub(0.5).mul(0.35)));
    const rim = smoothstep(0.35, 0.85, r).mul(streak);
    const water = k.greaterThan(0.5).and(k.lessThan(1.5));
    const shape = select(water, streak, blob);
    mat.colorNode = c.xyz
      .mul(this.uLight)
      .mul(select(water, float(1).add(rim.mul(0.5)), float(1)));
    mat.opacityNode = Fn(() => {
      const a = card.shown(
        shape
          .mul(c.w.floor().div(1000))
          .mul(select(water, mix(float(0.85), float(1), rim), float(1))),
        lump.sub(0.5),
      );
      If(a.lessThan(0.01), () => {
        Discard();
      });
      return a;
    })();
    const liquid = this.wet.material as unknown as THREE.SpriteNodeMaterial;
    liquid.colorNode = c.xyz.mul(this.uLight.max(0.45)); // (at night the pad's lamps are on it)
    // (cut off nowhere by the deck, big as they are)
    liquid.opacityNode = card.shown(
      blobAt(uv().sub(0.5)).mul(c.w.floor().div(1000)),
      float(0),
    );
    this.mesh.rotation.y = Math.PI; // (it is hung up facing south and west: the hill's chute goes east)
    this.mesh.visible = false;
    toFx(this.mesh);
    this.wet.layers.set(LIQUID_LAYER);
    for (const p of this.pools) this.mesh.add(p.mesh); // (with the world, not the effects: it lies flat on it)
  }

  /** Most of the water goes down the trench. What the jets fling beyond it wets the deck on both sides, the less the farther. */
  private wets(dt: number) {
    const { heavy, trench } = this.pad;
    this.flung += FLUNG * dt * (this.flood ? 1.4 : 1);
    for (; this.flung >= 1; this.flung--) {
      const far = Math.random() ** 1.5 * 11;
      if (heavy) {
        const a = Math.random() * 6.28;
        const r = RING.hole + far;
        this.pools[1].land(Math.cos(a) * r, Math.sin(a) * r);
      } else
        this.pools[0].land(
          (Math.random() + Math.random() - 1) * 18,
          (Math.random() < 0.5 ? -1 : 1) * (trench + 0.5 + far),
        );
    }
  }
  private flung = 0;
  /** The lights that glint in what has landed. */
  glints(by: THREE.Light[]) {
    for (const p of this.pools) p.glints(by);
  }

  /** The pad it is at: a camp has no water. */
  pad: PadKind = PAD_KINDS[2];
  setVehicle(h: number, r: number) {
    this.h = h;
    this.r = r;
  }
  /** Some of it lies on the ground. */
  get pooled() {
    return this.pools.some((p) => p.wet);
  }
  /** Nothing flies and nothing lies there, as of the last time it was gone over. */
  private still = false;
  clear() {
    this.still = false;
    this.age.fill(-1);
    this.delugeLeft = 0;
    this.delugeOn = 0;
    this.live = 0;
    for (const p of this.pools) p.clear();
    this.mesh.visible = false;
  }

  /** How high what water lands on is at x, z. */
  private ground(x: number, z: number) {
    const { heavy, raise, trench, half, stand } = this.pad;
    if (heavy) return (heavy === "hill" ? hillUp : ringUp)(x, z, stand) - raise;
    const deck = Math.abs(x) < half && Math.abs(z) < half;
    return deck && Math.abs(z) > trench ? 0 : -raise;
  }

  /** Where the walls' water comes out, t (0..1) along one side or the other, and the way in from there. */
  private lip(t: number, side: number) {
    const { heavy, half, trench } = this.pad;
    const long = half * 1.27;
    const y = -1;
    if (heavy === "ring") {
      const a = (t + (side < 0 ? 1 : 0)) * Math.PI;
      const [x, z] = [Math.cos(a), Math.sin(a)];
      const d = RING.hole - 0.1;
      return { at: [x * d, y, z * d], x: -x, z: -z };
    }
    // (the hill's chute runs east from under the ship)
    if (heavy)
      return {
        at: [side * (HILL.chute.half - 0.1), y, 9 + (t * long) / 2],
        x: -side,
        z: 0,
      };
    return { at: [(t - 0.5) * long, y, side * (trench - 0.1)], x: 0, z: -side };
  }

  /** The exhaust has hold of drop i: it is thrown outward, and may turn to steam. True: it is gone. */
  private blown(i: number, dt: number, firing: number) {
    const v = i * 3;
    const [x, y, z] = [this.pos[v], this.pos[v + 1], this.pos[v + 2]];
    const { heavy, trench } = this.pad;
    const d = Math.hypot(x, z) || 1;
    const below = y < -0.5;
    if (d > this.r + 2.5 && !(below && (heavy || Math.abs(z) < trench)))
      return false;
    const lift = Math.sqrt(firing);
    const push = (below ? 24 : 16) * lift * dt;
    // (below, it leaves the way the fire does)
    const way =
      !below || heavy === "ring"
        ? [x / d, z / d]
        : heavy
          ? [0, 1]
          : [Math.sign(x), 0];
    this.vel[v] += way[0] * push;
    this.vel[v + 2] += way[1] * push;
    this.age[i] += dt * 0.6; // (and shrinks away sooner)
    if (Math.random() > dt * 1.6 * lift) return false;
    this.gone(i);
    if (Math.random() < 0.3)
      this.spawn(
        2,
        [x, y, z],
        [way[0] * 5, 2 + Math.random() * 3, way[1] * 5],
        1.6,
        6,
        0.4,
        2 + Math.random() * 1.5,
      );
    return true;
  }

  /** How big blob i is by now, m. */
  private swollen(i: number) {
    const k = Math.min(1.25, this.age[i] / SWELLS);
    return this.s0[i] + (this.s1[i] - this.s0[i]) * k ** 1.4;
  }
  private gone(i: number) {
    this.age[i] = -1;
    this.size[i * 2] = this.size[i * 2 + 1] = 0;
    this.col[i * 4 + 3] = 0;
  }

  private spawn(
    k: Kind,
    p: [number, number, number],
    v: [number, number, number],
    s0: number,
    s1: number,
    a0: number,
    life: number,
  ) {
    const i = this.next;
    this.next = (this.next + 1) % N;
    this.pos.set(p, i * 3);
    this.vel.set(v, i * 3);
    this.kind[i] = k;
    this.kindA[i] = this.blobs && k === 1 ? -1 : k;
    this.s0[i] = s0;
    this.s1[i] = s1;
    this.a0[i] = a0;
    this.life[i] = life;
    this.age[i] = 0;
    this.flat[i] = -1;
    this.slow[i] = 1 / 6;
    const tint =
      k === 1 ? [0.74, 0.85, 0.95] : k === 3 ? [0.9, 0.94, 1] : [0.95, 0.96, 1];
    this.col.set([tint[0], tint[1], tint[2], Math.random()], i * 4);
    // (clear water and foam side by side, or a sheet of it is one flat color)
    if (this.kindA[i] < 0) {
      const foam = Math.random() ** 1.3;
      for (let c = 0; c < 3; c++)
        this.col[i * 4 + c] = CLEAR[c] + (FOAM[c] - CLEAR[c]) * foam;
    }
  }

  /**
   * dt s; pad: the sim's pad state (null after liftoff); firing: cloudSize (smoke.ts) of engines running near the
   * pad, 0 when none are;
   * light 0..1; camera: to stretch the water along its on-screen motion; liquid: draw it as one (not in a headset, which
   * draws straight into the picture); t: the world's time, s; dries: how fast the weather dries what has landed, 1 on a mild day.
   */
  update(
    dt: number,
    pad: PadState | null,
    firing: number,
    light: number,
    camera: THREE.Camera,
    liquid: boolean,
    t = 0,
    dries = 1,
  ) {
    this.blobs = liquid;
    for (const p of this.pools) p.lie(this.pad);
    this.seam.set(this.pad);
    // (it dried while nobody looked too; a clock that was set back dries nothing)
    const gone = Math.max(dt, Math.min(1e5, t - this.then));
    this.then = t;
    dt = Math.min(dt, 0.1);
    this.uLight.value = 0.15 + 0.85 * light;
    const R = this.r;
    const rnd = (a: number) => (Math.random() - 0.5) * a;
    const rate = (slot: number, perS: number) => {
      this.acc[slot] += dt * perS;
      const n = Math.floor(this.acc[slot]);
      this.acc[slot] -= n;
      return n;
    };

    // Deluge: on from T−3 and for a while after liftoff; the jets build up over the first second.
    if (pad?.deluge) this.delugeLeft = 7;
    else if (!pad && this.delugeLeft > 0) this.delugeLeft -= dt;
    const on = !this.pad.slab && (pad?.deluge || (!pad && this.delugeLeft > 0));
    this.delugeOn = on ? this.delugeOn + dt : 0;
    if (this.still && !on) {
      for (const p of this.pools) p.cool(gone, firing);
      return;
    }
    if (on) {
      this.wets(dt);
      const look = !liquid ? STREAKS : Q().blast > 1 ? FINE : BLOBS;
      const up = Math.min(1, this.delugeOn / 1.2);
      const build = up * (this.flood ? (liquid ? 1.3 : 1.6) : 1);
      // Each nozzle a coherent rope of water: drops leave the same point in nearly the same direction, so the stream
      // stays together and tears only as it flies. (Outside the hole that a heavy pad has.)
      const d = Math.max(R + 3.4, this.pad.heavy ? RING.hole + 0.7 : 0);
      for (let n = rate(1, look.jets * build); n > 0; n--) {
        const a = Math.floor(Math.random() * 8) * (Math.PI / 4) + Math.PI / 8;
        // (most of it in under the ship, the rest out over the deck, which runs with it)
        const inn =
          Math.random() < 0.55
            ? JET_IN * (0.4 + 0.6 * up) + rnd(1.6)
            : -2 - Math.random() * 6 * up;
        const fan = rnd(2.6);
        const wide = 0.75 + Math.random() * 0.5;
        const bit = liquid && Math.random() < BITS;
        const far = bit ? 1.1 + Math.random() * 0.6 : 1;
        this.spawn(
          1,
          [Math.cos(a) * d, 0.4, Math.sin(a) * d],
          [
            (-Math.cos(a) * inn - Math.sin(a) * fan) * far,
            (JET_UP * (0.4 + 0.6 * up) + rnd(1)) * far,
            (-Math.sin(a) * inn + Math.cos(a) * fan) * far,
          ],
          look.jet[0] * wide,
          (bit ? BIT : look.jet[1]) * wide,
          bit ? 0.9 : look.jet[2],
          3,
        );
      }
      // Sheets from the walls.
      const slots = Math.max(2, Math.round((this.pad.half * 1.27) / SLOT));
      const some = (gap: number) =>
        this.lip(
          (Math.floor(Math.random() * slots) +
            gap / 2 +
            Math.random() * (1 - gap)) /
            slots,
          Math.random() < 0.5 ? 1 : -1,
        );
      for (let n = rate(2, look.walls * build); n > 0; n--) {
        const { at, x, z } = some(liquid ? 0.35 : 0);
        const out = 1.6 + Math.random() * (liquid ? 0.8 : 3);
        const wide = 0.75 + Math.random() * 0.5;
        const bit = liquid && Math.random() < BITS;
        const far = bit ? 1.3 + Math.random() : 1;
        this.spawn(
          1,
          [at[0], at[1], at[2]],
          [(x * out + rnd(0.3)) * far, rnd(0.6), (z * out + rnd(0.3)) * far],
          look.wall[0] * wide,
          (bit ? BIT : look.wall[1]) * wide,
          bit ? 0.9 : look.wall[2],
          2.4,
        );
      }
      for (let n = rate(4, 22 * build); n > 0; n--) {
        const { at, x, z } = some(0);
        const out = 1 + Math.random();
        this.spawn(
          3,
          [at[0] + x * 1.1, at[1] - 0.5, at[2] + z * 1.1],
          [x * out + rnd(0.6), 0.6 + Math.random() * 0.6, z * out + rnd(0.6)],
          1.5,
          4,
          0.14,
          2.5 + Math.random(),
        );
      }
      // Steam where the exhaust hits the water: big, bright, billowing up and out of the trench.
      if (firing) {
        for (let n = rate(3, 40); n > 0; n--) {
          const a = Math.random() * Math.PI * 2;
          const d = R + Math.random() * 5;
          const lift = Math.sqrt(firing);
          this.spawn(
            2,
            [Math.cos(a) * d, floorOf(this.pad) + 0.3, Math.sin(a) * d * 0.6],
            [
              (Math.cos(a) * 3 + rnd(2)) * lift,
              (3 + Math.random() * 4) * lift,
              (Math.sin(a) * 2 + rnd(2)) * lift,
            ],
            2.5 * firing,
            11 * firing,
            0.55 * (0.55 + 0.45 * firing),
            3 + Math.random() * 2.5,
          );
        }
      }
    }

    // The gear's frame into the camera's: its turn.
    this.mesh.updateWorldMatrix(true, false);
    this.m3.setFromMatrix4(
      new THREE.Matrix4().multiplyMatrices(
        camera.matrixWorldInverse,
        this.mesh.matrixWorld,
      ),
    );

    this.live = 0;
    for (let i = 0; i < N; i++) {
      if (this.age[i] < 0) {
        if (this.size[i * 2]) {
          this.size[i * 2] = this.size[i * 2 + 1] = 0;
          this.col[i * 4 + 3] = 0;
        }
        continue;
      }
      const u = (this.age[i] += dt) / this.life[i];
      if (u >= 1) {
        this.gone(i);
        continue;
      }
      this.live++;
      const k = this.kind[i];
      const v = i * 3;
      if (this.flat[i] >= 0) {
        this.flat[i] += dt;
        if (this.flat[i] > FLATTENS) {
          this.gone(i);
          continue;
        }
      } else if (k === 1) {
        if (firing && this.blown(i, dt, firing)) continue;
        // (it runs down the ship, not through it)
        const near = Math.hypot(this.pos[v], this.pos[v + 2]);
        if (pad && near < R + 0.3 && this.pos[v + 1] > 0) {
          this.vel[v] = (this.pos[v] / near) * 0.9;
          this.vel[v + 2] = (this.pos[v + 2] / near) * 0.9;
        }
        this.vel[v + 1] -= 9.8 * dt; // water falls
        const d = Math.exp(-0.15 * dt);
        this.vel[v] *= d;
        this.vel[v + 2] *= d;
      } else {
        const drag = Math.exp(-(k === 3 ? 1.6 : 0.5) * dt);
        this.vel[v] *= drag;
        this.vel[v + 2] *= drag;
        this.vel[v + 1] = this.vel[v + 1] * drag + (k === 3 ? 0.15 : 1.2) * dt; // mist hangs, steam rises
      }
      for (let c = 0; c < 3; c++) this.pos[v + c] += this.vel[v + c] * dt;
      // Water lands: it lies there, and some throws up a little spray that hangs as mist.
      const blob = this.kindA[i] < 0;
      // (a blob lands by its underside)
      const under = blob ? this.swollen(i) * 0.25 : 0.15;
      if (
        k === 1 &&
        this.flat[i] < 0 &&
        this.vel[v + 1] < 0 &&
        this.pos[v + 1] < under
      ) {
        const [x, y, z] = [this.pos[v], this.pos[v + 1], this.pos[v + 2]];
        const ground = this.ground(x, z);
        if (y < ground + under) {
          if (y < ground - 1 || !blob) this.gone(i);
          if (y < ground - 1) continue; // (into a wall)
          if (blob) {
            if (this.s1[i] > 2 && Math.random() < 0.5) {
              const a = Math.random() * 6.28;
              const out = 1.5 + Math.random() * 3;
              this.spawn(
                1,
                [x, ground + 0.5, z],
                [Math.cos(a) * out, 2.5 + Math.random() * 3, Math.sin(a) * out],
                0.45,
                BIT,
                0.9,
                2,
              );
            }
            if (this.s1[i] > 2 && Math.random() < STEAMS) {
              const puff = this.next;
              this.spawn(
                2,
                [x, ground + 0.8, z],
                [
                  this.vel[v] * 0.3,
                  2.5 + Math.random() * 2,
                  this.vel[v + 2] * 0.3,
                ],
                2.5,
                9,
                0.17,
                2.2 + Math.random() * 1.2,
              );
              this.slow[puff] = FLATTENS * 1.4;
            }
            // It runs out the way it came, and is flat by the time it stops.
            this.flat[i] = 0;
            this.vel[v] *= 0.5;
            this.vel[v + 1] = (ground + 0.15 - y) / FLATTENS;
            this.vel[v + 2] *= 0.5;
          }
          if (Math.random() < 0.08)
            this.spawn(
              3,
              [x, ground + 0.4, z],
              [rnd(1.6), 0.8 + Math.random() * 1.2, rnd(1.6)],
              0.9,
              3.2,
              0.22,
              1.6 + Math.random() * 1.4,
            );
          this.pools[this.pad.heavy && ground > -0.5 ? 1 : 0].land(x, z);
          if (!blob) continue;
        }
      }
      const s = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(u);
      if (k === 1) {
        // Stretch along the on-screen velocity (a streak: as far as it goes in ~1/30 s).
        this.tv
          .set(this.vel[v], this.vel[v + 1], this.vel[v + 2])
          .applyMatrix3(this.m3);
        const sp = Math.hypot(this.tv.x, this.tv.y);
        this.rot[i] = Math.atan2(-this.tv.x, this.tv.y);
        if (this.kindA[i] < 0) {
          const wide = this.swollen(i);
          const f = this.flat[i] / FLATTENS;
          if (f >= 0) {
            // A disc on the ground, as the camera sees one: wider and wider, and as thin as it looks from there.
            const out = 1 - (1 - f) ** 2;
            const thin = Math.max(0.12, this.m3.elements[5]); // (how far the eye looks down on it)
            this.rot[i] = Math.atan2(-this.m3.elements[3], this.m3.elements[4]);
            this.size[i * 2] = wide * (1 + 0.9 * out);
            this.size[i * 2 + 1] = wide * (1 + (thin * 1.9 - 1) * out);
          } else {
            const long = 1 + Math.min(0.5, (sp * 0.09) / Math.max(1, wide));
            this.size[i * 2] = wide / Math.sqrt(long);
            this.size[i * 2 + 1] = wide * long;
          }
        } else {
          this.size[i * 2] = s;
          this.size[i * 2 + 1] = s + sp * 0.045;
        }
      } else {
        this.rot[i] = (this.col[i * 4 + 3] % 1) * 6.28; // billows: a fixed random turn
        this.size[i * 2] = this.size[i * 2 + 1] = s;
      }
      const fadeIn =
        k === 1
          ? Math.min(1, this.age[i] * 20)
          : Math.min(1, this.age[i] / this.slow[i]);
      const fade =
        this.kindA[i] >= 0
          ? k === 1
            ? 1 - u ** 4
            : (1 - u) ** 1.4
          : this.flat[i] < 0
            ? 1
            : 1 - (this.flat[i] / FLATTENS) ** 1.5;
      const a = this.a0[i] * fadeIn * fade;
      this.col[i * 4 + 3] =
        Math.floor(Math.min(1, a) * 1000) + (this.col[i * 4 + 3] % 1);
    }
    if (this.live || this.mesh.visible)
      for (const at of this.attrs) at.needsUpdate = true;
    const { heavy, trench } = this.pad;
    for (const [top, p] of this.pools.entries())
      p.update(
        dt,
        gone,
        dries,
        firing,
        this.uLight.value,
        (x, z) => {
          const below = !top && (!!heavy || Math.abs(z) < trench);
          const d = Math.hypot(x, z);
          if (below) return d < 28 ? 1 : 0;
          // (on the deck it is the glow beside the fire)
          return 0.25 * Math.max(0, Math.min(1, (R + 11 - d) / 8));
        },
        (x, y, z) =>
          this.spawn(
            2,
            [x, y + 0.2, z],
            [rnd(1), 1 + Math.random() * 1.5, rnd(1)],
            0.8,
            4,
            0.22,
            1.5 + Math.random() * 1.5,
          ),
      );
    this.dry.visible = this.live > 0;
    this.wet.visible = liquid && this.live > 0;
    CLARITY.value = this.wet.visible ? AIRY : 0;
    if (this.wet.visible) liquidAt(this.mesh.getWorldPosition(this.tv), "pad");
    this.still = !this.live && !this.pooled;
    this.mesh.visible = !this.still;
  }
}
