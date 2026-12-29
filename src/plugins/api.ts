import type * as THREE from "three/webgpu";
import type { PlayOpts } from "../audio/engine";
import type { PartModule } from "../modules/types";
import type { SimEvent, Snapshot } from "../sim/protocol";
import type { PluginAim } from "../sim/aims";
import type { Vec3 } from "../sim/vec";
import type { MenuRow, Tone } from "../ui/partMenu";
import type { Compiled } from "../vessel/craft";
import type { PluginApi, Undo } from "./registry";
import type { MusicState, Song } from "../music/score";
import type { Weather } from "../render/snowfall";
import type { Picture, PictureOpts, TitleView } from "./title";
import type { Place, WorldObject } from "./worldObjects";
import type { ShipPart, ShipView } from "./shipViews";
import type { MapLine } from "../render/mapLines";
import type { MapOverlay } from "../render/mapOverlay";
import type { Readout } from "../ui/hud";
import type { CockpitPage } from "./cockpitPages";
import type { MapTab } from "../ui/modTabs";
import type { Look, Panel } from "../ui/modPanels";
import type { Design } from "../vessel/shipPlan";
import type { Earned, NarratorLine, NarratorMoment } from "./narration";
import type { PageNews, Parts } from "../gate/surface";

// The plugin API: what a mod is given (events, ctx) and what it may say (p.set, commands). No hooks: the game never calls a mod and waits.
// See plugins/README.md for the guide. Something a mod may come to need raises PLUGIN_API (src/plugins/manifests.ts), and its doc comment says "(API n)".

/** Everything the sim reports (liftoff, stage, touchdown, ...), as events. */
export type SimEvents = {
  [K in Exclude<SimEvent["type"], "plugin" | "pluginError">]: Extract<
    SimEvent,
    { type: K }
  >;
};

// ---- parts.ts: part data, the same for the hangar, the sim and the renderer ----------------
export type PartsPlugin = PluginApi<Record<never, never>, null> & {
  /** A new thing parts can do. Part files turn it on as "<plugin id>.<name>" under "modules". */
  module<D extends object, S extends object>(
    name: string,
    def: PartModule<D, S>,
  ): void;
  /** Something for parts to point at: part files use it as "<plugin id>.<name>" in "point". way: the direction from a ship, or null. Worked out alike on every thread and for every player, so only from what it is given. */
  aim(name: string, way: PluginAim): void;
  /** Something ships can hold, called "<plugin id>.<name>" in a module's `work`. store: the kind of room it takes, which part files give ("holds"). */
  resource(
    name: string,
    def: { name: string; store: string; storeName?: string },
  ): void;
};
export type {
  Env,
  ModuleAction,
  ModuleEnv,
  ModuleEvents,
  PartModule,
  WorkEnv,
} from "../modules/types";
export type { Sight } from "../sim/aims";
export type { AimFrom, PluginAim } from "../sim/aims";
export type { Work } from "../vessel/resources";

/**
 * What a mod keeps, in types of its own (API 2): `UiPlugin<{ world: { lines: Line[] } }>` makes `ctx.world` a `{ lines: Line[] }`,
 * and the same for `state` (SimPlugin and UiPlugin alike) and `settings`. Each stays plain JSON. Left out: any object.
 */
export interface Kept {
  state?: object;
  world?: object;
  settings?: object;
  /** What `send` and `onMessage` carry, by name: `{ boost: boolean }`. */
  messages?: Record<string, unknown>;
}
type Messages<K extends Kept> =
  K["messages"] extends Record<string, unknown>
    ? K["messages"]
    : Record<string, any>;

// ---- ui.ts: what the player sees, hears and presses, on the main thread -------------------------
/** A launch site, and where it is: the root frame, m, for now. */
export interface SiteView {
  id: string;
  name: string;
  body: number;
  position: Vec3;
  /** What stands there. */
  buildings: BuildingView[];
}
/** A building at a launch site. */
export interface BuildingView {
  id: string;
  kind: string;
  name: string;
  /** m from the middle of the pad to its own. */
  north: number;
  east: number;
  /** Where its front is. */
  faces: string;
  /** Its doors stand open. */
  open?: boolean;
  /** A ship can start from it. */
  pad?: boolean;
  /** It is a runway, so long and wide, m. */
  runway?: { long: number; wide: number };
}
/** Somebody hired. */
export interface CrewView {
  id: string;
  name: string;
  role: string;
  /** 1 to 5. */
  level: number;
  state: "free" | "resting" | "aboard" | "outside" | "away";
  /** The ship they are on. */
  ship?: string;
  /** Where they sit, on the ship flown. */
  part?: number;
  seat?: number;
}
/** What holds the ship flown to another that is docked into it. */
export interface DockedView {
  part: number;
  parent: number;
  ships: string[];
  /** By a grabber, not by ports. */
  grabbed: boolean;
}
/** The electricity of the ship flown: Wh and W. */
export interface PowerView {
  charge: number;
  cap: number;
  make: number;
  use: number;
  sun: number;
  level: 0 | 1 | 2 | 3;
}
/** A part of the ship flown. */
export interface PartView {
  /** Its number, as news, commands and `faults` have it. */
  part: number;
  /** In the catalog. */
  id: string;
  name: string;
  /** "tank", "engine", "chute"… */
  kind: string;
  /** The `faults` it can have. */
  faults: string[];
}
/** A robotic joint of the ship flown: degrees, a piston m. */
export interface JointView {
  part: number;
  kind: string;
  at: number;
  to: number;
  /** speed, min, max and control: left out for a piece of an arm that a formula moves, not a slider. */
  speed?: number;
  min?: number;
  max?: number;
  unit: string;
  moving: boolean;
  /** What hangs on it is too heavy to move that way. */
  stuck: boolean;
  /** What `use_part` calls it. */
  control?: string;
}
/** An action button of the ship flown. */
export interface ButtonView {
  n: number;
  name: string;
  on: boolean;
}
/** The star, planets and moons. */
export interface BodyView {
  /** Not its place in this list: look one up with find(). */
  id: number;
  name: string;
  radius: number;
  /** Its pull: the gravitational parameter, m³/s². */
  mu: number;
  /** Above this, m, there is no air to speak of and no mountain: ships can coast there. */
  space: number;
  /** m up: a low orbit, just over that. And what it takes to get there from the ground, m/s, for a rocket of two stages flown well (Infinity: no rocket leaves it, or there is no ground). */
  low: number;
  to_orbit: number;
  /** m/s of engine from that orbit down to the ground, with nothing to spare. In air it is the most it can be: air and parachutes take much or all of it. */
  land_cost: number;
  /** m/s from a low orbit round Tellus: to leave for it at the best time, and into a low orbit there, with nothing to spare. Back home costs `enter` again. Infinity: another star's. */
  trip_cost: { leave: number; enter: number };
  /** There is ground to stand on: not a star or a gas giant. */
  solid: boolean;
  /** How far its pull is the one that counts, m: past this, ships go round what it goes round. Infinity for the star. */
  soi: number;
  position: Vec3;
  /** The axis it spins round, a unit vector: east, north and how far an orbit leans are measured from it. */
  pole: Vec3;
}
/** The season somewhere: its name and how far through it, 0..1. Null on a world without seasons. */
export type SeasonNow = {
  name: "spring" | "summer" | "fall" | "winter";
  through: number;
} | null;
export interface UiCtx {
  /** The latest from the sim (null in the hangar), the physics' own figures: stores, works, crew and much more. Read only. `ctx.ship.figures` has them worked out. */
  readonly flight: Readonly<Snapshot> | null;
  /** The ship being flown, or last launched, as the game has worked it out: parts, stages, mass. Read only. */
  readonly craft: Readonly<Compiled>;
  /** Play a sound once: one of the game's, or of a mod as "<mod id>.<file name>". */
  playSound(id: string, opts?: PlayOpts): void;
  /** A copy of one of this plugin's models, by file name ("hat.glb"), or null. Materials are shared between copies. */
  model(file: string): THREE.Object3D | null;
  /** Put something in the world, near the ship or the launch pad. It stays until you remove it, or the plugin is switched off. */
  addObject(object: THREE.Object3D, place: Place): WorldObject;
  /** The title screen, to dress up, or null once it is gone. */
  readonly title: TitleView | null;
  /** The ground at a place (planet-fixed, unit length): m above sea level, whether a sea lies over it, and how steep, degrees. */
  ground(
    body: number,
    place: Vec3,
  ): { height: number; water: boolean; slope: number };
  /** Give orders by name, and hear how it went: what the game and other mods can be told to do. */
  readonly commands: Commands;
}
/** What a mod's events are given: the parts of 2.6 (made from src/gate/surface.ts) and the few things only the page has. */
export type ModCtx<_K extends Kept = Kept> = UiCtx & Parts;
/**
 * How the ship being flown is. Metres, seconds, m/s, degrees; shares in percent. Heights are above sea
 * level, but for `ground`. Null: it has none (no orbit on the ground).
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- looked up by name, which an interface can't be
export type FlightState = {
  ship: string;
  body: string;
  /** The world's difficulty (API 9). */
  level: "easy" | "standard" | "hard";
  situation:
    "on the pad" | "on the ground" | "flying" | "coasting" | "destroyed";
  paused: boolean;
  /** Since it stood on the pad. */
  time: number;
  /** The world's clock, the one ctx.clock.time and ctx.world.positionAt go by (API 7). */
  world_time: number;
  /** Where it is from the middle of the body, m, and how it moves round it, m/s; world axes, as ctx.world's (API 7). */
  position: number[];
  velocity: number[];
  /** To ignition, while it counts down. */
  countdown: number | null;
  /** The place under it, degrees: north and east are positive. */
  latitude: number;
  longitude: number;
  altitude: number;
  /** Height above the ground or the sea. */
  ground: number;
  /** Up, or down if negative. */
  climb: number;
  /** Over the ground, as is mach's; orbit_speed is round the body. */
  speed: number;
  orbit_speed: number;
  mach: number;
  /** Of the air it flies into (q), kPa. */
  pressure: number;
  /** Infinity: it leaves the body. */
  apoapsis: number | null;
  periapsis: number | null;
  to_apoapsis: number | null;
  /** How high it gets with the engine shut off now, with the drag still to come: in the air, less than apoapsis. */
  coasts_to: number | null;
  to_periapsis: number | null;
  /** Where the nose points: above the horizon, and by the compass. */
  pitch: number;
  heading: number;
  /** Where the nose belongs on the way to orbit, above the horizon: what the mark on the ball shows. */
  climb_pitch: number;
  /** Where it is going, over the ground. */
  path_pitch: number | null;
  path_heading: number | null;
  sas: string;
  /** Still on its way to where it was told to point. */
  turning: boolean;
  throttle: number;
  /** How far out the flaps are set, percent of all the way: 0 in, 50 half; null: the ship has none (API 7). */
  flaps: number | null;
  /** Of the thrust now, against its weight here. */
  thrust_to_weight: number;
  /** Stages fired, of how many, and what the next one does. */
  stage: number;
  stages: number;
  next_stage: string | null;
  /** What the next stage lets go of has burnt out, to the last of its push, while an engine it keeps still has fuel (API 7). */
  next_drops_spent: boolean;
  /** An engine that has been lit, and is still aboard, has something left to burn (API 7). */
  engines_fueled: boolean;
  /** Left in the stage that burns, or will next, percent. */
  fuel: number;
  /** Left in all, in space: all that is aboard, also in stages no autopilot would fire (check_fuel judges by those it will). */
  delta_v: number;
  /** Of what it can take. */
  heat: number;
  stress: number;
  /** Parachutes open. */
  chutes: number;
  battery: number | null;
  /** How many times as fast as it goes by itself time goes now. */
  warp: number;
  /** The map is open. */
  map: boolean;
  /** The ship flies planned burns by itself. */
  auto_burn: boolean;
  /** How many burns are planned; until the first one starts, and what is left of it. */
  burns: number;
  to_burn: number | null;
  burn_delta_v: number | null;
  plan: BurnState[];
  /** What it is to go to; how far that is, and how fast against the ship. */
  target: string | null;
  target_distance: number | null;
  target_speed: number | null;
  /** How near the path comes to it, middle to middle, and when; the same with the burns planned. */
  closest_distance: number | null;
  closest_in: number | null;
  planned_closest_distance: number | null;
  planned_closest_in: number | null;
  /** The target's orbit, when it goes round the same body: how far its plane leans from the ship's, and its highest and lowest points (API 2). */
  target_inclination: number | null;
  target_apoapsis: number | null;
  target_periapsis: number | null;
  /** A ship targeted: where it is from this one, m, and how it moves against it, m/s; world axes, as ctx.flight's (API 2). */
  target_position: number[] | null;
  target_velocity: number[] | null;
  /** Its docking port, when one is near (2.5 km) and free: where it is from this ship's own port, and which way it faces (API 2). */
  target_port: { position: number[]; axis: number[] } | null;
  /** The body whose pull the path comes into next. */
  next_body: string | null;
  to_next_body: number | null;
  /** What comes along the path, in words: an encounter, the air, the ground. */
  path: string[];
  /** What mods measure (p.reading), by "<mod>.<name>". Null: nothing to measure now. */
  readings: Record<string, number | null>;
  /** Everybody outside the ship or in an open seat, and the seconds of oxygen left in their suit; left null: they breathe the air (API 13). */
  suit_air: { name: string; left: number | null }[];
  /** RCS: its thrusters are switched on, and the monopropellant left, percent; null: the ship has none (API 17). */
  rcs: boolean | null;
  monopropellant: number | null;
  /** A ship targeted within 50 km, as the ball and the docking marker show it (API 17). */
  target_marks: TargetMarks | null;
  /** A plane in the air near a runway, as the panel's RUNWAY line: m to its near end (0 or less: over or beside it), degrees to turn to line up, right counted up (null: not yet), m to come down, less than 0 up, for the gentle way in (null: not lined up) (API 17). */
  runway: { away: number; turn: number | null; down: number | null } | null;
  /** A plane low and slow, as the panel's LAND line: the speed to come in at and the most its wheels may sink, m/s (API 17). */
  land: { speed: number; sink: number } | null;
  /** A plane rolling on a runway: m of it ahead (API 17). */
  runway_left: number | null;
  /** m over the ground from where the ship last took off (API 17). */
  from_takeoff: number | null;
};
/** Along the ship's own axes, as its RCS keys push: m, or m/s. */
export interface Along {
  ahead: number;
  right: number;
  up: number;
}
export interface TargetMarks {
  /** Where it is, as point_nose takes a direction. */
  pitch: number;
  heading: number;
  /** Where its middle is from the ship's middle, m. */
  at: Along;
  /** How the ship moves against it, m/s, and which way that is (null: at rest). */
  moving: Along;
  moving_pitch: number | null;
  moving_heading: number | null;
  /** Its docking port, within 150 m: where it is from this ship's port, how far to push to get onto the line out of it, and how many degrees the two ports are from square to each other. */
  port: { at: Along; to_line: Along; off: number } | null;
}
/** A planned burn. Its parts are m/s, and apoapsis and periapsis are those of the orbit it leads to. */
export interface BurnState {
  name: string;
  starts_in: number;
  delta_v: number;
  seconds: number;
  prograde: number;
  normal: number;
  radial: number;
  /** Null until it is worked out. */
  body: string | null;
  apoapsis: number | null;
  periapsis: number | null;
  /** What comes along the path it leads to, in words. */
  path: string[];
  /** Why it can't be flown. */
  problem: string | null;
}
export interface CommandField {
  /** array: of strings, or of what `items` says. */
  type: "number" | "string" | "boolean" | "array" | "object";
  description: string;
  optional?: boolean;
  enum?: string[];
  min?: number;
  max?: number;
  /** array: of numbers, or of lists of numbers, where not of strings. */
  items?: { type: "string" | "number" | "array"; items?: { type: "number" } };
}
export type CommandArgs = Record<string, unknown>;
/** What to say, or a picture: a data: address of a JPEG or PNG. */
export type CommandResult = string | { image: string } | void;
export interface Command {
  name: string;
  /** The name it had before: commands.run still takes it, so mods that use it go on working, but it is not listed (API 2). */
  was?: string;
  description: string;
  input?: Record<string, CommandField>;
  /** It changes nothing. */
  readOnly?: boolean;
  /** It works when no ship is being flown too. */
  anywhere?: boolean;
  /** Which permission covers it. Default: look if read-only, else fly. */
  group?: "build" | "delete" | "files" | "own" | "show";
  /** The most it may run, for each caller: "alone" (a second ask while the first runs is refused), or so many a minute. Default: no limit. */
  rate?: "alone" | { perMinute: number };
  /** Does it at once. What it returns is told to whoever asked; what it throws is why it can't be done. */
  run(
    args: CommandArgs,
    who?: import("../gate/table").Caller,
  ): CommandResult | Promise<CommandResult>;
  /** What a mod's ctx is answered instead: the same as data, where `run` says it in words for an agent. */
  gives?(args: CommandArgs): unknown;
}
export interface CommandAnswer {
  ok: boolean;
  say: string;
  /** A picture, if that is what was asked for: a data: address. */
  image?: string;
  /** Since the last answer this plugin was given. */
  events: string[];
  /** Null: nothing is being flown. */
  state: FlightState | null;
  /** What the game asks and waits to be told: the command `answer_question` does. player: only the player can answer it. goesOn: a card on the screen, which nothing waits for. */
  question: {
    title: string;
    text: string;
    buttons: string[];
    player?: true;
    goesOn?: true;
    /** The other cards on the screen. */
    also?: {
      title: string;
      text: string;
      buttons: string[];
      player?: true;
      goesOn?: true;
    }[];
  } | null;
}
export interface Commands {
  readonly list: Required<Omit<Command, "run" | "gives" | "group" | "rate">>[];
  /** Why no orders can be given at all, such as in the online world, or null. */
  readonly closed: string | null;
  /** Never fails: `ok` says how it went. Only in a world of the player's own, and mostly only in flight. signal: calls off a wait. */
  run(
    name: string,
    args?: CommandArgs,
    opts?: { signal?: AbortSignal; asAgent?: boolean },
  ): Promise<CommandAnswer>;
}
/** Something a crew member outside can do: a button, and a key (one letter). gesture: they act it out. */
export interface CrewAction {
  key: string;
  label: string;
  gesture?: "kneel" | "work" | "wave" | "thumb";
  act(): void;
}
export type { Earned, NarratorLine, NarratorMoment, Undo };
export type {
  CockpitPage,
  Design,
  Look,
  MenuRow,
  Panel,
  Tone,
  MapTab,
  MapLine,
  MapOverlay,
  MusicState,
  Picture,
  PictureOpts,
  Place,
  Readout,
  ShipPart,
  ShipView,
  Song,
  TitleView,
  Weather,
  WorldObject,
};
/** What `p.on` hears in ui.ts: the sim's events, and the page's news, as the shapes of the entries in src/gate say. */
export type UiEventMap = SimEvents & PageNews;
export type UiPlugin<K extends Kept = Kept> = PluginApi<
  UiEventMap,
  ModCtx<K>,
  Messages<K>
> & {
  /** The parts of `ctx` (ship, world, clock ...), for use while setting up, when no event has given you `ctx` yet. */
  readonly ctx: Parts;
  /**
   * Say what holds from now on (API 3): a camera, a wind, the rows under the staging panel, the keys you take. The game uses it until
   * you set it again, or take it back with null, or the mod is switched off. Names and shapes: `Values`, and the table in src/gate/.
   * Where the game needs an answer worked out for the moment (a part's menu, the soil), it first tells you in news (partMenuFor,
   * soilFor ...); set the value in answer.
   */
  set<N extends keyof Values>(name: N, is: Values[N] | null): void;
  /**
   * A panel of your own, in flight, in the map or in the builder: rows of the game's controls, a box to fill with any HTML, or
   * both. The player opens it with the Panels button, and can move it. Returns a function that takes it away (API 2).
   */
  panel(c: Panel<ModCtx<K>>): Undo;
  /** Something more to be told to do, as "<plugin id>.<name>": by other plugins, and by an AI agent. Returns a function that takes it away (API 2). */
  command(
    c: Omit<Command, "run"> & {
      run(
        args: CommandArgs,
        ctx: ModCtx<K>,
      ): CommandResult | Promise<CommandResult>;
    },
  ): Undo;
  /**
   * A number of your own in the flight state, as "<plugin id>.<name>": `when` and `wait_until` can compare it like the
   * game's, and an AI agent is told it. fn: how it is now, or null when there is nothing to measure. It is asked for
   * often, so keep it quick. description: what it is, and its unit. Returns a function that takes it away (API 2).
   */
  reading(
    name: string,
    description: string,
    fn: (ctx: ModCtx<K>) => number | null,
  ): Undo;
  /**
   * Run fn each time this comes true: a number in the flight state compared, like "apoapsis > 85000". Looked at for
   * every step of the physics, and afresh with every flight: what is true as one starts is told at once. Returns a function
   * that stops it (API 2).
   */
  when(
    condition: string,
    fn: (state: FlightState, ctx: ModCtx<K>) => void,
  ): Undo;
  /** three.js, for building shapes and materials. */
  readonly three: typeof THREE;
};

import type { Values } from "../gate/types";
export type { Values };

/** A mod's setup, as it was written: `export default definePlugin().ui((p) => { … })`. */
export function definePlugin<K extends Kept = Kept>() {
  return {
    ui: (setup: (p: UiPlugin<K>) => void) => setup,
  };
}

/** The files a mod may hold, as types (the reference is made from them). */
export type * from "./formats";
