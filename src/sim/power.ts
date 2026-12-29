import { BODIES, bodyPos, childrenOf, sunAt, type Body } from "./bodies";
import { PROPELLANT, RESOURCES, type Work } from "../vessel/resources";
import { kindOk } from "../vessel/propellants";
import { facing, lookFrom, type Panel } from "./aims";
import { Quat, Vec3, add, dot, len, scale, sub } from "./vec";
import { rateSaid, shipMark, type Parts } from "./values";
import { partDef } from "../vessel/catalog";

// Electricity. A ship has one battery (all its parts' together), and what fills and drains it is constant except for
// sunlight, so any stretch of time, a tick or a year, is worked out from where the ship was rather than ticked.

/** What fills and drains a ship's battery. */
export interface PowerLoad {
  use: number; // W
  steady: number; // W, whatever happens (nuclear generators, running engines)
  sun: number; // W in full sunlight at Tellus's distance from the star, whichever way the ship lies
  panels?: Panel[]; // the same, from cells that have to face it
  cells: { seg: number; make: number }[]; // fuel cells: W, from the propellant of that pool (seg: its index, as saved); only as much as is needed
  /** Drills, processors...: what each does when nothing stops it, and the room there is. */
  works?: Work[];
  bins?: Record<string, number>; // kg, by kind of store
  tanks?: { seg: number; cap: number; fuel?: string }[]; // kg, the pools propellant can be made into (seg: the pool's index, as saved; fuel: its kind)
  /** Power by beam (world/beam.ts): m across of all that takes one in, dishes and cells; W it can send, switched on, and the dish it sends with; W it sends on of what it takes. */
  beam?: { takes: number; send?: number; dish?: number; relay?: number };
}
/** W of solar cells to a m² of them: they take a beam as well as they take the sun. */
const CELLS_W_M2 = 180;
/** m across of a round dish as large as so many W of cells. */
export const acrossOf = (cellsW: number) =>
  Math.sqrt((4 / Math.PI) * Math.max(0, cellsW / CELLS_W_M2));
/** Its load with what a beam brings it, W, or with what it sends by one (less than 0). */
export const beamed = (p: PowerLoad, w: number | undefined): PowerLoad =>
  w
    ? {
        ...p,
        steady: p.steady + Math.max(0, w),
        use: p.use + Math.max(0, -w),
      }
    : p;
/** What a ship at a base has besides its own while it shares power there (src/world/grid.ts): its share of all, less its own. So any of these can be below 0. */
export interface Grid {
  cap: number; // Wh
  use: number;
  steady: number;
  sun: number;
  panels?: Panel[];
  /** The base, how many ships share, and the Wh of all their batteries. */
  name: string;
  ships: number;
  all: number;
}
/** Its load with its share of a base's power. */
export const shared = (p: PowerLoad, g: Grid | undefined): PowerLoad =>
  g
    ? {
        ...p,
        use: Math.max(0, p.use + g.use),
        steady: Math.max(0, p.steady + g.steady),
        sun: Math.max(0, p.sun + g.sun),
        ...(g.panels && { panels: [...(p.panels ?? []), ...g.panels] }),
      }
    : p;
/** Where the ship is over the time in question. cycle: s until sun and shadow come round again (Infinity: they don't). */
export interface PowerPath {
  cycle: number;
  at(t: number): { body: Body; r: Vec3; v: Vec3; q: Quat };
  /** Something else that goes by the sun there (what boils off): its mean over the time comes back as PowerRun.seen, so the way is gone over once. */
  look?(at: { r: Vec3; q: Quat }, t: number, light: number): number;
}

/** kg of propellant a fuel cell takes per Wh. */
const CELL_KG = 0.00045;
/** Works leave this much of the battery for the ship itself. */
export const RESERVE = 0.2;
/** Parts that make power from a resource keep the battery this full, and leave the rest to the sun. */
const HALF = 0.5;
/** With works, no step is longer, s: what one digs the next has to be able to use. */
const WORK_STEP = 600;
export type Stopped =
  "power" | "full" | "empty" | "charged" | "heat" | "cold" | null;
/** How much of its own heat a working part loses without radiators. */
const LEAK = 0.2;
/** Steps per round of sun and shadow. */
const STEPS = 192;

/**
 * How far down a battery is, as what has to go: 0 fine, 1 saving (lights, drills and processors off), 2 critical (wheels and
 * electric engines off too), 3 flat (SAS, RCS and probe cores off; control goes last). `was` is the level before: it comes back
 * up only at a higher charge than it left at, so it doesn't flicker. part: charge over capacity.
 */
export type BatteryLevel = 0 | 1 | 2 | 3;
export const SAVING = [0.2, 0.3] as const; // goes under, comes back over
export const CRITICAL = [0.06, 0.12] as const;
export function batteryLevel(
  part: number,
  was: BatteryLevel = 0,
  flat = false,
): BatteryLevel {
  if (flat) return 3;
  const under = (x: readonly [number, number], on: boolean) =>
    part < x[on ? 1 : 0];
  if (under(CRITICAL, was >= 2)) return 2;
  if (under(SAVING, was >= 1)) return 1;
  return 0;
}
/** Tell what changed when the level does: a warning going down (warn), a note coming back up (say). */
export function batteryNews(
  level: BatteryLevel,
  was: BatteryLevel,
  part: number,
  warn: (m: string) => void,
  say: (m: string) => void,
  down: (level: 1 | 2) => void,
) {
  const pct = `${Math.round(part * 100)}%`;
  if (level === was || was === 3 || level === 3) return;
  if (level > was) {
    down(level === 1 ? 1 : 2);
    warn(
      level === 1
        ? `Battery at ${pct}: saving power. Lights, drills and processors are off`
        : `Battery at ${pct}: critical. Reaction wheels and electric engines are off`,
    );
  } else
    say(
      level === 0
        ? "Battery recovered: everything is back on"
        : "Battery recovering: wheels and electric engines are back",
    );
}

/** m over its edge in which a world's shadow goes from full to none: by the depth of its air, 25 km at home. */
export const twilight = (b: Body) =>
  b.atmosphere ? b.atmosphere.top / 4 : 1_000;
/** Sunlight at r (relative to body): 1 in the open at Tellus's distance from the star, 0 in a planet's or moon's shadow. */
export function sunlight(body: Body, r: Vec3, t: number): number {
  const sun = sunAt(body, r, t);
  let lit = sun.strength;
  if (body.star) return lit;
  const at = add(bodyPos(body, t), r);
  const to = scale(sun.to, 1 / sun.far);
  const parent =
    body.parent === null || BODIES[body.parent].star
      ? []
      : [BODIES[body.parent]];
  for (const b of [body, ...parent, ...childrenOf(body)]) {
    const oc = sub(bodyPos(b, t), at);
    const along = dot(oc, to);
    if (along <= 0) continue;
    // Soft at the edge, more so through air.
    const k = (len(sub(oc, scale(to, along))) - b.radius) / twilight(b);
    if (k <= 0) return 0;
    if (k < 1) lit *= k * k * (3 - 2 * k);
  }
  return lit;
}

export interface PowerRun {
  charge: number;
  prop: number[];
  stores: Record<string, number>;
  dry: boolean;
  /** When it came to one of `lines` (it was worked out no further). Null: it didn't. */
  met: number | null;
  /** The mean of the path's `look`. Null: nobody looked. */
  seen: number | null;
  light: number;
  /** W, of `sun` and `panels`. */ solar: number;
  /** As it ended: how hard each work is going (0..1), what holds it back, and the W they take. */
  going: { a: number; why: Stopped }[];
  workUse: number;
  workMake: number;
}
/** The battery (Wh) after the time from t0 to t1, the propellant left, and what the stores hold. lines: Wh, how far down and up it may go, and no further. */
export function runPower(
  p: PowerLoad,
  charge: number,
  cap: number,
  prop: readonly number[],
  t0: number,
  t1: number,
  path: PowerPath,
  stored: Readonly<Record<string, number>> = {},
  lines?: { low: number; high: number },
): PowerRun {
  const left = [...prop];
  const stores: Record<string, number> = { ...stored };
  const works = p.works ?? [];
  const bins = p.bins ?? {};
  const tanks = (p.tanks ?? []).filter((x) => x.seg < prop.length);
  const cells = p.cells.filter((c) => c.seg < prop.length); // a load may name segments of the ship it was cut from
  let going: PowerRun["going"] = works.map(() => ({ a: 0, why: null }));
  let workUse = 0;
  let workMake = 0;
  const room = (store: string) =>
    Math.max(
      0,
      (bins[store] ?? 0) -
        Object.entries(stores).reduce(
          (m, [id, kg]) => m + (RESOURCES.get(id)?.store === store ? kg : 0),
          0,
        ),
    );
  /** The tanks that take what a recipe names: any, or one kind (and the old propellant, which is every kind). null: it is no propellant. */
  const taking = (id: string) =>
    id === PROPELLANT
      ? tanks
      : kindOk(id, (k) => tanks.some((x) => x.fuel === k))
        ? tanks.filter((x) => !x.fuel || x.fuel === id || x.fuel === PROPELLANT)
        : null;
  const tankRoom = (of: typeof tanks) =>
    of.reduce((m, x) => m + Math.max(0, x.cap - left[x.seg]), 0);
  /** What generators burn is left for them, four hours' worth (a fifth of the store at most): a base that used it all by day would stop for the night. */
  const keep: Record<string, number> = {};
  for (const w of works) {
    if (w.power < 0) {
      for (const [id, rate] of Object.entries(w.rates)) {
        if (rate < 0) {
          keep[id] = Math.min(
            (keep[id] ?? 0) - rate * 4,
            0.2 * (bins[RESOURCES.get(id)?.store ?? ""] ?? 0),
          );
        }
      }
    }
  }
  // Heat isn't kept: what is made has to go at once. cool: W, the most that can; pump: the W each W of it takes.
  let cool = 0;
  let pump = 0;
  for (const w of works) {
    if ((w.heat ?? 0) < 0) {
      cool -= w.heat!;
      pump += w.power;
    }
  }
  pump = cool > 0 ? pump / cool : 0;
  /** Let the works do what they can in h hours with `spare` Wh. Over and over, as each makes room or stock for the others. Returns the Wh used. */
  const labour = (h: number, spare: number, want: number) => {
    const had = spare;
    let made = 0;
    let used = 0;
    let hot = 0;
    going = works.map(() => ({ a: 0, why: null }));
    for (let pass = 0; pass < 7; pass++) {
      let moved = 0;
      works.forEach((w, i) => {
        const g = going[i];
        const heat = w.heat ?? 0;
        const own = heat > 0 && g.a < LEAK - 1e-9;
        const power = own ? w.power : w.power + pump * Math.max(0, heat); // the first fifth it loses by itself: no pumps
        if (heat < 0) return;
        let a = (own ? LEAK : 1) - g.a;
        if (a < 1e-6) {
          g.why = null;
          return;
        }
        g.why = null;
        const cut = (most: number, why: Stopped) => {
          if (most < a) {
            a = Math.max(0, most);
            g.why = why;
          }
        };
        if (heat > 0 && !own)
          cut(w.power < 0 && power >= 0 ? 0 : (cool - hot) / heat, "heat");
        if (power > 0) cut(spare / (power * h), "power");
        else if (power < 0)
          cut(Math.max(0, want + used - made) / (-power * h), "charged");
        const net: Record<string, number> = {};
        for (const [id, rate] of Object.entries(w.rates)) {
          const to = taking(id);
          if (to) {
            if (rate > 0) cut(tankRoom(to) / (rate * h), "full");
            else if (rate < 0)
              cut(
                to.reduce((m, x) => m + left[x.seg], 0) / (-rate * h),
                "empty",
              );
            continue;
          }
          if (rate < 0)
            cut(
              ((stores[id] ?? 0) - (w.power < 0 ? 0 : (keep[id] ?? 0))) /
                (-rate * h),
              "empty",
            );
          if (rate > 0 && w.spill?.includes(id)) continue;
          const s = RESOURCES.get(id)?.store ?? "";
          net[s] = (net[s] ?? 0) + rate;
        }
        for (const [s, rate] of Object.entries(net))
          if (rate > 0) cut(room(s) / (rate * h), "full");
        if (a < 1e-9) return;
        for (const [id, rate] of Object.entries(w.rates).sort(
          ([x], [y]) => +!!w.spill?.includes(x) - +!!w.spill?.includes(y),
        )) {
          // what may be thrown out gets the room that is left
          const to = taking(id);
          if (!to) {
            let kg = rate * h * a;
            if (kg > 0 && w.spill?.includes(id))
              kg = Math.min(kg, room(RESOURCES.get(id)?.store ?? ""));
            stores[id] = Math.max(0, (stores[id] ?? 0) + kg);
            continue;
          }
          let kg = rate * h * a;
          if (kg < 0) {
            const all = to.reduce((m, x) => m + left[x.seg], 0);
            const k = all > 0 ? Math.max(0, 1 + kg / all) : 0;
            for (const x of to) left[x.seg] *= k;
            continue;
          }
          for (const x of to) {
            const put = Math.min(kg, Math.max(0, x.cap - left[x.seg]));
            left[x.seg] += put;
            kg -= put;
          }
        }
        if (power < 0) made -= power * h * a;
        else used += power * h * a;
        spare -= power * h * a;
        if (!own) hot += heat * a;
        g.a += a;
        moved += a;
      });
      if (moved < 1e-6) break;
    }
    works.forEach((w, i) => {
      if ((w.heat ?? 0) < 0)
        going[i] = {
          a: Math.max(0, Math.min(1, hot / cool)),
          why: hot > 0 ? null : "cold",
        };
    });
    workUse = used / h;
    workMake = made / h;
    return had - spare;
  };
  const lit = p.sun > 0 || !!p.panels?.length;
  let t = t0;
  let light = 0;
  let solar = 0;
  let dry = false;
  let lo = charge;
  let hi = charge;
  let met: number | null = null;
  let seen = 0; // (× s)
  const step = (dt: number) => {
    const h = dt / 3600;
    if (lit) {
      const { body, r, v, q } = path.at(t + dt / 2);
      light = sunlight(body, r, t + dt / 2);
      if (path.look) seen += dt * path.look({ r, q }, t + dt / 2, light);
      const look = lookFrom({ body, r, v, t: t + dt / 2 }, q);
      solar =
        light > 0
          ? light *
            Math.max(
              0,
              (p.panels ?? []).reduce(
                (w, x) => w + x.make * facing(x, look),
                p.sun,
              ),
            )
          : 0;
    }
    let net = p.steady + solar - p.use;
    if (works.length) {
      net -=
        labour(
          h,
          Math.max(0, charge - RESERVE * cap + net * h),
          HALF * cap - charge - net * h,
        ) / h;
    }
    for (const c of cells) {
      const w = Math.min(
        c.make,
        Math.max(0, ((works.length ? RESERVE : 1) * cap - charge) / h - net),
        left[c.seg] / CELL_KG / h,
      );
      if (w <= 0) continue;
      left[c.seg] = Math.max(0, left[c.seg] - w * h * CELL_KG);
      net += w;
    }
    const to = charge + net * h;
    dry = to <= 0 && net < 0;
    if (lines) {
      const line = to < lines.low ? lines.low : lines.high;
      if (to < lines.low || to > line)
        met =
          t + dt * Math.max(0, Math.min(1, (line - charge) / (to - charge)));
    }
    charge = Math.max(0, Math.min(cap, to));
    lo = Math.min(lo, charge);
    hi = Math.max(hi, charge);
    t += dt;
  };
  const run = (span: number, most: number) => {
    const size = Math.min(
      lit ? (isFinite(path.cycle) ? path.cycle / STEPS : 600) : span,
      works.length ? WORK_STEP : Infinity,
    );
    const n = Math.max(1, Math.min(most, Math.ceil(span / size - 1e-9)));
    for (let i = 0; i < n && met === null; i++) step(span / n);
  };
  // Round after round alike: work one out, and jump as many as it holds for (until the battery is full or empty, or a tank is).
  const cycle = lit ? path.cycle : works.length ? 6 * 3600 : Infinity;
  const full = Math.max(STEPS, works.length ? Math.ceil(cycle / WORK_STEP) : 0);
  if (isFinite(cycle)) {
    for (let i = 0; i < 100 && t1 - t > 2 * cycle; i++) {
      const c0 = charge;
      const seen0 = seen;
      const was = [...left];
      const held = { ...stores };
      lo = hi = charge;
      run(cycle, full);
      if (met !== null) break;
      const d = charge - c0;
      // Not too far at once: the shadow shifts as the planet goes round its star.
      let k = Math.floor(
        Math.min(t1 - t, Math.max(5 * 86400, (t1 - t0) / 60)) / cycle,
      );
      if (Math.abs(d) > 1e-9 * cap)
        k = Math.min(
          k,
          Math.floor(
            d > 0
              ? (Math.min(cap, lines?.high ?? cap) - hi) / d
              : (lo - Math.max(0, lines?.low ?? 0)) / -d,
          ),
        );
      left.forEach((x, j) => {
        if (was[j] > x) k = Math.min(k, Math.floor(x / (was[j] - x)));
      });
      for (const x of tanks) {
        const up = left[x.seg] - was[x.seg];
        if (up > 1e-9) k = Math.min(k, Math.floor((x.cap - left[x.seg]) / up));
      }
      const more: Record<string, number> = {};
      for (const [id, kg] of Object.entries(stores)) {
        const d = kg - (held[id] ?? 0);
        const s = RESOURCES.get(id)?.store ?? "";
        more[s] = (more[s] ?? 0) + d;
        if (d < -1e-9) k = Math.min(k, Math.floor(kg / -d));
      }
      for (const [s, d] of Object.entries(more))
        if (d > 1e-9) k = Math.min(k, Math.floor(room(s) / d));
      if (k <= 0) continue;
      charge += k * d;
      seen += k * (seen - seen0);
      t += k * cycle;
      for (const id of Object.keys(stores))
        stores[id] = Math.max(
          0,
          stores[id] + k * (stores[id] - (held[id] ?? 0)),
        );
      left.forEach((x, j) => {
        left[j] = Math.max(0, x - k * (was[j] - x));
      });
    }
  }
  if (t1 > t && met === null) run(t1 - t, 2 * full);
  return {
    charge,
    prop: left,
    stores,
    dry,
    met,
    seen: lit && path.look ? seen / (t1 - t0) : null,
    light,
    solar,
    going,
    workUse,
    workMake,
  };
}

export type RateOf = "power" | "drain" | "make";
/**
 * A mod's `partRate` for part i (no part: what is said of all): the narrowest said of its place, its id, its kind, then
 * all. Keys are "what|whose", with no what for all three. own: only what was said of this `what` by name.
 */
export function partRate(what: RateOf, parts?: Parts, i?: number, own = false) {
  const def = parts && i !== undefined ? parts[i].def : null;
  for (const who of def === null
    ? [""]
    : [`#${i}/${shipMark(parts!)}`, def, partDef(def).kind, ""]) {
    const v =
      rateSaid(`${what}|${who}`) ?? (own ? undefined : rateSaid(`|${who}`));
    if (v !== undefined) return v;
  }
  return 1;
}
