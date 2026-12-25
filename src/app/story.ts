/**
 * Where a story plugs in: something to find, with steps and deeds of its own. The game is whole without one: src/story/
 * may be missing, and then `story` is undefined. The game never imports anything from src/story/ itself; that folder
 * imports what it likes of the game. Always ask `story?.`, inside functions, never while a file loads.
 */
import type * as THREE from "three/webgpu";
import type { DeedId } from "../progress/steps";
import type { Place, Seen } from "../progress/watch";
import type { Snapshot } from "../sim/protocol";
import type { Vec3 } from "../sim/vec";
import type { Placed } from "../terrain/sites";
import type { Craft } from "../vessel/craft";
import type { Theirs } from "../world/solid";

/** What it needs of main.ts. */
export interface StoryHost {
  /** The player's first launch site, or null while there is none. */
  site(): Placed | null;
  /** Says what has been done, now and not at the next look. */
  tellNews(): void;
  /** Out of the flight, to the builder. */
  toBuilder(): Promise<void>;
}
/** Something to put a name on, at a place in the world. ship: it is marked as a ship is, not as a site. */
export interface Sight {
  id: string;
  name: string;
  at: Vec3;
  far: number;
  body: number;
  ship?: true;
}
/** A frame: t, the middle of what is looked at, how to put an object at a place in the world, and who is outside and looked through. */
export interface StoryFrame {
  t: number;
  from: Vec3;
  mapMode: boolean;
  eva: { body: number; r: Vec3 } | null;
  place: (o: THREE.Object3D, at: Vec3) => void;
}

/** Where flights end while the story is told, in place of the builder. */
export interface Home {
  /** They end there now. */
  on(): boolean;
  /** What is flown, or what is left of it, comes home with its crew, and the pilot is there. */
  go(): Promise<void>;
  /** The ship for the step one is on: the only one of the game's that the builder offers. */
  forStep(): Craft;
  /** On the way there, or about to be after a crash: nothing else asks what to do next. */
  wakes(): boolean;
  /** What can be done there, by what of it. */
  choices(): {
    label: string;
    at: "radio" | "door" | "bench";
    act: () => void;
  }[];
}

export interface Story {
  home: Home;
  /** Once, when there is a scene. */
  wire(h: StoryHost): void;
  /** A few times a second. */
  look(): void;
  /** Each frame. What is to be marked. */
  frame(f: StoryFrame): Sight[];
  /** What this ship, or those outside by it, has come upon since it was last looked at. */
  noticed(s: Seen, was: Place | null, done: ReadonlySet<DeedId>): DeedId[];
  /** A deed has been done for the first time. */
  first(d: DeedId): void;
  /** The step of the story one is on, on top of the Program panel: the last found, and what is odd about it. */
  odd(): { name: string; about: string } | null;
  /** What there is to do now, in words: the one source for every place that says it. */
  now(): { title: string; text?: string } | null;
  /** The deed the story has one working towards now. */
  aim(): DeedId | null;
  /** Logs of what has been found, for the Program panel. */
  logs(): { id: string; name: string; about: string }[];
  read(id: string): void;
  /** Whoever is outside stands by something to be read. */
  near(): boolean;
  readNear(): void;
  /** What of it is solid near the ship; and near somebody on foot, as Crew.setPosts wants it. */
  solid(s: Snapshot): Theirs[];
  posts(body: number, at: Vec3, reach: number): number[];
  /** The shield as the story has it. none: not found yet. new: found, and never switched on. */
  shield(): "none" | "new" | "known";
  /** The first time it is switched on. */
  firstShield(): void;
  /** m one's own bubble stands out from where it belongs, or null: nothing to be seen of it. */
  flare(): number | null;
}

/** Set before main.ts runs (app/findStory.ts): nothing may read it while the files are still loading. */
export let story: Story | undefined;
export const setStory = (v: Story | undefined) => (story = v);
