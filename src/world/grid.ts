import type { Panel } from "../sim/aims";
import { sunAt, BODIES } from "../sim/bodies";
import { conj, norm, qRotate, qmul, type Quat, type Vec3 } from "../sim/vec";
import { REVIVES } from "../sim/limits";
import { kindOk } from "../vessel/propellants";
import { PROPELLANT, type Work } from "../vessel/resources";
import { MATERIAL } from "./stock";
import type { Grid } from "../sim/power";
import type { FlightSave } from "../sim/protocol";
import { layOut, type Built } from "../terrain/base";
import { CELL, OUT } from "../terrain/ground";

/**
 * The power of a base: all that stands by its pad is one battery and one lot of panels. Nothing is run from here. What they have
 * together is dealt out again whenever something comes, goes or changes, each ship getting the share its drills and lamps
 * ask for, and from then on it runs on that share by itself. So a ship can still be worked out from where it was, a year on,
 * and no watt is counted twice. What a ship's own parts are stays as it was (`power.load`, `power.cap`): `power.grid` is the
 * difference.
 */

/** What its buildings add (terrain/base.ts, `power`). */
interface Works {
  sun: number;
  steady: number;
  store: number;
  /** W its buildings take of the ships' own, where theirs falls short (world/colony.ts, `draws`). */
  use?: number;
}
export type Powered = FlightSave & {
  power: NonNullable<FlightSave["power"]>;
};
export const canShare = (s: FlightSave): s is Powered =>
  s.mode === "landed" &&
  !!s.power &&
  !!s.qpf &&
  !!s.pf &&
  !s.dock &&
  !s.pad?.held;

/** W its reactors and generators could make now, with what they burn and what cools them. */
function spare(s: Powered) {
  const works = s.power.load.works ?? [];
  const cool = works.reduce((m, w) => m + Math.max(0, -(w.heat ?? 0)), 0);
  const heat = works.reduce((m, w) => m + Math.max(0, w.heat ?? 0), 0);
  const fed = (id: string) =>
    s.stores && id in s.stores ? s.stores[id] > 0 : s.prop.some((x) => x > 0);
  return (
    Math.min(1, heat > 0 ? Math.max(0.2, cool / heat) : 1) *
    works.reduce(
      (m, w) =>
        w.power < 0 &&
        Object.entries(w.rates).every(([id, r]) => r >= 0 || fed(id))
          ? m - w.power
          : m,
      0,
    )
  );
}
const asked = (s: Powered) =>
  s.power.load.use +
  (s.power.load.works ?? []).reduce((m, w) => m + Math.max(0, w.power), 0);
const turned = (p: Panel, q: Quat, make: number): Panel => {
  const to = (v: Vec3) =>
    qRotate(q, v).map((x) => Math.round(x * 1e3) / 1e3 + 0) as Vec3;
  return {
    make,
    face: to(p.face),
    ...(p.turns && {
      turns: p.turns.map((x) => ({
        ...x,
        axis: to(x.axis),
        face: to(x.face),
      })),
    }),
  };
};

/** W a ship could make of its own, with the sun at this share of overhead. */
const gives = (s: Powered, sun: number) =>
  s.power.load.steady +
  spare(s) +
  sun *
    (s.power.load.sun +
      (s.power.load.panels ?? []).reduce((n, p) => n + p.make, 0));

/** W it makes over what its own things ask, the sun at this share of overhead: less than 0, it lacks that. */
export const over = (s: Powered, sun: number) => gives(s, sun) - asked(s);

/** A ship is on a base's cables within this many m of its pad, a building or a road; the pad itself counts as this far across. */
const PLUG = 30;
const PAD = 60;
/** Whether what stands n m north and e m east of the pad's middle is on the cables of what is built there: the roads carry them. */
export function plugged(
  built: readonly Built[] | undefined,
  n: number,
  e: number,
) {
  if (Math.hypot(n, e) < PAD / 2 + PLUG) return true;
  if (!built?.length || Math.max(Math.abs(n), Math.abs(e)) > OUT + PAD)
    return false;
  const lay = layOut([...built]);
  const k = Math.ceil(PLUG / CELL);
  const [i0, j0] = [Math.round(n / CELL), Math.round(e / CELL)];
  for (let i = -k; i <= k; i++)
    for (let j = -k; j <= k; j++)
      if (Math.hypot(i, j) <= k && lay.covers(i0 + i, j0 + j)) return true;
  return false;
}

/** How well ships' own works are fed, 0 to 1: by their own power and what is left of the base's. */
export function fed(ships: readonly Powered[], sun: number, base: number) {
  const want = ships.reduce((m, s) => m + asked(s), 0);
  const have = ships.reduce((m, s) => m + gives(s, sun), base);
  return want > 0 ? Math.max(0, Math.min(1, have / want)) : 1;
}

/** A work of a ship that works for a base has what goes to the base, and what that takes in, out of its rates: the rates it had are kept here. It draws its power as before, so no watt is counted twice, and the tanks neither gain nor lose by it, so no kilogram is. The sim makes the load anew from the parts whenever the ship is flown. */
type Lent = Work & { lent?: Record<string, number> };
export const lends = (works: readonly Work[] | undefined) =>
  !!works?.some((w: Lent) => w.lent);

/** A ship's works as they are with its material (and propellant, where a depot takes it) going to a base, and the kg an hour that does. A converter counts only as far as drills aboard feed it: what is in the ship's own bins stays its own. */
export function lend(
  works: readonly Work[],
  material: boolean,
  propellant: boolean,
) {
  const own = works.map(({ lent, ...w }: Lent): Work =>
    lent ? { ...w, rates: lent } : w,
  );
  const goes = (id: string, r: number) =>
    r > 0 &&
    ((material && id === MATERIAL) ||
      (propellant && (id === PROPELLANT || kindOk(id, () => true))));
  const makers = own.filter(
    (w) =>
      w.power >= 0 && Object.entries(w.rates).some(([id, r]) => goes(id, r)),
  );
  const feeders = own.filter((w) => w.power >= 0 && !makers.includes(w));
  const sum = (of: Work[], id: string, sign: 1 | -1) =>
    of.reduce((m, w) => m + Math.max(0, sign * (w.rates[id] ?? 0)), 0);
  const share = new Map(
    makers.map((w) => [
      w,
      Object.entries(w.rates).reduce(
        (k, [id, r]) =>
          r < 0 ? Math.min(k, sum(feeders, id, 1) / sum(makers, id, -1)) : k,
        1,
      ),
    ]),
  );
  const out = { material: 0, propellant: 0 };
  const used: Record<string, number> = {};
  const next = own.map((w): Lent => {
    const k = share.get(w);
    if (!k) return w;
    const rates: Record<string, number> = {};
    for (const [id, r] of Object.entries(w.rates)) {
      if (r < 0) used[id] = (used[id] ?? 0) - r * k;
      else if (goes(id, r))
        out[id === MATERIAL ? "material" : "propellant"] += r * k;
      else rates[id] = r * k;
    }
    return { ...w, rates, lent: w.rates };
  });
  return {
    ...out,
    // Of what the drills aboard dig, what goes to the base does not reach the ship's bins.
    works: next.map((w, i): Lent => {
      if (
        !feeders.includes(own[i]) ||
        !Object.keys(w.rates).some((x) => used[x])
      )
        return w;
      const rates = Object.fromEntries(
        Object.entries(w.rates).map(([id, r]) => [
          id,
          used[id] && r > 0
            ? r * Math.max(0, 1 - used[id] / sum(feeders, id, 1))
            : r,
        ]),
      );
      return { ...w, rates, lent: w.rates };
    }),
  };
}

/** W they could spare a base's buildings between them, over what their own things ask: with the sun at this share of overhead. */
export const spared = (ships: readonly Powered[], sun: number) =>
  Math.max(
    0,
    ships.reduce((m, s) => m + gives(s, sun) - asked(s), 0),
  );

/** How full the battery of all of them is, 0 to 1, and what each has besides its own. They are all worked out up to the same time. */
export function deal(
  ships: Powered[],
  built: Works,
  name: string,
): { part: number; grids: Grid[] } {
  const sum = (f: (s: Powered) => number) =>
    ships.reduce((m, s) => m + f(s), 0);
  const held = sum((s) => s.power.cap + (s.power.grid?.cap ?? 0));
  const part = held > 0 ? Math.min(1, sum((s) => s.power.charge) / held) : 1;
  const cap = sum((s) => s.power.cap) + built.store;
  const sun = sum((s) => s.power.load.sun);
  const drawn = built.use ?? 0;
  const use = sum((s) => s.power.load.use) + drawn;
  const own = sum(asked);
  const need = own + drawn;
  // Reactors make what the sun can't, and all they can once the batteries are low.
  const { strength } = sunAt(BODIES[ships[0].body], ships[0].r, ships[0].t);
  const cells =
    built.sun +
    sum((s) => (s.power.load.panels ?? []).reduce((m, p) => m + p.make, 0));
  const steady = built.steady + sum((s) => s.power.load.steady);
  const can = sum(spare);
  const burn = Math.max(
    0,
    Math.min(
      can,
      need - steady - (part < 0.4 ? 0 : 0.25 * strength * (sun + cells)),
    ),
  );
  const least = 1 + own * 0.01;
  const all = own + least * ships.length;
  const grids = ships.map((me): Grid => {
    const mine = (asked(me) + least) / all;
    const { load } = me.power;
    const panels = new Map<string, Panel>();
    if (built.sun)
      panels.set("built", {
        make: mine * built.sun,
        face: qRotate(conj(me.qpf!), norm(me.pf!)),
      });
    for (const s of ships) {
      const q = qmul(conj(me.qpf!), s.qpf!);
      for (const p of s.power.load.panels ?? []) {
        const x = turned(p, q, p.make * (mine - (s === me ? 1 : 0)));
        const key = JSON.stringify([x.face, x.turns]);
        const old = panels.get(key);
        if (old) old.make += x.make;
        else panels.set(key, x);
      }
    }
    return {
      name,
      ships: ships.length,
      all: cap,
      cap: mine * cap - me.power.cap,
      use: mine * use - load.use + (can > 0 ? (burn * spare(me)) / can : 0),
      steady: mine * (steady + burn) - load.steady,
      sun: mine * sun - load.sun,
      ...(panels.size && { panels: [...panels.values()] }),
    };
  });
  return { part, grids };
}
/** The power of a ship with this share of a battery this full (none: on its own again). */
export function onGrid(
  p: Powered["power"],
  grid: Grid | undefined,
  part = p.charge / Math.max(1e-9, p.cap + (p.grid?.cap ?? 0)),
): Powered["power"] {
  const { grid: _, ...own } = p;
  return {
    ...own,
    ...(grid && { grid }),
    charge: part * (p.cap + (grid?.cap ?? 0)),
    dead: part > REVIVES ? false : part <= 0 || p.dead,
  };
}
/** What of a ship matters to the others: when it changes, the power is dealt out again. */
export const marks = (s: Powered) => {
  const l = s.power.load;
  return [
    s.power.cap,
    l.use,
    l.steady,
    l.sun,
    (l.panels ?? []).reduce((m, p) => m + p.make, 0),
    ...(l.works ?? []).map((w) => w.power),
  ]
    .map((x) => Math.round(x))
    .join();
};
