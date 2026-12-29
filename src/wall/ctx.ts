import type { Line } from "../gate/surface";
import { makeWhere, type WhereBody, type WhereThing } from "./where";

/**
 * ctx.ts: makes the nine parts of `ctx` (the plan's 2.6) from the lines of src/gate/surface.ts.
 *
 * What it is for: one builder, `build`, used in two places with two ways of reaching the game (`Io`): in the mod's
 * worker (`wallParts`: over the wire's ask, set, listen and news, and the last figures) and on the page for built-in
 * mods (src/plugins/ui.ts: by direct calls). So a mod written for one runs in the other.
 * What it owns: the builder, and what the worker does for it. A new ability needs nothing here: its line is enough.
 *
 * `build` and `wall` are sent as text into the worker's text (frame.ts), so each must use nothing from outside itself.
 */

/** How the parts reach the game. Names are the gate's. */
export interface Io {
  /** The last copy of a thing the game sent; undefined until the first one comes. */
  read(gate: string, name: string): unknown;
  /** Hear news of this name. Returns how to stop. */
  hear(gate: string, fn: (info: any) => void): () => void;
  /** Run a command; resolves with what it gave, or throws the refusal's reason. */
  ask(gate: string, args?: unknown): Promise<any>;
  /** Hold a value (`null` takes it back). */
  hold(gate: string, is: unknown): void;
  /** Send `kept` data to be kept. */
  save(): void;
  /** The mod's data is there: run fn once. Returns how to stop. */
  begin(fn: (info?: any) => void): () => void;
  /** A command of the mod's own, called "<id>.<name>" for everybody, agents too. Returns how to take it away. */
  command(
    name: string,
    fn: (args: any) => unknown,
    opts?: CommandOpts,
  ): () => void;
  /** Be asked before an action (the gate's name). fn gives nothing (go), `{ refuse }` or `{ change }`. Returns how to stop. */
  before(gate: string, fn: (args: any) => unknown): () => void;
  /** Told once, just before the mod is stopped: send what is kept. Returns how to stop hearing. */
  end(fn: (info?: any) => void): () => void;
  /** Where a ship, site or body is at a time, m, root frame, worked out from the last news (src/wall/where.ts). */
  where(thing: WhereThing, time: number): [number, number, number];
  /** The mod's id and what it may do. */
  me: { id: string; can: readonly string[] };
}

/** What a command of a mod's own says of itself: for the agent's tool list and the docs. */
export interface CommandOpts {
  description?: string;
  input?: Record<
    string,
    {
      type: string;
      description?: string;
      optional?: boolean;
      enum?: string[];
      min?: number;
      max?: number;
    }
  >;
  readOnly?: boolean;
}

/** The nine parts, from the lines. */
export function build(
  lines: readonly Line[],
  io: Io,
): Record<string, Record<string, any>> {
  const ctx: Record<string, Record<string, any>> = {};
  for (const l of lines) {
    const part = (ctx[l.part] ??= {});
    if (l.as === "read")
      Object.defineProperty(part, l.name, {
        enumerable: true,
        get: () => io.read(l.gate, l.name),
      });
    else if (l.as === "ask")
      // `ctx.kept.keepOn({ ship }, data)`: a second thing given is the `data` of the first.
      part[l.name] = (args?: any, data?: unknown) =>
        io.ask(l.gate, data === undefined ? args : { ...args, data });
  }
  for (const part of Object.keys(ctx)) {
    const mine = lines.filter((l) => l.part === part);
    const word = (as: string) =>
      mine
        .filter((l) => as.includes(l.as))
        .map((l) => l.name)
        .join(", ");
    const hears = mine.filter((l) => l.as === "hear" || l.as === "read");
    // A part's `on` that asks (`ctx.kept.on({ ship })`) is kept for when it is given an object, not a name.
    const asking = ctx[part].on;
    if (hears.length)
      ctx[part].on = (name: any, fn: (info: any) => void) => {
        if (asking && typeof name === "object") return asking(name);
        const l =
          hears.find((x) => x.name === name && x.as === "hear") ??
          hears.find((x) => x.name === name);
        if (!l)
          throw new Error(
            `ctx.${part}.on: there is no "${name}" to hear. It hears: ${word("hear read")}`,
          );
        return part === "mod" && name === "begin"
          ? io.begin(fn)
          : part === "mod" && name === "end"
            ? io.end(fn)
            : io.hear(l.gate, fn);
      };
    const befores = mine.filter((l) => l.as === "before");
    if (befores.length)
      ctx[part].before = (name: string, fn: (args: any) => unknown) => {
        const l = befores.find((x) => x.name === name);
        if (!l)
          throw new Error(
            `ctx.${part}.before: there is no "${name}" to be asked before. It asks before: ${word("before")}`,
          );
        return io.before(l.gate, fn);
      };
    const holds = mine.filter((l) => l.as === "hold");
    if (holds.length)
      ctx[part].set = (name: string, is: unknown) => {
        const l = holds.find((x) => x.name === name);
        if (!l)
          throw new Error(
            `ctx.${part}.set: there is no "${name}" to hold. It holds: ${word("hold")}`,
          );
        io.hold(l.gate, is);
      };
  }
  ctx.kept ??= {};
  ctx.kept.save = () => io.save();
  ctx.mod ??= {};
  ctx.mod.id = io.me.id;
  ctx.mod.can = io.me.can;
  ctx.mod.command = (
    name: string,
    fn: (args: any) => unknown,
    opts?: CommandOpts,
  ) => io.command(name, fn, opts);
  if (ctx.world)
    ctx.world.positionAt = (thing: WhereThing, time: number) =>
      io.where(thing, time);
  return ctx;
}

/**
 * In the worker, after the thin layer (worker.ts) has made `p` and `ctx`: puts the parts on `ctx`. A thing is heard
 * (and so sent) from its first read or `on`. The mod's kept data is asked for at once, and `begin` waits for it.
 */
function wall(
  make: typeof build,
  locate: ReturnType<typeof makeWhere>,
  lines: readonly Line[],
  g: { p: any; ctx: any; postMessage(m: unknown): void },
) {
  const { p, ctx } = g;
  const post = g.postMessage.bind(g); // (kept in here: the mod has none of its own, worker.ts `strip`)
  // The layer's own way to the gate: kept in here, and taken off what the mod sees below (one spelling: the parts).
  const runGate: (gate: string, args?: unknown) => Promise<any> =
    ctx.commands.run;
  let figures: unknown;
  p.on("figures", (is: unknown) => (figures = is));
  const copy = new Map<string, unknown>();
  /** When each copy came, ms: the clock runs on from it. */
  const came = new Map<string, number>();
  const heard = new Set<string>();
  const kept: Record<string, Record<string, any>> = {
    kept_world: {},
    kept_settings: {},
  };
  const own = (gate: string) => gate in kept || gate === "figures";
  const watch = (gate: string) => {
    if (own(gate) || heard.has(gate)) return;
    heard.add(gate);
    p.on(gate, (info: unknown) => {
      copy.set(gate, info);
      came.set(gate, Date.now());
    });
  };
  const fail = (e: unknown) =>
    post({
      type: "fail",
      why: String((e as Error)?.message ?? e),
      stack: (e as Error)?.stack,
      doing: "begin",
    });

  // Kept data comes first; begin is told once it has.
  const ears = new Set<() => void>();
  let ready = false;
  const run = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      fail(e);
    }
  };
  void runGate("kept", {}).then((a: { ok: boolean; data?: any }) => {
    if (a.ok && a.data) {
      Object.assign(kept.kept_world, a.data.world);
      Object.assign(kept.kept_settings, a.data.settings);
    }
    ready = true;
    for (const fn of [...ears]) run(fn);
  });

  let saving = 0;
  let last = 0;
  Object.assign(
    ctx,
    make(lines, {
      me: { id: ctx.id, can: ctx.can },
      read: (gate, name) => {
        if (gate === "figures") return figures;
        if (gate in kept) return kept[gate];
        watch(gate);
        // A news has one field named as the read is (`ships`), or says it whole (`season`, `stores`); a field left out is none.
        const info = copy.get(gate) as Record<string, any> | undefined;
        if (gate === "season" || gate === "stores") return info;
        if (!info || typeof info !== "object") return undefined;
        // The world's clock runs on between the beats: time and warp × what has passed.
        if (gate === "now" && name === "time")
          return (
            info.time + (info.warp * (Date.now() - came.get(gate)!)) / 1000
          );
        return info[name];
      },
      hear: (gate, fn) => {
        if (gate in kept) return () => {};
        watch(gate);
        return p.on(gate, fn);
      },
      ask: async (gate, args) => {
        const a = await runGate(gate, args);
        if (!a.ok) throw new Error(a.say);
        return a.data;
      },
      hold: (gate, is) => p.set(gate, is),
      before: (gate, fn) => p.before(gate, fn),
      // Once a second at most.
      save: () => {
        if (saving) return;
        saving = setTimeout(
          () => {
            saving = 0;
            last = Date.now();
            p.set("kept_world", { data: kept.kept_world });
            p.set("kept_settings", { data: kept.kept_settings });
          },
          Math.max(0, 1000 - (Date.now() - last)),
        );
      },
      begin: (fn) => {
        ears.add(fn);
        if (ready) void Promise.resolve().then(() => ears.has(fn) && run(fn));
        return () => void ears.delete(fn);
      },
      command: (name, fn, opts) => {
        p.define(name, opts ?? {}, fn);
        return () => p.undefine(name);
      },
      end: (fn) => p.onEnd(fn),
      where: (thing, time) => {
        const held = copy.get(
          thing.flying === undefined ? "sites" : "ships",
        ) as { time: number } | undefined;
        const bodies = (
          copy.get("bodies") as { bodies?: WhereBody[] } | undefined
        )?.bodies;
        // (a planet or moon goes by its own orbit: nothing else has to be told first)
        if (bodies && thing.radius !== undefined)
          return locate(bodies, thing, time, 0);
        if (!bodies || !held) {
          watch("bodies");
          watch("ships");
          watch("sites");
          throw new Error("positionAt: the world has not been told yet");
        }
        return locate(bodies, thing, time, held.time);
      },
    }),
  );
  for (const k of ["id", "can", "commands"]) delete ctx[k];
  delete (g as { p?: unknown }).p;
  // Told that the mod is to stop: what it keeps is sent at once, not in a second.
  p.onEnded(() => {
    if (!saving) return;
    clearTimeout(saving);
    saving = 0;
    p.set("kept_world", { data: kept.kept_world });
    p.set("kept_settings", { data: kept.kept_settings });
  });
}

/** The text that goes into the worker's text after the thin layer: the parts, from these lines. */
export const wallParts = (lines: readonly Line[]) =>
  `(${wall.toString()})(${build.toString()}, (${makeWhere.toString()})(), ${JSON.stringify(lines)}, self);\n`;
