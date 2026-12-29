import * as THREE from "three/webgpu";
import type { Role } from "../crew/roster";
import { join, skin } from "./blend";
import { suitCloth } from "./grain";
import { type Curl, type Digit, HandRig, jointsOf } from "./handRig";
import { SKIN_CURVE, SkinMaterial } from "./sharedLights";

/**
 * A Nebulin's body from the neck down, fine enough to be seen by its own eyes in VR: crewModel.ts puts the rest on it.
 * One skinned mesh and one for each hand (handRig.ts moves its joints), colours per vertex. Origin at the soles, +Y up, +Z ahead, +X the body's left, metres. The caller
 * drives the bones and hand(); every limb hangs along −Y at rest. It is drawn below with a grown-up's measures, eyes
 * 1.6 m up; shaped() gives it the short legs, the belly and the big hands of a Nebulin, and its size (SMALL).
 */
export interface SuitColors {
  main: string;
  limb: string;
  trim: string;
  boot: string;
  /** Already the skin colour where there is no glove. */
  glove: string;
  /** No glove on: no pad in the palm, no seams. */
  bare?: boolean;
  helmet: string;
  rim: string;
  pack: string;
  belt: string;
}

interface Limb {
  top: THREE.Bone;
  fore: THREE.Bone;
  hand: THREE.Bone;
  /**
   * Down the forearm from the elbow, at the elbow's place: what of the sleeve turns as the wrist does, a third, two thirds
   * and all of the forearm's roll about its length, so that no part of the sleeve is wrung thin.
   */
  roll: readonly THREE.Bone[];
  /** At the wrist, on the last of those: what is strapped round it. Kept its own size when the forearm is lengthened. */
  cuff: THREE.Bone;
}
interface Leg {
  top: THREE.Bone;
  shin: THREE.Bone;
  foot: THREE.Bone;
}

// ---- Shapes -----------------------------------------------------------------------------------------
type Vec = THREE.Vector3;
const v = (x: number, y: number, z: number): Vec => new THREE.Vector3(x, y, z);
const UP = v(0, 1, 0);
const FWD = v(0, 0, 1);
const pw = (x: number, e: number) => Math.sign(x) * Math.abs(x) ** e;
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, (x + 1) / 2));
  return t * t * (3 - 2 * t);
};
const lerp = THREE.MathUtils.lerp;

/** Positions and triangles, nothing else yet. */
interface Prim {
  p: number[];
  i: number[];
}
/** A ring of a turned shape: distance along the axis, then its two half-widths (one if round). */
type Ring = readonly [number, number, number?];

/** Joins rings of `sides` points into a skin; a ring of no size is a point. */
function lace(
  p: number[],
  rings: number,
  sides: number,
  flat: (r: number) => boolean,
): Prim {
  const i: number[] = [];
  for (let r = 0; r + 1 < rings; r++) {
    const f0 = flat(r);
    const f1 = flat(r + 1);
    if (f0 && f1) continue;
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      const a0 = r * sides + j;
      const a1 = r * sides + k;
      const b0 = (r + 1) * sides + j;
      const b1 = (r + 1) * sides + k;
      if (f0) i.push(a0, b1, b0);
      else if (f1) i.push(a0, a1, b0);
      else i.push(a0, a1, b0, a1, b1, b0);
    }
  }
  return { p, i };
}

/**
 * A shape turned about the axis a→b. Each ring is a superellipse (n = 2 an ellipse, 4 a rounded
 * square) with its half-widths along w and u; u is `ref` with the axis taken out, w = axis × u.
 */
function revolve(
  a: Vec,
  b: Vec,
  prof: readonly Ring[],
  o: { sides?: number; n?: number; ref?: Vec } = {},
): Prim {
  const sides = o.sides ?? 16;
  const e = 2 / (o.n ?? 2);
  const d = b.clone().sub(a).normalize();
  const ref = o.ref ?? (Math.abs(d.z) > 0.9 ? UP : FWD);
  const u = ref.clone().addScaledVector(d, -ref.dot(d)).normalize();
  const w = d.clone().cross(u);
  const p: number[] = [];
  for (const [s, ra, rb = ra] of prof) {
    for (let j = 0; j < sides; j++) {
      const th = (j / sides) * Math.PI * 2;
      const x = ra * pw(Math.cos(th), e);
      const y = rb * pw(Math.sin(th), e);
      p.push(
        a.x + d.x * s + w.x * x + u.x * y,
        a.y + d.y * s + w.y * x + u.y * y,
        a.z + d.z * s + w.z * x + u.z * y,
      );
    }
  }
  return lace(p, prof.length, sides, (r) => prof[r][1] < 1e-6);
}

/** The outline of a rounded solid from end to end, `half` either side of the middle. */
function pill(
  n: number,
  steps: number,
  ha: number,
  hb: number,
  half: number,
): Ring[] {
  const e = 2 / n;
  const out: Ring[] = [];
  for (let k = 0; k <= steps; k++) {
    const s = (k / steps) * Math.PI;
    const f = k === 0 || k === steps ? 0 : Math.abs(Math.sin(s)) ** e;
    out.push([half * (1 - pw(Math.cos(s), e)), ha * f, hb * f]);
  }
  return out;
}

interface BlobOpts {
  n?: number;
  ns?: number;
  sides?: number;
  steps?: number;
  ref?: Vec;
}
/** A rounded solid at c, long `half` each way along dir, ha × hb across (ha along dir × ref). */
function blob(
  c: Vec,
  dir: Vec,
  half: number,
  ha: number,
  hb: number,
  o: BlobOpts = {},
): Prim {
  const d = dir.clone().normalize();
  return revolve(
    c.clone().addScaledVector(d, -half),
    c.clone().addScaledVector(d, half),
    pill(o.n ?? 2.2, o.steps ?? 5, ha, hb, half),
    { sides: o.sides ?? 10, n: o.ns ?? 2, ref: o.ref },
  );
}
const ball = (c: Vec, r: number, sides = 10) =>
  blob(c, UP, r, r, r, { n: 2, sides, steps: Math.round(sides / 2) });

/**
 * A round or flat bar along a path, closed at both ends. up gives the side the thickness (rb) is
 * measured on; without it the frame is carried along.
 */
function sweep(
  path: readonly Vec[],
  ra: number | readonly number[],
  rb: number | readonly number[],
  o: { sides?: number; n?: number; up?: Vec | readonly Vec[] } = {},
): Prim {
  const sides = o.sides ?? 6;
  const e = 2 / (o.n ?? 2);
  const N = path.length;
  const A = (k: number) => (typeof ra === "number" ? ra : ra[k]);
  const B = (k: number) => (typeof rb === "number" ? rb : rb[k]);
  const T = path.map((_, k) =>
    path[Math.min(k + 1, N - 1)]
      .clone()
      .sub(path[Math.max(k - 1, 0)])
      .normalize(),
  );
  const U: Vec[] = [];
  let prev: Vec | null = null;
  for (let k = 0; k < N; k++) {
    const hint = Array.isArray(o.up)
      ? (o.up as readonly Vec[])[k]
      : (o.up as Vec | undefined);
    const r: Vec = hint ?? prev ?? (Math.abs(T[k].y) < 0.9 ? UP : FWD);
    const u: Vec = r.clone().addScaledVector(T[k], -r.dot(T[k])).normalize();
    U.push(u);
    prev = u;
  }
  interface R {
    c: Vec;
    t: Vec;
    u: Vec;
    a: number;
    b: number;
  }
  const rs: R[] = [];
  const cap = (k: number, sgn: number) => {
    const m = Math.max(A(k), B(k));
    for (const [off, f] of [
      [0.5, 0.78],
      [0.82, 0],
    ] as const)
      rs.push({
        c: path[k].clone().addScaledVector(T[k], sgn * off * m),
        t: T[k],
        u: U[k],
        a: A(k) * f,
        b: B(k) * f,
      });
  };
  cap(0, -1);
  rs.reverse();
  for (let k = 0; k < N; k++)
    rs.push({ c: path[k], t: T[k], u: U[k], a: A(k), b: B(k) });
  cap(N - 1, 1);
  const p: number[] = [];
  for (const r of rs) {
    const w = r.t.clone().cross(r.u);
    for (let j = 0; j < sides; j++) {
      const th = (j / sides) * Math.PI * 2;
      const x = r.a * pw(Math.cos(th), e);
      const y = r.b * pw(Math.sin(th), e);
      p.push(
        r.c.x + w.x * x + r.u.x * y,
        r.c.y + w.y * x + r.u.y * y,
        r.c.z + w.z * x + r.u.z * y,
      );
    }
  }
  return lace(p, rs.length, sides, (k) => rs[k].a < 1e-6);
}

/** Points along a smooth curve through the given ones. */
function curve(pts: readonly Vec[], n: number): Vec[] {
  return new THREE.CatmullRomCurve3(
    pts.slice(),
    false,
    "centripetal",
  ).getPoints(n);
}

// ---- Skin weights, colours and the one big mesh --------------------------------------------------------
type Weigh = (q: Vec) => readonly (readonly [number, number])[];
type Paint = string | THREE.Color | ((q: Vec) => THREE.Color | string);

const fix =
  (b: number): Weigh =>
  () => [[b, 1]];
const half =
  (a: number, b: number): Weigh =>
  () => [
    [a, 0.5],
    [b, 0.5],
  ];
/** Bones one after another along a chain; across each joint's plane (normal d) the weight eases over ±hw. */
function chain(
  bones: readonly number[],
  joints: readonly { p: Vec; d: Vec; hw: number }[],
): Weigh {
  const t = v(0, 0, 0);
  return (q) => {
    const out: [number, number][] = [];
    let prev = 1;
    for (let k = 0; k <= joints.length; k++) {
      let h = 0;
      if (k < joints.length) {
        const j = joints[k];
        h = smooth(t.copy(q).sub(j.p).dot(j.d) / j.hw);
      }
      const w = prev - h;
      if (w > 1e-3) out.push([bones[k], w]);
      prev = h;
    }
    return out;
  };
}

// Bone numbers: 0 hips, 1 torso, a left arm (18), a right arm (18), a left leg (3), a right leg (3).
const ARM = 2;
const ARM_N = 19;
/** Of an arm's: the first of those its forearm rolls with (after the upper arm, forearm, hand and the hand's twelve). */
const ROLLS = 15;
/** And its cuff's. */
const CUFFED = 18;
const LEG = ARM + 2 * ARM_N;
const LEG_N = 3;
const mirrorBone = (b: number) =>
  b >= ARM && b < ARM + ARM_N
    ? b + ARM_N
    : b >= LEG && b < LEG + LEG_N
      ? b + LEG_N
      : b;

class Mesh {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  idx: number[] = [];
  /** Colors that are the suit's own cloth, and which points have them: an outfit's image goes there. */
  readonly cloths = new Set<Paint>();
  cloth: boolean[] = [];
  /** mirror: the same part on the other side. facing: for an open surface, which way its front looks. */
  add(
    prim: Prim,
    paint: Paint,
    weigh: Weigh,
    o: { mirror?: boolean; facing?: Vec } = {},
  ) {
    const n = prim.p.length / 3;
    const base = this.pos.length / 3;
    const q = v(0, 0, 0);
    const color = typeof paint === "function" ? paint : () => paint;
    const c = new THREE.Color();
    const pos = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      q.set(prim.p[3 * k], prim.p[3 * k + 1], prim.p[3 * k + 2]);
      c.set(color(q));
      this.col.push(c.r, c.g, c.b);
      this.cloth.push(this.cloths.has(paint));
      const ws = weigh(q)
        .map(([b, w]) => [o.mirror ? mirrorBone(b) : b, w] as const)
        .sort((x, y) => y[1] - x[1])
        .slice(0, 4);
      const sum = ws.reduce((s, [, w]) => s + w, 0) || 1;
      for (let m = 0; m < 4; m++) {
        this.si.push(ws[m]?.[0] ?? 0);
        this.sw.push(ws[m] ? ws[m][1] / sum : 0);
      }
      pos[3 * k] = o.mirror ? -q.x : q.x;
      pos[3 * k + 1] = q.y;
      pos[3 * k + 2] = q.z;
    }
    let tri = prim.i.slice();
    if (o.mirror)
      for (let k = 0; k < tri.length; k += 3)
        [tri[k + 1], tri[k + 2]] = [tri[k + 2], tri[k + 1]];
    const nor = normals(pos, tri);
    let sign = 0;
    if (o.facing) {
      for (let k = 0; k < n; k++)
        sign +=
          nor[3 * k] * o.facing.x +
          nor[3 * k + 1] * o.facing.y +
          nor[3 * k + 2] * o.facing.z;
    } else {
      // Closed: the volume it holds is positive when the triangles face out.
      for (let k = 0; k < tri.length; k += 3) {
        const [a, b, d] = [tri[k] * 3, tri[k + 1] * 3, tri[k + 2] * 3];
        sign +=
          pos[a] * (pos[b + 1] * pos[d + 2] - pos[b + 2] * pos[d + 1]) -
          pos[a + 1] * (pos[b] * pos[d + 2] - pos[b + 2] * pos[d]) +
          pos[a + 2] * (pos[b] * pos[d + 1] - pos[b + 1] * pos[d]);
      }
    }
    if (sign < 0) {
      tri = tri.slice();
      for (let k = 0; k < tri.length; k += 3)
        [tri[k + 1], tri[k + 2]] = [tri[k + 2], tri[k + 1]];
      for (let k = 0; k < nor.length; k++) nor[k] = -nor[k];
    }
    for (const x of pos) this.pos.push(x);
    for (const x of nor) this.nor.push(x);
    for (const t of tri) this.idx.push(t + base);
  }
}

/** Smooth normals, shared by points at the same place (the ends of a turned shape, a seam). */
function normals(pos: Float32Array, tri: readonly number[]): Float32Array {
  const n = pos.length / 3;
  const acc = new Float32Array(n * 3);
  for (let k = 0; k < tri.length; k += 3) {
    const a = tri[k] * 3;
    const b = tri[k + 1] * 3;
    const c = tri[k + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const wx = pos[c] - pos[a];
    const wy = pos[c + 1] - pos[a + 1];
    const wz = pos[c + 2] - pos[a + 2];
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    for (const i of [a, b, c]) {
      acc[i] += nx;
      acc[i + 1] += ny;
      acc[i + 2] += nz;
    }
  }
  const same = new Map<string, number[]>();
  for (let k = 0; k < n; k++) {
    const key = `${Math.round(pos[3 * k] * 2e4)},${Math.round(pos[3 * k + 1] * 2e4)},${Math.round(pos[3 * k + 2] * 2e4)}`;
    const l = same.get(key);
    if (l) l.push(k);
    else same.set(key, [k]);
  }
  const out = new Float32Array(n * 3);
  for (const l of same.values()) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const k of l) {
      x += acc[3 * k];
      y += acc[3 * k + 1];
      z += acc[3 * k + 2];
    }
    const len = Math.hypot(x, y, z) || 1;
    for (const k of l) {
      out[3 * k] = x / len;
      out[3 * k + 1] = y / len;
      out[3 * k + 2] = z / len;
    }
  }
  return out;
}

const shade = (c: string | THREE.Color, k: number) =>
  new THREE.Color(c).multiplyScalar(k);

// ---- The body's measures ------------------------------------------------------------------------------
const SH = v(0.215, 1.3, -0.02); // left shoulder joint
const ELBOW = 1.02;
const WRIST = 0.77;
const HIP = { x: 0.1, y: 0.85 };
const KNEE = 0.45;
const ANKLE = 0.1;
const WAIST = 0.9; // where the torso turns on the hips
const ZC = -0.01; // the middle of the chest, front to back
const FZ = [0.0345, 0, -0.0345]; // the fingers' places across the hand: first (by the thumb), middle, little
const LENGTH = [1.06, 1.13, 0.97];
/** A Nebulin's middle and ring fingers are one: it has the middle one's joints. */
const DIGITS: readonly Digit[] = [
  "index-finger",
  "middle-finger",
  "pinky-finger",
];
/** How far down a finger its second and its last joint are, from the first. */
const BENDS = [0.035, 0.0605];
const KNUCKLE = -0.088;
const THUMB_AT = v(-0.008, -0.03, 0.047);
const THUMB_D1 = v(-0.12, -0.7, 0.7).normalize();
const THUMB_D2 = v(-0.25, -0.75, 0.62).normalize();
/** Where the thumb's second joint is, from its first, and its last from that. */
const THUMB_J = THUMB_D1.clone().multiplyScalar(0.026);
const THUMB_L = THUMB_D1.clone().lerp(THUMB_D2, 0.6).multiplyScalar(0.022);
const ARM_AT = (y: number, x = 0, z = 0) => v(SH.x + x, y, SH.z + z);
/** A digit's three bones, each where it is from the one before (from the wrist). s: 1 the left hand, -1 the right. */
const digitsOf = (s: number): readonly (readonly [Digit, readonly Vec[]])[] => [
  ...DIGITS.map((d, f) => {
    const [b, c] = BENDS;
    return [
      d,
      [
        v(0, KNUCKLE, FZ[f]),
        v(0, -b * LENGTH[f], 0),
        v(0, (b - c) * LENGTH[f], 0),
      ],
    ] as const;
  }),
  ["thumb", [THUMB_AT, THUMB_J, THUMB_L].map((q) => v(s * q.x, q.y, q.z))],
];
/**
 * A drawn hand's joints by themselves, at their size, for trying its fingers without drawing it (handFit.ts).
 * userData.digits: by the index a Curl's fit has; a last bone's userData.tip: where the tip is from it.
 */
export function handBones(side: 0 | 1) {
  const s = side ? -1 : 1;
  const wrist = new THREE.Object3D();
  const size = HANDS * SMALL;
  const made = new Map<Digit, THREE.Object3D[]>();
  for (const [d, at] of digitsOf(s)) {
    let on = wrist;
    const chain = jointsOf(d).map((name, k) => {
      const b = new THREE.Object3D();
      b.name = name;
      b.position.copy(at[k]).multiplyScalar(size);
      on.add(b);
      return (on = b);
    });
    const way =
      d === "thumb" ? v(s * THUMB_D2.x, THUMB_D2.y, THUMB_D2.z) : v(0, -1, 0);
    chain[2].userData.tip = way.multiplyScalar(0.018 * size);
    made.set(d, chain);
  }
  wrist.userData.digits = [
    "index-finger",
    "middle-finger",
    "middle-finger",
    "pinky-finger",
    "thumb",
  ].map((d) => made.get(d as Digit));
  return wrist;
}
/** The glove's cuff over the end of the sleeve: how high its middle is, and half its length. */
const CUFF = { at: 0.813, half: 0.03 };
/** The dark of a wrist: what fills its joint, and the watch's band (vrGadget.ts). */
export const STRAP_DARK = 0x1c2229;

/** How big a Nebulin is against these measures: small enough for the seat of the smallest capsule. */
const SMALL = 0.8;
/** Shorter legs: the thigh and the shin, and how much lower that puts everything above. */
const THIGH = 0.3;
const SHIN = 0.27;
const LOWER = HIP.y - KNEE - THIGH + (KNEE - ANKLE - SHIN);
const HANDS = 1.12;
const hump = (x: number, at: number, w: number) =>
  Math.exp(-(((x - at) / w) ** 2));
const over = (x: number, a: number, b: number) =>
  THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
/** How much narrower a sleeve is at a height than it is drawn. */
const sleeveWide = (y: number) => 0.84 + 0.2 * over(y, 0.85, 1.12);
/** Where a point of the body as it is drawn below goes on a Nebulin. hand: how much of it moves with a hand's bones. */
function shaped(q: Vec, bone: number, hand: number): Vec {
  const s = Math.sign(q.x) || 1;
  if (bone >= LEG) {
    const top = over(0.88 - q.y, 0, 0.12);
    const wide = 1 + 0.08 * over(q.y, 0.3, 0.4) * top;
    q.x = s * (HIP.x + 0.012 * top) + (q.x - s * HIP.x) * wide;
    q.z *= wide - 0.14 * over(0.4 - q.y, 0, 0.1);
    if (q.y > KNEE)
      q.y = ANKLE + SHIN + ((q.y - KNEE) * THIGH) / (HIP.y - KNEE);
    else if (q.y > ANKLE) q.y = ANKLE + ((q.y - ANKLE) * SHIN) / (KNEE - ANKLE);
  } else {
    if (bone >= ARM) {
      // (narrower toward the wrist, so that the hand is wider than its cuff lets it look)
      const sleeve = sleeveWide(q.y);
      const wide = sleeve + (HANDS - sleeve) * hand;
      q.x = s * SH.x + (q.x - s * SH.x) * wide;
      q.z = SH.z + (q.z - SH.z) * wide;
      q.y += (WRIST - q.y) * (1 - HANDS) * hand;
    } else {
      const belly = hump(q.y, 0.98, 0.2);
      const neck = 0.2 * over(q.y, 1.335, 1.35);
      q.x *= 1 + 0.03 * belly + neck;
      q.z *= 1 + 0.18 * belly + neck;
    }
    q.y -= LOWER;
  }
  return q.multiplyScalar(SMALL);
}
/** An image some of the suit is made of: how wide it is against its height, and how high, m. */
export interface ClothOf {
  mat: THREE.Material;
  aspect: number;
  size: number;
}

/** Chest radii (x, z) by height. */
const TORSO: readonly (readonly [number, number, number])[] = [
  [0.775, 0, 0],
  [0.785, 0.075, 0.062],
  [0.8, 0.125, 0.1],
  [0.83, 0.16, 0.122],
  [0.88, 0.17, 0.127],
  [0.905, 0.1695, 0.1255],
  [0.93, 0.168, 0.124],
  [0.945, 0.1685, 0.1245],
  [0.99, 0.172, 0.128],
  [1.05, 0.18, 0.135],
  [1.12, 0.19, 0.14],
  [1.19, 0.197, 0.143],
  [1.25, 0.198, 0.14],
  [1.3, 0.182, 0.128],
  [1.335, 0.15, 0.11],
  [1.35, 0.125, 0.1],
  [1.358, 0.095, 0.082],
  [1.361, 0.05, 0.044],
  [1.362, 0, 0],
];
function torsoAt(y: number): [number, number] {
  for (let k = 1; k < TORSO.length; k++) {
    const [y1, x1, z1] = TORSO[k];
    if (y <= y1 || k === TORSO.length - 1) {
      const [y0, x0, z0] = TORSO[k - 1];
      const t = THREE.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1);
      return [lerp(x0, x1, t), lerp(z0, z1, t)];
    }
  }
  return [0, 0];
}
/** A point on the chest at height y and angle phi (0 ahead, positive toward +X), lifted off it, and which way is out. */
function onTorso(y: number, phi: number, lift = 0): { p: Vec; n: Vec } {
  const [rx, rz] = torsoAt(y);
  const [rx1, rz1] = torsoAt(y + 0.01);
  const [rx0, rz0] = torsoAt(y - 0.01);
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  const m = Math.hypot(s / rx, c / rz);
  const slope =
    (((rx1 - rx0) * Math.abs(s) + (rz1 - rz0) * Math.abs(c)) / 0.02) * 0.9;
  const n = v(s / rx / m, -slope, c / rz / m).normalize();
  return { p: v(rx * s, y, ZC + rz * c).addScaledVector(n, lift), n };
}
/** A strap lying on the chest through (height, angle) points. */
function strap(
  ctrl: readonly (readonly [number, number])[],
  w: number,
  t: number,
  steps = 16,
): Prim {
  const guide = curve(
    ctrl.map(([y, a]) => v(y, a, 0)),
    steps,
  );
  const pts = guide.map((g) => onTorso(g.x, g.y, t * 0.3));
  return sweep(
    pts.map((q) => q.p),
    w,
    t,
    { sides: 6, n: 3, up: pts.map((q) => q.n) },
  );
}
/** A thin line sewn on the chest. */
function seam(
  ctrl: readonly (readonly [number, number])[],
  r = 0.0022,
  steps = 14,
): Prim {
  const guide = curve(
    ctrl.map(([y, a]) => v(y, a, 0)),
    steps,
  );
  return sweep(
    guide.map((g) => onTorso(g.x, g.y, 0.0004).p),
    r,
    r,
    { sides: 4 },
  );
}
/** A plate laid on the chest, facing out. */
function plate(
  y: number,
  phi: number,
  ha: number,
  hb: number,
  thick: number,
  o: BlobOpts = {},
): Prim {
  const { p, n } = onTorso(y, phi, thick * 0.3);
  return blob(p, n, thick, ha, hb, { n: 3, ns: 3, ref: UP, ...o });
}

// ---- Hands ---------------------------------------------------------------------------------------------------
const DOWN = v(0, -1, 0);
type Add = (prim: Prim, paint: Paint, w?: Weigh) => void;
/** A point in the left hand's own frame (the wrist the origin, fingers along −Y, palm facing −X). */
const HP = (x: number, y: number, z: number) => ARM_AT(WRIST + y, x, z);
const PALM: readonly (readonly [number, number, number])[] = [
  [0.03, 0, 0],
  [0.025, 0.02, 0.028],
  [0, 0.024, 0.036],
  [-0.03, 0.0255, 0.048],
  [-0.06, 0.0255, 0.0525],
  [-0.08, 0.023, 0.05],
  [-0.092, 0.0165, 0.04],
  [-0.098, 0.008, 0.02],
  [-0.1, 0, 0],
].map(([y, a, b]) => [y, a * 0.82, b * 0.96] as const);
/** A finger's radius from the knuckle down: round and plump, a dip at the second joint and a slight one at the last. */
const FINGER: readonly (readonly [number, number])[] = [
  [-0.058, 0],
  [-0.064, 0.011],
  [-0.072, 0.0155],
  [-0.088, 0.0168],
  [-0.1, 0.0159],
  [-0.11, 0.0153],
  [-0.117, 0.0147],
  [-0.123, 0.0132],
  [-0.129, 0.0147],
  [-0.137, 0.0152],
  [-0.143, 0.0148],
  [-0.1485, 0.014],
  [-0.154, 0.0146],
  [-0.161, 0.0138],
  [-0.167, 0.0112],
  [-0.172, 0.0065],
  [-0.1745, 0],
].map(([y, r]) => [y, r * 0.9] as const);
function keyed(
  keys: readonly (readonly number[])[],
  y: number,
  col: number,
): number {
  for (let k = 1; k < keys.length; k++) {
    if (y >= keys[k][0] || k === keys.length - 1) {
      const t = THREE.MathUtils.clamp(
        (y - keys[k - 1][0]) / (keys[k][0] - keys[k - 1][0]),
        0,
        1,
      );
      return lerp(keys[k - 1][col], keys[k][col], t);
    }
  }
  return 0;
}

const THUMB_ENDS = [
  THUMB_AT.clone().add(v(0.004, 0.012, -0.018)),
  THUMB_AT,
  THUMB_AT.clone().add(THUMB_J),
  THUMB_AT.clone().add(THUMB_J).add(THUMB_L),
  THUMB_AT.clone().add(THUMB_J).add(THUMB_L).addScaledVector(THUMB_D2, 0.018),
];
const THUMB_R = [0.015, 0.0168, 0.0155, 0.0146, 0.0138];
/** How far a point of the hand's frame is from the palm. */
function toPalm(x: number, y: number, z: number): number {
  const a = Math.max(1e-4, keyed(PALM, y, 1));
  const b = Math.max(1e-4, keyed(PALM, y, 2));
  const r = ((Math.abs(x) / a) ** 2.6 + (Math.abs(z) / b) ** 2.6) ** (1 / 2.6);
  const l = Math.hypot(x, z);
  const past = Math.max(0, -0.1 - y, y - 0.03);
  return r < 1e-3
    ? past - a
    : Math.hypot(l * (1 - 1 / r), past) * (r < 1 && !past ? -1 : 1);
}
/** And with the knuckles, which rise out of it a little. (A fillet only ever adds: what flows together is drawn slimmer than it is to look.) */
function toBack(x: number, y: number, z: number): number {
  let d = toPalm(x, y, z);
  for (const at of FZ) {
    const knuckle = Math.hypot(x - 0.0035, y - KNUCKLE - 0.003, z - at);
    d = join(d, knuckle - 0.0155, 0.009);
  }
  return d;
}
/** And from the thumb. */
function toThumb(x: number, y: number, z: number): number {
  let far = Infinity;
  for (let k = 0; k < 4; k++) {
    const [a, b] = [THUMB_ENDS[k], THUMB_ENDS[k + 1]];
    const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
    const s = THREE.MathUtils.clamp(
      ((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) /
        (dx * dx + dy * dy + dz * dz),
      0,
      1,
    );
    const d = Math.hypot(x - a.x - s * dx, y - a.y - s * dy, z - a.z - s * dz);
    far = join(far, d - lerp(THUMB_R[k], THUMB_R[k + 1], s), 0.004);
  }
  return far;
}
let palmSkin: Prim | null = null;
/** The palm, the thumb and the knuckles, flowing into each other. The same for everybody, so made once. */
function palm(): Prim {
  if (palmSkin) return palmSkin;
  const step = 0.0078;
  const { p, i } = skin(
    (x, y, z) => join(toBack(x, y, z), toThumb(x, y, z), 0.014),
    [-0.066, -0.127, -0.066],
    [15, 23, 26],
    step,
  );
  for (let k = 0; k < p.length; k += 3)
    HP(p[k], p[k + 1], p[k + 2]).toArray(p, k);
  return (palmSkin = { p, i });
}

/** What a glove has: a pad in the palm, seams over the back. */
function seams(arm: Add, glove: THREE.Color) {
  const wrist = fix(ARM + 2);
  const dark = shade(glove, 0.55);
  // Palm pad.
  arm(
    blob(HP(-0.0201, -0.05, -0.002), v(-1, 0, 0), 0.0035, 0.034, 0.038, {
      n: 2.6,
      ref: UP,
      sides: 16,
    }),
    shade(glove, 0.93),
    wrist,
  );
  const palmBack = (y: number, z: number) => {
    const a = keyed(PALM, y, 1);
    const b = keyed(PALM, y, 2);
    return a * (1 - (Math.abs(z) / b) ** 2.6) ** (1 / 2.6);
  };
  // Seams over the back of the hand.
  arm(
    sweep(
      [0.005, -0.02, -0.05, -0.082].map((y) =>
        HP(palmBack(y, 0) + 0.0006, y, 0),
      ),
      0.0016,
      0.0016,
      { sides: 4 },
    ),
    dark,
    wrist,
  );
  for (const z of [-0.0155, 0.0155])
    arm(
      sweep(
        [-0.025, -0.05, -0.08].map((y) => HP(palmBack(y, z) + 0.0006, y, z)),
        0.0014,
        0.0014,
        { sides: 4 },
      ),
      dark,
      wrist,
    );
}
function buildHand(arm: Add, suit: SuitColors) {
  const glove = new THREE.Color(suit.glove);
  // Pads are darker on the palm side and at the fingertips.
  const paint = (q: Vec) => {
    const x = q.x - SH.x;
    const y = q.y - WRIST;
    const inner = smooth((-x - 0.008) / 0.006);
    const tip = smooth((-y - 0.11) / 0.01);
    return glove.clone().multiplyScalar(1 - 0.13 * inner * tip - 0.06 * inner);
  };
  const dark = shade(glove, 0.55);
  const [, j0, j1, j2] = THUMB_ENDS;
  const thumb = chain(
    [ARM + 2, ARM + 12, ARM + 13, ARM + 14],
    [
      { p: HP(j0.x, j0.y, j0.z), d: THUMB_D1, hw: 0.024 },
      { p: HP(j1.x, j1.y, j1.z), d: THUMB_D1, hw: 0.012 },
      {
        p: HP(j2.x, j2.y, j2.z),
        d: THUMB_D1.clone().add(THUMB_D2).normalize(),
        hw: 0.01,
      },
    ],
  );
  arm(palm(), paint, (q) => {
    // What is the palm's stays with it, however near the thumb is.
    const [x, y, z] = [q.x - SH.x, q.y - WRIST, q.z - SH.z];
    const k = smooth((toBack(x, y, z) - toThumb(x, y, z)) / 0.02);
    return [
      [ARM + 2, 1 - k],
      ...thumb(q).map(([b, w]) => [b, w * k] as [number, number]),
    ];
  });
  if (!suit.bare) seams(arm, glove);
  for (let f = 0; f < 3; f++) {
    const L = LENGTH[f];
    const P = ARM + 3 + 3 * f;
    const yy = (y: number) => (y > KNUCKLE ? y : KNUCKLE + (y - KNUCKLE) * L);
    const w = chain(
      [ARM + 2, P, P + 1, P + 2],
      [
        { p: HP(0, KNUCKLE, FZ[f]), d: DOWN, hw: 0.011 },
        ...BENDS.map((b) => ({
          p: HP(0, KNUCKLE - b * L, FZ[f]),
          d: DOWN,
          hw: 0.009,
        })),
      ],
    );
    arm(
      revolve(
        HP(0, -0.058, FZ[f]),
        HP(0, -0.2, FZ[f]),
        FINGER.map(([y, r]) => [-0.058 - yy(y), r * 0.96, r] as const),
        { sides: 10 },
      ),
      (q) => {
        const base = paint(q);
        const d = Math.abs(q.z - SH.z - FZ[f]);
        const k = (
          f === 2 ? q.z - SH.z > FZ[f] : f === 0 ? q.z - SH.z < FZ[f] : true
        )
          ? 1 - 0.2 * smooth((d - 0.0125) / 0.004)
          : 1;
        const root = smooth((-0.082 - (q.y - WRIST)) / -0.012);
        return base.multiplyScalar(k * (1 - 0.18 * root));
      },
      w,
    );
    // A seam down the back of the finger.
    const back = [-0.1, -0.115, -0.13, -0.145, -0.16].map((y) =>
      HP(0.96 * keyed(FINGER, y, 1) + 0.0006, yy(y), FZ[f]),
    );
    if (!suit.bare) arm(sweep(back, 0.0013, 0.0013, { sides: 4 }), dark, w);
  }
}

// ---- Chest, belt and what each role wears -------------------------------------------------------------
function torsoDetail(m: Mesh, role: Role, suit: SuitColors, body: Weigh) {
  const add = (prim: Prim, paint: Paint) => m.add(prim, paint, body);
  const main = new THREE.Color(suit.main);
  const trim = new THREE.Color(suit.trim);
  const belt = new THREE.Color(suit.belt);
  const grey = new THREE.Color("#9aa0a6");
  const sides = [-1, 1] as const;
  const mir = (ctrl: readonly (readonly [number, number])[], s: number) =>
    ctrl.map(([y, a]) => [y, s * a] as const);
  // The belt, its buckle, the zip and the seams of the suit.
  add(
    blob(v(0, 0.935, ZC), UP, 0.03, 0.1775, 0.1325, {
      n: 4,
      sides: 22,
      steps: 5,
    }),
    belt,
  );
  add(
    blob(v(0, 0.935, ZC + 0.1365), FWD, 0.006, 0.03, 0.021, {
      n: 3,
      ns: 3,
      ref: UP,
      steps: 4,
    }),
    trim,
  );
  add(
    blob(v(0, 0.935, ZC + 0.141), FWD, 0.002, 0.018, 0.007, {
      n: 3,
      ns: 3,
      ref: UP,
      sides: 8,
      steps: 3,
    }),
    "#1b2026",
  );
  add(
    strap(
      [
        [1.3, 0],
        [1.14, 0],
        [0.975, 0],
      ],
      0.0062,
      0.003,
      8,
    ),
    trim,
  );
  const seamColor = shade(main, 0.72);
  for (const s of sides) {
    add(
      seam(
        mir(
          [
            [1.355, 0.55],
            [1.3, 1.1],
            [1.24, 1.5],
          ],
          s,
        ),
      ),
      seamColor,
    );
  }
  add(
    seam([
      [1.09, -1.4],
      [1.095, -0.7],
      [1.1, 0],
      [1.095, 0.7],
      [1.09, 1.4],
    ]),
    shade(main, 0.78),
  );

  const harness = () => {
    for (const s of sides)
      add(
        strap(
          mir(
            [
              [0.945, 0.42],
              [1.1, 0.46],
              [1.22, 0.6],
              [1.31, 0.95],
              [1.335, 1.4],
              [1.29, 1.95],
              [1.15, 2.45],
            ],
            s,
          ),
          0.0165,
          0.0045,
          16,
        ),
        belt,
      );
    add(
      strap(
        [
          [1.16, -0.48],
          [1.16, -0.2],
          [1.16, 0.2],
          [1.16, 0.48],
        ],
        0.011,
        0.004,
        10,
      ),
      belt,
    );
    for (const s of sides) add(plate(1.16, s * 0.5, 0.012, 0.014, 0.006), trim);
  };
  const tool = (phi: number, color: THREE.Color, len: number) => {
    const { p, n } = onTorso(0.9, phi, 0.014);
    add(
      blob(p.clone().addScaledVector(UP, -len * 0.4), UP, len, 0.0075, 0.0075, {
        n: 2.4,
        sides: 10,
      }),
      color,
    );
    add(
      ball(
        p
          .clone()
          .addScaledVector(n, 0.002)
          .addScaledVector(UP, -len * 1.35),
        0.0125,
        10,
      ),
      shade(color, 0.7),
    );
  };
  const pouch = (phi: number, y: number) => {
    const { p, n } = onTorso(y, phi, 0.018);
    add(blob(p, n, 0.02, 0.03, 0.034, { n: 3, ns: 2.6, ref: UP }), belt);
    add(
      blob(
        p.clone().addScaledVector(n, 0.017).addScaledVector(UP, 0.012),
        n,
        0.004,
        0.026,
        0.012,
        {
          n: 3,
          ns: 3,
          ref: UP,
        },
      ),
      shade(belt, 1.25),
    );
  };

  if (role === "pilot") {
    harness();
    add(plate(1.215, 0.4, 0.026, 0.01, 0.005), trim);
    for (const s of sides) pouch(s * 1.15, 0.9);
  } else if (role === "engineer") {
    harness();
    for (const s of sides) {
      pouch(s * 1.15, 0.9);
      pouch(s * 1.7, 0.9);
    }
    tool(-0.42, grey, 0.05);
    tool(0.5, grey, 0.05);
    tool(-0.95, new THREE.Color("#c8382c"), 0.045);
  } else if (role === "scientist") {
    for (const [phi, c] of [
      [0.55, "#5fe08a"],
      [0.78, "#59c8e8"],
      [1.0, "#e0d05a"],
    ] as const) {
      const { p, n } = onTorso(0.9, phi, 0.016);
      const c0 = p.clone().addScaledVector(UP, -0.01);
      add(blob(c0, UP, 0.042, 0.0105, 0.0105, { n: 2.4, sides: 10 }), c);
      add(
        ball(
          c0.clone().addScaledVector(UP, 0.046).addScaledVector(n, 0),
          0.0092,
          10,
        ),
        "#3a3d42",
      );
    }
    pouch(-1.15, 0.9);
    add(plate(1.2, 0.42, 0.022, 0.022, 0.005, { ns: 2, n: 2.6 }), trim);
  } else if (role === "commander") {
    for (const s of sides)
      add(
        strap(
          mir(
            [
              [0.975, 0.5],
              [1.12, 0.5],
              [1.25, 0.62],
              [1.32, 0.95],
            ],
            s,
          ),
          0.0078,
          0.0028,
          20,
        ),
        trim,
      );
    add(plate(1.2, 0.34, 0.0185, 0.0185, 0.005, { n: 2.4, ns: 2 }), "#3f6ba8");
    add(plate(1.2, -0.34, 0.016, 0.016, 0.005, { n: 2.4, ns: 2 }), "#e8c05a");
  } else {
    add(plate(1.215, -0.36, 0.027, 0.011, 0.005), trim);
    for (const s of sides) {
      const { p, n } = onTorso(0.9, s * 1.1, 0.02);
      const e = n.clone().cross(UP).normalize();
      const pts: Vec[] = [];
      for (let k = 0; k <= 14; k++) {
        const a = 0.35 + (k / 14) * (Math.PI * 2 - 0.7);
        pts.push(
          p
            .clone()
            .addScaledVector(n, 0.012)
            .addScaledVector(UP, Math.cos(a) * 0.026)
            .addScaledVector(e, Math.sin(a) * 0.026),
        );
      }
      add(sweep(pts, 0.0058, 0.0058, { sides: 6 }), "#7b838d");
    }
  }
}

// ---- The body --------------------------------------------------------------------------------------------
/** How thick what a bone moves is, about, m. */
const girth = (bone: number) => (bone < ARM ? 0.19 : bone >= LEG ? 0.08 : 0.06);
/** The mesh in a Nebulin's shape. */
function built(m: Mesh): THREE.BufferGeometry {
  const q = v(0, 0, 0);
  const pos = new Float32Array(m.pos.length);
  for (let k = 0; k < pos.length / 3; k++) {
    let hand = 0;
    for (let j = 4 * k; j < 4 * k + 4; j++) {
      const b = m.si[j];
      const r = (b - ARM) % ARM_N;
      if (b >= ARM && b < LEG && r >= 2 && r < ROLLS) hand += m.sw[j];
    }
    shaped(q.fromArray(m.pos, 3 * k), m.si[4 * k], hand).toArray(pos, 3 * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normals(pos, m.idx), 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(m.col, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(m.si, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(m.sw, 4));
  g.setIndex(m.idx);
  return g;
}
/** Where a point has an outfit's image: round its limb or the chest (0..1, its middle in front), and up it. */
function laid(m: Mesh, k: number, c: ClothOf): [number, number] {
  const [x, y, z] = m.pos.slice(3 * k, 3 * k + 3);
  const b = m.si[4 * k];
  const mid = b < ARM ? 0 : Math.sign(x) * (b >= LEG ? HIP.x : SH.x);
  return [0.5 + Math.atan2(x - mid, z) / (2 * Math.PI), y / c.size];
}
export class VrBody {
  readonly group = new THREE.Group();
  readonly bones: {
    hips: THREE.Bone;
    torso: THREE.Bone;
    arms: [Limb, Limb];
    legs: [Leg, Leg];
  };
  /** Metres; the bones sit at these places in the rest pose. */
  static readonly SIZE = {
    /** The eyes: how high, and how far ahead of the middle. */
    eye: (1.6 - LOWER) * SMALL,
    front: 0.12 * SMALL,
    waist: (WAIST - LOWER) * SMALL,
    hip: (HIP.y - LOWER) * SMALL,
    /** Under them, sitting. */
    seat: 0.57 * SMALL,
    upper: (SH.y - ELBOW) * SMALL,
    fore: (ELBOW - WRIST) * SMALL,
    palm: 0.09 * HANDS * SMALL,
    /** From the elbow to where the glove's cuff begins, down the forearm. */
    cuff: (ELBOW - CUFF.at - CUFF.half) * SMALL,
    thigh: THIGH * SMALL,
    shin: SHIN * SMALL,
    /** Against the measures it is drawn with. */
    all: SMALL,
  } as const;

  readonly mesh: THREE.SkinnedMesh<
    THREE.BufferGeometry,
    THREE.Material | THREE.Material[]
  >;
  /** Left and right: a mesh each on the body's skeleton, so that a hand of another shape can take its place. */
  readonly hands: readonly THREE.SkinnedMesh[];
  private mats: THREE.Material[];
  private readonly rigs: readonly HandRig[];
  private readonly skeleton: THREE.Skeleton;

  constructor(role: Role, suit: SuitColors, cloth?: ClothOf) {
    // Bones. The right side is the left's mirror.
    const list: THREE.Bone[] = [];
    const bone = (parent: THREE.Object3D, x: number, y: number, z: number) => {
      const b = new THREE.Bone();
      b.position.set(x, y, z);
      parent.add(b);
      list.push(b);
      return b;
    };
    const hips = bone(this.group, 0, HIP.y, 0);
    const torso = bone(hips, 0, WAIST - HIP.y, 0);
    const arms: Limb[] = [];
    const fingers: THREE.Bone[] = [];
    const digit = (hand: THREE.Bone, d: Digit, at: readonly Vec[]) => {
      let on = hand;
      jointsOf(d).forEach((name, k) => {
        on = bone(on, at[k].x, at[k].y, at[k].z);
        on.name = name;
        fingers.push(on);
      });
    };
    for (const s of [1, -1]) {
      const top = bone(torso, s * SH.x, SH.y - WAIST, SH.z);
      const fore = bone(top, 0, -(SH.y - ELBOW), 0);
      const hand = bone(fore, 0, -(ELBOW - WRIST), 0);
      hand.name = "wrist";
      for (const [d, at] of digitsOf(s)) digit(hand, d, at);
      const roll = [0, 1, 2].map(() => bone(fore, 0, 0, 0));
      const cuff = bone(roll[2], 0, -(ELBOW - WRIST), 0);
      arms.push({ top, fore, hand, roll, cuff });
    }
    const legs: Leg[] = [];
    for (const s of [1, -1]) {
      const top = bone(hips, s * HIP.x, 0, 0);
      const shin = bone(top, 0, -(HIP.y - KNEE), 0);
      const foot = bone(shin, 0, -(KNEE - ANKLE), 0);
      legs.push({ top, shin, foot });
    }
    this.bones = {
      hips,
      torso,
      arms: [arms[0], arms[1]],
      legs: [legs[0], legs[1]],
    };

    // Shapes.
    const m = new Mesh();
    const both = (prim: Prim, paint: Paint, weigh: Weigh) => {
      m.add(prim, paint, weigh);
      m.add(prim, paint, weigh, { mirror: true });
    };
    const body = chain([0, 1], [{ p: v(0, WAIST, 0), d: UP, hw: 0.07 }]);
    const down = DOWN;
    // The forearm's sleeve rolls with it in three steps, from past the bend of the elbow to where the cuff begins.
    const bent = ELBOW - 0.065;
    const step = (bent - CUFF.at - CUFF.half) / 3;
    const armW = chain(
      [ARM, ARM + 1, ARM + ROLLS, ARM + ROLLS + 1, ARM + ROLLS + 2, ARM + 2],
      [
        { p: ARM_AT(ELBOW), d: down, hw: 0.065 },
        ...[0.5, 1.5, 2.5].map((k) => ({
          p: ARM_AT(bent - k * step),
          d: down,
          hw: step / 2,
        })),
        { p: ARM_AT(WRIST), d: down, hw: 0.02 },
      ],
    );
    const legW = chain(
      [LEG, LEG + 1],
      [{ p: v(HIP.x, KNEE, 0), d: down, hw: 0.065 }],
    );
    const ankleW = chain(
      [LEG + 1, LEG + 2],
      [{ p: v(HIP.x, 0.12, 0), d: down, hw: 0.05 }],
    );
    const main = new THREE.Color(suit.main);
    const limb = new THREE.Color(suit.limb);
    const trim = new THREE.Color(suit.trim);
    const rim = new THREE.Color(suit.rim);
    const boot = new THREE.Color(suit.boot);

    // Torso: hips and belly in the limb colour, chest in the main one.
    const tp = revolve(
      v(0, TORSO[0][0], ZC),
      v(0, TORSO[TORSO.length - 1][0], ZC),
      TORSO.map(([y, a, b]) => [y - TORSO[0][0], a, b] as const),
      { sides: 22 },
    );
    const chest = (q: Vec) =>
      limb.clone().lerp(main, smooth((q.y - 0.925) / 0.012));
    m.cloths.add(main).add(limb).add(chest);
    m.add(tp, chest, body);
    torsoDetail(m, role, suit, body);

    // Collar: a ring closing the neck, and a cap inside it that goes dark toward the middle.
    const CY = 1.352;
    const collar: Ring[] = [
      [0, 0.093],
      [0.008, 0.1005],
      [0.028, 0.102],
      [0.048, 0.099],
      [0.058, 0.092],
      [0.059, 0.084],
      [0.053, 0.0785],
      [0.028, 0.0745],
      [0.008, 0.0745],
      [0, 0.078],
      [0, 0.093],
    ];
    const dark = new THREE.Color("#1b2026");
    m.add(
      revolve(v(0, CY, ZC), v(0, CY + 0.2, ZC), collar, { sides: 22 }),
      (q) => (Math.hypot(q.x, q.z - ZC) < 0.0905 && q.y < 1.405 ? dark : rim),
      body,
    );
    m.add(
      revolve(
        v(0, 1.39, ZC),
        v(0, 1.3, ZC),
        [
          [0.024, 0],
          [0.02, 0.035],
          [0.012, 0.06],
          [0.003, 0.076],
        ],
        { sides: 22 },
      ),
      (q) => {
        const k = smooth((Math.hypot(q.x, q.z - ZC) - 0.04) / 0.03);
        return new THREE.Color("#0d1014").lerp(shade(main, 0.55), k);
      },
      body,
      { facing: UP },
    );

    // Arm, on the left; the right is its mirror.
    const arm = (prim: Prim, paint: Paint, w: Weigh = armW) =>
      both(prim, paint, w);
    const SLEEVE: readonly (readonly [number, number])[] = [
      [1.365, 0],
      [1.358, 0.03],
      [1.345, 0.05],
      [1.325, 0.0615],
      [1.3, 0.064],
      [1.26, 0.0625],
      [1.2, 0.0585],
      [1.14, 0.0545],
      [1.1, 0.0525],
      [1.075, 0.0505],
      [1.048, 0.0475],
      [1.02, 0.0505],
      [0.992, 0.0475],
      [0.965, 0.0495],
      [0.92, 0.0505],
      [0.87, 0.0495],
      [0.82, 0.0485],
      [0.795, 0.05],
      [0.775, 0],
    ];
    const sleeve = revolve(
      ARM_AT(SLEEVE[0][0]),
      ARM_AT(WRIST),
      SLEEVE.map(([y, r]) => [SLEEVE[0][0] - y, r * 1.05] as const),
      { sides: 16 },
    );
    arm(sleeve, limb);
    // A seam down the front of the sleeve.
    arm(
      sweep(
        [1.26, 1.2, 1.14, 1.08, 1.02, 0.96, 0.9, 0.86].map((y) =>
          ARM_AT(y, 0, keyed(SLEEVE, y, 1) * 1.05 + 0.0008),
        ),
        0.0017,
        0.0017,
        { sides: 4 },
      ),
      shade(limb, 0.72),
    );
    const cuffColor =
      role === "engineer" ? new THREE.Color(suit.glove) : trim.clone();
    arm(
      blob(ARM_AT(CUFF.at), down, CUFF.half, 0.0605, 0.0605, {
        n: 4,
        ns: 2,
        sides: 16,
        steps: 5,
      }),
      cuffColor,
      fix(ARM + CUFFED),
    );
    arm(
      blob(ARM_AT(CUFF.at + 0.019), down, 0.0095, 0.0642, 0.0642, {
        n: 3.5,
        sides: 16,
        steps: 5,
      }),
      shade(rim, 0.9),
      fix(ARM + CUFFED),
    );
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      arm(
        blob(
          ARM_AT(CUFF.at + 0.019, Math.sin(a) * 0.0642, Math.cos(a) * 0.0642),
          down,
          0.0075,
          0.0055,
          0.0055,
          { n: 2.5, sides: 6, steps: 3 },
        ),
        shade(rim, 0.55),
        fix(ARM + CUFFED),
      );
    }
    // Wrist: a ball that fills the bend, moving with the hand. Flatter from the back to the palm, to stay under the watch's band.
    arm(
      blob(ARM_AT(WRIST), down, 0.024, 0.024, 0.042, {
        n: 2,
        sides: 16,
        steps: 8,
      }),
      new THREE.Color(STRAP_DARK),
      fix(ARM + 2),
    );
    // A ring on the hand's side of the joint, both arms: the watch's band lies over the left one.
    arm(
      blob(ARM_AT(WRIST - 0.005), down, 0.009, 0.0255, 0.045, {
        n: 3.5,
        ns: 2,
        sides: 16,
        steps: 5,
      }),
      new THREE.Color(STRAP_DARK),
      fix(ARM + 2),
    );
    // Elbow: a pad on the point of it, and a ball that fills the bend.
    arm(
      blob(ARM_AT(ELBOW, 0, -0.052), v(0, 0, -1), 0.012, 0.03, 0.034, {
        n: 2.8,
        ns: 2.6,
        ref: UP,
      }),
      shade(limb, 0.8),
      half(ARM, ARM + 1),
    );
    arm(ball(ARM_AT(ELBOW), 0.049), limb, half(ARM, ARM + 1));
    // Upper arm: a trim band, the engineer's shoulder plates instead.
    if (role === "engineer")
      arm(
        blob(ARM_AT(1.345, 0.012), v(0.35, 1, 0), 0.012, 0.06, 0.056, {
          n: 3,
          ns: 2.6,
        }),
        trim,
        fix(ARM),
      );
    else
      arm(
        blob(ARM_AT(1.2), down, 0.0125, 0.0648, 0.0648, {
          n: 3.5,
          sides: 16,
          steps: 5,
        }),
        trim,
        fix(ARM),
      );
    const bare = [new Mesh(), new Mesh()];
    buildHand((prim, paint, w = armW) => {
      bare[0].add(prim, paint, w);
      bare[1].add(prim, paint, w, { mirror: true });
    }, suit);

    // Legs: thigh and shin in one, a ball and pad at the knee, a boot.
    const LEGP: readonly (readonly [number, number])[] = [
      [0.89, 0],
      [0.884, 0.05],
      [0.868, 0.07],
      [0.845, 0.0775],
      [0.8, 0.0785],
      [0.72, 0.0755],
      [0.64, 0.072],
      [0.57, 0.0675],
      [0.515, 0.0645],
      [0.485, 0.0605],
      [0.455, 0.0635],
      [0.425, 0.0595],
      [0.39, 0.0595],
      [0.34, 0.0575],
      [0.29, 0.0555],
      [0.24, 0],
    ];
    const leg = (prim: Prim, paint: Paint, w: Weigh = legW) =>
      both(prim, paint, w);
    const LX = (y: number, x = 0, z = 0) => v(HIP.x + x, y, z);
    leg(
      revolve(
        LX(LEGP[0][0]),
        LX(0.2),
        LEGP.map(([y, r]) => [LEGP[0][0] - y, r * 1.1] as const),
        { sides: 14 },
      ),
      limb,
      legW,
    );
    leg(ball(LX(KNEE), 0.066), limb, half(LEG, LEG + 1));
    leg(
      blob(LX(KNEE + 0.008, 0, 0.06), FWD, 0.012, 0.038, 0.046, {
        n: 2.8,
        ns: 2.6,
        ref: UP,
      }),
      trim,
      half(LEG, LEG + 1),
    );
    // Boot: a shaft with a cuff, a foot and a sole.
    const SHAFT: readonly (readonly [number, number])[] = [
      [0.285, 0],
      [0.283, 0.056],
      [0.275, 0.0625],
      [0.255, 0.0615],
      [0.2, 0.0585],
      [0.15, 0.059],
      [0.11, 0.0625],
      [0.08, 0.06],
      [0.07, 0],
    ];
    leg(
      revolve(
        LX(SHAFT[0][0]),
        LX(0.05),
        SHAFT.map(([y, r]) => [SHAFT[0][0] - y, r * 1.1] as const),
        { sides: 14 },
      ),
      boot,
      ankleW,
    );
    leg(
      blob(LX(0.262), down, 0.016, 0.0715, 0.0715, {
        n: 3,
        sides: 14,
        steps: 5,
      }),
      shade(boot, 1.3),
      ankleW,
    );
    leg(
      revolve(
        LX(0.078, 0, -0.082),
        LX(0.078, 0, 0.205),
        [
          [0, 0, 0],
          [0.012, 0.045, 0.033],
          [0.04, 0.067, 0.052],
          [0.09, 0.0745, 0.06],
          [0.15, 0.0735, 0.056],
          [0.2, 0.065, 0.047],
          [0.255, 0.046, 0.034],
          [0.287, 0, 0],
        ],
        { sides: 14 },
      ),
      boot,
      fix(LEG + 2),
    );
    leg(
      blob(LX(0.078, 0, 0.075), FWD, 0.011, 0.0765, 0.0585, {
        n: 3,
        sides: 14,
        steps: 4,
        ref: UP,
      }),
      shade(boot, 1.35),
      fix(LEG + 2),
    );
    leg(
      blob(LX(0.0175, 0, 0.043), UP, 0.0175, 0.079, 0.146, {
        n: 3.5,
        ns: 2.6,
        sides: 14,
        steps: 6,
      }),
      shade(boot, 0.5),
      fix(LEG + 2),
    );
    leg(
      blob(LX(0.066, 0, 0.17), FWD, 0.04, 0.058, 0.04, { n: 2.6 }),
      shade(boot, 1.2),
      fix(LEG + 2),
    );

    const uv = cloth && m.cloth.map((_, k) => laid(m, k, cloth));
    // The joints where a Nebulin's shape has them.
    hips.position.y -= LOWER;
    for (const { shin, foot } of legs) {
      shin.position.y = -THIGH;
      foot.position.y = -SHIN;
    }
    for (const f of fingers) f.position.multiplyScalar(HANDS);
    for (const b of list) b.position.multiplyScalar(SMALL);

    // The body's mesh.
    let g = built(m);
    const worn = (t: number) => m.cloth[m.idx[3 * t]];
    const tri = Array.from({ length: m.idx.length / 3 }, (_, t) => t);
    const plain = cloth ? tri.filter((t) => !worn(t)) : tri;
    const image = cloth ? tri.filter(worn) : [];
    g.setIndex(
      [...plain, ...image].flatMap((t) => m.idx.slice(3 * t, 3 * t + 3)),
    );
    if (uv) {
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv.flat(), 2));
      g = g.toNonIndexed();
      g.addGroup(0, 3 * plain.length, 0);
      g.addGroup(3 * plain.length, 3 * image.length, 1);
      // Across the back, where the image's edges meet; then round as often as it fits.
      const u = g.attributes.uv;
      const b = g.attributes.skinIndex;
      for (let k = 3 * plain.length; k < u.count; k += 3) {
        const three = [k, k + 1, k + 2];
        const most = Math.max(...three.map((j) => u.getX(j)));
        const r = girth(b.getX(k));
        const times = Math.max(
          1,
          Math.round((2 * Math.PI * r) / (cloth.size * cloth.aspect)),
        );
        for (const j of three) {
          const x = u.getX(j) + (most - u.getX(j) > 0.5 ? 1 : 0);
          u.setX(j, 0.5 + (x - 0.5) * times);
        }
      }
    }
    const look = { vertexColors: true, roughness: 0.72, metalness: 0.04 };
    const mat = suitCloth(look);
    // (no glove on: the hands are lit as skin is, sharedLights.ts)
    let flesh: SkinMaterial | null = null;
    if (suit.bare) {
      flesh = new SkinMaterial(look, new THREE.Color(suit.glove));
      flesh.curvature = SKIN_CURVE.thin;
      flesh.userData.tinted = true; // (with the suit: suitTint.ts)
    }
    const hand = flesh ?? mat; // (bare hands have no weave)
    const worns = cloth ? [mat, cloth.mat] : [mat];
    this.mats = hand === mat ? worns : [...worns, hand];
    this.mesh = new THREE.SkinnedMesh(g, cloth ? worns : mat);
    this.hands = bare.map((h) => new THREE.SkinnedMesh(built(h), hand));
    for (const x of [this.mesh, ...this.hands]) {
      x.frustumCulled = false;
      this.group.add(x);
    }
    this.group.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(list);
    for (const x of [this.mesh, ...this.hands]) x.bind(this.skeleton);
    this.rigs = ([0, 1] as const).map((s) => new HandRig(arms[s].hand, s));
    this.hand(0, { grip: 0, point: 0, thumb: 0 });
    this.hand(1, { grip: 0, point: 0, thumb: 0 });
  }

  /** How a hand's fingers are; dt: they go there, without it they are there. */
  hand(side: 0 | 1, curl: Curl, dt?: number) {
    this.rigs[side].drive(curl, dt);
  }

  /** Lit some other way, by a material of its own. */
  paint(m: THREE.Material) {
    for (const x of this.mats) x.dispose();
    this.mats = [m];
    this.mesh.geometry.clearGroups();
    this.mesh.material = m;
    for (const h of this.hands) h.material = m;
  }
  /** How bright the lamps round it are, for a material that goes by that. */
  set lamp(k: number) {
    for (const x of [this.mesh, ...this.hands]) x.userData.lamp = k;
  }

  dispose() {
    for (const x of [this.mesh, ...this.hands]) x.geometry.dispose();
    for (const x of this.mats) x.dispose();
    this.skeleton.dispose();
  }
}
