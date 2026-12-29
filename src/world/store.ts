import { soundImpacts, type Impact } from "../terrain/impacts";
import type { Hurt } from "./padHurt";
import type { HoseTie } from "../vessel/hose";
import type { Flag } from "../render/crewView";
import { done, got } from "../idb";
import { Shelf, of } from "./shelf";
import {
  ROLES,
  withPeople,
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
import { berthOf } from "../terrain/ground";
import { HOME, placed, toPad, toPlot, type Site } from "../terrain/sites";
import { keptShell, type Craft } from "../vessel/craft";
import { isFrom } from "../vessel/shipFile";
import { isObj } from "../vessel/versions";
import { STARTER, bare, soundStock, type Stock } from "./stock";
import type { Trip } from "../progress/trip";
import {
  liftRoutes,
  soundRuns,
  type Auto,
  type Far,
  type Ferry,
  type Rec,
  type Run,
  type After,
} from "./routes";
import { soundLying, type Lying } from "./lying";
import { soundKits } from "../vessel/kit";
import { hasGround } from "./sites";
import { isThere, sortAway, type Away } from "./aside";
import { VERSION, isOld, migrate } from "./migrate";

/**
 * How a field goes along to a place. whole: as it is. part: checked, or not all of it. anew: with a value of its own there. apart:
 * the server is told of it another way, not in this text. out: left out, and meant to be. The tables below have a line for every field
 * (one without is a type error), and are what fromFile, the server's texts (online/store.ts) and what a visitor is given
 * (online/visit.ts) go by.
 */
type How = "whole" | "part" | "anew" | "apart" | "out";
interface Goes {
  file: How;
  server: How;
  visitor: How;
}
/** x as it goes there: what the table leaves out is undefined. What else changes is for the caller. */
export function without<T extends object>(
  x: T,
  table: Record<keyof Required<T>, Goes>,
  to: keyof Goes,
): T {
  const out: Partial<T> = { ...x };
  for (const k of Object.keys(table) as (keyof T)[])
    if (table[k][to] === "out") out[k] = undefined;
  return out as T;
}
/** The fields the table puts into the server's text. */
export type ToldKeys<Table> = {
  [K in keyof Table]: Table[K] extends { server: "whole" | "part" } ? K : never;
}[keyof Table];
/** That text, every field of it: one too few or too many is a type error. */
export type Told<T, Table> = {
  [K in ToldKeys<Table> & keyof T]: T[K] | undefined;
};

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
  after?: { route: string; then?: After } & Pick<Run, "go" | "next">; // it flew here by itself, and this is what it does then (absent: as is best); next: the world time it leaves
  lends?: true; // told to work for the base it stands at (app/othersView.ts)
  trip?: Trip; // what it has done since it last stood at home, where things have to be earned
  shield?: boolean; // absent: as the agency has it
  safe?: Safe;
  plan?: FlightPlan;
  /** A hose out from this ship to another (src/app/hose.ts). */
  hose?: HoseTie;
  /** The ships it isn't to dock with until out of reach of them, by id; and what its grabbers have let go of or refused, "claw:…" (src/app/docking.ts). */
  letBe?: string[];
  /** A seat in another agency's ship, as its passenger: its key there. Never kept or sent, and gone when the ride ends (src/online/rideAlong.ts). */
  guest?: string;
  /** In the shared world, others may come aboard while it is flown without asking first (absent: they ask). */
  open?: true;
  /** A piece that came off with no seat and no probe core: capped, and nothing is said of it (debrisCaps.ts). */
  debris?: true;
  /** Somebody on their own out of any ship (persons.ts). */
  person?: true;
}
/** Where each field of a ship goes. With a ship goes all of it (bring). */
export const VESSEL_GOES = {
  id: { file: "whole", server: "apart", visitor: "whole" },
  name: { file: "whole", server: "apart", visitor: "whole" },
  design: { file: "whole", server: "apart", visitor: "whole" }, // (server: by its SHA-256)
  state: { file: "part", server: "whole", visitor: "whole" }, // (file: undocked)
  rolledOut: { file: "whole", server: "whole", visitor: "whole" },
  flown: { file: "whole", server: "whole", visitor: "whole" },
  rec: { file: "out", server: "out", visitor: "out" }, // the trip being recorded (server: not run online)
  auto: { file: "out", server: "out", visitor: "whole" }, // flying by itself (server: not run online)
  ferry: { file: "out", server: "out", visitor: "whole" }, // to and fro by itself (server: not run online)
  after: { file: "out", server: "out", visitor: "whole" }, // what it does once there (server: not run online)
  lends: { file: "whole", server: "out", visitor: "whole" }, // works for its base (server: not run online)
  trip: { file: "whole", server: "whole", visitor: "whole" },
  shield: { file: "whole", server: "whole", visitor: "whole" },
  safe: { file: "whole", server: "part", visitor: "out" }, // where it can be put back to (server: not one too long for it)
  plan: { file: "out", server: "whole", visitor: "out" }, // (server: not one too long for it)
  hose: { file: "whole", server: "whole", visitor: "whole" },
  letBe: { file: "whole", server: "whole", visitor: "out" },
  guest: { file: "whole", server: "out", visitor: "whole" }, // (never kept or sent: see Vessel)
  open: { file: "whole", server: "whole", visitor: "whole" }, // others may come aboard unasked
  debris: { file: "whole", server: "whole", visitor: "whole" },
  person: { file: "whole", server: "whole", visitor: "whole" },
} satisfies Record<keyof Required<Vessel>, Goes>;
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
/**
 * Who the sites and ships belong to. color: #rrggbb, the livery too ('': not chosen yet); second and body are the
 * livery's other two (ui/livery.ts; absent: not chosen).
 */
/** shield: up on all its ships that don't say otherwise (absent: up). */
export interface Agency {
  id: string;
  name: string;
  color: string;
  second?: string;
  body?: string;
  shield?: boolean;
}
export interface WorldSite extends Site {
  agency: string;
  /** World time it was founded: going back to before takes it away. begun: from a ship, and gone again if nothing comes of it. */
  founded?: number;
  begun?: boolean;
  /** What mods keep on it, by mod (ctx.kept.on): the game never reads it. */
  data?: Record<string, Record<string, any>>;
}
/** Begun from a ship, with nothing built there and nothing brought: it never came to be. */
export const cameToNothing = (s: WorldSite, stock: Stock | undefined) =>
  !!s.begun && !s.built?.length && bare(stock);
/** craft: as launched, with its staging as rearranged since. site: where from. */
export interface Revert {
  vessel: string;
  site?: string;
  /** Which pad or runway there it starts from, if one was chosen. */ spot?: string;
  craft: Craft;
  /** It was placed in orbit, not launched. */ placed?: InOrbit;
  /** Or placed on the ground. */ placedOn?: OnGround;
  launch: Before;
  /** What building it took from a base (world/yard.ts), to go back if the launch is undone. fill: how full its tanks started, mono: how full of monopropellant (absent: full). */
  took?: {
    id: string;
    material: number;
    propellant: number;
    fill?: number;
    mono?: number;
  };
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
/** A place somebody marked on the ground. at: planet-fixed, unit length. */
export interface GroundSpot {
  id: string;
  name: string;
  body: number;
  at: Vec3;
}
/** This many are kept: the newest. */
export const MOST_SPOTS = 50;

/** What has happened in a world, as `mission_record` tells it. No way back undoes any of it: it is not part of Before. */
export interface FlightRecord {
  launches: number;
  placements: number;
  recoveries: number;
  put_backs: number;
  checkpoint_returns: number;
  ships_lost: { ship: string; why: string; crew: string[] }[];
  parts_broken: string[];
  /** Everybody who has been aboard a ship flown, by id. */ crew: string[];
  fuel_used_kg: number;
  most_g: number;
  time_flown_s: number;
  /** The most of its limit a ship flown has reached, %: skin heat, and load across it. Absent: none yet. */
  most_heat?: number;
  most_stress?: number;
  /** Oxygen used of suits, on ships flown. Absent: none yet. */
  suit_air_used_s?: number;
  /** Where the ship flown last left the ground from a standstill (flight: its id; degrees), and the most it has been over the ground since, m. Absent: none yet. */
  takeoff?: {
    flight: string;
    ship: string;
    body: string;
    latitude: number;
    longitude: number;
    most_ground_m: number;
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
  /** What was put in place of a kind of part that isn't here (app/missingParts.ts), to be offered first for the next ship that has it. */
  swaps?: Record<string, string>;
  crew: CrewStore;
  flags: Flag[];
  /** Places marked on the ground map (app/ground.ts). Absent: none. */
  spots?: GroundSpot[];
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
  /** Its home has been given its first runway (FIRST_STRIP): whoever removes it doesn't get it again. */ strip?: true;
  /** That runway has been turned west–east where it could be, or began so: it isn't turned again. */ stripTurned?: true;
  /** Pads damaged by a blast, by site, where nothing is earned (where it is, the ledger has them). */
  hurt?: Record<string, Hurt>;
  /** Holes that crashes have left in the ground, the oldest first (app/craters.ts). */
  craters?: Impact[];
  /** What is at worlds that aren't there now (aside.ts). */ away?: Away;
  record?: FlightRecord;
  revert: Revert | null;
  agency: Agency;
  sites: WorldSite[]; // the home site first; never none
  site: string; // the one launched from next
}
/** Where each field of a world goes. ship: it goes along with a ship (bring). */
export const WORLD_GOES = {
  id: { file: "anew", server: "apart", visitor: "whole", ship: false },
  name: { file: "part", server: "whole", visitor: "whole", ship: false },
  format: { file: "whole", server: "whole", visitor: "whole", ship: false },
  level: { file: "whole", server: "out", visitor: "whole", ship: false }, // how the planets are laid out (server: read back as standard)
  help: { file: "whole", server: "out", visitor: "whole", ship: false }, // the choice of flight help from before (server: per browser)
  orbits: { file: "whole", server: "whole", visitor: "whole", ship: false },
  created: { file: "whole", server: "whole", visitor: "whole", ship: false },
  saved: { file: "anew", server: "anew", visitor: "whole", ship: false },
  t: { file: "whole", server: "apart", visitor: "anew", ship: false }, // (server: its clock)
  active: { file: "whole", server: "whole", visitor: "anew", ship: false },
  fallen: { file: "whole", server: "part", visitor: "out", ship: false }, // the ship lost last (server: not one too long for it)
  plugins: { file: "part", server: "whole", visitor: "anew", ship: false },
  mods: { file: "part", server: "out", visitor: "whole", ship: false }, // the mods chosen here (server: per browser)
  swaps: { file: "whole", server: "whole", visitor: "whole", ship: false }, // parts put in place of missing ones
  crew: { file: "part", server: "whole", visitor: "anew", ship: true }, // (ship: who is aboard)
  flags: { file: "part", server: "part", visitor: "part", ship: false }, // (server: the newest)
  spots: { file: "part", server: "whole", visitor: "whole", ship: false },
  things: { file: "part", server: "out", visitor: "whole", ship: false }, // what lies on the ground (server: not run online)
  rules: { file: "part", server: "apart", visitor: "out", ship: false }, // (server: Welcome.earn)
  data: { file: "part", server: "part", visitor: "out", ship: false }, // (server: what was earned goes by itself)
  routes: { file: "out", server: "out", visitor: "out", ship: false }, // trips to be flown again (server: not run online)
  runs: { file: "out", server: "out", visitor: "whole", ship: false }, // what is to happen with them (server: not run online)
  stock: { file: "whole", server: "out", visitor: "out", ship: false }, // what bases have to build with (server: not run online)
  strip: { file: "whole", server: "out", visitor: "whole", ship: false }, // home had its first runway (server: not run online)
  stripTurned: { file: "whole", server: "out", visitor: "whole", ship: false }, // and it was turned west–east (server: not run online)
  hurt: { file: "whole", server: "out", visitor: "whole", ship: false }, // damaged pads (server: not run online)
  craters: { file: "part", server: "out", visitor: "whole", ship: false }, // holes in the ground (server: not run online)
  away: { file: "part", server: "out", visitor: "out", ship: false }, // what is at worlds that aren't there (server: its flags go with the others)
  record: { file: "whole", server: "out", visitor: "out", ship: false }, // what has happened in it (server: not kept online)
  revert: { file: "anew", server: "out", visitor: "whole", ship: false }, // (server: stays in this browser)
  agency: { file: "whole", server: "apart", visitor: "whole", ship: false },
  sites: { file: "whole", server: "apart", visitor: "part", ship: false }, // (server: only home's name is in the text)
  site: { file: "whole", server: "whole", visitor: "whole", ship: false },
} satisfies Record<keyof Required<World>, Goes & { ship: boolean }>;
/** What of a world goes along with a ship. */
type WithShip = {
  [K in keyof typeof WORLD_GOES]: (typeof WORLD_GOES)[K] extends { ship: true }
    ? K
    : never;
}[keyof typeof WORLD_GOES];
export interface Contents {
  /** What migrate() told the player: ships that went back. Not saved. */ notes?: string[];
  /** Ships whose flight was changed by a step, to be saved. Not saved. */ moved?: string[];
  /** Ships taken out because their flight could not be carried: to be recovered at their base. Not saved. */ home?: Vessel[];
  world: World;
  vessels: Vessel[];
  designs: Design[];
}
/**
 * `into` with these ships of `from`, in place of its own of the same id, and all that goes with them: their designs, and who is
 * aboard or outside, where it hasn't got them. Nobody else comes: one who was let go stays gone. Neither is changed.
 */
export function bring(
  ids: ReadonlySet<string>,
  from: Contents,
  into: Contents,
): Contents {
  const ships = new Map(
    from.vessels.flatMap((v) => (ids.has(v.id) ? [[v.id, v] as const] : [])),
  );
  if (!ships.size) return into;
  const come = [...ships.values()];
  const here = new Set(into.vessels.map((v) => v.id));
  const has = new Set(into.designs.map((d) => d.hash));
  const people = new Set(
    come.flatMap(({ state: { crew } }) =>
      [...(crew?.aboard ?? []), ...(crew?.out ?? [])].map((c) => c.id),
    ),
  );
  const along: Pick<World, WithShip> = {
    crew: withPeople(into.world.crew, from.world.crew, people),
  };
  return {
    ...into,
    world: { ...into.world, ...along },
    vessels: [
      ...into.vessels.map((v) => ships.get(v.id) ?? v),
      ...come.filter((v) => !here.has(v.id)),
    ],
    designs: [
      ...into.designs,
      ...from.designs.filter(
        (d) =>
          !has.has(d.hash) &&
          come.some(
            (v) => v.design === d.hash || v.safe?.was.design === d.hash,
          ),
      ),
    ],
  };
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
  /** Is what was saved last really kept somewhere? For a store that has two places for it (absent: save has said so). */
  safe?(): Promise<boolean>;
  /** Give up designs nothing uses. */
  tidy(id: string, keep: Set<string>): Promise<void>;
  remove(id: string): Promise<void>;
}

export class BrowserStore extends Shelf implements WorldStore {
  private constructor(db: IDBDatabase) {
    super(db);
  }
  static async open(): Promise<BrowserStore> {
    return BrowserStore.at("spacerace");
  }
  /** A database of that name, apart from the one with the worlds of one's own. */
  static async at(name: string): Promise<BrowserStore> {
    return new BrowserStore(await Shelf.db(name));
  }
  close() {
    this.db.close();
  }
  async load(id: string) {
    const t = this.db.transaction(["worlds", "vessels", "designs"]);
    const [world, vessels, designs] = await Promise.all([
      got(t.objectStore("worlds").get(id)),
      got(t.objectStore("vessels").getAll(of(id))),
      got(t.objectStore("designs").getAll(of(id))),
    ]);
    if (!world) return null;
    await keepFirst({ world, vessels, designs });
    return withStrip(opened({ world: whole(world), vessels, designs }));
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
  async tidy(id: string, keep: Set<string>) {
    const t = this.db.transaction("designs", "readwrite");
    const s = t.objectStore("designs");
    for (const k of await got(s.getAllKeys(of(id))))
      if (!keep.has((k as string[])[1])) s.delete(k);
    await done(t);
  }
}

/** A world as it was before a step changes its flights for good (migrate.ts): a copy, made once, in a database of its own. */
async function keepFirst(c: Contents) {
  if (!isOld(c)) return;
  try {
    const to = await BrowserStore.at(`spacerace.before.${VERSION.flight}`);
    if (!(await to.list()).some((w) => w.id === c.world.id))
      await to.save({ world: c.world, put: c.vessels, designs: c.designs });
    to.close();
  } catch (e) {
    console.warn("No copy was kept of the world as it was", e); // (no room: it is opened all the same)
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
/** A body's finish instead of a color, by id. */
const FINISH = /^[a-z]{1,12}$/;
const ID = /^[\w-]{1,40}$/;
const CREW = /^[\w.-]{1,60}$/;
const isCrew = (x: unknown): x is string =>
  typeof x === "string" && CREW.test(x) && x !== "__proto__";
/** As many people as a world has besides the game's own. */
export const MOST_HIRED = 200;
const isId = (x: unknown): x is string =>
  typeof x === "string" && ID.test(x) && x !== "__proto__";
const ANTENNAE = ["curl", "bulb", "tall", "droop"];
/** Unknown keys that have been named in the console. */
const named = new Set<string>();
/** From a file, which anybody can write; "tried": only to see whether it can be read, so nothing is said of what is in it. */
type Strange = boolean | "tried";
/**
 * What is in it that this build doesn't know, by the keys it does: named once in the browser's console, and kept. From a file
 * it is left out.
 */
function unknown(x: unknown, known: object, what: string, strange: Strange) {
  const more = Object.entries(isObj(x) ? x : {}).filter(
    ([k]) => !Object.hasOwn(known, k),
  );
  for (const [k] of strange === "tried" ? [] : more) {
    const say = `${what}.${k.slice(0, 40)} isn't known here: ${strange ? "left out" : "kept as it is"}`;
    if (!named.has(say)) console.warn(say);
    named.add(say);
  }
  return strange ? {} : Object.fromEntries(more);
}
/** The crew from a file, or an old world: only what the game itself writes (src/crew/roster.ts). The ids end up in markup. */
function sound(c: unknown, strange: Strange): CrewStore {
  const x = isObj(c) ? c : {};
  const seen = new Set<string>();
  const hired: CrewMember[] = [];
  for (const m of Array.isArray(x.hired) ? x.hired.slice(0, MOST_HIRED) : []) {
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
    // (No outfit or gear: those are of people from mods, and what the player puts on somebody is in `looks`. No guest: they are never hired.)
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
  const cream = Object.fromEntries(
    Object.entries(isObj(x.cream) ? x.cream : {})
      .filter(([k, v]) => isCrew(k) && Number.isFinite(v) && (v as number) >= 0)
      .slice(0, 500),
  ) as Record<string, number>;
  const vessels = Object.fromEntries(
    Object.entries(isObj(x.vessels) ? x.vessels : {})
      .filter(([k, v]) => isCrew(k) && isId(v))
      .slice(0, 500),
  ) as Record<string, string>;
  // Every key by name, so that one added to the type and not here is a type error. (An undefined one is in no text.)
  const crew: { [K in keyof Required<CrewStore>]: CrewStore[K] } = {
    hired,
    log,
    first: isCrew(x.first) ? x.first : undefined,
    names: Object.keys(names).length ? names : undefined,
    dose: Object.keys(dose).length ? dose : undefined,
    roles: Object.keys(roles).length ? roles : undefined,
    looks: Object.keys(looks).length ? looks : undefined,
    cream: Object.keys(cream).length ? cream : undefined,
    vessels: Object.keys(vessels).length ? vessels : undefined,
  };
  return { ...crew, ...unknown(x, crew, "crew", strange) };
}
/** A world saved before there were agencies and launch sites, or read from a file (`strange`), with what is missing or wrong put right. */
export function whole(read: World, strange: Strange = false): World {
  const w = sortAway(read);
  const a = w.agency as Agency | undefined;
  // (every key by name, as in sound)
  const agency: { [K in keyof Required<Agency>]: Agency[K] } = {
    id: a?.id ? String(a.id) : newId(),
    name: String(a?.name ?? "My space agency").slice(0, 40),
    color: COLOR.test(a?.color ?? "") ? a!.color : "",
    second: COLOR.test(a?.second ?? "") ? a!.second : undefined,
    body:
      COLOR.test(a?.body ?? "") || FINISH.test(a?.body ?? "")
        ? a!.body
        : undefined,
    shield: typeof a?.shield === "boolean" ? a.shield : undefined,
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
    // (begun from a ship, and left with nothing built: the page was closed in the builder)
    ...had
      .filter(ok)
      .filter((s) => !cameToNothing(s, w.stock?.[s.id]))
      .map((s) => ({
        ...s,
        name: String(s.name).slice(0, 40),
        agency: String(s.agency ?? agency.id),
        built: soundBuilt(s.built),
      })),
  ];
  const stock = Object.fromEntries(
    sites
      .filter((s) => s.body !== HOME.body || w.stock?.[s.id])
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
    crew: sound(w.crew, strange),
    level: LEVELS.includes(w.level) ? w.level : "standard",
    agency: { ...agency, ...unknown(a, agency, "agency", strange) },
    sites,
    site: sites.some((s) => s.id === w.site) ? w.site : HOME.id,
  };
}
/**
 * What the home of a world of one's own begins with, south of the pad and lying west–east: the long paved runway, since the planes
 * that come with the game take up to 1.7 km to take off (Swallow, full). (Where progress is earned it begins with less: world/sites.ts, MADE.)
 */
const FIRST_STRIP: Built = {
  id: "strip0",
  kind: "runway",
  n: -160,
  e: 0,
  turn: 1,
};
/** Where that was before, lying north–south. */
const OLD_STRIP: Built = { ...FIRST_STRIP, n: 0, e: -160, turn: 0 };
/** Whether a ship stands on or by the plot of this runway at home. */
function onPlot(c: Contents, strip: Built): boolean {
  const at = placed({ ...HOME, built: [strip] });
  return c.vessels.some(({ state: { mode, body, pf } }) => {
    if (mode !== "landed" || body !== HOME.body || !pf || dot(pf, at.up) < 0)
      return false;
    const [, y, z] = toPad(at, pf);
    return toPlot(at.strips[0], y, z) < 20;
  });
}
/**
 * A world from before there was one gets it too, unless it has a runway, or something stands there. One that still has it
 * as it was, north–south, gets it turned, once: nothing may stand in the way, on either plot or with its doors to it.
 */
function withStrip(c: Contents): Contents {
  const home = c.world.sites.find((s) => s.id === HOME.id);
  if (c.world.rules?.earn || !home) return c;
  const built = home.built ?? [];
  if (!c.world.strip) {
    c.world.strip = c.world.stripTurned = true;
    // (where the new spot is taken, the old one does)
    const at = [FIRST_STRIP, OLD_STRIP].find(
      (q) => !cantStand(built, q) && !onPlot(c, q),
    );
    if (!built.some(isRunway) && at) home.built = [...built, { ...at }];
    return c;
  }
  if (c.world.stripTurned) return c;
  c.world.stripTurned = true;
  const old = built.find(
    (b) =>
      b.id === OLD_STRIP.id &&
      b.kind === OLD_STRIP.kind &&
      b.n === OLD_STRIP.n &&
      b.e === OLD_STRIP.e &&
      b.turn === OLD_STRIP.turn,
  );
  if (!old) return c;
  const others = built.filter((b) => b !== old);
  if (
    !others.some((b) => berthOf(built, b)?.runway === old) &&
    !cantStand(others, FIRST_STRIP) &&
    !onPlot(c, OLD_STRIP) &&
    !onPlot(c, FIRST_STRIP)
  )
    home.built = built.map((b) => (b === old ? { ...FIRST_STRIP } : b));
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
    stripTurned: true,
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
/** A world from a file, under a new id; throws with what to tell the player. from: "tried" where only that is asked. */
export function fromFile(text: string, from: true | "tried" = true): Contents {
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
  for (const p of c.designs.flatMap((d) => d.craft.parts)) {
    // (the designs of ships in flight, which keep their shells: checked as anywhere else)
    if (p.cover === undefined) continue;
    const { cover } = keptShell(p.cover, p.part);
    if (cover) p.cover = cover;
    else delete p.cover;
  }
  const w = whole(c.world, from);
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
  const soundSpots = (l: unknown): GroundSpot[] =>
    (Array.isArray(l) ? (l as GroundSpot[]) : [])
      .filter(
        (x) =>
          isObj(x) &&
          isId(x.id) &&
          typeof x.name === "string" &&
          Number.isInteger(x.body) &&
          fin(x.at),
      )
      .slice(-MOST_SPOTS)
      .map((x) => ({
        id: x.id,
        name: x.name.slice(0, 40),
        body: x.body,
        at: x.at,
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
      ...without(w, WORLD_GOES, "file"),
      id: newId(),
      name: String(c.world.name).slice(0, 60),
      saved: Date.now(),
      revert: null,
      plugins,
      ...(isObj(w.mods) && {
        mods: Object.fromEntries(
          Object.entries(w.mods)
            .filter((e) => isId(e[0]) && typeof e[1] === "boolean")
            .slice(0, 500),
        ),
      }),
      flags: soundFlags(w.flags),
      craters: soundImpacts(w.craters),
      ...(w.spots && { spots: soundSpots(w.spots) }),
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
      .map((v) => apart(soundKits(without(v, VESSEL_GOES, "file")))),
    designs: c.designs,
  });
}
/** What was read, brought to this version (migrate.ts); what it says of ships that went back goes with it. */
export function opened(c: Contents): Contents {
  const m = migrate(c);
  liftRoutes(c.world);
  liftRoutes({ routes: c.world.away?.routes, runs: c.world.runs });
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
