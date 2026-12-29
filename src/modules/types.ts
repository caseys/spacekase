import type { Sight } from "../sim/aims";
import type { SimEvent } from "../sim/protocol";
import type { Sample } from "../progress/jobs";
import type { Work } from "../vessel/resources";
import type { Steady } from "./steady";

/**
 * A part module: one thing a part can do (open and close, ...), described in one place. A part file turns it
 * on and fills in its settings; from this description the game reads and checks the settings, draws the menu in
 * the hangar and in flight, keeps and saves the state, runs it in the sim, and poses the part's model.
 *
 * It runs on both threads, so it is plain functions of (settings d, state s): no DOM, no three.js, nothing
 * remembered outside s.
 */
export interface PartModule<D extends object = any, S extends object = any> {
  /**
   * Every setting a part file may give, with its default. Anything else, or another type, is refused.
   * One called `group` the game reads too: parts giving it the same name act together, all over the vessel. "gear" is the G key's.
   */
  settings: D;
  /** What's wrong with these settings, if anything. */
  check?(d: D): string | undefined;
  /** The state of a new part: plain JSON. Saved with the design and in checkpoints. */
  state(d: D): S;
  /** Changes s as a flight starts, when it shouldn't launch as it was left in the hangar. */
  launch?(d: D, s: S): void;
  /** A line for the part's description in the hangar. */
  about?(d: D): string;
  /** What the player can do with it: a switch or a button each, in the part's menu. */
  actions?: Record<string, ModuleAction<D, S>>;
  /** Instead of `actions`, where a part's settings say what they are. */
  actionsOf?(d: D): Record<string, ModuleAction<D, S>>;
  /** What the part's menu says of it, above its controls: lines, or a name and a figure. */
  readouts?(d: D, s: S): (string | Readout)[];
  /** Changes s as time passes, in flight and in the hangar. dt: game seconds (large under time warp). */
  tick?(d: D, s: S, dt: number, env: Env): void;
  /**
   * Things that happen to the ship, by the same names as the game's events (stage, liftoff, touchdown, ...), and: dock, undock,
   * airIn, airOut, sunrise, sunset, batteryEmpty, batteryBack (the last four only for the ship being flown). Change s, or do
   * something through env. Only for the ship being flown.
   */
  on?: {
    [K in keyof ModuleEvents]?: (
      d: D,
      s: S,
      env: Env,
      e: ModuleEvents[K],
    ) => void;
  };
  /** The same, for whichever of them happens. */
  heard?(d: D, s: S, env: Env, e: ModuleEvents[keyof ModuleEvents]): void;
  /**
   * What it does with resources as things are now (src/vessel/resources.ts): the game runs it, stops it when something is
   * missing or full or the battery is low, and carries it on for ships nobody flies. A string says why it isn't doing
   * anything; null: switched off. If s has a number `working`, it is kept at how hard it works, 0 to 1. A part with the
   * "deploy" module only works open.
   */
  work?(d: D, s: S, env: Env): Work | string | null;
  /** Has a part with these settings any use for `work`, or for `push`? (Not given: yes.) */
  works?(d: D): boolean;
  pushes?(d: D): boolean;
  /**
   * What it pushes the ship with now, in the part's own axes; null: nothing. Asked every physics step of the ship being
   * flown, so keep it cheap; never for a ship nobody flies, nor in the hangar, whose Δv and TWR leave it out. The game adds
   * it to the engines' and wings' forces. It must not change s. Values that aren't finite numbers drop the push; too large,
   * they are cut to what the part's mass allows.
   */
  push?(d: D, s: S, env: Env): Push | null;
  /** How far along each of the model's animation clips is, 0 to 1. */
  pose?(d: D, s: S): Record<string, number>;
  /**
   * The steady parts as data (src/modules/steady.ts): motions in place of `tick`, pose rules in place of `pose`, and when
   * `work` is asked. A player's mod gives a module as this only: its `work` is asked of the mod on a change, by message.
   */
  steady?: Steady;
}
/** A module's push, in the part's own axes (+Y out of its top), from its centre. Leave out what it doesn't give. */
export interface Push {
  /** N. */
  force?: [number, number, number];
  /** Where the force acts, m from the part's centre (default: the centre). Off the centre of mass, it turns the ship too. */
  at?: [number, number, number];
  /** N·m. */
  torque?: [number, number, number];
  /** Drag against the air going past, at the same point: area m² and drag coefficient. */
  drag?: { area: number; cd: number };
  /** m/s: the whole ship is carried this fast, as by a warp field: where it is changes, how fast it goes does not. Only in space, and slower the nearer its body (sim/flight.ts). */
  carry?: [number, number, number];
}
export interface Readout {
  label: string;
  value: string;
  /** A bar under it, 0 to 1. */
  level?: number;
}
/** What the player can do with a module, in the part's menu: a button, or a switch (give `on`), or a slider (`slider`), or a choice (`choice`). */
export interface ModuleAction<D, S> {
  /** A switch drawn as one of a row of chips under a title, with a short name there; `label` stays its whole name. */
  chip?: { under: string; label: string };
  label(d: D, s: S): string;
  /** Where its row goes in the menu, if not by its kind: a button among the actions, the rest with the main control. */
  section?: "main" | "setup" | "details";
  /** Under its row: a sentence that explains it, or what came of using it. */
  note?(d: D, s: S): string | string[] | undefined;
  /** No row of its own in the part's menu (what holds its number is drawn by others). On an action button all the same, unless alone. */
  noRow?: true;
  /** Each part by itself: not with its symmetric copies or its group, and not on an action button. */
  alone?: true;
  /** Leave it out of the menu: for a part that has no use for it. */
  hide?(d: D, s: S): boolean;
  /** Give this to make it a switch: is it on? */
  on?(d: D, s: S): boolean;
  /** Give this to make it a slider: its range, and where it stands. Keep the number in s. (One from an old save may be outside the range: limit it where you use it.) */
  slider?: {
    min: number;
    max: number;
    /** Its max, where that depends on the part's settings. */ most?(
      d: D,
    ): number;
    step?: number;
    unit?: string;
    /** A limiter, drawn as a bar with two ends. low: the action that holds its lower end, below 0 (that one has no row of its own). mirrored: one number, either way about 0. */
    limit?: { low?: string; mirrored?: true };
    value(d: D, s: S): number;
    /** How much of it goes by in a second, where it takes time to get there. */ rate?(
      d: D,
      s: S,
    ): number;
  };
  /** Give this to make it a choice from a list (id: name). Keep the id in s. */
  choice?: {
    options: Record<string, string> | ((d: D, s: S) => Record<string, string>);
    value(d: D, s: S): string;
  };
  /**
   * Do it (change s). value: for a button, true; for a switch, which way; for a slider, the number (inside its range, rounded
   * to its step); for a choice, the id. Symmetric copies of the part, and its group, all do it together.
   */
  run(d: D, s: S, env: Env, value: any): void;
}
/** The events a module hears: the game's (not the plugins' own, nor checkpoints or sounds), and what is new. */
export type ModuleEvents = {
  [
    K in Exclude<
      SimEvent["type"],
      "plugin" | "pluginError" | "checkpoint" | "partSound"
    >
  ]: Extract<SimEvent, { type: K }>;
};

/**
 * What a module is told, in every callback: read only, worked out only when asked for, and the same for everyone who sees the
 * ship. In the hangar the figures are those of a ship standing on the ground, and `to` gives null.
 */
export interface Env {
  /** In flight, or in the hangar. */
  flying: boolean;
  play(sound: string): void;
  /** Takes up to this many samples out of the ship's bottles and scoops (boxes: and out of its sample boxes), for this part to keep. */
  takeSamples(most: number, boxes: boolean): Sample[];
  /** A part of the ship being flown only: tell the player something that needs seeing to. */
  warn?(message: string): void;
  /** The same: its battery is flat. */
  flat?: boolean;
  /** The same: all of a store aboard is lost and this part breaks. */
  fail?(store: string, message: string): void;
  // ---- The ship
  landed: boolean;
  /** Afloat, not on solid ground. */
  water: boolean;
  /** 'landed', 'afloat' or 'flying'. */
  situation: "landed" | "afloat" | "flying";
  body: { id: number; name: string };
  radius: number;
  /** Where it stands: planet-fixed, unit length. */
  place: [number, number, number];
  /** World time, s. */
  time: number;
  /** Above sea level, m. */
  altitude: number;
  /** Above the ground, m. */
  height: number;
  /** Over the ground, m/s. */
  speed: number;
  /** Up (+) or down, m/s. */
  climb: number;
  /** Round its body, m/s. */
  orbitSpeed: number;
  /** kg/m³ */
  airDensity: number;
  /** Speed through the air, in times the speed of sound (0 without air). */
  mach: number;
  /** 0 in space, 1 at the body's sea level. */
  pressure: number;
  /** Pull of the body here, m/s². */
  g: number;
  /** kg */
  mass: number;
  throttle: number;
  /** Stages fired. */
  stage: number;
  sas: string;
  rcs: boolean;
  gear: boolean;
  /** How many are aboard. */
  crew: number;
  /** How good the best scientist aboard is: 0 (none, or a beginner) to 4. */
  scientist: number;
  /** How many scientists are aboard. */
  scientists: number;
  /** The parts on the ship that aren't broken, by id. */
  fitted: readonly string[];
  /** Radiation in the open, as % a day of what somebody can take before they have to rest. */
  radiation: number;
  /** How full the battery is, 0..1; null: it has none. */
  battery: number | null;
  /** kg aboard, by resource. */
  stores: Readonly<Record<string, number>>;
  /** How much of the propellant to be made is fuel, by weight; the rest is oxidizer. null: no tank takes any. */
  fuelShare: number | null;
  /** Landed: how far the part's bottom is above the ground, m. */
  above: number;
  /** Where something is, in the ship's axes: 'sun', 'body', 'target', 'home', 'velocity', 'north', or a plugin's. null: no such thing now (or in the hangar). */
  to(name: string): Sight | null;
  // ---- This part
  part: {
    /** The option chosen of each choice of its versions. */
    version: Readonly<Record<string, string>>;
    /** The stage it is let go at, as the player counts them; null: never. */
    stage: number | null;
    /** Of the end of the ship it is nearer to, K. */
    temperature: number;
    sunlit: boolean;
    /** Its engine is lit and has what it needs. */
    running: boolean;
    /** All the way open (its "deploy" module); true for a part that doesn't open. */
    open: boolean;
    /** As env.to, in the part's own axes. */
    to(name: string): Sight | null;
  };
}
/** Older names for the same thing. */
export type WorkEnv = Env;
export type ModuleEnv = Env;
/** One part's module states, by module name. */
export type ModuleStates = Record<string, Record<string, any>>;
