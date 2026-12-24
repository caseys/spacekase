/**
 * Seas and air that do harm, as data and as plain sums. A world says how bad (harm: 1 is one the game's own numbers below are
 * made for) and what kind; nothing here moves anything, so it is the same on every thread. Where a world says nothing there is
 * no hazard and none of this runs.
 */
import { density, type Body } from "./bodies";
import type { Hazard } from "./hazardKinds";

/** s in the sea that take a part to its first break at harm 1; it dissolves at twice that. */
export const SEA_PART_S = 120;
/** s in thick air that take a part to its first break at harm 1. */
export const AIR_PART_S = 600;
/** s in the sea, and in thick air, that take a suit past what it can stand at harm 1. */
export const SUIT_SEA_S = 90;
export const SUIT_AIR_S = 300;
/** s for a suit that is out of it to be as good as new. */
export const MENDS_S = 600;
/** How much of what a suit can stand has been used, when it is said (0 to 1 is the whole). */
export const WARN = [0.5, 0.8];
/** K that thick hot air at harm 1 is over a cold day (limits.ts has what it does to a skin). */
export const HOT_K = 400;
/** How much hotter than a cold day the air is here: only a hot hazard is. */
export const hotter = ({
  body,
  altitude,
}: {
  body: Body;
  altitude: number;
}) => {
  const h = body.atmosphere?.hazard;
  return h?.kind === "hot" ? h.harm * thickness(body, altitude) * HOT_K : 0;
};

/** What a hazard does to a hull. Toxic things do no harm to metal. */
export const eatsHulls = (h: Hazard) => h.kind !== "toxic";
/** Share of a part's life used each second, in the sea or in air as thick as at the ground (1). */
export const partRate = (h: Hazard, sea: boolean) =>
  eatsHulls(h) ? h.harm / (sea ? SEA_PART_S : AIR_PART_S) : 0;

/** How thick its air is here next to the ground's, 0 to 1. */
export const thickness = (B: Body, alt: number) =>
  B.atmosphere
    ? Math.min(1, Math.max(0, density(B, alt) / B.atmosphere.seaLevelDensity))
    : 0;

/** Where someone is, as far as hazards go. swim: in the sea. */
export interface Place {
  body: Body;
  alt: number;
  swim: boolean;
}
/** Share of a suit used each second, and which does most of it: where, and what it is (undefined with no rate). */
export function suitRate(p: Place): {
  rate: number;
  where: "sea" | "air";
  h?: Hazard;
} {
  const sea = p.swim ? p.body.sea?.hazard : undefined;
  const air = p.body.atmosphere?.hazard;
  const s = sea ? sea.harm / SUIT_SEA_S : 0;
  const a = air ? (air.harm * thickness(p.body, p.alt)) / SUIT_AIR_S : 0;
  const by = s >= a;
  return { rate: s + a, where: by ? "sea" : "air", h: by ? sea : air };
}

/** What a hazard is called when it is said. */
export function thing(h: Hazard, where: "sea" | "air") {
  const w = where === "sea" ? "sea" : "air";
  return h.kind === "corrosive"
    ? `corrosive ${w}`
    : h.kind === "toxic"
      ? `poisonous ${w}`
      : `scalding ${w}`;
}

/** A person's dose over dt: it builds up in the hazard, and wears off out of it. */
export const doseAfter = (dose: number, rate: number, dt: number) =>
  rate > 0 ? dose + rate * dt : Math.max(0, dose - dt / MENDS_S);

/** The lines a dose went up past, going from was to now. */
export const crossed = (was: number, now: number, lines: readonly number[]) =>
  lines.filter((l) => was < l && now >= l);
/** s until the next line is reached at this rate; undefined where it won't be. */
export function reaches(
  was: number,
  rate: number,
  lines: readonly number[],
): number | undefined {
  const next = lines.find((l) => l > was);
  return rate > 0 && next !== undefined ? (next - was) / rate : undefined;
}

/** How much of what each part stands is used up, by part: kept with the ship's save. */
export class Doses {
  private readonly of = new Map<number, number>();
  clear() {
    this.of.clear();
  }
  /** What is kept, if anything. */
  list(): [number, number][] | undefined {
    return this.of.size ? [...this.of] : undefined;
  }
  load(list: [number, number][] = []) {
    for (const [k, v] of list) if (v > 0) this.of.set(k, v);
  }
  /** Adds rate × dt. Returns the lines crossed upward. */
  add(k: number, rate: number, dt: number, lines: readonly number[]) {
    const was = this.of.get(k) ?? 0;
    const now = doseAfter(was, rate, dt);
    this.of.set(k, now);
    return crossed(was, now, lines);
  }
}
