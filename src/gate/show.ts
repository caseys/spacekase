/**
 * show.ts: what a walled mod tells the player (the plan's "What our mods need", rows 3 and 4): a message, a sound or a song, the
 * narrator, a blast for show, and a file to save.
 *
 * What it is for: a mod outside the page has no screen or speakers, so it asks, and the game does it as its own.
 * What it owns: the commands `play_sound`, `play_song`, `message`, `narrate`, `narrate_end`, `blast` (group show) and `download`
 * (group files). main.ts says how the game shows and plays (`showFrom`).
 */
import type { Moment } from "../app/narrator";
import type { PlayOpts } from "../audio/engine";
import { pluginSong, pluginSounds } from "../plugins/files";
import { narratorFor } from "../plugins/narration";
import { add, type Caller } from "./door";
import type { Field } from "./shape";
import { wallRuns } from "./walled";

/** A blast as a mod asks for it: a place as `read_ground` has it, m over the ground or sea there, and how many kg go off. */
export interface ShowBlast {
  body?: string;
  latitude: number;
  longitude: number;
  up?: number;
  kg: number;
}
interface ShowHost {
  message(text: string): void;
  playSound(id: string, opts?: PlayOpts): void;
  playSong(url: Promise<string>): void;
  /** Throws why it can't be. */
  blast(b: ShowBlast): void;
  /** The world's clock, s. */
  time(): number;
  narrator: { begin(m: Moment): void; end(id: string): void };
}
let host: ShowHost | null = null;
/** Says how the game shows and plays. Done once, by main.ts. */
export const showFrom = (h: ShowHost) => {
  host = h;
};
const need = () => {
  if (!host) throw new Error("The game is still loading");
  return host;
};
const modId = (c: Caller) => {
  if (c.who !== "mod" && c.who !== "builtin")
    throw new Error("Only a mod has its own files");
  return c.id;
};

add(
  {
    name: "message",
    kind: "command",
    group: "show",
    in: {
      text: { type: "string", description: "What to tell the player" },
      from: {
        type: "string",
        optional: true,
        description:
          'Who says it, shown before it: "Capcom" for a call from the ground',
      },
    },
    rate: { perMinute: 120 },
    about:
      "Shows the player a message, as the game shows its own. 2 a second at most.",
  },
  (args) => {
    const from = typeof args.from === "string" ? args.from.slice(0, 24) : "";
    need().message(
      `${from ? `${from}: ` : ""}${String(args.text).slice(0, 500)}`,
    );
  },
);

add(
  {
    name: "play_sound",
    kind: "command",
    group: "show",
    in: {
      id: {
        type: "string",
        description:
          'One of the game\'s, or of a mod as "<mod id>.<file name>"',
      },
      gain: {
        type: "number",
        optional: true,
        min: 0,
        max: 2,
        description: "Loudness, 1 is as it is",
      },
      rate: {
        type: "number",
        optional: true,
        min: 0.25,
        max: 4,
        description: "Speed and pitch, 1 is as it is",
      },
      bus: {
        type: "string",
        optional: true,
        enum: ["engines", "ship", "atmos", "effects", "ambience", "ui"],
        description:
          "Which volume it goes by in the player's settings: effects if left out",
      },
      jitter: {
        type: "number",
        optional: true,
        min: 0,
        max: 1,
        description:
          "How much its speed and pitch vary at random each time, 0 to 1",
      },
    },
    rate: { perMinute: 480 },
    about:
      "Plays a sound once, one of the game's or one of the mod's files. 8 a second at most.",
  },
  (args) => {
    const { id, gain, rate, bus, jitter } = args as {
      id: string;
      gain?: number;
      rate?: number;
      bus?: PlayOpts["bus"];
      jitter?: number;
    };
    need().playSound(id, { gain, rate, bus, jitter });
  },
);

add(
  {
    name: "play_song",
    kind: "command",
    group: "show",
    in: {
      file: {
        type: "string",
        description: "A file of the mod's songs folder, such as carol.mp3",
      },
    },
    rate: "alone",
    about:
      "Plays one of the mod's songs once, at the music volume. The score stops for it, and so does a song already playing. One at a time.",
  },
  (args, c) => {
    const url = pluginSong(modId(c), String(args.file));
    if (!url) throw new Error(`The mod has no songs/${String(args.file)}`);
    need().playSong(Promise.resolve(url));
  },
);

/** ms between two blasts, every mod's together: the eye and the ear can take no more, and each is a fire of its own. */
const APART = 3000;
let blastAt = -Infinity;
add(
  {
    name: "blast",
    kind: "command",
    group: "show",
    in: {
      body: {
        type: "string",
        optional: true,
        description:
          "The planet or moon, by name. Left out: the one the ship is at, and it works at no other",
      },
      latitude: {
        type: "number",
        min: -90,
        max: 90,
        description: "Degrees, north positive",
      },
      longitude: {
        type: "number",
        min: -180,
        max: 360,
        description: "Degrees, east positive",
      },
      up: {
        type: "number",
        optional: true,
        min: 0,
        max: 1e6,
        description:
          "m over the ground there, or the sea, or a pad's deck: 0 if left out",
      },
      kg: {
        type: "number",
        min: 1,
        max: 1e6,
        description:
          "How much goes off, as kg of rocket fuel: 50 or less is only a thud, 1000 a tank, 300000 a large rocket",
      },
      why: {
        type: "string",
        description: 'What it is, in 1 to 40 characters: "meteor"',
      },
    },
    rate: { perMinute: 6, done: true },
    about:
      "An explosion for show, in flight, up to 15 km from the ship: seen, heard and felt, and it harms no ship, building or person, here or in another player's game. (Trees near it may go over.) How it looks is up to the world: its air, ground and sea. 6 a minute, 3 s after the last one of any mod, not while the game is paused, on a world with no ground, or within 20 s of a real ship going up near by.",
  },
  (args) => {
    const { why, ...b } = args as ShowBlast & { why: string };
    if (!why.trim() || why.length > 40)
      throw new Error('"why" takes 1 to 40 characters');
    const now = performance.now();
    if (now - blastAt < APART)
      throw new Error(`Within ${APART / 1000} s of the last one`);
    need().blast(b);
    blastAt = now;
    return `Set off: ${why}`;
  },
);

const MOST_FILE = 5_000_000;
/** A file's name as a mod gives it, made safe to save: plain text and data only, never what a computer would run or open as a page. */
export function safeName(name: string) {
  const s = name
    .replace(/[\\/:*?"<>|\p{C}]/gu, "-") // (\p{C}: also what turns the reading direction round, which hides an ending)
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(-100);
  return /.\.(txt|csv|tsv|json|md|log)$/i.test(s) ? s : `${s || "file"}.txt`;
}
add(
  {
    name: "download",
    kind: "command",
    group: "files",
    in: {
      name: {
        type: "string",
        description: 'The file\'s name, such as "flight.csv"',
      },
      text: { type: "string", description: "What is in it" },
    },
    rate: { perMinute: 6 },
    about:
      "Hands the player a file to save: txt, csv, tsv, json, md or log (any other name gets .txt). 6 a minute, 5 MB at most.",
  },
  (args) => {
    const text = String(args.text);
    if (text.length > MOST_FILE) throw new Error("Over 5 MB");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = safeName(String(args.name));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  },
);

const LINE: Field = {
  type: "object",
  description:
    "{ say: words, file?: a recording in the mod's sounds folder, named as play_sound does without the mod's id: the words are its caption }",
};
/** A line as the narrator has it: the words, and the address of the mod's own recording if it names one (never an address of its own). */
async function lineOf(id: string, l: any) {
  const say = String(l?.say ?? "");
  if (l?.file === undefined) return { say };
  const url = pluginSounds.get(`${id}.${String(l.file)}`);
  if (!url) throw new Error(`The mod has no sounds/${String(l.file)}`);
  return { say, voice: await url() };
}
/** Moments begun, so that one is over when its mod ends it (or is gone). */
const going = new Set<string>();
add(
  {
    name: "narrate",
    kind: "command",
    group: "show",
    in: {
      id: {
        type: "string",
        description:
          "Yours alone: no other mod, and not the game, can touch it",
      },
      first: LINE,
      more: {
        type: "object",
        optional: true,
        description:
          "Up to three more lines, each plainer, said at a quiet moment, well apart",
      },
      back: LINE,
      over: {
        type: "object",
        optional: true,
        description:
          "When it is over by itself: { at: the world's time, s, from which nothing more is said }. Else it goes on until narrate_end",
      },
    },
    rate: { perMinute: 30 },
    about:
      "The narrator tells the player what matters, and comes back to it if it is not taken up, until `narrate_end`. Beginning one that is going changes its lines and nothing else.",
  },
  async (args, c) => {
    const id = modId(c);
    const a = args as {
      id: string;
      first: any;
      more?: any;
      back: any;
      over?: { at?: number };
    };
    if (typeof a.first?.say !== "string" || typeof a.back?.say !== "string")
      throw new Error("first and back need say");
    // Recordings only from the mod's own files: an address would have the page fetch whatever a walled mod names.
    const first = await lineOf(id, a.first);
    const more = await Promise.all(
      (Array.isArray(a.more) ? a.more : [])
        .slice(0, 3)
        .map((l) => lineOf(id, l)),
    );
    const back = await lineOf(id, a.back);
    const key = `${id}\n${a.id}`;
    going.add(key);
    narratorFor(need().narrator, id, (_, run) => run()).begin({
      id: a.id,
      first,
      more,
      back,
      over: () =>
        !going.has(key) ||
        (c.who === "mod" && !wallRuns(id) && going.delete(key)) ||
        (Number.isFinite(a.over?.at) && need().time() >= a.over!.at!),
    });
  },
);
add(
  {
    name: "narrate_end",
    kind: "command",
    group: "show",
    in: { id: { type: "string", description: "As given to `narrate`" } },
    about: "It is over: nothing more is said of it, and it can begin afresh.",
  },
  (args, c) => {
    const id = modId(c);
    going.delete(`${id}\n${String(args.id)}`);
    narratorFor(need().narrator, id, (_, run) => run()).end(String(args.id));
  },
);
