import { REACH, chance, type Job } from "../progress/jobs";
import { BODIES } from "../sim/bodies";
import { add, cross, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { cities, natural } from "../terrain/height";
import type { MenuRow } from "../ui/partMenu";
import {
  guestOfJob,
  guestsFor,
  guestOf,
  isSettler,
  SETTLERS,
} from "../crew/roster";
import { fmtKg } from "../vessel/resources";

/**
 * Where a job is. Not in the job: the server doesn't know it. It follows from the job's id,
 * the player's own base on Tellus and the terrain, so it is the same every time, and the same for everybody who has the same
 * base. Land for what has to land (not in water, and level enough to come down on); sea for sea water.
 */
export interface Place {
  body: number;
  /** Planet-fixed, unit. */ dir: Vec3;
  name: string;
  /** How far a ship may come down from it, m. */ near: number;
}
export interface Spot {
  id: string;
  name: string;
  body: number;
  dir: Vec3;
}
/** A ship that lands this near has arrived: of a place, and of a base of one's own. */
export const NEAR = REACH.place;
export const BY_BASE = REACH.base;

/** Does this kind have a place? */
export const hasPlace = (kind: string) =>
  kind === "soil" ||
  kind === "sea" ||
  kind === "ferry" ||
  kind === "haul" ||
  kind === "weather" ||
  kind === "supply";

/** The unit direction `m` metres from d, on bearing a (radians). */
function off(d: Vec3, a: number, m: number, R: number): Vec3 {
  const e = norm(cross(Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], d));
  const n = cross(d, e);
  return norm(
    add(
      d,
      add(scale(e, (Math.cos(a) * m) / R), scale(n, (Math.sin(a) * m) / R)),
    ),
  );
}
/** How bad a place is for the kind: 0 is good. Land: wet, or not level, is bad. Sea: anything dry is bad. */
function trouble(body: number, d: Vec3, sea: boolean): number {
  const B = BODIES[body];
  const R = B.radius;
  const h0 = natural(body, d, R).h;
  const wet = (h: number) => !!B.ocean && h < 4;
  let worst = 0;
  let dry = 0;
  for (const m of sea ? [500, 2000] : [150, 400]) {
    for (let k = 0; k < 8; k++) {
      const h = natural(body, off(d, (k * Math.PI) / 4, m, R), R).h;
      if (wet(h) === sea) worst = Math.max(worst, Math.abs(h - h0));
      else dry++;
    }
  }
  return sea
    ? wet(h0)
      ? dry
      : 100 + dry
    : (wet(h0) ? 100 : 0) + dry * 10 + Math.max(0, worst - 12);
}
const ADJ = [
  "Red",
  "Long",
  "Quiet",
  "Pale",
  "High",
  "Windy",
  "Green",
  "Stony",
  "Broad",
  "Low",
  "Dry",
  "Bright",
];
const LAND = [
  "Flats",
  "Meadow",
  "Corner",
  "Field",
  "Plain",
  "Foothills",
  "Clearing",
  "Shore",
];
const SEA = ["Water", "Deep", "Reach", "Swell", "Current", "Gap"];
const cache = new Map<string, Place | null>();
/**
 * The place of a job (null: it has none, or there is nowhere for it). home: the player's own base on Tellus. bases: all their
 * own, for supply, which goes to one of those that is on another world.
 */
export function placeOf(
  j: Job,
  home: { body: number; dir: Vec3 },
  bases: readonly Spot[],
): Place | null {
  if (!hasPlace(j.kind)) return null;
  const key = `${j.id}/${home.body}/${home.dir.map((x) => x.toFixed(6)).join()}/${j.kind === "supply" ? bases.map((b) => b.id).join() : ""}`;
  if (cache.has(key)) return cache.get(key)!;
  const place = work(j, home, bases);
  if (cache.size > 200) cache.clear();
  cache.set(key, place);
  return place;
}
/** At the edge of one of the cities nearest to home, where the ground is best. */
function byCity(j: Job, home: { body: number; dir: Vec3 }): Place | null {
  const R = BODIES[home.body].radius;
  const near = cities()
    .map((c) => ({ c, d: apart(home.body, home.dir, c.dir) }))
    .filter((x) => x.d > 2 * REACH.away)
    .sort((a, b) => a.d - b.d);
  const c = near[Math.round((j.km - 100) / 60)]?.c;
  if (!c || home.body !== 0) return null;
  let best: Vec3 = c.dir;
  let least = Infinity;
  for (const far of [1.15, 1.35, 1.6])
    for (let i = 0; i < 24; i++) {
      const d = off(c.dir, (i * Math.PI) / 12, c.r * far, R);
      const bad = trouble(home.body, d, false) + 10 * far;
      if (bad < least) {
        least = bad;
        best = d;
      }
    }
  return { body: home.body, dir: best, name: c.name, near: REACH.town };
}
function work(
  j: Job,
  home: { body: number; dir: Vec3 },
  bases: readonly Spot[],
): Place | null {
  if (j.kind === "supply") {
    const far = bases.filter((b) => b.body !== home.body);
    const b = far[Math.floor(chance(`${j.id}/base`) * far.length)];
    return b ? { body: b.body, dir: b.dir, name: b.name, near: BY_BASE } : null;
  }
  if (j.kind === "weather") return byCity(j, home);
  const sea = j.kind === "sea";
  const B = BODIES[home.body];
  const R = B.radius;
  if (sea && !B.ocean) return null;
  // All round, and nearer and farther: the best ground (or sea), and of two as good the one nearest to the distance asked for. A home may be an island.
  const a0 = chance(`${j.id}/bearing`) * Math.PI * 2;
  let best: Vec3 | null = null;
  let least = Infinity;
  for (const far of [
    1, 1.12, 0.89, 1.3, 0.75, 1.6, 0.6, 2, 2.6, 0.45, 0.3, 3.4, 0.2, 4.5, 6.5,
    9,
  ]) {
    const off0 = 40 * Math.abs(Math.log(far));
    if (off0 >= least) continue;
    for (let i = 0; i < 24; i++) {
      const d = off(
        home.dir,
        a0 + (i * Math.PI * 2 * 7) / 24,
        j.km * 1000 * far,
        R,
      );
      const bad = off0 + trouble(home.body, d, sea);
      if (bad < least) {
        least = bad;
        best = d;
      }
    }
  }
  if (!best) return null;
  const pick = (l: string[], w: string) =>
    l[Math.floor(chance(`${j.id}/${w}`) * l.length)];
  return {
    body: home.body,
    dir: best,
    name: `${pick(ADJ, "adj")} ${pick(sea ? SEA : LAND, "noun")}`,
    near: NEAR,
  };
}
/** Metres between two unit directions on a world. */
export const apart = (
  body: number,
  a: readonly number[],
  b: readonly number[],
) =>
  Math.atan2(
    len(cross(a as Vec3, b as Vec3)),
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  ) * BODIES[body].radius;
/** Which way from home, and how far: "12 km north-east". */
export function whereIs(p: Place, home: Vec3): string {
  const R = BODIES[p.body].radius;
  const e = norm(cross([0, 1, 0], home));
  const n = cross(home, e);
  const d = sub(p.dir, home);
  const east = d[0] * e[0] + d[1] * e[1] + d[2] * e[2];
  const north = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
  const way = [
    "east",
    "north-east",
    "north",
    "north-west",
    "west",
    "south-west",
    "south",
    "south-east",
  ][((Math.round(Math.atan2(north, east) / (Math.PI / 4)) % 8) + 8) % 8];
  return `${Math.round((Math.hypot(east, north) * R) / 1000)} km ${way} of home`;
}

// ---- What a part's menu offers for jobs on the pad ---------------------------------------------------------------

/** The kinds that take people, and those that take goods. */
export const CARRIES_PEOPLE = new Set(["hop", "ferry", "tour", "flyby"]);
export const CARRIES_GOODS = new Set(["haul", "supply"]);
const lot = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
/** Where the people of a job are going, in a few words. */
const goingTo = (j: Job, at: Place | null) =>
  at?.name ??
  (j.kind === "hop"
    ? "the edge of space"
    : `a trip ${j.kind === "flyby" ? "past" : "round"} ${j.body === 1 ? "Selene" : "Tellus"}`);

/**
 * In the menu of a crate, at the player's own pad: goods for a haul or a supply job on offer. have: kg of goods aboard; free: kg of room
 * in the crates that isn't taken; material: kg of building material aboard (it launches full: it may be thrown out here at no cost).
 */
export function goodsRows(c: {
  jobs: readonly Job[];
  place(j: Job): Place | null;
  atPad: boolean;
  near(p: Place): boolean;
  have: number;
  free: number;
  material: number;
  load(kg: number): void;
  makeRoom: () => void;
}): MenuRow[] {
  if (!c.atPad) return [];
  let have = c.have; // what is aboard is for the first that wants it: each hands over its own
  return c.jobs
    .filter((j) => CARRIES_GOODS.has(j.kind))
    .flatMap((j): MenuRow[] => {
      const at = c.place(j);
      const kg = j.kg ?? 0;
      if (!at || c.near(at)) return [];
      const mine = Math.min(have, kg);
      have -= mine;
      if (mine >= kg)
        return [
          { kind: "info", text: `${fmtKg(kg)} of goods aboard for ${at.name}` },
        ];
      const more = kg - mine;
      if (c.free >= more) {
        return [
          {
            kind: "button",
            label: `Load ${fmtKg(more)} of goods for ${at.name}`,
            act: () => c.load(more),
          },
        ];
      }
      return [
        {
          kind: "info",
          text: `No room for ${fmtKg(more)} of goods for ${at.name}`,
        },
        ...(c.material > 0.5
          ? [
              {
                kind: "button" as const,
                label: "Throw out the material to make room",
                act: c.makeRoom,
              },
            ]
          : []),
      ];
    });
}
/**
 * In the menu of a cabin, at the player's own pad: passengers for a hop, ferry, tour or flyby on offer, and putting them off again.
 * taken: the seats of this cabin that somebody has; first: the lowest seat a passenger may have (the pilot's is not for them).
 */
export function boardRows(c: {
  jobs: readonly Job[];
  place(j: Job): Place | null;
  atPad: boolean;
  near(p: Place): boolean;
  seats: number;
  taken: readonly number[];
  first: number;
  aboard: readonly { id: string; part: number }[];
  /** On another ship already. */ elsewhere(id: string): boolean;
  part: number;
  board(
    people: { id: string; name: string; role: string; seat: number }[],
  ): void;
  putOff(ids: string[]): void;
}): MenuRow[] {
  if (!c.atPad) return [];
  const rows: MenuRow[] = [];
  const free = Array.from({ length: c.seats }, (_, i) => i)
    .filter((i) => i >= c.first && !c.taken.includes(i))
    .reverse();
  for (const j of c.jobs.filter((x) => CARRIES_PEOPLE.has(x.kind))) {
    const at = c.place(j);
    const mine = new Set(c.aboard.map((a) => a.id));
    const wait = guestsFor(j.id, j.people ?? 1).filter(
      (id) => !mine.has(id) && !c.elsewhere(id),
    );
    const n = Math.min(wait.length, free.length);
    if ((at && c.near(at)) || n <= 0) continue;
    const ids = wait.slice(0, n);
    const seats = free.slice(0, n);
    rows.push({
      kind: "button",
      label: `Board ${lot(n, "passenger")} for ${goingTo(j, at)}`,
      act: () =>
        c.board(
          ids.map((id, i) => {
            const g = guestOf(id);
            return { id, name: g.name, role: g.role, seat: seats[i] };
          }),
        ),
    });
  }
  const here = c.aboard.filter(
    (a) => a.part === c.part && guestOfJob(a.id) && !isSettler(a.id),
  );
  if (here.length) {
    rows.push({
      kind: "button",
      label: `Put ${lot(here.length, "passenger")} off`,
      act: () => c.putOff(here.map((a) => a.id)),
    });
  }
  return rows;
}

/** A passenger seat of the ship that nobody has. */
export interface Seat {
  part: number;
  seat: number;
}
export type Boarder = Seat & { id: string; name: string; role: string };
/**
 * In the menu of a cabin, for settlers, over the whole ship: aboard and off at the player's own pad at home, and in and out of the
 * homes of a base that works (base: how it stands, when the ship is at one).
 */
export function settlerRows(c: {
  atPad: boolean;
  base?: { homes: number; people: number };
  free: readonly Seat[];
  aboard: readonly { id: string }[];
  /** On another ship already. */ elsewhere(id: string): boolean;
  board(people: Boarder[]): void;
  putOff(ids: string[]): void;
  moveIn(ids: string[]): void;
  moveOut(people: Boarder[]): void;
}): MenuRow[] {
  const here = c.aboard.map((a) => a.id).filter(isSettler);
  /** So many new ones, for the first of the free seats. */
  const some = (n: number): Boarder[] => {
    const used = (id: string) => here.includes(id) || c.elsewhere(id);
    let ids: string[] = [];
    for (let m = n; ids.length < n; m += n)
      ids = guestsFor(SETTLERS, m).filter((id) => !used(id));
    return c.free.slice(0, n).map((at, i) => {
      const g = guestOf(ids[i]);
      return { id: ids[i], name: g.name, role: g.role, ...at };
    });
  };
  const rows: MenuRow[] = [];
  if (c.atPad) {
    const n = c.free.length;
    if (n)
      rows.push({
        kind: "button",
        label: `Take settlers aboard (${lot(n, "seat")} free)`,
        act: () => c.board(some(n)),
      });
    if (here.length)
      rows.push({
        kind: "button",
        label: "Settlers get off",
        act: () => c.putOff(here),
      });
  }
  if (!c.base) return rows;
  const homes = Math.max(0, c.base.homes - c.base.people);
  if (here.length)
    rows.push(
      homes
        ? {
            kind: "button",
            label: `Settlers move in (${lot(homes, "home")} free)`,
            act: () => c.moveIn(here.slice(0, homes)),
          }
        : { kind: "info", text: "No homes free: put up a habitat" },
    );
  const out = Math.min(c.base.people, c.free.length);
  if (out > 0)
    rows.push({
      kind: "button",
      label: "Take people aboard",
      act: () => c.moveOut(some(out)),
    });
  return rows;
}
