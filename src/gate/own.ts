/**
 * own.ts: what the game keeps for a mod (the plan's 2.6 and "What our mods need", row 2): its data in the world, its settings,
 * and the news of its alarms.
 *
 * What it is for: a walled mod can't write to the save or the browser, so the host keeps it. Each mod's `world` goes with the
 * world's save (an online world sends it along) and its `settings` stay in the player's browser for every world, as before.
 * What it owns: the values `kept_world`, `kept_settings` and `numbers` (what a mod measures, for others to read), the command `kept` that gives both back at start, and the news
 * `alarm`. (The alarm commands are in src/app/worldCommands.ts, in this group.) main.ts says where the world's data lives.
 */
import { keepSettings, settingsOf } from "../plugins/settings";
import { addReading } from "../plugins/commands";
import { installed, optionOn } from "../plugins/manifests";
import { add, type Caller } from "./door";
import { maybe, typed, type NewsOf, type ValuesOf } from "./shape";
import type { Entry } from "./table";

/** The most one of them may be. */
const MOST = 256_000;
/** The most a mod may keep on one ship or base. */
const MOST_ON = 16_000;

interface OwnHost {
  /** A mod's data in the world being played (kept with its save). */
  world(id: string): Record<string, any>;
  keep(): void;
  /** A mod's data on a saved ship or a launch site, by name. Throws if there is none. */
  onShip(name: string): Promise<DataOn>;
  onBase(name: string): Promise<DataOn>;
}
/** What the game holds on a ship or a base: each mod's data by id, and how to keep a change. */
export interface DataOn {
  data: Record<string, Record<string, any>>;
  keep(): Promise<void> | void;
}
let host: OwnHost | null = null;
/** Says where the world's data is. Done once, by main.ts. */
export const ownFrom = (h: OwnHost) => {
  host = h;
};
const need = () => {
  if (!host) throw new Error("The game is still loading");
  return host;
};

/** Who may keep: a mod, or a built-in one, by its id. */
function owner(c: Caller) {
  if (c.who !== "mod" && c.who !== "builtin")
    throw new Error("Only a mod keeps data of its own");
  return c.id;
}
/** Replaces what is in `mine` by `data`, in place (the game holds on to the object). */
function replace(mine: Record<string, any>, data: unknown) {
  const text = JSON.stringify(data);
  if (text.length > MOST) throw new Error(`Over ${MOST / 1000} KB`);
  for (const k of Object.keys(mine)) delete mine[k];
  Object.assign(mine, JSON.parse(text));
}

const DATA = {
  data: { type: "object", description: "Plain data (JSON), up to 256 KB" },
} as const;
const KEPT = {
  world: { type: "object", description: "As kept_world last set it" },
  settings: { type: "object", description: "As kept_settings last set it" },
} as const;

add(
  {
    name: "kept_world",
    kind: "value",
    group: "own",
    in: DATA,
    rate: { perMinute: 60 },
    about:
      "The mod's own data in the world being played, whole: kept with the world's save. Once a second at most, 256 KB.",
  },
  (is, c) => {
    if (is === null) return; // taken back, or the mod is off: what was kept stays
    const id = owner(c);
    replace(need().world(id), is.data);
    need().keep();
  },
);
/** The most numbers of one mod. */
const MOST_NUMBERS = 20;
/** Each mod's numbers as it last said them, and how to take each away. */
const numbers = new Map<
  string,
  Map<string, { now: number | null; off: () => void }>
>();
const NUMBERS = {
  name: "numbers",
  kind: "value",
  group: "own",
  in: {
    values: typed<Record<string, number | null>>(
      "{ name: a number, or null for none now }",
    ),
    about: maybe(
      typed<Record<string, string>>("{ name: what it is, and its unit }"),
    ),
  },
  about:
    "Numbers of the mod's own, in the flight state as `<id>.<name>`: an AI agent is told them, and `waitUntil` compares them like the game's (\"autopilot.on < 1\"). At most 20. One left out is gone.",
} as const satisfies Entry;
declare module "./types" {
  interface Values extends ValuesOf<typeof NUMBERS> {}
}
add(NUMBERS, (is, c) => {
  const id = owner(c);
  const mine = numbers.get(id) ?? new Map();
  numbers.set(id, mine);
  const now = Object.entries((is?.values ?? {}) as Record<string, unknown>);
  if (now.length > MOST_NUMBERS)
    throw new Error(`At most ${MOST_NUMBERS} numbers`);
  for (const [name, v] of now)
    if (!/^[\w-]{1,20}$/.test(name) || (v !== null && !Number.isFinite(v)))
      throw new Error(`"${name}" must be a number or null, its name short`);
  for (const [name, n] of mine)
    if (!now.some(([k]) => k === name)) {
      n.off();
      mine.delete(name);
    }
  for (const [name, v] of now) {
    const had = mine.get(name);
    if (had) had.now = v;
    else {
      const n = { now: v as number | null, off: () => {} };
      n.off = addReading(
        `${id}.${name}`,
        String(is.about?.[name] ?? name).slice(0, 200),
        () => n.now,
      );
      mine.set(name, n);
    }
  }
});
add(
  {
    name: "kept_settings",
    kind: "value",
    group: "own",
    in: DATA,
    rate: { perMinute: 60 },
    about:
      "The mod's own choices, whole, for every world: kept in the player's browser. Once a second at most, 256 KB.",
  },
  (is, c) => {
    if (is === null) return;
    replace(settingsOf(owner(c)), is.data);
    keepSettings();
  },
);
add(
  {
    name: "kept",
    kind: "command",
    group: "own",
    out: KEPT,
    rate: { perMinute: 30 },
    about:
      "What the mod kept, { world, settings }: asked once at start, before the mod begins.",
  },
  (_, c) => {
    const id = owner(c);
    return { world: need().world(id), settings: settingsOf(id) };
  },
);

const WHICH = {
  ship: {
    type: "string",
    optional: true,
    description: "A saved ship's name",
  },
  base: {
    type: "string",
    optional: true,
    description: "A launch site's name",
  },
} as const;
/** The ship or base asked for, one of them. */
async function thing(args: { ship?: string; base?: string }) {
  if ((args.ship === undefined) === (args.base === undefined))
    throw new Error("Give a ship or a base, one of them");
  return args.ship !== undefined
    ? need().onShip(args.ship)
    : need().onBase(args.base!);
}
add(
  {
    name: "kept_on",
    kind: "command",
    group: "own",
    in: WHICH,
    rate: { perMinute: 60 },
    about:
      "The mod's own data on a saved ship or a launch site, as keep_on last set it ({} if none). No other mod's.",
  },
  async (args, c) => {
    const id = owner(c);
    return (await thing(args)).data[id] ?? {};
  },
);
add(
  {
    name: "keep_on",
    kind: "command",
    group: "own",
    in: {
      ...WHICH,
      data: {
        type: "object",
        description: "Plain data (JSON), up to 16 KB; {} takes it away",
      },
    },
    rate: { perMinute: 60 },
    about:
      "Keeps the mod's own data on a saved ship or a launch site, whole: it goes with the ship's design and the world's save, and the game never reads it. 16 KB.",
  },
  async (args, c) => {
    const id = owner(c);
    const a = args as { data: unknown };
    const text = JSON.stringify(a.data);
    if (text.length > MOST_ON) throw new Error(`Over ${MOST_ON / 1000} KB`);
    const on = await thing(args);
    if (text === "{}") delete on.data[id];
    else on.data[id] = JSON.parse(text);
    await on.keep();
    return "Kept";
  },
);

const alarmNews = {
  name: "alarm",
  kind: "news",
  group: "own",
  in: {
    id: { type: "string", description: "From list_alarms" },
    text: { type: "string", description: "What it is for" },
    at: { type: "number", description: "The moment, on the world's clock, s" },
    lead: { type: "number", description: "Told this long before, s" },
    ship: {
      type: "string",
      optional: true,
      description: "The ship it is about",
    },
    by: { type: "string", optional: true, description: "The mod that made it" },
    done: { type: "boolean", description: "Gone off" },
  },
  about: "An alarm has gone off.",
} as const satisfies Entry;
declare module "./types" {
  interface News extends NewsOf<typeof alarmNews> {}
}
add(alarmNews);

add(
  {
    name: "options",
    kind: "command",
    group: "own",
    rate: { perMinute: 60 },
    about:
      "The switches of the mod's own in the Mods list (its plugin.json `options`), each true or false as the player has set it. Ask again to hear of a change.",
  },
  (_, c) => {
    const id = owner(c);
    const all = installed.get(id)?.options ?? [];
    return JSON.stringify(
      Object.fromEntries(all.map((o) => [o.id, optionOn(id, o.id)])),
    );
  },
);
