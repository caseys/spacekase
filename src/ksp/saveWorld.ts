import { fromCraftFile } from "./craftFile";
import { placeOf, scaleAbout, setPackBodies } from "./places";
import {
  People,
  chargeOf,
  crewOf,
  dockedOf,
  flagsOf,
  leftOf,
  partsOf,
  propOf,
  stagesOf,
  storesOf,
  type Down,
  type Link,
} from "./saveExtras";
import type { Controls, PartFacts, SaveFacts, Where } from "./savedGame";
import { atWorld, qFixedTurn } from "../sim/axis";
import { spin, surfaceVelocity, type Body } from "../sim/bodies";
import { stand } from "../sim/evaPose";
import { stateAt } from "../sim/kepler";
import { stillSave } from "../sim/idle";
import type { FlightSave } from "../sim/protocol";
import { lowOrbit } from "../sim/transfer";
import {
  add,
  cross,
  dot,
  len,
  qFromBasis,
  qmul,
  scale,
  sub,
  type Vec3,
} from "../sim/vec";
import { lieQuat, settle, type Spot } from "./settle";
import { compile, type Compiled } from "../vessel/craft";
import { HOME, placed } from "../terrain/sites";
import { groundUnder } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import { orient } from "../vessel/craft";
import { BODIES } from "../sim/bodies";
import {
  MOST_HIRED,
  hashOf,
  newId,
  newWorld,
  type Contents,
  type Design,
  type Vessel,
} from "../world/store";

/** One flight of a KSP saved game: its name, its .craft, and where it was. */
export interface Flight {
  name: string;
  craft: string;
  at?: Where;
  /** What its parts held and did (savedGame.ts), and what the whole save says. */
  parts?: PartFacts[];
  controls?: Controls;
  facts?: SaveFacts;
}
const RAD = Math.PI / 180;
/** In flight but not on an orbit worth keeping: it goes to a round one. */
const LOOSE = /^(FLYING|SUB_ORBITAL|ESCAPING)$/;

/** The ship's place in our world: a state about our body, null (set aside) with why. */
export function stateFor(at: Where): { body: number; s: FlightSave } | string {
  const o = at.orbit;
  if (!o) return "its body isn't in the save";
  if (ONGROUND.test(at.sit ?? "")) return "landed";
  const to = placeOf(o.ref);
  const k = scaleAbout(o.ref);
  if (!to || !k) return `no world of ours for body ${o.ref}`;
  const B = to.body;
  const low = lowOrbit(B);
  const [inc, lan] = [o.inc * RAD, o.lan * RAD];
  const a = o.sma * k;
  const loose = LOOSE.test(at.sit ?? "");
  // The clock of the save is later than the orbit's epoch: the ship has gone on round it since.
  const dt = (at.ut ?? o.eph) - o.eph;
  // KSP's own pace, so ships that flew together stay together (sma in its metres).
  const gm = to.ksp.gm ?? B.mu;
  const ahead = (r: number) =>
    o.mna + Math.sqrt(gm / Math.abs(r / k) ** 3) * dt;
  const own = loose
    ? null
    : stateAt(a, o.ecc, inc, o.lpe * RAD, lan, ahead(a), B.mu);
  const sound = a * (1 - o.ecc) > low && a * (1 + o.ecc) < 0.8 * B.soi;
  // Else a safe round orbit, the same way round, clear of air and ground and inside the body's reach.
  const r = loose ? low * 1.1 : Math.min(Math.max(a, low * 1.1), 0.4 * B.soi);
  const got = own && sound ? own : stateAt(r, 0, inc, 0, lan, ahead(r), B.mu);
  if (!got) return "no orbit";
  return { body: B.id, s: stillSave({ t: 0, body: B.id, r: got.r, v: got.v }) };
}

/** Standing on the ground at a spot, upright, its bottom on it (afloat if that is under the sea). */
function landedAt(B: Body, sp: Spot): FlightSave {
  const level = B.radius + (B.ocean && sp.h <= 0 ? 0 : sp.h);
  const pf = scale(sp.d, level);
  const qpf = sp.plane ? lieQuat(sp) : stand(sp.d, [0, 1, 0]);
  const r = atWorld(B, 0, pf);
  return {
    ...stillSave({ t: 0, body: B.id, r, v: surfaceVelocity(B, r) }),
    mode: "landed",
    orbited: false,
    pf,
    qpf,
    gh: sp.h,
    q: qmul(qFixedTurn(B, spin(B, 0)), qpf),
  };
}
/** Is it a flight that ended on the ground (planes want a runway: not these). */
const ONGROUND = /^(LANDED|SPLASHED|PRELAUNCH)$/;

/** What each landed flight became: a state, or why not. Settlements go to flat ground of ours. */
export function landedStates(flights: Flight[]) {
  const got = new Map<
    Flight,
    { body: number; s: FlightSave; spot: Spot } | string
  >();
  const some = flights.filter((f) => {
    const at = f.at;
    if (!at?.orbit || !ONGROUND.test(at.sit ?? "")) return false;
    if (!placeOf(at.orbit.ref))
      got.set(f, `no world of ours for body ${at.orbit.ref}`);
    else if (at.lat === undefined || at.lon === undefined)
      got.set(f, "no place on the ground in the save");
    else return true;
    return false;
  });
  const bodies = some.map((f) => placeOf(f.at!.orbit!.ref)!);
  const spots = settle(
    some.map((f, i) => ({
      lat: f.at!.lat!,
      lon: f.at!.lon!,
      radius: bodies[i].ksp.radius,
      wet: f.at!.sit === "SPLASHED",
      plane: /^type = SPH/m.test(f.craft),
      icy: bodies[i].ksp.icy,
    })),
    (i) => bodies[i].body,
  );
  some.forEach((f, i) => {
    const sp = spots[i];
    if (sp)
      got.set(f, {
        body: bodies[i].body.id,
        s: landedAt(bodies[i].body, sp),
        spot: sp,
      });
    else got.set(f, "no ground to stand on");
  });
  return got;
}

/** Standing on our launch pad, as a ship rolled out to it is. */
function onPad(): FlightSave {
  const at = placed(HOME);
  const B = BODIES[HOME.body];
  const pf = scale(at.up, B.radius + at.deck);
  const qpf = qFromBasis(cross(at.up, at.north), at.up, at.north);
  const r = atWorld(B, 0, pf);
  return {
    ...stillSave({ t: 0, body: B.id, r, v: surfaceVelocity(B, r) }),
    mode: "landed",
    orbited: false,
    pf,
    qpf,
    gh: groundUnder(B.id, pf),
    q: qmul(qFixedTurn(B, spin(B, 0)), qpf),
    pad: {
      seq: -1,
      held: true,
      deluge: false,
      vent: true,
      armsAway: false,
      heat: 0,
    },
  };
}

/** How far the craft reaches down from its centreline when it lies on its belly (+z): wheels by their tyres, other parts by their girth. */
function bellyOf(def: Compiled): number {
  let low = 0;
  for (const p of def.parts) {
    const d = partDef(p.def);
    const tire = d.tire;
    const z = tire
      ? dot(add(p.pos, orient(p, tire.hub)), [0, 0, 1]) + tire.radius
      : p.pos[2] + Math.max(d.rTop, d.rBot);
    low = Math.max(low, z);
  }
  return low;
}

/** A planet pack's bodies, by the names the crew's logs give their numbers. */
function namePack(flights: Flight[]) {
  const facts = flights.find((f) => f.facts)?.facts;
  setPackBodies(
    new Map(
      Object.entries(facts?.bodies ?? {}).map(([k, v]) => [Number(k), v]),
    ),
  );
  return facts;
}
/** The worlds these ships are at that aren't here, by name: those of planet packs. (A ship nobody is aboard tells no name.) */
export function worldsGone(flights: Flight[]): string[] {
  const bodies = namePack(flights)?.bodies ?? {};
  const at = new Set(flights.map((f) => f.at?.orbit?.ref));
  return Object.entries(bodies)
    .filter(([ref]) => at.has(Number(ref)) && !placeOf(Number(ref)))
    .map(([, name]) => name);
}
/** Our craft of a flight, as it was by then, and its state at the place it was put. left: what isn't kept, said in a few words. */
function shipOf(f: Flight, at: FlightSave, people: People, left: string[]) {
  const { craft, from, lines, missing } = fromCraftFile(f.craft);
  const facts = f.parts && from && { craft, from, parts: f.parts };
  let stageIdx = 0;
  if (facts) {
    dockedOf(facts, f.name);
    stageIdx = stagesOf(facts, f.controls?.stg);
  }
  const def = compile(craft);
  if (missing)
    left.push(`${missing} part${missing > 1 ? "s" : ""} (stand-ins in place)`);
  left.push(
    ...lines
      .filter((x) => /^(Locker|Action buttons|Set aside)/.test(x))
      .map((x) => x.replace(/^Locker, /, "")),
  );
  const s: FlightSave = {
    ...at,
    ...(!at.pad && { left: true as const }),
    stageIdx,
    prop: def.pools.map((g) => g.cap),
    rcsOn: !!f.controls?.rcs,
    sas: f.controls?.sas ? "stability" : "off",
  };
  if (!facts || def.parts.length !== craft.parts.length)
    return { craft, def, s };
  const link: Link = { ...facts, def };
  Object.assign(s, propOf(link, left), chargeOf(link), partsOf(link));
  const stores = storesOf(link, left);
  if (stores) s.stores = stores;
  left.push(...leftOf(facts.parts, f.controls));
  const aboard = crewOf(link, people);
  if (aboard.length) s.crew = { aboard, out: [] };
  return { craft, def, s };
}

/** m: as far as somebody on a walk gets back to a ship by themselves. */
const WALK = 3_000;
/** How far apart two were in the save, m there (Infinity: at different bodies, or it doesn't say). */
function apart(a: Where, b: Where): number {
  const ref = a.orbit?.ref;
  const ksp = ref === undefined ? undefined : placeOf(ref)?.ksp;
  if (!ksp || b.orbit?.ref !== ref) return Infinity;
  // By their place over the ground if one stands on it (the other may be in the middle of a jump) or is on its way out, else by their orbits.
  const low = [a, b].some(
    (x) => ONGROUND.test(x.sit ?? "") || x.orbit!.ecc >= 1,
  );
  const at = (x: Where): Vec3 | undefined => {
    if (low) {
      if (x.lat === undefined || x.lon === undefined) return undefined;
      const [la, lo] = [x.lat * RAD, x.lon * RAD];
      return scale(
        [
          Math.cos(la) * Math.cos(lo),
          Math.sin(la),
          -Math.cos(la) * Math.sin(lo),
        ],
        ksp.radius + (x.alt ?? 0),
      );
    }
    const o = x.orbit!;
    const gm = ksp.gm ?? placeOf(o.ref)!.body.mu;
    const mean =
      o.mna + Math.sqrt(gm / Math.abs(o.sma) ** 3) * ((x.ut ?? o.eph) - o.eph);
    return stateAt(
      o.sma,
      o.ecc,
      o.inc * RAD,
      o.lpe * RAD,
      o.lan * RAD,
      mean,
      gm,
    )?.r;
  };
  const [p, q] = [at(a), at(b)];
  return p && q ? len(sub(p, q)) : Infinity;
}
/** Whoever was out on a walk goes aboard the nearest ship in reach with a free seat, else home. */
function boardWalkers(
  walkers: { name: string; at: Where }[],
  ships: { f: Flight; name: string; s: FlightSave; def: Compiled }[],
  people: People,
  notes: string[],
) {
  for (const w of walkers) {
    if (people.seated.has(w.name)) continue;
    const near = ships
      .map((x) => ({ x, far: x.f.at ? apart(w.at, x.f.at) : Infinity }))
      .filter(({ far }) => far < WALK)
      .sort((a, b) => a.far - b.far);
    const into = near.find(({ x }) => {
      const crew = x.s.crew ?? { aboard: [], out: [] };
      if (!people.seat(x.def, crew.aboard, w.name)) return false;
      x.s.crew = crew;
      return true;
    });
    if (into) notes.push(`${w.name} was on a walk: now aboard ${into.x.name}`);
    else people.unseated.push(w.name);
  }
}

/** Alike ships with the same to say, on one line. */
const once = (notes: string[]) =>
  [...new Set(notes)].map((n) => {
    const many = notes.filter((x) => x === n).length;
    return many > 1 ? `${many} × ${n}` : n;
  });
/** What a KSP save made into a world: its ships as they were, its people, and a line for each ship of what could not be kept. */
export function worldFromSave(
  name: string,
  flights: Flight[],
): { contents: Contents; notes: string[]; settled: Spot[] } {
  const world = newWorld(name);
  // A KSP player's ships are already out there: Mission Control's talk to orbit is not asked for.
  world.help = false;
  const vessels: Vessel[] = [];
  const designs = new Map<string, Design>();
  const notes: string[] = [];
  // The first rocket still on Kerbin's pad goes on ours; the rest stand about on the ground.
  const home = placeOf(1)?.body.id === HOME.body;
  const pad = home
    ? flights.find(
        (f) =>
          f.at?.sit === "PRELAUNCH" &&
          f.at.orbit?.ref === 1 &&
          !/^type = SPH/m.test(f.craft),
      )
    : undefined;
  const facts = namePack(flights);
  const people = new People(facts?.roster ?? {});
  const down = landedStates(flights.filter((f) => f !== pad));
  const ships: { f: Flight; name: string; s: FlightSave; def: Compiled }[] = [];
  for (const f of flights) {
    const put =
      f === pad
        ? { body: HOME.body, s: onPad() }
        : (down.get(f) ??
          (f.at ? stateFor(f.at) : "its place isn't in the save"));
    const gone = (why: string) => {
      notes.push(`${f.name}: left out, ${why}`);
      people.unseated.push(...(f.parts ?? []).flatMap((p) => p.crew));
    };
    if (typeof put === "string") {
      gone(put);
      continue;
    }
    const sp = (put as { spot?: Spot }).spot;
    if (!(sp?.flat ?? true))
      notes.push(`${f.name}: no level ground, set on the gentlest`);
    try {
      const left: string[] = [];
      const { craft, def, s } = shipOf(f, put.s, people, left);
      const hash = hashOf(craft);
      designs.set(hash, { hash, craft });
      // A plane lies with its belly and wheels on the ground, not its centreline.
      if (sp?.plane && s.pf) {
        const B = BODIES[s.body];
        s.pf = add(s.pf, scale(sp.d, bellyOf(def)));
        s.r = atWorld(B, 0, s.pf);
        s.v = surfaceVelocity(B, s.r);
      }
      if (left.length) notes.push(`${f.name}: not kept: ${left.join("; ")}`);
      vessels.push({
        id: newId(),
        name: f.name,
        design: hash,
        state: s,
        rolledOut: 0,
        flown: f !== pad,
      });
      ships.push({ f, name: f.name, s, def });
    } catch (e) {
      gone((e as Error).message);
    }
  }
  boardWalkers(facts?.walkers ?? [], ships, people, notes);
  notes.push(...sentHome(people, facts), ...leftBehind(facts, people));
  // (those aboard are first: whom a world has no room for is somebody at home)
  const all = [...people.members.values()];
  world.crew.hired = all.slice(0, MOST_HIRED);
  if (all.length > MOST_HIRED)
    notes.push(
      `${all.length - MOST_HIRED} people at the space center left out: a world has room for ${MOST_HIRED}`,
    );
  world.crew.log = people.log;
  const landed = flights.flatMap((f): Down[] => {
    const d = down.get(f);
    const o = f.at?.orbit;
    return d && typeof d !== "string" && o && f.at?.lat !== undefined
      ? [{ ref: o.ref, lat: f.at.lat, lon: f.at.lon!, spot: d.spot }]
      : [];
  });
  if (facts) world.flags = flagsOf(facts.flags, landed);
  return {
    contents: { world, vessels, designs: [...designs.values()] },
    notes: once(notes),
    settled: [...down.values()].flatMap((d) =>
      typeof d === "string" ? [] : [d.spot],
    ),
  };
}
/** Everybody without a seat is at home; said of those who weren't there in the save. */
function sentHome(people: People, facts: SaveFacts | undefined): string[] {
  const { seated } = people;
  const unseated = [...new Set(people.unseated)].filter((x) => !seated.has(x));
  const stayed = [...new Set(facts?.aboard)].filter(
    (x) => !seated.has(x) && !unseated.includes(x),
  );
  for (const who of [...unseated, ...stayed]) people.member(who);
  people.home();
  const said = (why: string, who: string[]) =>
    who.length ? [`${why}: ${who.join(", ")}, now at the space center`] : [];
  return [
    ...said("No seat in reach", unseated),
    ...said("Their ship wasn't brought", stayed),
  ];
}
/** What of the save is no ship, and nobody: a line for each kind. Whoever was aboard something isn't lost, whatever its list of people says. */
function leftBehind(facts: SaveFacts | undefined, people: People): string[] {
  const { debris = 0, things = 0 } = facts?.left ?? {};
  const dead = Object.entries(facts?.roster ?? {}).filter(
    ([who, p]) => p.dead && !people.members.has(who),
  );
  return [
    ...(debris ? [`Debris left behind: ${debris}`] : []),
    ...(things
      ? [`Things put down on the ground, left behind: ${things}`]
      : []),
    ...(dead.length
      ? [`Lost in KSP: ${dead.map(([who]) => who).join(", ")}`]
      : []),
  ];
}
