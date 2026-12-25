/**
 * walled.ts: the host of a player's mod's wall (the plan's 4.1 and 2.4).
 *
 * What it is for: a player's code runs in a hidden sandboxed iframe of /wall.html, never on this page. This starts
 * and stops that iframe, carries its batches to the gate's door as the mod (so the mod's permissions and the limits
 * of limits.ts hold), and carries news and answers back, one batch a frame at most. A wall that doesn't answer a
 * ping for ten seconds while the page is shown is stopped and the player is told.
 * What it owns: the walls that are running, their ping, and the size limit of a batch.
 *
 * The wire is src/wall/wire.ts. The news `gate.limit` (info `{say}`) tells the mod's maker what was refused or left out.
 */
import { ahead, type Answer } from "./before";
import { ask, drop, listen, set } from "./door";
import { answered, forget, missed, news, raise, refusedLine } from "./limits";
import { record } from "./log";
import type { FromFrame, HostItem, ModItem, ToFrame } from "../wall/wire";
import { mod, type Caller, type Group } from "./table";
import { addCommand } from "../plugins/commands";
import type { Field } from "./shape";
import { onPlace, place, runsIn } from "../app/places";

type Item = HostItem;

/** A batch of more items than this, or more text than this, is refused back whole. */
const MOST_ITEMS = 500;
const MOST_BYTES = 2_000_000;
/** Bytes of pictures in a batch (src/gate/picture.ts takes 4 MB each). */
const MOST_BINARY = 20_000_000;
/** Messages a second from one wall: the thin layer sends a batch a frame and a pong a second. More is a mod posting by itself, and is stopped. */
const MOST_MESSAGES = 300;
/** Not ready this long after it was started: stopped. */
const SLOW_START = 60_000;
/** Silent this long while the page is shown: stopped. */
// (a busy computer leaves a worker waiting for seconds: that is not the mod's doing. Many games at once, played by agents: each is slower still)
const SILENT = import.meta.env?.VITE_AGENTS_ONLINE ? 60_000 : 10_000;
/** A mod told it ends has this long, ms, to send what it keeps. */
const END = 150;
/** A mod's news a frame at most. */
const FRAME = 1000 / 60;

/** The most commands of its own a mod may define, and how long a call waits for the mod's reply, ms. */
const MOST_COMMANDS = 32;
const REPLY = 10_000;
const KINDS = ["number", "string", "boolean", "array", "object"];
/** A command's input as a mod says it, kept only if it is a shape of fields; or why not. */
function shapeOf(input: unknown): Record<string, Field> | string | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return "input must be an object of fields";
  const out: Record<string, Field> = {};
  for (const [k, f] of Object.entries(input as Record<string, any>)) {
    if (!KINDS.includes(f?.type)) return `input.${k} needs a type`;
    out[k] = {
      type: f.type,
      description: String(f.description ?? "").slice(0, 300),
      optional: f.optional === true || undefined,
      enum: Array.isArray(f.enum) ? f.enum.map(String) : undefined,
      min: Number.isFinite(f.min) ? f.min : undefined,
      max: Number.isFinite(f.max) ? f.max : undefined,
    };
  }
  return out;
}
/** What a wall's mod defined: how to take each back, and the calls it hasn't answered yet. */
interface Own {
  offs: Map<string, () => void>;
  calls: Map<number, (r: { ok: boolean; say?: string }) => void>;
  /** Questions the game put to the mod that wait for its verdict. */
  asks: Map<number, (a: Answer) => void>;
  n: number;
}
const owns = new Map<string, Own>();
const ownOf = (id: string) => {
  let o = owns.get(id);
  if (!o)
    owns.set(
      id,
      (o = { offs: new Map(), calls: new Map(), asks: new Map(), n: 0 }),
    );
  return o;
};
/** Away with a mod's own commands, and its calls are answered as failed. */
function disown(id: string) {
  const o = owns.get(id);
  if (!o) return;
  for (const off of o.offs.values()) off();
  for (const f of o.calls.values()) f({ ok: false, say: "The mod stopped" });
  for (const f of o.asks.values()) f(undefined); // (no answer is go)
  owns.delete(id);
}

/** Plain data the browser can send, or nothing. */
function plain(v: unknown): unknown {
  try {
    return structuredClone(v);
  } catch {
    return undefined;
  }
}

/** Why a batch can't be taken, or null. */
function tooBig(items: unknown[]): string | null {
  if (items.length > MOST_ITEMS)
    return `A batch of more than ${MOST_ITEMS} items is too big`;
  let bytes: number;
  // A picture's bytes are counted as they are (as text each byte would be ten letters), and have a limit of their own.
  let binary = 0;
  try {
    bytes = JSON.stringify(items, (_, v) => {
      if (!ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer)) return v;
      binary += v.byteLength;
      return 0;
    }).length;
  } catch {
    return "A batch must be plain data";
  }
  return bytes > MOST_BYTES
    ? `A batch of more than ${MOST_BYTES / 1_000_000} MB is too big`
    : binary > MOST_BINARY
      ? `A batch of more than ${MOST_BINARY / 1_000_000} MB of pictures is too big`
      : null;
}

/**
 * What the wall sent, done at the door as the mod. Answers and news that come of it go to `say`. `ears` are the news
 * the mod listens to, by name. Never throws; what is refused is in the gate's log and, for an ask, in its answer.
 */
export function handle(
  c: Caller,
  items: unknown,
  say: (item: HostItem) => void,
  ears = new Map<string, () => void>(),
) {
  if (!Array.isArray(items)) return;
  const no = tooBig(items);
  if (no) {
    // Refused back, never dropped silently: every ask is answered, and the mod's console gets a line.
    record({
      at: performance.now(),
      who: c.id,
      what: "batch",
      kind: "command",
      result: "refused",
      why: no,
      ms: 0,
    });
    for (const it of items.slice(0, MOST_ITEMS))
      if (it?.kind === "ask" && Number.isFinite(it.id))
        say({ kind: "answer", id: it.id, ok: false, say: no });
    say({ kind: "news", news: "gate.limit", info: { say: no } });
    return;
  }
  for (const it of items as ModItem[]) {
    if (typeof it !== "object" || it === null) continue;
    switch (it.kind) {
      case "ask":
        if (typeof it.command !== "string" || !Number.isFinite(it.id)) break;
        void ask(c, it.command, it.args ?? {}).then((r) =>
          say({
            kind: "answer",
            id: it.id,
            ok: r.ok,
            say: r.say,
            data: plain(r.out),
          }),
        );
        break;
      case "set":
        if (typeof it.value === "string") void set(c, it.value, it.is ?? null);
        break;
      case "listen": {
        const name = it.news;
        if (typeof name !== "string") break;
        if (it.on === false) {
          ears.get(name)?.();
          ears.delete(name);
          break;
        }
        if (ears.has(name)) break;
        const r = listen(c, name, (info) => {
          if (news(c)) say({ kind: "news", news: name, info: plain(info) });
        });
        if (r.ok) ears.set(name, r.off);
        break;
      }
      case "define": {
        const o = ownOf(c.id);
        const name = it.name;
        const input = shapeOf(it.input);
        const why =
          typeof name !== "string" || !/^[\w-]{1,40}$/.test(name)
            ? "A command's name is letters, digits, - and _"
            : typeof input === "string"
              ? `${name}: ${input}`
              : o.offs.size >= MOST_COMMANDS && !o.offs.has(name)
                ? `At most ${MOST_COMMANDS} commands of its own`
                : null;
        if (why) {
          say({ kind: "news", news: "gate.limit", info: { say: why } });
          break;
        }
        o.offs.get(name)?.();
        try {
          const off = addCommand(
            {
              name,
              description: String(it.description ?? "").slice(0, 600),
              input: input as Record<string, any> | undefined,
              readOnly: it.readOnly === true,
              run: (args) =>
                new Promise<string>((done, fail) => {
                  const id = ++o.n;
                  const t = setTimeout(() => {
                    o.calls.delete(id);
                    fail(
                      new Error(
                        `${c.id} didn't answer in ${REPLY / 1000} seconds`,
                      ),
                    );
                  }, REPLY);
                  o.calls.set(id, (r) => {
                    clearTimeout(t);
                    o.calls.delete(id);
                    if (r.ok) done(r.say ?? "");
                    else fail(new Error(r.say || "It failed"));
                  });
                  say({ kind: "call", id, name, args: plain(args) });
                }),
            },
            c.id,
          );
          o.offs.set(name, off);
        } catch (e) {
          say({
            kind: "news",
            news: "gate.limit",
            info: { say: String((e as Error).message) },
          });
        }
        break;
      }
      case "undefine":
        owns.get(c.id)?.offs.get(it.name)?.();
        owns.get(c.id)?.offs.delete(it.name);
        break;
      case "before": {
        // Asked for at the start: an action nobody registered for never waits. `ears` falls away with the wall.
        if (typeof it.name !== "string") break;
        const key = `before:${it.name}`;
        if (it.on === false) {
          ears.get(key)?.();
          ears.delete(key);
          break;
        }
        if (ears.has(key)) break;
        const o = ownOf(c.id);
        const r = ahead(
          c,
          it.name,
          (args) =>
            new Promise<Answer>((done) => {
              const id = ++o.n;
              o.asks.set(id, (a) => {
                o.asks.delete(id);
                done(a);
              });
              say({ kind: "asked", id, name: it.name, args: plain(args) });
            }),
        );
        if (r.ok) ears.set(key, r.off);
        else say({ kind: "news", news: "gate.limit", info: { say: r.say } });
        break;
      }
      case "verdict":
        owns.get(c.id)?.asks.get(it.id)?.({
          refuse: typeof it.refuse === "string" ? it.refuse : undefined,
          change: it.change,
        });
        break;
      case "reply":
        owns.get(c.id)?.calls.get(it.id)?.({
          ok: it.ok === true,
          say: typeof it.say === "string" ? it.say : undefined,
        });
        break;
      default:
        break;
    }
  }
}

// ---- The walls ------------------------------------------------------------------------------------------------
interface Wall {
  id: string;
  caller: Caller;
  frame: HTMLIFrameElement;
  /** The frame said "ready". */
  loaded: boolean;
  /** To send when the frame is ready. */
  waiting: ToFrame[];
  out: Item[];
  flush: number | undefined;
  ears: Map<string, () => void>;
  n: number;
  /** performance.now() of the last pong, or of the page being shown again. */
  heard: number;
  timer: number;
  figs: number;
  sent: string;
  /** Told it is to stop: stopped a moment later. */
  ending?: boolean;
  /** performance.now() of the last beat: a late one says this page was held up, not the mod. */
  beatAt: number;
  /** Messages in the second `second`. */
  second: number;
  msgs: number;
}
const walls = new Map<string, Wall>();
/** The code of every wall started, so a stopped one can be switched on again. */
const codes = new Map<string, Code>();
/** Why a mod's wall is not running, for the ones that were started and stopped. */
const stopped = new Map<string, string>();
/** What the wall page may do: nothing is fetched, no socket opened, no script brought in (the plan's 4.1). */
const RULE =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:\">";
const SRC = `${import.meta.env?.BASE_URL ?? "/"}wall.html`;

function send(w: Wall, m: ToFrame) {
  if (!w.loaded) w.waiting.push(m);
  else w.frame.contentWindow?.postMessage(m, "*");
}
function put(w: Wall, item: Item) {
  w.out.push(item);
  w.flush ??= window.setTimeout(() => {
    w.flush = undefined;
    const items = w.out.splice(0);
    if (items.length) send(w, { type: "batch", items });
  }, FRAME);
}

let figures: () => unknown = () => null;
/** Where the figures for walled mods come from (the flight state, as `ctx.instruments`). */
export const figuresFrom = (f: () => unknown) => {
  figures = f;
};

/** The files of a mod's code, and what it said it may do (`can` in its plugin.json). */
export interface Code {
  files: { file: string; code: string }[];
  can?: Group[];
  /** Where it runs (`runs` in its plugin.json); all places if left out. */
  runs?: string[];
}
/** Why a wall is stopped when the player has gone to a place its mod doesn't run in. */
const AWAY = "It doesn't run here";
/**
 * Hands over the walls of the mods that run in a wall, and starts those that run where the player is. From then on the
 * player's moves start and stop them (`onPlace`): moving between places a mod runs in never restarts it.
 */
export function addWalls(list: { id: string; code: Code }[]) {
  for (const { id, code } of list) codes.set(id, code);
  arrive();
}
/** The walls for the place the player is in: those that run here start, the others end. One the player turned off, or that failed, stays off. */
function arrive() {
  const here = place();
  for (const [id, code] of codes) {
    const s = stopped.get(id);
    if (runsIn(code.runs, here)) {
      if (!walls.has(id) && (s === undefined || s === AWAY))
        startWall(id, code);
    } else if (walls.has(id)) stopWall(id, AWAY);
    else if (s === undefined) stopped.set(id, AWAY);
  }
}
if (typeof window !== "undefined") onPlace(arrive);
let started: (id: string) => void = () => {};
/** Told of every wall that runs, and of each that starts after that. For one listener (scene.ts). */
export function onWall(f: typeof started) {
  started = f;
  for (const id of walls.keys()) f(id);
}
/** Starts a mod's wall. Does nothing if it already runs. */
export function startWall(id: string, code: Code) {
  if (walls.has(id)) return;
  codes.set(id, code);
  stopped.delete(id);
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText =
    "position:fixed;left:0;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  const w: Wall = {
    id,
    caller: mod(id, code.can ?? []),
    frame,
    loaded: false,
    waiting: code.files
      .filter((f) => f.file === "ui.js")
      .map((f) => ({
        type: "load",
        id,
        code: f.code,
        can: code.can ?? [],
      })),
    out: [],
    flush: undefined,
    ears: new Map(),
    n: 0,
    heard: performance.now(),
    timer: 0,
    figs: 0,
    sent: "",
    beatAt: performance.now(),
    second: 0,
    msgs: 0,
  };
  walls.set(id, w);
  answered(id);
  started(id);
  // Opened from text, not by address: a worker from a blob doesn't start in a sandboxed page loaded by address (Chromium),
  // but does in one with the page as srcdoc, as the trial did. The rule of the page's header goes in as a meta, first.
  void fetch(SRC)
    .then((r) => r.text())
    .then((html) => {
      if (walls.get(id) === w)
        frame.srcdoc = html.replace("<head>", `<head>${RULE}`);
    })
    .catch(() => halt(id, "Its wall page could not be loaded"));
  document.body.append(frame);
  w.timer = window.setInterval(() => beat(w), 1000);
  // The last figures (ctx.instruments), only when they changed: four times a second at most.
  w.figs = window.setInterval(() => {
    const now = figures();
    const text = now ? JSON.stringify(now) : "";
    if (!w.loaded || text === w.sent) return; // (a flight that ended is told too: no figures)
    w.sent = text;
    put(w, { kind: "figures", is: now ?? null });
  }, 250);
}

/** Once a second: the ping, the count of what was refused and left out, and the check that it answers. */
function beat(w: Wall) {
  const now = performance.now();
  // A page nobody sees is slow to answer, and one that was held up itself (a long load, a tab or computer asleep) has
  // the pong still waiting behind this beat: neither is held against the mod.
  const late = now - w.beatAt > 1500;
  w.beatAt = now;
  if (document.visibilityState !== "visible" || late) {
    w.heard = now;
    return;
  }
  if (!w.loaded) {
    // Its page is still being fetched and started (a slow computer): no ping yet, and a longer wait.
    if (now - w.heard > SLOW_START)
      halt(w.id, "Its wall page could not be started");
    return;
  }
  if (now - w.heard > SILENT) {
    halt(
      w.id,
      `It didn't answer for ${SILENT / 1000} seconds, so it was stopped`,
    );
    return;
  }
  send(w, { type: "ping", n: ++w.n });
  const line = refusedLine(w.id);
  const left = missed(w.id);
  const say = [line, left ? `${left} news left out: over 30 a second` : null]
    .filter(Boolean)
    .join("; ");
  if (say) put(w, { kind: "news", news: "gate.limit", info: { say } });
}

/**
 * Stops a mod's wall, as the plan's 2.4 says of a mod turned off in the middle of a game: the worker ends, its listeners go,
 * and `drop` takes back every value it held, which tells each lane of the game to let go (controls go back to the player's
 * own, its panels, buttons, pictures, cockpit pages and scene go, the game's own thrust, air and limits come back at the next
 * tick). What the mod kept stays with the game, for when it is switched on again; its code stays here for that too.
 */
export function stopWall(id: string, why = "It was turned off", told = true) {
  const w = walls.get(id);
  if (!w || w.ending) return;
  // Told first, so that what it keeps is sent: the wall is taken away a moment later, still heard until then.
  if (told && w.loaded) {
    w.ending = true;
    send(w, { type: "end" });
    setTimeout(() => {
      finish(id, w, why);
      if (why === AWAY) arrive(); // (the player came back in that moment)
    }, END);
    return;
  }
  finish(id, w, why);
}
function finish(id: string, w: Wall, why: string) {
  if (walls.get(id) !== w) return;
  walls.delete(id);
  disown(id);
  stopped.set(id, why);
  clearInterval(w.timer);
  clearInterval(w.figs);
  clearTimeout(w.flush);
  for (const off of w.ears.values()) off();
  w.frame.remove();
  drop(id);
  forget(id);
}
/** Stops a wall that failed, and tells the player (the warning line). */
function halt(id: string, why: string) {
  if (!walls.has(id)) return;
  stopWall(id, why, false); // (it failed or doesn't answer: not told)
  raise({ id, kind: "stopped", why });
}
/** The player turned it off (the warning line, or the Mods list): it stays off until it is switched on again. */
export function turnOff(id: string) {
  if (!walls.has(id)) stopped.set(id, "You turned it off"); // (one away is off too)
  stopWall(id, "You turned it off");
  answered(id);
}
/** Starts a stopped mod's wall again, with the code it had. False if there is none to start. */
export function switchOn(id: string) {
  const c = codes.get(id);
  if (!c || walls.has(id)) return false;
  answered(id);
  if (runsIn(c.runs, place())) startWall(id, c);
  else stopped.set(id, AWAY); // it starts when the player comes to a place it runs in
  return true;
}
/** Whether a mod's wall is running now. */
export const wallRuns = (id: string) => walls.has(id);
/** Whether a mod has code in a wall, running or stopped. */
export const hasWall = (id: string) => codes.has(id);
/** Why a mod that has a wall isn't running it, or null (it runs, or it never had one). */
export const stoppedWhy = (id: string) => {
  const why = stopped.get(id);
  return walls.has(id) || why === AWAY ? null : (why ?? null);
};

/** What the walls say. One handler for all: a message belongs to the wall whose frame sent it. */
if (typeof window !== "undefined")
  window.addEventListener("message", (e: MessageEvent<FromFrame>) => {
    const w = [...walls.values()].find(
      (x) => x.frame.contentWindow === e.source,
    );
    const m = e.data;
    if (!w || typeof m !== "object" || m === null) return;
    // A mod that posts by itself, past the thin layer, could keep this page busy: stopped.
    const sec = Math.floor(performance.now() / 1000);
    if (w.second !== sec) {
      w.second = sec;
      w.msgs = 0;
    }
    if (++w.msgs > MOST_MESSAGES) {
      if (w.msgs === MOST_MESSAGES + 1)
        halt(w.id, `It sent over ${MOST_MESSAGES} messages in a second`);
      return;
    }
    if (m.type === "ready") {
      w.loaded = true;
      w.heard = performance.now(); // (the page was being fetched until now)
      for (const x of w.waiting.splice(0)) send(w, x);
    } else if (m.type === "pong") w.heard = performance.now();
    else if (m.type === "batch") {
      w.heard = performance.now();
      handle(w.caller, m.items, (it) => put(w, it), w.ears);
    } else if (m.type === "fail") {
      halt(w.id, `It failed: ${String(m.why).slice(0, 300)}`);
    }
  });
