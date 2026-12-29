/**
 * commands.ts: things the game, or a mod, can be told to do by name: `stage`, `throttle`, `wait_until`.
 *
 * What it is for: a mod flies the ship through these (ctx.commands), and an AI agent does through a mod
 * (plugins/agent). Each gives an answer: whether it was done, what has happened since this caller's last
 * answer, and how the ship is now. So nobody has to ask over and over.
 *
 * What it owns: the list of commands, a short log of what happened, and the waits. The game's own commands,
 * and how the ship is, come from src/app/commands.ts.
 */
import type {
  Command,
  CommandAnswer,
  CommandArgs,
  Commands,
  FlightState,
} from "./api";
import { add, ask, agent, builtin, type Caller as Who } from "../gate/door";
import { misfit } from "../gate/shape";
import { canOf } from "./manifests";

/** What src/app/commands.ts hands in. */
export interface CommandHost {
  /** Why nothing at all can be ordered now, or null. */
  closed(): string | null;
  /** Why the ship can't be ordered about now, or null. */
  blocked(): string | null;
  question(): CommandAnswer["question"];
  state(): FlightState | null;
  /** The flight it is: a wait ends with it. */
  flight(): number;
  /** Nothing ordered is still being worked out. */
  settled(): boolean;
  /** Something is wanted of a game that may be standing still behind another tab. */
  wake(): void;
  /** Whether it stands still may have changed (thinking). */
  rest(): void;
  /** An answer is about to be made: what has to be in its news is said now. */
  answering(): void;
  /** Resolves with the flight state as the sim has it now. run: first what was ordered reaches the sim, which goes on a little with it. */
  caughtUp(run: boolean): Promise<void>;
}
let host: CommandHost | null = null;
export const setCommandHost = (h: CommandHost) => {
  host = h;
};

const all = new Map<string, Command>();
/** For what answer() asks: what its caller has seen, and how to call it off. Set only while it starts. */
let job: { seen: Seen; signal?: AbortSignal } | null = null;
/** And for a wait asked at the door itself, as a mod in a wall does, by caller. */
const waited = new Map<string, Seen>();
/** Old names, to the new ones. */
const was = new Map<string, string>();
/** A mod's is called "<mod>.<name>". */
export function addCommand(c: Command, mod?: string) {
  const named = (n: string) => (mod ? `${mod}.${n}` : n);
  const name = named(c.name);
  const old = c.was && named(c.was);
  if (
    !/^[\w-]+(\.[\w-]+)?$/.test(name) ||
    name.length > 64 ||
    all.has(name) ||
    was.has(name) ||
    (old && (all.has(old) || was.has(old)))
  )
    throw new Error(`"${name}" can't be a command's name, or is taken`);
  const mine = { ...c, name };
  const off = add(
    {
      name,
      kind: "command",
      group: c.group ?? (c.readOnly ? "look" : "fly"),
      in: c.input,
      rate: c.rate,
      about: c.description,
    },
    (args, who) =>
      name === WAIT.name
        ? waiting(args, who)
        : taken()
          ? mine.run(args, who)
          : atDoor(mine, args, who),
  );
  all.set(name, mine);
  if (old) was.set(old, name);
  return () => {
    if (all.get(name) !== mine) return;
    off();
    all.delete(name);
    if (old) was.delete(old);
  };
}

// ---- What mods measure (p.reading) ----------------------------------------------------------------
const readings = new Map<
  string,
  { description: string; now: () => number | null }
>();
export function addReading(
  name: string,
  description: string,
  now: () => number | null,
) {
  if (!/^[\w-]+\.[\w-]+$/.test(name) || name.length > 64 || readings.has(name))
    throw new Error(`"${name}" can't be a reading's name, or is taken`);
  const mine = { description, now };
  readings.set(name, mine);
  return () => {
    if (readings.get(name) === mine) readings.delete(name);
  };
}
let reading = false;
export function readingsNow(): FlightState["readings"] {
  if (reading) return {}; // a mod's reading that looks at the instruments itself
  reading = true;
  try {
    return Object.fromEntries(
      [...readings].map(([name, r]) => [name, r.now()]),
    );
  } finally {
    reading = false;
  }
}
let latest: { at: number; s: FlightState | null } = { at: -Infinity, s: null };
/** The flight state for whoever only looks, in the online world too. Worked out once a frame at most. */
export function instruments(): FlightState | null {
  if (reading) return host?.state() ?? null;
  const at = performance.now();
  if (at - latest.at > 8) latest = { at, s: host?.state() ?? null };
  return latest.s;
}

// ---- What happened ------------------------------------------------------------------------------
interface Happening {
  n: number;
  type: string;
  text: string;
}
const KEPT = 30;
let count = 0;
const log: Happening[] = [];
/** type "message": what the player was told. */
export function happened(type: string, text = "") {
  log.push({ n: ++count, type, text });
  if (log.length > KEPT) log.shift();
}
/** These end a wait for something else: whoever flies has to know at once. */
const ALARMS = new Set([
  "alarm",
  "burnout",
  "overheat",
  "hazard",
  "tornOff",
  "broken",
  "split",
  "chuteTorn",
  "batteryEmpty",
  "touchdown",
  "destroyed",
]);

// ---- Waiting ------------------------------------------------------------------------------------
/** Agents' tools give up on a call after about 20 s. */
const LONGEST = 15;
/** How long after an order the ship is looked at, ms: the sim has had it by then. */
const SETTLE = 350;
/** And this long at most for a burn to be worked out, ms. */
const WORKED_OUT = 4000;
/** The game isn't put to sleep behind another tab this long after an order, ms. */
const AWAKE = 60_000;
let lastRun = -Infinity;
const waits = new Set<() => void>();
/** For every snapshot, so a wait ends, and a mod hears, within a sixtieth of a second. */
export function tickCommands() {
  for (const poll of [...waits]) poll();
  if (watches.length && host) look(host);
}
export const commandsBusy = () =>
  waits.size > 0 || performance.now() - lastRun < AWAKE;

// ---- Taking turns ---------------------------------------------------------------------------------
/** The game stands still between the calls of an agent, which may think for longer than a rocket can wait. */
let turns = false;
/** Orders being carried out. */
let running = 0;
/** Nothing heard for so long, ms: whoever took turns is gone, and the game goes on for the player. */
const GONE = 300_000;
let gone: ReturnType<typeof setTimeout> | undefined;
export const thinking = () => turns && running === 0 && waits.size === 0;
/** The five minutes start over. */
function countDown() {
  clearTimeout(gone);
  if (turns) gone = setTimeout(endTurns, GONE);
}
/** The player flies, or nobody is there any more. */
export function endTurns() {
  if (!turns) return;
  turns = false;
  countDown();
  host?.rest();
}
const TURNS: Command = {
  name: "take_turns",
  description:
    "Whether the game stands still between your calls. On, no time passes while you think: it passes only while an order is carried out, so let it pass with wait_until. In a world of the player's own only. It ends by itself after five minutes without a call.",
  input: { on: { type: "boolean", description: "On or off" } },
  anywhere: true,
  run: ({ on }, who) => {
    if (who?.who === "mod") throw new Error("Only an agent takes turns");
    turns = on as boolean;
    countDown();
    host?.rest();
    return turns
      ? "The game stands still until you call. Time passes in wait_until"
      : "The game goes on while you think";
  },
};
addCommand(TURNS);

const numbersOf = (s: FlightState) =>
  Object.entries({ ...s, ...s.readings })
    .filter(([, v]) => v === null || typeof v === "number")
    .map(([key]) => key)
    .filter(
      (key) =>
        ![
          "next_stage",
          "target",
          "target_position",
          "target_velocity",
          "target_port",
          "next_body",
        ].includes(key),
    );
type Test = (s: FlightState, news: Happening[]) => boolean;
const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
};
/** "altitude > 10000", taken apart. Null: it isn't written like that. */
function comparison(text: string) {
  const m = /^\s*([\w.-]+)\s*([<>]=?)\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const key = m[1];
  const valueOf = (s: FlightState) =>
    Object.hasOwn(s.readings, key)
      ? s.readings[key]
      : s[key as keyof FlightState];
  return {
    /** Throws if the flight state has no such number. */
    check: (s: FlightState) => {
      const v = valueOf(s);
      if (v !== null && typeof v !== "number")
        throw new Error(
          `"${key}" isn't a number in the flight state. These are: ${numbersOf(s).join(", ")}`,
        );
    },
    holds: (s: FlightState) => {
      const v = valueOf(s);
      return typeof v === "number" && COMPARE[m[2]](v, +m[3]);
    },
  };
}
/** "altitude > 10000", "pointed", or what happens: "burnout". */
function testOf(text: string, now: FlightState): Test {
  const c = comparison(text);
  if (c) {
    c.check(now);
    return c.holds;
  }
  const word = text.trim();
  if (word === "pointed") return (s) => !s.turning;
  if (!WORDS.includes(word))
    throw new Error(
      `Can't wait for "${word}". Use "altitude > 10000", or one of: pointed, ${WORDS.join(", ")}`,
    );
  return (_, news) => news.some((e) => e.type === word);
}
// ---- What mods want to hear of (p.when), for as long as the game runs ------------------------------
interface Watch {
  check: (s: FlightState) => void;
  holds: (s: FlightState) => boolean;
  tell: (s: FlightState) => void;
  /** Runs what is a mod's own; if that throws, the mod is off. False: it is. */
  guard: (run: () => void) => boolean;
  checked: boolean;
  /** It held when last looked at. */
  held: boolean;
}
const watches: Watch[] = [];
let watched = NaN;
export function watch(
  condition: string,
  tell: Watch["tell"],
  guard: Watch["guard"],
) {
  const c = comparison(condition);
  if (!c)
    throw new Error(
      `"${condition}" isn't a condition. Write it like "altitude > 10000"; for what happens, such as burnout, use p.on`,
    );
  const mine: Watch = { ...c, tell, guard, checked: false, held: false };
  watches.push(mine);
  return () => {
    const i = watches.indexOf(mine);
    if (i >= 0) watches.splice(i, 1);
  };
}
function look(h: CommandHost) {
  const s = h.state();
  if (!s) return;
  if (watched !== h.flight()) {
    watched = h.flight();
    for (const w of watches) w.held = false;
  }
  for (const w of [...watches]) {
    if (!w.checked) {
      w.checked = true;
      w.guard(() => w.check(s));
    }
    const held = w.held;
    w.held = w.holds(s);
    if (w.held && !held) w.guard(() => w.tell(s));
  }
}

const JOINS = new Set(["dock", "undock"]);
const WORDS = [
  ...ALARMS,
  "countdown",
  "ignition",
  "liftoff",
  "stage",
  "airOut",
  "airIn",
  "soi",
  "burnDone",
  ...JOINS,
];

interface Seen {
  /** The last it was told of. */
  seen: number;
}
interface Done {
  ok: boolean;
  say: string;
  image?: string;
}
const newsFor = (c: Seen) => log.filter((e) => e.n > c.seen);

function waitUntil(
  h: CommandHost,
  who: Who,
  caller: Seen,
  args: CommandArgs,
  signal?: AbortSignal,
): Promise<Done> {
  const now = h.state()!;
  const tests = (args.until as string[]).map((text) => ({
    text,
    met: testOf(text, now),
  }));
  const then = args.then as string | undefined;
  const act = then ? commandOf(then, who) : null;
  if (act && (isWait(act) || act.anywhere))
    throw new Error(`A wait can't end in "${then}"`);
  const thenArgs = (args.then_args as CommandArgs | undefined) ?? {};
  if (act) {
    const bad = misfit(act.input, thenArgs);
    if (bad) throw new Error(bad);
  }
  const flight = h.flight();
  const joins = tests.some((t) => JOINS.has(t.text.trim()));
  let began: number | null = null;
  return new Promise((done) => {
    const not = act ? `, so "${then}" was not done` : "";
    const stop = (ok: boolean, say: string) => {
      waits.delete(poll);
      clearTimeout(timer);
      signal?.removeEventListener("abort", taken);
      done({ ok, say });
    };
    const taken = () => stop(false, `Called off${not}`);
    const poll = () => {
      const news = newsFor(caller);
      const other = h.flight() !== flight;
      // Docking and undocking start another flight, and are told a moment after it has begun.
      const joined = other && news.some((e) => JOINS.has(e.type));
      if (other && joins && !joined) {
        began ??= performance.now();
        if (performance.now() - began < 2000) return;
      }
      const why = other && !joined ? "Another flight has begun" : h.blocked();
      const s = h.state();
      if (why || !s) return stop(false, `${why ?? "No flight"}${not}`);
      const met = tests.find((t) => t.met(s, news));
      if (met) {
        if (!act) return stop(true, `Reached: ${met.text}`);
        // Through the door, as whoever waits: checked and logged like any other. Those of a flight are done at
        // once, and so is a refusal; one that takes longer isn't waited for.
        waits.delete(poll);
        void Promise.race([
          ask(who, act.name, thenArgs),
          pause(0).then(() => null),
        ]).then((r) =>
          r && !r.ok
            ? stop(false, `Reached: ${met.text}, but ${r.say}`)
            : stop(true, `Reached: ${met.text}. Did: ${then}`),
        );
        return;
      }
      const bad = news.find((e) => ALARMS.has(e.type));
      if (bad) stop(false, `Stopped waiting: ${bad.type}${not}`);
    };
    const timer = setTimeout(
      () => stop(false, `Not yet${not}. Call again to go on waiting`),
      Math.min(LONGEST, (args.seconds as number | undefined) ?? LONGEST) * 1000,
    );
    signal?.addEventListener("abort", taken);
    waits.add(poll);
    if (signal?.aborted) taken();
    else poll();
  });
}
const WAIT: Command = {
  name: "wait_until",
  description: `Wait for the first of several things, and then, if asked, do something the same instant: far quicker than answering and being asked again. Ends early if something goes wrong, and after ${LONGEST} s at most: then call it again.`,
  input: {
    until: {
      type: "array",
      items: { type: "string" },
      description: `Any of these ends it: a number in the flight state compared ("altitude > 10000", "apoapsis >= 80000", "fuel < 1", "to_burn < 30", "closest_distance < 5000"), "pointed" (done turning), or something that happens: ${WORDS.join(", ")}`,
    },
    then: {
      type: "string",
      optional: true,
      description: 'A command to carry out at that moment, such as "stage"',
    },
    then_args: {
      type: "object",
      optional: true,
      description: 'What that command is given, such as {"percent": 0}',
    },
    seconds: {
      type: "number",
      optional: true,
      min: 0,
      max: LONGEST,
      description: "Give up after this many real seconds",
    },
  },
  run: () => {}, // (waiting() has it: it takes time, and needs to know who asks)
};
addCommand(WAIT);
const isWait = (c: Command) => c.name === WAIT.name;
/** Whose job it is, if answer() asked: read once, as it starts. */
function taken() {
  const mine = job;
  job = null;
  return mine;
}
/** The wait's run. */
async function waiting(args: CommandArgs, who: Who) {
  if (!host) throw new Error("The game is still loading");
  const mine = taken();
  const why = host.blocked();
  if (why) throw new Error(why);
  if (!mine) stir();
  const seen = mine?.seen ?? waited.get(who.id) ?? { seen: count };
  const d = await waitUntil(host, who, seen, args, mine?.signal);
  if (!mine) waited.set(who.id, { seen: count });
  if (!d.ok) throw new Error(d.say);
  return d.say;
}
/**
 * An order given at the door itself, as a mod in a wall does, not through `commands.run`: the game stays awake behind another
 * tab for it all the same, an order with `gives` answers with data, and `flight_state` with the state itself, once no planned
 * burn is still being worked out.
 */
function atDoor(c: Command, args: CommandArgs, who: Who) {
  stir();
  if (c.name === "flight_state") return settledState();
  return c.gives ? c.gives(args) : c.run(args, who);
}
function stir() {
  lastRun = performance.now();
  host?.wake();
}
async function settledState() {
  if (!host) throw new Error("The game is still loading");
  const until = performance.now() + WORKED_OUT;
  while (!host.settled() && performance.now() < until) await pause(50);
  return host.state();
}

// ---- Running one --------------------------------------------------------------------------------
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** An agent may say a mod's command as its tool is called, with `_` for the dot. */
function commandOf(name: string, who: Who): Command {
  const c =
    all.get(name) ??
    all.get(was.get(name) ?? "") ??
    (who.who === "agent"
      ? [...all.values()].find((x) => x.name.replace(".", "_") === name)
      : undefined);
  if (!c) throw new Error(`There is no command "${name}"`);
  return c;
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** False: the wait ran out with a burn still being worked out. */
async function settle(h: CommandHost) {
  await h.caughtUp(true);
  const until = performance.now() + WORKED_OUT;
  await pause(SETTLE);
  while (!h.settled() && performance.now() < until) await pause(50);
  return h.settled();
}
async function carryOut(
  who: Who,
  caller: Seen,
  name: string,
  args: CommandArgs,
  signal?: AbortSignal,
): Promise<Done> {
  if (!host) return { ok: false, say: "The game is still loading" };
  try {
    const c = commandOf(name, who);
    const why = host.closed() ?? (c.anywhere ? null : host.blocked());
    if (why) return { ok: false, say: why };
    // An agent guesses names, and would take the answer for what it asked.
    const odd =
      who.who === "agent" && Object.keys(args).find((k) => !c.input?.[k]);
    if (odd)
      return {
        ok: false,
        say: `"${c.name}" takes no "${odd}", only: ${Object.keys(c.input ?? {}).join(", ") || "nothing"}`,
      };
    // (the ship may still be flying behind the question)
    const asks = host.question();
    if (!c.readOnly && !c.anywhere && asks && !asks.goesOn)
      return {
        ok: false,
        say: asks.player
          ? "The game asks the player something first: they have to answer it"
          : "The game asks something first: use answer_question",
      };
    host.wake();
    job = { seen: caller, signal };
    const asking = ask(who, c.name, args); // (the gate checks who may, and the arguments)
    job = null; // (its run has read it by now, or it was refused)
    const r = await asking;
    if (!r.ok) return { ok: false, say: r.say };
    const out = r.out;
    const done: Done =
      out && typeof out === "object"
        ? { ok: true, say: "", ...out }
        : { ok: true, say: r.say };
    if (isWait(c) && !args.then) return done;
    if (c.readOnly || (await settle(host))) return done;
    const late =
      "Not settled: a burn is still being worked out, so ask again with flight_state";
    return { ...done, say: done.say ? `${done.say}\n${late}` : late };
  } catch (e) {
    return { ok: false, say: reason(e) };
  }
}
async function answer(
  who: Who,
  caller: Seen,
  name: string,
  args: CommandArgs,
  signal?: AbortSignal,
): Promise<CommandAnswer> {
  lastRun = performance.now();
  clearTimeout(gone);
  const looks = all.get(name)?.readOnly && name !== WAIT.name;
  if (!looks) running++;
  host?.rest();
  const done = await carryOut(who, caller, name, args, signal);
  if (!looks) running--;
  host?.rest();
  await host?.caughtUp(false); // (after rest: where the game now stands, if it stands still)
  countDown();
  lastRun = performance.now();
  host?.answering();
  const events = newsFor(caller).map((e) =>
    e.type === "message" ? e.text : e.text ? `${e.type} (${e.text})` : e.type,
  );
  caller.seen = count;
  return {
    ...done,
    events,
    state: host?.state() ?? null,
    question: host?.question() ?? null,
  };
}

/** One for each mod: what it has been told of is its own. */
export function commandsFor(mod: string): Commands {
  const caller: Seen = { seen: count };
  const me = builtin(mod, canOf(mod));
  return {
    get closed() {
      return host ? host.closed() : "The game is still loading";
    },
    get list() {
      return [...all.values()].map((c) => ({
        name: c.name,
        description:
          c === WAIT && readings.size
            ? `${c.description} Mods add these numbers to the flight state: ${[...readings].map(([k, r]) => `${k} (${r.description})`).join(", ")}.`
            : c.description,
        input: c.input ?? {},
        was: c.was ?? "",
        readOnly: !!c.readOnly,
        anywhere: !!c.anywhere,
      }));
    },
    run: (name, args = {}, opts = {}) =>
      // only the agent's own mod may speak for the agent
      answer(
        opts.asAgent && mod === "agent" ? agent : me,
        caller,
        name,
        args,
        opts.signal,
      ),
  };
}
