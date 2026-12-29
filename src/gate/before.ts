/**
 * before.ts: the question, a way for the game to ask the mods before an action (the plan's slice 6, "Ask before").
 *
 * What it is for: some actions have an answer a mod can't give ahead (a launch with this crew and this ship). The game
 * calls `await before("before_launch", args)`: every mod that registered for it is asked at once, the game waits for
 * each until it answers, throws or is dropped (stopped or turned off: that is go). No clock ends the wait; a long one is
 * shown to the player. Any refusal refuses (the player is told who and why), and a mod may change the fields the
 * entry names. The asking is never of the player, and never online.
 * What it owns: who is registered, the asks still open, and the putting together of the answers. Registration is by `ahead`, when
 * the mod starts, so an action nobody registered for never waits (one look in a map).
 */
import { onlineNow, entryOf } from "./door";
import { record } from "./log";
import { misfit } from "./shape";
import { refusal, type Caller } from "./table";
import { installed } from "../plugins/manifests";
import { awake } from "../waiting";

/** ms (awake) of waiting before the player is shown who is waited for. It only shows: the wait goes on. */
const SHOW = 250;
/** The longest a refusal's reason is shown. */
const REASON = 120;

/** What a mod answers: nothing is go. */
export type Answer = void | undefined | { refuse?: string; change?: unknown };
/** The page says whether the shared world is on. The asking goes by this, and so does the door for the mods players add. */
let shared = () => false;
export const setShared = (f: () => boolean) => {
  shared = f;
};
export const sharedNow = () => shared();
/** What the page lends to the asking. */
interface Page {
  /** Which world and flight this is: an answer that comes in another is not acted on. */
  now(): unknown[];
  /** Shows what is waited for; gives back how to take it away. */
  waits(line: string): () => void;
}
let page: Page = { now: () => [], waits: () => () => {} };
export const setAskPage = (p: Page) => {
  page = p;
};
/** Asks one mod. */
type Asker = (args: any) => unknown;

/** Who is asked about each question, by mod id, in the order they registered. */
const askers = new Map<string, Map<string, { c: Caller; ask: Asker }>>();
/** The asks not answered yet: the mod's, and how to go on without it. */
const open = new Set<{ id: string; drop: () => void }>();
/** Questions being asked now, so the same action started again in the wait is left out. */
const waiting = new Set<string>();

/**
 * Registers a mod to be asked before an action. Why not, or how to take it back. The mod needs the action's group (a
 * mod that asks without it is refused, and can still hear); a built-in mod has all.
 */
export function ahead(
  c: Caller,
  name: string,
  ask: Asker,
): { ok: true; off: () => void } | { ok: false; say: string } {
  const e = entryOf(name);
  const no = !e
    ? `There is no "${name}"`
    : e.kind !== "question"
      ? `"${name}" is ${e.kind}, not a question`
      : refusal(c, e, false); // (the shared world: never asked there, see `before`; registering is no harm)
  if (no) {
    record({
      at: performance.now(),
      who: c.id,
      what: name,
      kind: "question",
      result: "refused",
      why: no,
      ms: 0,
    });
    return { ok: false, say: no };
  }
  const mine = askers.get(name) ?? new Map();
  const here = { c, ask };
  mine.set(c.id, here);
  askers.set(name, mine);
  return {
    ok: true,
    off: () => {
      if (mine.get(c.id) !== here) return;
      mine.delete(c.id);
      if (!mine.size) askers.delete(name);
    },
  };
}

/** A mod is gone (switched off or failed): it is asked no more, and what it was being asked goes on. */
export function dropAsks(id: string) {
  for (const [name, mine] of askers)
    if (mine.delete(id) && !mine.size) askers.delete(name);
  for (const o of open) if (o.id === id) o.drop();
}

/** How many are asked about this action now: the game need not wait for none. */
export const askedAbout = (name: string) => askers.get(name)?.size ?? 0;

/** The name of a mod as the player knows it. */
const called = (id: string) => installed.get(id)?.name || id;
/** Where a mod stands in the Mods list: the first wins a refusal. */
const place = (id: string) => {
  const n = [...installed.keys()].indexOf(id);
  return n < 0 ? Infinity : n;
};
/** A reason as a line of plain text, at most 120 letters. */
const line = (s: unknown) =>
  (typeof s === "string" ? s : "")
    .replace(/[\p{Cc}<>]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, REASON);

/** What came of asking: go on, with the arguments as the mods left them, or stop, with the line for the player. */
export type Verdict =
  { ok: true; args: Record<string, unknown> } | { ok: false; say: string };

/**
 * Asks every mod registered for `name`, at once, with the same `args`; waits for each. Never throws, and never
 * waits when nobody is registered or the shared world is on. `by`: who started the action, never asked about its own.
 * The same action asked again while the first waits is refused with an empty line (left out), and so is one whose flight or
 * world changed in the wait.
 */
export async function before(
  name: string,
  args: Record<string, unknown> = {},
  by?: string,
  fits?: (change: Record<string, unknown>) => string | null,
): Promise<Verdict> {
  const e = entryOf(name);
  const who = [...(askers.get(name)?.values() ?? [])].filter(
    (a) => a.c.id !== by,
  );
  if (e?.kind !== "question" || !who.length || onlineNow() || shared())
    return { ok: true, args };
  if (waiting.has(name)) return { ok: false, say: "" };
  waiting.add(name);
  const t = performance.now();
  const was = page.now();
  /** Those not heard from. */
  const left = new Set(who.map((a) => a.c.id));
  let long = false;
  let hide: (() => void) | undefined;
  const show = () => {
    hide?.();
    hide = left.size
      ? page.waits(`Waiting for ${[...left].map(called).join(" and ")}`)
      : undefined;
  };
  const clock = awake(SHOW, () => {
    long = true;
    show();
  });
  try {
    const said = await Promise.all(
      who.map(async (a) => {
        const at = performance.now();
        const end = { id: a.c.id, drop: () => {} };
        const dropped = new Promise<"dropped">((ok) => {
          end.drop = () => ok("dropped");
        });
        open.add(end);
        const r = await Promise.race([
          Promise.resolve()
            .then(() => a.ask(structuredClone(args)))
            .then(
              (v) => ({ v }),
              (err) => ({
                err: err instanceof Error ? err.message : String(err),
              }),
            ),
          dropped,
        ]);
        open.delete(end);
        left.delete(a.c.id);
        if (long) show();
        return { a, r, ms: performance.now() - at };
      }),
    );
    const order = [...said].sort((x, y) => place(x.a.c.id) - place(y.a.c.id));
    let refused = "";
    const out = { ...args };
    for (const { a, r, ms } of order) {
      const id = a.c.id;
      const log = (result: "done" | "refused" | "failed", why?: string) =>
        record({
          at: t,
          who: id,
          what: name,
          kind: "question",
          result,
          why,
          ms,
        });
      if (r === "dropped") {
        log("failed", "Stopped or turned off before it answered: went on");
        continue;
      }
      if ("err" in r) {
        log("failed", r.err);
        continue;
      }
      const v = r.v as Answer;
      if (!v || typeof v !== "object") {
        log("done");
        continue;
      }
      if (typeof v.refuse === "string") {
        const why = line(v.refuse) || "It said no";
        log("refused", why);
        refused ||= `${called(id)}: ${why}`;
        continue;
      }
      const bad = changed(e.out, out, v.change, fits);
      if (bad) log("failed", `Its change was dropped: ${bad}`);
      else log("done");
    }
    if (page.now().some((x, i) => x !== was[i])) {
      console.warn(`${name}: the flight changed while it was asked: left out`);
      return { ok: false, say: "" };
    }
    return refused ? { ok: false, say: refused } : { ok: true, args: out };
  } finally {
    clock.off();
    hide?.();
    waiting.delete(name);
  }
}

/** Puts a mod's change into `out` if it touches only the fields the entry names, fits their shapes and the game's own check (`fits`). Why not, or null. */
function changed(
  allowed: Parameters<typeof misfit>[0],
  out: Record<string, unknown>,
  change: unknown,
  fits?: (change: Record<string, unknown>) => string | null,
): string | null {
  if (change === undefined || change === null) return null;
  if (typeof change !== "object" || Array.isArray(change))
    return "a change is an object of fields";
  const c = change as Record<string, unknown>;
  for (const k of Object.keys(c)) {
    if (!allowed?.[k]) return `"${k}" may not be changed here`;
    const no = misfit({ [k]: allowed[k] }, c);
    if (no) return no;
  }
  const no = fits?.(c);
  if (no) return no;
  Object.assign(out, c);
  return null;
}

if (import.meta.env?.DEV && typeof window !== "undefined")
  Object.assign(window, { askBefore: before });
