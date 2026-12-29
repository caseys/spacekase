import * as THREE from "three/webgpu";
import { HandRig, type Curl } from "./handRig";
import { handBones, VrBody } from "./vrBody";
import { palmOf, type Bar, type Hold } from "./vrHold";

/**
 * A hand laid on what it holds: the palm on the surface, the wrist turned from how they hold it only as far as it takes
 * to meet that, and each finger closed joint by joint until it touches. Looked for once as it takes hold, a little each frame, among the triangles round it of what is drawn (or a
 * known bar, with nothing to look for). Only the drawn hand: what moves the player is their own.
 */

/** How far from the palm a surface is looked for, m. */
const REACH = 0.22;
/** ms of a frame the looking may take, and the triangles of one go. */
const BUDGET = 0.5;
const CHUNK = 96;
/** The most triangles gone on with, the nearest. */
const PATCH = 600;
/** The most of an instanced mesh's that are each asked after. */
const MANY = 400;
/** A finger's radius, and how far the palm's skin is from the middle of the hand, m. */
const THICK = 0.0135;
const SKIN = 0.019;
/** Where on the palm a surface is met, back from the middle of the hand's grip, m. */
const BACK = 0.055;
/** Where a bar's middle lies in a closed hand: off the middle of it toward the palm, and back, m; and a finger's radius on one, pressed to it. */
const HOLLOW = 0.027;
const IN = 0.05;
const PRESSED = 0.009;
/** ms in which the drawn hand goes over to where it lies, and how far from one's own it may be at most, m. */
const BLEND = 80;
const FAR = 0.5;
const WRIST = 0.045 + VrBody.SIZE.palm;
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

/** A mesh near the hand, or one of an instanced one's. */
interface Part {
  mesh: THREE.Mesh;
  local: THREE.Matrix4 | null;
  /** To the world, as it was when the hand took hold; and the palm in its own space. */
  world: THREE.Matrix4;
  centre: THREE.Vector3;
  near: number;
}
/** A triangle, from where the palm was (world's axes). */
interface Face {
  tri: THREE.Triangle;
  n: THREE.Vector3;
  two: boolean;
  part: Part;
  d: number;
}
/** How near a point of the hand's own space is to what is held. */
type Touches = (p: THREE.Vector3, r: number) => boolean;
/** Where the hand lies, and against what. */
interface Lie {
  /** What it goes with, world, without its size; null: that is gone. */
  frame: () => THREE.Matrix4 | null;
  /** The hand in that. */
  rel: THREE.Matrix4;
  bar: boolean;
}

const rigid = (m: THREE.Matrix4) => {
  const [p, q, s] = [
    new THREE.Vector3(),
    new THREE.Quaternion(),
    new THREE.Vector3(),
  ];
  m.decompose(p, q, s);
  return new THREE.Matrix4().compose(p, q, ONE);
};
const worldOf = (mesh: THREE.Mesh, local: THREE.Matrix4 | null) =>
  local ? mesh.matrixWorld.clone().multiply(local) : mesh.matrixWorld.clone();

/** A surface there to the eye and to a hand. */
function solid(mesh: THREE.Mesh) {
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) return false;
  if ((mesh as THREE.BatchedMesh).isBatchedMesh) return false;
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return (
    m.visible &&
    m.depthWrite &&
    m.colorWrite &&
    m.blending !== THREE.AdditiveBlending
  );
}

/** What is within reach of `at` under root: the meshes, or a bar that says it is one (userData.bar), the nearest. */
function collect(
  root: THREE.Object3D,
  skip: THREE.Object3D,
  at: THREE.Vector3,
) {
  const parts: Part[] = [];
  let bar: (() => Bar) | null = null;
  let barAt = REACH / 2;
  const ball = new THREE.Sphere();
  const consider = (mesh: THREE.Mesh, local: THREE.Matrix4 | null) => {
    const geo = mesh.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const world = worldOf(mesh, local);
    ball.copy(geo.boundingSphere!).applyMatrix4(world);
    const near = ball.distanceToPoint(at);
    if (near > REACH) return;
    const known = mesh.userData.bar as { half: number; r: number } | undefined;
    if (known) {
      const line = () => {
        const m = worldOf(mesh, local);
        return {
          a: new THREE.Vector3(0, 0, -known.half).applyMatrix4(m),
          b: new THREE.Vector3(0, 0, known.half).applyMatrix4(m),
          r: known.r,
        };
      };
      const { a, b } = line();
      const d = new THREE.Line3(a, b)
        .closestPointToPoint(at, true, new THREE.Vector3())
        .distanceTo(at);
      if (d < barAt) [bar, barAt] = [line, d];
      return;
    }
    const inv = world.clone().invert();
    parts.push({
      mesh,
      local,
      world,
      centre: at.clone().applyMatrix4(inv),
      near,
    });
  };
  const stack = [root];
  while (stack.length) {
    const o = stack.pop()!;
    if (!o.visible || o === skip || o.userData.own) continue;
    stack.push(...o.children);
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !solid(mesh)) continue;
    const many = o as THREE.InstancedMesh;
    if (!many.isInstancedMesh) consider(mesh, null);
    // (thousands of one thing are grass and stones: not worth the looking)
    else if (many.count <= MANY)
      for (let i = 0; i < many.count; i++) {
        const m = new THREE.Matrix4();
        many.getMatrixAt(i, m);
        consider(mesh, m);
      }
  }
  parts.sort((a, b) => a.near - b.near);
  return { parts, bar: bar as (() => Bar) | null };
}

/** Boxes round each run of a geometry's triangles, made as first needed and kept: what is far is passed over whole. */
const boxes = new WeakMap<
  THREE.BufferGeometry,
  { version: number; of: (THREE.Box3 | undefined)[] }
>();
function boxesOf(geo: THREE.BufferGeometry) {
  const version = (geo.attributes.position as THREE.BufferAttribute).version;
  let kept = boxes.get(geo);
  if (kept?.version !== version) boxes.set(geo, (kept = { version, of: [] }));
  return kept.of;
}

/** The triangles of the parts within reach, a run at a time. */
function* gather(parts: Part[], at: THREE.Vector3): Generator<"more", Face[]> {
  const faces: Face[] = [];
  const origin = new THREE.Vector3();
  const close = new THREE.Vector3();
  const v = [0, 1, 2].map(() => new THREE.Vector3());
  for (const part of parts) {
    const geo = part.mesh.geometry;
    const position = geo.attributes.position as THREE.BufferAttribute;
    if (!position) continue;
    const { index, drawRange } = geo;
    const all = index ? index.count : position.count;
    const from = drawRange.start;
    const to = Math.min(all, from + drawRange.count);
    const kept = boxesOf(geo);
    const e = part.world.elements;
    const least = Math.min(
      Math.hypot(e[0], e[1], e[2]),
      Math.hypot(e[4], e[5], e[6]),
      Math.hypot(e[8], e[9], e[10]),
    );
    const reach = REACH / Math.max(1e-6, least);
    const flip = part.world.determinant() < 0;
    const mat = Array.isArray(part.mesh.material)
      ? part.mesh.material[0]
      : part.mesh.material;
    const two = mat.side === THREE.DoubleSide;
    const vertex = (i: number, to: THREE.Vector3) =>
      to.fromBufferAttribute(position, index ? index.getX(i) : i);
    for (let c = 0, first = from; first < to; c++, first += 3 * CHUNK) {
      const last = Math.min(to, first + 3 * CHUNK);
      let box = kept[c];
      if (!box) {
        box = kept[c] = new THREE.Box3();
        for (let i = first; i < last; i++) box.expandByPoint(vertex(i, v[0]));
        yield "more";
      }
      if (box.distanceToPoint(part.centre) > reach) continue;
      for (let i = first; i + 2 < last; i += 3) {
        v.forEach((p, k) =>
          vertex(i + k, p)
            .applyMatrix4(part.world)
            .sub(at),
        );
        const tri = new THREE.Triangle(v[0], v[1], v[2]);
        const d = tri.closestPointToPoint(origin, close).length();
        if (d > REACH) continue;
        const own = new THREE.Triangle(
          v[0].clone(),
          v[1].clone(),
          v[2].clone(),
        );
        const n = own.getNormal(new THREE.Vector3());
        if (flip) n.negate();
        faces.push({ tri: own, n, two, part, d });
      }
      yield "more";
    }
  }
  faces.sort((a, b) => a.d - b.d);
  faces.length = Math.min(faces.length, PATCH);
  return faces;
}

/** The first of them a ray meets within far, m. */
function met(faces: Face[], ray: THREE.Ray, far: number) {
  const hit = new THREE.Vector3();
  let best = Infinity;
  for (const { tri } of faces)
    if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit))
      best = Math.min(best, hit.distanceTo(ray.origin));
  return best <= far ? best : null;
}

/** Where on what a palm goes: a point of a surface and the way out of it, or of a bar's middle with its way and thickness. */
type Spot =
  | { q: THREE.Vector3; n: THREE.Vector3; bar?: undefined }
  | { q: THREE.Vector3; bar: { axis: THREE.Vector3; r: number } };
/** How they hold it: the hand's turn, and its ways out of the palm and along the fingers. */
function held(hand: THREE.Matrix4, side: 0 | 1) {
  const turn = new THREE.Quaternion().setFromRotationMatrix(rigid(hand));
  return {
    turn,
    palm: new THREE.Vector3(side ? -1 : 1, 0, 0).applyQuaternion(turn),
    ahead: new THREE.Vector3(0, 0, -1).applyQuaternion(turn),
  };
}
/** The nearest of the surface, and its form there: a flat, an edge the fingers go over, or a bar to go round. */
function spot(
  faces: Face[],
  hand: THREE.Matrix4,
  side: 0 | 1,
  wrist: THREE.Vector3,
): Spot {
  const origin = new THREE.Vector3();
  const { palm, ahead } = held(hand, side);
  // Of the faces as near as the nearest (an edge, or a hand that is inside), the one the palm faces.
  let face = faces[0];
  let n = face.n;
  let best = -Infinity;
  for (const x of faces) {
    if (x.d > faces[0].d + 0.004) break;
    const m = x.n.clone();
    if (x.two && m.dot(wrist.clone().sub(x.tri.a)) < 0) m.negate();
    const k = -m.dot(palm);
    if (k > best) [face, n, best] = [x, m, k];
  }
  const q = face.tri.closestPointToPoint(origin, new THREE.Vector3());
  const t1 = ahead.clone().addScaledVector(n, -ahead.dot(n));
  if (t1.lengthSq() < 0.01) t1.copy(palm).addScaledVector(n, -palm.dot(n));
  t1.normalize();
  const t2 = new THREE.Vector3().crossVectors(n, t1);
  const down = n.clone().negate();
  /** Whether the surface goes on to this far along `way`. */
  const on = (way: THREE.Vector3, far: number) =>
    met(
      faces,
      new THREE.Ray(
        q.clone().addScaledVector(way, far).addScaledVector(n, 0.03),
        down,
      ),
      0.055,
    ) !== null;
  const round16 = Array.from({ length: 16 }, (_, k) => {
    const a = (k * Math.PI) / 8;
    return t1
      .clone()
      .multiplyScalar(Math.cos(a))
      .addScaledVector(t2, Math.sin(a));
  });
  const goes = round16.map((w) => on(w, 0.045));
  for (let k = 0; k < 8; k++)
    if (goes[k] && goes[k + 8] && !goes[(k + 4) % 16] && !goes[(k + 12) % 16]) {
      const back = met(
        faces,
        new THREE.Ray(q.clone().addScaledVector(n, -0.12), n),
        0.119,
      );
      const r = back === null ? 0.012 : Math.min(0.04, (0.12 - back) / 2);
      const mid = q.clone().addScaledVector(n, -r);
      return { q: mid, bar: { axis: round16[k], r } };
    }
  // (an edge ahead of the fingers: the knuckles just past it)
  for (let edge = 0; edge < 0.07; edge += 0.01)
    if (!on(t1, edge + 0.01))
      return { q: q.addScaledVector(t1, edge + 0.01), n };
  return { q, n };
}

/**
 * The hand (world's axes, from where `spot` is measured) on that: turned from how they hold it no more than it takes, its
 * knuckles along a bar (its roll about the bar stays theirs), or its palm against a surface.
 */
function laid(s: Spot, hand: THREE.Matrix4, side: 0 | 1) {
  const { turn, palm } = held(hand, side);
  let from = palm;
  let to: THREE.Vector3;
  // (the back of the hand to it: that goes on it, sooner than the wrist goes right round)
  let back = false;
  if (s.bar) {
    from = new THREE.Vector3(0, 1, 0).applyQuaternion(turn);
    to = s.bar.axis.clone();
    if (to.dot(from) < 0) to.negate();
  } else {
    back = palm.dot(s.n) > 0.7;
    to = back ? s.n.clone() : s.n.clone().negate();
  }
  const m = new THREE.Matrix4().makeRotationFromQuaternion(
    new THREE.Quaternion().setFromUnitVectors(from, to).multiply(turn),
  );
  // A bar lies in the hollow that the closing fingers and the thumb make, a thin one a little into the glove.
  const r = s.bar?.r;
  const out = r === undefined ? SKIN : Math.max(HOLLOW, SKIN / 2 + r);
  const contact = new THREE.Vector3(
    !side !== back ? out : -out,
    0,
    r === undefined ? BACK : IN + Math.max(0, r - 0.015),
  );
  return m.setPosition(s.q.clone().sub(contact.applyMatrix4(m)));
}

const rigs: (HandRig | undefined)[] = [];
const bones: THREE.Object3D[] = [];
const FINGERS = [0, 1, 3] as const;
/** A step of a finger's closing, and how far its last joint may go past a fist. */
const STEP = 0.07;
const CURLED = 1.3;
/** The points of a digit, a pair to each of its three lengths, its joints closed so far (in the hand's own space). */
function digit(side: 0 | 1, d: number, t: readonly number[]) {
  const wrist = (bones[side] ??= handBones(side));
  const rig = (rigs[side] ??= new HandRig(wrist, side));
  rig.drive({ grip: 0, point: 0, thumb: 0, fit: [t, t, t, t, t] });
  wrist.updateMatrixWorld(true);
  const chain = wrist.userData.digits[d] as THREE.Object3D[];
  const at = chain.map((b) =>
    new THREE.Vector3().setFromMatrixPosition(b.matrixWorld),
  );
  at.push(
    chain[2].localToWorld((chain[2].userData.tip as THREE.Vector3).clone()),
  );
  // (from the bones' axes to the hand's: as limbs.ts turns a hand)
  const turned = (p: THREE.Vector3) => p.set(-p.x, p.z, p.y + WRIST);
  return [1, 2, 3].map((i) => [
    turned(at[i - 1].clone().lerp(at[i], 0.5)),
    turned(at[i].clone()),
  ]);
}
/** A finger closed round what it meets: each joint goes on till the length it carries, or one beyond, touches. */
function closed(side: 0 | 1, d: number, touches: Touches, thick: number) {
  const t = [0, 0, 0];
  let free = 0;
  for (let s = 0; free < 3 && s <= CURLED; s += STEP) {
    const was = [...t];
    for (let j = free; j < 3; j++) t[j] = Math.min(s, j < 2 ? 1 : CURLED);
    const lengths = digit(side, d, t);
    for (let m = 2; m >= free; m--)
      if (lengths[m].some((p) => touches(p, thick))) {
        for (let j = free; j <= m; j++) t[j] = s ? was[j] : -0.1;
        free = m + 1;
      }
  }
  return t;
}
/** The thumb: as far round as it goes without being in anything. */
function thumb(side: 0 | 1, touches: Touches) {
  for (let t = 1; t > -0.25; t -= 0.1) {
    const all = [t, t, t];
    if (!digit(side, 4, all).some((l) => l.some((p) => touches(p, THICK))))
      return all;
  }
  return [0, 0, 0];
}

export class HandFit {
  private readonly work: Generator<"more" | "rest", void>;
  private done = false;
  private lie: Lie | null = null;
  private since = 0;
  /** How far each digit's joints are closed: index, middle, ring, little, thumb. */
  private readonly shut: number[][] = Array.from({ length: 5 }, () => [
    0.6, 0.6, 0.6,
  ]);

  /** root: what is drawn; rig: the player's own, which is left out. hand: theirs, as it takes hold. */
  constructor(
    root: THREE.Object3D,
    rig: THREE.Object3D,
    hand: THREE.Matrix4,
    side: 0 | 1,
    lies: NonNullable<Hold["lies"]>,
  ) {
    const at = palmOf(hand);
    const found =
      lies === true ? collect(root, rig, at) : { parts: [], bar: lies };
    this.work = this.look(found, at, hand.clone(), side);
  }

  private *look(
    { parts, bar }: { parts: Part[]; bar: (() => Bar) | null },
    at: THREE.Vector3,
    hand: THREE.Matrix4,
    side: 0 | 1,
  ): Generator<"more" | "rest", void> {
    let touches: Touches;
    if (bar) {
      const line = bar();
      const axis = line.b.clone().sub(line.a).normalize();
      const frame = () => {
        const { a, b } = bar();
        return new THREE.Matrix4().compose(
          a.clone().add(b).multiplyScalar(0.5),
          new THREE.Quaternion().setFromUnitVectors(
            UP,
            b.clone().sub(a).normalize(),
          ),
          ONE,
        );
      };
      const mid = new THREE.Line3(line.a, line.b).closestPointToPoint(
        at,
        true,
        new THREE.Vector3(),
      );
      const s = { q: mid.sub(at), bar: { axis, r: line.r } };
      const m = laid(s, hand, side).premultiply(
        new THREE.Matrix4().makeTranslation(at),
      );
      this.lie = { frame, rel: frame().invert().multiply(m), bar: true };
      const inv = m.clone().invert();
      const own = new THREE.Line3(
        line.a.clone().applyMatrix4(inv),
        line.b.clone().applyMatrix4(inv),
      );
      const near = new THREE.Vector3();
      touches = (p, r) =>
        own.closestPointToPoint(p, true, near).distanceTo(p) < line.r + r;
    } else {
      const faces = yield* gather(parts, at);
      if (!faces.length) return;
      yield "rest";
      const wrist = new THREE.Vector3(0, 0, WRIST).applyMatrix4(hand).sub(at);
      const s = spot(faces, hand, side, wrist);
      const rel = laid(s, hand, side);
      const inv = rel.clone().invert();
      const { part } = faces[0];
      const frame = () =>
        part.mesh.parent ? rigid(worldOf(part.mesh, part.local)) : null;
      this.lie = {
        frame,
        rel: rigid(part.world)
          .invert()
          .multiply(new THREE.Matrix4().makeTranslation(at))
          .multiply(rel),
        bar: !!s.bar,
      };
      // (the triangles the fingers can get to, in the hand's own space)
      const knuckles = new THREE.Vector3(0, 0, 0.02);
      const close = new THREE.Vector3();
      const own = faces
        .map(({ tri }) => {
          const t = tri.clone();
          for (const p of [t.a, t.b, t.c]) p.applyMatrix4(inv);
          return t;
        })
        .filter(
          (t) =>
            t.closestPointToPoint(knuckles, close).distanceTo(knuckles) < 0.12,
        );
      touches = (p, r) =>
        own.some((t) => t.closestPointToPoint(p, close).distanceTo(p) < r);
    }
    // One digit a frame.
    for (const d of FINGERS) {
      yield "rest";
      const thick = this.lie.bar ? PRESSED : THICK;
      this.shut[d] = closed(side, d, touches, thick);
      if (d === 1) this.shut[2] = this.shut[1];
    }
    yield "rest";
    // (round a bar the thumb goes the way it is drawn to: there is no room to try it in)
    this.shut[4] = this.lie.bar ? [1, 1, 1] : thumb(side, touches);
  }

  /** Once a frame while it holds: a little more of the looking, and the drawn fingers. */
  update(curl: Curl) {
    const end = performance.now() + BUDGET;
    while (!this.done) {
      const s = this.work.next();
      this.done = !!s.done;
      if (s.value === "rest" || performance.now() > end) break;
    }
    if (!this.lie) return;
    const [a, b, , d] = this.shut.map((j) => (j[0] + j[1] + j[2]) / 3);
    // (grip and thumb are what others are told: near enough)
    curl.fit = this.shut;
    curl.grip = (a + b + d) / 3;
    curl.point = 0;
    curl.thumb = this.lie.bar ? 2 : 0.4;
  }

  /** Where the hand is drawn, world, with their own at `hand`; null: where it would be without this. */
  at(hand: THREE.Matrix4): THREE.Matrix4 | null {
    const frame = this.lie?.frame();
    if (!frame) return null;
    const m = frame.multiply(this.lie!.rel);
    if (palmOf(m).distanceTo(palmOf(hand)) > FAR) return null;
    this.since ||= performance.now();
    const k = (performance.now() - this.since) / BLEND;
    if (k >= 1) return m;
    const [p, q, p1, q1, s] = [
      new THREE.Vector3(),
      new THREE.Quaternion(),
      new THREE.Vector3(),
      new THREE.Quaternion(),
      new THREE.Vector3(),
    ];
    hand.decompose(p, q, s);
    m.decompose(p1, q1, s);
    return m.compose(p.lerp(p1, k), q.slerp(q1, k), ONE);
  }
}
