import { fromCraftFile } from "./craftFile";
import { placeOf, scaleAbout, setPackBodies } from "./places";
import {
  crewOf,
  deployOf,
  flagsOf,
  propOf,
  type Down,
  type Link,
} from "./saveExtras";
import type { PartFacts, SaveFacts, Where } from "./savedGame";
import { atWorld, qFixedTurn } from "../sim/axis";
import { spin, surfaceVelocity, type Body } from "../sim/bodies";
import { stand } from "../sim/evaPose";
import { stateAt } from "../sim/kepler";
import { T_AMBIENT } from "../sim/limits";
import type { FlightSave } from "../sim/protocol";
import { lowOrbit } from "../sim/transfer";
import {
  add,
  cross,
  dot,
  qFromBasis,
  qmul,
  scale,
  type Vec3,
} from "../sim/vec";
import { lieQuat, settle, type Spot } from "./settle";
import type { CrewMember } from "../crew/roster";
import { compile, type Compiled } from "../vessel/craft";
import { HOME, placed } from "../terrain/sites";
import { groundUnder } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import { orient } from "../vessel/craft";
import { BODIES } from "../sim/bodies";
import {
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
  return { body: B.id, s: idle(B.id, got.r, got.v) };
}

/** A ship doing nothing, at r and v about a body (or on it: see landedAt). */
const idle = (body: number, r: Vec3, v: Vec3): FlightSave => ({
  t: 0,
  body,
  r,
  v,
  q: [0, 0, 0, 1],
  w: [0, 0, 0],
  mode: "rails",
  stageIdx: 0,
  prop: [],
  chuteT: [],
  rcsOn: false,
  rcsProp: 0,
  tTop: T_AMBIENT,
  tBot: T_AMBIENT,
  thrustDv: [0, 0, 0],
  strength: 1,
  lost: [],
  engOff: [],
  engLimit: [],
  pad: null,
  throttle: 0,
  sas: "off",
  orbited: true,
});

/** Standing on the ground at a spot, upright, its bottom on it (afloat if that is under the sea). */
function landedAt(B: Body, sp: Spot): FlightSave {
  const level = B.radius + (B.ocean && sp.h <= 0 ? 0 : sp.h);
  const pf = scale(sp.d, level);
  const qpf = sp.plane ? lieQuat(sp) : stand(sp.d, [0, 1, 0]);
  const r = atWorld(B, 0, pf);
  return {
    ...idle(B.id, r, surfaceVelocity(B, r)),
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
    ...idle(B.id, r, surfaceVelocity(B, r)),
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
/** What a KSP save made into a world: the ships that could be put in orbit, and a line for each that could not. */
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
  const people = new Map<string, CrewMember>();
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
  const down = landedStates(flights.filter((f) => f !== pad));
  for (const f of flights) {
    const put =
      f === pad
        ? { body: HOME.body, s: onPad() }
        : (down.get(f) ??
          (f.at ? stateFor(f.at) : "its place isn't in the save"));
    if (typeof put === "string") {
      notes.push(`${f.name}: ${put}`);
      continue;
    }
    if (!((put as { spot?: Spot }).spot?.flat ?? true))
      notes.push(`${f.name}: no level ground, set on the gentlest`);
    try {
      const out = fromCraftFile(f.craft);
      const craft = out.craft;
      const hash = hashOf(craft);
      designs.set(hash, { hash, craft });
      const def = compile(craft);
      const link: Link | undefined =
        f.parts && out.from && def.parts.length === craft.parts.length
          ? { craft, def, from: out.from, parts: f.parts }
          : undefined;
      const got = link && propOf(link);
      const s: FlightSave = {
        ...put.s,
        prop: got ? got.prop : def.pools.map((g) => g.cap),
        ...(got && { tank: got.tank }),
      };
      // A plane lies with its belly and wheels on the ground, not its centreline.
      const sp = (put as { spot?: Spot }).spot;
      if (sp?.plane && s.pf) {
        const B = BODIES[s.body];
        s.pf = add(s.pf, scale(sp.d, bellyOf(def)));
        s.r = atWorld(B, 0, s.pf);
        s.v = surfaceVelocity(B, s.r);
      }
      const mods = link && deployOf(link);
      if (mods) s.mods = mods;
      const aboard = link
        ? crewOf(link, f.facts?.roster ?? {}, people, notes)
        : [];
      if (aboard.length) s.crew = { aboard, out: [] };
      vessels.push({
        id: newId(),
        name: f.name,
        design: hash,
        state: s,
        rolledOut: 0,
        flown: f !== pad,
      });
    } catch (e) {
      notes.push(`${f.name}: ${(e as Error).message}`);
    }
  }
  world.crew.hired = [...people.values()];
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
    notes,
    settled: [...down.values()].flatMap((d) =>
      typeof d === "string" ? [] : [d.spot],
    ),
  };
}
