/**
 * A head and two hands as they are held in a headset, small enough to tell others many times a second: all of it from
 * the chest of one's own body, so that it fits whichever way theirs is turned. One's own is taken down here (record),
 * put into 44 characters (toTell), and put on somebody else's astronaut (heardLimbs, wearLimbs).
 */
import * as THREE from "three/webgpu";
import type { CrewModel } from "./crewModel";
import type { Curl } from "./handRig";
import { VrBody } from "./vrBody";

/** The fingers of a hand nobody knows about. */
const REST: Curl = { grip: 0.3, point: 0, thumb: 0.4 };
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Turned so that a limb, which hangs along its own −Y, goes along `to`, its elbow's axis along x. */
const along = (to: THREE.Vector3, x: THREE.Vector3) => {
  const y = to.clone().negate();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)),
  );
};
/** A head looks along its own +Z, a camera along its −Z. */
const ABOUT = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI);

/** The most a forearm rolls along itself either way, rad, as the two bones in it let a wrist turn: the wrist keeps the rest. */
const ROLL = 1.6;
/** How much the chest's own way for an elbow (down, out and back) counts, against a forearm in line with the hand. */
const CHEST = 0.3;
/**
 * Which way round the line from shoulder to wrist the elbow goes: of so many tried, the one that costs least. What a watch
 * on the forearm is turned off the back of the hand by (the wrist bent up or down), the wrist bent at all, the forearm
 * rolled past what it turns easily, the elbow off where the hand would have it, and far from where it was a moment ago.
 */
const WAYS = 32;
const COST = {
  tilt: 2,
  bent: 1,
  roll: 0.6,
  easy: 0.7,
  hand: 0.4,
  was: 0.6,
} as const;
/** In a seat the elbow has its own place to rest (down, a little back, barely out) and the wrist may bend: what `hand` pulls
 * to is that place. */
const SEAT = { ...COST, tilt: 0.5, bent: 0.5, hand: 1.2 };
/** Seated, what is added to `tilt` for the left arm as the back of the hand faces the eyes: the watch is being read. */
const READ = 1.5;
/** What an elbow or the middle of a forearm is charged for being where it should not (through a wall; the elbow across the
 * body's middle or far over its shoulder): the whole of it from DEEP metres in. Dearer than all the rest. */
const BARRED = 6;
const DEEP = 0.1;
const barred = (depth: number) =>
  BARRED * Math.max(0, Math.min(1, depth / DEEP));
/** How far above the shoulder an elbow may rise before that counts. */
const OVER = 0.05;
const point = new THREE.Vector3();
/** What holds for the arms of one's own body and no other's. */
export interface Own {
  /** Out of the chest, into the world. */
  chest: THREE.Matrix4;
  /** They sit, their eyes there in the chest. */
  seat?: THREE.Vector3;
  /** How many metres a point (world; it is used up) is outside the cabin they are in. */
  room?: (p: THREE.Vector3) => number;
}
/** How much of its reach an arm has out before it gives: past that the elbow straightens ever more slowly, and the sleeves
 * lengthen instead, so that an elbow always shows. */
const SOFT = 0.9;
/** A grown-up's upper arm and forearm (shoulder to elbow, elbow to wrist), against how high their eyes are when they stand. */
const UPPER = 0.199;
const FORE = 0.156;
/** How high the eyes of a grown-up are, for whoever is not measured, m. */
export const GROWN = 1.6;

/** Where a grown-up's shoulder is from their eyes, against how high those are when they stand: out to the side, below, back. */
const SHOULDER = V(0.112, -0.156, -0.05);
/** The most further the body's shoulder is taken to be than theirs, in its chest's measure (afloat, it trails the head). */
const ASIDE = 0.15;

/**
 * The upper arm and forearm of someone whose eyes are so high when they stand, in the measure of a body of size k: as long
 * as theirs, and as much longer as the body's shoulder (left, in the chest) is further from its eyes (in the chest) than
 * theirs is, so that what they reach it reaches about as bent as they do. Never shorter than the body's own.
 */
export function armsOf(
  eye: number,
  k: number,
  eyes: THREE.Vector3,
  shoulder: THREE.Vector3,
): [number, number] {
  const theirs = SHOULDER.clone()
    .multiplyScalar(eye / k)
    .add(eyes);
  const long =
    ((UPPER + FORE) * eye) / k + Math.min(ASIDE, theirs.distanceTo(shoulder));
  const { upper, fore } = VrBody.SIZE;
  const part = (x: number) => (long * x) / (UPPER + FORE);
  return [Math.max(upper, part(UPPER)), Math.max(fore, part(FORE))];
}
/** An arm no longer reached with: back to how it was made, for whatever turns it otherwise. */
export function letArm(b: VrBody, s: 0 | 1) {
  const { top, fore, hand, roll, cuff } = b.bones.arms[s];
  for (const o of [top, fore, hand]) o.matrixAutoUpdate = true;
  top.scale.setScalar(1);
  for (const r of roll) r.quaternion.identity();
  cuff.scale.setScalar(1);
  delete top.userData.elbow;
}

/**
 * One arm to a hand (world; null: hanging). inv: into the chest; back: its turn undone. arm: how long the upper arm and the
 * forearm are, in the chest's measure (armsOf); by default the body's own. The sleeves are lengthened for that, not widened,
 * and the glove and its cuff keep their size.
 */
export function reach(
  dt: number,
  b: VrBody,
  s: 0 | 1,
  h: THREE.Matrix4 | null,
  curl: Curl | null,
  inv: THREE.Matrix4,
  back: THREE.Quaternion,
  arm: readonly [number, number] = [VrBody.SIZE.upper, VrBody.SIZE.fore],
  own?: Own,
) {
  const bones = b.bones.arms[s];
  const { upper: A0, fore: F0, palm } = VrBody.SIZE;
  b.hand(s, curl ?? REST, dt || undefined);
  if (!h) {
    letArm(b, s);
    bones.top.rotation.set(0, 0, s ? -0.12 : 0.12);
    bones.fore.rotation.set(-0.35, 0, 0);
    bones.hand.rotation.set(0, 0, 0);
    return;
  }
  // The fingers along what it points at, the thumb up.
  const [rx, ry, rz] = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  h.extractBasis(rx, ry, rz);
  const grip = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      rx.normalize().negate(),
      rz.normalize(),
      ry.normalize(),
    ),
  );
  const hand = back.clone().multiply(grip);
  // The wrist is behind the palm, along what the hand points at.
  const shoulder = bones.top.position;
  const wrist = V(0, 0, 0.045 + palm)
    .applyMatrix4(h)
    .applyMatrix4(inv);
  const to = wrist.clone().sub(shoulder);
  const far = Math.max(0.05, to.length());
  // Short of SOFT of its reach it bends as it must; past that it straightens only slowly, and is lengthened for the rest.
  const [A, F] = arm;
  const L = A + F;
  const give = SOFT * L;
  const bent =
    far <= give
      ? far
      : give + (L - give) * (1 - Math.exp(-(far - give) / (L - give)));
  const long = far / bent;
  const [a, f] = [A * long, F * long];
  const d = Math.max(Math.abs(a - f) + 1e-3, far);
  to.normalize();
  // The elbow: where the forearm would be in line with the hand, a straight wrist, as near as the arm lets it be; a little
  // down, out and back as well, for where the hand says nothing of that (it points along the arm).
  const flat = (v: THREE.Vector3) => v.addScaledVector(to, -v.dot(to));
  const chest = flat(V(s ? -0.5 : 0.5, -1, -0.5).normalize());
  const fingers = V(0, -1, 0).applyQuaternion(hand);
  let out = flat(wrist.clone().addScaledVector(fingers, -f).sub(shoulder));
  out.addScaledVector(chest, CHEST * f);
  // (not made a unit long: its pull fades as the arm comes to point along it)
  const seat = own?.seat;
  const rest = seat && flat(V(s ? -0.2 : 0.2, -1, -0.35).normalize());
  if (rest) out = rest.clone();
  if (out.lengthSq() < 1e-6) out = chest;
  if (out.lengthSq() < 1e-8) out = flat(V(s ? -1 : 1, 0, 0));
  out.normalize();
  const cos = Math.max(-1, Math.min(1, (a * a + d * d - f * f) / (2 * a * d)));
  /** The arm with its elbow that way, and how far the hand is turned about the forearm from how that lies. */
  const lie = (way: THREE.Vector3) => {
    const upper = to
      .clone()
      .multiplyScalar(cos)
      .addScaledVector(way, Math.sqrt(1 - cos * cos));
    const lower = to
      .clone()
      .multiplyScalar(d)
      .addScaledVector(upper, -a)
      .normalize();
    const x = new THREE.Vector3().crossVectors(to, way).normalize();
    const fore = along(lower, x);
    const q = fore.clone().invert().multiply(hand);
    const twist = 2 * Math.atan2(q.w < 0 ? -q.y : q.y, Math.abs(q.w));
    return { upper, lower, top: along(upper, x), fore, twist };
  };
  // Round the line from the shoulder to the wrist, from the way the hand would have it.
  const side = new THREE.Vector3().crossVectors(to, out);
  const was = (bones.top.userData.elbow as THREE.Vector3 | undefined) ?? out;
  const across = V(1, 0, 0).applyQuaternion(hand);
  const weigh = seat ? SEAT : COST;
  // (the back of the left hand is along its own +x)
  const read =
    seat && !s
      ? Math.max(0, across.dot(seat.clone().sub(wrist).normalize()))
      : 0;
  const tilt = weigh.tilt + READ * read;
  const pull = rest ?? out;
  /** What the arm so laid is charged for where its elbow and forearm are. */
  const astray = ({ upper, lower }: ReturnType<typeof lie>) => {
    if (!own) return 0;
    point.copy(shoulder).addScaledVector(upper, a);
    const body = Math.max((s ? 1 : -1) * point.x, point.y - shoulder.y - OVER);
    const { chest, room } = own;
    if (!room) return barred(body);
    const elbow = barred(Math.max(body, room(point.applyMatrix4(chest))));
    point
      .copy(shoulder)
      .addScaledVector(upper, a)
      .addScaledVector(lower, f / 2);
    return elbow + barred(room(point.applyMatrix4(chest)));
  };
  const cost = (way: THREE.Vector3, l: ReturnType<typeof lie>) =>
    astray(l) +
    tilt * Math.abs(across.dot(l.lower)) +
    weigh.bent * (1 - fingers.dot(l.lower)) +
    weigh.roll * Math.max(0, Math.abs(l.twist) - weigh.easy) +
    weigh.hand * (1 - way.dot(pull)) +
    weigh.was * (1 - way.dot(was));
  let best = { way: out, lies: lie(out), cost: Infinity };
  best.cost = cost(out, best.lies);
  for (let k = 0; k < WAYS; k++) {
    const t = (2 * Math.PI * k) / WAYS;
    const way = out
      .clone()
      .multiplyScalar(Math.cos(t))
      .addScaledVector(side, Math.sin(t));
    const l = lie(way);
    const c = cost(way, l);
    if (c < best.cost) best = { way, lies: l, cost: c };
  }
  // (and halfway to those beside it)
  for (const t of [-Math.PI / WAYS, Math.PI / WAYS]) {
    const way = best.way.clone().applyAxisAngle(to, t);
    const l = lie(way);
    const c = cost(way, l);
    if (c < best.cost) best = { way, lies: l, cost: c };
  }
  bones.top.userData.elbow = best.way;
  const lies = best.lies;
  const { upper, lower, top, fore } = lies;
  // The forearm rolls along its length, none of it at the elbow and all of it by the wrist (its roll bones): what is
  // strapped there turns as the wrist does. The wrist keeps only what is past what a forearm turns.
  const roll = Math.max(-ROLL, Math.min(ROLL, lies.twist));
  bones.roll.forEach((r, i, all) =>
    r.quaternion.setFromAxisAngle(V(0, 1, 0), (roll * (i + 1)) / all.length),
  );
  bones.cuff.scale.y = F0 / f;
  // Each bone lengthened along itself alone (the chest's measure, from the chest), so its children are set as wanted.
  const elbow = shoulder.clone().addScaledVector(upper, a);
  const at = elbow.clone().addScaledVector(lower, f);
  const T = new THREE.Matrix4().compose(shoulder, top, V(1, a / A0, 1));
  const E = new THREE.Matrix4().compose(elbow, fore, V(1, f / F0, 1));
  const W = new THREE.Matrix4().compose(at, hand, V(1, 1, 1));
  for (const o of [bones.top, bones.fore, bones.hand]) {
    o.matrixAutoUpdate = false;
    o.matrixWorldNeedsUpdate = true;
  }
  bones.top.matrix.copy(T);
  bones.fore.matrix.copy(T).invert().multiply(E);
  bones.hand.matrix.copy(E).invert().multiply(W);
  // (their turns too, for whatever eases from them once the arm is let go)
  bones.top.quaternion.copy(top);
  bones.fore.quaternion.copy(top.clone().invert().multiply(fore));
  bones.hand.quaternion.copy(fore.clone().invert().multiply(hand));
}

interface Hand {
  p: THREE.Vector3;
  q: THREE.Quaternion;
  c: Curl;
}
interface Limbs {
  head: THREE.Quaternion;
  hands: (Hand | null)[];
}

// ---- One's own --------------------------------------------------------------------------------------------------
/** ms after which what was last held no longer counts. */
const FRESH = 600;
let own: (Limbs & { id: string; at: number }) | null = null;

/** What one holds now, from the body it was just put on. */
export function record(
  id: string,
  torso: THREE.Object3D,
  hands: (THREE.Matrix4 | null)[],
  curls: (Curl | null)[],
  look: THREE.Quaternion,
) {
  torso.updateWorldMatrix(true, false);
  const inv = torso.matrixWorld.clone().invert();
  const back = torso.getWorldQuaternion(new THREE.Quaternion()).invert();
  own = {
    id,
    at: performance.now(),
    head: back.clone().multiply(look).multiply(ABOUT),
    hands: [0, 1].map((i) => {
      const h = hands[i];
      if (!h) return null;
      const p = new THREE.Vector3().setFromMatrixPosition(h).applyMatrix4(inv);
      const q = back
        .clone()
        .multiply(new THREE.Quaternion().setFromRotationMatrix(h));
      return { p, q, c: curls[i] ?? REST };
    }),
  };
}

// A byte of which hands there are, the head's turn (4), and for each hand where (3×2), turned (4) and its fingers (3).
const HAND = 13;
/** What `id`, one's own, holds now, to be told. undefined: no headset has it. */
export function toTell(id: string): string | undefined {
  if (own?.id !== id || performance.now() - own.at > FRESH) return;
  const n = own.hands.filter(Boolean).length;
  const d = new DataView(new ArrayBuffer(5 + n * HAND));
  let o = 1;
  const byte = (x: number) =>
    d.setInt8(o++, Math.round(Math.max(-1, Math.min(1, x)) * 127));
  d.setUint8(0, (own.hands[0] ? 1 : 0) | (own.hands[1] ? 2 : 0));
  own.head.toArray().forEach(byte);
  for (const h of own.hands) {
    if (!h) continue;
    for (const x of h.p.toArray()) {
      d.setInt16(o, Math.max(-32000, Math.min(32000, Math.round(x * 1000))));
      o += 2;
    }
    h.q.toArray().forEach(byte);
    for (const c of [h.c.grip, h.c.point, h.c.thumb])
      d.setUint8(o++, Math.round(Math.max(0, Math.min(2.5, c)) * 100));
  }
  return btoa(String.fromCharCode(...new Uint8Array(d.buffer)));
}

// ---- Theirs -----------------------------------------------------------------------------------------------------
/** code: from them, not to be trusted. */
function read(code: unknown): Limbs | null {
  if (typeof code !== "string" || code.length > 60) return null;
  let raw: string;
  try {
    raw = atob(code);
  } catch {
    return null;
  }
  const d = new DataView(Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer);
  const has = d.byteLength ? d.getUint8(0) : 0;
  if (d.byteLength !== 5 + ((has & 1) + ((has >> 1) & 1)) * HAND) return null;
  let o = 1;
  const quat = () => {
    const q = new THREE.Quaternion(
      ...[0, 1, 2, 3].map(() => d.getInt8(o++) / 127),
    );
    return q.normalize();
  };
  const head = quat();
  const hands = [1, 2].map((bit): Hand | null => {
    if (!(has & bit)) return null;
    const at = [0, 2, 4].map((k) => d.getInt16(o + k) / 1000);
    o += 6;
    const q = quat();
    const [grip, point, thumb] = [0, 1, 2].map(() => d.getUint8(o++) / 100);
    return { p: V(at[0], at[1], at[2]), q, c: { grip, point, thumb } };
  });
  return { head, hands };
}

interface Theirs {
  to: Limbs;
  shown: Limbs;
  at: number;
}
const theirs = new Map<string, Theirs>();
const copy = (l: Limbs): Limbs => ({
  head: l.head.clone(),
  hands: l.hands.map(
    (h) => h && { p: h.p.clone(), q: h.q.clone(), c: { ...h.c } },
  ),
});
/** Told of `id`, as they are called here. */
export function heardLimbs(id: string, code: unknown) {
  const to = read(code);
  if (!to) return;
  const was = theirs.get(id);
  theirs.set(id, {
    to,
    shown: was?.shown ?? copy(to),
    at: performance.now(),
  });
}

/** Each frame, after the body was posed: their head and arms as they hold them, if they have told of late. */
export function wearLimbs(id: string, m: CrewModel, dt: number) {
  const t = theirs.get(id);
  if (!t) return;
  const b = m.suit;
  if (performance.now() - t.at > FRESH) {
    theirs.delete(id);
    for (const s of [0, 1] as const) letArm(b, s);
    return;
  }
  const f = 1 - Math.exp(-dt * 18);
  const { to, shown } = t;
  shown.head.slerp(to.head, f);
  m.head.quaternion.copy(shown.head);
  m.group.updateWorldMatrix(true, true);
  const chest = b.bones.torso.matrixWorld;
  const turn = b.bones.torso.getWorldQuaternion(new THREE.Quaternion());
  const inv = chest.clone().invert();
  const back = turn.clone().invert();
  for (const s of [0, 1] as const) {
    const next = to.hands[s];
    if (!next) {
      shown.hands[s] = null;
      letArm(b, s);
      continue;
    }
    const h = (shown.hands[s] ??= copy(to).hands[s]!);
    h.p.lerp(next.p, f);
    h.q.slerp(next.q, f);
    h.c = next.c;
    const world = new THREE.Matrix4().compose(
      h.p.clone().applyMatrix4(chest),
      turn.clone().multiply(h.q),
      V(1, 1, 1),
    );
    reach(0, b, s, world, h.c, inv, back);
  }
}
