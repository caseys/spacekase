/**
 * replace.ts: a ship with parts that aren't in this game (their mod is off or gone, or the part was taken out of it): what is
 * known of each, which parts could take its place, and the ship with those, or without them. Nothing here changes a ship
 * that is kept: each gives a new one, and says what of its load has no room in it.
 */
import type { FlightSave } from "../sim/protocol";
import {
  PART,
  PARTS,
  hasPart,
  nodeOf,
  partDef,
  sizeMiss,
  type PartDef,
} from "./catalog";
import {
  attachedAt,
  byOf,
  compile,
  fitted,
  honest,
  isGrip,
  type Compiled,
  type Craft,
  type CraftPart,
} from "./craft";
import {
  hung,
  powerCap,
  rcsCap,
  roomFor,
  uncover,
  under,
  type Side,
} from "./dock";
import { lockerOf } from "./inventory";
import { keysOf, savedIn } from "./pools";
import { LEGACY_FUEL, fuelName, tankFuel } from "./propellants";
import { RESOURCES } from "./resources";
import { isStandId, standing } from "./standIn";
import { baseId } from "./versions";
import { take } from "./weld";
import { add, sub } from "../sim/vec";

/** One kind of part a ship has that isn't here. */
export interface Gone {
  id: string;
  /** How many of it, loose ones too. */ n: number;
  /** The mod its name says it is of. */ mod?: string;
  /** What is known of it: all of it (a mod of our list that is off, a version that has gone), or its size and kind (a stand-in learned for it). */
  known: PartDef | null;
}
const everyPart = (c: Craft) => [
  ...c.parts,
  ...(c.loose ?? []).flatMap((l) => l.parts),
];
/** A part by this very name can be built with: a version that has gone can't, though its part is here. */
const isHere = (id: string) =>
  isStandId(id) ? hasPart(id) : PART.has(baseId(id)) && hasPart(id);
function knownOf(id: string): PartDef | null {
  try {
    return partDef(standing.get(id) ?? id);
  } catch {
    return null;
  }
}
/** The parts of a craft (under its own names: honest()) that aren't here, each kind once. */
export function goneIn(craft: Craft): Gone[] {
  const n = new Map<string, number>();
  for (const p of everyPart(honest(craft)))
    if (!isHere(p.part)) n.set(p.part, (n.get(p.part) ?? 0) + 1);
  return [...n].map(([id, count]) => {
    const base = baseId(id);
    const dot = base.indexOf(".");
    return {
      id,
      n: count,
      ...(dot > 0 && !PART.has(base) ? { mod: base.slice(0, dot) } : {}),
      known: knownOf(id),
    };
  });
}

// ---- What could take its place ------------------------------------------------------------------------------------
/** How a ship uses a kind of part: the ends it hangs by and has things on, and what meets it there. */
interface Use {
  /** Its own ends in use, each with the end of the neighbour there (null: on a side, or the neighbour isn't here either). */
  ends: [string, ReturnType<typeof nodeOf>][];
  onSide: boolean; // it hangs on a side
  hasOnSide: boolean; // something hangs on its side
  /** Most people in one of them (a ship in flight). */ seats: number;
}
function useOf(craft: Craft, id: string, s?: FlightSave): Use {
  const by = new Map(craft.parts.map((p) => [p.id, p]));
  const def = (p: CraftPart | undefined) =>
    p && isHere(p.part) ? partDef(p.part) : null;
  const u: Use = { ends: [], onSide: false, hasOnSide: false, seats: 0 };
  craft.parts.forEach((p, i) => {
    if (p.part === id) {
      const mine = byOf(p);
      const up = by.get(p.parent);
      if (mine === "surface") u.onSide = true;
      else if (!isGrip(mine) && up) {
        const d = def(up);
        u.ends.push([mine, d && nodeOf(d, p.node)]);
      }
      u.seats = Math.max(
        u.seats,
        s?.crew?.aboard.filter((c) => c.part === i).length ?? 0,
      );
    }
    const up = by.get(p.parent);
    if (up?.part !== id || isGrip(p.node)) return;
    if (p.node === "surface") u.hasOnSide = true;
    else {
      const d = def(p);
      u.ends.push([p.node, d && nodeOf(d, byOf(p))]);
    }
  });
  return u;
}
const near = (a: number, b: number) =>
  Math.abs(Math.log2(Math.max(a, 1e-3) / Math.max(b, 1e-3)));
const words = (s: string) =>
  new Set(
    s
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2),
  );
/** How much of a missing part's name a part of the game is called by too, 0 to 1. */
function alike(id: string, d: PartDef): number {
  const a = words(baseId(id).split(".").slice(1).join(" ") || id);
  const b = words(`${d.id} ${d.name}`);
  const same = [...a].filter((w) =>
    [...b].some((v) => v === w || (v.length > 3 && w.includes(v))),
  ).length;
  return same / Math.max(1, a.size);
}
/** Is there a reason to offer this part for it, beyond that it fits there? Not where only a name is known, and it says nothing. */
export const likely = (g: Gone, d: PartDef) => !!g.known || alike(g.id, d) > 0;
/** How unlike the missing part a part of the game is: 0 is the same in all that counts. null: it can't go there. */
function unlike(g: Gone, u: Use, d: PartDef): number | null {
  if (d.stand || d.hidden || d.base) return null;
  if (u.onSide && !d.srf) return null;
  if (u.hasOnSide && d.srfTarget === false) return null;
  if ((d.crew?.seats ?? 0) < u.seats) return null;
  let far = 0;
  for (const [name, other] of u.ends) {
    const x = nodeOf(d, name);
    if (!x) return null;
    if (other) far += 3 * sizeMiss(x, other);
  }
  const k = g.known;
  if (!k) {
    // Only its name is known: what is called alike comes first.
    return far + 4 - 4 * alike(g.id, d);
  }
  if (k.id === d.id) return 0; // (a version that has gone: its part as it usually is)
  if (k.kind !== d.kind) far += 6;
  far += near(Math.max(k.rTop, k.rBot), Math.max(d.rTop, d.rBot)) * 2;
  far += near(k.h, d.h);
  if (k.stand) return far + 0.5 * near(k.mass, d.mass);
  far += 0.5 * near(k.mass + 1, d.mass + 1);
  if (k.prop > 0 || d.prop > 0) {
    far += tankFuel(k) === tankFuel(d) ? 0 : 3;
    far += near(k.prop + 1, d.prop + 1) + (d.prop < k.prop ? 1 : 0);
  }
  if (k.engine || d.engine) {
    far +=
      k.engine && d.engine
        ? near(k.engine.thrustVac, d.engine.thrustVac) +
          2 * near(k.engine.ispVac, d.engine.ispVac)
        : 6;
  }
  far += Math.abs((k.crew?.seats ?? 0) - (d.crew?.seats ?? 0));
  const mods = (x: PartDef) => Object.keys(x.modules ?? {});
  const both = new Set([...mods(k), ...mods(d)]);
  far += [...both].filter(
    (m) => !(mods(k).includes(m) && mods(d).includes(m)),
  ).length;
  for (const store of new Set([
    ...Object.keys(k.holds ?? {}),
    ...Object.keys(d.holds ?? {}),
  ]))
    far += near((k.holds?.[store] ?? 0) + 1, (d.holds?.[store] ?? 0) + 1) / 2;
  return far;
}
/** The parts of the game that could stand where this one did in the ship, the likeliest first (none: nothing fits there). */
export function suggest(craft: Craft, g: Gone, s?: FlightSave): PartDef[] {
  const u = useOf(honest(craft), g.id, s);
  return PARTS.flatMap((d) => {
    const far = unlike(g, u, d);
    return far === null ? [] : [{ d, far }];
  })
    .sort((a, b) => a.far - b.far)
    .slice(0, 40)
    .map((x) => x.d);
}

// ---- The ship with other parts ----------------------------------------------------------------------------------
/** What hangs on an end of a changed part, and it on its own, is where the new part's ends are. */
function reseat(parts: CraftPart[], changed: Set<number>) {
  const by = new Map(parts.map((p) => [p.id, p]));
  const order: CraftPart[] = [];
  const kids = new Map<number, CraftPart[]>();
  for (const p of parts) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p]);
  for (const p of kids.get(-1) ?? []) order.push(p);
  for (const p of order) order.push(...(kids.get(p.id) ?? [])); // (it grows as it goes)
  for (const p of order) {
    const up = by.get(p.parent);
    if (!up || !(changed.has(p.id) || changed.has(up.id))) continue;
    if (p.node === "surface" || isGrip(p.node) || p.docked) continue;
    if (!isHere(p.part) || !isHere(up.part)) continue;
    const x = nodeOf(partDef(up.part), p.node);
    const y = nodeOf(partDef(p.part), byOf(p));
    if (!x || !y) continue;
    const d = sub(hung(up, x, y).pos, p.pos);
    for (const id of under(parts, p.id)) {
      const q = by.get(id)!;
      q.pos = add(q.pos, d);
    }
  }
}
/** The craft with other parts for those named (as: what each kind becomes). What a part was is kept on it (`once`). A copy, under its own names. */
export function swapped(craft: Craft, as: Record<string, string>): Craft {
  const out = honest(craft);
  const changed = new Set<number>();
  for (const p of everyPart(out)) {
    const to = Object.hasOwn(as, p.part) ? as[p.part] : undefined;
    if (!to || to === p.part) continue;
    p.once = p.once ?? p.part;
    p.part = to;
    delete p.mode; // (another engine's)
    delete p.paint;
    if ("id" in p) changed.add(p.id);
  }
  reseat(out.parts, changed);
  return out;
}
/** What went with the parts taken out: the parts by name, and what was in them. */
export interface Left {
  /** Names of parts, and how many of each. */ parts: [string, number][];
  /** kg by what it is called. */ load: [string, number][];
  /** Things that were packed in them. */ items: number;
}
/** The craft without the parts that aren't here and all that hangs on them. null: nothing is left (its first part is one of them). */
export function without(craft: Craft): { craft: Craft; left: Left } | null {
  const c = honest(craft);
  const out = new Set<number>();
  for (const p of c.parts)
    if (!isHere(p.part)) for (const id of under(c.parts, p.id)) out.add(id);
  const root = c.parts.find((p) => p.parent === -1);
  if (!root || out.has(root.id)) return null;
  const names = new Map<string, number>();
  const tell = (part: string) =>
    names.set(nameOf(part), (names.get(nameOf(part)) ?? 0) + 1);
  for (const p of c.parts) if (out.has(p.id)) tell(p.part);
  const loose = (c.loose ?? []).filter((l) => {
    const bad = l.parts.some((p) => !isHere(p.part));
    if (bad) for (const p of l.parts) tell(p.part);
    return !bad;
  });
  const crew = c.crew
    ? Object.fromEntries(Object.entries(c.crew).filter(([id]) => !out.has(+id)))
    : undefined;
  return {
    craft: {
      ...c,
      parts: c.parts.filter((p) => !out.has(p.id)),
      ...(c.loose ? { loose } : {}),
      ...(crew ? { crew } : {}),
    },
    left: { parts: [...names], load: [], items: 0 },
  };
}
/** What a part is called, here or not. */
export const nameOf = (id: string) =>
  isHere(id) ? partDef(id).name : (knownOf(id)?.name ?? baseId(id));

// ---- The same for a ship that is somewhere, with what it has aboard ---------------------------------------------------
const on = (c: Compiled, s: FlightSave) => (i: number) =>
  attachedAt(c, c.parts[i].seg, s.stageIdx) && !s.lost.includes(i);
/** kg aboard by what it is: each propellant, what the thrusters burn, and each resource. */
function loadOf(s: FlightSave): Map<string, number> {
  const m = new Map<string, number>();
  const put = (k: string, kg: number) => {
    if (kg > 0) m.set(k, (m.get(k) ?? 0) + kg);
  };
  const keys = s.fuels?.length === s.prop.length ? s.fuels : null;
  s.prop.forEach((kg, j) =>
    put(fuelName(keys ? keys[j].split(":")[1] : LEGACY_FUEL), kg ?? 0),
  );
  put("thruster propellant", s.rcsProp);
  for (const [id, kg] of Object.entries(s.stores ?? {}))
    put(RESOURCES.get(id)?.name ?? id, kg);
  return m;
}
const itemsIn = (s: FlightSave) =>
  Object.values(s.inv ?? {}).reduce((n, l) => n + (l?.length ?? 0), 0);
/** What was aboard and isn't any more. */
function leftOf(
  was: FlightSave,
  now: FlightSave,
): Pick<Left, "load" | "items"> {
  const after = loadOf(now);
  return {
    load: [...loadOf(was)]
      .map(([k, kg]): [string, number] => [k, kg - (after.get(k) ?? 0)])
      .filter(([, kg]) => kg > 0.5),
    items: Math.max(0, itemsIn(was) - itemsIn(now)),
  };
}
/** A save for a craft whose parts are all here again: what was aboard, as far as there is room for it where it was. */
function settled(craft: Craft, c: Compiled, was: FlightSave): FlightSave {
  const s = structuredClone(was);
  const has = savedIn(c.pools, was);
  const aboard = on(c, s);
  s.prop = c.pools.map((p, j) => {
    const kg = has[j] ?? 0;
    // (a stage let go is as it was)
    return attachedAt(c, p.seg, s.stageIdx) ? Math.min(kg, p.cap) : kg;
  });
  if (c.told) s.fuels = keysOf(c);
  else delete s.fuels;
  delete s.tank; // (settled again, by size)
  s.chuteT = c.chutes.map((_, i) => was.chuteT[i] ?? NaN);
  s.rcsProp = Math.min(s.rcsProp, rcsCap(c, aboard));
  if (s.power) s.power.charge = Math.min(s.power.charge, powerCap(c, aboard));
  const stores = Object.entries(s.stores ?? {});
  for (const store of new Set(
    stores.map(([id]) => RESOURCES.get(id)?.store ?? ""),
  )) {
    const here = stores.filter(
      ([id]) => (RESOURCES.get(id)?.store ?? "") === store,
    );
    const all = here.reduce((m, [, kg]) => m + kg, 0);
    const room = roomFor(c, aboard, store);
    if (all > room)
      for (const [id, kg] of here) s.stores![id] = (kg * room) / all;
  }
  for (const i of Object.keys(s.inv ?? {}))
    if (!craft.parts[+i] || !lockerOf(craft.parts[+i].part)) delete s.inv![+i];
  return s;
}
/** A ship as it stands, the way the welder has it: its craft with a block for each part that isn't here. */
export const sideOf = (name: string, craft: Craft, s: FlightSave): Side => {
  const made = fitted(craft);
  return { name, craft: made, c: compile(made), s };
};
/**
 * The ship with other parts for those named. While parts are still missing after that, its save is left as it is: what
 * they hold is theirs. Once all are here, what has no room where it was is `left`.
 */
export function replaced(
  x: Side,
  as: Record<string, string>,
): { side: Side; left: Left; whole: boolean } {
  const craft = swapped(x.craft, as);
  const made = fitted(craft);
  uncover(made, (id) => [x.craft, id]);
  const bared = new Set(made.parts.flatMap((p) => (p.cover ? [] : [p.id])));
  for (const p of craft.parts) if (bared.has(p.id)) delete p.cover;
  const c = compile(made);
  const whole = !goneIn(craft).length;
  const s = whole ? settled(craft, c, x.s) : x.s;
  return {
    side: { name: x.name, craft, c, s },
    left: { parts: [], ...leftOf(x.s, s) },
    whole,
  };
}
/** Of the parts that fit (suggest), the likeliest dozen with those first that leave the least of the load without room. */
export function byLoss(x: Side, g: Gone, fit: PartDef[]): PartDef[] {
  const lost = (d: PartDef) => {
    try {
      const craft = swapped(x.craft, { [g.id]: d.id });
      const s = settled(craft, compile(fitted(craft)), x.s);
      // (in steps of 100 kg: a little more or less doesn't put a likelier part behind)
      return Math.round(
        leftOf(x.s, s).load.reduce((m, [, kg]) => m + kg, 0) / 100,
      );
    } catch {
      return Infinity;
    }
  };
  const first = fit.slice(0, 12).map((d, i) => ({ d, i, kg: lost(d) }));
  first.sort((a, b) => a.kg - b.kg || a.i - b.i);
  return [...first.map((f) => f.d), ...fit.slice(12)];
}
/**
 * The ship without the parts that aren't here, and all that hangs on them. null: no ship is left of it (its first part
 * goes, or somebody aboard has no seat any more): it can only be recovered.
 */
export function cutDown(x: Side): { side: Side; left: Left } | null {
  const cut = without(x.craft);
  if (!cut) return null;
  const { craft, c, s } = x;
  const real = honest(craft).parts;
  const gone = new Set(
    craft.parts.filter((_, i) => !isHere(real[i].part)).map((p) => p.id),
  );
  const up = new Map(craft.parts.map((p) => [p.id, p.parent]));
  const below = (id: number) => {
    for (let k = up.get(id); k !== undefined && k !== -1; k = up.get(k))
      if (gone.has(k)) return true;
    return false;
  };
  const heads = craft.parts.filter((p) => gone.has(p.id) && !below(p.id));
  if (!heads.length) return null;
  const all = new Set<number>();
  for (const h of heads)
    for (const id of under(craft.parts, h.id)) {
      const i = craft.parts.findIndex((p) => p.id === id);
      if (attachedAt(c, c.parts[i].seg, s.stageIdx)) all.add(id);
    }
  let rest: Side | null;
  try {
    // (no shell is newly kept: one with nothing left in it would be all a missing payload left behind)
    rest = take(
      x,
      {
        heads: heads.map((p) => p.id),
        all,
        mass: 0,
        total: 0,
        mirror: false,
        whole: false,
      },
      false,
    ).rest;
  } catch {
    return null;
  }
  if (!rest) return null;
  if ((rest.s.crew?.aboard.length ?? 0) < (s.crew?.aboard.length ?? 0))
    return null;
  const made = honest(rest.craft);
  const now = settled(made, rest.c, rest.s);
  return {
    side: { ...rest, craft: made, s: now },
    left: { parts: cut.left.parts, ...leftOf(s, now) },
  };
}
