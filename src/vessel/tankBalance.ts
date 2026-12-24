import { partDef } from "./catalog";
import { orient, type CPart } from "./craft";
import type { Vec3 } from "../sim/vec";

/** How much a share leans on a tank's score: 1 + GAIN × score, at least nothing. */
export const GAIN = 2;
/** The nearest to the centre of mass that counts as a tank's reach, m. */
const REACH = 0.5;

/**
 * How much of what pushes on the ship is air: its force over that and the thrust (0 in space).
 * @public
 */
export const airPart = (air: number, thrust: number) =>
  air > 0 && thrust > 0 ? air / (air + thrust) : air > 0 ? 1 : 0;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lim = (x: number) => Math.max(-1, Math.min(1, x));
/** Where a tank's propellant lies (craft space). */
const at = (p: CPart): Vec3 => {
  const o = orient(p, [0, partDef(p.def).h / 2, 0]);
  return [p.pos[0] + o[0], p.pos[1] + o[1], p.pos[2] + o[2]];
};
/**
 * A score for each part, -1 to 1 (0 for any with no propellant in it; by part number): how soon the ship wants it emptied.
 * Sideways: the heavy side of the thrust line, the way from the line to the centre of mass (-F × τ / F²), as far as it is
 * off; nothing where the thrust goes through the centre of mass. In air: how far behind it (against the thrust) the tank sits.
 * `a` (airPart) blends them: (1 - a) of the first, a of the second. `loads` is thrustLoads() about `com`.
 * Pure: position, mass and force only.
 * @public
 */
export function tankScores(
  parts: readonly CPart[],
  tank: readonly number[],
  com: Vec3,
  loads: { F: Vec3; tau: Vec3 },
  a: number,
): number[] {
  const rel = parts.map((p, i) => {
    if (!(tank[i] > 0)) return null;
    const x = at(p);
    return [x[0] - com[0], x[1] - com[1], x[2] - com[2]] as Vec3;
  });
  const ext = Math.max(REACH, ...rel.map((r) => (r ? Math.hypot(...r) : 0)));
  const { F, tau } = loads;
  const f = Math.hypot(...F);
  const up: Vec3 = f > 1e-9 ? [F[0] / f, F[1] / f, F[2] / f] : [0, 1, 0];
  // The heavy side, from the thrust line to the centre of mass.
  const h: Vec3 =
    f > 1e-9
      ? [
          -(F[1] * tau[2] - F[2] * tau[1]) / (f * f),
          -(F[2] * tau[0] - F[0] * tau[2]) / (f * f),
          -(F[0] * tau[1] - F[1] * tau[0]) / (f * f),
        ]
      : [0, 0, 0];
  const off = Math.hypot(...h);
  const lean = off > 1e-6 ? Math.min(1, off / (0.2 * ext)) / off : 0;
  return rel.map((r) =>
    r
      ? (1 - a) * lim((dot(r, h) * lean) / ext) + a * lim(-dot(r, up) / ext)
      : 0,
  );
}
/** The shares of tanks that were `base` (adding up to one), leaned by their scores, and made to add up to one again. */
export function balanced(
  base: readonly number[],
  score: readonly number[],
): number[] {
  const w = base.map((b, i) => b * Math.max(0, 1 + GAIN * (score[i] ?? 0)));
  const sum = w.reduce((m, x) => m + x, 0);
  return sum > 0 ? w.map((x) => x / sum) : [...base];
}
