import { BODIES, starOf, type Body } from "./bodies";
import { elements } from "./kepler";
import { len, type Vec3 } from "./vec";

/**
 * clock.ts: time runs slower near a black hole. All there is to it is how far a ship's own clock has fallen behind home's
 * (FlightSave.behind): the simulation, the other ships and what runs aboard all keep home's time. Out of the hole's reach
 * it is settled: the player is told once, and it is zero again.
 */

/** How fast a clock goes that rides round b at this distance from its middle, home's being 1. By the hole's size, as its light is bent. */
export function clockRate(b: Body, r: number): number {
  const hole = starOf(b);
  if (!hole.hole) return 1;
  // At a world that goes round it, that world's distance is the ship's.
  let far = r;
  for (let c = b; c !== hole; c = BODIES[c.parent!]) far = c.orbit!.a;
  return Math.sqrt(Math.max(0.01, 1 - (1.5 * hole.radius) / far));
}
/** s that a ship's clock falls behind in dt, at r and v about b. */
export function lag(b: Body, r: Vec3, v: Vec3, dt: number): number {
  if (!starOf(b).hole) return 0;
  // Over a good part of a round, its mean distance counts, not where it happens to be.
  const el = dt > 60 ? elements(r, v, b.mu) : null;
  const far =
    el && el.e < 1 && dt > 0.6 * Math.sqrt(el.a ** 3 / b.mu) ? el.a : len(r);
  return dt * (1 - clockRate(b, far));
}
/** The same after dt, now at b; once out of the hole's reach that is told, and over. */
export function tick(
  behind: number,
  b: Body,
  r: Vec3,
  v: Vec3,
  dt: number,
  say: (text: string) => void,
): number {
  if (starOf(b).hole) return behind + lag(b, r, v, dt);
  if (behind >= 1)
    say(
      `Out of the black hole's reach. Less time has passed aboard than at home: ${inWords(behind)}`,
    );
  return 0;
}
/** Two units of it: 3 hours and 12 minutes. */
export const inWords = (s: number) => {
  const units: [number, string][] = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
    [1, "second"],
  ];
  const i = units.findIndex(([size]) => s >= size);
  return units
    .slice(i, i + 2)
    .map(([size, name], k) => [
      Math.floor((k ? s % units[i][0] : s) / size),
      name,
    ])
    .filter(([n]) => n)
    .map(([n, name]) => `${n} ${name}${n === 1 ? "" : "s"}`)
    .join(" and ");
};
