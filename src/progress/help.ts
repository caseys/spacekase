import { costOf, offers, type Entry, type Standing } from "./ledger";
import { FIRSTS, STEPS, secret, type StepId } from "./steps";

/** What a goal still lacks of what is earned: credits, and science for the steps still to be learned. */
export interface Short {
  credits: number;
  science: number;
}
/** The one thing to do that pays what is missing. A job is on offer now; a milestone is a first, worth something once. */
export interface Help {
  kind: "job" | "milestone";
  id: string;
  name: string;
  credits: number;
  science: number;
}

/** What a goal lacks. price: of the design; sponsor: a sponsor pays it; steps: of those it needs, the ones not learned yet. */
export function shortOf(
  x: Standing,
  price: number,
  sponsor: boolean,
  steps: readonly StepId[],
): Short {
  const todo = new Set<StepId>();
  const want = (id: StepId) => {
    const s = STEPS[id];
    // What is later, or not yet understood, can't be had for science.
    if (!s || x.steps.has(id) || todo.has(id) || s.later || secret(id, x.done))
      return;
    todo.add(id);
    s.needs.forEach((n) => want(n as StepId));
  };
  steps.forEach(want);
  let science = -x.science;
  for (const id of todo) science += costOf(x, id);
  return {
    credits: sponsor ? 0 : Math.max(0, price - x.money),
    science: Math.max(0, science),
  };
}

/**
 * The nearest job or milestone that pays what is short, and can be done with the steps learned. A job comes before a milestone, as
 * there is always another. One that pays all that is short is the one; else the one that pays most of it. Null: nothing is short, or
 * nothing pays it.
 */
export function helpFor(
  agency: string,
  x: Standing,
  short: Short,
): Help | null {
  const needs = (short.credits > 0 ? 1 : 0) + (short.science > 0 ? 1 : 0);
  if (!needs) return null;
  const all: Help[] = [
    ...offers(agency, x).map((j) => ({
      kind: "job" as const,
      id: j.id,
      name: j.say,
      credits: j.money,
      science: 0,
    })),
    ...Object.entries(FIRSTS)
      .filter(
        ([id, d]) =>
          !x.done.has(id as keyof typeof FIRSTS) &&
          !d.after &&
          (d.takes ?? []).every((s) => x.steps.has(s as StepId)),
      )
      .map(([id, d]) => ({
        kind: "milestone" as const,
        id,
        name: d.name,
        credits: d.money,
        science: d.science,
      })),
  ];
  const covers = (h: Help) =>
    (short.credits > 0 ? Math.min(1, h.credits / short.credits) : 0) +
    (short.science > 0 ? Math.min(1, h.science / short.science) : 0);
  let best: Help | null = null;
  let most = 0;
  for (const h of all) {
    const c = covers(h);
    if (c > most + 1e-9) {
      best = h;
      most = c;
    }
    if (c >= needs - 1e-9) return h;
  }
  return best;
}

/** How many things have come of play so far: jobs, firsts, steps learned and ships brought home that paid. It only goes up. */
export const progressOf = (list: readonly Entry[]) =>
  list.filter(
    (e) => "did" in e || "job" in e || "learn" in e || ("home" in e && e.m > 0),
  ).length;
