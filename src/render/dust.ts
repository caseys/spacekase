import * as THREE from "three/webgpu";
import {
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  uniform,
  uv,
} from "three/tsl";
import type { Body } from "../sim/bodies";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "../sim/vec";
import { fixedToWorld } from "../sim/axis";
import { setTurn } from "./turn";

const N = 1500;
export type DustKind = "regolith" | "soil" | "water";
const LOOK: Record<DustKind, { color: number; alpha: number }> = {
  regolith: { color: 0x9a968e, alpha: 0.55 },
  soil: { color: 0xa08c68, alpha: 0.62 },
  water: { color: 0xe6edf2, alpha: 0.5 },
};

/**
 * Exhaust-blown dust: billboard particles kicked radially out from where the
 * plume meets the ground. In vacuum (regolith) they fly flat and fast on
 * ballistic arcs; in air they billow, slow down and drift up. Positions live in
 * the body's planet-fixed frame relative to an anchor on the ground, and the
 * whole system is placed in doubles each frame (floating origin).
 */
/** What is kicked up on a world whose maker gave colors: spray the color of its sea, dust the color of its pale ground, a little paler. Ours: none. */
export function dustColor(b: Body, kind: DustKind): number | undefined {
  const own = kind === "water" ? b.sea?.color : b.paint?.light;
  if (own === undefined) return undefined;
  return new THREE.Color(LOOK[kind].color)
    .lerp(new THREE.Color(own), 0.6)
    .getHex();
}

export class Dust {
  readonly mesh: THREE.Sprite;
  private pos = new Float32Array(N * 3);
  private size = new Float32Array(N);
  private alpha = new Float32Array(N);
  private vel = new Float32Array(N * 3);
  private age = new Float32Array(N);
  private life = new Float32Array(N).fill(-1);
  private posAttr = new THREE.InstancedBufferAttribute(this.pos, 3);
  private sizeAttr = new THREE.InstancedBufferAttribute(this.size, 1);
  private alphaAttr = new THREE.InstancedBufferAttribute(this.alpha, 1);
  private uColor = uniform(new THREE.Color(0x9a968e));
  private anchor: Vec3 | null = null; // planet-fixed ground point
  private ground: Vec3 = [0, 1, 0]; // local ground-plane normal (terrain slope) at the anchor
  private kind: DustKind = "regolith";
  private tint: number | undefined;
  private next = 0;
  private carry = 0;
  private live = 0;

  constructor() {
    for (const a of [this.posAttr, this.sizeAttr, this.alphaAttr])
      a.setUsage(THREE.DynamicDrawUsage);
    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    });
    mat.positionNode = instancedDynamicBufferAttribute(this.posAttr);
    mat.scaleNode = instancedDynamicBufferAttribute(this.sizeAttr);
    const soft = smoothstep(0.5, 0.1, length(uv().sub(0.5)));
    mat.colorNode = this.uColor;
    mat.opacityNode = soft.mul(
      instancedDynamicBufferAttribute(this.alphaAttr, "float") as never,
    );
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /**
   * dt: sim seconds. imp: planet-fixed point where the plume hits the ground (null: none),
   * strength 0..1, thrust N, light 0..1 (sunlit), g surface gravity, air: has atmosphere.
   */
  update(
    dt: number,
    imp: Vec3 | null,
    groundN: Vec3 | null,
    strength: number,
    thrust: number,
    kind: DustKind,
    light: number,
    g: number,
    air: boolean,
    tint?: number,
  ) {
    dt = Math.min(dt, 0.1);
    if (
      imp &&
      (!this.anchor || (this.live === 0 && len(sub(imp, this.anchor)) > 50))
    ) {
      this.anchor = imp;
      if (groundN) this.ground = groundN;
    }
    if (!this.anchor) return;
    const grav = norm(this.anchor); // gravity: radial
    const up = this.ground; // the ground plane follows the terrain slope
    const ref: Vec3 = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = norm(cross(ref, up));
    const e2 = cross(up, e1);

    // Spawn.
    if (imp && strength > 0 && len(sub(imp, this.anchor)) < 400) {
      if (kind !== this.kind || tint !== this.tint) {
        this.kind = kind;
        this.tint = tint;
        this.uColor.value.setHex(tint ?? LOOK[kind].color);
      }
      const o = sub(imp, this.anchor);
      const h0 = dot(o, up);
      const rate =
        Math.min(1200, (air ? 380 : 900) * Math.sqrt(thrust / 1e5)) *
        Math.sqrt(strength);
      this.carry += rate * dt;
      for (; this.carry >= 1; this.carry--) {
        const i = this.next;
        this.next = (this.next + 1) % N;
        const a = Math.random() * Math.PI * 2;
        const rad = add(scale(e1, Math.cos(a)), scale(e2, Math.sin(a)));
        const vac = !air;
        const sp =
          (vac ? 18 + 45 * Math.random() : 6 + 20 * Math.random()) *
          (0.5 + 0.5 * strength);
        const v = add(
          scale(rad, sp),
          scale(up, vac ? 1 + 5 * Math.random() : 1 + 4 * Math.random()),
        );
        const p = add(
          sub(o, scale(up, h0)),
          scale(rad, 0.5 + Math.random() * 1.5),
        );
        this.pos.set(p, i * 3);
        this.vel.set(v, i * 3);
        this.age[i] = 0;
        this.life[i] = vac
          ? 2 + 2 * Math.random()
          : kind === "water"
            ? 1.5 + 1.5 * Math.random()
            : 3 + 3 * Math.random();
        this.live++;
      }
    }
    // None in the air and none new: nothing to move or to send.
    if (this.live === 0) {
      this.mesh.visible = false;
      return;
    }

    // Integrate.
    const look = LOOK[this.kind];
    const drag = air ? Math.exp(-1.3 * dt) : 1;
    this.live = 0;
    for (let i = 0; i < N; i++) {
      if (this.life[i] < 0) {
        this.size[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      const t = (this.age[i] += dt) / this.life[i];
      if (t >= 1) {
        this.life[i] = -1;
        this.size[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      this.live++;
      const k = i * 3;
      let vx = this.vel[k] * drag;
      let vy = this.vel[k + 1] * drag;
      let vz = this.vel[k + 2] * drag;
      const lift = air && this.kind !== "water" ? 0.8 : -g; // billowing dust rises; regolith and spray fall
      vx += grav[0] * lift * dt;
      vy += grav[1] * lift * dt;
      vz += grav[2] * lift * dt;
      let px = this.pos[k] + vx * dt;
      let py = this.pos[k + 1] + vy * dt;
      let pz = this.pos[k + 2] + vz * dt;
      // Keep each sprite's centre above the ground plane so the terrain doesn't swallow it.
      const floor = (air ? 1 + 8 * t : 1 + 4 * t) * 0.35;
      const h = px * up[0] + py * up[1] + pz * up[2] - floor;
      if (h < 0) {
        // hit the ground: lose the vertical part, slide with friction
        px -= up[0] * h;
        py -= up[1] * h;
        pz -= up[2] * h;
        const vn = vx * up[0] + vy * up[1] + vz * up[2];
        vx = (vx - up[0] * vn) * 0.6;
        vy = (vy - up[1] * vn) * 0.6;
        vz = (vz - up[2] * vn) * 0.6;
      }
      this.pos[k] = px;
      this.pos[k + 1] = py;
      this.pos[k + 2] = pz;
      this.vel[k] = vx;
      this.vel[k + 1] = vy;
      this.vel[k + 2] = vz;
      this.size[i] = air ? 1 + 8 * t : 1 + 4 * t;
      this.alpha[i] =
        look.alpha * (1 - t) * Math.min(1, t * 8) * (0.3 + 0.7 * light);
    }
    this.posAttr.needsUpdate =
      this.sizeAttr.needsUpdate =
      this.alphaAttr.needsUpdate =
        true;
    this.mesh.visible = this.live > 0;
  }

  /** bodyRel: body centre relative to the render origin; spinAngle: the body's rotation. */
  place(bodyRel: Vec3, body: Body, spinAngle: number) {
    if (!this.anchor) return;
    const p = add(bodyRel, fixedToWorld(body, this.anchor, spinAngle));
    this.mesh.position.set(p[0], p[1], p[2]);
    setTurn(this.mesh, body, spinAngle);
  }

  clear() {
    this.life.fill(-1);
    this.anchor = null;
    this.live = 0;
    this.mesh.visible = false;
  }
}
