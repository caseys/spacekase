import type { Panel } from "../sim/aims";
import { sunAt, BODIES } from "../sim/bodies";
import { conj, norm, qRotate, qmul, type Quat, type Vec3 } from "../sim/vec";
import { REVIVES } from "../sim/limits";
import type { Grid } from "../sim/power";
import type { FlightSave } from "../sim/protocol";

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

/** W they could spare a base's buildings between them, over what their own things ask: with the sun at this share of overhead. */
export const spared = (ships: readonly Powered[], sun: number) =>
  Math.max(
    0,
    ships.reduce(
      (m, s) =>
        m +
        s.power.load.steady +
        spare(s) +
        sun *
          (s.power.load.sun +
            (s.power.load.panels ?? []).reduce((n, p) => n + p.make, 0)) -
        asked(s),
      0,
    ),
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
