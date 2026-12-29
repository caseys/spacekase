import * as THREE from "three/webgpu";
import {
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  uv,
  vec4,
} from "three/tsl";
import type { Clash } from "../sim/crowd";
import { Vec3, add, cross, norm, scale } from "../sim/vec";
import { fxMaterial, toFx } from "./fx";
import { GasHaze } from "./gasHaze";

/**
 * What two ships meeting looks like: sparks off a scrape or a hard knock. All of it is kept about the ship flown, so that
 * it goes along with it at orbital speed. (The fire when one goes up is its wreck's: wreck.ts.)
 */
const N = 900;
export class Sparks {
  readonly mesh: THREE.Sprite;
  private pos = new Float32Array(N * 3);
  private size = new Float32Array(N);
  private col = new Float32Array(N * 4);
  private vel = new Float32Array(N * 3);
  private age = new Float32Array(N);
  private life = new Float32Array(N);
  private big = new Float32Array(N);
  private gas = new Uint8Array(N);
  private attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  private cool = 0;
  private alive = 0;
  /** What hangs about the ship after gas has been let out. */
  readonly haze = new GasHaze();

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
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    toFx(this.mesh);
    this.mesh.add(this.haze.mesh);
  }
  private one(at: Vec3, v: Vec3, life: number, size: number, gas = false) {
    const i = this.next;
    this.next = (i + 1) % N;
    this.pos.set(at, i * 3);
    this.vel.set(v, i * 3);
    this.age[i] = 0;
    this.life[i] = life;
    this.big[i] = size;
    this.gas[i] = +gas;
    this.alive = Math.max(this.alive, life);
  }
  /** A rattling ship sheds small bits (looks only). reach: m, how far from the ship. */
  flakes(reach: number, strength: number) {
    if (this.cool > 0) return;
    this.cool = 0.12;
    this.alive = Math.max(this.alive, 1.5);
    const at: Vec3 = [0, 0, 0];
    const n = 1 + Math.floor(strength * 3);
    for (let i = 0; i < n; i++) {
      const d: Vec3 = [
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5,
      ];
      this.one(
        add(at, scale(d, reach)),
        scale(norm(d), 4 + Math.random() * 10),
        0.5 + Math.random() * 0.8,
        0.04 + Math.random() * 0.05,
      );
    }
  }
  /** at: from the ship flown, world axes. */
  add(c: Clash, at: Vec3) {
    const rnd = (): Vec3 =>
      norm([Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5]);
    if (c.kind === "vent" && c.speed === 2) {
      // (boil-off: a thin jet out of the vent, weaker than thrusters; each bit is let go a little later. The vents keep
      // time, so not every breath shows, and none when or as long as another)
      if (Math.random() < 0.35) return;
      const wait = 2.4 * Math.random();
      const long = 0.4 + 1.6 * Math.random();
      const hard = 0.6 + 0.9 * Math.random();
      const bits = 12 + Math.floor(28 * Math.random());
      for (let i = 0; i < bits; i++) {
        this.one(
          at,
          scale(
            norm(add(c.n, scale(rnd(), 0.2))),
            (1.2 + Math.random() * 1.6) * hard,
          ),
          0.5 + Math.random() * 0.3,
          0.12 + Math.random() * 0.05,
          true,
        );
        this.age[(this.next + N - 1) % N] = -wait - (long * i) / bits;
      }
      this.alive = Math.max(this.alive, wait + long + 1);
      this.haze.out(at, c.n, 50 + 90 * Math.random(), 0.9 * hard, wait);
      return;
    }
    if (c.kind === "vent") {
      const small = c.speed > 0; // (a release valve: a few thin puffs)
      for (let i = 0; i < (small ? 2 : 5); i++) {
        this.one(
          at,
          scale(
            norm(add(c.n, scale(rnd(), 0.25))),
            (5 + Math.random() * 5) * (small ? 0.5 : 1),
          ),
          (0.4 + Math.random() * 0.5) * (small ? 0.6 : 1),
          (0.12 + Math.random() * 0.2) * (small ? 0.35 : 1),
        );
      }
      return;
    }
    const n =
      c.kind === "scrape" ? 6 : Math.min(80, Math.floor((c.speed - 0.8) * 14));
    const along = norm(cross(c.n, rnd()));
    for (let i = 0; i < n; i++) {
      this.one(
        at,
        scale(
          norm(
            add(
              add(along, scale(rnd(), 0.7)),
              scale(c.n, (Math.random() - 0.5) * 0.6),
            ),
          ),
          1 + Math.random() * Math.min(12, 2 + c.speed * 2),
        ),
        0.15 + Math.random() * 0.5,
        0.05 + Math.random() * 0.06,
      );
    }
  }
  /** Each frame. where: the ship flown, in the scene. */
  update(dt: number, where: THREE.Vector3) {
    this.mesh.position.copy(where);
    const haze = this.haze.update(dt);
    this.mesh.visible = this.alive > 0 || haze;
    if (this.alive <= 0) return;
    this.alive -= dt;
    this.cool -= dt;
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) continue;
      this.age[i] += dt;
      if (this.age[i] < 0) {
        this.size[i] = 0; // (not let go yet)
        continue;
      }
      const u = this.age[i] / this.life[i];
      if (u >= 1) {
        this.life[i] = 0;
        this.size[i] = 0;
        continue;
      }
      for (let k = 0; k < 3; k++) {
        this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
        this.vel[i * 3 + k] *= Math.max(0, 1 - 0.5 * dt);
      }
      const hot = 1 - u;
      if (this.gas[i]) {
        // (vapour: white at the mouth, taking the colors of a soap bubble along the jet as it thins)
        this.size[i] = this.big[i] * (1 + 3 * u);
        const sheen = 0.45 * Math.min(1, u * 2);
        const [r, g, b] = [0, 1, 2].map(
          (k) => 0.85 + sheen * Math.cos(2 * Math.PI * (1.3 * u + k / 3)),
        );
        this.col.set([r, g, b, 0.3 * Math.min(1, u * 6) * hot], i * 4);
        continue;
      }
      this.size[i] = this.big[i] * (0.4 + hot);
      this.col.set(
        [3, 1.2 + 1.6 * hot, 0.3 * hot, Math.min(1, hot * 2)],
        i * 4,
      );
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }
  clear() {
    this.haze.clear();
    this.life.fill(0);
    this.size.fill(0);
    this.alive = 0;
    for (const a of this.attrs) a.needsUpdate = true;
  }
}
