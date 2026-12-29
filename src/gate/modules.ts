/**
 * modules.ts: a player's part module asks its mod for `work`, on a change only (the plan's 3.3).
 *
 * What it is for: a module a mod gives as data (`steady` in src/modules/steady.ts, with `work: { reads }` and no code) has
 * its `work` answered by the mod. The game never waits and never asks per tick: when what `reads` holds changes, it tells the
 * mod in news (`modules.work_wanted`), keeps the last answer meanwhile, and takes the new one when the mod gives it by the
 * command `modules.work`. Ships nobody flies carry the last answer on.
 * What it owns: the two entries, the answer kept for each part module's state, and the asks not yet answered.
 * Only the page has mods to ask. On the sim's thread (where the modules run) the ask goes to the page (`asksTo`), the page tells
 * the mod and keeps what it asked, and the mod's answer goes back to the sim (`answersTo`, `answered`): until it comes, the
 * module goes on with its last answer.
 */
import type { Env } from "../modules/types";
import { readsKey, type WorkInputs } from "../modules/steady";
import type { Work } from "../vessel/resources";
import { add, tell } from "./door";
import { typed, type NewsOf } from "./shape";
import type { Entry } from "./table";

/** What each part module's state has, last: the key it was asked for, and the answer so far. */
const kept = new WeakMap<
  object,
  { key: string; answer: Work | string | null }
>();
/** Asks sent and not yet answered, by id. */
const open = new Map<
  string,
  { module: string; s: Record<string, any>; key: string }
>();
let n = 0;
/** The oldest are let go past this many. */
const MOST_OPEN = 500;

const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** What an ask carries to the mod. */
interface Wanted {
  ask: string;
  module: string;
  settings: object;
  state: object;
  env: Record<string, unknown>;
}
/** The sim's thread: where an ask goes to the page. Not set on the page. */
let out: ((w: Wanted) => void) | null = null;
export const asksTo = (f: (w: Wanted) => void) => void (out = f);
/** The page: where an answer goes to the sim. */
interface Answer {
  ask: string;
  work?: unknown;
  say?: string;
  state?: Record<string, unknown>;
}
let back: ((a: Answer) => void) | null = null;
export const answersTo = (f: (a: Answer) => void) => void (back = f);
/** On the page: the modules asked for from the sim, by ask. */
const sent = new Map<string, string>();

/** The answer to hand on now; the mod is told when the inputs have changed since it was last asked. */
export function askMod(
  module: string,
  d: object,
  s: Record<string, any>,
  env: Env,
  reads: WorkInputs,
): Work | string | null {
  const key = readsKey(reads, s, env);
  const was = kept.get(s);
  if (was?.key === key) return was.answer;
  kept.set(s, { key, answer: was?.answer ?? "Waiting for the mod" });
  const id = `w${++n}`;
  open.set(id, { module, s, key });
  if (open.size > MOST_OPEN) open.delete(open.keys().next().value!);
  const w: Wanted = {
    ask: id,
    module,
    settings: plain(d),
    state: plain(s),
    env: Object.fromEntries(reads.env.map((k) => [k, plain(env[k] ?? null)])),
  };
  if (out) out(w);
  else wanted(w);
  return kept.get(s)!.answer;
}

/** Tells the mod the module belongs to (only it). On the page, what the sim asked goes through here too. */
export function wanted(w: Wanted, fromSim = false) {
  if (fromSim) {
    sent.set(w.ask, w.module);
    if (sent.size > MOST_OPEN) sent.delete(sent.keys().next().value!);
  }
  tell("modules.work_wanted", w, w.module.split(".")[0]);
}

/** On the sim's thread: the mod's answer to an ask, as the page sent it. */
export function answered(a: Answer) {
  const o = open.get(a.ask);
  if (!o) return; // answered already, or let go
  open.delete(a.ask);
  try {
    take(o, a);
  } catch {
    /* the page checked what it could; what is wrong with the state is the mod's to find out in the log */
  }
}

const workWanted = {
  name: "modules.work_wanted",
  kind: "news",
  group: "own",
  in: {
    ask: { type: "string", description: "Give it back with the answer" },
    module: { type: "string", description: "The module's name" },
    settings: typed<object>("The module's settings, as data"),
    state: typed<object>("The module's state"),
    env: typed<Record<string, unknown>>("The env values it reads, by name"),
  },
  about:
    "A part module of the mod's, given as data, has new inputs: answer with modules.work. info: ask (give it back), module, settings, state and the env values it reads.",
} as const satisfies Entry;
declare module "./types" {
  interface News extends NewsOf<typeof workWanted> {}
}
add(workWanted);

add(
  {
    name: "modules.work",
    kind: "command",
    group: "own",
    rate: { perMinute: 1200 },
    in: {
      ask: {
        type: "string",
        description: "The ask to answer (from the news).",
      },
      work: {
        type: "object",
        optional: true,
        description:
          "What the module does with resources: { power, heat?, rates: { resource: kg an hour }, note? }. Leave out (and leave out say) to switch it off.",
      },
      say: {
        type: "string",
        optional: true,
        description: "Instead of work: why it isn't doing anything.",
      },
      state: {
        type: "object",
        optional: true,
        description:
          "Changes to the module's state, only for names it has, and numbers, texts or switches as they are there.",
      },
    },
    about:
      "Answers a modules.work_wanted: what a part module of the mod does with resources now. Taken as the answer until the next ask.",
  },
  (a, c) => {
    const w = a.work as Work | undefined;
    if (
      w &&
      ![w.power, w.heat ?? 0, ...Object.values(w.rates ?? {})].every(
        Number.isFinite,
      )
    )
      throw new Error("work must be numbers");
    const mine = (module: string) => {
      if (!module.startsWith(`${c.id}.`))
        throw new Error("That module is not the mod's");
    };
    const o = open.get(a.ask);
    if (o) {
      mine(o.module);
      open.delete(a.ask);
      take(o, a);
      return;
    }
    // On the page, the ask is the sim's: the answer goes there.
    const module = sent.get(a.ask);
    if (module === undefined || !back)
      throw new Error("There is no such ask, or it was answered");
    mine(module);
    sent.delete(a.ask);
    back(plain({ ask: a.ask, work: a.work, say: a.say, state: a.state }));
  },
);

/** Takes an answer for an open ask: the module's state, and its work. Throws why not. */
function take(
  o: { module: string; s: Record<string, any>; key: string },
  a: Answer,
) {
  for (const [k, v] of Object.entries(a.state ?? {})) {
    if (typeof v !== typeof o.s[k] || !Object.hasOwn(o.s, k))
      throw new Error(`"${k}" is not a setting of the module's state`);
    o.s[k] = v;
  }
  const w = a.work as Work | undefined;
  const was = kept.get(o.s);
  // Only if no newer ask has gone out since.
  if (was?.key === o.key)
    was.answer = w ? { ...w, rates: w.rates ?? {} } : (a.say ?? null);
}
