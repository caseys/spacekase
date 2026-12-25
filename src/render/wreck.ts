import * as THREE from "three/webgpu";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import { freeObjects } from "./free";
import { bakedNoise } from "./noiseTex";
import { Q } from "../quality";
import { claimPoint } from "./sharedLights";
import { fxMaterial, toFx } from "./fx";
import {
  Discard,
  Fn,
  If,
  instancedDynamicBufferAttribute,
  length,
  smoothstep,
  uv,
} from "three/tsl";
import { BODIES, type Body } from "../sim/bodies";
import { Vec3, add, dot, len, norm, scale, sub } from "../sim/vec";
import { groundHeight as surfaceHeight } from "../terrain/height";
import { fixedToWorld } from "../sim/axis";
import { setTurn } from "./turn";
import { blastGrade, laterBlasts } from "../sim/blast";
import { Fireballs, gasColor } from "./fireball";
import { IceBurst } from "./iceBurst";
import { ShockRing } from "./shockRing";
import { shatter } from "./shatter";
import { Column, Glow } from "./fireSmoke";

type Node = any;

/**
 * A pool of CPU-simulated billboard particles (one instanced draw). Additive for fire and
 * sparks, alpha for smoke. Positions are in the wreck's local (planet-fixed) frame.
 */
const FRAGS = 70;

class Pool {
  readonly mesh: THREE.Sprite;
  readonly n: number;
  pos: Float32Array;
  vel: Float32Array;
  size: Float32Array;
  col: Float32Array;
  age: Float32Array;
  life: Float32Array;
  /** Per particle: kind (0 fireball, 1 spark, 2 flame, 3 smoke), start size, end size, rise. */
  meta: Float32Array;
  private attrs: THREE.InstancedBufferAttribute[];
  next = 0;
  live = 0;
  fresh = false; // spawned since the last step

  constructor(n: number, additive: boolean) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.col = new Float32Array(n * 4);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n).fill(-1);
    this.meta = new Float32Array(n * 4);
    const pA = new THREE.InstancedBufferAttribute(this.pos, 3);
    const sA = new THREE.InstancedBufferAttribute(this.size, 1);
    const cA = new THREE.InstancedBufferAttribute(this.col, 4);
    this.attrs = [pA, sA, cA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(
      new THREE.SpriteNodeMaterial(),
      additive ? "add" : "over",
    );
    mat.positionNode = instancedDynamicBufferAttribute(pA);
    mat.scaleNode = instancedDynamicBufferAttribute(sA);
    const c: Node = instancedDynamicBufferAttribute(cA);
    const r = length(uv().sub(0.5)).mul(2);
    // Billowy edges: noise breaks up each disc (smoke more than fire).
    const lump = bakedNoise(uv().mul(additive ? 2.5 : 3.4));
    const shape = smoothstep(1, 0.0, r.add(lump.mul(additive ? 0.15 : 0.25)));
    mat.colorNode = c.xyz;
    mat.opacityNode = Fn(() => {
      const a = shape.mul(c.w);
      If(a.lessThan(additive ? 0.02 : 0.03), () => {
        Discard();
      });
      return a;
    })();
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = n;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 6 : 5;
    toFx(this.mesh);
  }

  spawn(
    p: Vec3,
    v: Vec3,
    life: number,
    kind: number,
    s0: number,
    s1: number,
    rise = 0,
  ) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos.set(p, i * 3);
    this.vel.set(v, i * 3);
    this.age[i] = 0;
    this.life[i] = life;
    this.fresh = true;
    this.meta.set([kind, s0, s1, rise], i * 4);
  }

  clear() {
    this.life.fill(-1);
    this.size.fill(0);
    this.col.fill(0);
    this.live = 0;
    this.commit();
  }
  commit() {
    for (const a of this.attrs) a.needsUpdate = true;
  }
}

/** By level (Q().blast): cards of fire beside the first, chunks a ship breaks into in all, and into how many one part. */
const CARDS = [2, 5, 9];
const CHUNKS = [16, 40, 90];
const SPLIT = [4, 6, 9];
/** Time a frame spends on breaking parts up, ms: the fire hides that they go one after another. */
const SPLIT_MS = 3;

/** By level (Q().blast): pieces of all wrecks that lie about at once. Past that the oldest go first. */
const LYING = [80, 200, 400];
/** Wrecks at once by the same level: far more than anybody makes, unless they mean to. */
const WRECKS = [8, 16, 32];
/** By the same level: columns of smoke at once, the latest. World s one stands over a ground crash, by how big it was. */
const COLUMNS = [2, 4, 8];
const SMOKES = [1200, 3600];
/** s of a flash far off, and how much of the view (rad) it takes at least: it is seen from where its ship never was. */
const FLASH = 1.6;
const FLASH_WIDE = 0.012;
/** m from the view beyond which a wreck isn't drawn. */
export const SEEN = 15_000;
/** m and s within which ships that go up are one fire and one wreck. */
const TOGETHER = 5_000;
const AT_ONCE = 20;
/** s that wreckage lies about (each piece up to so much longer), and s it takes to go. */
const LIE = 1800;
const LONGER = 300;
const GO = 5;

interface Piece {
  obj: THREE.Object3D;
  v: Vec3; // m/s, wreck frame
  w: THREE.Vector3; // rad/s
  r: number; // rough radius, m
  rest: boolean;
  lain: number; // seconds at rest
  burn: number; // seconds of fire left
  cut?: true; // a chunk of a part: its geometry is its own
  flush: number; // seconds it has lain on its side, still sliding
  c: THREE.Vector3; // middle of its bulk, in its own axes (scaled)
  pts: THREE.Vector3[]; // its outermost points, in its own axes (scaled)
  flats: THREE.Vector3[]; // ways down (its own axes) in which it lies steadily
}

/** Directions in which a piece's outermost points are kept: round in 24 at five heights, and straight up and down. */
const DIRS: THREE.Vector3[] = [
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
];
for (const e of [-60, -30, 0, 30, 60]) {
  for (let i = 0; i < 24; i++) {
    DIRS.push(
      new THREE.Vector3().setFromSphericalCoords(
        1,
        ((90 - e) * Math.PI) / 180,
        (i / 24) * 2 * Math.PI,
      ),
    );
  }
}
/** Points looked at in one mesh, at most. */
const LOOK = 1200;

/** What a piece lies on: its outermost points, the middle of its bulk, and the sides it can rest on with its weight over them. */
function shapeOf(
  o: THREE.Object3D,
  look = LOOK,
): Pick<Piece, "pts" | "c" | "flats"> {
  o.updateMatrixWorld(true);
  // Its own axes, turned and placed as it is but not scaled.
  const inv = new THREE.Matrix4()
    .compose(
      o.getWorldPosition(new THREE.Vector3()),
      o.getWorldQuaternion(new THREE.Quaternion()),
      new THREE.Vector3(1, 1, 1),
    )
    .invert();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const far = DIRS.map(() => -Infinity);
  const best = DIRS.map(() => new THREE.Vector3());
  o.traverseVisible((x) => {
    if (!(x instanceof THREE.Mesh)) return;
    const at = x.geometry.getAttribute("position");
    if (!at) return;
    m.multiplyMatrices(inv, x.matrixWorld);
    const step = Math.max(1, Math.floor(at.count / look));
    for (let i = 0; i < at.count; i += step) {
      v.fromBufferAttribute(at, i).applyMatrix4(m);
      for (let k = 0; k < DIRS.length; k++) {
        const f = v.dot(DIRS[k]);
        if (f > far[k] + 1e-4) {
          far[k] = f;
          best[k].copy(v);
        }
      }
    }
  });
  const pts: THREE.Vector3[] = [];
  if (far[0] > -Infinity)
    for (const p of best)
      if (!pts.some((q) => q.distanceToSquared(p) < 1e-6)) pts.push(p);
  const box = new THREE.Box3().setFromPoints(pts);
  const size = box.getSize(new THREE.Vector3());
  const long = Math.max(size.x, size.y, size.z);
  // Nothing to see, or thinner than a sheet: its box will do (a point or a plane has no hull).
  if (pts.length < 4 || Math.min(size.x, size.y, size.z) < 0.01) {
    if (box.isEmpty())
      box.set(
        new THREE.Vector3(-0.3, 0, -0.3),
        new THREE.Vector3(0.3, 0.6, 0.3),
      );
    box.expandByScalar(0.01);
    pts.length = 0;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z])
          pts.push(new THREE.Vector3(x, y, z));
      }
    }
  }
  const hull = new ConvexHull().setFromPoints(pts);
  const mid = pts
    .reduce((a, p) => a.add(p), new THREE.Vector3())
    .divideScalar(pts.length);
  // The middle of its bulk, as if it were solid.
  const c = new THREE.Vector3();
  let vol = 0;
  for (const f of hull.faces) {
    const w = Math.max(0, f.area * (f.constant - f.normal.dot(mid)));
    c.addScaledVector(f.midpoint, 0.75 * w).addScaledVector(mid, 0.25 * w);
    vol += w;
  }
  if (vol > 0) c.divideScalar(vol);
  else c.copy(mid);
  // A side holds it if its middle lies over the points it would stand on.
  const flats: THREE.Vector3[] = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const dir = new THREE.Vector3();
  let low: THREE.Vector3 | null = null;
  let lowAt = Infinity;
  for (const f of hull.faces) {
    const n = f.normal;
    const h = f.constant - n.dot(c);
    if (!(f.area > 1e-8)) continue;
    if (h < lowAt) {
      lowAt = h;
      low = n;
    }
    if (flats.some((x) => x.dot(n) > 0.9999)) continue;
    const feet = pts.filter((p) => f.constant - n.dot(p) < 0.005 * long);
    e1.set(0, 1, 0).cross(n);
    if (e1.lengthSq() < 0.01) e1.set(1, 0, 0).cross(n);
    e1.normalize();
    e2.crossVectors(n, e1);
    let holds = true;
    for (let i = 0; i < 16 && holds; i++) {
      dir
        .copy(e1)
        .multiplyScalar(Math.cos((i * Math.PI) / 8))
        .addScaledVector(e2, Math.sin((i * Math.PI) / 8));
      holds = feet.some((p) => p.dot(dir) > c.dot(dir));
    }
    if (holds) flats.push(n.clone());
  }
  if (!flats.length)
    flats.push(low ? low.clone() : new THREE.Vector3(0, -1, 0)); // the side nearest its middle always holds
  return { pts, c, flats };
}

/** Colour ramp for fire: white-hot → yellow → orange → deep red as u goes 0 → 1. */
export function fireColor(u: number, out: number[]) {
  const k: [number, number, number, number][] = [
    [0, 1, 0.95, 0.8],
    [0.15, 1, 0.75, 0.3],
    [0.45, 1, 0.42, 0.08],
    [0.8, 0.6, 0.12, 0.03],
    [1, 0.25, 0.05, 0.02],
  ];
  for (let i = 1; i < k.length; i++) {
    if (u <= k[i][0]) {
      const a = k[i - 1];
      const b = k[i];
      const f = (u - a[0]) / (b[0] - a[0]);
      out[0] = a[1] + (b[1] - a[1]) * f;
      out[1] = a[2] + (b[2] - a[2]) * f;
      out[2] = a[3] + (b[3] - a[3]) * f;
      return;
    }
  }
  out[0] = 0.25;
  out[1] = 0.05;
  out[2] = 0.02;
}

/**
 * Scorched copies of part materials, made once per (material, shade) and reused: cloning every
 * piece's materials at the moment of an explosion built dozens of new shaders in one frame.
 */
const SCORCH_SHADES = 3;
const scorchCache = new WeakMap<THREE.Material, THREE.Material[]>();
function scorched(mt: THREE.Material, shade: number): THREE.Material {
  let list = scorchCache.get(mt);
  if (!list) {
    list = [];
    for (let k = 0; k < SCORCH_SHADES; k++) {
      const c = mt.clone() as THREE.MeshStandardMaterial;
      if (c.color)
        c.color.multiplyScalar(0.35 + (0.25 * k) / (SCORCH_SHADES - 1));
      if ("roughness" in c)
        c.roughness = Math.min(1, (c.roughness ?? 0.5) + 0.3);
      if ("metalness" in c) c.metalness = Math.max(0, (c.metalness ?? 0) * 0.5);
      if ("emissiveIntensity" in c) c.emissiveIntensity = 0; // (burnt, nothing glows)
      list.push(c);
    }
    scorchCache.set(mt, list);
  }
  return list[shade];
}

/**
 * Meshes that draw root's geometry with each scorched copy of its materials, for one warm-up
 * frame at launch: the explosion then finds every shader and pipeline already built.
 */
export function scorchWarmers(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((m) => {
    if (
      !(m instanceof THREE.Mesh) ||
      Array.isArray(m.material) ||
      m.material.transparent
    )
      return;
    for (let k = 0; k < SCORCH_SHADES; k++) {
      const w = new THREE.Mesh(m.geometry, scorched(m.material, k));
      w.matrixAutoUpdate = false;
      w.matrix.copy(m.matrixWorld);
      w.frustumCulled = false;
      out.push(w);
    }
  });
  return out;
}

/** What burns when a ship goes up: one set of it, however many wrecks lie about. It goes with the latest. */
class Burst {
  readonly fire = new Pool(Q().wreckFire, true);
  readonly smoke = new Pool(Q().wreckSmoke, false);
  readonly balls = new Fireballs();
  readonly ring = new ShockRing();
  readonly ice = new IceBurst();
  get meshes() {
    return [this.fire, this.smoke, this.balls, this.ring, this.ice].map(
      (x) => x.mesh,
    );
  }
  clear() {
    for (const x of [this.fire, this.smoke, this.balls, this.ring, this.ice])
      x.clear();
  }
}
const fragShape = new THREE.BoxGeometry(1, 0.06, 0.7);
const fragSkin = new THREE.MeshStandardMaterial({
  color: 0x3a3836,
  roughness: 0.8,
  metalness: 0.3,
});

/**
 * A destroyed vessel: its parts as tumbling, bouncing, scorched debris, plus a fireball,
 * sparks, a light flash, small fires on some pieces and (in air) lingering smoke. Everything
 * lives in the planet-fixed frame around an anchor at the crash point.
 */
export class Wreck {
  readonly group = new THREE.Group();
  private on = false;
  /** Its fragments all lie still and none is going: nothing to place anew. */
  private still = false;
  /** Far up in a vacuum all of it is in orbit together: nothing falls. */
  private floats = false;
  private pieces: Piece[] = [];
  /** Still to be broken up, and how many chunks may come of it in all. */
  private toSplit: Piece[] = [];
  private chunks = 0;
  private onGround = false;
  // Small hull fragments thrown out by the blast (one instanced draw).
  private frag: THREE.InstancedMesh;
  private fp = new Float32Array(FRAGS * 3);
  private fv = new Float32Array(FRAGS * 3);
  private fq: THREE.Quaternion[] = [];
  private fw: THREE.Vector3[] = [];
  private fs = new Float32Array(FRAGS);
  private fRest = new Uint8Array(FRAGS);
  private fLain = new Float32Array(FRAGS);
  /** m each can fly before the ground has to be looked up again. */
  private fFree = new Float32Array(FRAGS);
  private anchor: Vec3 = [0, 0, 1];
  bodyId = 0;
  private R = 1;
  private air = true;
  private t = 0;
  private energy = 0;
  private size = 5;
  /** Is what lies there (planet-fixed) left until somebody clears it? */
  stays: (at: Vec3) => boolean = () => false;
  private sQ = new THREE.Quaternion();
  private sQ2 = new THREE.Quaternion();
  private sV = new THREE.Vector3();
  private sV2 = new THREE.Vector3();
  private sV3 = new THREE.Vector3();
  private sV4 = new THREE.Vector3();
  private sM = new THREE.Matrix4();
  private static readonly Y = new THREE.Vector3(0, 1, 0);

  /** ownsGeometry false: the pieces' geometry is shared with a live vessel view (stage debris), so clear() keeps it. */
  constructor(
    private readonly ownsGeometry = true,
    private readonly burst = new Burst(),
  ) {
    this.frag = new THREE.InstancedMesh(fragShape, fragSkin, FRAGS);
    this.frag.castShadow = true;
    this.frag.frustumCulled = false;
    this.frag.count = 0;
    for (let i = 0; i < FRAGS; i++) {
      this.fq.push(new THREE.Quaternion());
      this.fw.push(new THREE.Vector3());
    }
    this.group.add(this.frag, ...burst.meshes);
    this.group.visible = false;
  }

  get active() {
    return this.on;
  }
  /** The fire is its own, and not that of a later one. */
  private get burns() {
    return this.burst.fire.mesh.parent === this.group;
  }
  /** Pieces that lie about and aren't going yet. */
  get lying() {
    return this.pieces.filter((p) => p.lain <= LIE).length;
  }
  /** The oldest n of its pieces go now. */
  thin(n: number) {
    for (const p of this.pieces
      .filter((p) => p.rest && p.lain <= LIE)
      .sort((a, b) => b.lain - a.lain)
      .slice(0, n))
      p.lain = LIE + 1e-3;
  }
  /** Nothing is left of it. */
  get spent() {
    return (
      this.t > 60 &&
      !this.pieces.length &&
      this.fLain.subarray(0, this.frag.count).every((s) => s > LIE + GO)
    );
  }

  /**
   * pieces: the vessel's part objects (already in world space); anchor: planet-fixed crash
   * point; vBody: vessel velocity relative to the ground (planet-fixed); groundN: local up if
   * it hit the ground (null in the air); fuel: kg of propellant left; air: has atmosphere.
   */
  explode(
    objs: THREE.Object3D[],
    anchor: Vec3,
    vBody: Vec3,
    ground: boolean,
    fuel: number,
    air: boolean,
    bodyId: number,
    R: number,
    spinAngle: number,
    bodyRel: Vec3,
    append = false,
    /** What it struck with, m/s (0: it broke up or burned). */
    speed = 0,
  ) {
    this.begin(anchor, bodyId, R, air, spinAngle, bodyRel, append);
    anchor = this.anchor;
    const up = norm(anchor);
    this.floats =
      !air && len(anchor) - R - surfaceHeight(bodyId, up, R) > 5_000;
    // Fireball scale: ~2 m for a dry wreck, growing with the cube root of the fuel aboard.
    this.energy = Math.min(1, 0.15 + Math.cbrt(fuel / 2e5));
    this.size = 3 + 22 * this.energy;
    // Bulk motion: a ground impact keeps a little of the slide; in the air, some of the speed.
    const vn = dot(vBody, up);
    let bulk = ground
      ? scale(sub(vBody, scale(up, vn)), 0.25)
      : scale(vBody, Math.min(1, 50 / Math.max(1, len(vBody))));
    if (!air) bulk = [0, 0, 0];

    const centre = new THREE.Vector3();
    objs.forEach((o) => centre.add(o.getWorldPosition(new THREE.Vector3())));
    if (objs.length) centre.divideScalar(objs.length);
    else this.group.getWorldPosition(centre); // (nothing of it is known here but that it went up)
    for (const o of objs) {
      this.group.attach(o);
      const r = Math.max(
        0.3,
        new THREE.Box3()
          .setFromObject(o)
          .getSize(new THREE.Vector3())
          .multiplyScalar(0.5)
          .length(),
      );
      const dir = o
        .getWorldPosition(new THREE.Vector3())
        .sub(centre)
        .normalize();
      const out = (6 + Math.random() * 20) * (0.4 + this.energy);
      const lift = (3 + Math.random() * 12) * (0.4 + this.energy);
      // dir is in world axes; express it in the wreck's (planet-fixed) axes.
      const dirL = dir
        .clone()
        .applyQuaternion(
          this.group.getWorldQuaternion(new THREE.Quaternion()).invert(),
        );
      const v: Vec3 = add(
        add(bulk, scale([dirL.x, dirL.y, dirL.z], out)),
        scale(up, lift),
      );
      const w = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5,
      ).multiplyScalar(6 / Math.sqrt(r));
      // Crumple and scorch: squash along a random axis, darken (shared scorched copies, so the
      // hangar and other vessels keep theirs).
      o.scale.multiply(
        new THREE.Vector3(
          1 - Math.random() * 0.3,
          1 - Math.random() * 0.35,
          1 - Math.random() * 0.3,
        ),
      );
      o.traverse((m) => {
        if (m instanceof THREE.Sprite || m instanceof THREE.Light) {
          m.visible = false;
          return;
        }
        if (!(m instanceof THREE.Mesh)) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const cl = mats.map((mt) =>
          scorched(mt, Math.floor(Math.random() * SCORCH_SHADES)),
        );
        m.material = Array.isArray(m.material) ? cl : cl[0];
      });
      this.addPiece(
        o,
        v,
        w,
        air && Math.random() < 0.55 ? 5 + Math.random() * 12 * this.energy : 0,
      );
    }

    // A burst of puffs expanding from the centre (in air, only the glow within the fireball), then sparks.
    const c0w = this.group.worldToLocal(centre.clone());
    const c0: Vec3 = [c0w.x, c0w.y, c0w.z];
    const nFb = Math.round((60 + 160 * this.energy) * (air ? 0.25 : 1));
    for (let i = 0; i < nFb; i++) {
      const d = norm([
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5,
      ]);
      const sp = this.size * (0.6 + Math.random() * 1.6) * (air ? 1 : 1.8);
      const v = add(
        add(scale(d, sp), scale(up, this.size * 0.4 * Math.random())),
        scale(bulk, 0.5),
      );
      this.burst.fire.spawn(
        add(c0, scale(d, Math.random() * this.size * 0.2)),
        v,
        0.35 + Math.random() * 0.4,
        0,
        this.size * 0.25,
        this.size * (0.8 + Math.random() * 0.8),
        2,
      );
    }
    for (let i = 0; i < 140; i++) {
      const d = norm([
        Math.random() - 0.5,
        Math.random() - 0.5 + 0.3,
        Math.random() - 0.5,
      ]);
      const v = add(scale(d, 15 + Math.random() * 45), bulk);
      this.burst.fire.spawn(
        c0,
        v,
        0.6 + Math.random() * 1.6,
        1,
        0.25 + Math.random() * 0.3,
        0.1,
        0,
      );
    }
    // Fragments: torn panels flung out from the blast, more with more energy.
    const nf = Math.round(FRAGS * (0.4 + 0.6 * this.energy));
    this.frag.count = nf;
    this.still = false;
    for (let i = 0; i < nf; i++) {
      const d = norm([
        Math.random() - 0.5,
        Math.random() - 0.5 + 0.35,
        Math.random() - 0.5,
      ]);
      const v = add(
        add(scale(d, (8 + Math.random() * 35) * (0.5 + this.energy)), bulk),
        scale(up, 4 * Math.random()),
      );
      this.fp.set(add(c0, scale(d, Math.random() * 2)), i * 3);
      this.fv.set(v, i * 3);
      this.fq[i].setFromEuler(
        new THREE.Euler(
          Math.random() * 6,
          Math.random() * 6,
          Math.random() * 6,
        ),
      );
      this.fw[i]
        .set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .multiplyScalar(14);
      this.fs[i] = 0.3 + Math.random() * 1.1;
      this.fRest[i] = 0;
      this.fFree[i] = 0;
      this.fLain[i] = -Math.random() * LONGER;
    }
    if (!air)
      this.burst.ice.start(
        c0,
        14 + 26 * this.energy,
        scale(up, this.floats ? 0 : -BODIES[bodyId].mu / (R * R)),
      );
    this.detonate(c0, bulk, up, ground, fuel);
    this.breakUp(objs, up, ground, blastGrade(speed, fuel));
    this.t = 0;
  }

  /** What burns goes up at once: a flash and a fireball, tanks after it, and the front running out over the ground. */
  private detonate(
    c: Vec3,
    bulk: Vec3,
    up: Vec3,
    ground: boolean,
    fuel: number,
  ) {
    const S = this.size * 3.2;
    const v = scale(bulk, 0.5);
    this.onGround = ground;
    const go = (at: Vec3, S: number, wait: number, cards: number) => {
      if (!this.air) {
        this.burst.balls.bare(at, v, S, wait);
        return;
      }
      this.burst.balls.add({
        kind: "flash",
        at: [...at],
        v: [...v],
        size: S * 1.9,
        wait,
        dur: 0.16,
        heat: 9,
      });
      const dur = 1 + 1.1 * this.energy;
      this.burst.balls.add({
        kind: "fire",
        at: [...at],
        v: [...v],
        size: S,
        wait,
        dur,
      });
      for (let i = 0; i < cards; i++) {
        const d = norm([
          Math.random() - 0.5,
          Math.random() - 0.5,
          Math.random() - 0.5,
        ]);
        this.burst.balls.add({
          kind: "fire",
          at: add(at, scale(d, S * 0.16)),
          v: add(v, add(scale(d, S * 0.5), scale(up, S * 0.1))),
          size: S * (0.35 + Math.random() * 0.3),
          wait: wait + Math.random() * 0.14,
          dur: dur * (0.7 + Math.random() * 0.4),
          heat: 0.8,
        });
      }
    };
    const cards = CARDS[Q().blast];
    go(c, S, 0, cards);
    for (const wait of laterBlasts(fuel)) {
      const p = this.pieces[Math.floor(Math.random() * this.pieces.length)];
      const o = p ? p.obj.position : new THREE.Vector3(...c);
      go(
        add(c, scale(sub([o.x, o.y, o.z], c), 0.7)),
        S * (0.45 + Math.random() * 0.2),
        wait,
        Math.floor(cards / 3),
      );
    }
    if (ground)
      this.burst.ring.start(
        this.anchor,
        (d) => this.R + surfaceHeight(this.bodyId, d, this.R),
        35 + 2.4 * Math.cbrt(Math.max(0, fuel)),
        this.air,
      );
  }

  /** Which parts don't stay whole: at 1 those nearest the blow, at 2 most of them, the largest first. */
  private breakUp(
    objs: THREE.Object3D[],
    up: Vec3,
    ground: boolean,
    grade: 0 | 1 | 2,
  ) {
    this.toSplit = [];
    if (!grade) return;
    const level = Q().blast;
    const of = this.pieces.filter((p) => objs.includes(p.obj));
    const height = (p: Piece) => dot(p.obj.position.toArray(), up);
    if (grade === 1) {
      // From below on the ground; in the air, wherever it began.
      of.sort((a, b) => (ground ? height(a) - height(b) : b.r - a.r));
      of.length = Math.ceil(of.length / 3);
    }
    this.chunks = CHUNKS[level] / (grade === 1 ? 2 : 1);
    this.toSplit = of.sort((a, b) => b.r - a.r);
  }

  private splitSome() {
    const start = performance.now();
    while (this.toSplit.length && performance.now() - start < SPLIT_MS) {
      const p = this.toSplit.shift()!;
      const n = Math.min(this.chunks, SPLIT[Q().blast]);
      if (n < 2) {
        this.toSplit = [];
        return;
      }
      const at = this.pieces.indexOf(p);
      const chunks = at < 0 ? null : shatter(p.obj, n);
      if (!chunks) continue;
      this.chunks -= chunks.length;
      this.pieces.splice(at, 1);
      p.obj.removeFromParent();
      if (this.ownsGeometry)
        p.obj.traverse((m) => {
          if (m instanceof THREE.Mesh) m.geometry.dispose();
        });
      freeObjects(p.obj);
      for (const o of chunks) {
        const w = new THREE.Vector3(
          Math.random() - 0.5,
          Math.random() - 0.5,
          Math.random() - 0.5,
        ).multiplyScalar(14);
        this.addPiece(o, [...p.v], w, Math.random() < 0.25 ? p.burn : 0, 120);
        const c = this.pieces[this.pieces.length - 1];
        c.cut = true;
        // Away from the middle of the part it was.
        const d = c.c
          .clone()
          .applyQuaternion(o.quaternion)
          .add(o.position)
          .sub(
            this.sV
              .copy(p.c)
              .applyQuaternion(p.obj.quaternion)
              .add(p.obj.position),
          )
          .normalize()
          .multiplyScalar((4 + Math.random() * 10) * (0.5 + this.energy));
        c.v = add(c.v, [d.x, d.y, d.z]);
      }
    }
  }

  /**
   * Start a wreck at anchor (planet-fixed), or with append, add to the active one when it lies
   * within a few km (its anchor and frame stay; the new pieces keep their world transforms).
   */
  private begin(
    anchor: Vec3,
    bodyId: number,
    R: number,
    air: boolean,
    spinAngle: number,
    bodyRel: Vec3,
    append: boolean,
  ) {
    if (!(
      append &&
      this.active &&
      this.bodyId === bodyId &&
      len(sub(anchor, this.anchor)) < 5_000
    )) {
      this.clear();
      this.anchor = anchor;
      this.bodyId = bodyId;
      this.R = R;
      this.air = air;
      this.energy = 0;
      this.t = 0;
      if (!this.burns) {
        this.burst.clear();
        this.group.add(...this.burst.meshes);
      }
    }
    this.on = this.group.visible = true;
    this.place(bodyRel, BODIES[bodyId], spinAngle);
    this.group.updateMatrixWorld(true);
  }

  private addPiece(
    o: THREE.Object3D,
    v: Vec3,
    w: THREE.Vector3,
    burn: number,
    look?: number,
  ) {
    const s = shapeOf(o, look);
    this.pieces.push({
      obj: o,
      v,
      w,
      r: Math.max(0.3, ...s.pts.map((p) => p.distanceTo(s.c))),
      ...s,
      rest: false,
      lain: -Math.random() * LONGER,
      burn,
      flush: 0,
    });
  }

  /**
   * An intact piece reaching the ground gently (a spent stage, a fairing half): no blast, it just
   * lands, bounces, topples and settles. v: planet-fixed m/s; w: rad/s in planet-fixed axes.
   */
  drop(
    o: THREE.Object3D,
    v: Vec3,
    w: THREE.Vector3,
    anchor: Vec3,
    air: boolean,
    bodyId: number,
    R: number,
    spinAngle: number,
    bodyRel: Vec3,
  ) {
    this.begin(anchor, bodyId, R, air, spinAngle, bodyRel, true);
    o.updateMatrixWorld(true);
    this.group.attach(o);
    this.addPiece(o, v, w, 0);
  }

  /** Pieces of something else that the blast tore up (where they are now, world axes): they fly with the rest. */
  fling(pieces: THREE.Mesh[]) {
    if (!this.active) return;
    const up = norm(this.anchor);
    for (const m of pieces) {
      this.group.attach(m);
      const n = [3, 5, 8][Q().blast];
      for (const o of shatter(m, n) ?? [m]) {
        this.addPiece(
          o,
          [0, 0, 0],
          new THREE.Vector3(
            Math.random() - 0.5,
            Math.random() - 0.5,
            Math.random() - 0.5,
          ).multiplyScalar(1.6),
          0,
          120,
        );
        const p = this.pieces[this.pieces.length - 1];
        p.cut = true;
        // Away from the blast, the slower the bigger it is.
        const d = p.c
          .clone()
          .applyQuaternion(o.quaternion)
          .add(o.position)
          .normalize()
          .multiplyScalar(((5 + Math.random() * 7) * 3) / (2 + p.r));
        p.v = add([d.x, d.y, d.z], scale(up, 1 + Math.random() * 3));
      }
      if (m.parent && !this.pieces.some((p) => p.obj === m)) {
        m.removeFromParent();
        m.geometry.dispose();
        freeObjects(m);
      }
    }
  }

  /** Planet-fixed position of the wreck site (for culling). */
  get site(): Vec3 {
    return this.anchor;
  }

  /** older: s the world has gone on, by which what lies there ages. */
  update(dt: number, light: number, older = dt) {
    if (!this.on) return;
    const { burns } = this;
    dt = Math.min(dt, 0.1);
    this.t += dt;
    const up = norm(this.anchor);
    const g = this.floats ? 0 : BODIES[this.bodyId].mu / (this.R * this.R);
    // Flash: bright for a moment, then the fires' glow.
    const burning = this.pieces.reduce((n, p) => n + (p.burn > 0 ? 1 : 0), 0);
    if (burns)
      claimPoint(
        this.group.getWorldPosition(this.sV),
        0xffaa55,
        (6e4 * this.energy * Math.exp(-this.t * 6) + burning * 400) *
          (0.3 + 0.7 * (1 - light)),
        30 + this.size * 25,
      );
    this.tidy(older, up);

    if (this.toSplit.length) this.splitSome();
    if (burns) {
      this.burst.balls.step(dt, up, light, this.onGround);
      this.burst.ring.step(dt, light);
      this.burst.ice.step(dt, light);
    }

    // Debris.
    const q = this.sQ;
    for (const p of this.pieces) {
      if (!p.rest) {
        const o = p.obj.position;
        p.v = add(p.v, scale(up, -g * dt));
        if (this.air) p.v = scale(p.v, 1 - 0.08 * dt);
        o.set(o.x + p.v[0] * dt, o.y + p.v[1] * dt, o.z + p.v[2] * dt);
        const wl = p.w.length();
        if (wl > 1e-4)
          p.obj.quaternion.premultiply(
            q.setFromAxisAngle(this.sV.copy(p.w).divideScalar(wl), wl * dt),
          );
        this.touch(p, g, dt);
      }
      // Small fires on some pieces (and smoke from them).
      if (p.burn > 0 && burns) {
        p.burn -= dt;
        const at: Vec3 = [p.obj.position.x, p.obj.position.y, p.obj.position.z];
        if (Math.random() < dt * 30) {
          const j: Vec3 = [
            (Math.random() - 0.5) * p.r,
            (Math.random() - 0.5) * p.r,
            (Math.random() - 0.5) * p.r,
          ];
          this.burst.fire.spawn(
            add(at, j),
            add(scale(up, 2 + Math.random() * 3), scale(p.v, 0.5)),
            0.4 + Math.random() * 0.5,
            2,
            p.r * 0.5,
            p.r * 0.9,
            0,
          );
        }
        if (this.air && Math.random() < dt * 6) {
          this.burst.smoke.spawn(
            add(at, scale(up, p.r)),
            scale(up, 2 + Math.random() * 3),
            10 + Math.random() * 10,
            3,
            p.r,
            p.r * 6,
            0,
          );
        }
      }
    }

    // Smoke rises from the fireball for a while after the blast (air only).
    if (burns && this.air && this.t < 2.5) {
      const rate = (25 + 60 * this.energy) * Math.max(0, 1 - this.t / 2.5);
      const n = Math.floor(rate * dt + Math.random());
      for (let i = 0; i < n; i++) {
        const d = norm([
          Math.random() - 0.5,
          Math.random() * 0.6,
          Math.random() - 0.5,
        ]);
        const cp = this.pieces.length
          ? this.pieces[Math.floor(Math.random() * this.pieces.length)].obj
              .position
          : new THREE.Vector3();
        this.burst.smoke.spawn(
          add([cp.x, cp.y, cp.z], scale(d, this.size * 0.3 * Math.random())),
          add(
            scale(d, 1.5 + Math.random() * 3),
            scale(up, 2 + Math.random() * 4),
          ),
          12 + Math.random() * 12,
          3,
          this.size * 0.35,
          this.size * (1 + Math.random()),
          0,
        );
      }
    }

    if (!this.still) this.stepFrags(dt, up, g);
    if (!burns) return;
    this.stepPool(this.burst.fire, dt, up, g, light);
    this.stepPool(this.burst.smoke, dt, up, g, light);
  }

  /** Fragments: ballistic, tumbling, stop where they land. */
  private stepFrags(dt: number, up: Vec3, g: number) {
    const m = this.sM;
    const qq = this.sQ2;
    const sc = this.sV4;
    const pv = this.sV3;
    for (let i = 0; i < this.frag.count; i++) {
      const k = i * 3;
      if (!this.fRest[i]) {
        for (let j = 0; j < 3; j++)
          this.fv[k + j] =
            this.fv[k + j] * (1 - (this.air ? 0.4 : 0) * dt) - up[j] * g * dt;
        for (let j = 0; j < 3; j++) this.fp[k + j] += this.fv[k + j] * dt;
        const wl = this.fw[i].length();
        this.fq[i].premultiply(
          qq.setFromAxisAngle(
            this.sV.copy(this.fw[i]).divideScalar(wl),
            wl * dt,
          ),
        );
        this.fFree[i] -=
          Math.hypot(this.fv[k], this.fv[k + 1], this.fv[k + 2]) * dt;
        if (this.fFree[i] <= 0) this.landFrag(i);
      }
      m.compose(
        pv.set(this.fp[k], this.fp[k + 1], this.fp[k + 2]),
        this.fq[i],
        sc.setScalar(
          this.fs[i] * Math.min(1, Math.max(0, 1 - (this.fLain[i] - LIE) / GO)),
        ),
      );
      this.frag.setMatrixAt(i, m);
    }
    this.frag.instanceMatrix.needsUpdate = true;
    this.still = this.fRest
      .subarray(0, this.frag.count)
      .every((r, i) => r && (this.fLain[i] <= LIE || this.fLain[i] > LIE + GO));
  }

  /** Stop fragment i, or let it bounce, if it has come to the ground. */
  private landFrag(i: number) {
    const k = i * 3;
    const world: Vec3 = add(this.anchor, [
      this.fp[k],
      this.fp[k + 1],
      this.fp[k + 2],
    ]);
    const d = norm(world);
    const h =
      len(world) -
      this.R -
      surfaceHeight(this.bodyId, d, this.R) -
      0.04 * this.fs[i];
    // Looking up the ground is slow. From h above it, it takes more than this to reach any slope of up to 65°.
    this.fFree[i] = Math.max(0, h * 0.4);
    if (h >= 0) return;
    for (let j = 0; j < 3; j++) this.fp[k + j] -= d[j] * h;
    const vn =
      this.fv[k] * d[0] + this.fv[k + 1] * d[1] + this.fv[k + 2] * d[2];
    if (vn < -3) {
      // A small bounce, losing most of its speed.
      for (let j = 0; j < 3; j++)
        this.fv[k + j] = (this.fv[k + j] - d[j] * vn * 1.35) * 0.35;
      this.fw[i].multiplyScalar(0.5);
    } else {
      // Settle flat: thin axis (local Y) along the local vertical, random heading.
      this.fq[i]
        .setFromUnitVectors(Wreck.Y, this.sV.set(d[0], d[1], d[2]))
        .multiply(this.sQ2.setFromAxisAngle(Wreck.Y, Math.random() * 6.28));
      this.fRest[i] = 1;
    }
  }

  /** What has lain for long enough goes: pieces sink into the ground, fragments shrink. */
  private tidy(dt: number, up: Vec3) {
    /** So long has something at rest lain now; it starts again where it is to stay. */
    const lie = (was: number, at: () => Vec3) => {
      const now = was + dt;
      return was <= LIE && now > LIE && this.stays(add(this.anchor, at()))
        ? 0
        : now;
    };
    const gone: Piece[] = [];
    for (const p of this.pieces) {
      if (!p.rest) continue;
      const o = p.obj.position;
      p.lain = lie(p.lain, () => [o.x, o.y, o.z]);
      if (p.lain <= LIE) continue;
      const down = (2.2 * p.r * dt) / GO;
      o.set(o.x - up[0] * down, o.y - up[1] * down, o.z - up[2] * down);
      if (p.lain > LIE + GO) gone.push(p);
    }
    if (gone.length) {
      this.pieces = this.pieces.filter((p) => !gone.includes(p));
      this.discard(gone);
    }
    for (let i = 0; i < this.frag.count; i++) {
      if (!this.fRest[i]) continue;
      this.fLain[i] = lie(this.fLain[i], () => [
        this.fp[i * 3],
        this.fp[i * 3 + 1],
        this.fp[i * 3 + 2],
      ]);
      if (this.fLain[i] > LIE && this.fLain[i] <= LIE + GO) this.still = false;
    }
  }

  /**
   * A piece on the ground: it stands on its lowest point and tips over onto the flat side nearest the ground (of those
   * that hold its weight), until it lies flush on the slope there.
   */
  private touch(p: Piece, g: number, dt: number) {
    const o = p.obj.position;
    const pq = p.obj.quaternion;
    const c = this.sV.copy(p.c).applyQuaternion(pq).add(o);
    const world = add(this.anchor, [c.x, c.y, c.z]);
    const d = norm(world);
    if (
      len(world) - this.R - surfaceHeight(this.bodyId, d, this.R) >
      1.5 * p.r + 1
    )
      return;
    // The ground under it, as a plane as wide as the piece.
    const at = (x: Vec3) => {
      const e = norm(x);
      return scale(e, this.R + surfaceHeight(this.bodyId, e, this.R));
    };
    const s1 = norm(Math.abs(d[1]) < 0.9 ? [d[2], 0, -d[0]] : [0, -d[2], d[1]]);
    const s2: Vec3 = [
      d[1] * s1[2] - d[2] * s1[1],
      d[2] * s1[0] - d[0] * s1[2],
      d[0] * s1[1] - d[1] * s1[0],
    ];
    const a = at(add(world, scale(s1, p.r)));
    const b = at(add(world, scale(s1, -p.r)));
    const e = at(add(world, scale(s2, p.r)));
    const f = at(add(world, scale(s2, -p.r)));
    const n = this.sV2
      .set(...sub(a, b))
      .cross(this.sV3.set(...sub(e, f)))
      .normalize();
    if (n.x * d[0] + n.y * d[1] + n.z * d[2] < 0) n.negate();
    const under = sub(at(world), this.anchor);
    const level = n.x * under[0] + n.y * under[1] + n.z * under[2];
    const lowest = () => {
      let m = Infinity;
      for (const q of p.pts)
        m = Math.min(m, this.sV4.copy(q).applyQuaternion(pq).dot(n));
      return m + o.dot(n) - level;
    };
    const h = lowest();
    if (h >= 0.02) return;
    if (h < 0) o.addScaledVector(n, -h);
    const N: Vec3 = [n.x, n.y, n.z];
    const vn = dot(p.v, N);
    if (vn < 0) p.v = sub(p.v, scale(N, vn * 1.3));
    p.v = scale(p.v, 1 - Math.min(1, 6 * dt)); // ground friction
    // The flat side facing the ground most squarely.
    let flat = p.flats[0];
    let near = -Infinity;
    for (const x of p.flats) {
      const k = -this.sV4.copy(x).applyQuaternion(pq).dot(n);
      if (k > near) {
        near = k;
        flat = x;
      }
    }
    const off = Math.acos(Math.min(1, Math.max(-1, near)));
    const face = this.sV3.copy(flat).applyQuaternion(pq);
    const down = this.sV4.copy(n).negate();
    p.w.multiplyScalar(1 - Math.min(1, 2.5 * dt));
    if (off < 0.06 && p.w.length() < 0.6) {
      // Almost there: ease it flush.
      const turn = this.sQ.setFromUnitVectors(face, down);
      const lies = off < 0.003;
      const done = lies && (len(p.v) < 0.3 || p.flush > 6); // on a slope too steep to stop on, it catches on something
      p.flush = lies ? p.flush + dt : 0;
      pq.premultiply(
        done ? turn : this.sQ2.identity().slerp(turn, Math.min(1, 6 * dt)),
      );
      p.w.multiplyScalar(1 - Math.min(1, 10 * dt));
      if (done) {
        o.addScaledVector(n, -lowest());
        p.rest = true;
        p.v = [0, 0, 0];
        p.w.set(0, 0, 0);
      }
    } else
      p.w.addScaledVector(
        face.cross(down).normalize(),
        (g / p.r) * Math.max(0.2, Math.sin(off)) * 1.5 * dt,
      );
  }

  private stepPool(P: Pool, dt: number, up: Vec3, g: number, light: number) {
    if (P.live === 0 && !P.fresh) return; // empty: no loop, no upload
    P.fresh = false;
    const c = [0, 0, 0];
    P.live = 0;
    for (let i = 0; i < P.n; i++) {
      if (P.life[i] < 0) continue;
      P.age[i] += dt;
      const u = P.age[i] / P.life[i];
      if (u >= 1) {
        P.life[i] = -1;
        P.size[i] = 0;
        P.col[i * 4 + 3] = 0;
        continue;
      }
      P.live++;
      const kind = P.meta[i * 4];
      const s0 = P.meta[i * 4 + 1];
      const s1 = P.meta[i * 4 + 2];
      const k = i * 3;
      // Motion: fireball puffs decelerate hard and rise; sparks fall; smoke drifts up and slows.
      if (kind === 0 && this.air) {
        for (let j = 0; j < 3; j++)
          P.vel[k + j] =
            P.vel[k + j] * (1 - Math.min(1, 4 * dt)) + up[j] * 3 * dt;
      } else if (kind === 1) {
        for (let j = 0; j < 3; j++)
          P.vel[k + j] =
            P.vel[k + j] * (1 - (this.air ? 0.6 : 0) * dt) - up[j] * g * dt;
      } else if (kind === 3) {
        for (let j = 0; j < 3; j++)
          P.vel[k + j] = P.vel[k + j] * (1 - 0.25 * dt);
      }
      for (let j = 0; j < 3; j++) P.pos[k + j] += P.vel[k + j] * dt;
      P.size[i] =
        s0 + (s1 - s0) * (kind === 3 ? Math.sqrt(u) : 1 - (1 - u) ** 2);
      // Keep big puffs above the ground (the crash site's level), or the terrain in front cuts them off.
      if ((kind === 3 || kind === 0) && !this.floats) {
        const h =
          P.pos[k] * up[0] + P.pos[k + 1] * up[1] + P.pos[k + 2] * up[2];
        const minH = P.size[i] * 0.45;
        if (h < minH)
          for (let j = 0; j < 3; j++) P.pos[k + j] += up[j] * (minH - h);
      }
      const o = i * 4;
      if (kind === 3) {
        // Smoke: dark grey near the fire, lighter and thinner as it spreads; lit by daylight.
        const shade = (0.38 + 0.3 * u) * (0.25 + 0.75 * light);
        P.col[o] = shade;
        P.col[o + 1] = shade * 0.97;
        P.col[o + 2] = shade * 0.95;
        P.col[o + 3] = Math.min(1, P.age[i] * 2) * (1 - u) ** 1.3 * 0.3;
      } else {
        if (kind === 0 && !this.air) gasColor(u, c);
        else fireColor(kind === 1 ? u * 0.7 : u, c);
        const hdr = kind === 0 ? (this.air ? 2.2 : 0.55) : kind === 1 ? 6 : 2.5;
        P.col[o] = c[0] * hdr;
        P.col[o + 1] = c[1] * hdr;
        P.col[o + 2] = c[2] * hdr;
        P.col[o + 3] = kind === 0 ? 0.45 * (1 - u) ** 1.5 : 1 - u;
      }
    }
    P.commit();
  }

  place(bodyRel: Vec3, body: Body, spinAngle: number) {
    const p = add(bodyRel, fixedToWorld(body, this.anchor, spinAngle));
    this.group.position.set(p[0], p[1], p[2]);
    setTurn(this.group, body, spinAngle);
  }

  private discard(pieces: Piece[]) {
    for (const p of pieces) {
      p.obj.removeFromParent();
      p.obj.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        if (this.ownsGeometry || p.cut) m.geometry.dispose(); // materials are the shared scorched copies: kept, so the next crash reuses their shaders
      });
    }
    freeObjects(...pieces.map((p) => p.obj));
  }

  clear() {
    this.discard(this.pieces);
    this.pieces = [];
    this.toSplit = [];
    if (this.burns) this.burst.clear();
    this.frag.count = 0;
    this.on = this.group.visible = false;
  }
  /** It won't be used again. */
  dispose() {
    this.clear();
    this.group.removeFromParent();
    this.frag.dispose();
  }
}

/**
 * The wrecks of ships: each destroyed ship's own parts lie where it came down, as many wrecks as there are, whatever is
 * flown next. A picture, never saved: each goes when its pieces have lain long enough, and all of them with their world,
 * or when time goes back to before they were ships no more.
 */
export class Wrecks {
  private static readonly Y = new THREE.Vector3(0, 1, 0);
  readonly group = new THREE.Group();
  /** Is what lies there (planet-fixed) left until somebody clears it? */
  stays: (body: number, at: Vec3) => boolean = () => false;
  private readonly burst = new Burst();
  /** The latest last. There is always one, for its shaders to be built ahead. */
  private list: { wreck: Wreck; born: number }[] = [];
  private world: object | null = null;
  private t = Infinity;
  private readonly glow = new Glow();
  private flashed: {
    age: number;
    size: number;
    at: () => THREE.Vector3;
  } | null = null;
  /** The first is there from the start, for its shaders. */
  private readonly columns = [new Column()];
  private smokes: {
    column: Column;
    body: number;
    at: Vec3;
    born: number;
    lasts: number;
  }[] = [];

  constructor() {
    this.more();
    this.group.add(this.glow.mesh, this.columns[0].mesh);
    this.glow.mesh.visible = this.columns[0].mesh.visible = false;
  }
  /** Smoke over what burns on the ground at a place fixed to the planet. */
  smoke(t: number, body: number, at: Vec3, fuel: number) {
    const { radius: R } = BODIES[body];
    const h = surfaceHeight(body, norm(at), R);
    if (h <= 0) return; // (the sea puts it out)
    at = scale(norm(at), R + h);
    const near = this.smokes.find(
      (s) => s.body === body && len(sub(s.at, at)) < 50,
    );
    const most = COLUMNS[Q().blast];
    const old =
      near ?? (this.smokes.length >= most ? this.smokes[0] : undefined);
    if (old) this.smokes = this.smokes.filter((s) => s !== old);
    let column = this.columns.find(
      (c) => !this.smokes.some((s) => s.column === c),
    );
    if (!column) {
      this.columns.push((column = new Column()));
      this.group.add(column.mesh);
    }
    const big = Math.min(1, Math.cbrt(fuel / 2e5));
    column.mesh.scale.setScalar(0.25 + big);
    const lasts = SMOKES[0] + (SMOKES[1] - SMOKES[0]) * big;
    this.smokes.push({ column, body, at, born: t, lasts });
  }
  /** A flash that is seen however far off it is. at: where it is in the scene, asked each frame. */
  flash(at: () => THREE.Vector3, fuel: number) {
    this.flashed = { age: 0, size: 12 + 5 * Math.cbrt(fuel), at };
  }
  private more() {
    if (this.list.length >= WRECKS[Q().blast]) this.drop(this.list[0]);
    const wreck = new Wreck(true, this.burst);
    wreck.stays = (at) => this.stays(wreck.bodyId, at);
    this.group.add(wreck.group);
    const it = { wreck, born: -Infinity };
    this.list.push(it);
    return it;
  }
  private get last() {
    return this.list[this.list.length - 1];
  }

  /** A ship is destroyed at world time t. The rest as in Wreck.explode. */
  explode(
    t: number,
    objs: THREE.Object3D[],
    anchor: Vec3,
    vBody: Vec3,
    ground: boolean,
    fuel: number,
    air: boolean,
    bodyId: number,
    R: number,
    spinAngle: number,
    bodyRel: Vec3,
    speed: number,
  ) {
    const w = this.last.wreck;
    // Two that ran into each other go up as one.
    const same =
      w.active &&
      w.bodyId === bodyId &&
      t - this.last.born < AT_ONCE &&
      len(sub(w.site, anchor)) < TOGETHER;
    const it = same || !w.active ? this.last : this.more();
    if (!same) it.born = t;
    it.wreck.explode(
      objs,
      anchor,
      vBody,
      ground,
      fuel,
      air,
      bodyId,
      R,
      spinAngle,
      bodyRel,
      same,
      speed,
    );
    if (ground && air) this.smoke(t, bodyId, anchor, fuel);
  }
  /** Pieces of something else that the latest blast tore up. */
  fling(pieces: THREE.Mesh[]) {
    this.last.wreck.fling(pieces);
  }

  /** Each frame, at world time t. bodyRel: the middle of a body from the view's centre; turn: how far it has turned; light: 0..1 by day. */
  frame(
    t: number,
    dt: number,
    bodyRel: (b: Body) => Vec3,
    turn: (b: Body) => number,
    light: number,
  ) {
    const older = Math.max(0, t - this.t);
    this.t = t;
    const f = this.flashed;
    if (f) {
      f.age += dt;
      const at = f.at();
      this.glow.mesh.position.copy(at);
      const k = 1 - f.age / FLASH;
      this.glow.set(Math.max(f.size, at.length() * FLASH_WIDE), k ** 2);
      if (k <= 0) {
        this.flashed = null;
        this.glow.mesh.visible = false;
      }
    }
    this.smokes = this.smokes.filter((s) => {
      const B = BODIES[s.body];
      const since = t - s.born;
      const up = fixedToWorld(B, s.at, turn(B));
      const { mesh } = s.column;
      mesh.position.set(...add(bodyRel(B), up));
      const u = new THREE.Vector3(...norm(up));
      mesh.quaternion.setFromUnitVectors(Wrecks.Y, u);
      const left = 1 - since / s.lasts;
      s.column.update(Math.min(1, left * 2), since, u);
      if (left <= 0) return (mesh.visible = false);
      mesh.visible = mesh.position.length() < 3 * SEEN;
      return true;
    });
    let over = -LYING[Q().blast];
    for (const { wreck } of this.list) if (wreck.active) over += wreck.lying;
    for (const it of [...this.list]) {
      const { wreck } = it;
      if (!wreck.active) continue;
      if (over > 0) {
        const n = wreck.lying;
        wreck.thin(over);
        over -= n - wreck.lying;
      }
      const B = BODIES[wreck.bodyId];
      wreck.place(bodyRel(B), B, turn(B));
      wreck.update(dt, light, older);
      wreck.group.visible = wreck.group.position.length() < SEEN;
      if (wreck.spent) this.drop(it);
    }
  }
  private drop(it: Wrecks["list"][number]) {
    if (this.list.length === 1) return it.wreck.clear();
    const lit = it === this.last;
    this.list = this.list.filter((x) => x !== it);
    if (lit) {
      this.burst.clear();
      this.last.wreck.group.add(...this.burst.meshes);
    }
    it.wreck.dispose();
  }
  /** A flight begins at world time t, in this world: what lies in another, or isn't wrecked yet by then, is gone. */
  since(t: number, world: object) {
    for (const it of [...this.list])
      if (world !== this.world || it.born > t) this.drop(it);
    this.smokes = this.smokes.filter((s) => {
      const stays = world === this.world && s.born <= t;
      if (!stays) s.column.mesh.visible = false;
      return stays;
    });
    this.world = world;
  }
}
