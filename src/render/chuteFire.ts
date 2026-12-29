import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  time,
  uv,
  vec2,
} from "three/tsl";
import { bakedNoise } from "./noiseTex";
import { fxMaterial, toFx } from "./fx";
import { fireColor } from "./wreck";

type Node = any;

const N = 240;

/**
 * Flames and molten drips off a burning parachute: CPU billboards in the cloth's sim frame (world
 * axes, origin at the attach point), one instanced additive draw, hidden while nothing burns.
 * Flame tongues are noise-torn discs scrolling up their own sprite, coloured white-yellow → orange →
 * deep red with age (the wreck's fire ramp); drips are small bright points that fall and cool.
 */
export class ChuteFire {
  readonly mesh: THREE.Sprite;
  private readonly p = new Float32Array(N * 3); // sim frame
  private readonly v = new Float32Array(N * 3);
  private readonly age = new Float32Array(N);
  private readonly life = new Float32Array(N).fill(-1);
  private readonly s0 = new Float32Array(N);
  private readonly drip = new Uint8Array(N);
  // Drawn: vessel axes.
  private readonly dp = new Float32Array(N * 3);
  private readonly ds = new Float32Array(N);
  private readonly dc = new Float32Array(N * 4);
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  live = 0;

  constructor() {
    const pA = new THREE.InstancedBufferAttribute(this.dp, 3);
    const sA = new THREE.InstancedBufferAttribute(this.ds, 1);
    const cA = new THREE.InstancedBufferAttribute(this.dc, 4);
    this.attrs = [pA, sA, cA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "add");
    mat.positionNode = instancedDynamicBufferAttribute(pA);
    mat.scaleNode = instancedDynamicBufferAttribute(sA);
    const c: Node = instancedDynamicBufferAttribute(cA);
    // A tongue: a disc narrowing upward, torn by noise that scrolls up through it.
    const q = uv().sub(0.5).mul(vec2(2, 2));
    const r = length(vec2(q.x.mul(q.y.mul(0.6).add(1.25)), q.y));
    const lump = bakedNoise(
      uv()
        .mul(vec2(2.2, 1.6))
        .add(vec2(c.w.mul(7.3), time.mul(-2.6))),
    );
    const shape = smoothstep(1, 0.15, r.add(lump.mul(0.32)));
    mat.colorNode = c.xyz;
    mat.opacityNode = Fn(() => {
      If(shape.lessThan(0.02), () => {
        Discard();
      });
      return shape;
    })();
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  /** A flame tongue (drip: a molten drop) at p (sim frame) moving at v, m/s; size in m. */
  spawn(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
    drip = false,
  ) {
    const i = this.next;
    this.next = (this.next + 1) % N;
    this.p[i * 3] = px;
    this.p[i * 3 + 1] = py;
    this.p[i * 3 + 2] = pz;
    this.v[i * 3] = vx;
    this.v[i * 3 + 1] = vy;
    this.v[i * 3 + 2] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    this.s0[i] = size;
    this.drip[i] = +drip;
  }

  /** The frame moved by d (the attach point swinging): keep the flames where they are in the world. */
  shift(dx: number, dy: number, dz: number) {
    if (!this.live) return;
    for (let i = 0; i < N * 3; i += 3) {
      this.p[i] -= dx;
      this.p[i + 1] -= dy;
      this.p[i + 2] -= dz;
    }
  }

  /**
   * Age and move by dt. lift: buoyancy (m/s², world axes; zero in vacuum); fall: gravity for drips;
   * drag: 1/s toward still air; m: vessel axes ← sim frame (row-major).
   */
  step(
    dt: number,
    lx: number,
    ly: number,
    lz: number,
    fx: number,
    fy: number,
    fz: number,
    drag: number,
    m: Float32Array,
  ) {
    const { p, v, dp, ds, dc } = this;
    const c = [0, 0, 0];
    let live = 0;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      const o4 = i * 4;
      if (this.life[i] < 0) {
        ds[i] = 0;
        dc[o4 + 3] = 0;
        continue;
      }
      this.age[i] += dt;
      const u = this.age[i] / this.life[i];
      if (u >= 1) {
        this.life[i] = -1;
        ds[i] = 0;
        dc[o4 + 3] = 0;
        continue;
      }
      live++;
      const d = this.drip[i];
      const ax = d ? fx : lx;
      const ay = d ? fy : ly;
      const az = d ? fz : lz;
      const k = Math.max(0, 1 - drag * (d ? 0.3 : 1) * dt);
      v[o] = v[o] * k + ax * dt;
      v[o + 1] = v[o + 1] * k + ay * dt;
      v[o + 2] = v[o + 2] * k + az * dt;
      p[o] += v[o] * dt;
      p[o + 1] += v[o + 1] * dt;
      p[o + 2] += v[o + 2] * dt;
      const x = p[o];
      const y = p[o + 1];
      const z = p[o + 2];
      dp[o] = m[0] * x + m[1] * y + m[2] * z;
      dp[o + 1] = m[3] * x + m[4] * y + m[5] * z;
      dp[o + 2] = m[6] * x + m[7] * y + m[8] * z;
      if (d) {
        // A molten drop: small and bright, cooling from yellow to dull red.
        fireColor(0.2 + 0.8 * u, c);
        ds[i] = this.s0[i] * (1 - 0.5 * u);
        const a = 5 * (1 - u);
        dc[o4] = c[0] * a;
        dc[o4 + 1] = c[1] * a;
        dc[o4 + 2] = c[2] * a;
        dc[o4 + 3] = 0.5;
      } else {
        fireColor(u, c);
        ds[i] =
          this.s0[i] * (0.6 + 0.9 * Math.sin(Math.PI * Math.min(1, u * 1.3)));
        const a = (1 - u) ** 1.2 * 2.4;
        dc[o4] = c[0] * a;
        dc[o4 + 1] = c[1] * a;
        dc[o4 + 2] = c[2] * a;
        dc[o4 + 3] = 0.05 + 0.9 * ((i * 0.618) % 1); // w: the tongue's own noise offset
      }
    }
    this.live = live;
    this.mesh.visible = live > 0;
    if (live) for (const a of this.attrs) a.needsUpdate = true;
  }

  clear() {
    this.life.fill(-1);
    this.ds.fill(0);
    this.live = 0;
    this.mesh.visible = false;
  }
}
