import type { Hurt } from "./padHurt";
import type { HoseTie } from "../vessel/hose";
import type { Flag } from "../render/crewView";
import { done, got } from "../idb";
import {
  ROLES,
  type CrewMember,
  type CrewLook,
  type CrewRecord,
  type CrewStore,
  type Dose,
  type Role,
} from "../crew/roster";
import type { FlightSave, InOrbit, OnGround } from "../sim/protocol";
import { BODIES, LEVELS, type Level } from "../sim/bodies";
import type { PlanNode } from "../sim/plan";
import type { TripNote } from "../audio/mission";
import type { BurnKind, Recipe } from "../sim/queue";
import type { Suborbital } from "../sim/suborbital";
import { dot, type Vec3 } from "../sim/vec";
import { cantStand, isRunway, soundBuilt, type Built } from "../terrain/base";
import { HOME, placed, toPad, toPlot, type Site } from "../terrain/sites";
import type { Craft } from "../vessel/craft";
import { isFrom } from "../vessel/shipFile";
import { isObj } from "../vessel/versions";
import { STARTER, soundStock, type Stock } from "./stock";
import type { Trip } from "../progress/trip";
import {
  soundRuns,
  type Auto,
  type Far,
  type Ferry,
  type Rec,
  type Run,
} from "./routes";
import { soundLying, type Lying } from "./lying";
import { soundKits } from "../vessel/kit";
import { hasGround } from "./sites";
import { isThere, sortAway, type Away } from "./aside";
import { VERSION, migrate } from "./migrate";

/**
 * Worlds, kept in this browser (IndexedDB). A world is a clock and the ships in it. Each ship points at a frozen
 * copy of its design by the design's own hash: designs in the builder can change or go without touching what flies.
 */
export interface Vessel {
  id: string;
  name: string;
  design: string; // hash of a Design
  state: FlightSave; // exact at state.t; idle ships follow from it (src/sim/idle.ts)
  rolledOut: number; // world time it was put on the pad
  flown: boolean; // it has left the pad
  rec?: Rec; // the trip it is on, as far as it can be flown again by itself (routes.ts)
  auto?: Auto; // it flies by itself: state is how it was when its present stretch began
  ferry?: Ferry; // it goes to and fro by itself until all the material is across (routes.ts)
  lends?: true; // told to work for the base it stands at (app/othersView.ts)
  trip?: Trip; // what it has done since it last stood at home, where things have to be earned
  shield?: boolean; // absent: as the agency has it
  safe?: Safe;
  plan?: FlightPlan;
  /** A hose out from this ship to another (src/app/hose.ts). */
  hose?: HoseTie;
  /** A seat in another agency's ship, as its passenger: its key there. Never kept or sent, and gone when the ride ends (src/online/rideAlong.ts). */
  guest?: string;
  /** In the shared world, others may come aboard while it is flown without asking first (absent: they ask). */
  open?: true;
}
/** Where a ship can be put back to in the shared world (src/app/safe.ts). pieces: ships that broke off it since. */
export interface Safe {
  label: string;
  was: Vessel;
  pieces?: string[];
}
export interface Design {
  /** VERSION.design (absent: 1). */ v?: number;
  hash: string;
  craft: Craft;
}
/** The world as it was at a moment that can be gone back to. */
export interface Before {
  t: number;
  vessels: Vessel[];
  /** The radiation everybody had taken. */ dose?: Record<string, Dose>;
  /** What everybody had done and learnt. */
  log?: CrewStore["log"];
  /** How long the list of what was earned was. */ earned?: number;
}
/** Who the sites and ships belong to. color: #rrggbb, the livery too ('': not chosen yet). */
/** shield: up on all its ships that don't say otherwise (absent: up). */
export interface Agency {
  id: string;
  name: string;
  color: string;
  shield?: boolean;
}
export interface WorldSite extends Site {
  agency: string;
  /** What mods keep on it, by mod (ctx.kept.on): the game never reads it. */
  data?: Record<string, Record<string, any>>;
}
/** craft: as launched, with its staging as rearranged since. site: where from. */
export interface Revert {
  vessel: string;
  site?: string;
  /** Which pad or runway there it starts from, if one was chosen. */ spot?: string;
  craft: Craft;
  /** It was placed in orbit, not launched. */ placed?: InOrbit;
  /** Or placed on the ground. */ placedOn?: OnGround;
  launch: Before;
  /** What building it took from a base (world/yard.ts), to go back if the launch is undone. fill: how full its tanks started. */
  took?: { id: string; material: number; propellant: number; fill?: number };
  marks?: Mark[];
  /** Worlds saved before there were marks. */ orbit?:
    (Before & { save: FlightSave }) | null;
}
/** An automatic checkpoint of the flight. label: what had just happened ("Orbit around Selene"). */
export interface Mark extends Before {
  label: string;
  save: FlightSave;
}
/** The flight's checkpoints, oldest first. */
export const marksOf = (r: Revert | null): Mark[] =>
  (r?.marks ?? (r?.orbit ? [{ ...r.orbit, label: "Orbit" }] : [])).filter((m) =>
    isThere(m.save.body),
  );
/** The version of the planets' distances. Raise it when they change, and bring older worlds along (moved.ts). */
export const ORBITS = 2;
/** post: it was begun; the orbit it leads to, and its whole Δv. */
export interface PlannedBurn extends PlanNode {
  kind: BurnKind;
  recipe: Recipe | null;
  hand: boolean;
  post?: { body: number; r: Vec3; v: Vec3; dv: Vec3 };
}
/** What a ship was about to do when it was last flown: the burns planned, and its target. */
export interface FlightPlan {
  nodes: PlannedBurn[];
  target: number | null;
  ship: string | null;
  /** How far Mission Control's coaching has got (audio/mission.ts). */ trip?: TripNote | null;
  /** The suborbital flight it is on. */ hop?: {
    from: string;
    name: string;
    to: Vec3;
    f: Suborbital;
    again: number;
  };
}
export interface World {
  id: string;
  name: string;
  /** VERSION.world of src/world/migrate.ts (absent: 1). */
  format: number;
  level: Level; // how the planets are laid out; never changes
  /** Flight help (Mission Control's coaching): absent until decided. */
  help?: boolean;
  orbits?: number; // ORBITS its ships were last settled for (absent: 1)
  created: number;
  saved: number; // Date.now()
  t: number; // s
  active: string | null; // the ship being flown
  fallen?: Vessel; // the one lost last, while it can still be put back
  plugins: {
    id: string;
    version: string;
    /** Absent: saved before it was kept. */ name?: string;
    /** The numbers of the worlds it brings. */ worlds?: number[];
    /** Where it is to be had again (ModMark, vessel/shipFile.ts). */ from?: string;
  }[];
  /** What this world has chosen of the mods that are installed, by id: false is off here. Absent: as the game has them (a world from before), or none chosen. */
  mods?: Record<string, boolean>;
  crew: CrewStore;
  flags: Flag[];
  /** Things that lie on the ground by themselves (lying.ts). Absent: none. */
  things?: Lying[];
  /** What has to be earned here. earn: money, science, parts and bases (src/progress/). Absent: all free, as in My Worlds. */
  rules?: { earn?: boolean };
  data?: Record<string, Record<string, any>>; // what mods keep with the world, by mod (ctx.world)
  /** Trips that can be flown again by themselves. */
  routes?: Far[];
  /** What is to happen with them, and with hops, by route id (routes.ts). */
  runs?: Record<string, Run>;
  /** What there is to build with at bases away from home, by site (world/stock.ts). */
  stock?: Record<string, Stock>;
  /** Its home has been given its first strip (FIRST_STRIP): whoever removes it doesn't get it again. */ strip?: true;
  /** Pads damaged by a blast, by site, where nothing is earned (where it is, the ledger has them). */
  hurt?: Record<string, Hurt>;
  /** What is at worlds that aren't there now (aside.ts). */ away?: Away;
  revert: Revert | null;
  agency: Agency;
  sites: WorldSite[]; // the home site first; never none
  site: string; // the one launched from next
}
export interface Contents {
  /** What migrate() told the player: ships that went back. Not saved. */ notes?: string[];
  /** Ships whose flight was changed by a step, to be saved. Not saved. */ moved?: string[];
  /** Ships taken out because their flight could not be carried: to be recovered at their base. Not saved. */ home?: Vessel[];
  world: World;
  vessels: Vessel[];
  designs: Design[];
}
/** ended: those of the gone that something happened to, which others may have seen. The rest are as if they had never been. */
export interface Change {
  world: World;
  put?: Vessel[];
  gone?: string[];
  ended?: End[];
  designs?: Design[];
  /** These are all there are: whatever else was kept goes. */ all?: boolean;
}
export interface End {
  id: string;
  t: number;
  why: string;
}

export interface WorldStore {
  list(): Promise<World[]>;
  load(id: string): Promise<Contents | null>;
  /** All of it, or none. */
  save(c: Change): Promise<void>;
  /** Waits until all that was saved is where it belongs, but not for longer than this. */ flush?(
    secs: number,
  ): Promise<void>;
  /** Give up designs nothing uses. */
  tidy(id: string, keep: Set<string>): Promise<void>;
  remove(id: string): Promise<void>;
}

const of = (id: string) => IDBKeyRange.bound([id], [id, []]);

export class BrowserStore implements WorldStore {
  private constructor(private readonly db: IDBDatabase) {}
  static open() {
    return BrowserStore.at("spacerace");
  }
  /** A database of that name, apart from the one with the worlds of one's own. */
  static async at(name: string): Promise<BrowserStore> {
    const rq = indexedDB.open(name, 1);
    rq.onupgradeneeded = () => {
      for (const s of ["worlds", "vessels", "designs"])
        rq.result.createObjectStore(s);
    };
    const db = await got(rq);
    db.onversionchange = () => db.close(); // a newer version of the game in another tab
    return new BrowserStore(db);
  }
  async list() {
    return (await got(
      this.db.transaction("worlds").objectStore("worlds").getAll(),
    )) as World[];
  }
  async load(id: string) {
    const t = this.db.transaction(["worlds", "vessels", "designs"]);
    const [world, vessels, designs] = await Promise.all([
      got(t.objectStore("worlds").get(id)),
      got(t.objectStore("vessels").getAll(of(id))),
      got(t.objectStore("designs").getAll(of(id))),
    ]);
    return world
      ? withStrip(opened({ world: whole(world), vessels, designs }))
      : null;
  }
  async save(c: Change) {
    const t = this.db.transaction(
      ["worlds", "vessels", "designs"],
      "readwrite",
    );
    const id = c.world.id;
    t.objectStore("worlds").put(c.world, id);
    if (c.all)
      for (const s of ["vessels", "designs"]) t.objectStore(s).delete(of(id));
    for (const v of c.put ?? []) t.objectStore("vessels").put(v, [id, v.id]);
    for (const v of c.gone ?? []) t.objectStore("vessels").delete([id, v]);
    for (const d of c.designs ?? [])
      t.objectStore("designs").put(d, [id, d.hash]);
    await done(t);
  }
  /** Its name or its mods, changed in the row as it is now, not as it was when the list was drawn: another tab may have played it since. */
  async change(id: string, what: Pick<Partial<World>, "name" | "mods">) {
    const t = this.db.transaction("worlds", "readwrite");
    const o = t.objectStore("worlds");
    const w = (await got(o.get(id))) as World | undefined;
    if (w) o.put({ ...w, ...what }, id);
    await done(t);
  }
  async tidy(id: string, keep: Set<string>) {
    const t = this.db.transaction("designs", "readwrite");
    const s = t.objectStore("designs");
    for (const k of await got(s.getAllKeys(of(id))))
      if (!keep.has((k as string[])[1])) s.delete(k);
    await done(t);
  }
  async remove(id: string) {
    const t = this.db.transaction(
      ["worlds", "vessels", "designs"],
      "readwrite",
    );
    t.objectStore("worlds").delete(id);
    t.objectStore("vessels").delete(of(id));
    t.objectStore("designs").delete(of(id));
    await done(t);
  }
}

/** Nowhere to keep it (private browsing, the ?start= shortcuts): the world lasts as long as the page. */
export class NoStore implements WorldStore {
  async list() {
    return [];
  }
  async load() {
    return null;
  }
  async save() {}
  async tidy() {}
  async remove() {}
}

export const newId = () =>
  crypto
    .getRandomValues(new Uint32Array(2))
    .reduce((s, n) => s + n.toString(36), "");
const COLOR = /^#[0-9a-f]{6}$/i;
const ID = /^[\w-]{1,40}$/;
const CREW = /^[\w.-]{1,60}$/;
const isCrew = (x: unknown): x is string =>
  typeof x === "string" && CREW.test(x) && x !== "__proto__";
const isId = (x: unknown): x is string =>
  typeof x === "string" && ID.test(x) && x !== "__proto__";
const ANTENNAE = ["curl", "bulb", "tall", "droop"];
/** The crew from a file, or an old world: only what the game itself writes (src/crew/roster.ts). The ids end up in markup. */
function sound(c: unknown): CrewStore {
  const x = isObj(c) ? c : {};
  const seen = new Set<string>();
  const hired: CrewMember[] = [];
  for (const m of Array.isArray(x.hired) ? x.hired.slice(0, 200) : []) {
    if (
      !isObj(m) ||
      !isId(m.id) ||
      seen.has(m.id) ||
      typeof m.name !== "string" ||
      typeof m.bio !== "string" ||
      !Object.hasOwn(ROLES, m.role) ||
      !ANTENNAE.includes(m.antenna)
    ) {
      continue;
    }
    if (
      !COLOR.test(m.skin) ||
      !COLOR.test(m.eyes) ||
      (m.suit !== undefined && !COLOR.test(m.suit)) ||
      (m.trim !== undefined && !COLOR.test(m.trim)) ||
      typeof m.size !== "number" ||
      !(m.size >= 0.5 && m.size <= 1.5)
    ) {
      continue;
    }
    seen.add(m.id);
    hired.push({
      id: m.id,
      name: m.name.slice(0, 40),
      role: m.role,
      bio: m.bio.slice(0, 200),
      skin: m.skin,
      eyes: m.eyes,
      antenna: m.antenna,
      freckles: m.freckles === true,
      ...(m.suit === undefined ? {} : { suit: m.suit }),
      ...(m.trim === undefined ? {} : { trim: m.trim }),
      size: m.size,
    });
  }
  const n = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
  const log = Object.fromEntries(
    Object.entries(isObj(x.log) ? x.log : {})
      .filter(([k, r]) => isCrew(k) && isObj(r))
      .slice(0, 500)
      .map(([k, r]): [string, CrewRecord] => [
        k,
        {
          evas: n(r.evas),
          flags: n(r.flags),
          samples: n(r.samples),
          reports: n(r.reports),
          ...(r.xp > 0 && Number.isFinite(r.xp) ? { xp: r.xp } : {}),
          ...(isObj(r.done)
            ? {
                done: Object.fromEntries(
                  Object.entries(r.done)
                    .filter(([b]) => /^\d{1,10}$/.test(b)) // (also of worlds that aren't there now)
                    .slice(0, 500)
                    .map(([b, x]) => [b, n(x)]),
                ),
              }
            : {}),
        },
      ]),
  );
  const roles = Object.fromEntries(
    Object.entries(isObj(x.roles) ? x.roles : {})
      .filter(
        ([k, r]) =>
          isCrew(k) && typeof r === "string" && Object.hasOwn(ROLES, r),
      )
      .slice(0, 500),
  ) as Record<string, Role>;
  const looks = Object.fromEntries(
    Object.entries(isObj(x.looks) ? x.looks : {})
      .filter(([k, l]) => isCrew(k) && isObj(l))
      .slice(0, 500)
      .map(([k, l]): [string, CrewLook] => [
        k,
        {
          ...(l.outfit === "" || isCrew(l.outfit) ? { outfit: l.outfit } : {}),
          ...(Array.isArray(l.gear)
            ? { gear: l.gear.filter(isCrew).slice(0, 8) }
            : {}),
        },
      ]),
  );
  const dose = Object.fromEntries(
    Object.entries(isObj(x.dose) ? x.dose : {})
      .filter(
        ([k, d]) =>
          isCrew(k) &&
          isObj(d) &&
          d.d > 0 &&
          d.d < 1000 &&
          Number.isFinite(d.t),
      )
      .slice(0, 500)
      .map(([k, d]): [string, Dose] => [
        k,
        { d: d.d, t: d.t, ...(d.rest === true ? { rest: true as const } : {}) },
      ]),
  );
  const names = Object.fromEntries(
    Object.entries(isObj(x.names) ? x.names : {})
      .filter(([k, v]) => isCrew(k) && typeof v === "string" && v.trim())
      .slice(0, 500)
      .map(([k, v]) => [k, (v as string).slice(0, 40)]),
  );
  return {
    hired,
    log,
    ...(isCrew(x.first) ? { first: x.first } : {}),
    ...(Object.keys(names).length ? { names } : {}),
    ...(Object.keys(dose).length ? { dose } : {}),
    ...(Object.keys(roles).length ? { roles } : {}),
    ...(Object.keys(looks).length ? { looks } : {}),
  };
}
/** A world saved before there were agencies and launch sites, or read from a file, with what is missing or wrong put right. */
export function whole(read: World): World {
  const w = sortAway(read);
  const a = w.agency as Agency | undefined;
  const agency: Agency = {
    id: a?.id ? String(a.id) : newId(),
    name: String(a?.name ?? "My space agency").slice(0, 40),
    color: COLOR.test(a?.color ?? "") ? a!.color : "",
  };
  const ok = (s: WorldSite) =>
    typeof s?.id === "string" &&
    s.id !== HOME.id &&
    !!BODIES[s.body] &&
    hasGround(s.body) &&
    isFinite(s.height) &&
    Array.isArray(s.dir) &&
    s.dir.length === 3 &&
    Math.abs(Math.hypot(...s.dir) - 1) < 1e-3;
  const had = Array.isArray(w.sites) ? w.sites : [];
  const home = had.find((s) => s?.id === HOME.id);
  const sites = [
    {
      ...HOME,
      name: String(home?.name ?? HOME.name).slice(0, 40),
      agency: agency.id,
      built: soundBuilt(home?.built),
      ...(home?.data && { data: home.data }),
    },
    ...had.filter(ok).map((s) => ({
      ...s,
      name: String(s.name).slice(0, 40),
      agency: String(s.agency ?? agency.id),
      built: soundBuilt(s.built),
    })),
  ];
  const stock = Object.fromEntries(
    sites
      .filter((s) => s.body !== HOME.body)
      .map((s) => [s.id, soundStock(w.stock?.[s.id], s.built)]),
  );
  const runs = soundRuns(
    w.runs,
    [...(w.routes ?? []), ...(w.away?.routes ?? [])],
    [...sites, ...(w.away?.sites ?? [])],
  );
  return {
    ...w,
    ...(w.runs && { runs }),
    stock,
    crew: sound(w.crew),
    level: LEVELS.includes(w.level) ? w.level : "standard",
    agency,
    sites,
    site: sites.some((s) => s.id === w.site) ? w.site : HOME.id,
  };
}
/** What the home of a world begins with: a strip for light planes, west of the pad, where each longer runway fits in its place. */
const FIRST_STRIP: Built = {
  id: "strip0",
  kind: "gravel",
  n: 0,
  e: -160,
  turn: 0,
};
/** A world from before there was one gets it too, unless it has a runway, or something stands there. */
function withStrip(c: Contents): Contents {
  const home = c.world.sites.find((s) => s.id === HOME.id);
  if (c.world.strip || c.world.rules?.earn || !home) return c;
  c.world.strip = true;
  const built = home.built ?? [];
  if (built.some(isRunway) || cantStand(built, FIRST_STRIP)) return c;
  const at = placed({ ...HOME, built: [FIRST_STRIP] });
  const taken = c.vessels.some(({ state: { mode, body, pf } }) => {
    if (mode !== "landed" || body !== HOME.body || !pf || dot(pf, at.up) < 0)
      return false;
    const [, y, z] = toPad(at, pf);
    return toPlot(at.strips[0], y, z) < 20;
  });
  if (!taken) home.built = [...built, { ...FIRST_STRIP }];
  return c;
}
export const newWorld = (name: string, level: Level = "standard"): World =>
  whole({
    id: newId(),
    name,
    format: VERSION.world,
    level,
    orbits: ORBITS,
    created: Date.now(),
    saved: Date.now(),
    t: 0,
    active: null,
    plugins: [],
    crew: { hired: [], log: {} },
    flags: [],
    sites: [{ ...HOME, agency: "", built: [{ ...FIRST_STRIP }] }],
    strip: true,
    revert: null,
  } as Partial<World> as World);
/** cyrb53: 53 bits are plenty to tell one player's designs apart. */
export function hashOf(c: unknown): string {
  const s = JSON.stringify(c);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    a = Math.imul(a ^ k, 2654435761);
    b = Math.imul(b ^ k, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// ---- As a file ------------------------------------------------------------------------------------
// JSON has no NaN or infinity, and a packed or torn parachute is one (FlightSave.chuteT).
const KIND = "spacerace world";
export const toText = (x: unknown) =>
  JSON.stringify(x, (_, v) =>
    typeof v === "number" && !isFinite(v) ? { num: String(v) } : v,
  );
export const fromText = (s: string) =>
  JSON.parse(s, (_, v) =>
    v &&
    typeof v === "object" &&
    typeof v.num === "string" &&
    Object.keys(v).length === 1
      ? Number(v.num)
      : v,
  );
export const toFile = (c: Contents) => toText({ kind: KIND, ...c });
/** A world from a file, under a new id; throws with what to tell the player. */
export function fromFile(text: string): Contents {
  let c: Contents & { kind?: string };
  try {
    c = fromText(text);
  } catch {
    throw new Error("That file isn't a world");
  }
  if (
    c?.kind !== KIND ||
    !c.world ||
    !Array.isArray(c.vessels) ||
    !Array.isArray(c.designs)
  ) {
    throw new Error("That file isn't a world");
  }
  if ((c.world.format ?? 1) > VERSION.world)
    throw new Error("That world is from a newer version of the game");
  // On a hop: it is a ship that stood somewhere, and stands there again.
  c.vessels = c.vessels.map((v) =>
    isObj(v) && isObj(v.auto) && isObj(v.auto.own)
      ? { ...v, state: v.auto.own, auto: undefined }
      : v,
  );
  const have = new Set(c.designs.map((d) => d?.hash));
  const fin = (v: unknown) =>
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((x) => typeof x === "number" && isFinite(x));
  // What the constructor of LiveWorld and the first frames read of a ship: anything else out of shape would stop the game from opening for good.
  const aboard = (l: unknown) =>
    Array.isArray(l) &&
    l.every(
      (x) => isObj(x) && typeof x.id === "string" && typeof x.name === "string",
    );
  const good =
    isFinite(c.world.t) &&
    c.vessels.every(
      (v) =>
        isObj(v) &&
        typeof v.id === "string" &&
        typeof v.name === "string" &&
        have.has(v.design) &&
        isObj(v.state) &&
        fin(v.state.r) &&
        fin(v.state.v) &&
        Array.isArray(v.state.prop) &&
        isFinite(v.state.t) &&
        Number.isInteger(v.state.body) &&
        typeof v.state.mode === "string" &&
        (v.state.crew === undefined ||
          (isObj(v.state.crew) &&
            aboard(v.state.crew.aboard) &&
            aboard(v.state.crew.out) &&
            v.state.crew.out.every((o: any) => isObj(o.from)))),
    ) &&
    c.designs.every(
      (d) =>
        isObj(d) &&
        typeof d.hash === "string" &&
        isObj(d.craft) &&
        Array.isArray(d.craft.parts) &&
        d.craft.parts.every((p) => isObj(p) && typeof p.part === "string") &&
        (d.craft.loose === undefined ||
          (Array.isArray(d.craft.loose) &&
            d.craft.loose.every(
              (l) =>
                isObj(l) &&
                Array.isArray(l.parts) &&
                l.parts.every((p) => isObj(p) && typeof p.part === "string"),
            ))),
    );
  if (!good) throw new Error("That world file is damaged");
  const w = whole(c.world);
  const ok = (f: any) =>
    isObj(f) &&
    Number.isInteger(f.body) &&
    fin(f.at) &&
    fin(f.face) &&
    typeof f.by === "string" &&
    typeof f.name === "string" &&
    COLOR.test(f.color);
  // Not the world's own to bring along: the way back to a flight, and what was planned, point into a game this file wasn't saved from.
  const plugins = (Array.isArray(w.plugins) ? w.plugins : [])
    .filter((p) => isObj(p) && isId(p.id) && typeof p.version === "string")
    .slice(0, 200)
    .map((p) => ({
      id: p.id,
      version: p.version.slice(0, 20),
      ...(typeof p.name === "string" ? { name: p.name.slice(0, 60) } : {}),
      ...(Array.isArray(p.worlds)
        ? { worlds: p.worlds.filter(Number.isInteger).slice(0, 100) }
        : {}),
      ...(isFrom(p.from) ? { from: p.from } : {}),
    }));
  const soundFlags = (l: unknown): Flag[] =>
    (Array.isArray(l) ? (l as Flag[]) : [])
      .filter(ok)
      .slice(0, 2000)
      .map((f) => ({
        body: f.body,
        at: f.at,
        face: f.face,
        by: f.by.slice(0, 40),
        name: f.name.slice(0, 60),
        color: f.color,
        ...(isObj(f.plaque) &&
        typeof f.plaque.site === "string" &&
        isFinite(f.plaque.t) &&
        typeof f.plaque.text === "string"
          ? {
              plaque: {
                site: f.plaque.site,
                t: f.plaque.t,
                text: f.plaque.text.slice(0, 200),
              },
            }
          : {}),
      }));
  return opened({
    world: {
      ...w,
      id: newId(),
      name: String(c.world.name).slice(0, 60),
      saved: Date.now(),
      revert: null,
      routes: undefined,
      runs: undefined,
      plugins,
      ...(isObj(w.mods) && {
        mods: Object.fromEntries(
          Object.entries(w.mods)
            .filter((e) => isId(e[0]) && typeof e[1] === "boolean")
            .slice(0, 500),
        ),
      }),
      flags: soundFlags(w.flags),
      ...(w.things && { things: soundLying(w.things) }),
      away: w.away && {
        ...(w.away.sites && { sites: w.away.sites.filter(isObj) }),
        ...(isObj(w.away.stock) && { stock: w.away.stock }),
        ...(w.away.flags && { flags: soundFlags(w.away.flags) }),
      },
      data: isObj(w.data) ? w.data : undefined,
      rules:
        isObj(w.rules) && w.rules.earn === true ? { earn: true } : undefined,
    },
    vessels: c.vessels
      .filter((v) => !(v.auto && v.state.mode === "flight"))
      .map((v) =>
        apart(
          soundKits({
            ...v,
            rec: undefined,
            auto: undefined,
            ferry: undefined,
            plan: undefined,
          }),
        ),
      ),
    designs: c.designs,
  });
}
/** What was read, brought to this version (migrate.ts); what it says of ships that went back goes with it. */
export function opened(c: Contents): Contents {
  const m = migrate(c);
  if (m.notes.length) c.notes = m.notes;
  if (m.home.length) c.home = m.home;
  if (m.changed.length) c.moved = m.changed;
  return c;
}
/** A ship taken out of the online world: whoever it was docked to isn't there. */
export function apart(v: Vessel): Vessel {
  if (!v.state.dock && !v.state.parcels) return v;
  const { dock: _, parcels: _p, ...state } = v.state;
  return { ...v, state };
}

/** A new site of this world's own agency, away from the home world with something in its tanks to begin with; answers its id. */
export function ownSite(world: World, site: Omit<Site, "id" | "agency">) {
  const id = newId();
  world.sites.push({ ...site, id, agency: world.agency.id });
  if (site.body !== HOME.body)
    (world.stock ??= {})[id] = { free: STARTER, in: [] };
  return id;
}
