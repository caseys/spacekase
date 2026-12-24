import { nums } from "./cfg";
import { add, conj, qRotate, qmul, type Quat, type Vec3 } from "../sim/vec";
import { anglesOf, partQ } from "../vessel/dock";

/** Where a thing is and how it stands: sums for putting the parts of a .craft file together. */
interface Pose {
  p: Vec3;
  q: Quat;
}
export const onto = (a: Pose, b: Pose): Pose => ({
  p: add(a.p, qRotate(a.q, b.p)),
  q: qmul(a.q, b.q),
});
export const back = (a: Pose): Pose => {
  const q = conj(a.q);
  return { p: qRotate(q, [-a.p[0], -a.p[1], -a.p[2]]), q };
};
export const poseOf = (s: {
  pos: Vec3;
  rot: number;
  pitch?: number;
  roll?: number;
}): Pose => ({ p: s.pos, q: partQ(s) });
const tidy = (x: number) => Math.round(x * 1e6) / 1e6 || 0;
/** As parts keep it. */
export const asPart = (
  a: Pose,
): { pos: Vec3; rot: number; pitch?: number; roll?: number } => {
  const g = anglesOf(a.q);
  const pitch = tidy(g.pitch);
  const roll = tidy(g.roll);
  return {
    pos: a.p.map(tidy) as Vec3,
    rot: tidy(g.rot),
    ...(pitch ? { pitch } : {}),
    ...(roll ? { roll } : {}),
  };
};
/** Quaternion of rotation about y alone, if that is all it is (radians), else null. */
export const yawOf = (q: Quat): number | null => {
  if (Math.abs(q[0]) > 0.15 || Math.abs(q[2]) > 0.15) return null;
  const a = 2 * Math.atan2(q[1], q[3]);
  return (
    ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI
  );
};

/** KSP's axes are left-handed: x is mirrored (as in convert.ts), which turns a rotation's y and z parts over. */
/**
 * A part's turn in KSP's file, in our axes. mir: KSP's own mirror of the part, flipped on some of its axes after the turn. Flipped
 * on one crosswise axis (a wheel, a lift fan, a Mk2 piece), it is drawn half a turn round its long axis instead: the same shape
 * for a part that is alike on both sides of the other crosswise plane, as those are. We never reflect a part.
 */
export const turned = (s: string | undefined, mir?: string): Quat => {
  const v = nums(s);
  const q: Quat = [v[0], -v[1], -v[2], v[3]];
  const n = Math.hypot(...q);
  if (!q.every(Number.isFinite) || n <= 1e-6) return [0, 0, 0, 1];
  const u: Quat = [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
  const f = nums(mir);
  const one = f.length === 3 && f[1] > 0 && f[0] < 0 !== f[2] < 0;
  return one ? qmul(u, [0, 1, 0, 0]) : u; // half a turn round its own y, in KSP's axes and ours alike
};
export const vec = (s: string | undefined): Vec3 => {
  const v = nums(s);
  return [v[0], v[1], v[2]].map((x) => (Number.isFinite(x) ? x : 0)) as Vec3;
};
/** In the file: its middle, and how it stands. */
interface Filed {
  pos: Vec3;
  q: Quat;
}
/** Where a plate of ours, own thick, lies against another, h thick: by their middles, just as the file has the two. */
export const beside = (
  other: Pose,
  h: number,
  own: number,
  was: Filed,
  me: Filed,
) => {
  const at = onto(back({ p: was.pos, q: was.q }), { p: me.pos, q: me.q });
  at.p[1] += h / 2;
  return asPart(
    onto(onto(other, at), { p: [0, -own / 2, 0], q: [0, 0, 0, 1] }),
  );
};
