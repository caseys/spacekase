/**
 * The first time in the headset's builder, and in its map: Mission Control shows the player round, a step at a time, and a
 * step ends once it has been done. What there is to do and how far they got is here; the board that shows it is
 * render/vrLesson.ts.
 */
import { audio } from "../audio/engine";
import { voice } from "../audio/voice";
import type { Part } from "../render/vrButtons";
import { talking } from "./narrator";

/** Something the player has done, for whichever lesson waits for it. */
export type Did =
  | "turn"
  | "take"
  | "click"
  | "wrist"
  | "copy"
  | "set"
  | "move"
  | "pick"
  | "burn";
/** Which lesson. */
export type Room = "room" | "map";

/** A part of the controller that is lit, with its name and a word or two. */
export interface Key {
  part: Part;
  name: string;
  what: string;
}
/** What a bare hand does, drawn in the controller's stead. */
export interface Gesture {
  pose: "open" | "pinch" | "fist";
  name: string;
  what: string;
}
export interface Step {
  /** Its line's id (scripts/voice-manifest.json). */
  id: string;
  title: string;
  /** What is said, and the short of it for the board. */
  say: string;
  short: string;
  /** What ends it; without, having been said does. */
  ends?: Did;
  /** The controller shown is the one with the glass, not the one that works. */
  idle?: boolean;
  keys: Key[];
  hands: Gesture;
  /** It is about turning the wrist: an arrow round says so. */
  round?: boolean;
  /** With bare hands, in its place. */
  bare?: { id: string; say: string; short: string };
}

const trigger = (what: string, name = "Trigger"): Key => ({
  part: "trigger",
  name,
  what,
});
const grip = (what: string, name = "Grip"): Key => ({
  part: "grip",
  name,
  what,
});
const pinch = (what: string, name = "Pinch"): Gesture => ({
  pose: "pinch",
  name,
  what,
});
const fist = (what: string): Gesture => ({ pose: "fist", name: "Fist", what });
const open = (what: string, name = "Open"): Gesture => ({
  pose: "open",
  name,
  what,
});

const STEPS: Record<Room, Step[]> = {
  room: [
    {
      id: "room_hello",
      title: "Howdy",
      say: "Howdy, flyer, Mission Control here. Welcome to the workshop! I'll show you around, and then she's all yours.",
      short: "Welcome to the workshop!\nI'll show you around.",
      keys: [],
      hands: open("", ""),
    },
    {
      id: "room_turn",
      title: "Turn the glass",
      say: "That's your parts catalog, right there in your hand. Give it a turn and see what's on the other sides.",
      short: "That's your parts catalog.\nGive it a turn.",
      ends: "turn",
      idle: true,
      keys: [{ part: "stick", name: "Stick", what: "Sideways" }],
      hands: pinch("the lit key", "Pinch"),
    },
    {
      id: "room_take",
      title: "Take a part",
      say: "Now pick yourself a part. Point at it, hold on tight, and pull it on out.",
      short: "Point at a part, hold on,\nand pull it on out.",
      ends: "take",
      keys: [trigger("Point, hold")],
      hands: pinch("and hold"),
    },
    {
      id: "room_click",
      title: "Click it on",
      say: "Bring it up close to the ship, and let go. She'll click right into place.",
      short: "Bring it up to the ship,\nand let go.",
      ends: "click",
      keys: [trigger("by a green dot", "Let go")],
      hands: open("by a green dot", "Let go"),
    },
    {
      id: "room_wrist",
      title: "Turn it",
      say: "Take hold of a part again, and turn your wrist. The part turns right along with you.",
      short: "Take hold of a part,\nand turn your wrist.",
      ends: "wrist",
      round: true,
      keys: [trigger("Keep hold")],
      hands: pinch("your wrist", "Turn"),
    },
    {
      id: "room_copy",
      title: "Copy it",
      say: "Need another one just like it? Keep hold of that part, and squeeze with your other finger too.",
      short: "Keep hold of that part, and squeeze\nwith your other finger too.",
      ends: "copy",
      keys: [trigger("Keep hold"), grip("Then press")],
      hands: pinch("then Copy", "Tap it"),
      bare: {
        id: "room_copy_hands",
        say: "Need another one just like it? Tap the part, and hit Copy.",
        short: "Tap the part,\nand hit Copy.",
      },
    },
    {
      id: "room_set",
      title: "Set it up",
      say: "Now just tap a part, and don't hold on. That's where you set its size, its paint, and its fuel.",
      short: "Tap a part, and don't hold on:\nsize, paint and fuel.",
      ends: "set",
      keys: [trigger("Tap, let go")],
      hands: pinch("and let go"),
    },
    {
      id: "room_move",
      title: "Move the ship",
      say: "Grab hold of the air beside her, and pull. Use both hands, and you can make her bigger.",
      short: "Grab the air beside her, and pull.\nTwo hands make her bigger.",
      ends: "move",
      keys: [grip("the air")],
      hands: fist("grab the air"),
    },
    {
      id: "room_out",
      title: "Roll out",
      say: "That's all there is to it, partner. If something goes wrong, undo it. When she's ready, hit roll out.",
      short: "Something wrong? Undo it.\nWhen she's ready, hit roll out.",
      keys: [trigger("Roll out key")],
      hands: pinch("Roll out"),
    },
  ],
  map: [
    {
      id: "map_turn",
      title: "Turn the map",
      say: "Here's the whole neighborhood. Grab hold and pull it around. Both hands will bring it closer.",
      short: "Grab hold and pull it around.\nBoth hands bring it closer.",
      ends: "move",
      keys: [grip("the air")],
      hands: fist("grab the air"),
    },
    {
      id: "map_pick",
      title: "Pick a place",
      say: "Point at a world and give it a tap. The glass in your hand will tell you about it.",
      short: "Point at a world\nand give it a tap.",
      ends: "pick",
      keys: [trigger("at a world")],
      hands: pinch("at a world"),
    },
    {
      id: "map_burn",
      title: "Plan a burn",
      say: "That bright line is your path. Give it a tap, and we can plan a burn right there.",
      short: "That bright line is your path.\nTap it to plan a burn.",
      ends: "burn",
      keys: [trigger("at your path")],
      hands: pinch("at your path"),
    },
    {
      id: "map_back",
      title: "Go back",
      say: "When you've seen enough, head on back to the ship.",
      short: "Seen enough?\nHead on back to the ship.",
      keys: [trigger("Back to ship")],
      hands: pinch("Back to ship"),
    },
  ],
};

/** A lesson's own key in this browser: for each room the step it has got to, or how it ended. */
const KEY = "spacecase.lessons";
type Kept = Partial<
  Record<Room, { at?: string; end?: "done" | "skip" } | undefined>
>;
/** What is kept, as it is known since the page opened: a browser that keeps nothing plays it once a page. */
let kept: Kept | null = null;
function read(): Kept {
  if (kept) return kept;
  try {
    kept = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Kept;
  } catch {
    kept = {};
  }
  return (kept ??= {});
}
function keep(room: Room, to: Kept[Room]) {
  read()[room] = to;
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* this page only */
  }
}

/** A line not done in this long is said once more, s; the burn's step ends then. */
const AGAIN = 12;
/** After a thing is done, before the next step, s. */
const PAUSE = 0.8;
/** How long the last step stays once it has been said, s. */
const LINGER = 6;
/** Letters said in a second, for a line with no recording. */
const PACE = 14;

/** Somebody else has the word (the story, a flight, or a song): a lesson waits until they are done. */
const others = () => audio.singing || (talking() && !voice.teaching);

export class Lesson {
  /** What has been done while it ran: a later step done early counts. */
  private readonly seen = new Set<Did>();
  /** How long the step has been up, s; how often its line was said, and how long that takes. */
  private t = 0;
  private told = 0;
  private long = 0;
  /** It was done, this long ago. */
  private over = 0;
  private bare = false;
  /** The headphones, as last seen. */
  private help = false;
  /** It is running: it hears what is done. */
  private on = false;
  /** Whether there is a path to plan a burn on. */
  burns = false;

  constructor(readonly room: Room) {}

  /** The steps there are for them, here and now. */
  get steps() {
    const all = STEPS[this.room];
    return this.burns ? all : all.filter((s) => s.id !== "map_burn");
  }
  /** Where they are in those (-1: it is over). */
  get index() {
    const at = read()[this.room];
    if (at?.end) return -1;
    if (!at?.at) return 0;
    const all = STEPS[this.room];
    const i = all.findIndex((s) => s.id === at.at);
    // (a step that isn't there for them now: the next that is)
    const now = this.steps;
    return now.findIndex((s) => all.indexOf(s) >= i);
  }
  get step(): Step | null {
    return this.steps[this.index] ?? null;
  }

  /** Each frame that there is room for it. */
  tick(dt: number, bare: boolean) {
    const help = audio.settings.voice;
    const off = this.help && !help;
    this.help = help;
    const step = this.step;
    this.on = !!step;
    if (!step) return;
    // Turned off while it runs: they want no more of it.
    if (off) return this.end("skip");
    this.bare = bare;
    if (step.ends && this.seen.has(step.ends)) {
      this.over += dt;
      if (this.over >= PAUSE || !this.told) this.next();
      return;
    }
    if (others()) return;
    if (!this.told) this.tell(step);
    this.t += dt;
    if (!step.ends) {
      const last = this.index === this.steps.length - 1;
      if (this.t >= this.long + (last ? LINGER : PAUSE)) this.next();
    } else if (this.t >= AGAIN && this.told === 1) {
      if (step.id === "map_burn") this.next();
      else this.tell(step);
    }
  }
  private tell(step: Step) {
    const line = (this.bare && step.bare) || step;
    this.long = voice.teach(line.id) || line.say.length / PACE;
    this.told++;
  }
  private next() {
    const to = this.steps[this.index + 1];
    this.t = this.told = this.over = 0;
    if (to) keep(this.room, { at: to.id });
    else this.end("done");
  }
  private end(how: "done" | "skip") {
    keep(this.room, { end: how });
    this.on = false;
  }
  did(what: Did) {
    if (this.on) this.seen.add(what);
  }
  /** The Skip key: for good. */
  skip() {
    this.end("skip");
    if (!others()) voice.teach("room_skip");
  }
  /** The Done key of the last step. */
  done() {
    voice.hush();
    this.end("done");
  }
  /** They are out of the room: it is quiet, and says where it was when they come back. */
  leave() {
    voice.hush();
    this.t = this.told = this.over = 0;
    this.help = this.on = false;
  }
  /** From the start. */
  replay() {
    voice.hush();
    this.seen.clear();
    this.t = this.told = this.over = 0;
    keep(this.room, {});
  }
}

const lessons: Partial<Record<Room, Lesson>> = {};
export const lessonOf = (room: Room) => (lessons[room] ??= new Lesson(room));

/** The builder and the map say here what was done, whether a lesson runs or not. */
export function did(what: Did) {
  for (const l of Object.values(lessons)) l.did(what);
}
