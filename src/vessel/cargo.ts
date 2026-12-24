import { CREDITS, type Parcel } from "./parcel";
import type { Deal } from "../progress/ledger";
import type { FlightSave } from "../sim/protocol";
import { attachedAt, type Compiled } from "./craft";
import { partDef } from "./catalog";
import { powerCap, rcsCap, roomFor } from "./dock";
import { RESOURCES, fmtKg } from "./resources";
import { fmtWh } from "./power";
import { HOLDABLE, LEGACY_FUEL, PROPELLANTS } from "./propellants";
import {
  add as stow,
  defOf,
  fullKg,
  lockerOf,
  room as fitsIn,
} from "./inventory";
import { listAt, putAt } from "../sim/lockerAt";
import type { Held } from "../sim/lockers";

/**
 * What one ship can hand to another it is docked with: propellant, monopropellant, electricity,
 * and whatever it has in store. Amounts are kg, of electricity Wh.
 */
export const FUEL = ".fuel";
export const MONO = ".mono";
const kindOf = (what: string) => (what === FUEL ? undefined : what);
export const CHARGE = ".charge";
/** A ship's tanks, stores and battery, as its save and the sim have them. charge: null without a battery. */
export interface Hold {
  stageIdx: number;
  lost: readonly number[];
  prop: number[];
  rcsProp: number;
  stores?: Record<string, number>;
  charge: number | null;
  /** What is in the lockers where it differs from the design (the save's `inv`): things count as goods, ITEM and the part's id. */
  inv?: Held;
}
/** Things that lie in lockers, by what they are: ITEM before the part's id. They go by the piece; one that keeps a state of its own (a charge, a sample) doesn't. */
export const ITEM = "~";
export const isItem = (what: string) => what.startsWith(ITEM);
const itemId = (what: string) => what.slice(ITEM.length);
/** The lockers of parts that are there, with what lies in each now. */
const lockers = (c: Compiled, h: Hold) =>
  c.parts.flatMap((p, i) =>
    lockerOf(p.def) && on(c, h)(i)
      ? [{ i, lock: lockerOf(p.def)!, list: listAt(c, h.inv ?? {}, i) ?? [] }]
      : [],
  );
/** kg of this many things: for what they are worth. */
export const itemKg = (what: string, n: number) => {
  const d = defOf(itemId(what));
  return d ? fullKg(d) * n : 0;
};
/** Part of the charge that stays: a ship without any can't even undock. */
const KEEP = 0.1;

/** A kind of propellant being handed over: what a tank can hold, or the old propellant, not `.fuel`, which is all of it. A store of that name wins on a ship with no such tanks. */
const isKind = (what: string, c?: Compiled) =>
  (HOLDABLE.includes(what) || what === LEGACY_FUEL) &&
  !(RESOURCES.has(what) && !c?.pools.some((p) => p.cap > 0 && p.fuel === what));
/** Tanks that take this kind: the same, or the old one, which is any. */
const fits = (pool: string, kind?: string) =>
  !kind || pool === kind || pool === LEGACY_FUEL || kind === LEGACY_FUEL;
const tanks = (c: Compiled, h: Hold, kind?: string) =>
  c.pools.flatMap((s, i) =>
    s.cap > 0 &&
    s.fuel !== "solid" &&
    fits(s.fuel, kind) &&
    attachedAt(c, s.seg, h.stageIdx) &&
    !c.engines.some((e) => e.pool === i && !e.throttleable)
      ? [{ i, cap: s.cap }]
      : [],
  );
const on = (c: Compiled, h: Hold) => (i: number) =>
  attachedAt(c, c.parts[i].seg, h.stageIdx) && !h.lost.includes(i);
/** Monopropellant tanks go by what is attached, torn off or not, as in the sim. */
const monoCap = (c: Compiled, h: Hold) =>
  rcsCap(c, (i) => attachedAt(c, c.parts[i].seg, h.stageIdx));

/** How much of it can be taken out. */
export function spare(c: Compiled, h: Hold, what: string): number {
  if (isItem(what))
    return lockers(c, h).reduce(
      (m, l) =>
        m +
        l.list.reduce(
          (n, x) => n + (x.id === itemId(what) && !x.kept ? x.n : 0),
          0,
        ),
      0,
    );
  if (what === FUEL || isKind(what, c))
    return tanks(c, h, kindOf(what)).reduce((m, t) => m + h.prop[t.i], 0);
  if (what === MONO) return h.rcsProp;
  if (what === CHARGE)
    return h.charge === null
      ? 0
      : Math.max(0, h.charge - KEEP * powerCap(c, on(c, h)));
  return h.stores?.[what] ?? 0;
}
/** How much more of it there is room for. */
export function room(c: Compiled, h: Hold, what: string): number {
  if (isItem(what))
    return lockers(c, h).reduce(
      (m, l) => m + fitsIn(l.lock, l.list, itemId(what)),
      0,
    );
  if (what === FUEL || isKind(what, c))
    return tanks(c, h, kindOf(what)).reduce(
      (m, t) => m + Math.max(0, t.cap - h.prop[t.i]),
      0,
    );
  if (what === MONO) return Math.max(0, monoCap(c, h) - h.rcsProp);
  if (what === CHARGE)
    return h.charge === null
      ? 0
      : Math.max(0, powerCap(c, on(c, h)) - h.charge);
  const store = RESOURCES.get(what)?.store;
  if (store === undefined) return 0;
  return Math.max(
    0,
    roomFor(c, on(c, h), store) -
      Object.entries(h.stores ?? {}).reduce(
        (m, [k, kg]) => m + (RESOURCES.get(k)?.store === store ? kg : 0),
        0,
      ),
  );
}
/** Take some out (less than 0) or put some in, as far as that goes. Tanks share it by what they have, or have room for. Returns how much it was. */
export function move(
  c: Compiled,
  h: Hold,
  what: string,
  amount: number,
): number {
  const out = amount < 0;
  const all = out ? spare(c, h, what) : room(c, h, what);
  const n = Math.min(
    isItem(what) ? Math.floor(Math.abs(amount)) : Math.abs(amount),
    all,
  );
  if (!(n > 0)) return 0;
  if (isItem(what)) return moveItems(c, h, itemId(what), out ? -n : n);
  if (what === FUEL || isKind(what, c)) {
    for (const { i, cap } of tanks(c, h, kindOf(what))) {
      h.prop[i] = out
        ? h.prop[i] * (1 - n / all)
        : h.prop[i] + Math.max(0, cap - h.prop[i]) * (n / all);
    }
  } else if (what === MONO) h.rcsProp += out ? -n : n;
  else if (what === CHARGE) h.charge! += out ? -n : n;
  else (h.stores ??= {})[what] = (h.stores[what] ?? 0) + (out ? -n : n);
  return n;
}
/** Things go into the lockers that have room, or out of the ones that have them; the hold's `inv` is where it is written. */
function moveItems(c: Compiled, h: Hold, id: string, amount: number): number {
  let left = Math.abs(amount);
  const over = (h.inv ??= {});
  for (const l of lockers(c, h)) {
    if (left <= 0) break;
    if (amount > 0) {
      const r = stow(l.lock, l.list, id, left);
      left -= r.added;
      if (r.added) putAt(c, over, l.i, r.items);
      continue;
    }
    let got = 0;
    const list = l.list.flatMap((x) => {
      const n = x.id === id && !x.kept ? Math.min(left - got, x.n) : 0;
      got += n;
      return x.n - n > 0 ? [{ ...x, n: x.n - n }] : [];
    });
    left -= got;
    if (got) putAt(c, over, l.i, list);
  }
  return Math.abs(amount) - left;
}
/** Less than this isn't worth handing over. */
export const least = (what: string) =>
  what === CHARGE || what === FUEL || what === CREDITS || isItem(what)
    ? 1
    : 0.1;
/** All that it has, or has room for. */
export const kinds = (c: Compiled, h?: Hold): string[] => [
  ...(c.told
    ? [
        ...new Set(
          c.pools
            .filter((p) => p.cap > 0 && p.fuel !== "solid")
            .map((p) => p.fuel),
        ),
      ]
    : [FUEL]),
  MONO,
  CHARGE,
  ...[...RESOURCES]
    .filter(([, r]) => c.parts.some((p) => partDef(p.def).holds?.[r.store]))
    .map(([id]) => id),
  ...new Set(
    lockers(
      c,
      h ?? { stageIdx: 0, lost: [], prop: [], rcsProp: 0, charge: null },
    )
      .flatMap((l) => l.list)
      .filter(
        (x) =>
          !x.kept && defOf(x.id)?.packs && defOf(x.id)?.thing !== "unlisted",
      )
      .map((x) => ITEM + x.id),
  ),
];
/** null: there is no such thing here (it comes with a mod). */
export const called = (what: string): string | null =>
  isItem(what)
    ? (defOf(itemId(what))?.name.toLowerCase() ?? null)
    : what === FUEL
      ? "propellant"
      : isKind(what)
        ? PROPELLANTS[what].name.toLowerCase()
        : what === MONO
          ? "monopropellant"
          : what === CHARGE
            ? "electricity"
            : (RESOURCES.get(what)?.name.toLowerCase() ?? null);
/** "1.50 t of propellant", "2,250 credits". */
export const named = (what: string, amount: number) =>
  what === CREDITS
    ? `${Math.round(amount).toLocaleString("en")} credits`
    : isItem(what)
      ? `${measured(what, amount)} ${called(what) ?? "something"}`
      : `${measured(what, amount)} of ${called(what) ?? "something"}`;
export const measured = (what: string, amount: number) =>
  isItem(what)
    ? `${Math.round(amount)} ×`
    : what === CHARGE
      ? fmtWh(amount)
      : fmtKg(amount);
/** Things go by the piece: a share of what there is is made whole. */
export const whole = (what: string, amount: number) =>
  isItem(what) ? Math.max(1, Math.round(amount)) : amount;

/**
 * What became of it, kept in the ship's own save beside its tanks: neither can be there without the other, whatever happens to the page.
 * n: how many it has handed over so far. Nobody can go back to before they handed something over, so it never gets less.
 * out: handed over, and the server may not know yet. got: put in, and not yet signed for; left: so much of it didn't go in.
 */
export interface Parcels {
  n: number;
  out: Out[];
  got: Got[];
}
export const NONE_YET: Parcels = { n: 0, out: [], got: [] };
/** The server may not know of something yet: the ship can't be joined to another, or taken apart. */
export const unsettled = (p: Parcels | undefined) =>
  !!p && p.out.length + p.got.length > 0;
export interface Out {
  n: number;
  a: string;
  id: string;
  what: string;
  amount: number;
  /** Half of a deal. */ deal?: Deal;
}
export interface Got {
  a: string;
  ship: string;
  n: number;
  left: number;
}
export const sameParcel = (
  x: Pick<Got, "a" | "ship" | "n">,
  y: Pick<Got, "a" | "ship" | "n">,
) => x.a === y.a && x.ship === y.ship && x.n === y.n;
export const holdOf = (s: FlightSave): Hold => ({
  ...s,
  charge: s.power?.charge ?? null,
});
/** What was done to the hold of a save (by move) goes back into the save. */
export function applyHold(s: FlightSave, h: Hold) {
  if (h.inv) {
    if (Object.keys(h.inv).length) s.inv = h.inv;
    else delete s.inv;
  }
  s.rcsProp = h.rcsProp;
  if (h.stores) s.stores = h.stores;
  if (s.power && h.charge !== null)
    s.power = {
      ...s.power,
      charge: h.charge,
      dead: s.power.dead && !(h.charge > 0),
    };
}
/** Put into a ship nobody flies: its save with it in. */
export function putInto(c: Compiled, was: FlightSave, x: Parcel): FlightSave {
  const s = structuredClone(was);
  const h = holdOf(s);
  const p = s.parcels ?? NONE_YET;
  if (p.got.some((y) => sameParcel(x, y))) return was;
  const left = x.amount - move(c, h, x.what, x.amount);
  applyHold(s, h);
  s.parcels = { ...p, got: [...p.got, { a: x.a, ship: x.ship, n: x.n, left }] };
  return s;
}
/** Without what the server knows of by now: given, how many it has heard of, and waiting, all it still has for this agency. The same object if that is nothing. */
export function known(
  p: Parcels | undefined,
  given: number,
  waiting: Pick<Got, "a" | "ship" | "n">[],
): Parcels | undefined {
  if (!p) return p;
  const out = p.out.filter((x) => x.n > given);
  const got = p.got.filter((x) => waiting.some((y) => sameParcel(x, y)));
  return out.length === p.out.length && got.length === p.got.length
    ? p
    : { ...p, out, got };
}
