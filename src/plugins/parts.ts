import { addModule } from "../modules";
import { addAim } from "../sim/aims";
import { RESOURCES, STORES } from "../vessel/resources";
import type { PartDef } from "../vessel/catalog";
import { ownFlames, thrusterFlames } from "../vessel/ownFlames";
import { renamed, type EngineSound } from "../vessel/sound";
import { onNozzles, readGiven, type GivenFlames } from "../vessel/flames";
import { keepFile, readPart } from "../vessel/partFile";
import { withSizes } from "../vessel/jointSize";
import { withPlate } from "../vessel/enginePlate";
import {
  withAblator,
  withDihedral,
  withFill,
  withHolds,
} from "../vessel/versions";
import {
  changed,
  fits,
  nearest,
  readRules,
  whole,
  whyNone,
  type Changed,
  type PartFile,
  type Rule,
} from "../vessel/partChanges";
import { partsShared } from "./choices";
import { readItem } from "./items";
import type { PartsPlugin } from "./api";
import {
  broke,
  forOnline,
  hostedData,
  installed,
  isActive,
  loadSide,
  note,
  notLoaded,
  pluginFiles,
} from "./manifests";
import { Registry } from "./registry";

/** What parts.ts files add: modules, aims and resources. Runs on every thread, so each one sees the same parts. A part's numbers change by change files. */
const hooks = new Registry<Record<never, never>, null>(
  () => null,
  (plugin, where, e) => broke.set(plugin, `${where}: ${String(e)}`),
);
loadSide(
  {
    ...import.meta.glob<(p: PartsPlugin) => void>("/plugins/*/parts.ts", {
      eager: true,
      import: "default",
    }),
  },
  (id, f) =>
    hooks.load(id, (p) =>
      f({
        ...p,
        module: (name, def) => addModule(id, name, def),
        aim: (name, way) => addAim(id, name, way),
        resource: (name, { name: label, store, storeName }) => {
          RESOURCES.set(`${id}.${name}`, { name: label, store });
          if (storeName || !STORES.has(store))
            STORES.set(store, storeName ?? store);
        },
      }),
    ),
);

/** The parts of one mod, added while the game runs (plugins/live.ts), with what change files say about them. */
export function partsOfMod(id: string): PartDef[] {
  const mine = pluginFiles(hostedData("parts")).filter((f) => f.plugin === id);
  for (const f of mine) sources.set(f.id, f);
  const all = rules().filter(there);
  return mine.flatMap((f) => {
    let is: PartFile;
    try {
      is = whole(f, sourceOf);
    } catch {
      return [];
    }
    for (const r of all) {
      if (!fits(is, r.for)) continue;
      const { value, what } = changed(is.value, r.change, r.mod);
      if (!what.length) continue;
      is = { ...is, value };
      done.set(f.id, [...changesTo(f.id), ...what]);
    }
    try {
      return [taken(is)];
    } catch {
      return readParts([onlySound(f, all)]);
    }
  });
}
/** A part file with the choices every part of its kind gets, read. Throws what is wrong with it. */
function ready(f: PartFile) {
  const raw = withPlate(
    withSizes(withDihedral(withAblator(withHolds(withFill(f.value))))),
  );
  return { raw, d: readPart(raw, f.id, f.plugin) };
}
function taken(f: PartFile): PartDef {
  const { raw, d } = ready(f);
  keepFile(f.id, raw, f.plugin);
  return d;
}
/** Read a list of part files, leaving out (and reporting) the ones with something wrong. */
export function readParts(files: PartFile[]): PartDef[] {
  return files.flatMap((f) => {
    try {
      return [taken(f)];
    } catch (e) {
      notLoaded(f.path, (e as Error).message);
      return [];
    }
  });
}
/** What the part files in use say, by part: for parts made from another, also those of mods that are off here (guests.ts). */
const sources = new Map<string, PartFile>();
export const sourceOf = (id: string) => sources.get(id);

/** The rules of the mods in use, in the order they count: as the mods load, then by file name. None of a mod that has no place in the shared world, if that is played. */
function rules(): Rule[] {
  const files = pluginFiles({
    ...import.meta.glob<unknown>("/plugins/*/changes/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("changes"),
  }).filter((f) => !partsShared() || forOnline(installed.get(f.plugin)!));
  return files.flatMap((f) => {
    const path = `changes/${f.file}`;
    try {
      return readRules(f.value, f.plugin, path);
    } catch (e) {
      note(f.plugin, `${path}: ${(e as Error).message}`);
      return [];
    }
  });
}
const there = (r: Rule) =>
  r.if.every((x) => (x.startsWith("!") ? !isActive(x.slice(1)) : isActive(x)));

/** What change files did to each part, by its id. */
const done = new Map<string, Changed[]>();
export const changesTo = (id: string) => done.get(id) ?? [];

/**
 * All parts there are: the game's own (own, and as read already: plain), and /plugins/<id>/parts/*.json, each called
 * <id>.<file name>, with what change files say about them.
 */
export function partsWith(own: PartFile[], plain: PartDef[]): PartDef[] {
  const added = pluginFiles({
    ...import.meta.glob<unknown>("/plugins/*/parts/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("parts"),
  });
  for (const f of [...own, ...added]) sources.set(f.id, f);
  const files: PartFile[] = [...own, ...added].flatMap((f) => {
    try {
      return [whole(f, sourceOf)];
    } catch (e) {
      const mod = String((f.value as { like?: unknown }).like).split(".")[0];
      const off = installed.has(mod) && !isActive(mod); // then it just isn't there
      const say = `parts/${f.id.slice(f.plugin!.length + 1)}.json: ${(e as Error).message}`;
      if (!off) note(f.plugin!, say + nearest(likeOf(f), sources.keys()));
      return [];
    }
  });
  const all = rules().filter(there);
  const now = new Map(files.map((f) => [f, f]));
  for (const r of all) {
    let some = false;
    let any = false;
    for (const [f, is] of now) {
      if (!fits(is, r.for)) continue;
      some = true;
      const { value, what } = changed(is.value, r.change, r.mod);
      if (!what.length) continue;
      any = true;
      now.set(f, { ...is, value });
      done.set(f.id, [...changesTo(f.id), ...what]);
    }
    if (!some) note(r.mod, `${r.path}: ${whyNone(r, [...now.values()])}`);
    else if (!any)
      note(r.mod, `${r.path}: it changes nothing in the parts it is for`);
  }
  const was = new Map(plain.map((d) => [d.id, d]));
  const parts = [...now].flatMap(([f, is]) => {
    if (f === is) return was.get(f.id) ?? readParts([f]);
    try {
      return [taken(is)];
    } catch {
      return readParts([onlySound(f, all)]);
    }
  });
  return [...parts, ...items(sources)];
}
/** The things of /plugins/<id>/items/*.json: known like parts that can only be packed (items.ts). */
function items(taken: ReadonlyMap<string, unknown>): PartDef[] {
  return pluginFiles({
    ...import.meta.glob<unknown>("/plugins/*/items/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("items"),
  }).flatMap((f) => {
    try {
      if (taken.has(f.id)) throw new Error("a part has the same name");
      return [readItem(f.value, f.id, f.plugin)];
    } catch (e) {
      notLoaded(f.path, (e as Error).message);
      return [];
    }
  });
}
/** A part that doesn't work with all that was changed: its file with the changes it does work with. Their authors hear of the others. */
function onlySound(f: PartFile, all: Rule[]): PartFile {
  done.delete(f.id);
  try {
    ready(f);
  } catch {
    return f; // it never did
  }
  let is = f;
  for (const r of all) {
    if (!fits(is, r.for)) continue;
    const { value, what } = changed(is.value, r.change, r.mod);
    if (!what.length) continue;
    try {
      ready({ ...f, value });
      is = { ...f, value };
      done.set(f.id, [...changesTo(f.id), ...what]);
    } catch (e) {
      note(r.mod, `${r.path}: not used on ${f.id}. ${(e as Error).message}`);
    }
  }
  return is;
}
const likeOf = (f: PartFile) => String((f.value as { like?: unknown }).like);

/** Flames from plugins for engines they don't bring: /plugins/<id>/flames/<part id>.json. The last one that has some for a part wins. Only looks, so workers go without. */
let given: Map<string, GivenFlames> | null = null;
function givenFlames() {
  if (given) return given;
  given = new Map();
  for (const f of pluginFiles({
    ...import.meta.glob<unknown>("/plugins/*/flames/*.json", {
      eager: true,
      import: "default",
    }),
    ...hostedData("flames"),
  })) {
    try {
      const g = readGiven(f.value);
      const sound = g.sound && voiced(g.sound, f.plugin);
      given.set(f.file.slice(0, -".json".length), { ...g, sound });
    } catch (e) {
      notLoaded(f.path, (e as Error).message);
    }
  }
  return given;
}
/** An engine's sounds are its mod's, unless they are the game's: told apart by whether the mod has one called that. */
const voiced = (s: EngineSound, plugin: string) =>
  renamed(s, (f) => (f.includes(".") ? f : `${plugin}.${f}`));
function heard(d: PartDef): PartDef {
  const { engine: e, plugin } = d;
  if (!plugin || !e || ![e, ...(e.modes ?? [])].some((m) => m.sound)) return d;
  const its = <T extends { sound?: EngineSound }>(m: T): T =>
    m.sound ? { ...m, sound: voiced(m.sound, plugin) } : m;
  return {
    ...d,
    engine: { ...its(e), ...(e.modes ? { modes: e.modes.map(its) } : {}) },
  };
}
/** The part with the flames that a mod gives it, or the game. */
export function restyled(part: PartDef): PartDef {
  let d = heard(part);
  const e = d.engine;
  const id = d.base ?? d.id;
  const look = givenFlames().get(id) ?? givenFlames().get(d.like ?? "");
  if (d.rcs && !d.rcs.flames) {
    const flames = thrusterFlames(
      e ? undefined : look?.flames, // (they are the engine's)
    );
    d = { ...d, rcs: { ...d.rcs, flames } };
  }
  if (!e) return d;
  const g =
    look ?? (e.flames ? null : ownFlames(d.like ?? id, e.nozzles.length));
  if (!g) return d;
  const of = (mode: string | undefined, nozzles = e.nozzles) => {
    const own = g.modes && mode && Object.hasOwn(g.modes, mode);
    const f = own ? g.modes![mode] : g.flames;
    return f?.length && nozzles.length ? onNozzles(f, nozzles) : undefined;
  };
  return {
    ...d,
    engine: {
      ...e,
      flames: of(e.modes?.[0].id) ?? e.flames,
      sound: g.sound ?? e.sound,
      ...(e.modes
        ? {
            modes: e.modes.map((m, i) =>
              i ? { ...m, flames: of(m.id, m.nozzles) ?? m.flames } : m,
            ),
          }
        : {}),
    },
  };
}
