import { hose } from "../app/hose";
import { showMsg } from "../app/simLink";
import { useThing } from "../gate/items";
import { PACK_DV } from "../sim/eva";
import { partDef } from "../vessel/catalog";
import { defOf, lockerOf, type Locker } from "../vessel/inventory";
import type { Item } from "../vessel/items";
import type { Lying } from "../world/lying";
import type { Compiled } from "../vessel/craft";
import type { Snapshot, ToSim } from "../sim/protocol";
import { WORN, shift, type Kit, type Place, type Worn } from "../vessel/kit";

/** What the panel needs of the flight (src/main.ts gives it), on the page and in a headset alike. */
export interface InvCtx {
  /** What lies on the ground within reach of somebody; and whether more may be put down (none in a world shared with others). */
  ground: (id: string) => Lying[];
  putOk: () => boolean;
  /** A world shared with others: nothing lies on the ground there. */
  shared: boolean;
  /** Whose view it is (a person outside), or "map": the panel goes when that changes. */
  view: string | null;
  snap: Snapshot;
  craft: Compiled;
  send: (m: ToSim) => void;
  nameOf: (id: string) => string;
  /** Holds a packed part in the welding tool's beam, to weld it on a ship: why not, or null. */
  weld?: (id: string, from: Place, part?: number) => string | null;
  /** Is this thing a part of a ship. */
  welds?: (id: string) => boolean;
}
/** A locker within reach. */
export interface Near {
  part: number;
  name: string;
  lock: Locker;
  items: Item[];
}
/** Where a picked thing lies: on the suit, in a free place, or in a locker. */
export type Pick =
  | { at: "worn"; w: Worn }
  | { at: "free"; i: number }
  | { at: "hands" }
  | { at: "ground"; ref: string }
  | { at: "part"; part: number; i: number };

/** The places on the suit for what is worn, and their names. */
export const PLACES: Worn[] = ["chute", "jet", "radio"];
export const LABEL: Record<Worn, string> = {
  chute: "Parachute",
  jet: "Jetpack",
  radio: "Radio",
};

/** The cells of a list: one for each place that holds something, by entry. */
export const places = (items: readonly Item[]) =>
  items.flatMap((it, at) => {
    const stack = Math.max(1, defOf(it.id)?.packs?.stack ?? 1);
    return Array.from({ length: Math.ceil(it.n / stack) }, (_, k) => ({
      at,
      n: Math.min(stack, it.n - k * stack),
    }));
  });

/** The lockers within reach of somebody, the one asked for first. */
export function nearOf(ctx: InvCtx, id: string, focus: number | null): Near[] {
  const { snap, craft } = ctx;
  const parts = [...(snap.crew.near?.[id] ?? [])].sort(
    (a, b) => +(b === focus) - +(a === focus),
  );
  return parts.map((n): Near => {
    const d = partDef(craft.parts[n].def);
    const twin = parts.filter((m) => craft.parts[m].def === d.id);
    return {
      part: n,
      name: twin.length > 1 ? `${d.short} ${twin.indexOf(n) + 1}` : d.short,
      lock: lockerOf(d.id)!,
      items: snap.inv?.[n] ?? craft.parts[n].inv ?? [],
    };
  });
}

/** The order that moves a thing: null if it would be put down where there is no room. */
function order(
  ctx: InvCtx,
  id: string,
  from: Place,
  to: Place,
  n: number,
  part?: number,
  ref?: string,
): ToSim | null {
  const down = to.at === "ground";
  if (down && !ctx.putOk()) return null;
  return {
    type: "carry",
    id,
    from,
    to,
    n,
    part,
    ref,
    ...(down && { room: true }),
  };
}

/** What is picked, as it is now: the thing, where it lies, and its locker or its place on the ground. */
export interface Source {
  item: Item;
  from: Place;
  part?: number;
  ref?: string;
}
/** A place a thing may go to (part: the locker). */
export interface Dest {
  to: Place;
  part?: number;
}

/** What is picked, if it is still there. */
export function source(
  k: Kit,
  near: Near[],
  lying: Lying[],
  p: Pick | null,
): Source | null {
  if (!p) return null;
  if (p.at === "worn")
    return k.worn.includes(p.w)
      ? { item: { id: WORN[p.w], n: 1 }, from: { at: "worn", w: p.w } }
      : null;
  if (p.at === "hands")
    return k.hands ? { item: k.hands, from: { at: "hands" } } : null;
  if (p.at === "free") {
    const item = k.items[p.i];
    return item ? { item, from: { at: "pocket", i: p.i } } : null;
  }
  if (p.at === "ground") {
    const l = lying.find((x) => x.id === p.ref);
    if (!l) return null;
    const item = { id: l.thing, n: l.n, ...(l.kept && { kept: l.kept }) };
    return { item, from: { at: "ground", item }, ref: p.ref };
  }
  const item = near.find((n) => n.part === p.part)?.items[p.i];
  return item ? { item, from: { at: "part", i: p.i }, part: p.part } : null;
}

/** One place's worth of a heap at a time. */
function count(src: Source) {
  const stack = Math.max(1, defOf(src.item.id)?.packs?.stack ?? 1);
  return src.from.at === "part" || src.from.at === "pocket"
    ? Math.min(src.item.n, stack)
    : src.item.n;
}

/** May it be asked for? Not to where it is, nor from locker to locker; in a shared world only what is in both hands is let go. */
function may(ctx: InvCtx, near: Near[], src: Source, d: Dest) {
  const { from } = src;
  if (d.to.at === "ground")
    return (
      from.at !== "ground" &&
      ctx.putOk() &&
      (!ctx.shared || from.at === "hands")
    );
  if (d.part !== undefined && !near.some((n) => n.part === d.part))
    return false;
  if (from.at === "part" && d.to.at === "part") return false;
  if (from.at === "worn") return d.to.at !== "worn" || d.to.w !== from.w;
  return from.at !== d.to.at;
}

/** Would it go there? Each screen offers only those places. */
export function fits(
  ctx: InvCtx,
  k: Kit,
  near: Near[],
  src: Source,
  d: Dest,
): boolean {
  if (!may(ctx, near, src, d)) return false;
  if (d.to.at === "ground") return true;
  const side = near.find((n) => n.part === d.part);
  return shift(
    { kit: structuredClone(k) },
    side ? { lock: side.lock, items: side.items } : null,
    src.from,
    d.to,
    count(src),
    PACK_DV,
    Infinity,
  ).ok;
}

/** Asks for the move; where it does not fit, the sim says why. True if it was asked. */
export function move(
  ctx: InvCtx,
  id: string,
  near: Near[],
  src: Source,
  d: Dest,
): boolean {
  if (!may(ctx, near, src, d)) return false;
  const part = d.part ?? src.part;
  const m = order(ctx, id, src.from, d.to, count(src), part, src.ref);
  if (m) ctx.send(m);
  return !!m;
}

/** The button that uses what is picked, if it has a use and lies where it can be used from. */
export function useOf(id: string, src: Source) {
  const use = defOf(src.item.id)?.item?.use;
  const { at } = src.from;
  if (!use || (at !== "pocket" && at !== "part" && at !== "hands")) return null;
  return {
    label: use.label,
    act: () => void useThing(id, src.from, src.item.id, src.part),
  };
}

/** The button that runs the hose that is picked to a ship within reach. done: it is out. */
export const hoseOf = (src: Source, done: () => void) =>
  defOf(src.item.id)?.hose
    ? {
        label: "Hose",
        act: () => {
          const why = hose.connect();
          if (why) showMsg(why);
          else done();
        },
      }
    : null;
/** The button that holds a packed part in the welding tool's beam, to weld it on a ship. */
export const weldOf = (ctx: InvCtx, src: Source) =>
  (src.from.at === "pocket" || src.from.at === "part") &&
  ctx.weld &&
  ctx.welds?.(src.item.id)
    ? {
        label: "Weld",
        act: () => void ctx.weld!(src.item.id, src.from, src.part),
      }
    : null;
/** The hose that is out from the ship flown, and what can be done with it. */
export function hoseNow() {
  const l = hose.link;
  if (!l || !hose.here) return null;
  const [from, into] = hose.names() ?? ["?", "?"];
  const kinds = hose.kinds();
  const i = kinds.findIndex(([id]) => id === l.what);
  return {
    what: l.what,
    kinds,
    says: kinds[i]?.[1] ?? "?",
    /** The next thing goes through it: none, if there is only one. */
    next:
      kinds.length > 1
        ? () => hose.set(kinds[(i + 1) % kinds.length][0])
        : null,
    way: l.out ? `${from} → ${into}` : `${from} ← ${into}`,
    gives: l.out ? `${from} gives to ${into}` : `${into} gives to ${from}`,
    turn: () => hose.set(l.what, !l.out),
    note: l.note,
  };
}
