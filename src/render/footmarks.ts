import * as THREE from "three/webgpu";
import {
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  texture,
  uniform,
  uv,
} from "three/tsl";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "../sim/vec";
import { BODIES } from "../sim/bodies";
import { fixedToWorld } from "../sim/axis";
import { setTurn } from "./turn";

const PRINTS = 700;
const PUFFS = 260;
const FADE_AIR = 90; // FADE_AIR: s a print lasts where there is wind; without air it stays
const W = 0.13;
const L = 0.25;

/** The tread of a boot: how dark each bit of the print is. */
function tread() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(0,0,0,0.5)";
  g.beginPath();
  g.ellipse(32, 44, 25, 40, 0, 0, 7);
  g.fill();
  g.beginPath();
  g.ellipse(32, 104, 20, 20, 0, 0, 7);
  g.fill();
  g.globalCompositeOperation = "source-atop";
  g.fillStyle = "rgba(0,0,0,0.85)";
  for (let y = 6; y < 124; y += 13) g.fillRect(0, y, 64, 7);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

/** Boot prints and the little kicks of dust the crew raise, in the planet's frame about an anchor near them. */
export class Footmarks {
  readonly group = new THREE.Group();
  private readonly prints: THREE.InstancedMesh;
  private readonly ink = new Float32Array(PRINTS);
  private readonly born = new Float32Array(PRINTS).fill(-1);
  private readonly inkAttr = new THREE.InstancedBufferAttribute(this.ink, 1);
  private n = 0;
  private readonly puffs: THREE.Sprite;
  private readonly pos = new Float32Array(PUFFS * 3);
  private readonly vel = new Float32Array(PUFFS * 3);
  private readonly size = new Float32Array(PUFFS);
  private readonly alpha = new Float32Array(PUFFS);
  private readonly age = new Float32Array(PUFFS);
  private readonly life = new Float32Array(PUFFS).fill(-1);
  private readonly attrs = [
    new THREE.InstancedBufferAttribute(this.pos, 3),
    new THREE.InstancedBufferAttribute(this.size, 1),
    new THREE.InstancedBufferAttribute(this.alpha, 1),
  ];
  private readonly color = uniform(new THREE.Color());
  private next = 0;
  private body = -1;
  private anchor: Vec3 = [0, 0, 0];
  private t = 0;

  constructor() {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
      side: THREE.DoubleSide,
    });
    mat.colorNode = uniform(new THREE.Color(0x0b0a09));
    this.inkAttr.setUsage(THREE.DynamicDrawUsage);
    mat.opacityNode = texture(tread()).a.mul(
      instancedDynamicBufferAttribute(this.inkAttr, "float") as never,
    );
    this.prints = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(W, L).rotateX(-Math.PI / 2).rotateY(Math.PI),
      mat,
      PRINTS,
    );
    this.prints.renderOrder = 1;
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < PRINTS; i++) this.prints.setMatrixAt(i, none);
    const pm = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    });
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    pm.positionNode = instancedDynamicBufferAttribute(this.attrs[0]);
    pm.scaleNode = instancedDynamicBufferAttribute(this.attrs[1]);
    pm.colorNode = this.color;
    pm.opacityNode = smoothstep(0.5, 0.05, length(uv().sub(0.5))).mul(
      instancedDynamicBufferAttribute(this.attrs[2], "float") as never,
    );
    this.puffs = new THREE.Sprite(pm);
    this.puffs.count = PUFFS;
    this.puffs.renderOrder = 2;
    for (const o of [this.prints, this.puffs]) o.frustumCulled = false;
    this.group.add(this.prints, this.puffs);
    this.group.visible = false;
  }

  clear() {
    this.life.fill(-1);
    this.born.fill(-1);
    this.ink.fill(0);
    this.inkAttr.needsUpdate = true;
    this.body = -1;
    this.group.visible = false;
  }
  /** Float32 positions are kept about a place near the crew; far from it, start over. */
  private settle(body: number, at: Vec3) {
    if (body === this.body && len(sub(at, this.anchor)) < 1500) return;
    this.clear();
    this.body = body;
    this.anchor = at;
  }
  /** at: where the sole is (planet frame); n: ground normal; ahead: the way it points. */
  print(body: number, at: Vec3, n: Vec3, ahead: Vec3, dark: number) {
    this.settle(body, at);
    const z = norm(sub(ahead, scale(n, dot(ahead, n))));
    const x = cross(n, z);
    const p = add(sub(at, this.anchor), scale(n, 0.012));
    const i = this.n++ % PRINTS;
    this.prints.setMatrixAt(
      i,
      new THREE.Matrix4()
        .makeBasis(
          new THREE.Vector3(...x),
          new THREE.Vector3(...n),
          new THREE.Vector3(...z),
        )
        .setPosition(p[0], p[1], p[2]),
    );
    this.prints.instanceMatrix.needsUpdate = true;
    this.ink[i] = dark;
    this.born[i] = this.t;
    this.inkAttr.needsUpdate = true;
  }
  /** Kick up n bits of dust at a place; out: m/s sideways. */
  puff(
    body: number,
    at: Vec3,
    up: Vec3,
    n: number,
    out: number,
    color: number,
    along: Vec3 = [0, 0, 0],
  ) {
    this.settle(body, at);
    this.color.value.setHex(color);
    const e1 = norm(cross(Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], up));
    const e2 = cross(up, e1);
    const p = sub(at, this.anchor);
    for (let k = 0; k < n; k++) {
      const i = this.next++ % PUFFS;
      const a = Math.random() * 6.283;
      const s = out * (0.3 + 0.7 * Math.random());
      this.pos.set(add(p, scale(up, 0.04)), i * 3);
      this.vel.set(
        add(
          add(scale(e1, Math.cos(a) * s), scale(e2, Math.sin(a) * s)),
          add(scale(up, out * (0.3 + 0.5 * Math.random())), along),
        ),
        i * 3,
      );
      this.age[i] = 0;
      this.life[i] = 0.7 + 0.7 * Math.random();
    }
  }
  /** g: gravity, m/s²; light 0..1. */
  update(dt: number, air: boolean, g: number, light: number) {
    this.t += dt;
    if (this.body < 0) return;
    const up = norm(this.anchor);
    const drag = air ? Math.exp(-3.5 * dt) : 1;
    const fall = air ? 0.4 : g;
    for (let i = 0; i < PUFFS; i++) {
      const t = this.life[i] < 0 ? 1 : (this.age[i] += dt) / this.life[i];
      if (t >= 1) {
        this.life[i] = -1;
        this.size[i] = this.alpha[i] = 0;
        continue;
      }
      for (let c = 0; c < 3; c++) {
        const k = i * 3 + c;
        this.vel[k] = this.vel[k] * drag - up[c] * fall * dt;
        this.pos[k] += this.vel[k] * dt;
      }
      this.size[i] = 0.1 + (air ? 0.45 : 0.22) * t;
      this.alpha[i] = 0.4 * (1 - t) * (0.15 + 0.85 * light);
    }
    for (const a of this.attrs) a.needsUpdate = true;
    if (air) {
      for (let i = 0; i < PRINTS; i++) {
        if (this.born[i] >= 0) {
          this.ink[i] = Math.max(0, this.ink[i] - (dt * 0.5) / FADE_AIR);
          if (!this.ink[i]) this.born[i] = -1;
        }
      }
      this.inkAttr.needsUpdate = true;
    }
  }
  /** The planet's centre from the render origin, and its turn. */
  place(body: number, bodyRel: Vec3, spin: number, show: boolean) {
    this.group.visible = show && body === this.body;
    if (!this.group.visible) return;
    const world = BODIES[body];
    const p = add(bodyRel, fixedToWorld(world, this.anchor, spin));
    this.group.position.set(p[0], p[1], p[2]);
    setTurn(this.group, world, spin);
  }
}
