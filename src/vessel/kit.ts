import {
  add,
  fullKg,
  defOf,
  packsOf,
  room,
  take,
  usedOf,
  type Locker,
} from "./inventory";
import { cleanItems, type Item } from "./items";
import type { Sample } from "../progress/jobs";

/**
 * What a person has, as things (src/vessel/inventory.ts): the worn ones, each in a place of its own on the suit, and what lies in
 * two pockets beside them. Absent, they have all of it as they always did and the pockets are empty.
 */
export type Worn = "chute" | "jet" | "radio";
export const WORN: Record<Worn, string> = {
  chute: "own.chute",
  jet: "own.jet",
  radio: "own.radio",
};
const ORDER: Worn[] = ["chute", "jet", "radio"];
export const SAMPLE = "own.sample";
export const REPAIR = "kit.repair";
export interface Kit {
  worn: Worn[];
  items: Item[];
  /** What they carry in both hands: slower, and no tool. */
  hands?: Item;
  /** What they took out of the lockers of a ship (by its id) and have not put back in them: a ship put back after a crash has it no more. */
  took?: Took[];
}
export interface Took {
  id: string;
  n: number;
  ship: string;
}
/** Two free places and 10 liters, beside what is worn. */
export const POCKETS: Locker = { slots: 2, volume: 10 };
/** The most liters one thing may take to lie in a free place: bigger ones are worn, or go in a locker, both hands or the ground. */
export const MOST_FREE = 5;
/** kg of the person and the suit alone: with all that is worn it comes to 95. */
export const BODY_KG = 66;

/** What carries a kit, and the state of what is worn (a crew member aboard, or one outside). */
export interface Bearer {
  kit?: Kit;
  dv?: number;
  used?: boolean;
  torn?: boolean;
  pack?: boolean;
  chute?: number;
  match?: boolean;
}
export const kitOf = (b: { kit?: Kit }): Kit =>
  b.kit
    ? structuredClone({ ...b.kit, worn: [...b.kit.worn] })
    : { worn: [...ORDER], items: [] };
export const wears = (b: { kit?: Kit }, w: Worn) =>
  !b.kit || b.kit.worn.includes(w);
/** Written back: nothing at all if it is as it was. */
function keep(b: { kit?: Kit }, k: Kit) {
  if (
    k.worn.length === ORDER.length &&
    !k.items.length &&
    !k.hands &&
    !k.took?.length
  )
    delete b.kit;
  else
    b.kit = {
      worn: ORDER.filter((w) => k.worn.includes(w)),
      items: k.items,
      ...(k.hands && { hands: k.hands }),
      ...(k.took?.length && { took: k.took }),
    };
}
/**
 * Notes where a thing came from, after it moved: out of a locker of this ship (ship: its id), or back into a locker of it
 * (a locker of another ship doesn't count it back).
 */
export function track(
  b: { kit?: Kit },
  thing: Item,
  from: Place,
  to: Place,
  ship: string | undefined,
) {
  if (!ship || (from.at === "part") === (to.at === "part")) return;
  const k = kitOf(b);
  let took = k.took ?? [];
  if (from.at === "part") {
    const same = took.find((t) => t.id === thing.id && t.ship === ship);
    if (same) same.n += thing.n;
    else took = [...took, { id: thing.id, n: thing.n, ship }].slice(-16);
  } else {
    let left = thing.n;
    for (const t of took) {
      if (t.id !== thing.id || t.ship !== ship) continue;
      const n = Math.min(left, t.n);
      t.n -= n;
      left -= n;
    }
  }
  k.took = took.filter((t) => t.n > 0);
  keep(b, k);
}
/** How many of each thing went from this ship with this person since an earlier look at them (a put-back ship takes just those out). */
export function leftWith(
  now: { kit?: Kit },
  then: { kit?: Kit } | undefined,
  ship: string,
): Item[] {
  const sum = (b?: { kit?: Kit }) => {
    const m = new Map<string, number>();
    for (const t of b?.kit?.took ?? [])
      if (t.ship === ship) m.set(t.id, (m.get(t.id) ?? 0) + t.n);
    return m;
  };
  const was = sum(then);
  return [...sum(now)].flatMap(([id, n]) => {
    const d = n - (was.get(id) ?? 0);
    return d > 0 ? [{ id, n: d }] : [];
  });
}
/** kg of the person with all they have. */
export const kgOfPerson = (b: { kit?: Kit }) =>
  BODY_KG +
  ORDER.filter((w) => wears(b, w)).reduce(
    (n, w) => n + (defOf(WORN[w]) ? fullKg(defOf(WORN[w])!) : 0),
    0,
  ) +
  usedOf(b.kit?.items).kg +
  usedOf(b.kit?.hands ? [b.kit.hands] : []).kg;

/** What a worn thing keeps, as it is taken off: the jetpack its propellant, the parachute whether it was used or torn. */
function stateOf(b: Bearer, w: Worn, full: number): Item["kept"] {
  if (w === "jet") {
    return { dv: Math.round(Math.min(full, b.dv ?? full)) };
  }
  if (w !== "chute" || !(b.used || b.torn)) return undefined;
  return { ...(b.used && { used: true }), ...(b.torn && { torn: true }) };
}
const strip = (b: Bearer, w: Worn) => {
  if (w === "jet") {
    b.pack = false;
    b.match = false;
    b.dv = 0;
  }
  if (w === "chute") {
    if (b.chute !== undefined) b.chute = -1;
    b.used = b.torn = false;
  }
};
const wear = (b: Bearer, w: Worn, kept: Item["kept"], full: number) => {
  if (w === "jet") b.dv = Math.min(full, Number(kept?.dv ?? full)); // (packed in a builder or read from KSP: full)
  if (w === "chute") {
    b.used = !!kept?.used;
    b.torn = !!kept?.torn;
  }
};

export type Place =
  | { at: "worn"; w: Worn }
  | { at: "pocket"; i: number }
  | { at: "part"; i: number }
  | { at: "hands" }
  /** On the ground: to put a thing down, or (with the thing) to take one up. */
  | { at: "ground"; item?: Item };
/** The locker of a part, as it is now. */
export interface Side {
  lock: Locker;
  items: Item[];
}
export type Moved =
  { ok: true; part: Item[]; thing: Item } | { ok: false; why: string };
/**
 * Moves up to n of one thing from a place to another, between what a person has, the locker of a part and the ground. All or
 * nothing: what goes out of one place goes into the other, or nothing changes. The worn state goes with the thing.
 * full: the jetpack's propellant when full, m/s. lift: the most kg they can carry in both hands here.
 */
export function shift(
  b: Bearer,
  side: Side | null,
  from: Place,
  to: Place,
  n: number,
  full: number,
  lift: number,
): Moved {
  // Nowhere to go: a thing is never moved to the place it is in (that would only make a second of it).
  if (
    from.at === to.at &&
    (from.at !== "worn" || from.w === (to as typeof from).w)
  )
    return { ok: false, why: "It is there already" };
  const kit = kitOf(b);
  const lists = { pocket: kit.items, part: side?.items ?? [] };
  const lock = to.at === "pocket" ? POCKETS : side?.lock;
  const toList = to.at === "pocket" || to.at === "part";
  if (toList && !lock) return { ok: false, why: "No locker" };
  let thing: Item;
  let off: Worn | null = null;
  if (from.at === "worn") {
    if (!kit.worn.includes(from.w)) return { ok: false, why: "Not worn" };
    const kept = stateOf(b, from.w, full);
    thing = { id: WORN[from.w], n: 1, ...(kept && { kept }) };
    kit.worn = kit.worn.filter((w) => w !== from.w);
    off = from.w;
  } else if (from.at === "hands") {
    if (!kit.hands) return { ok: false, why: "Nothing in their hands" };
    thing = kit.hands;
    delete kit.hands;
  } else if (from.at === "ground") {
    if (!from.item) return { ok: false, why: "Nothing there" };
    thing = structuredClone(from.item);
  } else {
    if (from.at === "part" && !side) return { ok: false, why: "No locker" };
    const e = lists[from.at][from.i];
    if (!e) return { ok: false, why: "Nothing there" };
    thing = {
      id: e.id,
      n: e.kept ? 1 : Math.max(1, Math.min(e.n, Math.floor(n) || 1)),
      ...(e.kept && { kept: { ...e.kept } }),
    };
  }
  // What fits goes (of a heap, or of what is in the hands); a thing that lies on the ground, or is worn, goes whole or not at all.
  if (toList && !(from.at === "ground" || from.at === "worn")) {
    if (to.at === "pocket" && (packsOf(thing.id)?.volume ?? 0) > MOST_FREE)
      return { ok: false, why: "Too big for a free place (5 L at most)" };
    const fit = Math.min(thing.n, room(lock!, lists[to.at], thing.id));
    if (fit < 1) return { ok: false, why: "No room" };
    if (fit < thing.n) {
      if (from.at === "hands") kit.hands = { ...thing, n: thing.n - fit };
      thing = { ...thing, n: fit };
    }
  }
  if (from.at === "pocket" || from.at === "part")
    lists[from.at] = take(lists[from.at], from.i, thing.n);
  if (to.at === "worn") {
    if (thing.id !== WORN[to.w] || thing.n !== 1)
      return { ok: false, why: "It doesn't go there" };
    if (kit.worn.includes(to.w)) return { ok: false, why: "Already worn" };
    kit.worn.push(to.w);
  } else if (to.at === "hands") {
    if (kit.hands) return { ok: false, why: "Their hands are full" };
    const d = defOf(thing.id);
    if (!d?.packs) return { ok: false, why: "It can't be carried" };
    if (fullKg(d) * thing.n > lift)
      return { ok: false, why: "Too heavy to lift here" };
    kit.hands = thing;
  } else if (toList) {
    if (to.at === "pocket" && (packsOf(thing.id)?.volume ?? 0) > MOST_FREE)
      return { ok: false, why: "Too big for a free place (5 L at most)" };
    const r = add(lock!, lists[to.at], thing.id, thing.n, thing.kept);
    if (r.added < thing.n) return { ok: false, why: "No room" };
    lists[to.at] = r.items;
  }
  kit.items = lists.pocket;
  if (off) strip(b, off);
  if (to.at === "worn") wear(b, to.w, thing.kept, full);
  keep(b, kit);
  return { ok: true, part: lists.part, thing };
}

const KEYS = ["kind", "body", "x", "y", "z", "h", "t"] as const;
/** A sample lies in a pocket as a thing that keeps where and when it was taken. */
export function pocket(b: Bearer, s: Sample): boolean {
  const kit = kitOf(b);
  const kept = {
    kind: s.kind,
    body: s.body,
    x: s.dir[0],
    y: s.dir[1],
    z: s.dir[2],
    h: s.h,
    t: s.t,
    ...(s.region && { region: s.region }),
  };
  const r = add(POCKETS, kit.items, SAMPLE, 1, kept);
  if (!r.added) return false;
  kit.items = r.items;
  keep(b, kit);
  return true;
}
export const sampleOf = (i: Item): Sample | null => {
  const k = i.kept;
  if (i.id !== SAMPLE || !k || KEYS.some((x) => k[x] === undefined))
    return null;
  return {
    kind: k.kind as Sample["kind"],
    body: Number(k.body),
    dir: [Number(k.x), Number(k.y), Number(k.z)],
    h: Number(k.h),
    t: Number(k.t),
    ...(typeof k.region === "string" && k.region && { region: k.region }),
  };
};
/** The samples they carry go where `give` takes them (a box or lab of the ship); what it won't take stays in their pockets. */
export function hand(b: Bearer, give: (s: Sample) => boolean) {
  const kit = b.kit;
  if (!kit) return;
  const left = kit.items.filter((i) => {
    const s = sampleOf(i);
    return !(s && give(s));
  });
  if (left.length === kit.items.length) return;
  const k = kitOf(b);
  k.items = left;
  keep(b, k);
}
/** Why n more of a thing don't go in (null: they do). */
function short(lock: Locker, items: Item[], id: string, n: number) {
  if (room(lock, items, id) >= n) return null;
  const d = defOf(id)!;
  const u = usedOf(items);
  if (d.packs!.volume * n > lock.volume - u.volume + 1e-9)
    return "Not enough liters free";
  if (lock.mass !== undefined && fullKg(d) * n > lock.mass - u.kg + 1e-9)
    return "Too heavy for it";
  return "No places free";
}
/** A list with n of a thing put in (below 0: taken out), all of them or none: the new list, or why not. */
export function changedList(
  lock: Locker,
  items: Item[],
  id: string,
  n: number,
): Item[] | string {
  if (n > 0) {
    if (!packsOf(id)) return "It can't be packed";
    const r = add(lock, items, id, n);
    return r.added < n ? (short(lock, items, id, n) ?? "No room") : r.items;
  }
  let list = items;
  let left = -n;
  for (let i = items.length - 1; i >= 0 && left; i--) {
    if (items[i].id !== id) continue;
    const k = Math.min(left, items[i].n);
    list = take(list, i, k);
    left -= k;
  }
  return left ? `Only ${-n - left} of it there` : list;
}
/** A mod gives a person n of a thing for their free places, or takes it from those and their hands: why not, or null. */
export function grant(b: Bearer, id: string, n: number): string | null {
  const k = kitOf(b);
  if (n > 0 && (packsOf(id)?.volume ?? 0) > MOST_FREE)
    return `Too big for a free place (${MOST_FREE} L at most)`;
  // (what is in the hands goes last, as one more entry)
  const all = n < 0 && k.hands ? [k.hands, ...k.items] : k.items;
  const r = changedList(POCKETS, all, id, n);
  if (typeof r === "string") return r;
  if (n < 0 && k.hands) {
    const had = k.hands;
    const before = k.items.reduce((s, i) => s + (i.id === id ? i.n : 0), 0);
    const fromHands = had.id === id ? Math.max(0, -n - before) : 0;
    k.items = changedList(POCKETS, k.items, id, n + fromHands) as Item[];
    if (fromHands >= had.n) delete k.hands;
    else k.hands = { ...had, n: had.n - fromHands };
  } else k.items = r;
  keep(b, k);
  return null;
}
/** One of what is in their hands is used up. */
export function spendHeld(b: Bearer, id: string): boolean {
  const k = kitOf(b);
  if (k.hands?.id !== id) return false;
  if (k.hands.n > 1) k.hands.n--;
  else delete k.hands;
  keep(b, k);
  return true;
}
/** Uses up one repair kit from the pockets, if there is one. */
export function useKit(b: Bearer): boolean {
  const at = b.kit?.items.findIndex((i) => i.id === REPAIR) ?? -1;
  if (at < 0) return false;
  const k = kitOf(b);
  k.items = take(k.items, at, 1);
  keep(b, k);
  return true;
}

/** The samples and the other things people carry, aboard or outside, as a list: for what a ship is worth and what it brought. */
export function carried(crew: {
  aboard: readonly { kit?: unknown }[];
  out: readonly { kit?: unknown }[];
}): Item[] {
  return [...crew.aboard, ...crew.out].flatMap((p) => {
    const k = soundKit(p.kit);
    return k ? [...k.items, ...(k.hands ? [k.hands] : [])] : [];
  });
}
/** A kit from somewhere that may not be sound (a file, an old save): the kit with what is wrong with it left out. */
export function soundKit(raw: unknown): Kit | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as {
    worn?: unknown;
    items?: unknown;
    hands?: unknown;
    took?: unknown;
  };
  const worn = Array.isArray(r.worn)
    ? ORDER.filter((w) => (r.worn as unknown[]).includes(w))
    : [];
  const items = cleanItems(r.items) ?? [];
  const hands = cleanItems(r.hands ? [r.hands] : [])?.[0];
  // Nothing worn and nothing said of it: as if nothing were known, not as if they had taken everything off.
  if (!Array.isArray(r.worn)) return undefined;
  const took = (Array.isArray(r.took) ? r.took : [])
    .filter(
      (t): t is Took =>
        !!t &&
        typeof t.id === "string" &&
        t.id.length < 80 &&
        typeof t.ship === "string" &&
        t.ship.length < 60 &&
        Number.isInteger(t.n) &&
        t.n > 0 &&
        t.n < 1000,
    )
    .map((t) => ({ id: t.id, n: t.n, ship: t.ship }))
    .slice(0, 16);
  return { worn, items, ...(hands && { hands }), ...(took.length && { took }) };
}

declare module "./craft" {
  interface CCrew {
    /** What they wear and carry, if it is not all as they started. */
    kit?: Kit;
  }
}

/** A ship's state from a file, with every kit in its crew sound. */
export function soundKits<
  V extends { state: { crew?: { aboard: object[]; out: object[] } } },
>(v: V): V {
  const crew = v.state.crew;
  if (!crew || ![...crew.aboard, ...crew.out].some((p) => "kit" in p)) return v;
  const fix = <P extends object>(p: P): P => {
    if (!("kit" in p)) return p;
    const { kit, ...rest } = p as P & { kit: unknown };
    const k = soundKit(kit);
    return (k ? { ...rest, kit: k } : rest) as P;
  };
  return {
    ...v,
    state: {
      ...v.state,
      crew: { ...crew, aboard: crew.aboard.map(fix), out: crew.out.map(fix) },
    },
  };
}
