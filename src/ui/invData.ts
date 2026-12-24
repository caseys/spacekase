import { partDef } from "../vessel/catalog";
import { defOf, lockerOf, type Locker } from "../vessel/inventory";
import type { Item } from "../vessel/items";
import type { Lying } from "../world/lying";
import type { Compiled } from "../vessel/craft";
import type { Snapshot, ToSim } from "../sim/protocol";
import type { Place, Worn } from "../vessel/kit";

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
export function order(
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
