import * as THREE from "three/webgpu";
import {
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  uv,
  vec4,
} from "three/tsl";
import { settings } from "../quality";
import { fxMaterial, toFx } from "./fx";

/**
 * Inside a radiation belt, a sparse scatter of faint glints drifts round the ship outside, each fading in and out: "what is
 * that? oh, a belt". How many and how bright follow the belt's rate at the ship (the same number the map's shells are drawn from);
 * out of a belt there are none and nothing is drawn.
 */
const MOST = { low: 28, medium: 56, high: 90, ultra: 120 };
const SLOTS = 120;
const cold = new THREE.Color(0x2b6cff);
const warm = new THREE.Color(0xff9a3c);
const hot = new THREE.Color(0xfff0c8);
const mix = new THREE.Color();

export class BeltGlow {
  readonly mesh: THREE.Sprite;
  private pos = new Float32Array(SLOTS * 3);
  private size = new Float32Array(SLOTS);
  private col = new Float32Array(SLOTS * 4);
  private vel = new Float32Array(SLOTS * 3);
  private age = new Float32Array(SLOTS);
  private life = new Float32Array(SLOTS).fill(-1);
  private attrs: THREE.InstancedBufferAttribute[];
  private carry = 0;
  private live = 0;

  constructor() {
    const p = new THREE.InstancedBufferAttribute(this.pos, 3);
    const s = new THREE.InstancedBufferAttribute(this.size, 1);
    const c = new THREE.InstancedBufferAttribute(this.col, 4);
    this.attrs = [p, s, c];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "add");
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
    this.mesh.count = SLOTS;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  /** dt: real seconds. rate: the belt's, % a day, here (none: 0). length: m, of the ship. where: its middle, in render space. show: false in the map and menus. */
  update(
    dt: number,
    now: { rates: { belt: number } } | null,
    length: number,
    where: THREE.Vector3,
    show: boolean,
  ) {
    dt = Math.min(dt, 0.1);
    const rate = now?.rates.belt ?? 0;
    const reach = Math.max(4, length / 2 + 2);
    const k = show && rate >= 0.4 ? Math.min(1, Math.log10(1 + rate) / 3) : 0; // 1000% a day and more is the hottest
    if (k === 0 && this.live === 0) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.position.copy(where);
    const want = Math.min(SLOTS, MOST[settings.preset]) * (0.12 + 0.88 * k);
    // About one glint a second for each four that should be about, living for two to four seconds.
    if (k > 0) this.carry += (want / 3) * dt;
    this.live = 0;
    for (let i = 0; i < SLOTS; i++) {
      if (this.life[i] < 0) {
        if (this.carry >= 1) {
          this.carry--;
          this.spawn(i, reach, k);
          this.live++;
        } else this.size[i] = 0;
        continue;
      }
      const t = (this.age[i] += dt) / this.life[i];
      if (t >= 1) {
        this.life[i] = -1;
        this.size[i] = 0;
        this.col[i * 4 + 3] = 0;
        continue;
      }
      this.live++;
      const j = i * 3;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      this.col[i * 4 + 3] = this.fade[i] * Math.sin(Math.PI * t) ** 2;
    }
    this.carry = Math.min(this.carry, 4);
    this.mesh.visible = this.live > 0;
    for (const a of this.attrs) a.needsUpdate = true;
  }
  private fade = new Float32Array(SLOTS);
  private spawn(i: number, reach: number, k: number) {
    // Anywhere in a shell round the ship, not nearer than its skin.
    const u = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const r = reach * (1.1 + 2.6 * Math.random() ** 1.5);
    this.pos[i * 3] = r * s * Math.cos(a);
    this.pos[i * 3 + 1] = r * u;
    this.pos[i * 3 + 2] = r * s * Math.sin(a);
    const w = Math.random() * Math.PI * 2;
    const v = 0.15 + 0.5 * Math.random();
    this.vel[i * 3] = v * Math.cos(w);
    this.vel[i * 3 + 1] = (Math.random() - 0.5) * v;
    this.vel[i * 3 + 2] = v * Math.sin(w);
    this.age[i] = 0;
    this.life[i] = 2 + 2 * Math.random();
    this.size[i] = (0.1 + 0.16 * Math.random()) * (1 + 0.6 * k);
    this.fade[i] = 0.25 + 0.55 * k;
    if (k < 0.6) mix.copy(cold).lerp(warm, k / 0.6);
    else mix.copy(warm).lerp(hot, (k - 0.6) / 0.4);
    this.col[i * 4] = mix.r;
    this.col[i * 4 + 1] = mix.g;
    this.col[i * 4 + 2] = mix.b;
  }
  clear() {
    this.life.fill(-1);
    this.live = 0;
    this.carry = 0;
    this.mesh.visible = false;
  }
}
