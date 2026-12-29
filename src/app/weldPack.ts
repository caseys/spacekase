import { hoseLine } from "./hose";
import { PACK_DV } from "../sim/eva";
import { compile, type Craft, type CraftPart } from "../vessel/craft";
import { restaged, type Side } from "../vessel/dock";
import { defOf, lockerOf, room } from "../vessel/inventory";
import type { Item } from "../vessel/items";
import { shift, type Place } from "../vessel/kit";
import { cantTake, carry, grab, take } from "../vessel/weld";
import { ordered, type Waited } from "./simLink";
import { craft, evaId, flown, live, snap } from "./ctx";

/** Where a part packed by the welding tool goes: a free place of the one who holds it, or the locker of a part (its id in the design). */
export type PackDest = { at: "pocket" } | { at: "part"; partId: number };
/** A packed part that is unpacked onto a ship: where it lies now (a free place, or an entry of a locker of the part with this id). */
export interface Unpack {
  id: string;
  from: Place;
  partId?: number;
}
interface Plan {
  from: string | null;
  heads: number[];
  g: number;
  lift: number;
  to: object;
  unpack?: Unpack;
}

/** The thing a held piece makes if it is packed, or why it can't be: one small part, with no fuel, stores or locker contents in it. */
export function packItem(x: Side): Item | string {
  const [p] = x.craft.parts;
  if (x.craft.parts.length !== 1 || x.craft.bundle?.length !== 1)
    return "Only one small part at a time can be packed";
  const d = defOf(p.part);
  if (!d?.packs) return `${d?.name ?? "It"} is too big to pack`;
  if (d.prop > 0 || (d.mono ?? 0) > 0 || Object.keys(d.carries ?? {}).length)
    return "It holds fuel or stores: it can't be packed";
  if (d.holds && Object.keys(d.holds).length)
    return "It holds stores: it can't be packed";
  if (x.s.inv?.[0]?.length || p.inv?.length)
    return "Take what is in its locker out first";
  // What it keeps: the charge it holds, and whether it is broken. (Fuel stays out: nothing that holds any is packed.)
  const charge = Math.round(x.s.power?.charge ?? 0);
  const broken = !!x.s.broken?.includes(0);
  // A parachute: opened once, cut loose too (it wants repacking), or torn.
  const t = x.s.chuteT?.[0];
  const torn = t === -Infinity;
  const used = t !== undefined && t > -Infinity;
  return {
    id: p.part,
    n: 1,
    ...((charge > 0 || broken || torn || used) && {
      kept: {
        ...(charge > 0 && { charge }),
        ...(broken && { broken }),
        ...(torn && { torn }),
        ...(used && { used }),
      },
    }),
  };
}

/** Where a thing goes that somebody outside packs: their free places if it fits, else a locker within their reach (null: nowhere). */
export function packDest(item: Item, who: string | null): PackDest | string {
  const o = snap?.crew.out.find((x) => x.id === who);
  if (!snap || !o) return "Nobody is outside to pack it";
  const bearer = { kit: structuredClone(o.kit) };
  const put = shift(
    bearer,
    null,
    { at: "ground", item },
    { at: "pocket", i: 0 },
    1,
    PACK_DV,
    0,
  );
  if (put.ok) return { at: "pocket" };
  for (const i of snap.crew.near?.[o.id] ?? []) {
    const lock = lockerOf(craft.parts[i]?.def ?? "");
    const held = snap.inv?.[i] ?? craft.parts[i]?.inv ?? [];
    if (lock && room(lock, held, item.id) >= 1)
      return { at: "part", partId: flown.parts[i].id };
  }
  return put.ok ? "No room for it" : `No room for it: ${put.why}`;
}
/** A part as it is when it is new: a piece for the welding tool to hold, in the state of the ship it will be welded to (nothing in its tanks or cells). */
export function freshPiece(lead: Side, id: string, kept?: Item["kept"]): Side {
  const d = defOf(id)!;
  const part: CraftPart = {
    id: 1,
    part: id,
    parent: -1,
    node: "top",
    pos: [0, 0, 0],
    rot: 0,
    stage: -1,
    sym: 0,
  };
  const craft: Craft = {
    name: d.name,
    parts: [part],
    bundle: [1],
    ...(lead.craft.told ? { told: true as const } : {}),
  };
  const c = compile(craft);
  const s = carry(
    c,
    restaged([{ parts: craft.parts, k: lead.s.stageIdx }]),
    [],
    lead,
  );
  Object.assign(s, {
    throttle: 0,
    sas: "stability",
    w: [0, 0, 0],
    pad: null,
    plugins: {},
    strength: 1,
    rcsOn: false,
    orbited: true,
  });
  delete s.crew;
  delete s.parcels;
  delete s.dock;
  // What it kept: charge as far as it has room for, and damage.
  if (s.power && Number(kept?.charge) > 0) {
    s.power.charge = Math.min(Number(kept!.charge), s.power.cap);
    s.power.dead = false;
  }
  if (kept?.broken) s.broken = [0];
  if (c.chutes.length && (kept?.torn || kept?.used))
    s.chuteT = c.chutes.map(() => (kept.torn ? -Infinity : s.t));
  return { name: d.name, craft, c, s };
}

/** The thing that lies in a free place of the one outside, or in the locker of part `part`, as it is now. */
function lies(from: Place, part?: number): Item | undefined {
  if (from.at === "pocket")
    return snap?.crew.out.find((e) => e.id === evaId)?.kit?.items[from.i];
  if (from.at !== "part" || part === undefined) return undefined;
  return (snap?.inv?.[part] ?? craft.parts[part]?.inv)?.[from.i];
}

/** What a job takes: a piece off a ship (or a new one from a packed thing), or why it can't be done. */
function gotPiece(
  x: Side,
  j: Plan,
  first?: Side,
): { rest: Side | null; piece: Side } | string {
  if (j.unpack && first) return { rest: x, piece: first };
  if (j.unpack) {
    const u = j.unpack;
    const it = lies(
      u.from,
      u.partId === undefined
        ? undefined
        : flown.parts.findIndex((p) => p.id === u.partId),
    );
    if (it?.id !== u.id) return "It is not there any more";
    return { rest: x, piece: freshPiece(x, u.id, it.kept) };
  }
  const at = x.craft.parts.findIndex((p) => p.id === j.heads[0]);
  if (at < 0) return "It is gone";
  const b = grab(x, at);
  const why = cantTake(x, b, j.g, j.from === null, j.lift);
  if (why) return why;
  if ("pack" in j.to && b.whole) return "That is all there is of the ship";
  const got = take(x, b);
  if ("pack" in j.to) {
    const item = packItem(got.piece);
    if (typeof item === "string") return item;
  }
  return got;
}

/** The line that says what was done. */
export const said = (j: Plan, name: string) =>
  j.unpack
    ? `Unpacked and welded on: ${name}`
    : "pack" in j.to
      ? `Packed: ${name}`
      : "ship" in j.to
        ? `Welded on: ${name}`
        : `${name} ${"space" in j.to ? "let go" : "set down"}`;

const indexOf = (partId?: number) =>
  partId === undefined
    ? undefined
    : flown.parts.findIndex((p) => p.id === partId);
/** The order that puts the packed thing in (pack), or takes the unpacked one out (unpack); back: the other way round, to undo it. */
function orderFor(j: Plan, item: Item, back: boolean): Waited {
  const who = evaId!;
  if (j.unpack) {
    const u = j.unpack;
    const part = indexOf(u.partId);
    return back
      ? {
          type: "carry",
          id: who,
          part,
          from: { at: "ground", item },
          to: u.from,
          n: 1,
        }
      : { type: "spend", id: who, part, from: u.from, thing: u.id };
  }
  const d = (j.to as { pack: PackDest }).pack;
  const part = d.at === "part" ? indexOf(d.partId) : undefined;
  const at: Place =
    d.at === "part" ? { at: "part", i: -1 } : { at: "pocket", i: -1 };
  return back
    ? { type: "spend", id: who, part, from: at, thing: item.id }
    : {
        type: "carry",
        id: who,
        part,
        from: { at: "ground", item },
        to: d.at === "part" ? { at: "part", i: 0 } : { at: "pocket", i: 0 },
        n: 1,
      };
}
/** What the sim has taken or put away for a job, to be put back if nothing comes of it. (Once unpacked it lies nowhere to be read from.) */
const moved = new WeakMap<Plan, Item>();
/** The thing that is packed or unpacked in this job, as it is now (before the sim has done anything). */
function thingOf(j: Plan, piece: Side): Item | string {
  if (!j.unpack) return packItem(piece);
  const u = j.unpack;
  const it = lies(u.from, indexOf(u.partId));
  return it?.id === u.id ? it : "It is not there any more";
}
/**
 * Packing or unpacking: the sim takes the unpacked thing out of where it lies (within reach), or puts the packed one in, first.
 * Only when it has done that does the ship change; then the ship is read again (the people on it have changed). null: not a job
 * of that kind. A string: why not, and nothing was changed.
 */
export async function tookFirst(
  j: Plan,
  from: Side | null,
  again: () => Promise<Side | null>,
): Promise<{ rest: Side | null; piece: Side } | string> {
  const got = from ? gotPiece(from, j) : "It is gone";
  if (typeof got === "string") return got;
  if (!j.unpack && !("pack" in j.to)) return got;
  const { piece } = got;
  const item = thingOf(j, piece);
  if (typeof item === "string") return item;
  const w = await ordered(
    orderFor(j, item, false),
    `${j.unpack ? "unpacking" : "packing"} ${piece.name}`,
  );
  if (!w.ok) return w.why ?? "It can't be done from here";
  moved.set(j, { ...item, n: 1 }); // (one of a heap)
  const x = await again().catch((e: unknown) => {
    console.error("The ship can't be read again", e);
    return null;
  });
  const next = x ? gotPiece(x, j, piece) : "It is gone";
  return typeof next === "string" ? undone(j, piece, next) : next;
}
/** What was done first is undone: it goes back where it was. */
export async function undone(j: Plan, piece: Side, why: string) {
  const item = moved.get(j);
  if (!item) return why;
  moved.delete(j);
  const w = await ordered(
    orderFor(j, item, true),
    `putting ${piece.name} back`,
  );
  return w.ok
    ? why
    : `${why}. ${piece.name} couldn't be put back${w.why ? `: ${w.why}` : ""}`;
}

let beam: { unpack(piece: Side, from: Unpack): void } | null = null;
/** main.ts gives the welding tool. */
/** The welding tool, and the scene the hose's line is drawn in. */
export const useBeam = (
  w: NonNullable<typeof beam>,
  scene: { add(o: typeof hoseLine.line): unknown },
) => {
  beam = w;
  scene.add(hoseLine.line);
};
/** Can a packed thing be unpacked onto a ship: it is a part of one (not a loose thing, a repair kit). */
export const welds = (id: string) => {
  const d = defOf(id);
  return !!d?.packs && !d.thing && !id.startsWith("own.");
};
/** Takes a packed part out of where it lies (a free place, or an entry of the locker of part `part`) into the beam of the welding tool. Why not: a line. */
export function unpackWith(
  id: string,
  from: Place,
  part?: number,
): string | null {
  const v = live.active;
  if (!v || !beam || !snap?.crew.out.some((o) => o.id === evaId))
    return "Go outside to weld it on";
  if (!welds(id)) return "That is not a part of a ship";
  const partId = part === undefined ? undefined : flown.parts[part]?.id;
  if (from.at === "part" && partId === undefined) return "Which locker?";
  beam.unpack(
    freshPiece(
      { name: v.name, craft: flown, c: craft, s: v.state },
      id,
      lies(from, part)?.kept,
    ),
    {
      id,
      from,
      ...(partId !== undefined && { partId }),
    },
  );
  return null;
}
