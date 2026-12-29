import { kindOf, ofStage, tankOf } from "./fuelSets";
import type { Controls, PartFacts, Person, SaveFacts } from "./savedGame";
import { PLACES, placeOf } from "./places";
import { settle, type Spot } from "./settle";
import { resourceId, unitKg } from "./works";
import { DEEDS, DEED_BIT, levelOf, type Deed } from "../crew/skill";
import type { ModuleStates } from "../modules/types";
import type { CrewMember, CrewRecord, Role } from "../crew/roster";
import type { Flag } from "../render/crewView";
import { TELLUS, WORLDS, type Body } from "../sim/bodies";
import type { FlightSave } from "../sim/protocol";
import { ablatorOf, partDef } from "../vessel/catalog";
import { powerCap, rcsCap, roomFor } from "../vessel/dock";
import { PROPELLANTS } from "../vessel/propellants";
import { RESOURCES, ensureResource, fmtKg } from "../vessel/resources";
import { settle as settleTanks } from "../vessel/tanks";
import {
  byOf,
  type CCrew,
  type Compiled,
  type Craft,
  type CraftPart,
} from "../vessel/craft";
import { add, cross, norm, scale, type Vec3 } from "../sim/vec";
import { groundHeight } from "../terrain/height";

/**
 * What a KSP save says beyond where a ship was: how much fuel it had, which parts stood open, who
 * sat where, and the flags. A part of the save is found in ours through `from` (craftFile.ts: file part → craft part id).
 */
export interface Link {
  craft: Craft;
  def: Compiled;
  from: (number | undefined)[];
  parts: PartFacts[];
}
/** The part of the compiled ship that KSP's part k became (-1: none). */
const spot = (l: Link, k: number) => {
  const id = l.from[k];
  const i = id === undefined ? -1 : l.craft.parts.findIndex((p) => p.id === id);
  return i < l.def.parts.length ? i : -1;
};

/** Each pool's propellant as the save had it (kg), the way the tanks were: by the fraction of KSP's full; and each tank's own level. */
export function propOf(
  l: Link,
  left: string[],
): Pick<FlightSave, "prop"> & { tank: number[] } {
  const { pools } = l.def;
  const cur = pools.map(() => 0);
  const top = pools.map(() => 0);
  // Each tank by its own fraction of full (a part the save says nothing of: full), then made to add up to the pools.
  const frac = l.def.parts.map(() => 1);
  const ship = new Map<string, [number, number]>();
  let nowhere = 0;
  l.parts.forEach((pf, k) => {
    const i = spot(l, k);
    const res = pf.res.filter(([, , m]) => m > 0);
    if (!res.length) return;
    const kg = (n: string) => unitKg(n);
    const now = tankOf(
      res.map(([n, a]) => [n, a] as const),
      kg,
    );
    const all = tankOf(
      res.map(([n, , m]) => [n, m] as const),
      kg,
    );
    const j = l.def.parts[i]?.pool ?? -1;
    if (all.prop > 0 && !(pools[j]?.cap > 0)) nowhere += now.prop;
    else if (all.prop > 0) {
      cur[j] += now.prop;
      top[j] += all.prop;
      frac[i] = Math.min(1, Math.max(0, now.prop / all.prop));
    }
    for (const [n, a, m] of res) {
      if (all.used.has(n)) continue;
      const kind = kindOf([n]);
      if (!kind || ofStage(kind.fuel)) continue;
      const [x, y] = ship.get(kind.fuel) ?? [0, 0];
      ship.set(kind.fuel, [x + a, y + m]);
    }
  });
  const prop = pools.map((p, j) => {
    const s = !ofStage(p.fuel) ? ship.get(p.fuel) : undefined;
    const [x, y] = s ?? [cur[j], top[j]];
    return y > 0 ? p.cap * Math.min(1, Math.max(0, x / y)) : p.cap;
  });
  if (nowhere >= 1)
    left.push(`${fmtKg(nowhere)} of fuel (no tank for it here)`);
  const rough = l.def.parts.map((p, i) => partDef(p.def).prop * frac[i]);
  return { prop, tank: settleTanks(l.def, prop, rough) };
}

/** What the ship's own stores hold in the save, by our name: [now, most], in kg; and what nobody here knows the weight of. */
function heldOf(l: Link) {
  const kg = new Map<string, [number, number]>();
  const strange = new Map<string, number>();
  for (const pf of l.parts) {
    const res = pf.res.filter(([, , m]) => m > 0);
    const { used } = tankOf(
      res.map(([n, , m]) => [n, m] as const),
      (n) => unitKg(n),
    );
    for (const [n, a, m] of res) {
      if (used.has(n) || NO_CARGO.test(n)) continue;
      const u = unitKg(n);
      if (u === undefined) {
        if (a > 0) strange.set(n, (strange.get(n) ?? 0) + a);
        continue;
      }
      const id = n === "XenonGas" ? "xenon" : resourceId(n);
      const [x, y] = kg.get(id) ?? [0, 0];
      kg.set(id, [x + a * u, y + m * u]);
    }
  }
  return { kg, strange };
}
/** Charge and monopropellant have numbers of their own, air is taken in as it flies, and a shield here has no weight to burn off. */
const NO_CARGO =
  /^(ElectricCharge|StoredCharge|MonoPropellant|Ablator|Intake(Air|Atm))$/i;
/** KSP has one ore, the isru mod two: it is taken to be as much of each. */
const ORES = ["isru.fuel-ore", "isru.oxidizer-ore"];

/**
 * Cargo and the propellants of the whole ship, in its stores. Cargo weighs what it did, as far as there is room; a propellant
 * fills its tanks as it did, since ours are of other sizes. left: what found no place.
 */
export function storesOf(
  l: Link,
  left: string[],
): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  const { kg, strange } = heldOf(l);
  const all = () => true;
  const free = new Map<string, number>();
  for (const [id, [now, most]] of kg) {
    if (!(now > 0)) continue;
    const ids = id === "ore" && RESOURCES.has(ORES[0]) ? ORES : [id];
    const store = ensureResource(ids[0]) ? RESOURCES.get(ids[0])!.store : id;
    const room = free.get(store) ?? roomFor(l.def, all, store);
    const burnt = !!PROPELLANTS[id] || l.def.engines.some((e) => e.ship === id);
    const put = Math.min(room, burnt ? (room * now) / most : now);
    free.set(store, room - put);
    if (put > 0) for (const x of ids) out[x] = put / ids.length;
    const over = burnt && put > 0 ? 0 : now - put;
    if (over >= 1)
      left.push(
        `${fmtKg(over)} of ${(ids === ORES ? "ore" : (RESOURCES.get(id)?.name ?? id)).toLowerCase()} (no room for it here)`,
      );
  }
  for (const [n, a] of strange)
    left.push(`${Math.round(a)} units of ${n} (not known here)`);
  return l.def.parts.some((p) => partDef(p.def).holds) ? out : undefined;
}

/** How full of something the whole ship was, 0..1. none: when nothing in the save holds any. */
const fullOf = (l: Link, name: string, none: number) => {
  let [now, most] = [0, 0];
  for (const [n, a, m] of l.parts.flatMap((p) => p.res))
    if (n === name) [now, most] = [now + a, most + m];
  return most > 0 ? Math.min(1, Math.max(0, now / most)) : none;
};
/** Its battery and the tanks of its thrusters, as full as they were. What it uses is worked out when the world is made (ui/saveWorld.ts). */
export function chargeOf(l: Link): Pick<FlightSave, "power" | "rcsProp"> {
  const cap = powerCap(l.def, () => true);
  const charge = cap * fullOf(l, "ElectricCharge", 1);
  return {
    rcsProp: rcsCap(l.def, () => true) * fullOf(l, "MonoPropellant", 0),
    power: {
      charge,
      cap,
      dead: cap > 0 && charge <= 0,
      load: { use: 0, steady: 0, sun: 0, cells: [] },
    },
  };
}

/** Has this part done what its stage is for? By its own state; one that says nothing, by the stage the ship was at. */
function fired(pf: PartFacts, p: CraftPart, stg: number): boolean {
  const d = partDef(p.part);
  const own = d.engine
    ? pf.engine?.fired
    : d.chute
      ? pf.chute && (pf.chute === "open" || pf.chute === "cut")
      : d.fairing
        ? pf.bare
        : pf.loosed;
  return own ?? (pf.istg ?? -1) >= stg;
}
/**
 * The design as the ship was by then, in place: what has been fired is stage 0, and the rest follow in their order. Returns how
 * many stages it has behind it. What was on the far side of a decoupler that has let go isn't in the save, so the decoupler
 * is only a part of the hull now. A part whose stage went by without it (one that was docked, or repacked) comes last,
 * and those keep their order among themselves.
 */
export function stagesOf(
  l: Pick<Link, "craft" | "from" | "parts">,
  stg = Infinity,
): number {
  const by = new Map(l.craft.parts.map((p) => [p.id, p]));
  const spent: CraftPart[] = [];
  const late = new Set<CraftPart>();
  l.parts.forEach((pf, k) => {
    const p = by.get(l.from[k] ?? -1);
    if (!p) return;
    const d = partDef(p.part);
    if (d.kind === "decoupler" || d.kind === "radial") {
      if (fired(pf, p, stg)) {
        p.stage = -1;
        if (d.kind === "decoupler") p.shroud = false;
      } else if ((pf.istg ?? -1) >= stg) late.add(p);
    } else if (d.engine || d.chute || d.fairing) {
      if (fired(pf, p, stg)) spent.push(p);
      else if ((pf.istg ?? -1) >= stg) late.add(p);
    }
  });
  const first = spent.length ? 1 : 0;
  const key = (p: CraftPart) => p.stage + (late.has(p) ? 1e6 : 0);
  const ahead = l.craft.parts.filter((p) => p.stage >= 0 && !spent.includes(p));
  const order = [...new Set(ahead.map(key))].sort((a, b) => a - b);
  for (const [p, x] of ahead.map((p) => [p, key(p)] as const))
    p.stage = first + order.indexOf(x);
  for (const p of spent) p.stage = 0;
  return first;
}
/**
 * Ships that had docked, marked as ours are when they dock (vessel/dock.ts), so that they can part again: in place.
 * Each keeps the name it had.
 */
export function dockedOf(
  l: Pick<Link, "craft" | "from" | "parts">,
  name: string,
) {
  const { craft } = l;
  const by = new Map(craft.parts.map((p) => [p.id, p]));
  const ports = new Map<number, string>();
  l.parts.forEach((pf, k) => {
    const id = l.from[k];
    if (id !== undefined && pf.docked !== undefined) ports.set(id, pf.docked);
  });
  const heads = craft.parts.filter(
    (p) =>
      ports.has(p.id) &&
      ports.has(p.parent) &&
      p.node !== "surface" &&
      byOf(p) !== "surface" &&
      [p, by.get(p.parent)!].every((x) => partDef(x.part).kind === "dock"),
  );
  if (!heads.length) return;
  const marks: NonNullable<Craft["ships"]> = {};
  const claim = (root: CraftPart, called: string) => {
    const n = Object.keys(marks).length + 1;
    marks[n] = {
      name: called || name,
      ...(craft.told && { told: true as const }),
      root: root.id,
      pos: [...root.pos],
      rot: root.rot,
      pitch: root.pitch ?? 0,
      roll: root.roll ?? 0,
      off: [],
    };
    return n;
  };
  for (const h of heads) h.docked = byOf(h);
  // (a part comes after the one it hangs on)
  for (const p of craft.parts) {
    const up = by.get(p.parent);
    if (!up)
      p.ship = claim(
        p,
        ports.get(heads.find((h) => rootOf(by, h) === p)!.parent)!,
      );
    else p.ship = p.docked ? claim(p, ports.get(p.id)!) : up.ship;
  }
  craft.ships = marks;
}
/** The first part of the ship that p has docked to. */
const rootOf = (by: Map<number, CraftPart>, p: CraftPart) => {
  let x = by.get(p.parent);
  while (x && !x.docked && by.has(x.parent)) x = by.get(x.parent);
  return x;
};

/** How each part was: open or shut, lit, off, bent, its canopy out, its engine held back. By part of the compiled ship. */
export function partsOf(
  l: Link,
): Pick<
  FlightSave,
  "mods" | "chuteT" | "engOff" | "engLimit" | "broken" | "flats" | "worn"
> {
  const mods: Record<number, ModuleStates> = {};
  l.def.parts.forEach((p, i) => {
    if (p.mod) mods[i] = structuredClone(p.mod);
  });
  const set = (i: number, name: string, x: Record<string, unknown>) => {
    if (partDef(l.def.parts[i].def).modules?.[name])
      mods[i] = { ...mods[i], [name]: { ...mods[i]?.[name], ...x } };
  };
  const chuteT = l.def.chutes.map(() => NaN);
  const [off, broken, flats]: number[][] = [[], [], []];
  const worn: Record<number, number> = {};
  l.parts.forEach((pf, k) => {
    const i = spot(l, k);
    if (i < 0) return;
    if (pf.open !== undefined)
      set(i, "deploy", { open: pf.open, at: pf.open ? 1 : 0 });
    if (pf.light !== undefined)
      set(i, "lights", { on: pf.light, at: pf.light ? 1 : 0 });
    if (pf.chute === "armed") set(i, "autoOpen", { on: true });
    const c = l.def.chutes.findIndex((x) => x.part === i);
    // (long open: it has filled)
    if (c >= 0 && pf.chute === "open") chuteT[c] = -1000;
    if (c >= 0 && pf.chute === "cut") chuteT[c] = -Infinity;
    if (
      pf.engine?.fired &&
      !pf.engine.lit &&
      partDef(l.def.parts[i].def).engine
    )
      off.push(i);
    if (pf.broken) broken.push(i);
    if (pf.flat) flats.push(i);
    // As much of its ablator is gone as was there.
    const [, has, most] = pf.res.find(([n]) => n === "Ablator") ?? [];
    const full = ablatorOf(partDef(l.def.parts[i].def));
    if (most && has !== undefined && has < most && full > 0)
      worn[i] = full * (1 - Math.max(0, has) / most);
  });
  return {
    chuteT,
    engOff: off,
    engLimit: l.def.engines.flatMap((e): [number, number][] =>
      e.limit === undefined ? [] : [[e.part, e.limit]],
    ),
    ...(Object.keys(mods).length && { mods }),
    ...(broken.length && { broken }),
    ...(flats.length && { flats }),
    ...(Object.keys(worn).length && { worn }),
  };
}
/** What a ship had that nothing here keeps, in a few words each. */
export function leftOf(parts: PartFacts[], controls?: Controls): string[] {
  const sum = (k: "science" | "running") =>
    parts.reduce((n, p) => n + (p[k] ?? 0), 0);
  const [science, running] = [sum("science"), sum("running")];
  return [
    ...(science ? [`${science} science result${science > 1 ? "s" : ""}`] : []),
    ...(running
      ? [
          `${running} drill${running > 1 ? "s" : ""} or converters at work (switch them on again)`,
        ]
      : []),
    ...(controls?.target ? ["its target"] : []),
  ];
}

const ROLE: Record<string, Role> = {
  Pilot: "pilot",
  Engineer: "engineer",
  Scientist: "scientist",
};
const hash = (s: string) => {
  let h = 5381;
  for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h;
};
const GREENS = ["#7fbf5a", "#8ccb62", "#74b552", "#93cf6e"];
/** A kerbal of the save as one of the world's crew: the same looks each time. */
export function memberOf(name: string, trait: string | undefined): CrewMember {
  const h = hash(name);
  const first = name.replace(/ Kerman$/, "");
  return {
    id:
      `ksp-${first.toLowerCase().replace(/[^\w]+/g, "-")}`.slice(0, 20) +
      `-${h.toString(36)}`,
    name: first.slice(0, 40),
    role: ROLE[trait ?? ""] ?? "cadet",
    bio: "From a Kerbal Space Program saved game.",
    skin: GREENS[h % GREENS.length],
    eyes: "#2b2b2b",
    antenna: (["curl", "bulb", "tall", "droop"] as const)[(h >>> 3) % 4],
    freckles: h % 3 === 0,
    size: 0.95 + ((h >>> 5) % 10) / 100,
  };
}

/** KSP's names for what our crew learn from too (crew/skill.ts). */
const LEARNT: Record<string, Deed> = {
  Orbit: "orbit",
  Land: "land",
  PlantFlag: "flag",
  ExitVessel: "space",
};
/** What they have done, as if they had done it here: each thing teaches once for each world, more the further from home (app/jobs.ts, taught). */
function recordOf(p: Person): CrewRecord {
  const count = (what: string) => p.log.filter(([x]) => x === what).length;
  const done: Record<string, number> = {};
  let xp = p.extra;
  const learn = (what: Deed, B: Body) => {
    if ((done[B.id] ?? 0) & DEED_BIT[what]) return;
    done[B.id] = (done[B.id] ?? 0) | DEED_BIT[what];
    xp += DEEDS[what] * (B === TELLUS ? 1 : B.parent === TELLUS.id ? 3 : 5);
  };
  for (const [what, where] of p.log) {
    const at = PLACES.find((x) => x.ksp === where)?.ours ?? where;
    const B = WORLDS.find((x) => x.name === at);
    if (!B || !Object.hasOwn(LEARNT, what)) continue;
    learn(LEARNT[what], B);
    // (nobody plants a flag from the hatch)
    if (what === "PlantFlag") learn("walk", B);
  }
  return {
    evas: count("ExitVessel"),
    flags: count("PlantFlag"),
    samples: 0,
    reports: 0,
    ...(xp > 0 && { xp }),
    ...(xp > 0 && { done }),
  };
}

/** The people of a save as they find their places: who is the world's crew, and who found no seat. */
export class People {
  readonly members = new Map<string, CrewMember>();
  readonly log: Record<string, CrewRecord> = {};
  /** No seat was found for them: they are at home. */ readonly unseated: string[] =
    [];
  /** Who has a seat: nobody gets two, though a save may name them twice. */
  readonly seated = new Set<string>();
  constructor(private readonly roster: SaveFacts["roster"]) {}
  member(who: string): CrewMember {
    const had = this.members.get(who);
    if (had) return had;
    const p = Object.hasOwn(this.roster, who) ? this.roster[who] : undefined;
    const m = memberOf(who, p?.trait);
    this.members.set(who, m);
    if (p) this.log[m.id] = recordOf(p);
    return m;
  }
  /** Everybody alive who isn't on a ship is at home. */
  home() {
    for (const [who, p] of Object.entries(this.roster))
      if (!p.dead && who) this.member(who);
  }
  /** In a seat of the ship: seat j of part i if it is free, else any. False: there is none. */
  seat(def: Compiled, aboard: CCrew[], who: string, i = -1, j = 0): boolean {
    const seats = def.parts.map((p) => partDef(p.def).crew?.seats ?? 0);
    const free = (at: number, seat: number) =>
      seat < seats[at] && !aboard.some((c) => c.part === at && c.seat === seat);
    const any = (at: number) =>
      [...Array(seats[at]).keys()].find((x) => free(at, x));
    const [part, seat] =
      i >= 0 && free(i, j)
        ? [i, j]
        : ((i >= 0 ? [i, ...seats.keys()] : [...seats.keys()])
            .map((at) => [at, any(at)] as const)
            .find(([, x]) => x !== undefined) ?? []);
    if (part === undefined || seat === undefined) return false;
    const m = this.member(who);
    const level = levelOf(this.log[m.id]?.xp ?? 0);
    this.seated.add(who);
    aboard.push({ id: m.id, name: m.name, role: m.role, part, seat, level });
    return true;
  }
}
/** Who sat where: in the part they were in, by seat; else any free seat; else at home. */
export function crewOf(l: Link, people: People): CCrew[] {
  const out: CCrew[] = [];
  const all = l.parts.flatMap((pf, k) => {
    const at = spot(l, k);
    const seats = at < 0 ? 0 : (partDef(l.def.parts[at].def).crew?.seats ?? 0);
    return pf.crew.map((who, j) => ({ who, at, j, own: j < seats }));
  });
  // (first those who keep their own seat, so that nobody else is put in it)
  for (const x of [...all.filter((y) => y.own), ...all.filter((y) => !y.own)])
    if (!people.seated.has(x.who) && !people.seat(l.def, out, x.who, x.at, x.j))
      people.unseated.push(x.who);
  return out;
}

const EAST_UP: Vec3 = [0, 1, 0];
const unit = (lat: number, lon: number): Vec3 => {
  const [a, o] = [(lat * Math.PI) / 180, (lon * Math.PI) / 180];
  return [Math.cos(a) * Math.cos(o), Math.sin(a), -Math.cos(a) * Math.sin(o)];
};
const tangents = (d: Vec3): [Vec3, Vec3] => {
  const e = norm(cross(Math.abs(d[1]) > 0.999 ? [1, 0, 0] : EAST_UP, d));
  return [e, cross(d, e)];
};
/** A ship that was landed: where it was (KSP) and where it went (ours). */
export interface Down {
  ref: number;
  lat: number;
  lon: number;
  spot: Spot;
}
const NEAR = 1_500;
/** The flags of the save: beside the ship they stood by (the same way off, as that ship moved), else on flat ground nearest. */
export function flagsOf(flags: SaveFacts["flags"], down: Down[]): Flag[] {
  const out: Flag[] = [];
  const alone: { f: SaveFacts["flags"][number]; B: Body; icy?: boolean }[] = [];
  const make = (f: SaveFacts["flags"][number], B: Body, d: Vec3) => {
    const [e] = tangents(d);
    out.push({
      body: B.id,
      at: scale(
        d,
        B.radius +
          (B.ocean
            ? Math.max(0, groundHeight(B.id, d, B.radius))
            : groundHeight(B.id, d, B.radius)),
      ),
      face: e,
      by: "",
      name: f.name,
      color: "#e8e8e8",
      ...(f.text && { plaque: { site: "", t: 0, text: f.text } }),
    });
  };
  for (const f of flags) {
    const p = placeOf(f.ref);
    if (!p) continue;
    const R = p.ksp.radius;
    const [fu] = [unit(f.lat, f.lon)];
    let best: Down | undefined;
    let far = NEAR;
    for (const s of down) {
      if (s.ref !== f.ref) continue;
      const u = unit(s.lat, s.lon);
      const m =
        R * Math.acos(Math.min(1, fu[0] * u[0] + fu[1] * u[1] + fu[2] * u[2]));
      if (m < far) [best, far] = [s, m];
    }
    if (!best) {
      alone.push({ f, B: p.body, icy: p.ksp.icy });
      continue;
    }
    // metres east and north of the ship, on KSP's body
    const [e0, n0] = tangents(unit(best.lat, best.lon));
    const dv = fu.map((x, i) => x - unit(best.lat, best.lon)[i]) as Vec3;
    const [E, N] = [e0, n0].map(
      (t) => R * (dv[0] * t[0] + dv[1] * t[1] + dv[2] * t[2]),
    );
    const [e, n] = tangents(best.spot.d);
    make(
      f,
      p.body,
      norm(
        add(
          best.spot.d,
          add(scale(e, E / p.body.radius), scale(n, N / p.body.radius)),
        ),
      ),
    );
  }
  const spots = settle(
    alone.map(({ f, icy }) => ({
      lat: f.lat,
      lon: f.lon,
      radius: placeOf(f.ref)!.ksp.radius,
      wet: false,
      icy,
    })),
    (i) => alone[i].B,
  );
  alone.forEach(({ f, B }, i) => {
    const sp = spots[i];
    if (sp) make(f, B, sp.d);
  });
  return out;
}
