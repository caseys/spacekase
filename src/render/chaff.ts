import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Return,
  attribute,
  clamp,
  cross,
  dot,
  exp,
  float,
  instanceIndex,
  length,
  max,
  min,
  normalize,
  positionGeometry,
  select,
  storage,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import type { Body } from "../sim/bodies";
import { density, spin, surfaceVelocity } from "../sim/bodies";
import { propagate } from "../sim/kepler";
import { Vec3, add, dot as vdot, len, norm, scale, sub } from "../sim/vec";
import { atBody, fixedToWorld } from "../sim/axis";
import { MAX_HEIGHT, groundHeight } from "../terrain/height";
import { comesLater } from "./ahead";
import { setTurn } from "./turn";
import { backendChoice } from "./vrBackend";

// Chaff (collide-everything-plan.md, lane D): the bits of what shattered. A ring of them on the graphics card, stepped by
// one compute pass and drawn in one draw: gravity, drag, the ground under where they came off, and the flown ship (one way:
// they push nothing, and are never read back). Without compute there is none of it, and what shatters lies and fades (Wreck).
//
// Positions are held in a frame near them, so that float32 does: low down, the planet's own turning frame about the ground
// where the first came off; high up, a point falling freely with them, in the inertial axes.

type Node = any;

/** Most bits any level has. */
const MOST = 4096;
/** vec4s each: place and life (s); velocity and its ground (height along up); attitude; spin and size; colour and shape. */
const F = 5;
const STRIDE = F * 4;
/** s a bit lives, and up to this much more. */
const LIFE = 6;
const LIFE_MORE = 4;
/** m from the frame's middle: what comes off farther than this starts a new frame. */
const REACH = 3000;
/** Bare structure, behind the skin. */
const BARE = new THREE.Color(0x71767d);

/** What is thrown: where it came from (a mesh's box, or a point). */
export interface Source {
  box: THREE.Box3;
  matrix: THREE.Matrix4;
  color: THREE.Color;
  weight: number;
}

/** The flown ship as the bits meet it: a capsule (body-centred inertial). */
export interface Hull {
  r: Vec3;
  v: Vec3;
  nose: Vec3;
  len: number;
  radius: number;
}

/** The skin and structure of what is under `root` (its matrices up to date). */
export function sourcesOf(root: THREE.Object3D): Source[] {
  const out: Source[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible) return;
    if (!o.geometry.attributes.position) return;
    const m = (
      Array.isArray(o.material) ? o.material[0] : o.material
    ) as THREE.MeshStandardMaterial;
    if (m.transparent) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const box = o.geometry.boundingBox!;
    const s = box.getSize(new THREE.Vector3());
    out.push({
      box,
      matrix: o.matrixWorld.clone(),
      color: m.color ?? BARE,
      weight: s.x * s.y + s.y * s.z + s.z * s.x + 0.01,
    });
  });
  return out;
}

/** Three shapes in one mesh, about one unit across, lying flat (+Y up): a creased, torn panel; a strut; an angle bar. */
function shapes() {
  const p: number[] = [];
  const kind: number[] = [];
  const tri = (k: number, ...v: number[][]) => {
    for (const c of v) {
      p.push(...c);
      kind.push(k);
    }
  };
  const a = [-0.55, 0, -0.3];
  const b = [-0.05, 0.09, -0.45];
  const c = [0.5, 0, -0.2];
  const d = [0.3, -0.01, 0.4];
  const e = [-0.1, 0.09, 0.2];
  const f = [-0.45, 0, 0.35];
  tri(0, a, b, e);
  tri(0, a, e, f);
  tri(0, b, c, e);
  tri(0, c, d, e);
  // A strut: three sides, its far end torn slantwise.
  const near = [
    [-0.7, -0.03, -0.04],
    [-0.7, -0.03, 0.04],
    [-0.7, 0.04, 0],
  ];
  const far = [
    [0.55, -0.03, -0.04],
    [0.72, -0.03, 0.04],
    [0.62, 0.04, 0],
  ];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    tri(1, near[i], far[i], near[j]);
    tri(1, near[j], far[i], far[j]);
  }
  const g = [-0.5, 0, 0];
  const h = [0.5, 0, 0];
  tri(2, g, h, [0.35, 0, 0.18]);
  tri(2, g, [0.35, 0, 0.18], [-0.5, 0, 0.18]);
  tri(2, g, [0.5, 0.2, 0], h);
  tri(2, g, [-0.3, 0.16, 0], [0.5, 0.2, 0]);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute("kind", new THREE.Float32BufferAttribute(kind, 1));
  geo.instanceCount = 0;
  return geo;
}

const quatMul = (a: Node, b: Node): Node =>
  vec4(
    b.xyz.mul(a.w).add(a.xyz.mul(b.w)).add(cross(a.xyz, b.xyz)),
    a.w.mul(b.w).sub(dot(a.xyz, b.xyz)),
  );
const turned = (v: Node, q: Node): Node =>
  v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));

export class Chaff {
  readonly mesh: THREE.Mesh;
  private readonly geo = shapes();
  private readonly state = new THREE.StorageBufferAttribute(
    new Float32Array(MOST * STRIDE),
    4,
  );
  private readonly uDt = uniform(0);
  private readonly uUp = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uG = uniform(0);
  private readonly uRho = uniform(0);
  private readonly uA = uniform(new THREE.Vector3());
  private readonly uB = uniform(new THREE.Vector3());
  private readonly uR = uniform(0);
  private readonly uShipV = uniform(new THREE.Vector3());
  private readonly kernel: Node;
  /** Known once it has been drawn (null); false there: no compute. */
  private renderer: THREE.WebGPURenderer | null = null;
  private off =
    !!backendChoice?.renderer.forceWebGL ||
    !(typeof navigator !== "undefined" && "gpu" in navigator);

  private head = 0;
  private high = 0;
  private cap = 0;
  /** Bits thrown since the last frame. */
  private thrown = 0;
  /** Its own seconds, and when the last bit is gone. */
  private clock = 0;
  private end = 0;
  private tLast = NaN;
  private B: Body | null = null;
  private free = false;
  /** The frame: planet-fixed about `anchor`, or (free) falling from r, v at t0. */
  private anchor: Vec3 = [0, 0, 1];
  private fall = { r: [0, 0, 1] as Vec3, v: [0, 0, 0] as Vec3, t0: 0 };

  constructor() {
    const rw = storage(this.state, "vec4", MOST * F);
    this.kernel = Fn(() => {
      const o = instanceIndex.mul(F);
      const P = rw.element(o).toVar() as Node;
      If(P.w.lessThanEqual(0), () => {
        Return();
      });
      const V = rw.element(o.add(1)).toVar() as Node;
      const W = rw.element(o.add(3)).toVar() as Node;
      const q = rw.element(o.add(2)).toVar() as Node;
      const dt = this.uDt as Node;
      const up = this.uUp as Node;
      const size = W.w;
      const p = P.xyz.toVar();
      const v = V.xyz.toVar();
      const w = W.xyz.toVar();
      v.subAssign(up.mul((this.uG as Node).mul(dt)));
      // Drag, never past a stop: small bits are held back more.
      const k = (this.uRho as Node).mul(0.025).div(size);
      v.assign(v.div(length(v).mul(k).mul(dt).add(1)));
      p.addAssign(v.mul(dt));
      // The ship: out of it gently (some start inside), and off it if going in.
      const A = this.uA as Node;
      const ab = (this.uB as Node).sub(A);
      const s = clamp(dot(p.sub(A), ab).div(max(dot(ab, ab), 1e-4)), 0, 1);
      const d = p.sub(A.add(ab.mul(s))).toVar();
      const dist = length(d);
      const rad = (this.uR as Node).add(size.mul(0.3));
      If(dist.lessThan(rad).and((this.uR as Node).greaterThan(0)), () => {
        const n = d.div(max(dist, 1e-3));
        const vn = min(dot(v.sub(this.uShipV as Node), n), 0);
        v.subAssign(n.mul(vn.mul(1.3)));
        p.addAssign(n.mul(min(rad.sub(dist), dt.mul(4))));
      });
      // The ground: a little bounce, friction, and it comes to lie flat.
      const h = dot(p, up).sub(V.w).sub(size.mul(0.06));
      If(h.lessThan(0), () => {
        p.subAssign(up.mul(h));
        const vn = min(dot(v, up), 0).toVar() as Node;
        v.subAssign(up.mul(vn.mul(select(vn.lessThan(-1), 1.35, 1))));
        const slide = v.sub(up.mul(dot(v, up)));
        v.subAssign(slide.mul(exp(dt.mul(-5)).oneMinus()));
        w.mulAssign(exp(dt.mul(-8)));
        const face = turned(vec3(0, 1, 0), q);
        const to: Node = select(dot(face, up).lessThan(0), up.negate(), up);
        const tip = cross(face, to).mul(min(dt.mul(5), 0.5));
        q.assign(normalize(quatMul(vec4(tip, 1), q)));
      });
      q.assign(normalize(quatMul(vec4(w.mul(dt.mul(0.5)), 1), q)));
      rw.element(o).assign(vec4(p, P.w.sub(dt)));
      rw.element(o.add(1)).assign(vec4(v, V.w));
      rw.element(o.add(2)).assign(q);
      rw.element(o.add(3)).assign(vec4(w, size));
    })().compute(1, [64]);

    const ro = storage(this.state, "vec4", MOST * F).toReadOnly();
    const at = (j: number): Node => ro.element(instanceIndex.mul(F).add(j));
    const mat = comesLater(
      new THREE.MeshStandardNodeMaterial({
        side: THREE.DoubleSide,
        flatShading: true,
        metalness: 0.45,
        roughness: 0.55,
      }),
    );
    mat.alphaHash = true; // (fades without sorting)
    mat.positionNode = Fn(() => {
      const P = at(0);
      const size = at(3).w;
      const mine = (attribute("kind", "float") as Node)
        .equal(at(4).w)
        .and(P.w.greaterThan(0));
      const local = (positionGeometry as Node)
        .mul(size)
        .mul(select(mine, float(1), float(0)));
      return turned(local, at(2)).add(P.xyz);
    })();
    mat.colorNode = varying(at(4).xyz) as Node;
    mat.opacityNode = varying(clamp(at(0).w, 0, 1));

    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    // Its first drawing is that of everything, for its shaders (ahead.ts): the kernel's is asked for with it, so that
    // the first crash builds neither.
    this.mesh.onBeforeRender = (renderer) => {
      if (this.renderer || this.off) return;
      const r = renderer as unknown as THREE.WebGPURenderer;
      this.off = !(r.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend;
      if (!this.off) {
        this.renderer = r;
        void r.compute(this.kernel);
      }
      this.mesh.visible = this.high > 0;
    };
  }

  /** Can it be had: compute, and drawn at least once. */
  get ready() {
    return !!this.renderer && !this.off;
  }

  clear() {
    this.head = this.high = 0;
    this.clock = this.end = 0;
    this.tLast = NaN;
    this.geo.instanceCount = 0;
    if (this.renderer || this.off) this.mesh.visible = false;
  }

  private falling(t: number) {
    const f = this.fall;
    return propagate(f.r, f.v, t - f.t0, this.B!.mu);
  }
  /** A body-centred inertial place, and a velocity, in the frame. */
  private place(t: number, r: Vec3): Vec3 {
    return this.free
      ? sub(r, this.falling(t).r)
      : sub(atBody(this.B!, t, r), this.anchor);
  }
  private speed(t: number, r: Vec3, v: Vec3): Vec3 {
    return this.free
      ? sub(v, this.falling(t).v)
      : atBody(this.B!, t, sub(v, surfaceVelocity(this.B!, r)));
  }

  /**
   * Throws n bits of what `from` is made of. The sources' matrices give places from `origin` (body-centred inertial, in
   * world axes); v: m/s of what they were; out: m/s they are thrown apart with. False: there is no chaff to be had.
   */
  burst(
    B: Body,
    t: number,
    from: Source[],
    origin: Vec3,
    v: Vec3,
    n: number,
    out: number,
  ): boolean {
    if (!this.ready) return false;
    const cap = Math.min(MOST, Q().chaff);
    // A ship that goes to pieces throws many lots in one frame: half the level's bits for them all, each taking up to half
    // of what is left, so that the frame is not held up and the last still gets a few.
    const room = Math.max(12, (cap / 2 - this.thrown) / 2);
    n = Math.round(Math.min(n, this.thrown ? room : cap / 2));
    if (!from.length || n < 1) return true;
    this.thrown += n;
    const mid = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (const s of from)
      mid.add(
        s.box.getCenter(c).applyMatrix4(s.matrix).divideScalar(from.length),
      );
    const middle = add(origin, [mid.x, mid.y, mid.z]);
    const R = B.radius;
    const top = Math.max(B.atmosphere?.top ?? 0, MAX_HEIGHT[B.id] ?? 10_000);
    const free = len(middle) - R > top + 2_000;
    const stale =
      !this.high ||
      cap !== this.cap ||
      this.B?.id !== B.id ||
      this.free !== free ||
      len(this.place(t, middle)) > REACH;
    // The ground under this lot (the sea, where that is higher).
    const dir = norm(atBody(B, t, middle));
    const gh = free ? 0 : groundHeight(B.id, dir, R);
    const under = scale(dir, R + (B.ocean ? Math.max(0, gh) : gh));
    if (stale) {
      this.clear();
      this.B = B;
      this.cap = cap;
      this.free = free;
      this.tLast = t;
      if (free) this.fall = { r: middle, v, t0: t };
      else this.anchor = under;
    }
    const up = norm(this.anchor);
    const ground = free ? -1e9 : vdot(sub(under, this.anchor), up);
    const a = this.state.array as Float32Array;
    const total = from.reduce((s, x) => s + x.weight, 0);
    const base = this.speed(t, middle, v);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const start = this.head;
    let longest = 0;
    for (let i = 0; i < n; i++) {
      let pick = Math.random() * total;
      const s = from.find((x) => (pick -= x.weight) <= 0) ?? from[0];
      // A point of the box's skin: anywhere in it, then out to one face.
      const { min: lo, max: hi } = s.box;
      p.set(
        THREE.MathUtils.lerp(lo.x, hi.x, Math.random()),
        THREE.MathUtils.lerp(lo.y, hi.y, Math.random()),
        THREE.MathUtils.lerp(lo.z, hi.z, Math.random()),
      );
      const face = ["x", "y", "z"][(Math.random() * 3) | 0] as "x" | "y" | "z";
      p[face] = Math.random() < 0.5 ? lo[face] : hi[face];
      p.applyMatrix4(s.matrix);
      const at = add(origin, [p.x, p.y, p.z]);
      const here = this.place(t, at);
      const away = norm([p.x - mid.x, p.y - mid.y, p.z - mid.z]);
      const thrown = add(
        scale(away, out * (0.3 + Math.random())),
        scale(
          [Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5],
          out,
        ),
      );
      const rise = free
        ? ([0, 0, 0] as Vec3)
        : scale(up, out * Math.random() * 0.8);
      const vel = add(add(base, free ? thrown : atBody(B, t, thrown)), rise);
      const chance = Math.random();
      const kind = chance < 0.55 ? 0 : chance < 0.8 ? 1 : 2;
      const size = 0.08 + 0.34 * Math.random() ** 2;
      const tint = s.color.clone();
      if (kind && Math.random() < 0.6) tint.lerp(BARE, 0.8);
      tint.multiplyScalar(0.55 + Math.random() * 0.45); // (torn and scorched)
      q.random();
      const life = LIFE + Math.random() * LIFE_MORE;
      longest = Math.max(longest, life);
      a.set(
        [
          ...here,
          life,
          ...vel,
          ground,
          q.x,
          q.y,
          q.z,
          q.w,
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18,
          size,
          tint.r,
          tint.g,
          tint.b,
          kind,
        ],
        this.head * STRIDE,
      );
      this.head = (this.head + 1) % cap;
      this.high = Math.min(cap, this.high + 1);
    }
    // Only the new ones are sent: the rest are the graphics card's by now.
    const first = Math.min(n, cap - start);
    this.state.addUpdateRange(start * STRIDE, first * STRIDE);
    if (n > first) this.state.addUpdateRange(0, (n - first) * STRIDE);
    this.state.needsUpdate = true;
    this.end = Math.max(this.end, this.clock + longest);
    return true;
  }

  /** Once a frame: steps them to sim time t and puts the frame where it is now. Nothing alive: nothing runs. */
  update(t: number, B: Body, focus: Vec3, bodyPos: Vec3, ship: Hull | null) {
    this.thrown = 0;
    if (!this.high) {
      if (this.renderer) this.mesh.visible = false;
      return;
    }
    const dt = t - this.tLast;
    this.tLast = t;
    if (B.id !== this.B?.id || !(dt >= 0 && dt < 1)) return this.clear();
    const h = Math.min(dt, 0.1);
    this.clock += h;
    if (this.clock > this.end) return this.clear();

    let origin: Vec3;
    if (this.free) {
      origin = this.falling(t).r;
      this.mesh.quaternion.identity();
      this.uG.value = this.uRho.value = 0;
    } else {
      const a = spin(B, t);
      origin = fixedToWorld(B, this.anchor, a);
      setTurn(this.mesh, B, a);
      const r = len(this.anchor);
      this.uUp.value.set(...norm(this.anchor));
      this.uG.value = B.mu / (r * r);
      this.uRho.value = density(B, r - B.radius);
    }
    this.mesh.position.set(...sub(add(bodyPos, origin), focus));
    this.uR.value = ship ? ship.radius : 0;
    if (ship) {
      const cap = Math.min(ship.radius, ship.len / 2);
      const low = add(ship.r, scale(ship.nose, cap));
      const high = add(ship.r, scale(ship.nose, Math.max(cap, ship.len - cap)));
      this.uA.value.set(...this.place(t, low));
      this.uB.value.set(...this.place(t, high));
      this.uShipV.value.set(...this.speed(t, ship.r, ship.v));
    }
    this.geo.instanceCount = this.high;
    this.mesh.visible = true;
    if (h > 0) {
      this.uDt.value = h;
      this.kernel.count = this.high;
      void this.renderer!.compute(this.kernel);
    }
  }
}
