import { partDef } from "./catalog";
import type { CEngine, CPart, CPool, CSegment, Compiled, Craft } from "./craft";
import { lightsAt, tapped } from "./feed";
import {
  LEGACY_FUEL,
  PROPELLANTS,
  engineFuel,
  keyOf,
  takes,
  tankFuel,
} from "./propellants";
import { shipRoom } from "./shipFuel";
import { isStandId } from "./standIn";
import type { FlightSave } from "../sim/protocol";

/**
 * The pools of a ship: what the flight keeps one number for. Parts of ships without the mark (marks, by part: Craft.told, or its
 * ShipMark once docked) are as they were: one pool of the old propellant for each stage piece, which their engines burn. With
 * the mark, each kind in a stage piece has its own, and each solid motor: the first of piece i is pool i, further ones come after. Sets the pool
 * of each part and engine (of each mode of an engine), and whether an engine has anything of its kind.
 */
export function makePools(
  marks: boolean[],
  segs: CSegment[],
  parts: CPart[],
  engines: CEngine[],
): CPool[] {
  const told = marks.some(Boolean);
  const pools: CPool[] = segs.map((s, i) => ({
    seg: i,
    fuel: LEGACY_FUEL,
    cap: told ? 0 : s.prop,
  }));
  if (!told) return pools;
  const at = new Map<string, number>(); // by keyOf
  const open = new Set<number>(); // pieces whose first pool nobody has taken yet
  segs.forEach((_, i) => open.add(i));
  const pool = (seg: number, fuel: string, cap: number, part?: number) => {
    const key = keyOf({ seg, fuel, part });
    let i = at.get(key);
    if (i === undefined) {
      if (open.delete(seg)) i = seg;
      else {
        i = pools.length;
        pools.push({ seg, fuel, cap: 0 });
      }
      pools[i].fuel = fuel;
      if (part !== undefined) pools[i].part = part;
      at.set(key, i);
    }
    pools[i].cap += cap;
    return i;
  };
  const liquid = (e: CEngine) =>
    marks[e.part] && partDef(parts[e.part].def).kind !== "solid";
  const fuelsOf = (e: CEngine, m?: number) => {
    const spec = partDef(parts[e.part].def).engine!;
    return engineFuel(spec, spec.modes?.[m ?? e.mode ?? 0]?.id);
  };
  // A tank that names no fuel in a marked ship holds what the engine of its piece, or of what it feeds, burns: not dead weight.
  const burnt = new Map<number, string>();
  for (const e of engines) {
    const f = liquid(e) ? fuelsOf(e) : undefined;
    if (f && !burnt.has(e.seg)) burnt.set(e.seg, f);
  }
  const joined = (seg: number | undefined): string | undefined => {
    for (let s = seg; s !== undefined; s = segs[s].feeds)
      if (burnt.has(s)) return burnt.get(s);
    return undefined;
  };
  parts.forEach((p, i) => {
    const d = partDef(p.def);
    if (d.prop <= 0) return;
    const own = tankFuel(d);
    const fuel = !marks[i]
      ? LEGACY_FUEL
      : own === LEGACY_FUEL
        ? (joined(p.seg) ?? own)
        : own;
    const grain = marks[i] && d.kind === "solid";
    p.pool = pool(p.seg, fuel, d.prop, grain ? i : undefined);
  });
  // Each engine burns from the pool of its kind in its piece, else of the old kind, else a mixture that has it in it.
  const lay = { pools, segments: segs };
  type Slot = Pick<CEngine, "pool" | "share" | "ship" | "starved">;
  const find = (e: CEngine, fuel: string) => {
    const mine = pools.flatMap((q, i) =>
      q.seg === e.seg && q.cap > 0 ? [i] : [],
    );
    return (
      mine.find((i) => pools[i].fuel === fuel) ??
      mine.find((i) => pools[i].fuel === LEGACY_FUEL) ??
      mine.find((i) => takes(pools[i].fuel, fuel) > 0)
    );
  };
  for (const e of engines) {
    const own = parts[e.part].pool;
    if (!marks[e.part]) {
      // (an old ship's engine burns the old propellant of its piece)
      const kind = partDef(parts[e.part].def).kind === "solid";
      e.pool = kind
        ? own
        : (find(e, LEGACY_FUEL) ?? pool(e.seg, LEGACY_FUEL, 0));
      continue;
    }
    e.pool = own;
    if (!liquid(e)) continue;
    const many = e.modes ?? [];
    // What each mode burns: of its stage's pools, or of the whole ship's (and if there is any to be had at all).
    const where = (m: number, at: Partial<Slot>) => {
      const fuel = fuelsOf(e, m);
      Object.assign(at, {
        pool: own,
        share: undefined,
        ship: undefined,
        starved: undefined,
      });
      if (!fuel) return;
      if (PROPELLANTS[fuel]?.flow === "ship") {
        at.ship = fuel; // (the flight takes it off the ship's own)
        if (!shipRoom(parts, fuel)) at.starved = true;
        return;
      }
      const best = find(e, fuel);
      at.pool = best ?? pool(e.seg, fuel, 0);
      if (best !== undefined && takes(pools[best].fuel, fuel) < 1)
        at.share = takes(pools[best].fuel, fuel);
    };
    for (const [m, x] of many.entries()) where(m, x);
    if (!many.length) where(0, e);
    else {
      const cur = many[e.mode ?? 0] ?? many[0];
      Object.assign(e, {
        pool: cur.pool,
        share: cur.share,
        ship: cur.ship,
        starved: cur.starved,
      });
    }
  }
  starve(lay, parts, engines, (e) => marks[e.part]);
  return pools;
}

/**
 * Nothing of its kind in its piece, nor fed to it when it lights (what fed it may be gone by then): the engine, in each of its
 * modes, won't light. Worked out again when a feed is switched (feedSwitch.ts).
 */
export function starve(
  lay: Pick<Compiled, "pools" | "segments">,
  parts: CPart[],
  engines: CEngine[],
  told: (e: CEngine) => boolean,
) {
  for (const e of engines) {
    if (!told(e) || partDef(parts[e.part].def).kind === "solid") continue;
    const spec = partDef(parts[e.part].def).engine!;
    const many = e.modes ?? [];
    (many.length ? many : [e]).forEach(
      (x: Partial<Pick<CEngine, "pool" | "ship" | "starved">>, m) => {
        if (!engineFuel(spec, spec.modes?.[m]?.id) || x.ship) return;
        x.starved = tapped(lay, [{ pool: x.pool ?? e.pool }], lightsAt(e)).some(
          (j) => lay.pools[j].cap > 0,
        )
          ? undefined
          : true;
      },
    );
    if (many.length) e.starved = (many[e.mode ?? 0] ?? many[0]).starved;
  }
}

/** kg in the pools that come after the first of each stage piece (a piece with two kinds in it), of the pieces still on after k events. */
export function extraAt(
  c: Pick<Compiled, "pools" | "segments">,
  prop: readonly number[],
  k: number,
): number {
  let m = 0;
  for (let i = c.segments.length; i < c.pools.length; i++) {
    const d = c.segments[c.pools[i].seg].detach;
    if (d < 0 || d >= k) m += prop[i] ?? 0;
  }
  return m;
}
/** What leaves the pool when an engine burns m kg: all of it, or more when it burns a mixture and throws away what it can't use. */
export const drawn = (e: { share?: number }, m: number) =>
  e.share ? m / e.share : m;
/** What a save says about its pools, to put them where they are now by kind. */
export const keysOf = (c: Pick<Compiled, "pools">) => c.pools.map(keyOf);
type SavedProp = Pick<FlightSave, "prop" | "fuels" | "power">;
/** What a save has in each of these pools, kg: by kind when it says them, else by place (undefined: it says nothing). */
export function savedIn(pools: readonly CPool[], saved: SavedProp) {
  const by = saved.fuels?.length === saved.prop.length ? saved.fuels : null;
  const has = new Map(by?.map((k, i) => [k, saved.prop[i]]));
  return pools.map((x, i): number | undefined =>
    by ? has.get(keyOf(x)) : saved.prop[i],
  );
}
/** The amounts a save has, for these pools: no more than there is room for, and full where it says nothing. */
export const restoredProp = (pools: readonly CPool[], saved: SavedProp) =>
  savedIn(pools, saved).map((kg, i) =>
    Math.min(kg ?? pools[i].cap, pools[i].cap),
  );
/**
 * A save whose pools aren't those the ship has today (one from before a change in how they are laid out), with those it has:
 * as restoredProp. Of a ship with parts missing all that it held stays, at the end what no pool is there for: it is theirs
 * (standIn.ts). Same object if nothing has to change.
 */
export function relaid<S extends SavedProp>(c: Compiled, s: S): S {
  const keys = keysOf(c);
  const same =
    s.prop.length >= keys.length &&
    (!c.told || keys.every((k, i) => k === s.fuels?.[i]));
  if (same) return s;
  const lacks = c.parts.some((p) => isStandId(p.def));
  const more = (lacks ? (s.fuels ?? []) : []).flatMap((k, i) =>
    keys.includes(k) ? [] : [{ k, kg: s.prop[i] ?? 0 }],
  );
  const mine = lacks
    ? savedIn(c.pools, s).map((kg, i) => kg ?? c.pools[i].cap)
    : restoredProp(c.pools, s);
  const out = {
    ...s,
    prop: [...mine, ...more.map((x) => x.kg)],
    fuels: [...keys, ...more.map((x) => x.k)],
  };
  if (s.power) {
    // (what makes propellant or burns it for power names pools by their place: not until it is flown again)
    const { tanks: _, ...load } = s.power.load;
    out.power = { ...s.power, load: { ...load, cells: [] } };
  }
  return out;
}
/** The grain of a motor that pushes a piece away as event k lets it go, or that fires only once it has: not fuel that would be lost with it. */
export function parting(
  c: Pick<Compiled, "pools" | "engines">,
  pool: number,
  k: number,
) {
  const { part } = c.pools[pool];
  if (part === undefined) return false;
  const stage = c.engines.find((e) => e.part === part)?.stage;
  return stage === -1 || stage === k;
}
/** Which parts count their fuel by kind: those of a ship with the mark (Craft.told, or its ShipMark once docked). */
export const marksOf = (c: Craft) =>
  c.parts.map(
    (p) =>
      (p.ship !== undefined && c.ships?.[p.ship]
        ? c.ships[p.ship].told
        : c.told) === true,
  );
/** What Compiled.told and a save say of it. */
export const toldBy = (marks: boolean[]) =>
  marks.some(Boolean) ? { told: true as const } : {};
export const savedKeys = (c: Compiled) => (c.told ? { fuels: keysOf(c) } : {});
