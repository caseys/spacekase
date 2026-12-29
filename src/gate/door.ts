/**
 * door.ts: the page's door to the table: everything a mod or an agent does goes through here.
 *
 * What it is for: one place that checks who may, whether the data fits, and how often, then does it and
 * writes it in the log. A refusal says why, in a few plain words, and never throws.
 * What it owns: the entries and what runs them, the values in force, and the listeners to news.
 */
import { dropAsks, sharedNow } from "./before";
import { enter, leave, spend, within } from "./limits";
import { countValues, record } from "./log";
import { misfit } from "./shape";
import { refusal, type Caller, type Entry } from "./table";

export type { Caller } from "./table";
export { builtin, agent } from "./table";
export { log } from "./log";

/** What came of it. `say` is what to tell whoever asked; `out` is what a command gave back. */
export interface Result {
  ok: boolean;
  say: string;
  out?: unknown;
}
/** What does an entry. A value's is told the new `is` (null: taken back). */
export type Run = (args: any, caller: Caller) => unknown | Promise<unknown>;

const entries = new Map<string, { e: Entry; run: Run }>();
/** Who listens to each piece of news: the function, and whose it is. */
const heard = new Map<string, Map<(info: unknown) => void, string>>();
/** Each mod's values: name, then caller id. */
const held = new Map<string, Map<string, unknown>>();
const NO_VALUES: ReadonlyMap<string, unknown> = new Map();
/** When a caller last ran a name, for the rate. */
const lastRun = new Map<string, { at: number; sent: string }>();
/** Runs still going, for the rate "alone": caller and name. */
const running = new Set<string>();
/** When a caller ran a name in the last minute, for the rate "a minute". */
const stamps = new Map<string, number[]>();
const FRAME = 1000 / 60;

let online = () => false;
/** The page says whether the shared world is on. */
/** @public Not used until a later lane. */
export const setOnline = (f: () => boolean) => {
  online = f;
};

/** The same for this caller: the mods players add are kept out of it already. (Ours, and agents, wait for that later lane.) */
const onlineFor = (c: Caller) => (c.added ? sharedNow() : online());

/** Whether the shared world is on (the question is never asked there: before.ts). */
export const onlineNow = () => online();
/** An entry by name. */
export const entryOf = (name: string): Entry | undefined =>
  entries.get(name)?.e;

/** Adds an entry; the way to take it away again comes back. Throws if the name is bad or taken. */
export function add(e: Entry, run: Run = () => {}) {
  if (!/^[\w-]+(\.[\w-]+)?$/.test(e.name) || e.name.length > 64)
    throw new Error(`"${e.name}" can't be an entry's name`);
  if (entries.has(e.name)) throw new Error(`"${e.name}" is taken`);
  const mine = { e, run };
  entries.set(e.name, mine);
  return () => {
    if (entries.get(e.name) !== mine) return;
    entries.delete(e.name);
    held.delete(e.name);
  };
}

/** Checks everything up to the doing: the entry, its kind, the caller, the data and the rate. */
function why(c: Caller, name: string, kind: Entry["kind"], data: unknown) {
  const it = entries.get(name);
  if (!it) return { no: `There is no "${name}"` };
  if (it.e.kind !== kind)
    return { no: `"${name}" is ${it.e.kind}, not ${kind}` };
  const no =
    refusal(c, it.e, onlineFor(c)) ??
    ((kind === "news" && !it.e.in) || (kind === "value" && data === null)
      ? null // (news with no shape; a value taken back)
      : misfit(it.e.in, data ?? {})) ??
    tooOften(c, it.e, data);
  return no ? { no } : { it };
}
function tooOften(c: Caller, e: Entry, data: unknown): string | null {
  if (!e.rate) return null;
  const key = `${c.id}\n${e.name}`;
  const at = performance.now();
  // (only "change" looks: what is sent may be megabytes of pictures)
  const sent = e.rate === "change" ? JSON.stringify(data ?? null) : "";
  const last = lastRun.get(key);
  const rate = e.rate;
  if (rate === "alone") {
    if (running.has(key)) return "Still working on the last one: one at a time";
    return null;
  }
  if (typeof rate === "object") {
    const recent = (stamps.get(key) ?? []).filter((t) => at - t < 60_000);
    if (recent.length >= rate.perMinute)
      return `Over ${rate.perMinute} a minute`;
    stamps.set(key, [...recent, at]);
    return null;
  }
  if (rate === "once" && last) return "That can be done only once";
  if (rate === "frame" && last && at - last.at < FRAME)
    return "Too often: once a frame at most";
  if (rate === "change" && last?.sent === sent) return "Nothing has changed";
  lastRun.set(key, { at, sent });
  return null;
}
/** Runs it, writes it in the log, never throws. */
async function go(
  c: Caller,
  name: string,
  kind: Entry["kind"],
  data: unknown,
  doIt: (it: { e: Entry; run: Run }) => unknown | Promise<unknown>,
): Promise<Result> {
  const t = performance.now();
  const line = (result: "done" | "refused" | "failed", w?: string) =>
    record({
      at: t,
      who: c.id,
      what: name,
      kind,
      result,
      why: w,
      ms: performance.now() - t,
    });
  const over = spend(c);
  if (over) {
    line("refused", over);
    return { ok: false, say: over };
  }
  const r = why(c, name, kind, data);
  if (!r.it) {
    line("refused", r.no);
    return { ok: false, say: r.no };
  }
  const full = within(c, kind, r.it.e.group);
  if (full) {
    line("refused", full);
    return { ok: false, say: full };
  }
  const key = `${c.id}\n${name}`;
  if (kind === "command") enter(c);
  if (r.it.e.rate === "alone") running.add(key);
  try {
    const out = await doIt(r.it);
    line("done");
    return typeof out === "string"
      ? { ok: true, say: out, out }
      : { ok: true, say: "", out };
  } catch (e) {
    const w = e instanceof Error ? e.message : String(e);
    line("failed", w);
    const { rate } = r.it.e;
    if (typeof rate === "object" && rate.done) stamps.get(key)?.pop();
    return { ok: false, say: w };
  } finally {
    if (kind === "command") leave(c);
    running.delete(key);
  }
}

/** A command: the caller asks, the game answers. */
export const ask = (c: Caller, name: string, args: unknown = {}) =>
  go(c, name, "command", args, (it) => it.run(args, c));

/** A value: holds from now on, for this caller. `null` takes it back. */
export function set(c: Caller, name: string, is: unknown): Promise<Result> {
  return go(c, name, "value", is, (it) => {
    const out = it.run(is, c); // first: a value the entry won't take is not kept
    const mine = held.get(name) ?? new Map();
    if (is === null) mine.delete(c.id);
    else mine.set(c.id, is);
    if (mine.size) held.set(name, mine);
    else held.delete(name);
    recount(c.id);
    return out;
  });
}
function recount(id: string) {
  let n = 0;
  for (const m of held.values()) if (m.has(id)) n++;
  countValues(id, n);
}
/** A value that holds no longer, whoever set it: it can be set again. */
export function lapse(name: string) {
  const ids = [...(held.get(name)?.keys() ?? [])];
  held.delete(name);
  for (const id of ids) {
    lastRun.delete(`${id}\n${name}`);
    entries.get(name)?.run(null, { who: "mod", id });
    recount(id);
  }
}
/** Every caller's value for a name, as the sim is given them when a flight starts. */
/** @public Not used until a later lane. */
export const valuesOf = (name: string): ReadonlyMap<string, unknown> =>
  held.get(name) ?? NO_VALUES;
/** A caller is gone (a mod switched off): its values fall away. */
export function drop(id: string) {
  for (const [name, m] of held) {
    if (!m.delete(id)) continue;
    if (!m.size) held.delete(name);
    entries.get(name)?.run(null, { who: "mod", id });
  }
  countValues(id, 0);
  dropAsks(id);
  for (const k of [...stamps.keys()])
    if (k.startsWith(`${id}\n`)) stamps.delete(k);
  for (const k of [...lastRun.keys()])
    if (k.startsWith(`${id}\n`)) lastRun.delete(k); // its values may be set again as they were
}

/** @public Not used until a later lane. */
/** News: the game says it happened. Not asked who; the data is still checked. `to`: only that caller hears it (a press of its own panel). */
export function tell(name: string, info: unknown = {}, to?: string): Result {
  const it = entries.get(name);
  const no = !it
    ? `There is no "${name}"`
    : it.e.kind !== "news"
      ? `"${name}" is ${it.e.kind}, not news`
      : misfit(it.e.in, info);
  if (no) {
    record({
      at: performance.now(),
      who: "game",
      what: name,
      kind: "news",
      result: "refused",
      why: no,
      ms: 0,
    });
    return { ok: false, say: no };
  }
  const t = performance.now();
  let failed = "";
  for (const [fn, who] of [...(heard.get(name) ?? [])])
    if (to === undefined || who === to)
      try {
        fn(info);
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e); // one listener can't stop the rest
      }
  record({
    at: t,
    who: "game",
    what: name,
    kind: "news",
    result: failed ? "failed" : "done",
    why: failed || undefined,
    ms: performance.now() - t,
  });
  return failed ? { ok: false, say: failed } : { ok: true, say: "" };
}

/** How many listen to this news now: the game tells it only if someone does. */
export const heardBy = (name: string) => heard.get(name)?.size ?? 0;

/** Hears news. Returns how to stop listening, or why not. */
export function listen(
  c: Caller,
  name: string,
  fn: (info: unknown) => void,
): { ok: true; off: () => void } | { ok: false; say: string } {
  const it = entries.get(name);
  const no = !it
    ? `There is no "${name}"`
    : it.e.kind !== "news"
      ? `"${name}" is ${it.e.kind}, not news`
      : refusal(c, it.e, onlineFor(c));
  if (no) {
    record({
      at: performance.now(),
      who: c.id,
      what: name,
      kind: "news",
      result: "refused",
      why: no,
      ms: 0,
    });
    return { ok: false, say: no };
  }
  const set = heard.get(name) ?? new Map();
  set.set(fn, c.id);
  heard.set(name, set);
  return { ok: true, off: () => void set.delete(fn) };
}

/** What exists, for the docs and the agents' tool list. */
/** @public Not used until a later lane. */
export const entriesList = (): Entry[] => [...entries.values()].map((x) => x.e);

// A trial question, for trying the mechanism from the console (`window.askBefore("before_test", { n: 1 })`): the game
// asks nothing else yet. Dev only.
if (import.meta.env?.DEV)
  add({
    name: "before_test",
    kind: "question",
    group: "fly",
    in: { n: { type: "number", optional: true } },
    out: { n: { type: "number" } },
    about: "A trial question, asked only from the dev console.",
  });
