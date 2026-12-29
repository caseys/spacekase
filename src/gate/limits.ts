/**
 * limits.ts: what a player's mod and the agent may ask of the gate as a whole (the plan's 2.4).
 *
 * What it is for: a mod that floods the game with orders, or waits on too many at once, is refused at the door and
 * nothing reaches the sim. Our own mods have no limits here, only each entry's own rate.
 * What it owns: the counts for each caller, the numbers below, and the list of mods that "aren't behaving" (the UI
 * shows it, `trouble` and `onTrouble`). The agent is only refused, never listed.
 *
 * The numbers are twice what our own autopilot uses at its busiest, so ordinary mods never meet them. Raise them
 * here if a real mod needs more.
 */
import type { Caller, Group } from "./table";

/** Commands and values a second. */
export const BUDGET = 120;
/** At once, after a quiet second. */
export const BURST = 240;
/** Commands still unanswered. */
export const WAITING = 16;
/** Pieces of news a second that reach a mod. */
export const NEWS = 30;
/** Builds a minute. */
export const BUILDS = 6;
/** The warning: refused for the budget in this many seconds out of the last ten. */
const SECONDS = 3;
const OF = 10;

interface Count {
  tokens: number;
  at: number;
  waiting: number;
  builds: number[];
  newsSecond: number;
  newsN: number;
  missed: number;
  /** Whole seconds in which it was refused for its budget or its waiting. */
  over: number[];
  /** Refused since the last line to the mod's console: what, and how many. */
  refused: Map<string, number>;
}
const counts = new Map<string, Count>();
function of(c: Caller): Count {
  let n = counts.get(c.id);
  if (!n) {
    n = {
      tokens: BURST,
      at: performance.now(),
      waiting: 0,
      builds: [],
      newsSecond: 0,
      newsN: 0,
      missed: 0,
      over: [],
      refused: new Map(),
    };
    counts.set(c.id, n);
  }
  return n;
}
/** Do the limits hold for this caller? Ours are not held. */
const held = (c: Caller) => c.who === "mod" || c.who === "agent";

// ---- What the player is told ------------------------------------------------------------------------------
/** A mod the player should hear about: over its limits, or stopped for not answering. */
export interface Trouble {
  id: string;
  kind: "over" | "stopped";
  /** In words, for the "i". */
  why: string;
}
const troubles = new Map<string, Trouble>();
const hearing = new Set<() => void>();
/** The warnings the player closed, by mod and kind: not said again, unless they switch the mod on again themselves. */
const dismissed = new Set<string>();
/** @public Not used until a later lane (the warning line). */
/** The mods to warn about now, oldest first. They stay until `answered`. */
export const trouble = (): readonly Trouble[] => [...troubles.values()];
/** @public Not used until a later lane (the warning line). */
/** Called whenever `trouble` changes. Returns how to stop hearing. */
export function onTrouble(f: () => void) {
  hearing.add(f);
  return () => void hearing.delete(f);
}
/** The player has answered (turned it off, or let it be): the warning goes. */
export function answered(id: string) {
  if (troubles.delete(id)) for (const f of [...hearing]) f();
}
/** The player closed the warnings. */
export function dismiss(ids: readonly string[]) {
  for (const id of ids) {
    const t = troubles.get(id);
    if (t) dismissed.add(`${id} ${t.kind}`);
    answered(id);
  }
}
/** The player wants this mod again: it may be warned of anew. */
export function heedAgain(id: string) {
  dismissed.delete(`${id} over`);
  dismissed.delete(`${id} stopped`);
}
/** Warn about a mod. A second warning for the same mod is not a new one. */
export function raise(t: Trouble) {
  if (dismissed.has(`${t.id} ${t.kind}`)) return;
  if (troubles.has(t.id) && troubles.get(t.id)!.kind === t.kind) return;
  troubles.set(t.id, t);
  for (const f of [...hearing]) f();
}

function refuse(c: Caller, what: string, count: boolean): string {
  const n = of(c);
  n.refused.set(what, (n.refused.get(what) ?? 0) + 1);
  if (count && c.who === "mod") {
    const s = Math.floor(performance.now() / 1000);
    if (n.over.at(-1) !== s) n.over.push(s);
    while (n.over.length && n.over[0] <= s - OF) n.over.shift();
    if (n.over.length >= SECONDS)
      raise({
        id: c.id,
        kind: "over",
        why: `It was refused for asking too much in ${n.over.length} of the last ${OF} seconds (${what})`,
      });
  }
  return what;
}

// ---- The checks ------------------------------------------------------------------------------------------
/** Takes one from the budget, before anything else. Why not, or null. */
export function spend(c: Caller): string | null {
  if (!held(c)) return null;
  const n = of(c);
  const now = performance.now();
  n.tokens = Math.min(BURST, n.tokens + ((now - n.at) / 1000) * BUDGET);
  n.at = now;
  if (n.tokens < 1) return refuse(c, `Over ${BUDGET} a second`, true);
  n.tokens--;
  return null;
}
/** After the entry is known: the builds a minute, and the commands still waiting. Why not, or null. */
export function within(c: Caller, kind: string, group: Group): string | null {
  if (!held(c)) return null;
  const n = of(c);
  if (group === "build") {
    const now = performance.now();
    n.builds = n.builds.filter((t) => now - t < 60_000);
    if (n.builds.length >= BUILDS)
      return refuse(c, `Over ${BUILDS} builds a minute`, false);
    n.builds.push(now);
  }
  if (kind === "command" && n.waiting >= WAITING)
    return refuse(
      c,
      `${WAITING} commands are still waiting for an answer`,
      true,
    );
  return null;
}
/** A command is under way. */
export function enter(c: Caller) {
  if (held(c)) of(c).waiting++;
}
/** And it has answered. */
export function leave(c: Caller) {
  if (held(c)) of(c).waiting = Math.max(0, of(c).waiting - 1);
}
/** May a piece of news go to this mod? At most NEWS a second; the rest are counted, see `missed`. */
export function news(c: Caller): boolean {
  if (!held(c)) return true;
  const n = of(c);
  const s = Math.floor(performance.now() / 1000);
  if (n.newsSecond !== s) {
    n.newsSecond = s;
    n.newsN = 0;
  }
  if (++n.newsN <= NEWS) return true;
  n.missed++;
  return false;
}
/** How much news was left out since this was last asked, and so must be told in a piece of news. */
export function missed(id: string): number {
  const n = counts.get(id);
  if (!n?.missed) return 0;
  const m = n.missed;
  n.missed = 0;
  return m;
}
/** What was refused since the last time, as one line for the mod's maker ("Over 120 a second: 37 refused"), or null. */
export function refusedLine(id: string): string | null {
  const n = counts.get(id);
  if (!n?.refused.size) return null;
  const line = [...n.refused].map(([w, k]) => `${w}: ${k} refused`).join("; ");
  n.refused.clear();
  return line;
}
/** A mod is gone: its counts start again if it comes back. */
export function forget(id: string) {
  counts.delete(id);
}
