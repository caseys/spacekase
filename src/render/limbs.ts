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

/** One arm to a hand (world; null: hanging). inv: into the chest; back: its turn undone. */
export function reach(
  dt: number,
  b: VrBody,
  s: 0 | 1,
  h: THREE.Matrix4 | null,
  curl: Curl | null,
  inv: THREE.Matrix4,
  back: THREE.Quaternion,
) {
  const arm = b.bones.arms[s];
  const { upper: A, fore: F, palm } = VrBody.SIZE;
  b.hand(s, curl ?? REST, dt || undefined);
  if (!h) {
    arm.top.scale.setScalar(1);
    arm.top.rotation.set(0, 0, s ? -0.12 : 0.12);
    arm.fore.rotation.set(-0.35, 0, 0);
    arm.hand.rotation.set(0, 0, 0);
    return;
  }
  // The wrist is behind the palm, along what the hand points at.
  const to = V(0, 0, 0.045 + palm)
    .applyMatrix4(h)
    .applyMatrix4(inv)
    .sub(arm.top.position);
  const far = Math.max(0.05, to.length());
  const long = Math.max(1, far / ((A + F) * 0.995)); // out of reach: they stretch
  const [a, f] = [A * long, F * long];
  const d = Math.max(Math.abs(a - f) + 1e-3, far);
  to.normalize();
  // The elbow: down, out and a little back.
  const out = V(s ? -0.5 : 0.5, -1, -0.5);
  out.addScaledVector(to, -out.dot(to)).normalize();
  const cos = Math.max(-1, Math.min(1, (a * a + d * d - f * f) / (2 * a * d)));
  const upper = to
    .clone()
    .multiplyScalar(cos)
    .addScaledVector(out, Math.sqrt(1 - cos * cos));
  const lower = to
    .clone()
    .multiplyScalar(d)
    .addScaledVector(upper, -a)
    .normalize();
  const x = new THREE.Vector3().crossVectors(to, out).normalize();
  const top = along(upper, x);
  const fore = along(lower, x);
  arm.top.scale.setScalar(long);
  arm.top.quaternion.copy(top);
  arm.fore.quaternion.copy(top.invert().multiply(fore));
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
  arm.hand.quaternion.copy(fore.invert().multiply(back).multiply(grip));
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
    for (const a of b.bones.arms) a.top.scale.setScalar(1);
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
      b.bones.arms[s].top.scale.setScalar(1);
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
