import type { Env } from "./types";
import type { Work } from "../vessel/resources";

/**
 * The steady parts of a part module as data: motions, pose rules and the last `work`
 * answer. A module's own code then only decides on a change; the helpers here do the rest from the lists it gives.
 */

/** A test on one number or switch of the state: it is this switch, or over / under this number. */
export type Test = boolean | { over?: number; under?: number };
/** All of these tests hold. */
export type All = Record<string, Test>;

const holds = (s: Record<string, any>, all: All) =>
  Object.entries(all).every(([k, t]) =>
    typeof t === "boolean"
      ? !!s[k] === t
      : (t.over === undefined || s[k] > t.over) &&
        (t.under === undefined || s[k] < t.under),
  );
/** Does any one of these hold? */
const anyHolds = (s: Record<string, any>, any: All[]) =>
  any.some((all) => holds(s, all));

export type Motion =
  | {
      /** A number in the state that moves toward 1 while `while` holds, and toward 0 when it doesn't. */
      move: string;
      while: All;
      /** Seconds it takes to go all the way: base + (the number in the state called `by`) * per. */
      seconds: { base: number; by: string; per: number };
    }
  | {
      /** A number in the state that goes round (0 to 1) at `turns` a second while any of `when` holds; a step counts for no more than `most` seconds. */
      spin: string;
      when: All[];
      turns: number;
      /** If given: the turns are also times this number in the state. */
      by?: string;
      most: number;
    };

/** What a module gives as data, in place of `tick` and `pose`: `steady` in its definition. The game reads it where it ticks and poses (src/modules/index.ts). */
export interface Steady {
  motions?: Motion[];
  poses?: PoseRule[];
  /** What `work` is asked, and when. Without code `work`, the module's answer is from `rows` or from the mod. */
  work?: WorkData;
}

/**
 * How `work` is answered, as data. Asked again only when `reads` changes; until then the last answer stands.
 * With code `work` in the module, that is asked. Without: the first of `rows` whose tests hold gives it; without rows,
 * the mod is asked by message (src/gate/modules.ts), and the last answer it gave stands until it gives another.
 */
export interface WorkData {
  reads: WorkInputs;
  /** A table: the first row whose `when` (tests on the state, then on the env) holds gives `give`. A row with no `when` always holds. */
  rows?: { when?: All; give: Work | string | null }[];
}

/** Moves s by these motions, dt seconds on. */
export function runMotions(list: Motion[], s: Record<string, any>, dt: number) {
  {
    for (const m of list) {
      if ("move" in m) {
        const pace = dt / (m.seconds.base + s[m.seconds.by] * m.seconds.per);
        s[m.move] = holds(s, m.while)
          ? Math.min(1, s[m.move] + pace)
          : Math.max(0, s[m.move] - pace);
      } else if (anyHolds(s, m.when)) {
        s[m.spin] =
          (s[m.spin] + Math.min(dt, m.most) * m.turns * (m.by ? s[m.by] : 1)) %
          1;
      }
    }
  }
}

/** A clip's position: the number `from` goes from 0 to 1 between `lo` and `hi`, then (if `times`) by (that number in the state + add) / over. */
export interface PoseRule {
  clip: string;
  from: string;
  lo: number;
  hi: number;
  times?: { key: string; add: number; over: number };
}

/** Where the clips stand, by these rules. */
export function runPoses(rules: PoseRule[], s: Record<string, any>) {
  {
    const out: Record<string, number> = {};
    for (const r of rules) {
      const x = Math.min(1, Math.max(0, (s[r.from] - r.lo) / (r.hi - r.lo)));
      out[r.clip] = r.times
        ? (x * (s[r.times.key] + r.times.add)) / r.times.over
        : x;
    }
    return out;
  }
}

/** What `work` reads: it is asked again only when one of these changes. */
export interface WorkInputs {
  /** Settings and numbers of the state, taken as they are. */
  state: string[];
  /** Numbers of the state read only by which side of these they are on (a number 0.37 and 0.38 are the same to it). */
  bands?: Record<string, number[]>;
  /** What of the ship's env it reads (a place and a body are compared by what they hold). */
  env: Exclude<keyof Env, "play" | "takeSamples" | "to" | "warn" | "fail">[];
}

const last = new WeakMap<
  object,
  { key: string; answer: Work | string | null }
>();

/** What `reads` holds now: the same key, the same answer. */
export const readsKey = (reads: WorkInputs, s: Record<string, any>, env: Env) =>
  JSON.stringify([
    reads.state.map((k) => s[k]),
    Object.entries(reads.bands ?? {}).map(
      ([k, at]) => at.filter((t) => s[k] >= t).length,
    ),
    reads.env.map((k) => env[k]),
  ]);

/** The last answer of `ask` again until what `reads` holds has changed. */
export function onChange(
  reads: WorkInputs,
  s: Record<string, any>,
  env: Env,
  ask: () => Work | string | null,
): Work | string | null {
  const key = readsKey(reads, s, env);
  const was = last.get(s);
  if (was?.key === key) return was.answer;
  const answer = ask();
  // The ask may have changed what it reads: the next one counts again.
  last.set(s, { key, answer });
  return answer;
}

/** The first row that holds, or "Nothing to do" off. */
export function fromRows(
  rows: NonNullable<WorkData["rows"]>,
  s: Record<string, any>,
  env: Env,
): Work | string | null {
  const view = new Proxy(s, {
    get: (t, k) => (k in t ? t[k as string] : (env as any)[k]),
  });
  return rows.find((r) => !r.when || holds(view, r.when))?.give ?? null;
}
