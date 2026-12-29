import { RCS_POD } from "../config";
import { partDef, type PartDef } from "../vessel/catalog";
import { PROPELLANTS } from "../vessel/propellants";
import { tanksOf } from "../vessel/tanks";
import type { Compiled } from "../vessel/craft";
import { difficulty } from "./difficulty";
import { FUMES } from "./limits";
import { density, type Body, type Level } from "./bodies";
import { HOME_AIR } from "../vessel/curve";
import { len, type Vec3 } from "./vec";

/**
 * What goes up: a tank struck hard with propellant in it bursts, an empty one only
 * crumples; a ship that goes up takes all it has aboard with it, and the blast reaches what is near.
 */

/**
 * It bursts: the part struck holds propellant and is hit harder than what sheds its parts (difficulty.ts, Steps). Not to be taken
 * for the field `bursts` of a part, how hard what is in it goes off: that has a say here only at 0, never.
 */
export function bursts(
  def: Compiled,
  prop: readonly number[],
  part: number,
  speed: number,
  safe: number,
  at?: Level,
) {
  if (part < 0 || speed <= safe * difficulty(at).steps.sheds) return false;
  const p = def.parts[part];
  const d = partDef(p.def);
  return d.prop > 0 && d.bursts !== 0 && (prop[p.pool] ?? 0) > FUMES;
}
/** Cracked, not burst: a tank with something in it, hit harder than what only dents it. It vents until somebody mends it. */
export function cracks(
  def: Compiled,
  prop: readonly number[],
  part: number,
  speed: number,
  safe: number,
) {
  if (part < 0 || speed <= safe * difficulty().steps.bends) return false;
  const p = def.parts[part];
  return (
    partDef(p.def).prop > 0 &&
    partDef(p.def).kind !== "solid" &&
    (prop[p.pool] ?? 0) > FUMES
  );
}
/** kg/s out of a hole in a tank of this capacity, and N of push for each kg/s of it. */
export const leakRate = (cap: number) => Math.max(3, Math.min(60, cap * 0.008));
export const LEAK_PUSH = 120;
/** So much of a propellant, as kg of Kerolox when it goes off. */
export const blows = (fuel: string | undefined, kg = 0) =>
  kg * (PROPELLANTS[fuel ?? ""]?.blows ?? 0);
/** Times what these tanks share goes off by their parts' field `bursts`: each by its share of the room there is (kg), those that have come off (gone) left out. */
function factorOf(
  tanks: readonly number[],
  def: Compiled,
  gone: readonly number[],
  kg: (i: number) => number,
) {
  const of = (i: number) => partDef(def.parts[i].def);
  if (tanks.every((i) => of(i).bursts === undefined)) return 1;
  let [room, weighed] = [0, 0];
  for (const i of tanks) {
    if (gone.includes(i)) continue;
    room += kg(i);
    weighed += kg(i) * (of(i).bursts ?? 1);
  }
  return room > 0 ? weighed / room : 1;
}
/**
 * What there is to go off in these segments (`has`) of a ship, as kg of Kerolox: by the kind of propellant, and what its parts
 * say: times so much (`bursts`), and so many kg more (`explosive`). gone: parts that have come off.
 * mono: kg of thruster fuel aboard, which all that hold it share, a capsule too.
 */
export function charge(
  def: Compiled,
  prop: readonly number[],
  has: (seg: number) => boolean,
  gone: readonly number[] = [],
  mono = 0,
) {
  let kg = 0;
  const of = (i: number) => partDef(def.parts[i].def);
  def.pools.forEach((p, i) => {
    if (!has(p.seg)) return;
    const f = factorOf(tanksOf(def, i), def, gone, (k) => of(k).prop);
    kg += blows(p.fuel, prop[i]) * f;
  });
  def.parts.forEach((p, i) => {
    const d = of(i);
    if (has(p.seg) && !gone.includes(i) && d.bursts !== 0)
      kg += d.explosive ?? 0;
  });
  if (!mono) return kg;
  const on = def.parts.flatMap((p, i) => (has(p.seg) ? [i] : []));
  const room = (i: number) =>
    (of(i).mono ?? 0) + (RCS_POD[def.parts[i].def]?.prop ?? 0);
  return kg + mono * factorOf(on, def, gone, room);
}
/** J of a blow that do as much around it as a kg of Kerolox. */
const WORTH = 4.5e6;
/** What a blast pushes with, as kg of Kerolox: what goes off, and the blow that set it off (m kg at so many m/s). */
export const pushes = (charge: number, m = 0, speed = 0) =>
  charge + (m * speed * speed) / 2 / WORTH;

/** How thick the air is there, beside Tellus's at the sea (0: none). r: from the middle of the world. */
export const airAt = (b: Body, r: Vec3) =>
  density(b, len(r) - b.radius) / HOME_AIR;
/** The pressure of a blast's front z m from a kg of Kerolox, bar. With no air there is no wave: only the gas itself, close by. */
const front = (z: number, air: number) => {
  const p = Math.cbrt(air);
  return (0.84 * p * p) / z + (2.7 * p) / (z * z) + 7 / z ** 3;
};
/** What a blast does as far out as its front is still so strong: said as m from a kg of Kerolox in Tellus's air. */
export const WAVE = { harm: 2.5, throws: 3.2, trees: 8, grass: 30, heard: 320 };
/** m out to which a blast of so many kg does that. */
export function carries(kg: number, what: keyof typeof WAVE, air: number) {
  if (!(kg > 0)) return 0;
  const least = front(WAVE[what], 1);
  // (it only ever falls with distance)
  let [near, far] = [0.01, 1000];
  for (let i = 0; i < 30; i++) {
    const z = Math.sqrt(near * far);
    if (front(z, air) > least) near = z;
    else far = z;
  }
  return near * Math.cbrt(kg);
}
/** m a blast of so many kg reaches to do harm. */
export const reach = (kg: number, air: number) =>
  kg > FUMES ? carries(kg, "harm", air) : 0;
/** m/s of its blow at d m, by how it falls off with distance alone. R: its reach. */
export const falloff = (kg: number, d: number, R: number) =>
  d >= R ? 0 : Math.min(30, 1.2 * Math.cbrt(kg)) * (1 - Math.max(0, d) / R);
/** m/s: how hard it hits at d m from it, as a blow of that speed. Only close in does it wreck: further out it pushes and dents. R: its reach. */
export const blastSpeed = (kg: number, d: number, R: number) => {
  const v = falloff(kg, d, R);
  return d < R * CLOSE ? v : Math.min(v, FAR);
};
/** Share of the reach that counts as close in, and the hardest blow further out: under what bursts a tank. */
const CLOSE = 0.2;
export const FAR = 5.8;
/** m/s it throws a ship of m kg: a light one further. */
export const thrown = (speed: number, m: number) =>
  speed * Math.min(1, Math.sqrt(3000 / m));

/** s after it comes off before a piece with something in it to go off does: far enough to be seen leaving. */
export const FUSE = 0.6;
/** kg at most that one goes up with: a little fire beside a ship's own, and a push that dents, not wrecks. */
export const LITTLE = 800;
/**
 * What of a part that comes off can go off, kg of Kerolox: the propellant in it (`prop`, by `blows`), the thruster fuel in it (`mono`, kg: a tank's
 * and a thruster pod's own, as the ship's one sum has them, massItems.ts), a battery's charge (which
 * is enough by itself), and what its part says (`explosive`). A capsule's never does unless its part says so. Its field `bursts`
 * is a factor on the propellant and thruster fuel, and 0 is never, whatever it holds.
 */
export const volatile = (d: PartDef, prop: number, mono: number) =>
  d.explosive === 0 || d.bursts === 0 || (d.kind === "pod" && !d.explosive)
    ? 0
    : (d.explosive ?? 0) +
      prop * (d.bursts ?? 1) +
      mono * (d.bursts ?? 1) +
      (d.power?.store && !d.power.source ? FUMES + 10 : 0);
