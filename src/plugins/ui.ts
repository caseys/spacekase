import * as THREE from "three/webgpu";
import type { PlayOpts } from "../audio/engine";
import { onSimEvent } from "../sim/events";
import type { Snapshot, ToSim } from "../sim/protocol";
import type { Compiled } from "../vessel/craft";
import type { Vec3 } from "../sim/vec";
import type { WhereThing } from "../wall/where";
import type { ShipView } from "./shipViews";
import type {
  BodyView,
  ModCtx,
  SeasonNow,
  SiteView,
  UiCtx,
  UiEventMap,
  UiPlugin,
} from "./api";
import type { Design } from "../vessel/shipPlan";
import { setModuleGuard } from "../modules";
import {
  ask,
  builtin,
  drop,
  entriesList,
  entryOf,
  heardBy,
  listen,
  set,
  tell,
} from "../gate/door";
import "../gate/page";
import { carriedNow } from "../gate/items";
import { answersTo, wanted } from "../gate/modules";
import { LOOKS, lookNow } from "../gate/look";
import { surface, unlisted, type Parts } from "../gate/surface";
import { ahead } from "../gate/before";
import { build, type CommandOpts, type Io } from "../wall/ctx";
import { addWalls, figuresFrom, onReplaced, replacedBy } from "../gate/walled";
import { onPlace, place, runsIn } from "../app/places";
import { addPanel } from "../ui/modPanels";
import {
  broke,
  builtinWalls,
  hostedWalls,
  inWorld,
  installed,
  loadSide,
  canOf,
} from "./manifests";
import { Registry, isNum } from "./registry";
import { titleScreen } from "./title";
import { worldObjects } from "./worldObjects";
import { modelOf } from "../render/models";
import {
  addCommand,
  addReading,
  commandsFor,
  instruments,
  watch,
} from "./commands";
import { keepSettings, settingsOf } from "./settings";
import { earned } from "./narration";
import type { Moment } from "../app/narrator";

/** The narrator (app/narrator.ts), as plugins are lent it. */
interface Narrator {
  begin(m: Moment): void;
  end(id: string): void;
}
/** What main.ts lends to plugins, once it is up. */
export interface UiHost {
  flight(): Snapshot | null;
  craft(): Compiled;
  design(): Design | null;
  toSim(m: ToSim): void;
  message(text: string): void;
  playSound(id: string, opts?: PlayOpts): void;
  playSong(url: Promise<string>): void;
  singing(): boolean;
  ships(): ShipView[];
  sites(): SiteView[];
  bodies(): BodyView[];
  time(): number;
  /** News `now`: time, warp, shown, closed, singing. */
  now(): { warp: number; shown: boolean; closed?: string; singing: boolean };
  ahead(): (time: number) => {
    ships: ShipView[];
    sites: SiteView[];
    bodies: BodyView[];
  };
  /** Where a ship, site or body is at a time (src/wall/where.ts), from the game's own figures. */
  where(thing: WhereThing, time: number): Vec3;
  ground: UiCtx["ground"];
  season(): SeasonNow;
  seasonAt(body: string, latitude: number): SeasonNow;
  world(plugin: string): Record<string, any>;
  keep(): void;
  narrator: Narrator;
}
let host: UiHost | null = null;
export const setUiHost = (h: UiHost) => {
  host = h;
  // In dev: which entries open to mods have no line in src/gate/surface.ts, and which lines have no entry.
  if (import.meta.env?.DEV)
    setTimeout(() => {
      const gaps = unlisted(entriesList());
      if (gaps) console.warn(`[surface]\n${gaps}`);
    }, 3000);
};
const need = () => {
  if (!host)
    throw new Error(
      "The game is still loading: use ctx inside events, not while setting up",
    );
  return host;
};

// ---- The parts of ctx (the plan's 2.6), by direct calls: the same lines as in a mod's wall (src/wall/ctx.ts) -----------
/** What a read gives, by the gate's name. */
const reads: Record<string, (id: string) => unknown> = {
  "now:warp": () => need().now().warp,
  "now:shown": () => need().now().shown,
  "now:closed": () => need().now().closed,
  "now:singing": () => need().now().singing,
  figures: () => instruments(),
  stores: () => need().flight()?.stores ?? null,
  carried: () => carriedNow().carried,
  ships: () => need().ships(),
  bodies: () => need().bodies(),
  sites: () => need().sites(),
  season: () => need().season(),
  now: () => need().time(),
  design: () => need().design(),
  earned: () => earned(),
  crew: () => lookNow("crew").crew,
  docked: () => lookNow("docked").docked,
  power: () => lookNow("power").power,
  parts: () => lookNow("parts").parts,
  joints: () => lookNow("joints").joints,
  buttons: () => lookNow("buttons").buttons,
  kept_world: (id) => need().world(id),
  kept_settings: (id) => settingsOf(id),
};
/**
 * The news a part hears is named `<part>_<word>` in the gate where the word is a command's too (`ship_stage`); the hook
 * of the page keeps the plain word.
 */
const hookOf = (gate: string) => (gate === "ship_stage" ? "stage" : gate);
const gateOf = (hook: string) => (hook === "stage" ? "ship_stage" : hook);
/** News the gate alone tells, never the page's hooks: the copies of the beat, and what is told to one mod. */
const GATE_ONLY = new Set<string>([...LOOKS, "autoStepRun", "press"]);
/** How a built-in mod hears: the registry's `on`, kept as its setup goes by. */
const ears = new Map<
  string,
  (name: string, fn: (info: any) => void) => () => void
>();
const made = new Map<string, Parts>();
/** The parts of a mod, made once. `setHold` is the mod's `p.set`; `command` its `p.command`. */
function partsOf(
  id: string,
  setHold: (name: string, is: unknown) => void,
  command: (
    name: string,
    fn: (args: any) => unknown,
    opts?: CommandOpts,
  ) => () => void,
) {
  let parts = made.get(id);
  if (parts) return parts;
  const io: Io = {
    me: { id, can: canOf(id) ?? [] },
    read: (gate, name) => (reads[`${gate}:${name}`] ?? reads[gate])?.(id),
    hear: (gate, fn) => {
      if (!GATE_ONLY.has(gate)) return ears.get(id)!(hookOf(gate), fn);
      const r = listen(builtin(id), gate, (info) => {
        if (!uiHooks.isOff(id) && runsIn(installed.get(id)?.runs, place()))
          uiHooks.attempt(id, gate, () => fn(info));
      });
      if (!r.ok) throw new Error(r.say);
      return r.off;
    },
    ask: async (gate, args) => {
      const mute = mutes(id, gate);
      if (mute === "refuse") throw new Error(whyMuted(id));
      if (mute) return undefined;
      const r = await ask(builtin(id, canOf(id)), gate, args);
      if (!r.ok) throw new Error(r.say);
      return r.out;
    },
    hold: setHold,
    before: (gate, fn) => {
      const r = ahead(builtin(id, canOf(id)), gate, fn);
      if (!r.ok) throw new Error(r.say);
      return r.off;
    },
    save: () => {
      need().keep();
      keepSettings();
    },
    begin: (fn) => ears.get(id)!("begin", fn),
    // (a mod on the page is never told it ends)
    end: () => () => {},
    where: (thing, time) => need().where(thing, time),
    command,
  };
  made.set(id, (parts = build(surface, io) as unknown as Parts));
  return parts;
}

/**
 * One of ours that another mod replaces goes on hearing the game, so that it knows how things stand if it has to take over,
 * but nothing it says or does arrives: the values it holds are kept here meanwhile, and set again then.
 */
const muted = new Set<string>();
const said = new Map<
  string,
  { has: Map<string, unknown>; again: () => void }
>();
const whyMuted = (id: string) => {
  const by = replacedBy(id);
  return `${(by && installed.get(by)?.name) ?? "Another mod"} does its work`;
};
/** What it orders is refused. What it shows comes to nothing. What it only looks at is answered. */
function mutes(id: string, gate: string): "refuse" | "drop" | null {
  if (!muted.has(id)) return null;
  const g = entryOf(gate)?.group;
  return g === "look" || g === "own" ? null : g === "show" ? "drop" : "refuse";
}
onReplaced(() => {
  for (const [id, { again }] of said) {
    const now = replacedBy(id) !== null;
    if (now === muted.has(id)) continue;
    if (now) {
      muted.add(id);
      drop(id);
    } else {
      muted.delete(id);
      again();
    }
  }
});
const failed = (plugin: string, where: string, e: unknown) => {
  broke.set(plugin, `${where}: ${String(e)}`);
  drop(plugin); // what it set falls away
  host?.message(
    `Plugin "${plugin}" failed (${where}) and is off until the next launch`,
  );
};
/** A mod's ctx: what is the page's own, and the parts. */
function withParts(id: string, ctx: UiCtx): ModCtx {
  const parts = made.get(id);
  if (!parts) return ctx as ModCtx;
  for (const [k, v] of Object.entries(parts))
    Object.defineProperty(ctx, k, { enumerable: true, value: v });
  return ctx as ModCtx;
}
/** The game's commands, for a mod on the page: while it is muted, its orders are refused. */
function commandsOf(id: string) {
  const c = commandsFor(id);
  const run = c.run.bind(c);
  c.run = async (name, args, opts) =>
    mutes(id, name)
      ? {
          ok: false,
          say: whyMuted(id),
          events: [],
          state: instruments(),
          question: null,
        }
      : run(name, args, opts);
  return c;
}
export const uiHooks = new Registry<UiEventMap, ModCtx>(
  (id) =>
    withParts(id, {
      commands: commandsOf(id),
      get flight() {
        return need().flight();
      },
      get craft() {
        return need().craft();
      },
      playSound: (s, o) => need().playSound(s, o),
      model: (file) => modelOf(id, file),
      ground: (body, place) => need().ground(body, place),
      get title() {
        return titleScreen.of(id);
      },
      addObject: (o, place) => worldObjects.add(id, o, place),
    }),
  (plugin, where, e) => {
    worldObjects.drop(plugin);
    titleScreen.drop(plugin);
    host?.toSim({ type: "pluginOff", plugin });
    failed(plugin, where, e);
  },
  // The title belongs to no world yet.
  (event) => event === "title",
  // News only where the mod runs; `title` and `begin` are the moves between places themselves.
  (id, event) =>
    event === "title" ||
    event === "begin" ||
    runsIn(installed.get(id)?.runs, place()),
);
// What the page tells its mods is told to the walled ones through the gate too, when one listens. (`alarm` goes to the
// mod that made it only: main.ts.)
const emitHere = uiHooks.emit.bind(uiHooks);
uiHooks.emit = (name, info) => {
  emitHere(name, info);
  const gate = gateOf(String(name));
  if (gate !== "alarm" && heardBy(gate)) tell(gate, info);
};
setModuleGuard(uiHooks);
loadSide(
  {
    ...import.meta.glob<(p: UiPlugin) => void>("/plugins/*/ui.ts", {
      eager: true,
      import: "default",
    }),
  },
  (id, f) =>
    uiHooks.load(id, (p) => {
      ears.set(id, (name, fn) => p.on(name as keyof UiEventMap, (e) => fn(e)));
      const command: UiPlugin["command"] = (c) =>
        addCommand(
          {
            ...c,
            run: (args) => {
              if (muted.has(id)) throw new Error(whyMuted(id));
              return c.run(args, uiHooks.ctx(id));
            },
          },
          id,
        );
      const has = new Map<string, unknown>();
      said.set(id, {
        has,
        again: () => {
          for (const [name, is] of has) hold(name, is);
        },
      });
      const hold = (name: string, is: unknown) => {
        if (is === null) has.delete(name);
        else has.set(name, is);
        if (muted.has(id)) return;
        void (
          broke.has(id)
            ? Promise.resolve({ ok: true, say: "" }) // failed: its timers may still run, and set nothing
            : set(builtin(id, canOf(id)), name, is)
        ).then((r) => {
          // (the same again is not a fault)
          if (!r.ok && r.say !== "Nothing has changed")
            uiHooks.fail(id, `set ${name}`, new Error(r.say));
        });
      };
      return f({
        ...p,
        panel: (panel) =>
          addPanel(id, {
            panel,
            ctx: () => uiHooks.ctx(id),
            off: () => uiHooks.isOff(id) || muted.has(id) || !inWorld(id),
            run: (what, f) => uiHooks.attempt(id, what, f),
          }),
        command,
        set: hold,
        reading: (name, description, fn) =>
          addReading(`${id}.${name}`, description, () => {
            let now: number | null = null;
            if (muted.has(id)) return now;
            uiHooks.attempt(id, `reading ${name}`, () => {
              const v = fn(uiHooks.ctx(id));
              if (v !== null && !isNum(v))
                throw new Error(`returned an unusable value: ${String(v)}`);
              now = v;
            });
            return now;
          }),
        when: (condition, fn) =>
          watch(
            condition,
            (s) => fn(s, uiHooks.ctx(id)),
            (run) => uiHooks.attempt(id, `when ${condition}`, run),
          ),
        three: THREE,
        ctx: partsOf(id, hold, (name, fn, opts) =>
          command({
            name,
            description: opts?.description ?? "",
            input: opts?.input as any,
            readOnly: opts?.readOnly,
            run: (args) => fn(args) as any,
          }),
        ),
      });
    }),
);
// The mods the player added run in walls of their own, never here. So do reach, recorder and reminders, of ours. A wall
// asks for what its mod kept as it starts, and that is in the world: so they are handed over when the title is left (`begin`),
// or the player is anywhere else (a game started by `?start=` has no `begin`). Where each runs is then up to the place (src/gate/walled.ts).
figuresFrom(instruments);
let walls = false;
const startWalls = () => {
  if (walls) return;
  walls = true;
  addWalls([...builtinWalls(), ...hostedWalls()]);
};
onPlace((p) => {
  if (p !== "title") startWalls();
});
const emitThere = uiHooks.emit.bind(uiHooks);
uiHooks.emit = (name, info) => {
  emitThere(name, info);
  if (name === "begin") startWalls();
};

answersTo((a) => need().toSim({ type: "work", ...a }));
onSimEvent((e) => {
  if (e.type === "plugin" && e.plugin === "modules")
    wanted(e.data as Parameters<typeof wanted>[0], true);
  else if (e.type === "plugin") uiHooks.deliver(e.plugin, e.name, e.data);
  else if (e.type === "pluginError") {
    console.error(
      `Plugin "${e.plugin}" failed in the sim (${e.where}): ${e.error}`,
    );
    uiHooks.disable(e.plugin);
    worldObjects.drop(e.plugin);
    titleScreen.drop(e.plugin);
    failed(e.plugin, e.where, e.error);
  } else
    (uiHooks.emit as (n: string, i: unknown) => void).call(uiHooks, e.type, e);
});
