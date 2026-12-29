import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  uv,
  vec2,
} from "three/tsl";
import { fxMaterial, toFx } from "./fx";
import { tremor } from "./tremor";
import type { Snapshot } from "../sim/protocol";
import { partDef } from "../vessel/catalog";
import { fireColor } from "./wreck";

type Node = any;

const N = 160;
/** Visual speed of the airflow past the ship (m/s): chunks are swept back at about this. */
const FLOW = 26;

/**
 * Heat-shield ablation: glowing chunks that break off the face meeting the air and are swept back along the hull, cooling
 * as they go. One instanced additive draw (CPU billboards in the vessel's axes), hidden while nothing flies. The hotter the
 * face is (as a share of its limit), the more come off, the bigger they are and the longer they glow, so only a shield near
 * its limit throws them as far as an open parachute. Those that cross the canopy's reach are counted in `hits`.
 */
export class HeatChunks {
  readonly mesh: THREE.Sprite;
  private readonly p = new Float32Array(N * 3);
  private readonly v = new Float32Array(N * 3);
  private readonly age = new Float32Array(N);
  private readonly life = new Float32Array(N).fill(-1);
  private readonly s0 = new Float32Array(N);
  private readonly dp = new Float32Array(N * 3);
  private readonly ds = new Float32Array(N);
  private readonly dc = new Float32Array(N * 4);
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  private owe = 0;
  private live = 0;
  /** The leading skin's heat as a share of its limit, as last told. */
  private heat = 0;
  /** Chunks that crossed the canopy's reach since the last take. */
  hits = 0;

  /** groups, cloths, open: the parachutes' canopy groups, cloths and open fractions; stack: what they hang in. */
  constructor(
    private readonly groups: THREE.Object3D[],
    private readonly cloths: { reach: number; gone: boolean; free: boolean }[],
    private readonly open: number[],
    private readonly stack: THREE.Object3D,
    private readonly air: { hits: number },
  ) {
    const pA = new THREE.InstancedBufferAttribute(this.dp, 3);
    const sA = new THREE.InstancedBufferAttribute(this.ds, 1);
    const cA = new THREE.InstancedBufferAttribute(this.dc, 4);
    this.attrs = [pA, sA, cA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "add");
    mat.positionNode = instancedDynamicBufferAttribute(pA);
    mat.scaleNode = instancedDynamicBufferAttribute(sA);
    const c: Node = instancedDynamicBufferAttribute(cA);
    // A hard little diamond with a hot core and a soft rim.
    const q = uv().sub(0.5).mul(2);
    const d = q.x.mul(1.5).abs().add(q.y.mul(0.8).abs());
    const shape = smoothstep(1, 0.55, d);
    mat.rotationNode = c.w.mul(6.2832);
    mat.colorNode = c.xyz;
    mat.opacityNode = Fn(() => {
      If(shape.lessThan(0.02), () => {
        Discard();
      });
      return shape.mul(smoothstep(1.2, 0.0, length(vec2(q.x, q.y)).mul(0.9)));
    })();
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  /**
   * Age and move by dt, and break off more. burn: 0..1 how far the face is into ablation (0: none); the face is at
   * (0, tipY, 0) of radius rn, the oncoming air from `up` (unit, vessel axes). reach: how far down the wake (m from the tip)
   * an open parachute's canopy is, or 0.
   */
  update(
    dt: number,
    burn: number,
    tipY: number,
    rn: number,
    up: THREE.Vector3,
    reach: number,
  ) {
    const { p, v, dp, ds, dc } = this;
    if (burn > 0 && up.lengthSq() > 0.5) {
      this.owe += dt * (4 + 70 * burn * burn);
      while (this.owe >= 1) {
        this.owe -= 1;
        const i = this.next;
        this.next = (this.next + 1) % N;
        const a = Math.random() * Math.PI * 2;
        const r = rn * Math.sqrt(Math.random()) * 0.95;
        // On the face, in a plane across the airflow.
        const ex = Math.abs(up.x) < 0.9 ? 1 : 0;
        const bx = _b
          .set(ex, 1 - ex, 0)
          .cross(up)
          .normalize();
        const by = _c.copy(up).cross(bx);
        const ox = Math.cos(a) * r;
        const oy = Math.sin(a) * r;
        p[i * 3] = bx.x * ox + by.x * oy;
        p[i * 3 + 1] = tipY + bx.y * ox + by.y * oy;
        p[i * 3 + 2] = bx.z * ox + by.z * oy;
        const sp = FLOW * (0.55 + 0.5 * Math.random());
        const out = 2 + 5 * Math.random();
        v[i * 3] = -up.x * sp + (bx.x * Math.cos(a) + by.x * Math.sin(a)) * out;
        v[i * 3 + 1] =
          -up.y * sp + (bx.y * Math.cos(a) + by.y * Math.sin(a)) * out;
        v[i * 3 + 2] =
          -up.z * sp + (bx.z * Math.cos(a) + by.z * Math.sin(a)) * out;
        this.age[i] = 0;
        this.life[i] = 0.35 + 2.4 * burn * (0.6 + 0.6 * Math.random());
        this.s0[i] = (0.1 + 0.2 * Math.random()) * (0.7 + 0.8 * burn);
      }
    }
    let live = 0;
    const c = [0, 0, 0];
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      const o4 = i * 4;
      if (this.life[i] < 0) {
        ds[i] = 0;
        dc[o4 + 3] = 0;
        continue;
      }
      const before = reach > 0 ? dot(p, o, up, tipY) : 0;
      this.age[i] += dt;
      const u = this.age[i] / this.life[i];
      if (u >= 1) {
        this.life[i] = -1;
        ds[i] = 0;
        dc[o4 + 3] = 0;
        continue;
      }
      live++;
      p[o] += v[o] * dt;
      p[o + 1] += v[o + 1] * dt;
      p[o + 2] += v[o + 2] * dt;
      if (reach > 0 && before < reach && dot(p, o, up, tipY) >= reach)
        this.hits++;
      dp[o] = p[o];
      dp[o + 1] = p[o + 1];
      dp[o + 2] = p[o + 2];
      fireColor(0.18 + 0.75 * u, c);
      const a = 2.1 * (1 - u) ** 1.2;
      ds[i] = this.s0[i] * (1 - 0.4 * u);
      dc[o4] = c[0] * a;
      dc[o4 + 1] = c[1] * a;
      dc[o4 + 2] = c[2] * a;
      dc[o4 + 3] = (i * 0.618 + this.age[i] * 0.9 * (1 + (i % 3))) % 1; // w: its turn
    }
    this.live = live;
    this.mesh.visible = live > 0;
    if (live) for (const a of this.attrs) a.needsUpdate = true;
  }

  /**
   * One frame of shedding, from the snapshot's skin heat h, the leading end (top: the nose) and its face; tipY: where that
   * end is on the hull, up: the oncoming air. A heat shield ablates as it nears its limit. Tells the canopies (air.hits)
   * how many chunks reached an open one, which they set alight (a packed one is out of the flow, and never burns).
   */
  shed(
    dt: number,
    h: Snapshot["heat"],
    top: boolean,
    face: { rn: number; shield?: boolean },
    tipY: number,
    up: THREE.Vector3,
  ) {
    this.heat = (top ? h.top : h.bot) / (top ? h.topLimit : h.botLimit);
    const burn =
      !top && face.shield
        ? THREE.MathUtils.clamp((this.heat - 0.4) / 0.6, 0, 1)
        : 0;
    let reach = 0;
    if (burn > 0 && up.lengthSq() > 0.5)
      this.groups.forEach((g, i) => {
        const cl = this.cloths[i];
        if (!g.visible || cl.gone || cl.free || !(this.open[i] > 0.3)) return;
        const d =
          -(
            g.position.x * up.x +
            (g.position.y + this.stack.position.y - tipY) * up.y +
            g.position.z * up.z
          ) +
          0.8 * cl.reach;
        if (d > 0 && (reach === 0 || d < reach)) reach = d;
      });
    this.update(dt, burn, tipY, Math.max(0.3, face.rn), up, reach);
    this.air.hits = this.takeHits();
  }

  /** A part torn off while the skin is hot (the skin in the airflow at 60% of its limit or more): it burned apart, in a burst of glowing bits and a jolt. */
  burnApart(p: { pos: number[]; def: string }) {
    if (this.heat <= 0.6) return;
    const d = partDef(p.def);
    this.burst(
      p.pos[0],
      p.pos[1] + d.h / 2 + this.stack.position.y,
      p.pos[2],
      Math.max(0.3, Math.cbrt(Math.max(1, d.mass)) * 0.4),
    );
    tremor.blast(
      (this.stack.parent ?? this.stack).getWorldPosition(_w),
      400,
      true,
    );
  }

  /** A part burning apart at (x, y, z) in the vessel's axes, size m across: a ball of glowing bits thrown every way, swept back after. */
  private burst(x: number, y: number, z: number, size: number) {
    const n = Math.min(N, 10 + Math.round(8 * size));
    for (let j = 0; j < n; j++) {
      const i = this.next;
      this.next = (this.next + 1) % N;
      let dx = Math.random() - 0.5;
      let dy = Math.random() - 0.5;
      let dz = Math.random() - 0.5;
      const l = Math.hypot(dx, dy, dz) || 1;
      dx /= l;
      dy /= l;
      dz /= l;
      const sp = (4 + 10 * Math.random()) * (0.5 + 0.5 * Math.min(2, size));
      this.p[i * 3] = x + dx * size * 0.2;
      this.p[i * 3 + 1] = y + dy * size * 0.2;
      this.p[i * 3 + 2] = z + dz * size * 0.2;
      this.v[i * 3] = dx * sp;
      this.v[i * 3 + 1] = dy * sp;
      this.v[i * 3 + 2] = dz * sp;
      this.age[i] = 0;
      this.life[i] = 0.5 + 0.9 * Math.random();
      this.s0[i] = (0.2 + 0.5 * Math.random()) * Math.min(2, 0.6 + size * 0.5);
    }
  }

  /** The chunks counted as reaching the canopy since the last call. */
  takeHits() {
    const h = this.hits;
    this.hits = 0;
    return h;
  }

  clear() {
    this.air.hits = 0;
    this.life.fill(-1);
    this.ds.fill(0);
    this.live = 0;
    this.owe = 0;
    this.hits = 0;
    this.mesh.visible = false;
  }
}

const _w = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
/** How far down the wake (m from the tip, along -up) chunk o is. */
function dot(p: Float32Array, o: number, up: THREE.Vector3, tipY: number) {
  return -(p[o] * up.x + (p[o + 1] - tipY) * up.y + p[o + 2] * up.z);
}
