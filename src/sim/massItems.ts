import { faceArea, partDef } from "../vessel/catalog";
import {
  attachedAt,
  orient,
  carriedOf,
  shroudKg,
  type Compiled,
  type CPart,
} from "../vessel/craft";
import { RESOURCES } from "../vessel/resources";
import type { MassItem } from "./massprops";
import { add } from "./vec";
import { kgAt, type Held } from "./lockers";
import { stillOn } from "./knock";
import { monoIn } from "../config";
import { dryKg } from "../vessel/plating";
import { settle } from "../vessel/tanks";

/** A part of mass m, as what it weighs lies about it. */
export function lump(
  p: Pick<CPart, "def" | "pos" | "rot" | "pitch" | "roll">,
  m: number,
): MassItem {
  const d = partDef(p.def);
  // A wing reaches out from its root, which is what makes a plane slow to roll.
  if (d.fin)
    return {
      m,
      c: add(p.pos, orient(p, [d.fin.span * 0.42, d.h / 2, 0])),
      r: d.h * 0.41, // as a flat plate that deep turns about its span
      h: d.fin.span,
      axis: orient(p, [1, 0, 0]),
    };
  const [x, y, z] = d.massAt ?? [0, 0, 0];
  return {
    m,
    c: add(p.pos, orient(p, [x, d.h / 2 + y, z])),
    r: Math.max(d.rTop, d.rBot, 0.1),
    h: d.h,
    axis: p.pitch || p.roll ? orient(p, [0, 1, 0]) : undefined,
  };
}
/** A part as it is weighed: what stays the same until a part goes, a joint moves, or something is put in a locker. */
export interface Weighed {
  part: number;
  dry: number;
  mono: number; // kg of monopropellant it has room for
  kg: number; // in its locker
  face: number; // m² of its underside
  holds: [store: string, kg: number][];
  /** It as a lump, with what it weighed last (weigh). */ at: MassItem;
}
/** The parts of a ship that are still there, ready to be weighed. */
export function weighed(
  def: Compiled,
  on: (part: number) => boolean,
  held?: Held,
): Weighed[] {
  return def.parts.flatMap((p, part) => {
    if (!on(part)) return [];
    const d = partDef(p.def);
    return [
      {
        part,
        dry: dryKg({ part: p.def, plate: p.plate }),
        mono: monoIn(d),
        kg: kgAt(def, held, part),
        face: faceArea(d),
        holds: Object.entries(d.holds ?? {}),
        at: lump(p, 0),
      },
    ];
  });
}
const SKIN = Math.SQRT2; // a thin skin turns as a solid lump that much wider does
/** The fairing shells and interstage shrouds still on: weight of the ship that is no part's. A shell as a tube from its foot to the tip of its nose, heavier low, where it is widest. */
export function shells(
  def: Pick<Compiled, "fairings" | "shrouds" | "segments">,
  attached: (seg: number) => boolean,
): MassItem[] {
  const out: MassItem[] = [];
  for (const f of def.fairings) {
    const h = f.y1 - f.y0 + f.nose;
    if (attached(f.seg) && h > 0)
      out.push({
        m: def.segments[f.seg].dry,
        c: [f.x, f.y0 + 0.45 * h, f.z],
        r: f.r * SKIN,
        h,
      });
  }
  for (const s of def.shrouds) {
    const h = s.y1 - s.y0;
    if (attached(s.seg) && h > 0 && !s.skirt)
      out.push({
        m: shroudKg(s),
        c: [s.x, s.y0 + h / 2, s.z],
        r: s.r * SKIN,
        h,
      });
  }
  return out;
}
/** kg aboard of all that goes in this kind of store. */
function stored(stores: Record<string, number>, store: string) {
  let kg = 0;
  for (const id in stores)
    if ((RESOURCES.get(id)?.store ?? "") === store) kg += stores[id];
  return kg;
}
/** The parts of a ship and their lumps, looked up once: good until it is another ship (a part goes, a joint moves, a locker changes). */
export interface Kept {
  parts: Weighed[];
  /** The parts', in their order, then the shells'. */ lumps: MassItem[];
  /** kg of all that stays the same. */ still: number;
  /** The parts that hold propellant. */ tanks: number[];
  /** Room for each kind of store, and for monopropellant, kg. */
  bins: Record<string, number>;
  room: number;
  /** kg of it as it was launched: tanks full, and the stores its parts come with. */ full: number;
}
export function keep(
  def: Compiled,
  on: (part: number) => boolean,
  held?: Held,
  attached: (seg: number) => boolean = () => false,
): Kept {
  const parts = weighed(def, on, held);
  const skins = shells(def, attached);
  const bins: Record<string, number> = {};
  let [room, still] = [0, kgOf(skins)];
  for (const x of parts) {
    room += x.mono;
    still += x.dry + x.kg;
    for (const [k, kg] of x.holds) bins[k] = (bins[k] ?? 0) + kg;
  }
  const tanks = parts.flatMap((x) =>
    partDef(def.parts[x.part].def).prop > 0 ? [x.part] : [],
  );
  const lumps = [...parts.map((x) => x.at), ...skins];
  let full = still + room;
  for (const x of parts) {
    const { prop, carries = {} } = partDef(def.parts[x.part].def);
    full += prop + Object.values(carries).reduce((a, kg) => a + kg, 0);
  }
  return { parts, lumps, still, tanks, bins, room, full };
}
/** What moves in it: kg in each part's tank (tankState.ts), of stores and of monopropellant, and kg/m² of ablator gone from each part's underside (skin.ts). */
type Load = Pick<Aboard, "rcsProp" | "stores" | "worn">;
/** How full of monopropellant. */
const fullOf = (k: Kept, rcsProp: number) =>
  k.room > 0 ? Math.min(1, rcsProp / k.room) : 0;
/** Give each lump what it weighs now. Makes nothing new: asked each step an engine burns. */
export function weigh(k: Kept, tank: readonly number[], has: Load) {
  const { stores = {}, worn } = has;
  const mono = fullOf(k, has.rcsProp);
  for (const x of k.parts) {
    let stock = 0;
    for (const [s, kg] of x.holds)
      if (k.bins[s] > 0) stock += (stored(stores, s) * kg) / k.bins[s];
    x.at.m =
      x.dry +
      tank[x.part] +
      stock +
      x.mono * mono +
      x.kg -
      (worn?.[x.part] ?? 0) * x.face;
  }
}
/** kg of all the lumps as weigh() would have them, without going through the parts: what a flight weighs, asked many times a step. */
export function kgNow(k: Kept, tank: readonly number[], has: Load) {
  let m = k.still + k.room * fullOf(k, has.rcsProp);
  for (const i of k.tanks) m += tank[i];
  for (const s in k.bins) if (k.bins[s] > 0) m += stored(has.stores ?? {}, s);
  if (has.worn)
    for (const i in has.worn) {
      const x = k.parts.find((p) => p.part === +i);
      if (x) m -= has.worn[i] * x.face;
    }
  return m;
}
/** What is in a ship, as a flight or a save of one has it. */
export interface Aboard {
  prop: readonly number[]; // kg in each pool
  tank?: readonly number[]; // kg in each part, where they are not each pool spread by size
  rcsProp: number;
  stores?: Record<string, number>;
  inv?: Held;
  worn?: Record<number, number>;
}
/** The parts of a ship that are still there, each with what it weighs now. A flight has the same sum, kept from step to step (Flight.lumps). */
export function partsAboard(
  def: Compiled,
  s: Aboard,
  on: (part: number) => boolean,
): Weighed[] {
  return loaded(keep(def, on, s.inv), def, s, on).parts;
}
function loaded(
  k: Kept,
  def: Compiled,
  s: Aboard,
  on: (part: number) => boolean,
) {
  weigh(
    k,
    settle(def, s.prop, s.tank, (i) => !on(i)),
    s,
  );
  return k;
}
/** kg of propellant and of monopropellant in each part that is still there. */
export function fuelIn(
  def: Compiled,
  s: Aboard,
  on: (part: number) => boolean,
): { part: number; prop: number; mono: number }[] {
  const k = keep(def, on, s.inv);
  const tank = settle(def, s.prop, s.tank, (i) => !on(i));
  const full = fullOf(k, s.rcsProp);
  return k.parts.map(({ part, mono }) => ({
    part,
    prop: tank[part],
    mono: mono * full,
  }));
}
/** What a ship weighs after so many events and without the parts lost, lump by lump: all there is to its mass, its middle and its moments. */
export function lumpsOf(
  def: Compiled,
  s: Aboard,
  stage = 0,
  lost: ReadonlySet<number> | readonly number[] = [],
): MassItem[] {
  const on = stillOn(def, stage, lost);
  const attached = (seg: number) => attachedAt(def, seg, stage);
  return loaded(keep(def, on, s.inv, attached), def, s, on).lumps;
}
/** kg of what it is built of: no propellant of any kind, nor stores. What a yard takes for it, and what taking it apart gives. */
export const structureKg = (
  def: Compiled,
  s: Pick<Aboard, "inv" | "worn"> = {},
  stage = 0,
  lost: readonly number[] = [],
) =>
  kgOf(
    lumpsOf(
      def,
      {
        inv: s.inv,
        worn: s.worn,
        prop: def.pools.map(() => 0),
        rcsProp: 0,
      },
      stage,
      lost,
    ),
  );
/** What is left aboard once these parts are gone too (lost: all that are), each with what was in it. s.lost: those gone before. */
export function without(
  def: Compiled,
  s: Aboard & { stageIdx: number; lost: readonly number[] },
  lost: ReadonlySet<number>,
) {
  const was = stillOn(def, s.stageIdx, s.lost);
  const now = stillOn(def, s.stageIdx, lost);
  const tank = settle(def, s.prop, s.tank, (i) => s.lost.includes(i));
  const prop = [...s.prop];
  def.parts.forEach((p, i) => {
    if (!was(i) || now(i) || !tank[i]) return;
    prop[p.pool] = Math.max(0, prop[p.pool] - tank[i]);
    tank[i] = 0;
  });
  const [a, b] = [keep(def, was), keep(def, now)];
  const share = (x: number, y: number) => (x > 0 ? y / x : 1);
  const stores =
    s.stores &&
    Object.fromEntries(
      Object.entries(s.stores).map(([id, kg]) => {
        const k = RESOURCES.get(id)?.store ?? "";
        return [id, kg * share(a.bins[k] ?? 0, b.bins[k] ?? 0)];
      }),
    );
  return {
    prop,
    tank,
    rcsProp: s.rcsProp * share(a.room, b.room),
    ...(stores && { stores }),
    lost: [...lost],
  };
}
/** kg of them all. */
export function kgOf(items: readonly MassItem[]) {
  let m = 0;
  for (const x of items) m += x.m;
  return m;
}
/** What it is launched with: full. */
export const asBuilt = (def: Compiled): Aboard => ({
  prop: def.pools.map((p) => p.cap),
  rcsProp: Infinity,
  stores: carriedOf(def),
});
