import type { Support } from "../ksp/support";
import {
  choice,
  hosted,
  isOn,
  isOnline,
  nowOn,
  switchOn,
  type HostedMod,
} from "./choices";
import type { Group } from "../gate/table";
import type { Code } from "../gate/walled";
import { checkManifest } from "./manifestCheck";
import { LOOKS, REGISTRY } from "./modRegistry";
import type { Place } from "../app/places";

/** The plugin folders: /plugins/<id>/plugin.json. Loaded in folder-name order, but always after what they name in `needs` and `after`. */
export interface Manifest {
  id: string;
  name: string;
  version: string;
  enabled?: boolean; // on unless false, until the player chooses (src/plugins/choices.ts)
  api: number; // the plugin API it was made for. The game runs any up to its own (PLUGIN_API): the API only grows.
  needs?: string[]; // plugins it can't work without: not loaded if one is missing or off
  after?: string[]; // plugins to load after, when they're there
  replaces?: string[]; // mods whose code stands still while this one is on; their files stay (API 7, src/gate/walled.ts)
  online?: boolean; // false: it stays out of the online world (inWorld, below)
  can?: Group[]; // for a mod with code: what it may do beyond look, own and show: "fly", "physics", "build", "delete", "files" (the gate, src/gate/table.ts)
  runs?: Place[]; // where it runs: "title", "builder", "flight", "map". All four if left out (src/app/places.ts)
  options?: Option[]; // switches of its own in the Mods list
  // For one loaded from a web address, which can't be looked through like a folder here:
  files?: string[]; // every file it has: 'parts/panel.json', 'models/panel.glb'
  author?: string;
  description?: string; // shown in the Mods list (the registry's win)
  support?: Support; // a converted KSP pack: how much of it works here (src/ksp/support.ts)
}
/** on: unless false. season: on by itself only between these days of the year, both included: ["12-01", "01-06"]. */
export interface Option {
  id: string;
  name: string;
  on?: boolean;
  season?: [string, string];
}
/** Raised when the API gains something a mod may come to need, or loses something it may have used: 2 brought the functions that undo hooks, and typed storage; 3 the message interface: p.set instead of override, and `<id>.<name>` for readings; 4 the wall and the parts of ctx (ctx.ship, ctx.world ...) in place of the flat fields of ctx, which are gone; 5 things that stand at a spot on a planet or moon; 6 rain, and each part of the weather by itself; 7 `replaces`; 9 the world's difficulty in the flight state; 10 `mission_record`, what has happened in the world; 11 `fly_ship`, over to another ship of the world; 12 `move_fuel`, fuel between joined ships; 13 suit air in the flight state and in `mission_record`; 14 `move_to`, somebody outside moved by a command; 15 `recover`, what is down taken home by a command; 16 `answer_question` answers whatever is not the player's alone; 17 `translate`, a push with the RCS; runway, take-off, RCS and target figures in the flight state, the take-off in `mission_record`; 18 `open_menu`, and `answer_question` presses the buttons of open menus too; 19 `weld` and `found_base`. */
export const PLUGIN_API = 19;
export const SEASON_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Whether a switch is on before the player has touched it. */
export function optionDefault(o: Option): boolean {
  if (o.on === false || !o.season) return o.on !== false;
  const [from, to] = o.season;
  const now = new Date();
  const day =
    `${now.getMonth() + 1}`.padStart(2, "0") +
    "-" +
    `${now.getDate()}`.padStart(2, "0");
  return from <= to ? day >= from && day <= to : day >= from || day <= to; // (over New Year)
}

const files = import.meta.glob<Manifest>("/plugins/*/plugin.json", {
  eager: true,
  import: "default",
});
const folder = (path: string) => path.split("/")[2];

/**
 * The mods this page has, by id: the ones built in, then the ones added from a web address. One built in that
 * isn't in the registry is somebody's work in progress: it is here only when the game runs from source.
 */
export const installed = new Map<string, Manifest>();
for (const [path, m] of Object.entries(files).sort(([a], [b]) =>
  a < b ? -1 : 1,
)) {
  if (!import.meta.env.DEV && !REGISTRY.has(folder(path))) continue;
  if (m.id !== folder(path))
    console.error(
      `${path}: id "${m.id}" must match its folder name. Not loaded.`,
    );
  else installed.set(m.id, m);
}
for (const [id, h] of Object.entries(hosted)) {
  if (installed.has(id)) {
    console.error(
      `The mod "${id}" from ${h.url} has the same id as one built into the game. Not loaded.`,
    );
  } else installed.set(id, h.manifest);
}
/** Is this one from a web address? */
export const isHosted = (id: string) =>
  !!hosted[id] && installed.get(id) === hosted[id].manifest;
export const onByDefault = (m: Manifest) => m.enabled !== false;

/** Which of the mods running here have failed, and how: for the Mods list. */
export const broke = new Map<string, string>();
/** What else their authors should know: a rule that fits no part. */
export const notes = new Map<string, string[]>();
export const note = (id: string, what: string) => {
  const l = notes.get(id) ?? [];
  if (l.includes(what)) return;
  notes.set(id, [...l, what]);
  console.warn(`${id}: ${what}`);
};
/** A mod's file that can't be used: said in the console, and in the Mods list beside the mod. path: /plugins/<id>/<file>. */
export const notLoaded = (path: string, why: string) => {
  console.error(`${path}: ${why}. Not loaded.`);
  const [, , id, ...rest] = path.split("/");
  notes.set(id, [
    ...(notes.get(id) ?? []),
    `${rest.join("/")}: ${why}. Not loaded`,
  ]);
};
/** Of the mods switched on, which can load, and why the others can't. among: the mods there are. */
export function resolve(on: (m: Manifest) => boolean, among = installed) {
  const active = new Map<string, Manifest>();
  const problems = new Map<string, string>();
  for (const m of among.values()) {
    if (!on(m)) continue;
    const { bad, odd } = checkManifest(m);
    for (const o of odd) note(m.id, o);
    if (bad.length) problems.set(m.id, `Its plugin.json: ${bad.join("; ")}`);
    else if (m.api > PLUGIN_API) {
      problems.set(
        m.id,
        `It needs a newer version of the game (plugin API ${m.api}, this one has ${PLUGIN_API})`,
      );
    } else active.set(m.id, m);
  }
  // Two that replace the same mod would both do its work: the first does.
  const replaced = new Map<string, string>();
  for (const m of active.values()) {
    const twice = m.replaces?.find((id) => replaced.has(id));
    if (twice === undefined)
      m.replaces?.forEach((id) => replaced.set(id, m.name));
    else {
      problems.set(
        m.id,
        `${replaced.get(twice)} already replaces ${among.get(twice)?.name ?? twice}. Turn one of them off`,
      );
      active.delete(m.id);
    }
  }
  // Dropping one plugin can leave another without what it needs, so go round until nothing changes.
  for (let again = true; again;) {
    again = false;
    for (const m of active.values()) {
      const gone = (m.needs ?? []).filter((id) => !active.has(id));
      if (!gone.length) continue;
      problems.set(
        m.id,
        `It needs ${gone.map((id) => among.get(id)?.name ?? id).join(" and ")}, which ${gone.length > 1 ? "aren't" : "isn't"} on`,
      );
      active.delete(m.id);
      again = true;
    }
  }
  return { active, problems };
}
const { active, problems } = resolve((m) => isOn(m.id, onByDefault(m)));
for (const [id, why] of problems)
  console.error(`Plugin "${id}" is not loaded. ${why}.`);
export const isActive = (id: string) => active.has(id);
const builtIn = new Set(Object.values(files));
/** May it be used in the online world? Only one built into the game, unless it says not. */
export const forOnline = (m: Manifest) => builtIn.has(m) && m.online !== false;
/**
 * Has this mod a place in the world being played? One the player added, or that says "online": false, has none in the online
 * world: its code doesn't run, and nothing of it is offered or put there. What ships already have of it stays and works. On the title
 * screen it shows as ever (ui.ts).
 */
export const inWorld = (id: string) => {
  const m = installed.get(id);
  return !isOnline() || !m || forOnline(m);
};

/** Is one of a plugin's own switches on? Kept with the player's other choices, as <plugin>/<option>. Those that only change looks or sound are answered as of now, so ask each time you use it. */
export function optionOn(id: string, option: string): boolean {
  const o = installed.get(id)?.options?.find((x) => x.id === option);
  if (!o) {
    console.warn(`Plugin "${id}" has no option "${option}" in its plugin.json`);
    return false;
  }
  const key = `${id}/${option}`;
  return LOOKS.has(key)
    ? switchOn(key, optionDefault(o))
    : isOn(key, optionDefault(o));
}

// ---- Sharing looks and sound with players played with --------------------------------------------------------------
/** Does this switch change at once, and go to players played with? Only those the registry marks. */
export const isLooks = (id: string, option: string) =>
  LOOKS.has(`${id}/${option}`);
/** Has this mod such switches here? Then it has a sync setting. */
export const hasLooks = (id: string) =>
  !!installed.get(id)?.options?.some((o) => isLooks(id, o.id));
/** Does this mod sync with players played with? The player's setting, else on for mods built into the game and off for the ones added. */
export const syncs = (id: string) => choice(`sync:${id}`) ?? !isHosted(id);

/** Plugin ids in load order. */
const order: string[] = [];
const visiting = new Set<string>();
function visit(id: string) {
  if (order.includes(id)) return;
  visiting.add(id);
  const m = active.get(id)!;
  for (const first of [...(m.needs ?? []), ...(m.after ?? [])]) {
    if (visiting.has(first)) {
      console.warn(
        `Plugins "${id}" and "${first}" each ask to load after the other. Ignored for "${id}".`,
      );
    } else if (active.has(first)) visit(first);
  }
  visiting.delete(id);
  order.push(id);
}
for (const id of active.keys()) visit(id);
/** A mod added while the game runs (live.ts): in from now on, as if it had been there as the game loaded. */
export function takeIn(id: string, h: HostedMod) {
  hosted[id] = h;
  nowOn(id);
  installed.set(id, h.manifest);
  active.set(id, h.manifest);
  if (!order.includes(id)) order.push(id);
}

/** What a mod's plugin.json says it may do; undefined: it is no mod (the game's own commands). */
export const canOf = (id: string) =>
  installed.has(id) ? (installed.get(id)!.can ?? []) : undefined;

/** Files in one folder of the mods from web addresses, named like a glob's. */
export const hostedFiles = <T>(
  dir: string,
  value: (id: string, file: string) => T,
): Record<string, T> =>
  Object.fromEntries(
    [...installed.keys()]
      .filter(isHosted)
      .flatMap((id) =>
        hosted[id].files
          .filter((f) => f.startsWith(`${dir}/`))
          .map((f) => [`/plugins/${id}/${f}`, value(id, f)]),
      ),
  );
/** The same for JSON files: what's in them. */
export const hostedData = (dir: string): Record<string, any> =>
  Object.fromEntries(
    [...installed.keys()].filter(isHosted).flatMap((id) =>
      Object.entries(hosted[id].data)
        .filter(([f]) => f.startsWith(`${dir}/`))
        .map(([f, v]) => [`/plugins/${id}/${f}`, v]),
    ),
  );

/** The code of each active added mod that has any, to start in its wall (src/gate/walled.ts). None where it has no place (inWorld). */
export function hostedWalls(): {
  id: string;
  code: Code;
}[] {
  return [...active.keys()].filter(isHosted).flatMap((id) => {
    if (!inWorld(id)) return [];
    const files = (["ui.js"] as const).flatMap((file) => {
      const code = hosted[id].data[file];
      return typeof code === "string" ? [{ file, code }] : [];
    });
    return files.length
      ? [
          {
            id,
            code: {
              files,
              added: true,
              can: installed.get(id)!.can,
              runs: installed.get(id)!.runs,
              replaces: installed.get(id)!.replaces?.filter(canReplace),
            },
          },
        ]
      : [];
  });
}

/** The code of the mods built into the game that run in a wall, as text: /plugins/<id>/ui.js, the same file a player's mod would have. */
const builtinCode = import.meta.glob<string>("/plugins/*/ui.js", {
  eager: true,
  import: "default",
  query: "?raw",
});
/** And those of ours written as typed modules, each bundled to the one script a wall takes (scripts/bundleMod.mjs). */
const builtinBundles = import.meta.glob<string>("/plugins/*/main.ts", {
  eager: true,
  import: "default",
  query: "?mod",
});
/** Ours that can't be replaced: what they do isn't all said through the gate (3D things and the title, the agent's tools). */
const FIXED = new Set(["agent", "holidays", "example", "isru"]);
const canReplace = (id: string) => !FIXED.has(id) || isHosted(id);
for (const m of active.values())
  for (const id of m.replaces ?? [])
    if (installed.has(id) && !canReplace(id))
      note(m.id, `${installed.get(id)!.name} can't be replaced, so both run`);
/** The same as hostedWalls, for the mods that ship with the game (reach, recorder, reminders). */
export function builtinWalls(): {
  id: string;
  code: Code;
}[] {
  return order.flatMap((id) => {
    const code =
      builtinCode[`/plugins/${id}/ui.js`] ??
      builtinBundles[`/plugins/${id}/main.ts`];
    return typeof code === "string" && !isHosted(id) && inWorld(id)
      ? [
          {
            id,
            code: {
              files: [{ file: "ui.js", code }],
              can: installed.get(id)!.can,
              runs: installed.get(id)!.runs,
              replaces: installed.get(id)!.replaces?.filter(canReplace),
            },
          },
        ]
      : [];
  });
}

/** Each active plugin's files from a glob of /plugins/<id>/<folder>/<name>.<ext>, in load order. id: <plugin>.<name>. */
export function pluginFiles<T>(glob: Record<string, T>) {
  const all = Object.entries(glob).map(([path, value]) => {
    const file = path.split("/").pop()!;
    return {
      path,
      plugin: folder(path),
      file,
      id: `${folder(path)}.${file.replace(/\.[^.]+$/, "")}`,
      value,
    };
  });
  return order.flatMap((id) => all.filter((f) => f.plugin === id));
}

/** Run each active plugin's setup for one side of the game, from a glob of its files. */
export function loadSide<F>(
  mods: Record<string, F>,
  load: (id: string, setup: F) => void,
) {
  const byId = new Map(
    Object.entries(mods).map(([path, f]) => [folder(path), f]),
  );
  for (const id of order) {
    const f = byId.get(id);
    if (f) load(id, f);
  }
}
