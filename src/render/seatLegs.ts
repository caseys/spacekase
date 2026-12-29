import { BODY } from "./crewModel";
import { isOpen, type Cabin } from "./openCabin";
import { VrBody } from "./vrBody";

/** At ease, and how far they can be drawn up: the thighs, then the knees, rad. */
const EASE = [-1.45, 1.35] as const;
const THIGHS = [-1.45, -1.6, -1.75, -1.9, -2.05, -2.2, -2.35];
const KNEES = [1.35, 1.6, 1.85, 2.1, 2.3];
/** Half a leg's thickness, and from the ankle to the toes and the sole, m. */
const THICK = 0.075;
const TOES = 0.17;
const SOLE = 0.08;
const had = new Map<string, readonly [number, number]>();

/**
 * How somebody sits in a cabin so that their legs stay inside its walls: as near to being at ease as there is room for.
 * x: their seat, across. y: where the middle of their back is along the cabin (they lie on it, their head to −Z).
 */
export function seatLegs(
  C: Cabin,
  x: number,
  y = C.eye[1] - BODY.front,
): readonly [number, number] {
  if (isOpen(C)) return EASE;
  const key = `${C.L} ${x} ${y.toFixed(2)}`;
  const was = had.get(key);
  if (was) return was;
  const { thigh, shin } = VrBody.SIZE;
  const hip = C.eye[2] + BODY.eye - BODY.hip;
  const wide = Math.abs(x) + 0.12;
  /** How far a point is through the wall, m. */
  const out = (up: number, ahead: number) =>
    Math.max(0, Math.hypot(wide, hip + up) + THICK - C.hullR(y + ahead));
  let best: readonly [number, number] = EASE;
  let least = Infinity;
  for (const t of THIGHS) {
    for (const k of KNEES) {
      const s = t + k;
      const knee = [Math.cos(t) * thigh, -Math.sin(t) * thigh];
      const foot = [
        knee[0] + Math.cos(s) * (shin + SOLE),
        knee[1] - Math.sin(s) * (shin + SOLE),
      ];
      const toes = [foot[0] + Math.sin(s) * TOES, foot[1] + Math.cos(s) * TOES];
      const through = [knee, foot, toes].reduce(
        (n, [z, a]) => n + out(z, a),
        0,
      );
      const cost =
        through * 100 + Math.abs(t - EASE[0]) + Math.abs(k - EASE[1]) * 0.5;
      if (cost < least) {
        least = cost;
        best = [t, k];
      }
    }
  }
  had.set(key, best);
  return best;
}
/** For somebody posed in a seat (crewModel.ts): their legs, and whether there is a wall right over their head. */
export const seated = (C: Cabin, x: number, y: number) => ({
  legs: seatLegs(C, x, y),
  low: !isOpen(C) && C.hullR(C.eye[1]) + C.eye[2] < 0.35,
});
/** How far behind the pilot's eyes the backs of those in the couches are, m. */
const BACK = 0.17;
/** Where the soles would be, lying straight, seat by seat: the pilot's first. */
export const seatsOf = (C: Cabin): [number, number, number][] =>
  C.seats.map((x) => [x, C.eye[1] - BACK, C.eye[2] + BODY.eye]);
/** The same for whoever we look out from, whose eyes are where the view is. s: their size. */
export const pilotAt = (
  C: Cabin,
  seat: number,
  s: number,
): [number, number, number] => [
  C.eye[0] + C.seats[seat],
  C.eye[1] - BODY.front * s,
  C.eye[2] + BODY.eye * s + (isOpen(C) && C.open !== "seat" ? 0.2 : 0),
];
