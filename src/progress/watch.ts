import { BODIES, SELENE, TELLUS } from "../sim/bodies";
import { elements, timeToPeAp } from "../sim/kepler";
import type { Snapshot } from "../sim/protocol";
import { alike, cross, dot, len, norm, type Vec3 } from "../sim/vec";
import { tiltFrom } from "../sim/axis";
import { categoryOf, fliesAlone, partDef } from "../vessel/catalog";
import { attachedAt, type Compiled } from "../vessel/craft";
import type { Idle, LiveWorld } from "../world/live";
import type { Vessel } from "../world/store";
import {
  REACH,
  WITHIN,
  factOf,
  kindOf,
  type Job,
  type Report,
  type Sample,
} from "./jobs";
import { RESOURCES, GOODS } from "../vessel/resources";
import { FUEL, spare } from "../vessel/cargo";
import { guestOfJob, isGuest } from "../crew/roster";
import {
  BY_BASE,
  NEAR,
  apart as spotApart,
  type Place as Errand,
} from "../world/errands";
import type { Kind } from "../science/measures";
import { samplesOfPart } from "../science/samples";
import { carried, sampleOf } from "../vessel/kit";
import type { Item } from "../vessel/items";
import type { ModuleStates } from "../modules/types";
import { offers, type Entry, type Standing, pays } from "./ledger";
import type { Program } from "./program";
import { FIRSTS, STEPS, type DeedId, type StepId } from "./steps";
import { answers, fromLab, joinSamples, kept, used, type Trip } from "./trip";
import { atBody } from "../sim/axis";

/**
 * Notices what is done for the first time, and jobs, on the ship being flown and all the others.
 * Run a few times a second, and only where things have to be earned.
 */
/** A first counts from this height, m over the ground. Above AIR it is space. */
const OFF = 50;
const AIR = TELLUS.railsFloor;
const FAR = 1e12;
/** An orbit asked for: this near its middle height, m, and its tilt, degrees. */
export { WITHIN };
/** What counts, for the "i". */
const COUNTS: Partial<Record<DeedId, string>> = {
  launch: "Any ship, 50 m off the ground.",
  height: "Any ship.",
  glide:
    "With wings and no engine that breathes air. It has to come to rest on its wheels.",
  hop: "With an engine that breathes air. It has to come to rest on its wheels, in a straight line 50 km from where it took off.",
  space: `Above ${String(AIR / 1000)} km.`,
  back: "Land with a probe core or crew aboard.",
  orbit: "Round any world, with the engines off and clear of the air.",
  return: "Land on Tellus after an orbit, or after a trip to another world.",
  belts: "Fly a radiation counter through most of one.",
  person: "In a cabin: an open seat doesn't count.",
  circle: "In a cabin, from orbit to the ground on Tellus.",
  selene: "Close enough that Selene's pull is the stronger.",
  selenic: "With the engines off, and clear of its mountains.",
  touch: "Come to rest there, with a probe core or crew aboard.",
  step: "Land with somebody in a cabin.",
  there: "In a cabin, from the ground of Selene to the ground of Tellus.",
  five: "In the cabins of one ship, round any world. Ships docked together are one.",
  ten: "In the cabins of one ship, round any world. Ships docked together are one.",
  dock: "Two that were launched apart, off the ground.",
  drive:
    "On wheels with a motor, in a straight line from where they first touched the ground.",
  listen:
    "A listener, switched on and standing on the ground, anywhere but on Tellus.",
  climate:
    "A weather box, switched on in the air or on the ground of any world with air, but Tellus.",
  study:
    "With a scientist in a lab that has power. Where the lab is makes no difference.",
  founded: "Step outside on a world with ground and found one.",
};

/** What counts for a first, for the "i". */
export const countsFor = (d: DeedId) => COUNTS[d] ?? FIRSTS[d].counts ?? "";

export interface Place {
  t: number;
  body: number;
  r: Vec3;
  v: Vec3;
}
/** A ship at a moment. coasting: nothing but gravity acts on it. over: m above the ground. on: parts that touch the ground (Snapshot.press). */
export interface Seen extends Place {
  landed: boolean;
  coasting: boolean;
  over: number;
  on: Record<number, number>;
  craft: Compiled;
  stage: number;
  lost: readonly number[];
  crew: readonly { part: number; id: string }[];
  /** Those on foot by it, from the middle of the world. */ out: readonly Vec3[];
  /** What its parts' modules keep, kg aboard of each resource, kg left in each stage. */ mods: Record<
    number,
    ModuleStates
  >;
  stores: Record<string, number>;
  /** What the crew carry in their pockets (samples count as if they lay in a box). */
  held?: readonly Item[];
  prop: readonly number[];
  /** It is at a base of one's own (landed). recovered: it is being taken home wherever it stands. */ base: boolean;
  recovered?: true;
}

const parts = (s: Seen) =>
  s.craft.parts.flatMap((p, i) =>
    attachedAt(s.craft, p.seg, s.stage) && !s.lost.includes(i)
      ? [{ i, d: partDef(p.def) }]
      : [],
  );
/** In a cabin, not an open seat. */
const inside = (s: Seen) => crowd(s) > 0;
/** Its crew: not passengers, who are people but don't fly it, and don't count for a first. */
const crew = (s: Seen) => s.crew.filter((c) => !isGuest(c.id));
/** How many are in its cabins. */
const crowd = (s: Seen) =>
  crew(s).filter((c) => {
    const p = s.craft.parts[c.part];
    return !!p && !partDef(p.def).crew?.sit;
  }).length;
/** There is a probe core or somebody aboard: not just an empty stage. */
export const led = (s: Seen) =>
  crew(s).length > 0 || parts(s).some((p) => fliesAlone(p.d));
/** A plane down on its wheels (two will do: many sit back on their tail), and whether it has an engine that breathes air. */
function rolled(s: Seen): { air: boolean } | null {
  const all = parts(s);
  const wheels = all.filter((p) => p.d.tire);
  const down = wheels.filter((p) => s.on[p.i] !== undefined).length;
  return all.some((p) => categoryOf(p.d) === "Wings") &&
    down > 0 &&
    down >= Math.min(2, wheels.length)
    ? { air: all.some((p) => p.d.engine?.air) }
    : null;
}
/** The furthest it has been from Tellus since it was last looked at: it can have been up and half way down again. */
function peak(was: Place | null, s: Seen): number {
  const up = (p: Place) =>
    p.body === TELLUS.id ? len(p.r) - TELLUS.radius : FAR;
  if (
    !was ||
    !s.coasting ||
    was.body !== s.body ||
    s.body !== TELLUS.id ||
    s.t <= was.t
  )
    return up(s);
  const { toAp } = timeToPeAp(was.r, was.v, TELLUS.mu);
  return toAp <= s.t - was.t
    ? elements(was.r, was.v, TELLUS.mu).apoapsis - TELLUS.radius
    : Math.max(up(was), up(s));
}
/** Goes round and round where it is, clear of air and mountains. */
export function ring(s: Seen) {
  const B = BODIES[s.body];
  if (!s.coasting || B.star) return null;
  const el = elements(s.r, s.v, B.mu);
  return el.e < 1 &&
    el.periapsis > B.radius + B.railsFloor &&
    el.apoapsis < B.soi
    ? el
    : null;
}
export const ground = (s: Place) => atBody(BODIES[s.body], s.t, norm(s.r));
export const apart = (a: Vec3, b: Vec3, R = TELLUS.radius) =>
  Math.atan2(len(cross(a, b)), dot(a, b)) * R;
export const listens = (s: Seen) =>
  parts(s).some((p) => categoryOf(p.d) === "Communications");
/** On wheels that drive it. */
const driven = (s: Seen) =>
  parts(s).some((p) => !!p.d.tire?.motor && s.on[p.i] !== undefined);
// ---- Jobs of the kinds that are not just a height or an orbit ----
/** Judged where it lands at home (or is recovered), and where it comes down anywhere. */
const AT_HOME = new Set([
  "air",
  "soil",
  "sea",
  "dust",
  "far",
  "hop",
  "tour",
  "flyby",
  "ore",
]);
const ARRIVES = new Set(["ferry", "haul", "supply", "weather"]);
const when = (k: string) =>
  ARRIVES.has(k)
    ? "arrive"
    : AT_HOME.has(k) ||
        (kindOf(k)?.done && !["height", "orbit", "fuel"].includes(k))
      ? "home"
      : "fly";
/** What its bottles and scoops hold that is new: taken after `since`. */
function samplesOf(s: Seen, since = -1): Sample[] {
  return parts(s)
    .flatMap(({ i }) => samplesOfPart(s.mods[i]).filter((m) => m.t > since))
    .concat(
      (s.held ?? [])
        .flatMap((i) => sampleOf(i) ?? [])
        .filter((m) => m.t > since),
    );
}
const oreIn = (s: Seen) =>
  Math.round(
    Object.entries(s.stores).reduce(
      (m, [id, kg]) => m + (RESOURCES.get(id)?.store === "ore" ? kg : 0),
      0,
    ),
  );
/** The plain facts a job is judged by (progress/jobs.ts Report). at: where the job is. */
function reportOf(
  x: Trip,
  s: Seen,
  j: Job,
  at: Errand | null,
  el: ReturnType<typeof ring>,
): Report {
  const spot = ground(s);
  const tellus = s.body === TELLUS.id;
  return {
    body: s.body,
    landed: s.landed || !!s.recovered,
    led: led(s),
    home: tellus || !!s.recovered,
    base: s.base || !!s.recovered,
    top: x.top,
    orbit: !!x.orbit,
    away: !!x.away,
    moon: !!x.moon,
    launched: !!x.off && !!x.from,
    flew: x.from && tellus ? apart(x.from, spot) : Infinity,
    weather: parts(s).some(
      ({ i, d }) =>
        /pressure/.test(d.modules?.instrument?.reads ?? "") &&
        s.mods[i]?.instrument?.on !== false,
    ),
    ring:
      el && tellus
        ? { lo: el.periapsis - TELLUS.radius, hi: el.apoapsis - TELLUS.radius }
        : null,
    people: s.crew.filter((c) => guestOfJob(c.id) === j.id).length,
    goods: Math.min(x.goods ?? 0, s.stores[GOODS] ?? 0),
    fuel: spare(
      s.craft,
      {
        stageIdx: s.stage,
        lost: s.lost,
        prop: [...s.prop],
        rcsProp: 0,
        charge: null,
      },
      FUEL,
    ),
    ore: Math.min(x.ore ?? 0, oreIn(s)),
    samples: x.samples ?? [],
    from: (dir, body) =>
      (body ?? s.body) !== at?.body
        ? Infinity
        : spotApart(at.body, at.dir, dir ?? spot),
  };
}
/** Is it done, by what is known now? Ours are judged here; a mod's kind judges itself. */
export function judged(j: Job, r: Report): boolean {
  if (!r.led) return false;
  const got = () =>
    r.samples.some((m) => answers(j, m, (m) => r.from(m.dir, m.body)));
  switch (j.kind) {
    case "air":
      return r.home && r.landed && got();
    case "soil":
      return r.base && r.landed && got();
    case "sea":
      return r.base && r.landed && got();
    case "dust":
      return r.home && r.landed && got();
    case "far":
      return r.home && r.landed && got();
    case "hop":
      return r.home && r.landed && r.top >= AIR && r.people >= (j.people ?? 1);
    case "tour":
    case "flyby":
      return (
        r.home &&
        r.landed &&
        r.people >= (j.people ?? 1) &&
        (j.kind === "flyby" ? r.moon : r.orbit)
      );
    case "ore":
      return r.home && r.landed && r.away && r.ore >= (j.kg ?? 1);
    case "ferry":
      return r.landed && r.people >= (j.people ?? 1) && r.from() <= NEAR;
    case "haul":
      return r.landed && r.goods >= (j.kg ?? 1) && r.from() <= NEAR;
    case "weather":
      return (
        r.landed &&
        r.weather &&
        r.launched &&
        r.flew >= REACH.away &&
        r.from() <= REACH.town
      );
    case "supply":
      return r.landed && r.goods >= (j.kg ?? 1) && r.from() <= BY_BASE;
    case "fuel":
      return (
        !!r.ring &&
        r.launched &&
        Math.abs((r.ring.lo + r.ring.hi) / 2 - j.km * 1000) <= WITHIN.high &&
        r.fuel >= (j.kg ?? 1)
      );
  }
  return !!kindOf(j.kind)?.done?.(j, r);
}
/** What this ship has done by now, and how its trip stands. Whether it was the first time is for the list to say. */
function look(
  trip: Trip,
  was: Place | null,
  s: Seen,
  jobs: readonly Job[],
  done: ReadonlySet<DeedId>,
  more: DeedHost["more"],
  studied: DeedHost["studied"],
  at: (j: Job) => Errand | null,
): { did: DeedId[]; jobs: Job[]; trip: Trip } {
  const did: DeedId[] = [];
  const got: Job[] = [];
  const x: Trip = { ...trip };
  const home = s.body === TELLUS.id;
  const moon = s.body === SELENE.id;
  // What else there is to notice counts however one got there: on foot from a base, too.
  for (const d of more?.(s, was, done) ?? []) did.push(d);
  // Only what was taken on this ship: a full bottle put on from another is of that ship's trip.
  const fresh = was
    ? samplesOf(s, x.sampled).filter((m) => m.t >= was.t - 1)
    : [];
  if (fresh.length) x.samples = joinSamples(x.samples, fresh);
  /** Each job of a kind is done once a trip. Those that this moment ends: of kinds judged at `at`. */
  const end = (w: string) => {
    for (const j of jobs) {
      if (
        when(j.kind) === w &&
        !x.jobs?.includes(j.kind) &&
        !got.includes(j) &&
        judged(j, reportOf(x, s, j, at(j), null))
      ) {
        got.push(j);
        x.jobs = [...(x.jobs ?? []), j.kind];
        used(x, j, at(j));
      }
    }
  };
  // What has been thrown out or given away doesn't count again when somebody fills it up.
  if (x.off && x.goods) {
    x.goods = Math.min(x.goods, Math.round(s.stores[GOODS] ?? 0));
    if (!x.goods) delete x.goods;
  }
  if (s.landed && !home) {
    const kg = Math.max(x.ore ?? 0, oreIn(s));
    if (kg) x.ore = kg;
  } else if (x.ore && !s.landed) {
    x.ore = Math.min(x.ore, oreIn(s));
    if (!x.ore) delete x.ore;
  }
  if (led(s)) for (const j of jobs) if (fromLab(x, j, studied)) got.push(j);
  if (s.recovered) {
    end("arrive");
    end("home");
    return { did, jobs: got, trip: x };
  } // (taken home from wherever it stands: it is what a landing at a base is)
  if (s.landed) end("arrive");
  if (s.landed && home) {
    if (!x.off) {
      // It drove there and back: what it brings counts as much, and the next drive is a trip of its own.
      if (s.base && (x.samples?.length || x.jobs?.length)) {
        end("home");
        return {
          did,
          jobs: got,
          trip: { from: x.from ?? ground(s), top: 0, ...kept(x, true) },
        };
      }
      return { did, jobs: got, trip: x.from ? x : { ...x, from: ground(s) } };
    }
    const plane = rolled(s);
    const at = ground(s);
    const whole = led(s);
    if (plane) {
      if (!plane.air) did.push("glide");
      else if (x.from && apart(x.from, at) >= 50_000) did.push("hop");
    }
    if (whole && x.top >= AIR) did.push("back");
    if (whole && x.orbit) did.push("return");
    if (x.ring && inside(s)) did.push("circle");
    if (x.stood && inside(s)) did.push("there");
    end("home");
    return { did, jobs: got, trip: { from: at, top: 0, ...kept(x, s.base) } };
  }
  if (!x.off && !s.landed && (s.coasting || s.over > OFF)) x.off = true;
  if (!x.off) return { did, jobs: got, trip: x };
  did.push("launch");
  const top = peak(was, s);
  const before = x.top;
  const cabin = inside(s);
  const el = ring(s);
  x.top = Math.max(before, Math.round(top));
  if (x.top > 10_000) did.push("height");
  if (top >= AIR) {
    did.push("space");
    if (cabin) did.push("person");
  }
  if (el || !home) {
    x.orbit = true;
    if (cabin) x.ring = true;
  }
  if (!home) x.away = true;
  if (moon) x.moon = true;
  if (el) did.push("orbit");
  if (el && crowd(s) >= 5)
    did.push("five", ...(crowd(s) >= 10 ? ["ten" as const] : []));
  if (moon) {
    did.push("selene");
    if (el) did.push("selenic");
  }
  if (moon && s.landed && led(s)) {
    did.push("touch");
    if (inside(s)) {
      x.stood = true;
      did.push("step");
    }
  }
  if (moon && driven(s)) {
    const at = ground(s);
    if (!x.roll) x.roll = at;
    else if (apart(x.roll, at, SELENE.radius) >= 1000) did.push("drive");
  } else if (x.roll && (!moon || s.coasting || s.over > OFF)) delete x.roll;
  // Each ship does one job of a kind a trip, and only while it is on offer: the next one wants a flight of its own.
  if (led(s)) {
    for (const j of jobs) {
      if (x.jobs?.includes(j.kind) || (!home && !x.from)) continue; // (a hop from a base on another world isn't one)
      const h = cross(s.r, s.v);
      const ok =
        j.kind === "fuel"
          ? !!el && judged(j, reportOf(x, s, j, null, el))
          : j.kind === "height"
            ? before < j.km * 1000 && x.top >= j.km * 1000
            : j.kind === "orbit" &&
              !!el &&
              home &&
              Math.abs(
                (el.periapsis + el.apoapsis) / 2 - TELLUS.radius - j.km * 1000,
              ) <= WITHIN.high &&
              Math.abs((tiltFrom(TELLUS, h) * 180) / Math.PI - (j.tilt ?? 0)) <=
                WITHIN.tilt;
      if (ok) {
        got.push(j);
        x.jobs = [...(x.jobs ?? []), j.kind];
      }
    }
  }
  return { did, jobs: got, trip: x };
}

/** Firsts that the notebook tells of. */
const MEASURED: [DeedId, readonly Kind[]][] = [
  ["listen", ["quakes"]],
  ["climate", ["pressure", "air"]],
];

export interface DeedHost {
  /** Nothing is noticed for now: the player was put where they are (the settings' Development). */
  held(): boolean;
  /** Is a lab done with this sample (none: with any from another world)? */
  studied: (m?: Sample) => boolean;
  /** Is one of these in the notebook, of any world but home? */
  measured(kinds: readonly Kind[]): boolean;
  live(): LiveWorld;
  program: Program;
  /** Firsts the game itself doesn't know how to notice (app/story.ts). */
  more?: (s: Seen, was: Place | null, done: ReadonlySet<DeedId>) => DeedId[];
  /** The flight, while there is one; its craft. */
  snap(): Snapshot | null;
  craft(): Compiled;
  /** m above the ground. */
  over(s: Snapshot): number;
  add(e: Entry): string | null;
  say(text: string): void;
  /** This has just been done. */
  first?(d: DeedId): void;
  /** Where a job is (null: it has none, or there is nowhere for it). */
  place(j: Job): Errand | null;
  /** Is this spot, planet-fixed and unit, at a base of one's own? */
  atBase(body: number, at: Vec3): boolean;
  /** A job was paid: its passengers get off, and the goods are handed over at its place. */
  paid(v: Vessel, j: Job, at: Errand | null): void;
}
/** 1,500 credits and 4 science. */
export const worth = (m: number, s: number) =>
  [m ? `${m.toLocaleString("en")} credits` : "", s ? `${s} science` : ""]
    .filter(Boolean)
    .join(" and ");

/** A goal as it is shown: what reaching it pays, what has to be learned first, and what counts. */
export interface Goal {
  id: DeedId;
  name: string;
  pays: string;
  counts: string;
}
export const goalOf = (x: Standing, d: DeedId): Goal => {
  const lacks = (FIRSTS[d].takes ?? []).filter(
    (s) => !x.steps.has(s as StepId),
  ) as StepId[];
  const needs = lacks.length
    ? `Needs ${lacks.map((s) => STEPS[s].name).join(" and ")}`
    : "";
  return {
    id: d,
    name: FIRSTS[d].todo ?? FIRSTS[d].name,
    pays: [worth(FIRSTS[d].money, FIRSTS[d].science), needs]
      .filter(Boolean)
      .join(" · "),
    counts: countsFor(d),
  };
};
/** The goals next in line: those that can be done now, then those the fewest steps away. */
export function upNext(x: Standing, n = 3): Goal[] {
  const lacks = (d: DeedId) =>
    (FIRSTS[d].takes ?? []).filter((s) => !x.steps.has(s as StepId)).length;
  return (Object.keys(FIRSTS) as DeedId[])
    .filter(
      (d) =>
        !x.done.has(d) &&
        (!FIRSTS[d].after || x.done.has(FIRSTS[d].after as DeedId)),
    )
    .sort(
      (a, b) => lacks(a) - lacks(b) || +!!FIRSTS[b].after - +!!FIRSTS[a].after, // what one is on the track of comes first
    )
    .slice(0, n)
    .map((d) => goalOf(x, d));
}

export class DeedWatch {
  private readonly was = new Map<string, Place>();
  private gen = -1;
  private last = 0;
  /** How each ship was seen the last time, for recovered(). */
  private readonly lastSeen = new Map<string, Seen>();
  constructor(private readonly h: DeedHost) {}

  tick() {
    const live = this.h.live();
    if (!this.h.program.on || live.active?.guest) return; // (a passenger: it is the pilot's to earn)
    if (this.h.held()) return;
    const s = this.h.snap();
    const t = s?.t ?? live.world.t;
    const v = live.active;
    if (t < this.last || (s && s.gen !== this.gen)) this.was.clear(); // gone back, or another ship
    this.last = t;
    if (s) this.gen = s.gen;
    // On the pad the first seconds of a ship are before it is in the world, or still another's.
    if (s && v && s.mode !== "destroyed") {
      this.see(
        v,
        {
          t,
          body: s.body,
          r: s.r,
          v: s.v,
          landed: s.mode === "landed",
          coasting: s.mode === "rails",
          over: s.mode === "flight" ? this.h.over(s) : 0,
          on: s.press ?? {},
          craft: this.h.craft(),
          stage: s.stageIdx,
          lost: v.state.lost,
          crew: s.crew.aboard,
          out: s.crew.out.filter((o) => o.body === s.body).map((o) => o.r),
          mods: s.mods ?? {},
          stores: s.stores?.kg ?? {},
          held: carried(s.crew),
          prop: s.prop,
          base: false,
        },
        true,
      );
    }
    for (const i of live.idle.values()) if (i.craft && !i.held) this.left(i, t);
    if (!this.h.program.now.done.has("study") && this.h.studied())
      this.gain(["study"], []);
    for (const [d, kinds] of MEASURED)
      if (!this.h.program.now.done.has(d) && this.h.measured(kinds))
        this.gain([d], []);
    if (
      !this.h.program.now.done.has("founded") &&
      live.world.sites.some((s) => s.body !== TELLUS.id)
    ) {
      this.gain(["founded"], []);
    }
  }
  /** One nobody is flying. While it is being worked out how it comes down, it is where it was. */
  private left(i: Idle, t: number) {
    const live = this.h.live();
    const st = i.v.state;
    if (live.falling(i, t) || (st.mode === "rails" && !i.track)) return;
    const seen = (at: number): Seen => ({
      t: at,
      ...live.pose(i, at),
      landed: st.mode === "landed",
      coasting: st.mode === "rails",
      over: 0,
      on: st.press ?? {},
      craft: i.craft!,
      stage: st.stageIdx,
      lost: st.lost,
      crew: st.crew?.aboard ?? [],
      out: [],
      mods: st.mods ?? {},
      stores: st.stores ?? {},
      held: st.crew ? carried(st.crew) : [],
      prop: st.prop,
      base: false,
    });
    // Other worlds it came to since the last look, however briefly.
    const from = this.was.get(i.v.id)?.t ?? t;
    for (const p of i.track?.patches ?? [])
      if (p.t0 > from && p.t0 < t) this.see(i.v, seen(p.t0), false);
    this.see(i.v, seen(t), false);
  }
  private see(v: Vessel, s: Seen, flying: boolean) {
    const { program } = this.h;
    const now = program.now;
    const was = this.was.get(v.id) ?? null;
    const old = v.trip ?? { top: 0 };
    if (s.landed && !s.base && !s.recovered)
      s = { ...s, base: this.h.atBase(s.body, ground(s)) };
    this.lastSeen.set(v.id, s);
    // An orbit is something a pilot brings a ship into: one that has been there all along is no answer to a new offer.
    const r = look(
      old,
      was,
      s,
      offers(this.h.live().world.agency.id, now).filter(
        (j) => flying || (j.kind !== "orbit" && j.kind !== "fuel"),
      ),
      now.done,
      this.h.more,
      this.h.studied,
      (j) => this.h.place(j),
    );
    this.was.set(v.id, { t: s.t, body: s.body, r: s.r, v: s.v });
    if (!alike(r.trip, v.trip)) this.h.live().went(v, r.trip);
    for (const j of this.gain(
      r.did.filter((d) => !now.done.has(d)),
      r.jobs,
    )) {
      this.h.paid(v, j, this.h.place(j));
    }
  }
  /** A ship is being taken home from wherever it stands (what a landing at a base is): what it brought is judged now. */
  recovered(v: Vessel) {
    const s = this.lastSeen.get(v.id);
    if (this.h.program.on && s)
      this.see(v, { ...s, landed: true, recovered: true, base: true }, false);
  }
  /** Something that only whoever calls this can notice. */
  did(d: DeedId) {
    if (this.h.program.on && !this.h.program.now.done.has(d))
      this.gain([d], []);
  }
  /** A counter is in a belt that has been measured. */
  belt() {
    if (this.h.program.on && !this.h.program.now.done.has("belts"))
      this.gain(["belts"], []);
  }
  /** Two ships are about to be one, or this one has docked with another agency's (null). Two pieces of the same launch don't count. */
  docked(a: Vessel, b: Vessel | null) {
    const { on, now } = this.h.program;
    const x = a.trip?.of ?? a.id;
    const y = b && (b.trip?.of ?? b.id);
    if (
      on &&
      !now.done.has("dock") &&
      x !== y &&
      now.paid.has(x) &&
      (y === null || now.paid.has(y))
    ) {
      this.gain(["dock"], []);
    }
  }
  /** Returns the jobs that were paid. */
  private gain(did: DeedId[], jobs: Job[]): Job[] {
    if (!did.length && !jobs.length) return [];
    const t = Math.max(this.last, this.h.program.now.t);
    const got: { say: string; m: number; s: number }[] = [];
    const paid: Job[] = [];
    const add = (e: Entry, say: string) => {
      const why = this.h.add(e);
      if (why) {
        console.error(`Not added: ${say}: ${why}`);
        return false;
      }
      got.push({ say, m: e.m, s: e.s });
      return true;
    };
    for (const d of did)
      add(
        { t, ...pays(this.h.program.now, d), did: d },
        FIRSTS[d].told ?? FIRSTS[d].name,
      );
    for (const d of did) if (this.h.program.now.done.has(d)) this.h.first?.(d);
    for (const j of jobs)
      if (add({ t, m: j.money, s: 0, job: j.id }, `Job done: ${j.say}`))
        paid.push(j);
    const sum = worth(
      got.reduce((n, g) => n + g.m, 0),
      got.reduce((n, g) => n + g.s, 0),
    );
    // A job ends with one true sentence about what was just done.
    if (got.length) {
      this.h.say(
        `${got.map((g) => g.say).join(" · ")}${sum ? `: ${sum}${paid.length ? " paid" : ""}` : ""}${paid
          .map((j) => factOf(j))
          .filter(Boolean)
          .slice(0, 1)
          .map((f) => `. ${f}`)
          .join("")}`,
      );
    }
    return paid;
  }
}
