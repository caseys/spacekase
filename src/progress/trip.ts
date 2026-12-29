import { SELENE, TELLUS } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import {
  NEAR,
  apart as spotApart,
  type Place as Errand,
} from "../world/errands";
import { SAMPLES, type Job, type JobKind, type Sample } from "./jobs";

/**
 * What a ship has done since it last stood on Tellus. Kept with the ship, so it outlives a reload and goes back with it.
 * from: where it stood, turning with the planet. top: the furthest up it has been, m. ring: somebody was aboard in orbit. stood: somebody was
 * aboard on Selene. roll: where it has been on its own driven wheels since, turning with Selene. of: the ship
 * that was launched, if this is a piece of it.
 */
export interface Trip {
  off?: true;
  from?: Vec3;
  top: number;
  orbit?: true;
  ring?: true;
  stood?: true;
  roll?: Vec3;
  of?: string;
  jobs?: JobKind[];
  /** Been to another world, to Selene. */ away?: true;
  moon?: true;
  /** What was taken (at most SAMPLES): kept with the ship until it is at a base and paid. */ samples?: Sample[];
  /** The latest sample that was taken in to be paid: what the bottles still hold from before is not new. */ sampled?: number;
  /** kg of goods put aboard at the player's own pad. No more than this counts, so goods that came from another agency never pay. */ goods?: number;
  /** kg of ore it had aboard on another world's ground: the same for that. */ ore?: number;
}
/** These two lists, as one: the newest SAMPLES of them. */
export const joinSamples = (
  a: readonly Sample[] = [],
  b: readonly Sample[] = [],
): Sample[] =>
  [
    ...a,
    ...b.filter(
      (y) =>
        !a.some((x) => x.t === y.t && x.kind === y.kind && x.body === y.body),
    ),
  ].slice(-SAMPLES);
/** One ship is two from now on: each sample goes with the bottle it is in, and what was taken on foot with the ship that is flown. */
export function apartTrips(
  trip: Trip | undefined,
  holds: (m: Sample) => boolean,
): { mine?: Trip; other?: Trip } {
  if (!trip?.samples?.length)
    return { mine: trip, other: trip && structuredClone(trip) };
  const { samples, ...x } = trip;
  const theirs = samples.filter(holds);
  const ours = samples.filter((m) => !holds(m));
  const sampled = Math.max(x.sampled ?? -1, ...samples.map((m) => m.t));
  return {
    mine: { ...x, sampled, ...(ours.length && { samples: ours }) },
    other: structuredClone({
      ...x,
      sampled,
      ...(theirs.length && { samples: theirs }),
    }),
  };
}
/** Two ships are one from now on. */
export const together = (
  a: Trip | undefined,
  b: Trip | undefined,
): Trip | undefined =>
  a && b
    ? {
        ...b,
        ...a,
        top: Math.max(a.top, b.top),
        ...(a.orbit || b.orbit ? { orbit: true as const } : {}),
        ...(a.ring || b.ring ? { ring: true as const } : {}),
        ...(a.stood || b.stood ? { stood: true as const } : {}),
        jobs: [...new Set([...(a.jobs ?? []), ...(b.jobs ?? [])])],
        ...(a.away || b.away ? { away: true as const } : {}),
        ...(a.moon || b.moon ? { moon: true as const } : {}),
        ...(a.samples || b.samples
          ? { samples: joinSamples(a.samples, b.samples) }
          : {}),
        ...(a.sampled !== undefined || b.sampled !== undefined
          ? { sampled: Math.max(a.sampled ?? -1, b.sampled ?? -1) }
          : {}),
        ...(a.goods || b.goods
          ? { goods: (a.goods ?? 0) + (b.goods ?? 0) }
          : {}),
        ...(a.ore || b.ore ? { ore: (a.ore ?? 0) + (b.ore ?? 0) } : {}),
      }
    : (a ?? b);

/** Does this sample answer this job? */
export function answers(
  j: Job,
  m: Sample,
  from: (m: Sample) => number,
): boolean {
  const here = m.body === TELLUS.id;
  switch (j.kind) {
    case "air":
      return (
        m.kind === "air" &&
        here &&
        m.h >= j.km * 1000 &&
        m.h <= (j.to ?? j.km) * 1000
      );
    case "soil":
    case "sea":
      return m.kind === j.kind && here && from(m) <= NEAR;
    case "dust":
      return m.kind === "dust" && here;
    case "far":
      return m.kind === "soil" && m.body === (j.body ?? SELENE.id);
  }
  return false;
}
/** A job was paid: the sample it was paid for, and as much of the goods as it asked for, don't count again. */
export function used(x: Trip, j: Job, at: Errand | null) {
  const m = x.samples?.find((m) =>
    answers(j, m, (m) =>
      at?.body === m.body ? spotApart(at.body, at.dir, m.dir) : Infinity,
    ),
  );
  if (m) {
    x.sampled = Math.max(x.sampled ?? -1, m.t);
    x.samples = x.samples!.filter((y) => y !== m);
    if (!x.samples.length) delete x.samples;
  }
  if ((j.kind === "haul" || j.kind === "supply") && x.goods) {
    x.goods -= j.kg ?? 0;
    if (x.goods <= 0) delete x.goods;
  }
}
/** What of a trip stays when it ends on the ground: samples until it is at a base (they are taken in then), and what was put aboard. */
export function kept(x: Trip, base: boolean): Partial<Trip> {
  const last = Math.max(
    x.sampled ?? -1,
    ...(base ? (x.samples ?? []).map((m) => m.t) : []),
  );
  return {
    ...(!base && x.samples?.length ? { samples: x.samples } : {}),
    ...(last >= 0 ? { sampled: last } : {}),
    ...(x.goods ? { goods: x.goods } : {}),
  };
}

/** What a lab somewhere is done with is as good as home, for what comes from farther off than Tellus. */
const IN_LAB = new Set(["far", "dust"]);
/** Has this trip's sample for the job been worked on? Then all it has of that kind from there is used up: one landing, one job. */
export function fromLab(
  x: Trip,
  j: Job,
  studied: (m: Sample) => boolean,
): boolean {
  if (!IN_LAB.has(j.kind)) return false;
  const m = x.samples?.find((m) => answers(j, m, () => Infinity) && studied(m));
  if (!m) return false;
  const same = (y: Sample) => y.kind === m.kind && y.body === m.body;
  x.sampled = Math.max(
    x.sampled ?? -1,
    ...x.samples!.filter(same).map((y) => y.t),
  );
  x.samples = x.samples!.filter((y) => !same(y));
  if (!x.samples.length) delete x.samples;
  return true;
}
