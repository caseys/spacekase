/**
 * basePlan.ts: the buildings of a base written down as a list, and back. A building can be given with its place, or
 * without one: then it gets the nearest that will do. The rules are those of the builder's Infra tab.
 */
import {
  CELL,
  besideRunway,
  buildingOf,
  cantAll,
  cantStand,
  isKind,
  isRunway,
  isStrip,
  plot,
  roomOf,
  type BuildingKind,
  type Built,
} from "../terrain/base";
import { BERTHS, OUT } from "../terrain/ground";
import type { Placed } from "../terrain/sites";
import { cantLevel } from "./sites";
import { newId } from "./store";

/** By quarter turns (Built.turn). */
export const FACES = ["east", "north", "west", "south"] as const;
interface Item {
  /** Of one that stands there already: its name in the list. */
  id?: string;
  kind: BuildingKind;
  /** m from the pad's middle to its own. */
  north?: number;
  east?: number;
  faces?: (typeof FACES)[number];
  /** Its doors stand open. */
  open?: boolean;
}

/** The names they go by in the list: the kind, and a number from the second of it on. */
function names(list: Built[]): Map<string, Built> {
  const times = new Map<string, number>();
  return new Map(
    list.map((b) => {
      const n = (times.get(b.kind) ?? 0) + 1;
      times.set(b.kind, n);
      return [n > 1 ? `${b.kind}#${n}` : b.kind, b];
    }),
  );
}
export const toList = (list: Built[]): Item[] =>
  [...names(list)].map(([id, b]) => ({
    id,
    kind: b.kind,
    north: b.n,
    east: b.e,
    faces: FACES[b.turn],
    ...(b.open ? { open: true } : {}),
  }));

// ---- Reading a list ---------------------------------------------------------------------------------
function no(why: string): never {
  throw new Error(why);
}
const KEYS = ["id", "kind", "north", "east", "faces", "open"];
function itemOf(x: unknown, there: Map<string, Built>): Item {
  const given = (typeof x === "string" ? { kind: x } : x) as Record<
    string,
    unknown
  > | null;
  if (!given || typeof given !== "object" || Array.isArray(given))
    return no('Every building must be a kind, or { "kind": ..., ... }');
  const odd = Object.keys(given).find((k) => !KEYS.includes(k));
  if (odd)
    no(`A building can't have "${odd}". It can have: ${KEYS.join(", ")}`);
  const { id, north, east, faces, open } = given;
  const was = typeof id === "string" ? there.get(id) : undefined;
  if (id !== undefined && !was)
    no(
      `There is no ${JSON.stringify(id)} there. There are: ${[...there.keys()].join(", ") || "none"}. A new building has no "id"`,
    );
  const kind = given.kind ?? was?.kind;
  if (typeof kind !== "string" || !(isKind(kind) || was?.kind === kind))
    return no(
      `There is no building ${JSON.stringify(kind)}: see list_buildings`,
    );
  if (was && was.kind !== kind) no(`"${was.kind}" is no ${kind}`);
  if ((north === undefined) !== (east === undefined))
    no(`Give "${kind}" both "north" and "east", or neither`);
  for (const v of [north, east])
    if (v !== undefined && !Number.isFinite(v))
      no(`"north" and "east" of "${kind}" must be numbers, in meters`);
  if (faces !== undefined && !FACES.includes(faces as never))
    no(`"faces" must be one of: ${FACES.join(", ")}`);
  if (open && !buildingOf(kind).doors && !isRunway({ kind }))
    no(`"${kind}" has no doors to open`);
  return { ...given, kind };
}
const onGrid = (m: number) => Math.round(m / CELL) * CELL;

/** How long a search for a place works before the page gets a turn, ms: it changes when it answers, never what. */
const SLICE = 10;
/** A turn for the page. Not by timer: a page out of sight gets one a second. */
const breath = () =>
  new Promise<void>((ok) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      ok();
    };
    port2.postMessage(null);
  });
/** Places to try, those nearest to so many meters from the pad first. */
const spotsAt = (far: number) => {
  const step = 2 * CELL;
  const most = Math.floor(OUT / step);
  const out: [number, number][] = [];
  for (let i = -most; i <= most; i++)
    for (let j = -most; j <= most; j++) out.push([i * step, j * step]);
  return out
    .filter(([n, e]) => Math.hypot(n, e) <= OUT)
    .sort((a, b) => off(a, far) - off(b, far));
};
const off = (at: [number, number], far: number) =>
  Math.abs(Math.hypot(...at) - far);
const close = spotsAt(0);
/** A runway leaves room for what comes beside it, and round the pad. */
const away = spotsAt(200);
/** The ways it can face there: the pad first. */
function turns(n: number, e: number, faces: Item["faces"]): number[] {
  if (faces) return [FACES.indexOf(faces)];
  const first = Math.abs(n) > Math.abs(e) ? (n > 0 ? 3 : 1) : e > 0 ? 2 : 0;
  return [first, (first + 1) % 4, (first + 3) % 4, (first + 2) % 4];
}
const cant = (s: Placed, others: Built[], b: Built) =>
  cantStand(others, b) ?? cantLevel(s, b, [...others, b]);

/** A place for one that was given none: every spot is tried before there is none. */
async function findPlace(
  s: Placed,
  others: Built[],
  b: Built,
  faces: Item["faces"],
): Promise<Built> {
  let since = performance.now();
  const rest = async () => {
    if (performance.now() - since < SLICE) return;
    await breath();
    since = performance.now();
  };
  let why = "";
  const good = (c: Built) => {
    const bad = cant(s, others, c);
    why ||= bad ?? "";
    return !bad;
  };
  const spots = isStrip(b) ? away : close;
  // One with doors to a runway goes beside it, if there is room.
  if (BERTHS[b.kind] && !faces) {
    for (const [n, e] of spots) {
      const c = besideRunway(others, { ...b, n, e });
      if (c && good(c)) return c;
      await rest();
    }
  }
  // A runway lies west–east (turned 1 or 3) if there is room anywhere, else north–south.
  for (const odd of isStrip(b) && !faces ? [1, 0] : [null]) {
    for (const [n, e] of spots) {
      for (const turn of turns(n, e, faces)) {
        if (odd !== null && turn % 2 !== odd) continue;
        const c = { ...b, n, e, turn };
        if (good(c)) return c;
        await rest();
      }
    }
  }
  return no(
    `No place found for ${buildingOf(b.kind).name}${why ? ` (${why.toLowerCase()})` : ""}: give it one, or move something`,
  );
}

export interface Change {
  list: Built[];
  added: Built[];
  removed: Built[];
}
/** The base as a list says it; throws what is wrong with it. */
export async function fromList(s: Placed, given: unknown): Promise<Change> {
  if (!Array.isArray(given)) return no('"buildings" must be a list');
  const was = s.built ?? [];
  const there = names(was);
  const items = given.map((x) => itemOf(x, there));
  const ids = items.flatMap((i) => i.id ?? []);
  if (new Set(ids).size < ids.length) no("A building is in the list twice");
  const made = items.map((item) => {
    const old = item.id ? there.get(item.id)! : null;
    const placed = item.north !== undefined || !!old;
    const b: Built = {
      id: old?.id ?? newId(),
      kind: item.kind,
      n: onGrid(item.north ?? old?.n ?? 0),
      e: onGrid(item.east ?? old?.e ?? 0),
      turn: item.faces ? FACES.indexOf(item.faces) : (old?.turn ?? 0),
      ...((item.open ?? old?.open) ? { open: true as const } : {}),
      ...roomOf({ kind: item.kind, room: old?.room }),
    };
    return { b, item, old, placed };
  });
  for (const { b, old } of made)
    if (!old && buildingOf(b.kind).core)
      no(`${buildingOf(b.kind).name} comes with the base: it can't be put up`);
  const removed = was.filter((b) => !made.some((m) => m.old === b));
  const stays = removed.find((b) => buildingOf(b.kind).core);
  if (stays) no(`${buildingOf(stays.kind).name} can be moved, not removed`);

  // Those with a place first, then the others find theirs; a runway before what may stand beside it.
  const list = made.filter((m) => m.placed).map((m) => m.b);
  const moved = made.filter(
    ({ b, old, placed }) =>
      placed && (old?.n !== b.n || old.e !== b.e || old.turn !== b.turn),
  );
  for (const { b, item } of moved) {
    const why = cant(
      s,
      list.filter((o) => o !== b),
      b,
    );
    if (why) no(`${item.id ?? b.kind} at ${b.n} north, ${b.e} east: ${why}`);
  }
  const loose = made.filter((m) => !m.placed);
  loose.sort((a, b) => Number(isStrip(b.b)) - Number(isStrip(a.b)));
  for (const { b, item } of loose)
    list.push(await findPlace(s, list, b, item.faces));
  const why = cantAll(list);
  if (why && !cantAll(was)) no(why);
  return {
    list,
    added: list.filter((b) => !was.some((o) => o.id === b.id)),
    removed,
  };
}

/** The kinds there are, a line each. */
export const kindLine = (kind: BuildingKind): string => {
  const k = buildingOf(kind);
  const [ns, ew] = plot({ kind, turn: 0 });
  return `${kind}: ${k.name}, ${2 * ns} m across and ${2 * ew} m front to back. ${k.about}`;
};
