/**
 * items.ts: things to carry in the interface: what is carried (read in look.ts), `give_item` and `take_item`, the news
 * `itemUsed`, and the button that uses a thing.
 *
 * What it is for: a mod's items (plugins/items.ts) are carried like the game's own things; here a mod reads them, moves them
 * and hears when the player uses one. The sim owns what people and lockers hold, so changes go to it and wait for its word.
 * What it owns: those entries, the listing of what is carried, and using a thing. main.ts says where the flight is (`itemsFrom`).
 */
import type { CrewAction } from "../plugins/api";
import { crewMember } from "../crew/roster";
import { BODIES } from "../sim/bodies";
import { onSimEvent } from "../sim/events";
import { atBody } from "../sim/axis";
import type { Snapshot, ToSim } from "../sim/protocol";
import { norm } from "../sim/vec";
import { partDef } from "../vessel/catalog";
import { attachedAt, type Compiled } from "../vessel/craft";
import { defOf, lockerOf } from "../vessel/inventory";
import type { Item } from "../vessel/items";
import { WORN, kitOf, type Kit, type Place } from "../vessel/kit";
import { add } from "./door";
import type { NewsOf } from "./shape";
import type { Entry } from "./table";

interface ItemHost {
  /** The flight being flown; null outside one. */
  flight(): Snapshot | null;
  craft(): Compiled;
  send(m: ToSim): void;
  /** Things are earned in this world. */
  earned(): boolean;
  gesture(id: string, what: "kneel" | "work" | "wave" | "thumb"): void;
  /** Tells the news `itemUsed`, to built-in and walled mods. */
  used(info: object): void;
}
let host: ItemHost | null = null;
export const itemsFrom = (h: ItemHost) => {
  host = h;
};

interface Thing {
  id: string;
  name: string;
  count: number;
}
export interface Carried {
  people: { who: string; things: Thing[] }[];
  lockers: {
    part: number;
    name: string;
    slots: number;
    volume: number;
    things: Thing[];
  }[];
}
/** A list by thing: what keeps a state of its own is counted with the rest of its kind. */
function things(items: readonly Item[]): Thing[] {
  const n = new Map<string, number>();
  for (const i of items) n.set(i.id, (n.get(i.id) ?? 0) + i.n);
  return [...n].map(([id, count]) => ({
    id,
    name: defOf(id)?.name ?? "Unknown thing",
    count,
  }));
}
const nameOf = (id: string) => crewMember(id)?.name ?? id;
const people = (s: Snapshot): { id: string; kit?: Kit }[] => [
  ...s.crew.aboard,
  ...s.crew.out,
];

/** What the ship flown and its people carry now, `{}` with none flown. */
export function carriedNow(): { carried?: Carried } {
  const s = host?.flight();
  if (!s) return {};
  const c = host!.craft();
  return {
    carried: {
      people: people(s).map((p) => {
        const k = kitOf(p);
        return {
          who: nameOf(p.id),
          things: things([
            ...k.worn.map((w) => ({ id: WORN[w], n: 1 })),
            ...k.items,
            ...(k.hands ? [k.hands] : []),
          ]),
        };
      }),
      lockers: c.parts.flatMap((p, i) => {
        const lock = lockerOf(p.def);
        if (!lock || !attachedAt(c, p.seg, s.stageIdx)) return [];
        return [
          {
            part: i,
            name: partDef(p.def).name,
            slots: lock.slots,
            volume: lock.volume,
            things: things(s.inv?.[i] ?? p.inv ?? []),
          },
        ];
      }),
    },
  };
}

/** (below 0, so that no other order's token is the same) */
let tokens = 0;
/** Sends the sim an order with a token and waits for its word: null if it was done, else why not. */
function ordered(make: (token: number) => ToSim): Promise<string | null> {
  return new Promise((done) => {
    const token = --tokens;
    const end = (why: string | null) => {
      off();
      clearTimeout(t);
      done(why);
    };
    const off = onSimEvent((e) => {
      if (e.type === "moved" && e.token === token)
        end(e.ok ? null : (e.why ?? "It wasn't done"));
    });
    const t = setTimeout(() => end("No answer from the flight"), 5000);
    host!.send(make(token));
  });
}

/** give_item (sign 1) and take_item (sign -1). who: a person's name, or a part's index. */
async function change(
  item: string,
  who: string | number,
  count: number,
  sign: 1 | -1,
) {
  const s = host?.flight();
  if (!s) throw new Error("No ship is flown");
  let to: { id?: string; part?: number };
  if (typeof who === "number") {
    if (!lockerOf(host!.craft().parts[who]?.def ?? ""))
      throw new Error("That part has no locker");
    to = { part: who };
  } else {
    const is = who.trim().toLowerCase();
    const p = people(s).find((x) => nameOf(x.id).toLowerCase() === is);
    if (!p) throw new Error(`Nobody called "${who}" is aboard or outside`);
    to = { id: p.id };
  }
  const why = await ordered((token) => ({
    type: "grant",
    ...to,
    item,
    n: sign * count,
    token,
  }));
  if (why) throw new Error(why);
}

const ITEM = {
  type: "string",
  description: "The thing's id, as <mod>.<name>",
} as const;
const WHO = {
  type: "string",
  or: "number",
  description: "A person's name, or the index of a part with a locker",
} as const;
const COUNT = {
  type: "number",
  optional: true,
  min: 1,
  max: 1000,
  description: "How many (1)",
} as const;
const countOf = (n: unknown) => {
  if (n !== undefined && !Number.isInteger(n))
    throw new Error('"count" must be a whole number');
  return (n as number | undefined) ?? 1;
};

add(
  {
    name: "give_item",
    kind: "command",
    group: "build",
    in: { item: ITEM, to: WHO, count: COUNT },
    about:
      "Puts a thing in a person's free places or a locker of the ship flown, all of them or none: slots, liters and kg count. Where things are earned, only the mod's own items.",
  },
  async (args, c) => {
    const { item, to, count } = args as {
      item: string;
      to: string | number;
      count?: number;
    };
    const d = defOf(item);
    if (!d) throw new Error(`There is no item "${item.slice(0, 80)}"`);
    if (!d.packs) throw new Error(`${d.name} can't be packed`);
    if (host?.earned() && !(d.item && d.plugin === c.id))
      throw new Error(
        "Where things are earned, only the mod's own items can be given",
      );
    await change(item, to, countOf(count), 1);
    return "Given";
  },
);
add(
  {
    name: "take_item",
    kind: "command",
    group: "build",
    in: { item: ITEM, from: WHO, count: COUNT },
    about:
      "Takes a thing from a person (free places and hands, not what they wear) or a locker of the ship flown, all of them or none.",
  },
  async (args) => {
    const { item, from, count } = args as {
      item: string;
      from: string | number;
      count?: number;
    };
    await change(item, from, countOf(count), -1);
    return "Taken";
  },
);

const usedNews = {
  name: "itemUsed",
  kind: "news",
  group: "look",
  in: {
    id: ITEM,
    who: { type: "string", description: "Who used it, by name" },
    where: {
      type: "string",
      enum: ["outside", "inside"],
      description: "Outside the ship, or aboard it",
    },
    place: {
      type: "object",
      optional: true,
      description: "Outside: where they were",
      shape: {
        body: { type: "number", description: "The body's id" },
        at: {
          type: "array",
          items: { type: "number" },
          description: "[x, y, z] from its middle, length 1, turning with it",
        },
      },
    },
  },
  about: "A person has used a thing that has `use`.",
} as const satisfies Entry;
declare module "./types" {
  interface News extends NewsOf<typeof usedNews> {}
}
add(usedNews);

/** A person uses a thing of theirs, or one in a locker they reach (part): one is gone if it spends, and the mods hear of it. */
export async function useThing(
  id: string,
  from: Place,
  item: string,
  part?: number,
) {
  const use = defOf(item)?.item?.use;
  const s = host?.flight();
  if (!use || !s) return;
  const out = s.crew.out.find((o) => o.id === id);
  if (out && use.gesture) host!.gesture(id, use.gesture);
  if (use.spends) {
    const why = await ordered((token) => ({
      type: "spend",
      id,
      part,
      from,
      thing: item,
      used: true,
      token,
    }));
    if (why) return; // (the sim has said why)
  }
  host!.used({
    id: item,
    who: nameOf(id),
    where: out ? "outside" : "inside",
    ...(out && {
      place: {
        body: out.body,
        at: norm(atBody(BODIES[out.body], s.t, out.r)),
      },
    }),
  });
}

/** The button of somebody outside for the first thing in their hands or free places that has a use. */
export function useActions(o: { id: string; kit?: Kit }): CrewAction[] {
  const k = kitOf(o);
  const all: [Item, Place][] = [
    ...(k.hands ? [[k.hands, { at: "hands" }] as [Item, Place]] : []),
    ...k.items.map((x, i) => [x, { at: "pocket", i }] as [Item, Place]),
  ];
  for (const [x, from] of all) {
    const use = defOf(x.id)?.item?.use;
    if (use)
      return [
        {
          key: "Z",
          label: use.label,
          act: () => void useThing(o.id, from, x.id),
        },
      ];
  }
  return [];
}
