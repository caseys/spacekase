import { BASES, SHOPS, type Works } from "../progress/steps";
import { BODIES, sunAt } from "../sim/bodies";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "../sim/vec";
import { cities, natural, sampleTerrain } from "../terrain/height";
import { towns, townsBy } from "../terrain/towns";
import {
  APRON,
  DIG,
  EASE,
  LEVEL,
  OUT,
  PAD_RAISE,
  fromPad,
  HOME,
  levelAt,
  padFor,
  placed,
  sitesOn,
  toLevel,
  type Placed,
  type Site,
  type Strip,
} from "../terrain/sites";
import {
  buildingOf,
  cantStand,
  isRunway,
  isStrip,
  layOut,
  plot,
  sizesOf,
  type Built,
  type BuildingKind,
} from "../terrain/base";
import { PAD_KINDS } from "../terrain/ground";
import { atBody, atWorld } from "../sim/axis";

/** Where a launch site can go. */
export const hasGround = (body: number) =>
  !["star", "gas"].includes(BODIES[body].terrain.recipe);
/** Why a site can't be put on this world from the map (null: it can). anywhere: not only at home. */
export function noSite(body: number, anywhere: boolean): string | null {
  const { name } = BODIES[body];
  if (!hasGround(body)) return `${name} has no ground to build on`;
  return anywhere || body === HOME.body
    ? null
    : `Fly a crew there and plant a plaque: that founds a base on ${name}`;
}
/** Sites on one world are at least this far apart, m. */
export const APART = 2000;
/** The ground may rise or fall this much from the pad to where its level ground has run out, m. */
const SLOPE = 60;
/** The same for what is levelled for a runway, which reaches a long way. */
const DEEP = 400;

/** Unit direction at bearing a, m metres from d. */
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
// ---- A ship put down on the ground ------------------------------------------------------------------------------
/** The ground rises or falls no more than this much in each metre round a ship put down: just under 3°. */
const FLAT = 0.05;
/** How near another ship, m. */
export const ROOM = 60;
/**
 * Why a ship can't be put down at unit direction d (null: it can). ships: those on the ground there, unit directions.
 * afloat: the sea will do, where the spot was chosen. flat: how much the ground may rise or fall in each metre round it.
 */
export function cantPut(
  body: number,
  d: Vec3,
  ships: Vec3[],
  afloat = false,
  flat = FLAT,
): string | null {
  const B = BODIES[body];
  const R = B.radius;
  if (!hasGround(body)) return `${B.name} has no ground`;
  const far = (o: Vec3) => len(sub(d, o)) * R;
  const h = sampleTerrain(body, d, R).h;
  if (B.ocean && h < 2) {
    if (!afloat) return "That is in the sea";
    // Deep enough to float in, all round.
    for (let k = 0; k < 8; k++)
      if (sampleTerrain(body, off(d, (k * Math.PI) / 4, 16, R), R).h > -2)
        return "Too shallow there";
    if (h > -2) return "Too shallow there";
    return ships.some((o) => far(o) < ROOM)
      ? "Too close to another ship"
      : null;
  }
  for (const m of [3, 8, 16]) {
    for (let k = 0; k < 8; k++) {
      const x = sampleTerrain(body, off(d, (k * Math.PI) / 4, m, R), R).h;
      if (B.ocean && x < 2) return "Too close to the water";
      if (Math.abs(x - h) > m * flat) return "Too steep there";
    }
  }
  return crowded(body, d, ships);
}
/** Why something else is in the way at d (null: nothing is): a base, a town or a ship. */
function crowded(body: number, d: Vec3, ships: Vec3[]): string | null {
  const R = BODIES[body].radius;
  const far = (o: Vec3) => len(sub(d, o)) * R;
  const base = sitesOn(body).find((s) => toLevel(s, d, R) < ROOM);
  if (base) return `Too close to ${base.name}`;
  if (
    body === 0 &&
    [...cities(), ...townsBy(d)].some((c) => far(c.dir) < c.r * 1.2 + ROOM)
  )
    return "Too close to a town";
  if (ships.some((o) => far(o) < ROOM)) return "Too close to another ship";
  return null;
}
/**
 * A place to put a ship down on a world at time t: near the equator, in daylight, flat and clear. The same each time for
 * the same world, time and ships. Null: none found.
 */
export function groundSpot(
  body: number,
  t: number,
  ships: Vec3[],
): Vec3 | null {
  const B = BODIES[body];
  const sun = atBody(B, t, norm(sunAt(B, [0, 0, 0], t).to));
  const noon = Math.atan2(-sun[2], sun[0]);
  const part = (x: number) => x - Math.floor(x) - 0.5;
  for (let i = 0; i < 12_000; i++) {
    // (spread evenly: within 55° of noon along the equator and 12° of it, then further each way where the day side is rough)
    const wide = 1 + Math.floor(i / 2000);
    const lon = noon + part(i * 0.6180339887 + 0.5) * Math.min(2.4, 1.9 * wide);
    const lat = part(i * 0.7548776662 + 0.5) * Math.min(2.4, 0.42 * wide);
    const d: Vec3 = [
      Math.cos(lat) * Math.cos(lon),
      Math.sin(lat),
      -Math.cos(lat) * Math.sin(lon),
    ];
    if (dot(d, sun) > 0.3 && !cantPut(body, d, ships)) return d;
  }
  return null;
}

// ---- A pole, and the equator ------------------------------------------------------------------------------------
/** The flat ground nearest a pole, on a world's dry land (null: none in that half of it). */
export function poleSpot(
  body: number,
  north: boolean,
  ships: Vec3[],
): Vec3 | null {
  const R = BODIES[body].radius;
  // (a spiral out from the pole: 40 m apart close by, and ever wider after 1.8 km)
  for (let i = 0; ; i++) {
    const out = i < 2000 ? 40 * Math.sqrt(i) : 1790 * 1.004 ** (i - 2000);
    const a = out / R;
    if (a > Math.PI / 2) return null;
    const turn = i * 2.39996;
    const d: Vec3 = [
      Math.sin(a) * Math.cos(turn),
      (north ? 1 : -1) * Math.cos(a),
      Math.sin(a) * Math.sin(turn),
    ];
    if (!cantPut(body, d, ships)) return d;
  }
}
/** Unit direction at a latitude and longitude, rad (as latLon reads them). */
const along = (lat: number, lon: number): Vec3 => [
  Math.cos(lat) * Math.cos(lon),
  Math.sin(lat),
  -Math.cos(lat) * Math.sin(lon),
];
/** Flat dry ground, as a beach is. */
function onBeach(body: number, d: Vec3) {
  const R = BODIES[body].radius;
  const h = sampleTerrain(body, d, R).h;
  if (h < 0.5 || h > 8) return false;
  return [3, 8, 16].every((m) =>
    [0, 1, 2, 3, 4, 5, 6, 7].every((k) => {
      const x = sampleTerrain(body, off(d, (k * Math.PI) / 4, m, R), R).h;
      return x > 0 && Math.abs(x - h) <= m * 0.08;
    }),
  );
}
export interface Shore {
  /** Where by the equator one can stand: unit directions, planet-fixed. */
  spots: Vec3[];
  kind: "beach" | "meet" | "flat";
}
const shores = new Map<number, Shore>();
/**
 * Places by the equator (within 2° of it) to stand at: beaches where there is a sea, else where two kinds of ground meet
 * (`meet`: render/terrain.ts), else any flat ground. Looked for once for each world and kept; the page draws meanwhile.
 */
export async function equatorSpots(
  body: number,
  meet: ((d: Vec3) => number) | null,
): Promise<Shore> {
  const kept = shores.get(body);
  if (kept) return kept;
  const B = BODIES[body];
  const R = B.radius;
  let since = performance.now();
  const breathe = async () => {
    if (performance.now() - since < 8) return;
    await new Promise((ok) => setTimeout(ok));
    since = performance.now();
  };
  const sea = B.ocean ? (d: Vec3) => sampleTerrain(body, d, R).h : null;
  const sign = sea ?? meet;
  const spots: Vec3[] = [];
  const steps = Math.ceil((2 * Math.PI * R) / 300);
  const LATS = [0, 0.5, -0.5, 1, -1, 2, -2].map((x) => (x * Math.PI) / 180);
  for (const lat of sign ? LATS : []) {
    let was = NaN;
    let had = spots.length;
    for (let i = 0; i <= steps && spots.length < 24; i++) {
      await breathe();
      const lon = (i / steps) * 2 * Math.PI;
      const is = sign!(along(lat, lon));
      if (Number.isFinite(was + is) && is < 0 !== was < 0) {
        let lo = lon - (2 * Math.PI) / steps;
        let hi = lon;
        for (let k = 0; k < 14; k++) {
          const mid = (lo + hi) / 2;
          if (sign!(along(lat, mid)) < 0 === was < 0) lo = mid;
          else hi = mid;
        }
        const d = along(lat, (lo + hi) / 2);
        if (sea) {
          // Up the beach, the first few steps from the water that will do.
          const inland = was < 0 ? 1 : -1;
          for (let m = 15; m <= 60; m += 5) {
            const x = along(lat, hi + (inland * m) / (R * Math.cos(lat)));
            if (!onBeach(body, x) || crowded(body, x, [])) continue;
            spots.push(x);
            break;
          }
        } else if (!cantPut(body, d, [])) spots.push(d);
      }
      was = is;
      if (spots.length > had) {
        // On round the world before the next: they are wanted all round it, for one in daylight.
        had = spots.length;
        i += Math.floor(steps / 30);
        was = NaN;
      }
    }
    if (spots.length) break;
  }
  let kind: Shore["kind"] = sea ? "beach" : "meet";
  if (!spots.length) {
    kind = "flat";
    for (const lat of LATS) {
      for (let i = 0; i < 2000 && spots.length < 24; i++) {
        await breathe();
        const d = along(lat, i * 2.39996);
        if (!cantPut(body, d, [])) spots.push(d);
      }
      if (spots.length) break;
    }
  }
  const found = { spots, kind };
  shores.set(body, found);
  return found;
}
/** What was found on a world, if it has been looked at. */
export const shoreFound = (body: number) => shores.get(body);
/** The one of those spots with the sun highest at time t that is still clear (null: none is). */
export function sunniest(
  body: number,
  spots: Vec3[],
  t: number,
  ships: Vec3[],
): Vec3 | null {
  const B = BODIES[body];
  const sun = atBody(B, t, norm(sunAt(B, [0, 0, 0], t).to));
  return (
    spots
      .filter((d) => !crowded(body, d, ships))
      .sort((a, b) => dot(b, sun) - dot(a, sun))[0] ?? null
  );
}

/** A plane leaves a strip heading east or west, or north where it has to lie that way: how far those ways are looked, m, and how steeply the ground may rise. */
const AHEAD = 3000;
const RISE = 1 / 12;
/** Whether the ground round unit direction d would stand in the way of a glider leaving a strip there. */
export function ridgeAhead(body: number, d: Vec3): boolean {
  const { radius: R, atmosphere } = BODIES[body];
  if (!atmosphere) return false;
  const h = sampleTerrain(body, d, R).h;
  // (of off's bearings, 0 is east, a quarter turn north and a half turn west)
  return [0, Math.PI / 2, Math.PI].some((a) => {
    for (let m = 300; m <= AHEAD; m += 150)
      if (
        sampleTerrain(body, off(d, a, m, R), R).h - h >
        Math.max(40, m * RISE)
      )
        return true;
    return false;
  });
}
/** Why there can be no site at unit direction d (null: there can). first: the one a new player begins at, with a glider. */
export function trouble(body: number, d: Vec3, first = false): string | null {
  const B = BODIES[body];
  const R = B.radius;
  const far = (o: Vec3) => len(sub(d, o)) * R;
  const near = sitesOn(body).find((s) => far(s.up) < APART);
  if (near) return `Too close to ${near.name}`;
  if (body === 0 && cities().some((c) => far(c.dir) < c.r * 1.5 + APRON))
    return "Too close to a city";
  if (body === 0 && towns().some((c) => far(c.dir) < c.r * 1.5 + APRON))
    return "Too close to a town";
  const h = sampleTerrain(body, d, R).h;
  const wet = (x: number) => B.ocean && x < 4;
  if (wet(h - 4)) return "That is in the sea";
  for (const m of [APRON / 2, APRON]) {
    for (let k = 0; k < 8; k++) {
      const x = sampleTerrain(body, off(d, (k * Math.PI) / 4, m, R), R).h;
      if (wet(x)) return "Too close to the water";
      if (Math.abs(x - h) > SLOPE) return "Too steep there";
    }
  }
  if (first && ridgeAhead(body, d))
    return "Mountains would be in a glider's way";
  return null;
}
/** Why the ground at site s can't be levelled for building b, which is (or is going to be) in this list (null: it can). */
export function cantLevel(s: Placed, b: Built, list: Built[]): string | null {
  const B = BODIES[s.body];
  const R = B.radius;
  const L = levelAt(s, R);
  const others = sitesOn(s.body).filter((o) => o.id !== s.id);
  const run = isStrip(b);
  const { strips, lots } = placed({ ...s, built: list });
  /** Is there anything against levelling this plot, with so much round it? */
  const against = (
    q: Strip,
    more: number,
    by: number,
    dig: number,
  ): string | null => {
    const steps = (h: number) => {
      const n = Math.ceil((2 * h) / by);
      return Array.from({ length: n + 1 }, (_, i) => -h + (2 * h * i) / n);
    };
    for (const y of steps(q.hy + more)) {
      for (const z of steps(q.hz + more)) {
        const n = (q.y + y) / L;
        const w = (q.z + z) / L;
        const d = norm(
          fromPad(s, [Math.sqrt(Math.max(0, 1 - n * n - w * w)), n, w]),
        );
        const near = others.find((o) => toLevel(o, d, R) < EASE);
        if (near) return `Too close to ${near.name}`;
        if (
          s.body === 0 &&
          [...cities(), ...townsBy(d)].some(
            (c) => len(sub(d, c.dir)) * R < c.r * 1.5,
          )
        )
          return "Too close to a city";
        const h = natural(s.body, d, R).h;
        if (B.ocean && h < 4)
          return run
            ? "A runway there would run into the water"
            : "Too close to the water";
        if (Math.abs(h - s.ground) > dig)
          return run ? "Too steep there for a runway" : "Too steep there";
      }
    }
    return null;
  };
  if (run) {
    for (const q of strips) {
      if (q.y === b.n && q.z === -b.e) {
        const why = against(q, EASE / 2, 85, DEEP);
        if (why) return why;
      }
    }
  }
  for (const q of lots) {
    const why = against(q, 10, 30, DIG);
    if (why) return why;
  }
  return null;
}
/** What has to be upgraded at a base for kind to stand there (null: nothing). */
export function lacks(kind: BuildingKind, have: Works): string | null {
  const { level, work, core } = buildingOf(kind);
  if (core)
    return level === have.assembly
      ? null
      : "It goes with the level of the base";
  if (level <= have[work ?? "assembly"]) return null;
  return work && work !== "assembly"
    ? level > SHOPS[work].length
      ? "Coming later"
      : "Needs its upgrade"
    : `Needs a ${BASES[level].name.toLowerCase()}`;
}
/** What a base of the first levels is made of: what it stands round, and its strip. */
const MADE: [core: BuildingKind, strip: BuildingKind][] = [
  ["camp", "grass"],
  ["field", "gravel"],
];
/** Places to try for something at a small base, nearest first; its front to the pad. */
function* spots(
  kind: BuildingKind,
): Generator<Pick<Built, "n" | "e" | "turn">> {
  const strip = isRunway({ kind });
  const from = strip ? 100 : 40;
  const to = strip ? 240 : 100;
  const along = strip ? [0, 60, -60, 120, -120] : [0, 24, -24, 48, -48];
  for (let out = from; out <= to; out += strip ? 28 : 12) {
    for (const a of along) {
      // (a strip lies west–east if it can)
      for (const turn of strip ? [1, 3, 0, 2] : [2, 0, 1, 3]) {
        if (Math.hypot(out, a) > OUT - 60) continue;
        yield {
          turn,
          n: turn === 1 ? -out : turn === 3 ? out : a,
          e: turn === 0 ? -out : turn === 2 ? out : a,
        };
      }
    }
  }
}
/**
 * What stands at site s once its base is upgraded this far, where bases are earned: what takes more than that goes, and what a
 * camp or a field station is made of is there, where that of the level before was or else at the best place near the pad.
 * The same list if nothing has to change.
 */
export function atLevel(site: Site, have: Works): Built[] {
  const level = have.assembly;
  const all = site.built ?? [];
  const lost = (b: Built) => !buildingOf(b.kind).core && !!lacks(b.kind, have);
  // (of what is upgraded, a smaller size takes its place)
  const was = all.some(lost)
    ? all.flatMap((b) => {
        const kind = sizesOf(b.kind)
          .filter((k) => !lacks(k, have))
          .pop();
        return !lost(b) ? [b] : kind ? [{ ...b, kind }] : [];
      })
    : all;
  const made = MADE[level];
  const has = padFor(was).level;
  if (has === level || (!made && !was.some((b) => buildingOf(b.kind).core)))
    return was;
  const old = MADE[has];
  const at = (kind?: BuildingKind) => was.find((b) => b.kind === kind);
  const pad = PAD_KINDS[Math.min(level, 2)];
  const out: Built[] = [];
  // (what a bigger pad leaves no room for goes too, and can be put up again)
  for (const b of was)
    if (
      !buildingOf(b.kind).core &&
      b.kind !== old?.[1] &&
      !cantStand(out, b, pad)
    )
      out.push(b);
  if (!made) {
    // the strip stays, if the bigger pad leaves room for it
    const strip = was.find((b) => b.kind === old?.[1]);
    const kept = strip ? [...out, strip] : out;
    return strip &&
      !cantStand(out, strip, padFor(out)) &&
      layOut(kept, padFor(out)).roads.every(Boolean)
      ? kept
      : out;
  }
  const s = placed({
    ...site,
    built: [...out, { id: "", kind: made[0], n: 0, e: 0, turn: 0 }],
  });
  const R = BODIES[s.body].radius;
  const L = levelAt(s, R);
  /** How far the ground is from level under it at most, in steps of 8 m. */
  const uneven = (b: Built) => {
    const [hn, he] = plot(b);
    let most = 0;
    for (let i = -4; i <= 4; i++) {
      for (let j = -1; j <= 1; j++) {
        const [p, q] = hn > he ? [i / 4, j] : [j, i / 4];
        const n = (b.n + hn * p) / L;
        const w = -(b.e + he * q) / L;
        most = Math.max(
          most,
          Math.abs(
            natural(
              s.body,
              norm(fromPad(s, [Math.sqrt(1 - n * n - w * w), n, w])),
              R,
            ).h - s.ground,
          ),
        );
      }
    }
    return Math.round(most / 8);
  };
  const put = (kind: BuildingKind, before: Built | undefined) => {
    const id = before?.id ?? `${kind}0`;
    const fits = (b: Built) =>
      !cantStand(out, b, s.pad) && !cantLevel(s, b, [...out, b]);
    const tries = [...spots(kind)]
      .map((p, i): [number, Built] => {
        const b = { id, kind, ...p };
        // (a strip lies north–south only where it can't lie west–east)
        const strip = isRunway(b);
        return [i + (strip ? 20 * uneven(b) + (b.turn % 2 ? 0 : 1e4) : 0), b];
      })
      .sort((a, b) => a[0] - b[0])
      .map(([, b]) => b);
    const b = [...(before ? [{ ...before, kind }] : []), ...tries].find(fits);
    if (b) out.push(b);
    return !!b;
  };
  // The tent goes up even where the books say it can't: the level of the pad goes by it.
  if (!put(made[0], at(old?.[0])))
    out.push({ id: `${made[0]}0`, kind: made[0], n: 0, e: 40, turn: 2 });
  const strip = at(old?.[1]);
  if (
    strip ||
    (has > level && BODIES[site.body].ocean && !out.some(isRunway))
  ) {
    if (
      !put(made[1], strip) &&
      strip &&
      buildingOf(strip.kind).level <= level &&
      !cantStand(out, strip, s.pad)
    ) {
      out.push(strip);
    }
  } // no room for a longer one: the old one stays
  return layOut(out, s.pad).roads.every(Boolean)
    ? out
    : out.filter(
        (b) =>
          buildingOf(b.kind).core ||
          (buildingOf(b.kind).level < 2 && !buildingOf(b.kind).work),
      );
}
/**
 * Room for a pad at unit direction d, or as near as there is any: a finger on the globe covers kilometres.
 * A string says why there is none.
 */
export function findRoom(
  body: number,
  d: Vec3,
  first = false,
): { dir: Vec3; height: number } | string {
  if (!hasGround(body)) return `${BODIES[body].name} has no ground to build on`;
  const R = BODIES[body].radius;
  const at = (dir: Vec3) => ({
    dir,
    height: sampleTerrain(body, dir, R).h + PAD_RAISE,
  });
  const why = trouble(body, d, first);
  if (!why) return at(d);
  const most = Math.min(12_000, R * 0.05);
  for (let m = 500; m <= most; m += 500) {
    for (let k = 0, n = Math.min(16, 4 + m / 500); k < n; k++) {
      const x = off(d, (k / n) * 2 * Math.PI, m, R);
      if (!trouble(body, x, first)) return at(x);
    }
  }
  return why;
}
/** The map's view down onto a place on a body's ground at time t. */
export function viewOver(body: number, dir: Vec3, t: number) {
  const B = BODIES[body];
  const d = atWorld(B, t, dir);
  const el = Math.asin(d[1]);
  return {
    az: Math.atan2(d[2], d[0]),
    el,
    dist: B.radius * 1.3,
    t: 4,
    ground: true as const,
  };
}
/** Room for a base near the first of these places that has some, or null. skip: how many of those with room are taken already. */
function roomNear(
  skip: number,
  ...places: ({ body: number; dir: Vec3 } | null)[]
): { body: number; at: { dir: Vec3; height: number } } | null {
  for (const p of places) {
    const at = p && findRoom(p.body, norm(p.dir), true);
    if (at && typeof at !== "string" && !skip--) return { body: p.body, at };
  }
  return null;
}
/** Where a first base goes by itself: near a friend's, else on Home island, else outside some town. */
export const firstRoom = (
  friend: { body: number; dir: Vec3 } | null,
  skip: number,
) =>
  roomNear(
    skip,
    friend,
    HOME,
    ...towns()
      .slice(0, 40)
      .map((c) => ({ body: 0, dir: c.dir })),
  );
/** From a plaque, and from every ship on the ground, to the pad of the base it founds, m: the ground there is made level, and what stands by the plaque stays as it is. */
export const WALK = APRON + 100;
/**
 * Where the pad goes of a base founded at unit direction d: the nearest place with room for one that none of `keep` (unit
 * directions) stands near, and of those equally far the most level. A string says why there is none.
 */
export function roomFor(
  body: number,
  d: Vec3,
  keep: Vec3[],
): { dir: Vec3; height: number; far: number } | string {
  if (!hasGround(body)) return `${BODIES[body].name} has no ground to build on`;
  const near = sitesOn(body).find(
    (s) => len(sub(d, s.up)) * BODIES[body].radius < APART,
  );
  if (near) return `Too close to ${near.name}`;
  const R = BODIES[body].radius;
  const h = (x: Vec3) => sampleTerrain(body, x, R).h;
  let why = "";
  for (let m = WALK; m <= 3000; m += 150) {
    let best: { dir: Vec3; height: number; far: number } | null = null;
    let least = Infinity;
    for (let k = 0; k < 16; k++) {
      const x = off(d, (k * Math.PI) / 8, m, R);
      if (keep.some((o) => len(sub(x, o)) * R < WALK - 1)) continue;
      const no = trouble(body, x);
      if (no) {
        why ||= no;
        continue;
      }
      const at = h(x);
      let rough = 0;
      for (let j = 0; j < 8; j++)
        rough = Math.max(
          rough,
          Math.abs(h(off(x, (j * Math.PI) / 4, LEVEL, R)) - at),
        );
      if (rough < least) {
        least = rough;
        best = { dir: x, height: at + PAD_RAISE, far: m };
      }
    }
    if (best) return best;
  }
  return `${why || "No room for a pad"}: nowhere within 3 km will do`;
}
/** Latitude and longitude, as on a map. */
export function latLon(d: Vec3): string {
  const lat = (Math.asin(d[1]) * 180) / Math.PI;
  const lon = (Math.atan2(-d[2], d[0]) * 180) / Math.PI;
  return `${Math.abs(lat).toFixed(1)}° ${lat < 0 ? "S" : "N"}, ${Math.abs(lon).toFixed(1)}° ${lon < 0 ? "W" : "E"}`;
}

/** What the next site on a world is called, unless the player says otherwise. */
export const nextName = (own: Site[], body: number) =>
  `${BODIES[body].name} ${own.filter((s) => s.body === body).length + 1}`;
