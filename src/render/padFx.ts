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
  uniform,
  uv,
  vec2,
} from "three/tsl";
import type { PadState } from "../sim/protocol";
import { fxMaterial, toFx } from "./fx";
import { HILL } from "../terrain/hill";
import { PAD_KINDS, type PadKind, floorOf } from "../terrain/ground";
import { bakedNoise, NOISE_PERIOD } from "./noiseTex";

type Node = any;

const N = 4200;
/** 0 vent vapour (sinks, spreads), 1 water (ballistic streaks), 2 steam (rises, billows), 3 spray mist (hangs, drifts). */
type Kind = 0 | 1 | 2 | 3;
const DECK = 0;

/**
 * Pad effects in the launch gear's frame (Y up, vehicle on the Y axis, deck at y = 0, flame trench
 * along X, |z| < 4.5, floor ~7 m down): the water deluge, and steam where the exhaust meets the
 * water. (Tanks venting before the countdown: venting.ts.)
 *
 * The water is drawn the way GPU VFX kits draw liquid: each drop is a quad stretched along its
 * on-screen velocity (a streak, not a ball), jets come out as dense coherent ropes that break up
 * as they fly, and every drop that lands throws up a puff of spray mist that hangs and drifts.
 * Mist and steam are soft noise blobs; water is a hard-cored, bright-rimmed streak.
 */
export class PadFx {
  readonly mesh: THREE.Sprite;
  private pos = new Float32Array(N * 3);
  private vel = new Float32Array(N * 3);
  private size = new Float32Array(N * 2); // sprite width, height (height stretched along motion)
  private rot = new Float32Array(N);
  private col = new Float32Array(N * 4); // rgb, w = floor(alpha·1000) + seed fraction
  private kindA = new Float32Array(N); // kind, for the shader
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

  constructor() {
    const pA = new THREE.InstancedBufferAttribute(this.pos, 3);
    const sA = new THREE.InstancedBufferAttribute(this.size, 2);
    const rA = new THREE.InstancedBufferAttribute(this.rot, 1);
    const cA = new THREE.InstancedBufferAttribute(this.col, 4);
    const kA = new THREE.InstancedBufferAttribute(this.kindA, 1);
    this.attrs = [pA, sA, rA, cA, kA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    mat.positionNode = instancedDynamicBufferAttribute(pA);
    mat.scaleNode = instancedDynamicBufferAttribute(sA);
    mat.rotationNode = instancedDynamicBufferAttribute(rA);
    const c: Node = instancedDynamicBufferAttribute(cA);
    const k: Node = instancedDynamicBufferAttribute(kA);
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
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    toFx(this.mesh);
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
    this.kindA[i] = k;
    this.s0[i] = s0;
    this.s1[i] = s1;
    this.a0[i] = a0;
    this.life[i] = life;
    this.age[i] = 0;
    const tint =
      k === 1 ? [0.74, 0.84, 0.95] : k === 3 ? [0.9, 0.94, 1] : [0.95, 0.96, 1];
    this.col.set([tint[0], tint[1], tint[2], Math.random()], i * 4);
  }

  /**
   * dt s; pad: the sim's pad state (null after liftoff); firing: cloudSize (smoke.ts) of engines running near the
   * pad, 0 when none are;
   * light 0..1; camera: to stretch the water streaks along their on-screen motion.
   */
  update(
    dt: number,
    pad: PadState | null,
    firing: number,
    light: number,
    camera?: THREE.Camera,
  ) {
    dt = Math.min(dt, 0.1);
    this.uLight.value = 0.15 + 0.85 * light;
    const R = this.r;
    const { heavy } = this.pad;
    const TRENCH_Z = heavy ? HILL.chute.half : this.pad.trench;
    const FLOOR = -this.pad.raise;
    const long = this.pad.half * 1.27;
    /** Along a trench, x north, z across it; a hill's chute runs east from under the ship, and a ring has its water on the floor under it. */
    const lie = (x: number, y: number, z: number): [number, number, number] =>
      heavy === "hill"
        ? [z, y, Math.abs(x) + 9]
        : heavy
          ? [x * 0.25, y + FLOOR + 2, z]
          : [x, y, z];
    const go = (x: number, y: number, z: number): [number, number, number] =>
      heavy === "hill" ? [z, y, x] : [x, y, z];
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
      const build = Math.min(1, this.delugeOn / 1.2) * (this.flood ? 1.6 : 1);
      // Eight nozzles round the launch table, each a coherent rope of water: drops leave the same
      // point in nearly the same direction, so the stream stays together and fans out as it flies.
      for (let n = rate(1, 420 * build); n > 0; n--) {
        const j = Math.floor(Math.random() * 8);
        const a = j * (Math.PI / 4) + Math.PI / 8;
        const d = R + 3.4;
        const up = 8.5 + rnd(0.6);
        const inn = 2.6 + rnd(0.3);
        const sp = 0.25;
        this.spawn(
          1,
          [Math.cos(a) * d, 0.4, Math.sin(a) * d],
          [-Math.cos(a) * inn + rnd(sp), up, -Math.sin(a) * inn + rnd(sp)],
          0.2,
          0.34,
          0.55,
          2.2,
        );
      }
      // Curtains across the trench from both walls: slot nozzles throw a fine, fast fan of spray
      // (many small, faint drops: a sheet, not chips) with a mist haze over it.
      for (let n = rate(2, 900 * build); n > 0; n--) {
        const side = Math.random() < 0.5 ? 1 : -1;
        const x = (Math.random() - 0.5) * long;
        this.spawn(
          1,
          lie(x, -1.0, side * (TRENCH_Z - 0.1)),
          go(
            rnd(0.3),
            1.2 + Math.random() * 1.4,
            -side * (4 + Math.random() * 3),
          ),
          0.1,
          0.2,
          0.32,
          1.6,
        );
      }
      for (let n = rate(4, 22 * build); n > 0; n--) {
        const side = Math.random() < 0.5 ? 1 : -1;
        const x = (Math.random() - 0.5) * long;
        this.spawn(
          3,
          lie(x, -1.5, side * (TRENCH_Z - 1.2)),
          go(rnd(0.6), 0.6 + Math.random() * 0.6, -side * (1 + Math.random())),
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

    // Camera-space basis for the streaks: the gear frame's rotation into view space.
    let haveCam = false;
    if (camera) {
      this.mesh.updateWorldMatrix(true, false);
      this.m3.setFromMatrix4(
        new THREE.Matrix4().multiplyMatrices(
          camera.matrixWorldInverse,
          this.mesh.matrixWorld,
        ),
      );
      haveCam = true;
    }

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
        this.age[i] = -1;
        this.size[i * 2] = this.size[i * 2 + 1] = 0;
        this.col[i * 4 + 3] = 0;
        continue;
      }
      this.live++;
      const k = this.kind[i];
      const v = i * 3;
      if (k === 1) {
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
      // Water lands: on the deck outside the trench, or on the trench floor. Each landing throws up
      // a little spray (a few drops become mist that hangs and drifts).
      if (k === 1) {
        const y = this.pos[v + 1];
        const inTrench = Math.abs(this.pos[v + 2]) < TRENCH_Z;
        const ground = inTrench ? FLOOR : DECK;
        if (y < ground + 0.15 && this.vel[v + 1] < 0) {
          this.age[i] = -1;
          this.size[i * 2] = this.size[i * 2 + 1] = 0;
          this.col[i * 4 + 3] = 0;
          if (Math.random() < 0.12) {
            this.spawn(
              3,
              [this.pos[v], ground + 0.4, this.pos[v + 2]],
              [rnd(1.6), 0.8 + Math.random() * 1.2, rnd(1.6)],
              0.9,
              3.2,
              0.22,
              1.6 + Math.random() * 1.4,
            );
          }
          continue;
        }
      }
      const s = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(u);
      if (k === 1 && haveCam) {
        // Stretch along the on-screen velocity: length ≈ distance travelled in ~1/30 s.
        this.tv
          .set(this.vel[v], this.vel[v + 1], this.vel[v + 2])
          .applyMatrix3(this.m3);
        const sp = Math.hypot(this.tv.x, this.tv.y);
        this.rot[i] = Math.atan2(-this.tv.x, this.tv.y);
        this.size[i * 2] = s;
        this.size[i * 2 + 1] = s + sp * 0.045;
      } else {
        this.rot[i] = (this.col[i * 4 + 3] % 1) * 6.28; // billows: a fixed random turn
        this.size[i * 2] = this.size[i * 2 + 1] = s;
      }
      const fadeIn =
        k === 1 ? Math.min(1, this.age[i] * 20) : Math.min(1, this.age[i] * 6);
      const a = this.a0[i] * fadeIn * (k === 1 ? 1 - u ** 4 : (1 - u) ** 1.4);
      this.col[i * 4 + 3] =
        Math.floor(Math.min(1, a) * 1000) + (this.col[i * 4 + 3] % 1);
    }
    if (this.live || this.mesh.visible)
      for (const at of this.attrs) at.needsUpdate = true;
    this.mesh.visible = this.live > 0;
  }
}
