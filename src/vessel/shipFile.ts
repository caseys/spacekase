import { twoStates } from "../modules/buttons";
import { PART, hasPart, partDef } from "./catalog";
import {
  isGrip,
  asDesign,
  type Craft,
  type CraftPart,
  type LoosePart,
  type PartAct,
} from "./craft";
import { NODE_NAME, baseId } from "./versions";
import { held, readDesign } from "./readDesign";
import { cleanItems } from "./items";
import { trimmed } from "./inventory";
import { isValve, letsThrough } from "./feed";
import { fuelUse } from "./tanks";
import { SHIP_LIMITS } from "./limits";
import { cleanText as clean } from "../text";
import { installed } from "../plugins/manifests";
import { REGISTRY } from "../plugins/modRegistry";

/** Text from a file, short, without anything that could pass for markup. */
export const cleanText = (s: string, most: number) =>
  clean(s.replace(/[<>&"]/g, ""), most);

/**
 * One ship as a small file a player can keep or send: { kind, version, name, mods, design }. mods says where the parts come
 * from, so that someone without a mod is told which one it is. A file may come from a stranger, so reading goes by the same
 * checks as designs from the online world (vessel/readDesign.ts), then looks over what a design carries that those leave out.
 */
const KIND = "spacerace ship";
const VERSION = 1;
/** Bytes of a ship file: well past the biggest ship the game allows. */
export const MOST_FILE = 512 * 1024;
const TURN = 1000;
const SIZE = 500;

export interface ModMark {
  id: string;
  name: string;
  /** Where it is to be had: a web address, or "ckan:" and what CKAN calls it. */ from?: string;
}
/** A mod that isn't here, and what is wanted of it. */
export interface Lack extends ModMark {
  /** Its parts, by the names they have in it. */ parts: string[];
  /** The numbers of its worlds. */ worlds?: number[];
}
/** From a file, so from anybody: an address to offer, no more than that. */
export const isFrom = (x: unknown): x is string =>
  typeof x === "string" &&
  x.length <= 300 &&
  /^(https:\/\/[^\s<>"]+|ckan:[\w-]{1,80})$/.test(x);
/** A ship whose mods aren't all here. */
export class LacksMods extends Error {
  constructor(
    why: string,
    readonly lacks: Lack[],
  ) {
    super(why);
  }
}
/** The mods a craft's parts come from, by id, with the name they go by here. */
export function modsOfCraft(c: Craft): ModMark[] {
  const ids = [...c.parts, ...(c.loose ?? []).flatMap((l) => l.parts)].map(
    (p) => {
      try {
        return partDef(p.part).plugin;
      } catch {
        return undefined;
      }
    },
  );
  return [...new Set(ids.filter((x): x is string => !!x))].map((id) => ({
    id,
    name: installed.get(id)?.name ?? REGISTRY.get(id)?.name ?? id,
  }));
}

/** The text of a file for this ship. What belongs to this player (who sits in each seat) and to a flight stays out. from: where a mod is to be had. */
export function toShipFile(
  c: Craft,
  from: (id: string) => string | undefined = () => undefined,
): string {
  const design = JSON.parse(JSON.stringify(c)) as Craft;
  delete design.ships;
  delete design.bundle;
  if (design.crew) {
    design.crew = Object.fromEntries(
      Object.entries(design.crew).map(([k, seats]) => [
        k,
        seats.map(() => null),
      ]),
    );
  }
  for (const p of design.parts) delete p.ship;
  asDesign(design);
  return JSON.stringify({
    kind: KIND,
    version: VERSION,
    name: c.name,
    mods: modsOfCraft(c).map((m) => ({ ...m, from: from(m.id) })),
    design,
  });
}
/** A name for the file: letters and digits only. */
export const shipFileName = (c: Craft) =>
  `${
    c.name
      .replace(/[^\w-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "ship"
  }.ship.json`;

const obj = (x: unknown): x is Record<string, any> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const fin = (x: unknown, most: number): x is number =>
  typeof x === "number" && Math.abs(x) <= most;
const vec = (x: unknown): x is [number, number, number] =>
  Array.isArray(x) && x.length === 3 && x.every((v) => fin(v, SIZE));
const bad = () => new Error("That ship file is damaged");

/** What a part carries besides where it is: kept only if every bit of it is plain and in range (throws if not). */
function extras(p: Record<string, any>): Partial<CraftPart> {
  const o: Partial<CraftPart> = {};
  if (p.limit !== undefined) {
    if (!fin(p.limit, 1) || p.limit < 0) throw bad();
    o.limit = p.limit;
  }
  if (p.least !== undefined) {
    if (!fin(p.least, 1) || p.least < 0) throw bad();
    o.least = p.least;
  }
  if (p.feeds === true && letsThrough(partDef(p.part))) o.feeds = true;
  if (p.valve === true && isValve(p as CraftPart)) o.valve = true;
  if (typeof p.hot === "boolean") o.hot = p.hot;
  Object.assign(o, fuelUse(p, partDef(p.part)));
  if (p.inv !== undefined) {
    const inv = cleanItems(p.inv);
    if (!inv) throw bad();
    const fit = trimmed(p.part, inv);
    if (fit?.length) o.inv = fit;
  }
  if (p.mod !== undefined) {
    if (!obj(p.mod) || Object.keys(p.mod).length > 20) throw bad();
    for (const [m, s] of Object.entries(p.mod)) {
      // (a thruster block keeps a number for each of up to 64 nozzles)
      if (!/^[\w.-]{1,60}$/.test(m) || !obj(s) || Object.keys(s).length > 80)
        throw bad();
      for (const [k, v] of Object.entries(s)) {
        if (
          !/^[\w.-]{1,60}$/.test(k) ||
          !(
            typeof v === "boolean" ||
            fin(v, 1e9) ||
            (typeof v === "string" && v.length <= 60)
          )
        ) {
          throw bad();
        }
      }
    }
    o.mod = p.mod;
  }
  if (
    typeof p.mode === "string" &&
    partDef(p.part).engine?.modes?.some((m) => m.id === p.mode)
  )
    o.mode = p.mode;
  if (p.act !== undefined) {
    if (!Array.isArray(p.act) || p.act.length > 40) throw bad();
    o.act = p.act.map((a: any): PartAct => {
      if (
        !obj(a) ||
        !Number.isInteger(a.b) ||
        a.b < 1 ||
        a.b > 10 ||
        typeof a.k !== "string" ||
        !/^[\w:.-]{1,80}$/.test(a.k) ||
        !(
          a.v === undefined ||
          fin(a.v, 1e9) ||
          (typeof a.v === "string" && a.v.length <= 60)
        )
      ) {
        throw bad();
      }
      return {
        b: a.b,
        k: a.k,
        ...(a.v !== undefined ? { v: a.v } : {}),
        ...twoStates(a),
      };
    });
  }
  if (typeof p.color === "string" && /^#[0-9a-f]{6}$/i.test(p.color))
    o.color = p.color;
  if (typeof p.paint === "string" && /^[\w:.-]{1,60}$/.test(p.paint))
    o.paint = p.paint;
  return o;
}

/** Where the part names in a design are not from this game: the mods they come from, as the file names them. */
function missing(ids: string[], marks: ModMark[]): Error | null {
  const gone = ids.map(baseId).filter((id) => !PART.has(id));
  if (!gone.length) return null;
  const lacks = new Map<string, Lack>();
  let strange = 0;
  for (const id of new Set(gone)) {
    const m = marks.find((x) => id.startsWith(`${x.id}.`));
    if (!m) {
      strange++;
      continue;
    }
    const l = lacks.get(m.id) ?? { ...m, parts: [] };
    l.parts.push(id.slice(m.id.length + 1));
    lacks.set(m.id, l);
  }
  const named = new Set([...lacks.values()].map((m) => `${m.name} (${m.id})`));
  const what = [
    ...named,
    ...(strange
      ? [`${strange} part${strange > 1 ? "s" : ""} this game doesn't have`]
      : []),
  ];
  return named.size
    ? new LacksMods(
        `This ship needs ${named.size > 1 || strange ? "mods" : "a mod"} that isn't on here: ${what.join(", ")}. Add or turn on, then open the file again`,
        [...lacks.values()],
      )
    : new Error(`This ship has ${what[0]}`);
}

/** The ship in a file (a new Craft the caller owns); throws with what to tell the player. */
export function fromShipFile(text: string): Craft {
  if (text.length > MOST_FILE)
    throw new Error("That file is too big to be a ship");
  let f: any;
  try {
    f = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a ship");
  }
  if (
    !obj(f) ||
    f.kind !== KIND ||
    !obj(f.design) ||
    !Array.isArray(f.design.parts)
  ) {
    throw new Error("That file isn't a ship");
  }
  if (!Number.isInteger(f.version) || f.version < 1) throw bad();
  if (f.version > VERSION)
    throw new Error("That ship is from a newer version of the game");
  const d = f.design;
  const raw: any[] = d.parts;
  const groups: any[] = d.loose === undefined ? [] : d.loose;
  if (
    typeof f.name !== "string" ||
    !cleanText(f.name, SHIP_LIMITS.name) ||
    !Array.isArray(groups) ||
    !raw.length ||
    raw.length > SHIP_LIMITS.parts ||
    groups.length > SHIP_LIMITS.parts
  ) {
    throw bad();
  }
  const marks: ModMark[] = (Array.isArray(f.mods) ? f.mods : [])
    .slice(0, 100)
    .filter(
      (m: any) =>
        obj(m) &&
        typeof m.id === "string" &&
        /^[\w-]{1,60}$/.test(m.id) &&
        typeof m.name === "string",
    )
    .map((m: any) => ({
      id: m.id,
      name: cleanText(m.name, 60) || m.id,
      ...(isFrom(m.from) ? { from: m.from } : {}),
    }));
  const loosed: any[] = groups.flatMap((g) =>
    obj(g) && Array.isArray(g.parts) ? g.parts : [g],
  );
  if (loosed.length > SHIP_LIMITS.parts) throw bad();
  const ids = [...raw, ...loosed].map((p) =>
    obj(p) && typeof p.part === "string" && p.part.length <= 200
      ? p.part
      : null,
  );
  if (ids.includes(null)) throw bad();
  const why = missing(ids as string[], marks);
  if (why) throw why;
  // The checks designs from the online world get; the player's own mods count as parts here too.
  if (
    !readDesign(
      JSON.stringify({ name: f.name, parts: raw }),
      (id) => id.length <= 200 && PART.has(baseId(id)) && hasPart(id),
    )
  ) {
    throw bad();
  }
  for (const id of ids as string[]) if (!hasPart(id)) throw bad();

  const ids1 = new Map<number, number>(raw.map((p, i) => [p.id, i + 1])); // numbered afresh: new parts get the next one up
  const parts: CraftPart[] = raw.map((p) => {
    const q: CraftPart = {
      id: ids1.get(p.id)!,
      part: p.part,
      parent: ids1.get(p.parent) ?? -1,
      node: p.node,
      pos: [...p.pos] as CraftPart["pos"],
      rot: p.rot,
      stage: p.stage,
      sym: Number.isInteger(p.sym) && p.sym >= 0 && p.sym <= 1e6 ? p.sym : 0,
      ...extras(p),
    };
    if (p.by !== undefined) q.by = p.by;
    if (p.pitch !== undefined) q.pitch = p.pitch;
    if (p.roll !== undefined) q.roll = p.roll;
    if (p.mirror === true || p.mirror === "x") q.mirror = p.mirror;
    if (p.shroud === false) q.shroud = false;
    if (p.held === true) q.held = true;
    if (p.plate === 1 || p.plate === 2) q.plate = p.plate;
    if (
      p.docked === "top" ||
      p.docked === "bottom" ||
      p.docked === "surface" ||
      isGrip(p.docked)
    )
      q.docked = p.docked;
    Object.assign(q, held(p.grab));
    return q;
  });
  const out: Craft = { name: cleanText(f.name, SHIP_LIMITS.name), parts };
  if (d.crew !== undefined) {
    // seats only, none filled: the people are this player's own
    if (!obj(d.crew) || Object.keys(d.crew).length > SHIP_LIMITS.parts)
      throw bad();
    out.crew = {};
    for (const [k, seats] of Object.entries(d.crew)) {
      if (!/^\d{1,9}$/.test(k) || !Array.isArray(seats) || seats.length > 20)
        throw bad();
      const id = ids1.get(+k);
      if (id) out.crew[id] = seats.map(() => null);
    }
  }
  if (d.told === true) out.told = true;
  if (typeof d.theme === "string" && /^[\w:.-]{1,60}$/.test(d.theme))
    out.theme = d.theme;
  if (d.labels !== undefined) {
    if (!obj(d.labels) || Object.keys(d.labels).length > 10) throw bad();
    out.labels = {};
    for (const [k, v] of Object.entries(d.labels)) {
      if (!/^(10|[1-9])$/.test(k) || typeof v !== "string") throw bad();
      out.labels[+k] = cleanText(v, 30);
    }
  }
  if (groups.length) {
    out.loose = groups.map((g) => {
      if (!obj(g) || !Array.isArray(g.parts) || !g.parts.length || !vec(g.pos))
        throw bad();
      const ps: LoosePart[] = g.parts.map((l: any, i: number) => {
        if (
          !vec(l.rel) ||
          !fin(l.rot, TURN) ||
          !fin(l.pitch ?? 0, TURN) ||
          !fin(l.roll ?? 0, TURN) ||
          !Number.isInteger(l.parent) ||
          (i ? l.parent < 0 || l.parent >= i : l.parent !== -1) ||
          typeof l.node !== "string" ||
          !NODE_NAME.test(l.node) ||
          (l.by !== undefined &&
            !(typeof l.by === "string" && NODE_NAME.test(l.by)))
        ) {
          throw bad();
        }
        const e = extras(l);
        return {
          part: l.part,
          rel: [...l.rel] as LoosePart["rel"],
          rot: l.rot,
          pitch: l.pitch ?? 0,
          roll: l.roll ?? 0,
          parent: l.parent,
          node: l.node,
          ...(l.by !== undefined ? { by: l.by } : {}),
          ...(e.limit !== undefined ? { limit: e.limit } : {}),
          ...(e.least !== undefined ? { least: e.least } : {}),
          ...(e.mode ? { mode: e.mode } : {}),
          ...(e.color ? { color: e.color } : {}),
          ...(e.paint ? { paint: e.paint } : {}),
          ...(e.mod ? { mod: e.mod } : {}),
          ...(e.inv ? { inv: e.inv } : {}),
          ...(e.act ? { act: e.act } : {}),
        };
      });
      return { parts: ps, pos: [...g.pos] as LoosePart["rel"] };
    });
  }
  return out;
}
