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
import { LIQUID_LAYER, fxMaterial, toFx } from "./fx";
import { blobAt } from "./liquid";
import { HILL, hillUp } from "../terrain/hill";
import { RING, ringUp } from "../terrain/ring";
import { PAD_KINDS, type PadKind, floorOf } from "../terrain/ground";
import { bakedNoise, NOISE_PERIOD } from "./noiseTex";

type Node = any;

const N = 4200;
/** 0 vent vapour (sinks, spreads), 1 water (falls), 2 steam (rises, billows), 3 spray mist (hangs, drifts), 4 water that has landed and spreads flat. */
type Kind = 0 | 1 | 2 | 3 | 4;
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
const BLOBS = {
  jets: 420,
  walls: 640,
  jet: [0.75, 1.25, 0.85],
  wall: [0.8, 1.3, 0.85],
} as const;
const CLEAR = [0.2, 0.42, 0.58];
const FOAM = [0.9, 0.96, 1];
/** m/s the jets go up at, and in over the deck: 6 or 7 m high. */
const JET_UP = 11.3;
const JET_IN = 1.5;
/** The walls' water comes out of slots this far apart, m, with gaps between, or it closes into one slab. */
const SLOT = 2.6;

/**
 * Pad effects in the launch gear's frame (X north, Y up, Z east, vehicle on the Y axis, deck at y = 0, flame trench
 * along X, |z| < 4.5, floor ~7 m down): the water deluge, and steam where the exhaust meets the
 * water. (Tanks venting before the countdown: venting.ts.)
 *
 * Eight nozzles round the launch table throw jets that arch in, tear and fall; sheets pour from the walls of what the
 * fire goes out by. The water is drawn as the ship's leaks are (liquid.ts): blobs that join into one liquid, stretch
 * along their way and pinch off, and spread flat where they land. On Low and in a headset each drop is a streak of its
 * own, stretched along its way on the screen. Where the exhaust reaches it, it is thrown outward and turns to steam.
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
  private readonly uLight = uniform(1);
  private h = 30;
  private r = 1.85;
  private readonly m3 = new THREE.Matrix3();
  private readonly tv = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();

  constructor() {
    const pA = new THREE.InstancedBufferAttribute(this.pos, 3);
    const sA = new THREE.InstancedBufferAttribute(this.size, 2);
    const rA = new THREE.InstancedBufferAttribute(this.rot, 1);
    const cA = new THREE.InstancedBufferAttribute(this.col, 4);
    const kA = new THREE.InstancedBufferAttribute(this.kindA, 1);
    this.attrs = [pA, sA, rA, cA, kA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const k: Node = instancedDynamicBufferAttribute(kA);
    // Two sprites over the same numbers, each showing only its kind.
    const made = (wet: boolean) => {
      const m = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
      m.positionNode = instancedDynamicBufferAttribute(pA);
      m.scaleNode = (instancedDynamicBufferAttribute(sA) as Node).mul(
        wet ? step(k, -0.5) : step(-0.5, k),
      );
      m.rotationNode = instancedDynamicBufferAttribute(rA);
      const sprite = new THREE.Sprite(m);
      sprite.count = N;
      sprite.frustumCulled = false;
      sprite.renderOrder = 2;
      this.mesh.add(sprite);
      return sprite;
    };
    const mat = made(false).material as unknown as THREE.SpriteNodeMaterial;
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
    const blob = smoothstep(1, 0.15, r.add(lump.sub(0.5).mul(0.6)));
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
      const a = shape
        .mul(c.w.floor().div(1000))
        .mul(select(water, mix(float(0.85), float(1), rim), float(1)));
      If(a.lessThan(0.01), () => {
        Discard();
      });
      return a;
    })();
    const liquid = this.wet.material as unknown as THREE.SpriteNodeMaterial;
    liquid.colorNode = c.xyz.mul(this.uLight.max(0.45)); // (at night the pad's lamps are on it)
    liquid.opacityNode = blobAt(uv().sub(0.5)).mul(c.w.floor().div(1000));
    this.mesh.rotation.y = Math.PI; // (it is hung up facing south and west: the hill's chute goes east)
    this.mesh.visible = false;
    toFx(this.mesh);
    this.wet.layers.set(LIQUID_LAYER);
  }

  /** The pad it is at: a camp has no water. */
  pad: PadKind = PAD_KINDS[2];
  setVehicle(h: number, r: number) {
    this.h = h;
    this.r = r;
  }
  clear() {
    this.age.fill(-1);
    this.delugeLeft = 0;
    this.delugeOn = 0;
    this.live = 0;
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
    this.kindA[i] = this.blobs && (k === 1 || k === 4) ? -1 : k;
    this.s0[i] = s0;
    this.s1[i] = s1;
    this.a0[i] = a0;
    this.life[i] = life;
    this.age[i] = 0;
    const tint =
      k === 1 || k === 4
        ? [0.74, 0.84, 0.95]
        : k === 3
          ? [0.9, 0.94, 1]
          : [0.95, 0.96, 1];
    this.col.set([tint[0], tint[1], tint[2], Math.random()], i * 4);
    // (clear water and foam side by side, or a sheet of it is one flat color)
    if (this.kindA[i] < 0) {
      const foam = Math.random() ** 2;
      for (let c = 0; c < 3; c++)
        this.col[i * 4 + c] = CLEAR[c] + (FOAM[c] - CLEAR[c]) * foam;
    }
  }

  /**
   * dt s; pad: the sim's pad state (null after liftoff); firing: cloudSize (smoke.ts) of engines running near the
   * pad, 0 when none are;
   * light 0..1; camera: to stretch the water along its on-screen motion; liquid: draw it as one (not in a headset, which
   * draws straight into the picture).
   */
  update(
    dt: number,
    pad: PadState | null,
    firing: number,
    light: number,
    camera: THREE.Camera,
    liquid: boolean,
  ) {
    this.blobs = liquid;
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
    if (on) {
      const look = liquid ? BLOBS : STREAKS;
      const up = Math.min(1, this.delugeOn / 1.2);
      const build = up * (this.flood ? (liquid ? 1.3 : 1.6) : 1);
      // Each nozzle a coherent rope of water: drops leave the same point in nearly the same direction, so the stream
      // stays together and tears only as it flies. (Outside the hole that a heavy pad has.)
      const d = Math.max(R + 3.4, this.pad.heavy ? RING.hole + 0.7 : 0);
      for (let n = rate(1, look.jets * build); n > 0; n--) {
        const a = Math.floor(Math.random() * 8) * (Math.PI / 4) + Math.PI / 8;
        const inn = JET_IN + rnd(0.5);
        const wide = 0.75 + Math.random() * 0.5;
        this.spawn(
          1,
          [Math.cos(a) * d, 0.4, Math.sin(a) * d],
          [
            -Math.cos(a) * inn + rnd(0.7),
            JET_UP * (0.4 + 0.6 * up) + rnd(1.2),
            -Math.sin(a) * inn + rnd(0.7),
          ],
          look.jet[0] * wide,
          look.jet[1] * wide,
          look.jet[2],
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
        this.spawn(
          1,
          [at[0], at[1], at[2]],
          [x * out + rnd(0.3), rnd(0.6), z * out + rnd(0.3)],
          look.wall[0] * wide,
          look.wall[1] * wide,
          look.wall[2],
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

    // The gear's frame into the camera's: its turn, the way up in it, and where the eye is.
    this.mesh.updateWorldMatrix(true, false);
    this.m3.setFromMatrix4(
      new THREE.Matrix4().multiplyMatrices(
        camera.matrixWorldInverse,
        this.mesh.matrixWorld,
      ),
    );
    const eye = this.mesh.worldToLocal(
      this.eye.setFromMatrixPosition(camera.matrixWorld),
    );
    this.tv.set(0, 1, 0).applyMatrix3(this.m3);
    const level = Math.atan2(-this.tv.x, this.tv.y);
    const lean = Math.min(1, Math.abs(this.tv.z));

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
      if (k === 1) {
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
      } else if (k !== 4) {
        const drag = Math.exp(-(k === 3 ? 1.6 : 0.5) * dt);
        this.vel[v] *= drag;
        this.vel[v + 2] *= drag;
        this.vel[v + 1] = this.vel[v + 1] * drag + (k === 3 ? 0.15 : 1.2) * dt; // mist hangs, steam rises
      }
      for (let c = 0; c < 3; c++) this.pos[v + c] += this.vel[v + c] * dt;
      // Water lands: it spreads flat for a moment, or throws up a little spray that hangs as mist.
      if (k === 1 && this.vel[v + 1] < 0 && this.pos[v + 1] < 0.15) {
        const [x, y, z] = [this.pos[v], this.pos[v + 1], this.pos[v + 2]];
        const ground = this.ground(x, z);
        if (y < ground + 0.15) {
          this.gone(i);
          if (y < ground - 1) continue; // (into a wall)
          if (Math.random() < (liquid ? 0.18 : 0.12))
            this.spawn(
              3,
              [x, ground + 0.4, z],
              [rnd(1.6), 0.8 + Math.random() * 1.2, rnd(1.6)],
              0.9,
              3.2,
              0.22,
              1.6 + Math.random() * 1.4,
            );
          else if (liquid && Math.random() < 0.5) {
            // (a little toward the eye, or the ground hides its near half)
            const at = this.tv.set(x, ground + 0.1, z);
            at.addScaledVector(eye.clone().sub(at).normalize(), 1.4);
            this.spawn(
              4,
              [at.x, at.y, at.z],
              [
                this.vel[v] * 0.4 + rnd(1.5),
                0,
                this.vel[v + 2] * 0.4 + rnd(1.5),
              ],
              1.2,
              3.6,
              0.9,
              0.45 + Math.random() * 0.35,
            );
          }
          continue;
        }
      }
      const s = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(u);
      if (k === 4) {
        // Flat on the ground: as low as it is seen from the side.
        this.rot[i] = level;
        this.size[i * 2] = s;
        this.size[i * 2 + 1] = s * Math.max(0.12, lean);
      } else if (k === 1) {
        // Stretch along the on-screen velocity (a streak: as far as it goes in ~1/30 s).
        this.tv
          .set(this.vel[v], this.vel[v + 1], this.vel[v + 2])
          .applyMatrix3(this.m3);
        const sp = Math.hypot(this.tv.x, this.tv.y);
        this.rot[i] = Math.atan2(-this.tv.x, this.tv.y);
        if (this.kindA[i] < 0) {
          const long = 1 + Math.min(1.5, sp * 0.11);
          const wide = s * (1 - u ** 3);
          this.size[i * 2] = wide / Math.sqrt(long);
          this.size[i * 2 + 1] = wide * long;
        } else {
          this.size[i * 2] = s;
          this.size[i * 2 + 1] = s + sp * 0.045;
        }
      } else {
        this.rot[i] = (this.col[i * 4 + 3] % 1) * 6.28; // billows: a fixed random turn
        this.size[i * 2] = this.size[i * 2 + 1] = s;
      }
      const fadeIn =
        k === 1 || k === 4
          ? Math.min(1, this.age[i] * 20)
          : Math.min(1, this.age[i] * 6);
      const fade =
        this.kindA[i] >= 0
          ? k === 1
            ? 1 - u ** 4
            : (1 - u) ** 1.4
          : k === 4
            ? 1 - 0.6 * u
            : 1; // (a blob shrinks away)
      const a = this.a0[i] * fadeIn * fade;
      this.col[i * 4 + 3] =
        Math.floor(Math.min(1, a) * 1000) + (this.col[i * 4 + 3] % 1);
    }
    if (this.live || this.mesh.visible)
      for (const at of this.attrs) at.needsUpdate = true;
    this.mesh.visible = this.live > 0;
    this.wet.visible = liquid;
  }
}
