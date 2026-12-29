/**
 * page.ts: the page's entries (the plan's 1.1): what a mod says to the game's screen, as values and as news.
 *
 * What it is for: the game never calls a mod and waits. A mod says what holds (`p.set("camera", …)`), and the game
 * reads it where it draws; where the game needs an answer worked out for the moment (a part's menu, the soil) it
 * first tells the mod in news, and goes on with its own answer until the mod's value arrives.
 * What it owns: the entries (values of group "show", "fly" or "build", and the news), the check of each value's
 * insides, and the readers the game uses: `read`, `readLast` and the few that answer a question (`takesKey`,
 * `swapSound`, `hidesMessage`). A mod's values fall away with it (door.drop), and are not read for a mod that has
 * no place in this world.
 *
 * Values that hold rows, tabs, pages or actions hold functions too, so they have no rate: the gate can't tell
 * whether a new one differs. The rest are "change".
 */
import type { CrewAction } from "../plugins/api";
import { blackoutWhy, locksControl } from "../sim/blackout";
import { claimPages, areRows, type CockpitPage } from "../plugins/cockpitPages";
import { inWorld } from "../plugins/manifests";
import { isNum } from "../plugins/registry";
import { areTabs, type MapTab } from "../ui/modTabs";
import { add, heardBy, tell, valuesOf, type Caller } from "./door";
import { pricesFrom } from "../progress/parts";
import { PARTS } from "../vessel/catalog";
import { areLines } from "./lines";
import { canvasOf, overlayImage } from "./picture";
import "./scene";
import type { Group } from "./table";
import {
  maybe,
  numbers,
  strings,
  typed,
  typedList,
  type Field,
  type Row,
  type RowsOf,
  type Shape,
  type ValuesOf,
} from "./shape";
import type { Quat, Vec3 } from "../sim/vec";
import type { Craft } from "../vessel/craft";
import type { PartDef } from "../vessel/catalog";
import type { MusicState } from "../music/score";
import { asRows } from "../ui/modPanels";
import type { MenuRow } from "../ui/partMenu";
import type { Song } from "../music/score";
import type { MapOverlay } from "../render/mapOverlay";
import type { Soil } from "../science/notebook";
import type { Readout } from "../ui/hud";
import type { JoinedLine } from "./lines";
import type { Values } from "./types";
import type * as THREE from "three/webgpu";

/** Every mod's value for a name, in the order they were first set, for the mods that have a place in this world. */
export function read<N extends keyof Values>(name: N): Values[N][] {
  return [...valuesOf(name)]
    .filter(([id]) => inWorld(id))
    .map(([, v]) => v as Values[N]);
}
/** The newest mod's value for a name, or undefined. (Asked every frame: it makes nothing.) */
export function readLast<N extends keyof Values>(
  name: N,
): Values[N] | undefined {
  const all = valuesOf(name);
  let last: unknown;
  if (all.size) for (const [id, v] of all) if (inWorld(id)) last = v;
  return last as Values[N] | undefined;
}

/** The least weather there is where the ship is, by every mod that says: the most any asks for, part by part. */
export function leastWeather() {
  const least = { rain: 0, snow: 0, ground: 0 };
  for (const w of read("weather"))
    for (const k of Object.keys(least) as (keyof typeof least)[])
      least[k] = Math.max(least[k], w[k] ?? 0);
  return least;
}

/** Why the player can't give orders, named by the mod that says so ("comms: No signal"), or null. The newest mod's wins. */
export function cutOff(): string | null {
  const all = valuesOf("no_control");
  if (!all.size) return null;
  const last = [...all].filter(([id]) => inWorld(id)).at(-1);
  return last ? `${last[0]}: ${(last[1] as { why: string }).why}` : null;
}

/** Why a mod's lock holds ("tour: No going back"), or null when none does. Any mod's locks; the newest mod's reason is said. */
export function lockedWhy(name: "dock_lock" | "no_revert"): string | null {
  const last = [...valuesOf(name)].filter(([id]) => inWorld(id)).at(-1);
  return last ? `${last[0]}: ${(last[1] as { reason: string }).reason}` : null;
}

// What parts cost, by the mods' factors (by part id, or by kind of part). Factors multiply.
pricesFrom((id) => {
  const all = read("prices");
  if (!all.length) return 1;
  const kind = PARTS.find((p) => p.id === id)?.kind ?? "";
  return all.reduce(
    (f, { parts }) =>
      f *
      (Object.hasOwn(parts, id)
        ? parts[id]
        : Object.hasOwn(parts, kind)
          ? parts[kind]
          : (parts.all ?? 1)),
    1,
  );
});

let saidLast = { text: "", at: -Infinity };
/** News `said`: the game has shown the player a message. The same one over and over is told once. */
export function saidNews(text: string, from?: string) {
  if (!heardBy("said")) return;
  const at = performance.now();
  const again = text === saidLast.text && at - saidLast.at < 1000;
  saidLast = { text, at };
  if (!again) tell("said", from ? { text, from } : { text });
}

/** Why the ship takes no orders (a mod's `no_control`, or a comms blackout with nobody aboard: src/sim/blackout.ts), and whether it is in blackout at all. */
export function ordersNow(
  s: { mode: string; crew: { aboard: unknown[] } } | null,
): { why: string | null; dark: boolean } {
  if (!s || s.mode === "destroyed") return { why: null, dark: false };
  const b = readLast("blackout");
  const dark = locksControl(!!b, s.crew.aboard.length > 0);
  return {
    dark,
    why: dark ? `comms: ${blackoutWhy(b?.length)}` : cutOff(),
  };
}

/** The navball's face a mod drew, or null for the game's own (or while its picture isn't decoded yet). */
export function navballFace(): HTMLCanvasElement | null {
  const last = [...valuesOf("navball_face")].at(-1);
  return last
    ? canvasOf(last[0], (last[1] as { picture: string }).picture)
    : null;
}

/** Does a mod take this key (`keys`)? Then the game leaves it alone. */
export const takesKey = (code: string, shift: boolean) =>
  code !== "Escape" &&
  read("keys").some((v) => v.codes.includes(shift ? `Shift+${code}` : code));
/** What to play in place of a sound: its id, or null for silence. The newest mod that says something about it decides. */
export function swapSound(id: string): string | null {
  for (const v of read("sounds").reverse())
    if (Object.hasOwn(v.swap, id)) return v.swap[id] || null;
  return id;
}
/** Does a mod hide this message? */
export const hidesMessage = (text: string) =>
  read("hide_messages").some((v) => v.containing.some((x) => text.includes(x)));

/** Refused unless it holds. */
const must = (ok: boolean, why: string) => void (ok || bad(why));
const bad = (why: string): never => {
  throw new Error(why);
};
const array = (v: unknown, what: string) =>
  Array.isArray(v) || bad(`${what} must be a list`);
const nums = (v: unknown, n: number, what: string) =>
  (Array.isArray(v) && v.length === n && v.every(isNum)) ||
  bad(`${what} must be ${n} numbers`);
const record = (v: unknown, what: string) =>
  (typeof v === "object" && v !== null && !Array.isArray(v)) ||
  bad(`${what} must be an object`);
const text = (v: unknown) => typeof v === "string";

/** 0 to 1, and left out for what the game has. */
const share = (description: string) =>
  maybe({ type: "number", min: 0, max: 1, description });

type Check = (is: any, c: Caller) => void;
/** Adds the value; what comes back is its name and shape, for the types (`Values`). */
function value<const N extends string, const S extends Shape>(
  name: N,
  group: Group,
  about: string,
  input: S,
  check: Check,
  rate?: "change",
) {
  add({ name, kind: "value", group, rate, in: input, about }, (is, c) => {
    if (is !== null) check(is, c);
  });
  return { name, in: input };
}
/** A field of what the game never looks inside, checked by the entry. */
const any = (description: string, optional = false) =>
  ({ type: "object", description, optional }) as const;

/**
 * Every value of the page: the shape of each is written here and nowhere else (the types of what the game reads and a mod
 * sets, `Values`, are made from it), with one line in src/gate/surface.ts. A file of its own adds its entries to `Values` itself.
 */
export const pageValues = [
  value(
    "camera",
    "show",
    "The flight camera, relative to the vessel, world axes: position, rotation (quaternion), fov in degrees. map: it is for the map's view.",
    {
      position: typed<Vec3>("[x, y, z] m"),
      rotation: typed<Quat>("[x, y, z, w]"),
      fov: { type: "number", description: "Degrees", min: 1, max: 179 },
      map: { type: "boolean", optional: true },
    },
    (v) => {
      nums(v.position, 3, "position");
      nums(v.rotation, 4, "rotation");
    },
    "change",
  ),
  value(
    "weather",
    "show",
    "The least weather where the ship is, 0 to 1 each: give those you want (API 6; before it, snow and ground both). The game's own, or another mod's, wins where it is more. Clouds gather for the rain. It is for the eye and ear: it doesn't change how a ship flies.",
    {
      rain: share("How hard it rains (API 6)"),
      snow: share("How hard it snows"),
      ground: share("How much snow lies on the ground"),
    },
    () => {},
    "change",
  ),
  value(
    "snow_lights",
    "show",
    "Coloured lights strung over the snow, seen from 3 km off and more: colors, 1 to 8 (0xrrggbb), and much, how many places for a light have one, 0 to 1.",
    {
      colors: numbers("A list of colours, 0xrrggbb"),
      much: { type: "number", min: 0, max: 1 },
    },
    (v) => {
      array(v.colors, "colors");
      must(
        v.colors.length >= 1 &&
          v.colors.length <= 8 &&
          v.colors.every((c: any) => isNum(c) && c >= 0 && c <= 0xffffff),
        "colors must be 1 to 8 colours, 0xrrggbb",
      );
    },
    "change",
  ),
  value(
    "ground_sparkle",
    "show",
    "Far ground glitters as the world turns: its detail is kept until it is finer than a pixel, as some worlds have it. on: true; none takes it back.",
    { on: { type: "boolean" } },
    () => {},
    "change",
  ),
  value(
    "calendar",
    "show",
    "The date the seasons go by: how far through a year, 0 to 1 from the first day of northern spring. None takes it back.",
    { through: { type: "number", min: 0, max: 1 } },
    () => {},
    "change",
  ),
  value(
    "map_lines",
    "show",
    "Lines to draw in the map: { color, opacity?, from, to }. An end is a place [x, y, z], or what it joins, which the game finds every frame: { ship: id }, { body: id } or { site: id }.",
    { lines: typedList<JoinedLine>("A list of lines") },
    (v) => areLines(v.lines),
  ),
  value(
    "map_tabs",
    "show",
    "Tabs in the map's palette, beside Maneuver and Transfer: { title, rows, about? }. The rows are a panel's; one with an id comes back as news `press`.",
    { tabs: typedList<MapTab>("A list of tabs") },
    (v, c) => {
      must(areTabs(v.tabs), "A tab needs a title and rows");
      for (const t of v.tabs) t.rows = asRows(c.id, t.rows);
    },
  ),
  value(
    "readouts",
    "show",
    "Rows under the staging panel in flight: { label, value, level?, note? }.",
    { rows: typedList<Readout>("A list of rows") },
    (v) => areRows(v.rows) || bad("A row needs a label and a value"),
  ),
  value(
    "cockpit_pages",
    "show",
    "Pages for the screens in the cockpit.",
    { pages: typedList<CockpitPage>("A list of pages") },
    (v, c) => claimPages(v.pages, c.id) || bad("A page needs a title and rows"),
  ),
  value(
    "keys",
    "show",
    'Keys the game leaves alone in flight, so that the mod takes them (it hears them as news "key"): "KeyX", or "Shift+KeyX".',
    {
      codes: strings("Key codes. Never Escape: it always reaches the game"),
    },
    (v) =>
      !v.codes.some((c: string) => c.replace("Shift+", "") === "Escape") ||
      bad("Escape always reaches the game"),
    "change",
  ),
  value(
    "sounds",
    "show",
    'Sounds swapped, by id: the id to play instead, or "" for silence.',
    { swap: typed<Record<string, string>>("{ id: id } ") },
    (v) => {
      record(v.swap, "swap");
      must(Object.values(v.swap).every(text), "Each swap is an id, or empty");
    },
    "change",
  ),
  value(
    "hide_messages",
    "show",
    "Messages the game doesn't show: those containing any of these.",
    { containing: strings("Words") },
    () => {},
    "change",
  ),
  value(
    "part_menu",
    "show",
    "Rows of the mod's own in a part's right-click menu in flight, by the part's index, set when news \"partMenuFor\" says it opens. The rows are a panel's; one with an id comes back as news `press`. Each follows the game's in its `section` (identity, state, main, resources, setup, crew, details, actions, buttons); with none named they go in Main control, or in State if all are notes and readouts.",
    { rows: typed<Record<number, MenuRow[]>>("{ index: rows }") },
    (v, c) => {
      record(v.rows, "rows");
      must(
        Object.values(v.rows).every(
          (l) =>
            Array.isArray(l) &&
            l.every((r) => text((r as { kind?: string })?.kind)),
        ),
        "A menu row has a kind",
      );
      for (const i in v.rows) v.rows[i] = asRows(c.id, v.rows[i]);
    },
  ),
  value(
    "music",
    "show",
    'Tunes to play in place of the game\'s score, over and over in order, set when news "mood" says it changed. None takes it back.',
    { songs: typedList<Song>("A list of songs") },
    (v) => {
      array(v.songs, "songs");
      must(
        v.songs.every(
          (s: any) =>
            isNum(s?.bpm) &&
            s.bpm > 0 &&
            isNum(s.beats) &&
            s.beats > 0 &&
            Array.isArray(s.notes),
        ),
        "A song needs bpm, beats and notes",
      );
    },
    "change",
  ),
  value(
    "no_control",
    "show",
    "Why the player can't give the ship orders now; the player is told which mod and why. It holds what it was last told, and flies a burn already planned with Auto on.",
    { why: { type: "string", description: "Said to the player" } },
    () => {},
    "change",
  ),
  ...(
    [
      [
        "dock_lock",
        "No docking, and no grabbing with a claw; the player is told which mod and why. None lets go.",
      ],
      [
        "no_revert",
        "No going back to the launch or an earlier moment of the flight; the player is told which mod and why. Leaving the flight is never blocked. None lets go.",
      ],
    ] as const
  ).map(([name, about]) =>
    value(
      name,
      "fly",
      about,
      {
        reason: {
          type: "string",
          description: "Said to the player: one line, up to 120 letters",
        },
      },
      (v) =>
        must(
          /^.{1,120}$/.test(v.reason),
          "reason must be one line of 1 to 120 letters",
        ),
      "change",
    ),
  ),
  value(
    "prices",
    "build",
    "What parts cost where progress is earned: a factor from 0 to 10 by part id or kind of part or `all` (a part's own counts over its kind's, and that over `all`). What a recovery pays is not changed. None takes it back.",
    {
      parts: typed<Record<string, number>>("{ part id, kind or all: factor }"),
    },
    (v) => {
      record(v.parts, "parts");
      const all = Object.entries<unknown>(v.parts);
      must(all.length <= 500, "500 prices at most");
      for (const [k, f] of all) {
        must(
          k === "all" || PARTS.some((p) => p.id === k || p.kind === k),
          `There is no part or kind "${k}"`,
        );
        must(
          isNum(f) && (f as number) >= 0 && (f as number) <= 10,
          "A factor is 0 to 10",
        );
      }
    },
    "change",
  ),
  value(
    "blackout",
    "show",
    "The ship has no link to the ground (the comms add-on): a crewless ship then takes no orders, a crewed one flies as ever. null: a link. `length`: s until it ends, if known.",
    {
      length: {
        type: "number",
        optional: true,
        description: "s until the signal is back",
      },
    },
    () => {},
    "change",
  ),
  value(
    "soil",
    "show",
    'What a lab has found out about the ground, by body, set when news "soilFor" asks: { here, ore, ice }. null for a body: nothing is known.',
    { by_body: typed<Record<number, Soil | null>>("{ body: soil | null }") },
    (v) => {
      record(v.by_body, "by_body");
      for (const s of Object.values<any>(v.by_body)) {
        if (s === null) continue;
        must(Array.isArray(s?.here), "Soil needs here, ore and ice");
        must(
          [...s.here, s.ore, s.ice].every(
            (x) =>
              x === null ||
              (isNum(x?.rich) &&
                isNum(x.fuel) &&
                Array.isArray(x.place) &&
                x.place.length === 3 &&
                x.place.every(isNum)),
          ),
          "A find needs rich, fuel and a place",
        );
      }
    },
    "change",
  ),
  value(
    "map_overlay",
    "show",
    'A picture over a planet or moon looked at in the map, by body, set when news "mapOverlayFor" says it is looked at. A mod without a page names one of its pictures (see `pictures`) as `picture` in place of `image`.',
    {
      by_body: typed<Record<number, MapOverlay | null>>(
        "{ body: { image | picture, name, version } | null }",
      ),
    },
    (v, c) => {
      record(v.by_body, "by_body");
      for (const o of Object.values<any>(v.by_body)) {
        if (o === null) continue;
        must(
          text(o?.name) && isNum(o.version),
          "An overlay needs an image (a canvas), a name and a version",
        );
        overlayImage(o, c.id);
      }
    },
  ),
  value(
    "crew_actions",
    "fly",
    'More for a crew member outside to do, set when news "crewActionsFor" asks: { key: "A" to "Z", label, id, gesture? }. Done, it comes back as news `press` with the id.',
    { actions: typedList<CrewAction>("A list of actions") },
    (v, c) => {
      array(v.actions, "actions");
      must(
        v.actions.every(
          (a: any) =>
            /^[A-Z]$/.test(a?.key) &&
            text(a.label) &&
            (typeof a.act === "function" || /^[\w-]{1,40}$/.test(a.id)),
        ),
        "An action needs a key (a capital letter), a label and an id",
      );
      for (const a of v.actions)
        a.act ??= () => tell("press", { id: a.id }, c.id);
    },
  ),
  value(
    "auto_stage",
    "build",
    'Automatic staging in the hangar: part id → stage (-1: none), set when news "autoStageFor" says it is about to stage.',
    { stages: typed<Record<number, number>>("{ part id: stage }") },
    (v) => {
      record(v.stages, "stages");
      must(
        Object.values<unknown>(v.stages).every(
          (n) => Number.isInteger(n) && (n as number) >= -1,
        ),
        "A stage is a whole number, -1 or more",
      );
    },
    "change",
  ),
  value(
    "navball_face",
    "show",
    "The navball's face, 2:1, wrapped round the ball: the name of one of the mod's `pictures`. The sky is its top half and the ground its bottom half. North is in the middle, east a quarter to the left, and the letters are mirrored: the ball is seen from inside. None: the game's own.",
    { picture: { type: "string" } },
    () => {},
  ),
  value(
    "part_models",
    "show",
    "Only for mods that come with the game (a player's mod changes a part's model with a file in `changes/`). The 3D model of a part, by part id: a three.js group. Materials are shared between parts: clone one before changing it.",
    { models: typed<Record<string, THREE.Group>>("{ part id: group }") },
    (v) => {
      record(v.models, "models");
      must(
        Object.values<any>(v.models).every((g) => !!g?.isObject3D),
        "A model is a three.js object",
      );
    },
  ),
];
declare module "./types" {
  interface Values extends ValuesOf<(typeof pageValues)[number]> {}
}

// News: nothing comes back. (The sim's are told by the sim's own events; the game's by the page.)
const field = <const T extends Field["type"], const O extends boolean = false>(
  type: T,
  description: string,
  optional?: O,
) => ({ type, description, optional: (optional ?? false) as O }) as const;
/** A body: the ones the game tells a mod of. */
const BODY = {
  id: field("number", "The body's id"),
  name: field("string", "Its name"),
  radius: field("number", "Its radius, m"),
} as const;
const body = (description: string) =>
  ({ type: "object", description, shape: BODY }) as const;
/** Who the ship joined or came apart from, and the ports. */
const DOCK = {
  with: {
    type: "object",
    description:
      "The other ship: its id and name (a ship of another agency has no name here)",
    optional: true,
    shape: {
      id: field("string", "Its id"),
      name: field("string", "Its name", true),
    },
  },
  port: {
    type: "object",
    description: "The ports: the part of this ship, and the other's if known",
    optional: true,
    shape: {
      mine: field("number", "This ship's port, a part number"),
      theirs: field("number", "The other ship's port, a part number", true),
    },
  },
} as const;
const NEWS = [
  [
    "saved",
    "A ship was saved in the builder.",
    {
      name: field("string", "Its name"),
      replaced: field("boolean", "A design of that name was there before"),
    },
  ],
  [
    "said",
    "The game showed the player a message (not a mod's own).",
    {
      text: field("string", "The message"),
      from: field(
        "string",
        '"builder" for the builder\'s; else left out',
        true,
      ),
    },
  ],
  ["title", "The title screen is ready, with the mods' models loaded."],
  [
    "begin",
    "The title screen is left for the game: to the pad, the builder, or back.",
    {
      to: {
        type: "string",
        description: "Where to",
        enum: ["pad", "hangar", "back"],
      },
    },
  ],
  [
    "end",
    "The mod is about to be stopped (turned off): send what it keeps now.",
  ],
  [
    "launch",
    "A ship is launched, or put on the pad.",
    {
      craft: typed<Craft>("The design that was launched"),
      ship: field("string", "Its name"),
      site: field("string", "The launch site's name"),
      crew: {
        type: "array",
        items: { type: "string" },
        description: "Who flies, by name; left out if nobody",
        optional: true,
      },
    },
  ],
  ["burnDone", "The ship has flown a planned burn to its end."],
  ["hangar", "The player goes to the builder."],
  ["inside", "The pilot gets into the seat's view, or out of the seat."],
  [
    "key",
    "A key was pressed in flight and the game did not take it: set keys to have the game leave one alone.",
    {
      code: field("string", "As KeyboardEvent.code"),
      shift: field("boolean", "Shift was held"),
    },
  ],
  [
    "partMenuFor",
    "A part's menu is about to open: set part_menu to add rows to it.",
    {
      index: field("number", "The part's number (the design's order)"),
      part: typed<PartDef>("The part's definition"),
    },
  ],
  [
    "soilFor",
    "The map looks at a body, and a lab may know what is in the ground there: set soil.",
    {
      body: body("The body looked at"),
      places: typed<readonly (readonly [number, number, number])[]>(
        "Where samples are from, planet-fixed [x, y, z], newest last",
      ),
    },
  ],
  [
    "mapOverlayFor",
    "The map looks at a body: set map_overlay.",
    { body: body("The body looked at") },
  ],
  [
    "crewActionsFor",
    "A crew member outside is looked at: set crew_actions.",
    {
      name: field("string", "Their name"),
      role: field("string", "Their role"),
      standing: field("boolean", "On the ground, standing"),
      body: body("The body they are on"),
      place: typed<Vec3>("Where they are, [x, y, z]"),
    },
  ],
  [
    "autoStageFor",
    "The hangar is about to stage a ship: set auto_stage.",
    { craft: typed<Readonly<Craft>>("The design to stage") },
  ],
  [
    "mood",
    "The music's mood changed: set music to play your own songs, or null for the score.",
    { state: typed<MusicState>("The music's state") },
  ],
  // "stage" is a command's name, and the table has one entry to a name: the news is `ship_stage` (a part's hear name stays "stage")
  [
    "ship_stage",
    "The ship staged.",
    {
      stage: field("number", "The stage that went"),
      label: field("string", "Its name"),
      detaches: field("boolean", "Something came away"),
    },
  ],
  // what the sim reports (SimEvent in src/sim/protocol.ts: a field is optional where the event's is)
  ["airIn", "The ship has gone into the air."],
  ["airOut", "The ship has gone out of the air."],
  [
    "autoStep",
    "An action button came to one of its steps.",
    {
      button: field("number", "The button, 1 to 10"),
      part: field("number", "The part it works"),
      action: field("string", "What it does, as read_buttons has it"),
      value: field(
        "string",
        'What it is set to, as use_part takes it: "on", "off", a number or a name',
      ),
    },
  ],
  ["batteryBack", "The battery has some charge again."],
  ["batteryEmpty", "The battery has run out."],
  [
    "broken",
    "Parts broke on a hard hit and are gone.",
    { parts: numbers("Their part numbers (the design's order)") },
  ],
  [
    "burnout",
    "A stage's engines have burned out.",
    { segment: field("string", "Which part of the ship it was") },
  ],
  [
    "checkpoint",
    "A moment of the flight was saved to go back to.",
    { save: any("The saved flight") },
  ],
  ["chuteTorn", "A parachute was torn away."],
  ["clampRelease", "The launch clamps let go."],
  ["countdown", "The countdown has begun."],
  ["deluge", "The water deluge on the pad has started."],
  [
    "destroyed",
    "The ship is destroyed.",
    { reason: field("string", "What did it, in words") },
  ],
  [
    "dock",
    "The ship has joined another (the flight that follows begins with it), or moored to another agency's.",
    DOCK,
  ],
  [
    "eva",
    "Something the crew outside did, or had happen to them.",
    {
      what: {
        type: "string",
        description: "What it was",
        enum: [
          "out",
          "board",
          "jump",
          "land",
          "grab",
          "pack",
          "empty",
          "chute",
          "splash",
          "tumble",
          "lost",
          "fix",
        ],
      },
      id: field("string", "Who"),
    },
  ],
  [
    "gave",
    "Something was handed over to another agency's ship.",
    {
      to: {
        type: "object",
        description: "The ship it went to",
        shape: {
          a: field("string", "Its agency"),
          id: field("string", "Its id"),
        },
      },
      what: field("string", "What"),
      amount: field("number", "How much"),
    },
  ],
  [
    "gear",
    "The landing gear went down or up.",
    { deployed: field("boolean", "Down") },
  ],
  [
    "got",
    "Something came from another agency's ship.",
    {
      parcel: any("What came"),
      left: field("number", "How much there was no room for"),
    },
  ],
  [
    "hazard",
    "A sea or air that does harm.",
    {
      where: {
        type: "string",
        description: "In the sea or in the air",
        enum: ["sea", "air"],
      },
      what: {
        type: "string",
        description:
          "A part was hurt, someone's suit warns, or someone was lost",
        enum: ["part", "warn", "lost"],
      },
    },
  ],
  [
    "ignition",
    "A stage's engines have lit.",
    { stage: field("number", "The stage") },
  ],
  ["liftoff", "The ship has left the pad."],
  [
    "loaded",
    "All there was of a resource came from a base.",
    {
      resource: field("string", "Which"),
      kg: field("number", "How much"),
      from: field("string", "The base"),
    },
  ],
  [
    "moved",
    "An order with a token was done, or was not.",
    {
      token: field("number", "The order's token"),
      ok: field("boolean", "Done"),
    },
  ],
  ["overheat", "A part is overheating."],
  [
    "pickedUp",
    "Somebody took a thing out of a locker.",
    {
      who: field("string", "Who"),
      thing: field("string", "What"),
      n: field("number", "How many"),
      ref: field("string", "Which one", true),
      t: field("number", "The flight's own time", true),
    },
  ],
  [
    "poured",
    "Something went through a hose: more than 0 into the ship, less than 0 out of it.",
    {
      what: field("string", "What"),
      amount: field("number", "How much"),
      token: field("number", "The order's token, if it was one", true),
    },
  ],
  [
    "putDown",
    "Somebody put a thing in a locker or on the ground.",
    {
      who: field("string", "Who"),
      thing: field("string", "What"),
      n: field("number", "How many"),
      where: {
        type: "string",
        description: "Where it went",
        enum: ["base", "ship", "ground"],
      },
      body: field("number", "On the ground: the body", true),
      at: {
        type: "array",
        items: { type: "number" },
        description: "On the ground: where, [x, y, z]",
        optional: true,
      },
      bare: field("boolean", "On the bare ground", true),
      kept: any("What the thing keeps", true),
      t: field("number", "The flight's own time", true),
    },
  ],
  ["rcs", "The thrusters went on or off.", { on: field("boolean", "On") }],
  ["rcsEmpty", "The thrusters' propellant has run out."],
  [
    "soi",
    "The ship has gone into another body's reach.",
    { body: field("number", "The body") },
  ],
  [
    "split",
    "A joint took a hit too hard: the part and all that hangs on it are to come away.",
    { part: field("number", "The part") },
  ],
  ["sunrise", "The sun came up on the ship."],
  ["sunset", "The sun went down on the ship."],
  ["surfaced", "The ship has come up again after going right under."],
  [
    "thingLost",
    "Somebody lost a thing they carried.",
    {
      who: field("string", "Who"),
      thing: field("string", "What"),
      n: field("number", "How many"),
      how: field("string", "How, in words"),
    },
  ],
  [
    "tornOff",
    "Parts were torn off.",
    { parts: numbers("Their part numbers (the design's order)") },
  ],
  [
    "touchdown",
    "The ship has touched ground or water.",
    {
      speed: field("number", "m/s"),
      water: field("boolean", "On water"),
    },
  ],
  ["umbilical", "The pad's umbilical lets go."],
  [
    "undock",
    "The ship has come apart from another (the flight that follows begins with it), or let go of another agency's.",
    DOCK,
  ],
  [
    "unloaded",
    "All there was of a resource went to a base.",
    {
      resource: field("string", "Which"),
      kg: field("number", "How much"),
      to: field("string", "The base"),
    },
  ],
  ["ventStop", "The venting on the pad has stopped."],
  [
    "winch",
    "The winch's cable went on, or let go.",
    { on: field("boolean", "On") },
  ],
] as const satisfies readonly Row[];
declare module "./types" {
  interface News extends RowsOf<(typeof NEWS)[number]> {}
}
for (const [name, about, shape] of NEWS as readonly Row[])
  add({ name, kind: "news", group: "look", about, in: shape });
