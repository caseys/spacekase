/**
 * Rising air: over ground that the sun warms, a column of it goes up to where the clouds begin, for some fifteen minutes,
 * and then another does nearby. Like the weather (weather.ts) it is one function of the world's clock and the place: every
 * player has the same, the sim that flies in it and the page that draws a cloud on top of it (render/thermalClouds.ts), and
 * none of it is kept. The air doesn't blow anywhere here, so they stay where they rose.
 */
import { climateAt } from "../terrain/climate";
import { noise3, sampleTerrain, smooth } from "../terrain/height";
import { sitesBy } from "../terrain/sites";
import { atWorld } from "./axis";
import { TELLUS, sunAt, type Body } from "./bodies";
import { snowLying } from "./season";
import { add, dot, norm, scale, sub, type Vec3 } from "./vec";
import { skies } from "./weather";

export interface RisingAir {
  /** Its middle: planet-fixed, unit. */ d: Vec3;
  /** m/s up in the middle of it, at its best height. */ lift: number;
  /** m from there to where it is a third as strong. */ wide: number;
  /** m over the sea: the ground under it, and where it ends. */ from: number;
  top: number;
  /** 0 to 1 it builds up, on to 2 it dies. */ life: number;
  /** 0..1, to tell one from another by. */ seed: number;
}
/** None at all: a lesson that wants still air. (The page's and the sim's are two of these: simLink.ts calmAir.) */
export const still = { on: false };

const CELL = 3_300; // m: one place for it in each square of that size
const LIFE = 1_100; // s
const TOP = 1_500; // m: the foot of the clouds (render/sky.ts)
const MOST = 6.5; // m/s (the club's glider sinks at 1.4 straight ahead, 2 in a turn tight enough to stay in one)
/** By a runway there is always one on a fair day: so far from its middle, m along it and across. */
const HOUSE = [650, 800] as const;

const dice = (a: number, b: number, c: number, k: number) => {
  let h =
    Math.imul(a, 0x27d4eb2d) ^
    Math.imul(b, 0x165667b1) ^
    Math.imul(c, 0x1b873593) ^
    Math.imul(k, 0x2545f491);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
};

/** How well the ground there warms the air, 0 to about 1.2, and how high it is, m. Always the same for a place. */
function warms(b: Body, d: Vec3): [number, number] {
  const h = sampleTerrain(b.id, d, b.radius).h;
  if (h <= 1) return [0, 0];
  const { T, dry } = climateAt(b.id, d[0], d[1], d[2], h);
  const k = b.radius / 5_000; // (woods and fields, by patches)
  const fields = smooth(-0.35, 0.35, noise3(d[0] * k, d[1] * k, d[2] * k));
  return [
    smooth(-2, 14, T) *
      (0.55 + 0.45 * fields + 0.25 * dry) *
      (1 - smooth(500, 1_100, h)), // (little room left under the clouds)
    h,
  ];
}
/** And how well the sky lets it, 0..1. */
function sunny(b: Body, d: Vec3, t: number) {
  // It takes the ground a while: the best of it is after noon.
  const late = t - 0.04 * Math.abs(b.rotationPeriod);
  const r = scale(atWorld(b, late, d), b.radius);
  const sun = dot(norm(sunAt(b, r, late).to), norm(r));
  if (sun < 0.1) return 0;
  const { front } = skies(t, b, d, 0);
  return (
    smooth(0.1, 0.62, sun) *
    (1 - smooth(0.05, 0.4, front)) *
    (1 - snowLying(t, b.name, d[1]))
  );
}

/** What doesn't change about the one in a place while it lives. key: its place and which one there it is. */
const known = new Map<
  string,
  Omit<RisingAir, "life" | "lift"> & { by: number }
>();
function one(
  b: Body,
  key: string,
  n: [number, number, number],
  luck: number,
  /** m */ wide: number,
  at: () => Vec3,
) {
  let k = known.get(key);
  if (!k) {
    if (known.size > 600) known.clear();
    const d = at();
    const [by, from] = warms(b, d);
    k = {
      d,
      from,
      by: by * luck,
      wide,
      top: TOP + 60,
      seed: dice(...n, 5),
    };
    known.set(key, k);
  }
  return k;
}
/** All there is within so many m of a place (planet-fixed, unit). */
export function risingBy(b: Body, d: Vec3, t: number, reach: number) {
  const out: RisingAir[] = [];
  if (still.on || b.id !== TELLUS.id) return out;
  const put = (
    key: string,
    i: number,
    j: number,
    luck: (n: [number, number, number]) => number,
    at: (n: [number, number, number]) => Vec3,
    phase = dice(i, j, 0, 1),
    wide?: number,
  ) => {
    const clock = t / LIFE + phase;
    const n: [number, number, number] = [i, j, Math.floor(clock)];
    const u = clock - n[2];
    const good = luck(n);
    if (good <= 0) return;
    const { by, ...k } = one(
      b,
      `${key} ${n.join()}`,
      n,
      good,
      wide ?? 310 + 150 * dice(...n, 4),
      () => at(n),
    );
    if (by < 0.3 || dot(k.d, d) < Math.cos(reach / b.radius)) return;
    const strong = by * sunny(b, k.d, t);
    if (strong < 0.25) return;
    out.push({
      ...k,
      lift:
        Math.min(MOST, 1.2 + 6 * strong) *
        smooth(0, 0.16, u) *
        (1 - smooth(0.72, 0.95, u)),
      life: u < 0.25 ? u / 0.25 : u < 0.72 ? 1 : 1 + (u - 0.72) / 0.28,
    });
  };
  const wide = reach / b.radius;
  const step = CELL / b.radius;
  const la = Math.asin(Math.max(-1, Math.min(1, d[1])));
  const lo = Math.atan2(d[2], d[0]);
  for (let i = Math.floor((la - wide) / step); i <= (la + wide) / step; i++) {
    const across = Math.cos((i + 0.5) * step);
    if (across < 0.05) continue;
    const many = Math.max(1, Math.round((2 * Math.PI * across) / step));
    const each = (2 * Math.PI) / many;
    const far = Math.min(Math.PI, wide / across);
    for (let j = Math.floor((lo - far) / each); j <= (lo + far) / each; j++) {
      const own = ((j % many) + many) % many;
      put(
        "at",
        i,
        own,
        (n) => 0.35 + 0.9 * dice(...n, 2) - 0.25 * dice(...n, 3),
        (n) => {
          const y = (i + 0.15 + 0.7 * dice(...n, 6)) * step;
          const x = (own + 0.15 + 0.7 * dice(...n, 7)) * each;
          return [
            Math.cos(y) * Math.cos(x),
            Math.sin(y),
            Math.cos(y) * Math.sin(x),
          ];
        },
      );
    }
  }
  // Two by turns at each runway, half a life apart. (As the clock starts one is young and the other near its end.)
  for (const s of sitesBy(b.id, d)) {
    const q = s.strips.at(0);
    if (!q) continue;
    const long = q.hy > q.hz;
    for (const side of [1, -1]) {
      const on: Vec3 = add(
        scale(s.up, b.radius),
        add(
          scale(s.north, q.y + (long ? HOUSE[0] : HOUSE[1]) * side),
          scale(s.z, q.z + (long ? HOUSE[1] : HOUSE[0])),
        ),
      );
      const c = Math.round(s.up[0] * 1e6);
      const e = Math.round(s.up[2] * 1e6);
      put(
        `by ${s.id}`,
        c,
        e + side,
        () => 1.15,
        () => norm(on),
        0.45 - side / 4,
        460, // (a good one, for whoever is new to it)
      );
    }
  }
  return out;
}
/** m/s the air of one goes up at a place (planet-fixed, m from the middle): round it, it sinks a little. */
export function liftOf(a: RisingAir, p: Vec3, radius: number) {
  const r = Math.hypot(...p);
  const h = r - radius;
  if (h <= a.from || h >= a.top + 150) return 0;
  const off = Math.hypot(...sub(scale(p, 1 / r), a.d)) * r;
  if (off > a.wide * 4) return 0;
  const x = off / a.wide;
  const high =
    smooth(0, 220, h - a.from) * (1 - smooth(a.top - 260, a.top + 150, h));
  return (
    a.lift *
    high *
    (Math.exp(-x * x) - 0.2 * Math.exp(-(((x - 1.9) / 0.7) ** 2)))
  );
}

const NEAR = 2_500; // m
/** The air one ship flies in: what is near is looked up now and then, and how fast it goes up there at any time. */
export class Rising {
  private near: RisingAir[] = [];
  private at: Vec3 = [0, 0, 0];
  private t = NaN;
  private body = -1;
  private on = false;
  /** m/s up, at p (planet-fixed, m from the middle). */
  up(b: Body, p: Vec3, t: number) {
    const r = Math.hypot(...p);
    if (b.id !== TELLUS.id || r - b.radius > TOP + 300) return 0;
    if (
      !(Math.abs(t - this.t) < 4) ||
      b.id !== this.body ||
      still.on !== this.on ||
      Math.hypot(...sub(p, this.at)) > 600
    ) {
      this.near = risingBy(b, scale(p, 1 / r), t, NEAR);
      this.at = p;
      this.t = t;
      this.body = b.id;
      this.on = still.on;
    }
    return this.near.reduce((s, a) => s + liftOf(a, p, b.radius), 0);
  }
}
