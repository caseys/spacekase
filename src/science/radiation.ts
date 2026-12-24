import { WIDER } from "../config";
import { BODIES, bodyPos, density, sunAt, type Body } from "../sim/bodies";
import { difficulty } from "../sim/difficulty";
import { holeRates } from "../sim/nearHole";
import { dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { atWorld } from "../sim/axis";

/**
 * Radiation anywhere, at any time: belts held by worlds with a magnetic field, the star, and deep space. A formula, so it
 * is the same for everybody and at any time warp. Plain functions, known to the page and to the simulation.
 * Rates are in % of what somebody can take before they must go home to rest, a day (6 h), in the open.
 */
export interface Belt {
  name: string;
  /** The shell it is thickest on (in radii, over the magnetic equator), how far it spreads (natural log), and its rate there. */ at: number;
  spread: number;
  peak: number;
}
/** tilt: of its magnetic poles from its own (rad), toward `lon`. off: how far its middle is from the world's, radii. reach: how far out it fends things off, radii. */
export interface Field {
  tilt: number;
  lon: number;
  off: number;
  reach: number;
  belts: Belt[];
}
export const FIELDS: Record<string, Field> = {
  Tellus: {
    tilt: 0.18,
    lon: 1.2,
    off: 0,
    reach: 10,
    belts: [
      { name: "inner belt", at: 2, spread: 0.19, peak: 60 },
      { name: "outer belt", at: 4.4, spread: 0.2, peak: 25 },
    ],
  },
  Magnus: {
    tilt: 0.17,
    lon: 3.5,
    off: 0,
    reach: 60,
    belts: [
      { name: "inner belt", at: 2.5, spread: 0.45, peak: 2500 },
      // (where it was among the moons, whose months are kept: they are nearer in radii than the planet grew)
      {
        name: "plasma ring",
        at: 13 / Math.cbrt(WIDER),
        spread: 0.5,
        peak: 170,
      },
    ],
  },
  Thalassa: {
    tilt: 0.1,
    lon: 0.4,
    off: 0,
    reach: 5,
    belts: [{ name: "belt", at: 2.3, spread: 0.2, peak: 15 }],
  },
  Rime: {
    tilt: 1.0,
    lon: 2.2,
    off: 0.28,
    reach: 18,
    belts: [{ name: "belt", at: 2.6, spread: 0.24, peak: 45 }],
  },
};
/** Deep space's own, and the quiet star's at Tellus's distance. */
const DEEP = 0.15;
const STAR = 0.06;

/** Its magnetic north, and the middle of its field, from the world's middle (world axes). */
export function poleOf(b: Body, f: Field, t: number): { up: Vec3; mid: Vec3 } {
  const up = atWorld(b, t, [
    Math.sin(f.tilt) * Math.cos(f.lon),
    Math.cos(f.tilt),
    -Math.sin(f.tilt) * Math.sin(f.lon),
  ]);
  return { up, mid: scale(up, f.off * b.radius) };
}
/** Which magnetic shell a place is on (radii it reaches over the equator), and the sine of its magnetic latitude. */
export function shellAt(
  b: Body,
  f: Field,
  r: Vec3,
  t: number,
): { L: number; s: number } {
  const { up, mid } = poleOf(b, f, t);
  const p = sub(r, mid);
  const l = len(p) || 1;
  const s = dot(p, up) / l;
  return { L: l / b.radius / Math.max(1e-3, 1 - s * s), s };
}
export const onShell = (x: Belt, L: number) =>
  Math.exp(-((Math.log(L / x.at) / x.spread) ** 2));
/** Away from the magnetic equator there is less of it. */
export const offEquator = (s: number) => Math.exp(-((s / 0.62) ** 2));
export const beltRate = (f: Field, L: number, s: number) =>
  f.belts.reduce((n, x) => n + x.peak * onShell(x, L), 0) * offEquator(s);

/** belt: from all round. star: from `sun` (unit, world axes). deep: from all round, and hard to stop. */
export interface Rates {
  belt: number;
  star: number;
  deep: number;
  sun: Vec3;
  /** The belt it mostly is, if it is one. */ in: {
    body: number;
    name: string;
  } | null;
}
export function ratesAt(body: number, r: Vec3, t: number): Rates {
  const B = BODIES[body];
  const alt = len(r) - B.radius;
  const up = norm(r);
  let belt = 0;
  let deep = 1;
  let star = 1;
  let inside: Rates["in"] = null;
  let most = 0;
  // The world here, and those it goes round: a moon may be deep in its planet's belts, and fend some of that off itself.
  for (let b: Body | null = B, at = r; b && !b.star;) {
    const f = FIELDS[b.name];
    if (f) {
      const { L, s } = shellAt(b, f, at, t);
      const here = beltRate(f, L, s);
      belt += here;
      if (here > most) {
        most = here;
        const x = f.belts.reduce((a, c) =>
          c.peak * onShell(c, L) > a.peak * onShell(a, L) ? c : a,
        );
        inside = { body: b.id, name: x.name };
      }
      if (len(at) < f.reach * b.radius) {
        deep *= 0.6;
        star *= 0.3;
      }
    }
    if (b.parent === null) break;
    const p: Body = BODIES[b.parent];
    if (f && !p.star && len(at) < f.reach * b.radius) {
      // its own field turns its planet's belts aside
      const more =
        ratesFrom(p, sub(at, sub(bodyPos(p, t), bodyPos(b, t))), t) * 0.1;
      belt += more;
      break;
    }
    at = sub(at, sub(bodyPos(p, t), bodyPos(b, t)));
    b = p;
  }
  if (B.hole) {
    const { gas, jet } = holeRates(B, r);
    belt = gas + jet;
    inside = { body: B.id, name: jet > gas ? "jet" : "hot gas" };
  }
  const s = sunAt(B, r, t);
  const sun = scale(s.to, 1 / s.far);
  star *= STAR * s.strength;
  deep *= DEEP;
  // The ground hides part of the sky, and the star at night. Air stops it all, if there is enough.
  if (!B.star) {
    const k = Math.min(1, B.radius / len(r));
    const hidden = (1 - Math.sqrt(1 - k * k)) / 2;
    const air =
      B.atmosphere && alt < B.atmosphere.top
        ? Math.exp(
            (-density(B, Math.max(0, alt)) * B.atmosphere.scaleHeight) / 1500,
          )
        : 1;
    const down = dot(up, sun);
    if (down < 0 && Math.sqrt(1 - down * down) * len(r) < B.radius) star = 0;
    belt *= (1 - hidden) * air;
    deep *= (1 - hidden) * air;
    star *= air;
  }
  return { belt, star, deep, sun, in: belt > 0.5 ? inside : null };
}
function ratesFrom(p: Body, at: Vec3, t: number): number {
  const f = FIELDS[p.name];
  if (!f) return 0;
  const { L, s } = shellAt(p, f, at, t);
  return beltRate(f, L, s);
}
export const inTheOpen = (x: Rates) => x.belt + x.star + x.deep;

// ---- Doses ---------------------------------------------------------------------------------------------------------
/** % a day that wears off at home. */
export const HEALING = 4;
/** % a day that wears off anywhere else, slowly, for anybody who has not hit the limit (those have to go home to rest). */
export const FADING = 1;
/**
 * Radiation cream, SPF 500: put on in the crew tab before launch, it takes this share off what reaches that person, for CREAM_DAYS
 * of flying (counted from the first dose after it was put on). Then it is gone, and so is the smell of coconut.
 */
export const CREAM_CUT = 0.4;
export const CREAM_DAYS = 3;
/** % from which somebody is queasy, ill, and has to go home to rest (until below RESTED). */
export const QUEASY = 50;
export const ILL = 75;
export const SPENT = 100;
/** How much somebody glows green from what they have taken, 0 to 1: grows with it to a most at SPENT, shrinks as it wears off, gone with it. */
export const glowOf = (dose: number) =>
  dose < 0.2 ? 0 : Math.sqrt(Math.min(1, dose / SPENT));
export const RESTED = 50;
export const stageOf = (dose: number) =>
  dose >= SPENT ? 3 : dose >= ILL ? 2 : dose >= QUEASY ? 1 : 0;
export const STAGES = ["Well", "Queasy", "Ill", "Has to go home"] as const;
// (nobody is sent home on Easy)
Object.defineProperty(STAGES, 3, {
  get: () => (difficulty().costs ? "Has to go home" : "Very ill"),
});
/** The level somebody works at with that dose. */
export const fit = (level: number, dose: number) => {
  const s = difficulty().costs ? stageOf(dose) : 0;
  return s === 3 ? 1 : Math.max(1, level - s);
};
export const perDay = (x: number) =>
  x < 0.095 ? "0" : x < 10 ? x.toFixed(1) : String(Math.round(x));
