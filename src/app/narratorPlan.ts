/**
 * What the narrator says next. Pure: it takes what is kept and what is going on, so that it can be tried without a browser.
 * The numbers of its pace are here and nowhere else.
 */
export const PACE = {
  /** Minutes of play since the last line before the 1st, 2nd and 3rd reminder of a sitting. */
  minutes: [4, 8, 12] as readonly number[],
  /** From this reminder on (counted from 0) a flight has to have been made since the last line. */
  flightFrom: 1,
  /** Most reminders in one sitting, the line for coming back included. */
  most: 3,
  /** Hours away, by the wall clock, after which the next play is a new sitting. A reload is not. */
  awayHours: 6,
  /** Most moments kept with a world. */
  kept: 30,
};

/** What is kept of a moment with the world. n: lines said (the first, then the reminders). at, began: wall clock, ms. */
export interface Tally {
  n: number;
  at: number;
  began: number;
}
/** The sitting: start is the wall clock, ms. since: seconds of play since the last line. flights: made since the last line. */
export interface Sitting {
  start: number;
  reminders: number;
  since: number;
  flights: number;
}
/** A moment that is going on, oldest first. lines: the first and the reminders it has. */
export interface Going {
  id: string;
  lines: number;
  tally: Tally | undefined;
}
/** first, more: line number n of the first and the reminders. back: the one for coming back. */
export type Next =
  | { id: string; slot: "first"; line: 0 }
  | { id: string; slot: "more"; line: number }
  | { id: string; slot: "back" }
  | null;

/** The first line of a moment that has had none comes at once. The rest only at a quiet moment, one moment at a time, the older first. */
export function next(
  going: readonly Going[],
  sit: Sitting,
  quiet: boolean,
): Next {
  const fresh = going.find((g) => !g.tally?.n);
  if (fresh) return { id: fresh.id, slot: "first", line: 0 };
  if (!quiet || sit.reminders >= PACE.most) return null;
  const g = going.find((x) => {
    const t = x.tally!;
    return t.at < sit.start || t.n < x.lines;
  });
  if (!g) return null;
  const r = sit.reminders;
  if (
    sit.since < PACE.minutes[Math.min(r, PACE.minutes.length - 1)] * 60 ||
    (r >= PACE.flightFrom && sit.flights < 1)
  )
    return null;
  const t = g.tally!;
  return t.at < sit.start
    ? { id: g.id, slot: "back" }
    : { id: g.id, slot: "more", line: t.n - 1 };
}

/** Is it a new sitting? Away longer than the limit, or none before. */
export const isNew = (seen: number | undefined, now: number) =>
  seen === undefined || now - seen > PACE.awayHours * 3_600_000;

/** What is kept of the moments in a world, as a saved file may have it: anything that is not right is left out. */
export function readTallies(raw: unknown): Record<string, Tally> {
  const out: Record<string, Tally> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw).slice(0, PACE.kept)) {
    if (
      Array.isArray(v) &&
      v.length === 3 &&
      v.every((x) => Number.isFinite(x)) &&
      Number.isInteger(v[0]) &&
      v[0] >= 0 &&
      v[0] <= 4
    )
      out[id] = { n: v[0], at: v[1], began: v[2] };
  }
  return out;
}
/** What is kept once this line has been said. After the one for coming back it goes on with the plainer reminders, whatever was said before. */
export const after = (t: Tally, slot: "first" | "more" | "back"): Tally => ({
  ...t,
  n: slot === "back" ? 2 : t.n + 1,
  at: Date.now(),
});
/** Of what is kept and what was said in this session (a world goes back in time, what was said does not), the later. */
export const merge = (a: Tally | undefined, b: Tally | undefined) =>
  !a || (b && b.at > a.at) ? b : a;
