/**
 * worldMods.ts: which mods a save needs: for parts of its ships, and for worlds that something in it is at.
 */
import {
  added,
  choose,
  chosen,
  hosted,
  isOn,
  modsOff,
} from "../plugins/choices";
import { offWhy } from "../plugins/kept";
import {
  installed,
  isActive,
  isHosted,
  isLooks,
  onByDefault,
  optionDefault,
} from "../plugins/manifests";
import { REGISTRY, isHidden } from "../plugins/modRegistry";
import { verdicts } from "../sim/bodies";
import { numberOf } from "../sim/worldNumber";
import { baseId } from "../vessel/versions";
import { missing } from "../world/aside";
import { isFrom, type Lack } from "../vessel/shipFile";
import type { BrowserStore, Contents, World } from "../world/store";
import { getLacks, onlyThere } from "../ui/shipMods";
import { modsScreen } from "../ui/mods";
import type { FirstGo } from "../ui/firstSplash";
import { nextStart, noteStart, titleBack, type Start } from "../title/front";
import { live } from "./ctx";
import { LS_WORLD } from "./online";
import { kspMods } from "../ksp/ckan";

/** Where a mod the player added is to be had again, for whoever gets a world or a ship that needs it. */
export function fromWhere(id: string): string | undefined {
  const ckan = kspMods().idOf(id);
  const at = added()[id]?.url || (ckan && `ckan:${ckan}`);
  return isFrom(at) ? at : undefined;
}
export const modList = () =>
  [...installed.values()]
    .filter((m) => isActive(m.id))
    .map((m) => {
      const worlds = verdicts
        .filter((x) => !x.wrong && x.id.startsWith(`${m.id}.`))
        .map((x) => numberOf(x.id));
      return {
        id: m.id,
        version: m.version,
        name: m.name,
        ...(worlds.length && { worlds }),
        from: fromWhere(m.id),
      };
    });
/** The mods a world needs: those that are on, and the ones it had that are off but whose parts its designs still use, or whose worlds something is at. */
export function modsFor(c: Contents) {
  const on = modList();
  const uses = new Set(
    c.designs
      .flatMap((d) => [
        ...d.craft.parts,
        ...(d.craft.loose ?? []).flatMap((l) => l.parts),
      ])
      .map((p) => baseId(p.part).split(".", 1)[0]),
  );
  const at = missing(c.world, c.vessels);
  const was = Array.isArray(c.world.plugins) ? c.world.plugins : [];
  return [
    // (Its worlds may be out of this page though it is on: boot.ts.)
    ...on.map((m) => ({
      ...was.find((p) => p?.id === m.id && p.worlds),
      ...m,
    })),
    ...(Array.isArray(c.world.plugins) ? c.world.plugins : []).filter(
      (p) =>
        (uses.has(p.id) || p.worlds?.some((n) => at.has(n))) &&
        !on.some((m) => m.id === p.id),
    ),
  ];
}

/** Mods that a world's ships have parts of, or are at a world of, by name. which: of their ids. */
export function modsOf(c: Contents, which: (id: string) => boolean): string {
  const ids = new Set(
    c.designs
      .flatMap((d) => [
        ...d.craft.parts,
        ...(d.craft.loose ?? []).flatMap((l) => l.parts),
      ])
      .flatMap((p) => (p.part.includes(".") ? [p.part.split(".")[0]] : [])),
  );
  const at = missing(c.world, c.vessels);
  for (const p of Array.isArray(c.world.plugins) ? c.world.plugins : [])
    if (p?.worlds?.some((n) => at.has(n))) ids.add(p.id);
  const known = new Map(
    (Array.isArray(c.world.plugins) ? c.world.plugins : []).map((p) => [
      String(p?.id),
      String(p?.name ?? p?.id).slice(0, 60),
    ]),
  );
  return [...ids]
    .filter((id) => known.has(id) && which(id))
    .map((id) => installed.get(id)?.name ?? known.get(id)!)
    .join(", ");
}
/**
 * What a world needs that isn't in this browser: mods its ships have parts of or that something in it is at a world of, and
 * parts that a mod converted here (only what was wanted of it then) lacks. Not mods it has switched off.
 */
export function lacksOf(c: Contents): Lack[] {
  const has = added();
  const parts = new Map<string, Set<string>>();
  for (const { craft } of c.designs)
    for (const { part } of [
      ...craft.parts,
      ...(craft.loose ?? []).flatMap((l) => l.parts),
    ]) {
      const id = baseId(part);
      const dot = id.indexOf(".");
      if (dot < 0) continue;
      const mod = id.slice(0, dot);
      parts.set(mod, (parts.get(mod) ?? new Set()).add(id.slice(dot + 1)));
    }
  const at = missing(c.world, c.vessels);
  const was = Array.isArray(c.world.plugins) ? c.world.plugins : [];
  return was.flatMap((p): Lack[] => {
    if (!p || c.world.mods?.[p.id] === false) return [];
    if (installed.has(p.id) && !isHosted(p.id)) return [];
    const h = has[p.id];
    const ksp = p.id.startsWith("ksp-");
    const gone = [...(parts.get(p.id) ?? [])].filter(
      (k) => !h || (ksp && !(`parts/${k}.json` in h.data)),
    );
    const worlds = h || !p.worlds?.some((n) => at.has(n)) ? [] : p.worlds;
    // (of a KSP mod nothing is had that nothing uses)
    if (!gone.length && !worlds.length && (h || ksp)) return [];
    return [
      {
        id: p.id,
        name: p.name ?? p.id,
        parts: gone,
        ...(worlds.length && { worlds }),
        ...(p.from && { from: p.from }),
      },
    ];
  });
}
/**
 * The mods that parts which aren't here are of, by their names (`mod.part`), where the mod is known: here but off, on our
 * list, or noted by the open world. Not one that is on and still hasn't the part, unless it is a KSP mod, which has only
 * what was wanted of it when it was converted.
 */
export function lacksFor(ids: string[]): Lack[] {
  const by = new Map<string, Lack>();
  const was =
    live && Array.isArray(live.world.plugins) ? live.world.plugins : [];
  for (const id of ids) {
    const base = baseId(id);
    const dot = base.indexOf(".");
    if (dot <= 0) continue;
    const mod = base.slice(0, dot);
    const part = base.slice(dot + 1);
    const h = added()[mod];
    const m = installed.get(mod);
    const p = was.find((x) => x?.id === mod);
    if (!h && !m && !p && !REGISTRY.has(mod)) continue;
    const short =
      mod.startsWith("ksp-") && !!h && !(`parts/${part}.json` in h.data);
    if (isActive(mod) && !short) continue;
    const l = by.get(mod) ?? {
      id: mod,
      name: m?.name ?? h?.manifest.name ?? p?.name ?? mod,
      parts: [],
      ...(p?.from && { from: p.from }),
    };
    l.parts.push(part);
    by.set(mod, l);
  }
  return [...by.values()];
}
/** The mods the open world was saved with that its ships have parts of, or that something in it is at a world of: here or not. */
export function needed() {
  const was = live.world.plugins;
  if (!Array.isArray(was) || !was.length) return [];
  const at = missing(live.world, live.every);
  return was.filter(
    (p) => p && (live.usingMod(p.id) || p.worlds?.some((n) => at.has(n))),
  );
}
/** The open world, under its name in the list: how many ships, and how many wait for the world they are at (world/aside.ts). */
export function openNow(): string {
  const n = live.all.length;
  const wait = live.every.length - n;
  return `Open now · ${n} ship${n === 1 ? "" : "s"}${wait ? `, ${wait} waiting for a mod that is off` : ""}`;
}

const everyId = () => new Set([...installed.keys(), ...Object.keys(added())]);
const byDefault = (id: string) =>
  installed.has(id) ? onByDefault(installed.get(id)!) : true;
/**
 * Every mod as it is on or off in a world that isn't open (null: in a new one, which has every mod at its default). A world from
 * before there were sets has what the game has. A mod that was added with a world open is off wherever it wasn't switched on.
 */
export function modsIn(w: Partial<World> | null): Record<string, boolean> {
  const c = chosen();
  // (one it was saved with, and that came since)
  const had = (id: string) => !!w?.plugins?.some((p) => p?.id === id);
  return Object.fromEntries(
    [...everyId()].map((id) => {
      if (isHidden(id)) return [id, true];
      const only = c[`only:${id}`];
      if (w && !w.mods && !only) return [id, c[id] ?? byDefault(id)];
      return [id, w?.mods?.[id] ?? ((!only || had(id)) && byDefault(id))];
    }),
  );
}
/** Before another world is opened (the page loads again): its own set of mods becomes the one for that load. */
export const takeModsOf = (w: Partial<World> | null) => choose(modsIn(w));
/** Once the page has loaded again this one is first, with its mods. */
export function openNext(w: World) {
  takeModsOf(w);
  try {
    localStorage.setItem(LS_WORLD, w.id);
  } catch {
    /* private mode */
  }
}
/** The world is open: mods that are on in it alone are on for the next visit too, which begins with it. */
export function stayOn(w: World) {
  const c = chosen();
  const ids = Object.keys(w.mods ?? {}).filter(
    (id) => w.mods![id] && c[`only:${id}`] && !c[id] && isActive(id),
  );
  if (ids.length) choose(Object.fromEntries(ids.map((id) => [id, true])));
}
/** Every installed mod as it is on or off now. */
export const modSet = (): Record<string, boolean> =>
  Object.fromEntries(
    [...everyId()].map((id) => [id, chosen()[id] ?? byDefault(id)]),
  );
/** The mods that aren't as this page has them: on or off otherwise in that world (null: as the game has it), another copy, or a switch of theirs that is read as the game loads. */
export function stale(w: Partial<World> | null): string[] {
  if (modsOff) return []; // (that is what was asked for)
  const on = w ? modsIn(w) : modSet();
  const kept = added();
  const c = chosen();
  return Object.keys(on).filter((id) => {
    if (isHidden(id)) return false;
    const m = installed.get(id);
    const runs = !!m && isOn(id, onByDefault(m));
    if ((on[id] && offWhy(id) === null) !== runs) return true;
    if (!runs) return false;
    if (isHosted(id) && kept[id]?.at !== hosted[id].at) return true;
    return !!m.options?.some((o) => {
      const key = `${id}/${o.id}`;
      return (
        !isLooks(id, o.id) &&
        (c[key] ?? optionDefault(o)) !== isOn(key, optionDefault(o))
      );
    });
  });
}

/** How many mods are on in a world, and how many of those aren't here (none said: nothing known). */
export function modCount(set: Record<string, boolean> | undefined) {
  const on = Object.keys(set ?? {}).filter((id) => set![id]);
  const gone = on.filter((id) => !installed.has(id) && !(id in added())).length;
  const mods = (n: number) => `${n} mod${n === 1 ? "" : "s"}`;
  return {
    on: on.length ? `${mods(on.length)} on` : "",
    gone: gone ? `${mods(gone)} missing` : "",
  };
}
/**
 * Whether this one is to be opened: it may use mods that aren't here, which can be fetched first. (Those that are off in it come
 * in as the world has them.)
 */
export async function mayOpen(
  w: { id: string; name: string },
  shelf: BrowserStore,
): Promise<boolean> {
  const c = await shelf.load(w.id).catch(() => null); // (none: it is only with the account yet)
  if (!c) return true;
  const lacks = lacksOf(c);
  if (!lacks.length) return true;
  const got = await getLacks(
    `${w.name} uses mods that aren't here`,
    "What needs them is kept, but can't be used without them.",
    lacks,
    { skip: "Open it anyway", go: "Open it", came: onlyThere },
  );
  return !!got;
}

/** What was pressed on the title, for the page as it loads again with the mods of that world. */
const PRESSED = "spacerace.pressed";
interface Pressed {
  id: string | null;
  go: FirstGo;
}
function keepPress(p: Pressed) {
  try {
    sessionStorage.setItem(PRESSED, JSON.stringify(p));
    return true;
  } catch {
    return false; // private mode: it would come back to the title for ever
  }
}
/** Asked once: it is gone then. (title/front.ts looks for it too: such a page has no title.) */
export function pressedBefore(): Pressed | null {
  try {
    const p = sessionStorage.getItem(PRESSED);
    sessionStorage.removeItem(PRESSED);
    if (p) noteStart();
    return p ? (JSON.parse(p) as Pressed) : null;
  } catch {
    return null;
  }
}
/**
 * The start pressed on the title (title/front.ts), once its world may be opened: with the mods it uses here, or without them
 * if they say so; else they are back at the title, and the next press is waited for. Mods switched on the title: the page loads
 * again behind the loading screen, and goes on into the world by itself.
 */
export async function takeStart(shelf: BrowserStore): Promise<Start> {
  for (;;) {
    const s = await nextStart();
    // (made or imported on the title, or only with the account yet: none of those the page began with)
    const w = (await shelf.list()).find((x) => x.id === s.id);
    if (w && !(await mayOpen(w, shelf))) {
      titleBack();
      continue;
    }
    if (stale(w ?? null).length && keepPress(s)) {
      if (w) openNext(w);
      modsScreen.reload();
      await new Promise(() => {});
    }
    return s;
  }
}
