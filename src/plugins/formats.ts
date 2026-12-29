/**
 * formats.ts: the files of a mod, as types.
 *
 * What it is for: the data files of a mod (plugin.json, parts, changes, air and the rest) were written down only in prose. These types
 * say what each holds. scripts/modDocs.mjs prints them in the mod reference; nothing in the game imports them.
 * What it owns: the shapes only. The game's own checks (manifestCheck.ts, partFile.ts, and the readers of each folder) decide what is
 * accepted; where they differ from a line here, they win, and the Mods list says what is wrong with a file.
 *
 * Each exported type's comment starts "File: <where>", which the reference uses as its heading.
 */

/**
 * A direction or a place, `[x, y, z]`, in the part's own axes (+Y up the rocket) and metres, unless said.
 * @public
 */
export type Vec3 = [number, number, number];
/**
 * A colour as text: `"#c8202c"`.
 * @public
 */
export type Color = string;
/**
 * A curve: 2 to 32 points from the lowest x up, `[x, y]` or `[x, y, slope before, slope after]`, joined by straight lines.
 * @public
 */
export type Curve = ([number, number] | [number, number, number, number])[];

/**
 * File: `plugin.json`, at the top of the mod's folder. What a mod is.
 * The folder name is the id. A mod from a web address lists every file in `files`.
 * @public
 */
export interface PluginJson {
  /** For an editor: `"/modding/plugin.schema.json"` checks the file as you type. */
  $schema?: string;
  /** Letters, digits, `_` and `-`, at most 40, the first a letter or a digit; the same as the folder name. Not `modules`, `gate`, `game`, `agent` or `sandbox`. */
  id: string;
  name: string;
  version: string;
  /** The mod API it was made for. The game runs any up to its own (`PLUGIN_API`); the API only grows. */
  api: number;
  /** On unless false, until the player chooses. */
  enabled?: boolean;
  /** Mods it can't work without: not loaded if one is missing or off. */
  needs?: string[];
  /** Mods to load after, when they are there. */
  after?: string[];
  /** Mods it stands in for, such as `["comms"]`: their code stands still while this one is on, and their parts and other files stay. If this one is turned off or fails, they go on. See "Replace a mod of ours". (API 7) */
  replaces?: string[];
  /** false: it stays out of the online world. Only mods built into the game ever run there. */
  online?: boolean;
  /** Switches of its own in the Mods list. */
  options?: PluginOption[];
  /** For a mod from a web address: every file it has, such as `parts/panel.json`. At most 400, or 5000 from a zip. */
  files?: string[];
  /** The permissions it needs beyond looking, its own things and showing: `fly`, `physics`, `build`, `delete`, `files`. */
  can?: string[];
  /** Where it runs: `title` (the first page), `builder` (the builder and ship list), `flight`, `map` (in flight or from the builder). All four if left out. A mod with code is started when the player comes into a place it runs in, and stopped when they leave to one it doesn't; moving between places it runs in never restarts it. */
  runs?: ("title" | "builder" | "flight" | "map")[];
  author?: string;
  /** Shown in the Mods list. */
  description?: string;
}
/** A switch of a mod.
 * @public
 */
export interface PluginOption {
  id: string;
  name: string;
  /** On at first unless false. */
  on?: boolean;
  /** On by itself only between these days, both included: `["12-01", "01-06"]`. */
  season?: [string, string];
}

/**
 * File: `parts/<name>.json`. A part; its id is `<mod>.<name>`. A field the game doesn't know is refused, and the Mods list says what is
 * wrong. Units are kg, m, s, N, W and K unless said. +Y is up the rocket and the origin is the middle of the part's bottom.
 * A file with `like` starts from another part, and every other field says what differs, as `changes/` does ("+10%", "*2").
 * A part must be able to attach: `top`, `bottom`, `srf` or `nodes`.
 * @public
 */
export interface PartJson {
  /** May be left out; if given, the part's id. */
  id?: string;
  name: string;
  /** A short name, for stage labels (the name). */
  short?: string;
  desc?: string;
  /** Another part's id to start from. */
  like?: string;
  /**
   * What the game does with it (`part`: nothing of its own). Some kinds need a block: `engine` and `solid` need `engine`; `leg`
   * needs `srfY` and `modules.deploy` with `"group": "gear"`; `chute`, `fairing`, `light`, `rcs`, `mono` and `fin` need the field
   * of that name; `shield` needs `shieldTemp`.
   */
  kind?:
    | "part"
    | "pod"
    | "tank"
    | "engine"
    | "solid"
    | "decoupler"
    | "radial"
    | "nose"
    | "adapter"
    | "leg"
    | "chute"
    | "fairing"
    | "light"
    | "rcs"
    | "mono"
    | "fin"
    | "dock"
    | "shield";
  /** Where the parts list shows it (by kind). A new name makes a new category. */
  category?: string;
  /** How advanced it is, 1 (early) to 10 (far future): the parts list sorts by it. */
  era?: number;
  /** Where the figures come from. */
  sources?: string[];
  /** Not in the builder's parts list. */
  hidden?: boolean;
  /** A thing to carry, no part of a ship. `loose`: listed in lockers only, and free. `unlisted`: listed nowhere, not sold or traded. */
  thing?: "loose" | "unlisted";
  /** The step that opens it, for a part learned from something found: letters, digits and `_`, at most 20. */
  alien?: string;

  // Weight, size and what it takes.
  /** Dry, up to 1e7 kg. */
  mass: number;
  /** Height, more than 0, up to 200 m. */
  h: number;
  /** Radius at the top and the bottom, up to 60 m. */
  rTop: number;
  rBot: number;
  /** A rectangle, not round: its half width (X) and half depth (Z), up to 60 m. */
  box?: [number, number];
  /** Of a `box`: where its X sides are flat, `[from, to]` along Z, m. All of them if left out. */
  flatSide?: [number, number];
  /** kg of propellant, up to 1e8. */
  prop?: number;
  /** What `prop` is, on a part that has some: `kerolox`, `methalox`, `hydrolox`, `storable`, `kerosene`, `hydrogen`, `solid`, `mono` or `xenon`. */
  fuel?: string;
  /** Monopropellant for the RCS, kg, up to 1e6. */
  mono?: number;
  /** A capsule made to come home: it may come down at any tilt, and takes a blow of 9 m/s where `crash` doesn't say. */
  tough?: boolean;
  /** m/s of a blow it takes, on the ground or from another ship, 0.5 to 500 (by kind: a tank 5, an engine 6, a pod 8, a leg 10). */
  crash?: number;
  /** The most its skin takes, K, up to 10000 (by kind). */
  maxTemp?: number;
  /** The bottom face is a heat shield that takes this, K. */
  shieldTemp?: number;
  /** kg of ablator per m² of the bottom face when new, up to 200. It is used up coming through air, and then the face takes only `maxTemp`. (A shield: 35, a capsule: 1.5.) On a `shield` it is the usual load: the builder sets from a fifth of it to twice as much. */
  ablator?: number;
  /** g it takes before it breaks off, up to 1000 (by kind). */
  maxG?: number;
  /** Where the middle of its weight is, `[x, y, z]` m from the part's own middle, none further than the part is big (`[0, 0, 0]`). */
  massAt?: Vec3;
  /**
   * Moves where the air's push goes through, `[x, y, z]` m, none further than the part is big (`[0, 0, 0]`): on a capsule or heat
   * shield that comes down blunt end first (up, `y`, makes it steadier; to a side, and it flies at an angle), and the height of a
   * part that sticks out at a ship's side. Elsewhere it does nothing.
   */
  liftAt?: Vec3;
  /**
   * A capsule or probe core: the ways its computer can hold the ship, besides holding it still, which every one can. Any of
   * `prograde`, `retrograde`, `normal`, `antinormal`, `radialin`, `radialout`, `target`, `maneuver`, `body`, `detranslate`, `plane`
   * (all of them). A ship can do what any of its working computers can.
   */
  sas?: string[];
  /**
   * What it costs, 0 to 1e7, in place of what the game works out from what it is. Only the part's own file says it: a part made
   * `like` it doesn't take it over, and a version or a file in `changes/` can't set it (the value `prices` changes what parts cost).
   */
  price?: number;
  /** A decoupler: N·s it shoves the two sides apart with as it lets go, up to 1e7 (enough for 1 m/s apart along a stack, 1.5 m/s off a side). Light sides fly off faster than heavy ones, 20 m/s at most. Ours: 2000 for a 1.8 m stack, 2200 for a side. */
  push?: number;
  /**
   * `false`: no propellant goes through it, so the tanks and engines that hang on it share nothing with the rest of their stage.
   * `"switch"`: the same, until its switch in the builder lets it through. A decoupler and a docking port have that switch
   * anyway, shut at first (a port for what is built onto it as for a ship that docks), and need not say; on those, `"open"`: the switch is open when the part is put on a ship; `true`:
   * no switch, propellant always goes through; `false`: no switch, none ever does.
   */
  feed?: boolean | "switch" | "open";
  /**
   * A decoupler that stages hot unless the ship says otherwise: the engines of its staging light first and come to full
   * thrust, and only then does it let go. Without: it lets go first, and those engines light a moment later.
   */
  hotStage?: true;
  /**
   * A decoupler: the end that lets go, `top`, `bottom`, a node's name or `surface`; `others`: every end but the one it is fixed
   * by; `both`: all of them. Without it, and where it names the end the part is fixed by, it lets go of what it is fixed to and
   * leaves with what hangs on it. Another end: it stays on the ship, and what hangs on that end leaves. `both`: it comes away
   * by itself as well.
   */
  release?: string;
  /**
   * What goes off when it is torn from the ship, as kg of propellant, up to 1e6, besides the propellant in it. 0: it never goes
   * off, whatever it holds. (Tanks and thrusters by what is in them, a battery a little, a capsule never.)
   */
  explosive?: number;
  /**
   * How hard the propellant and thruster fuel in it go off, 0 to 3: 1 as it is (if left out), 0.5 half as hard, 3 three times. 0: it never goes
   * off, whatever it holds: struck hard, a tank leaks. Tanks that share their propellant count by their size. Besides
   * `explosive`, which adds kg. (API 7)
   */
  bursts?: number;
  /**
   * How much of its size holds the water off, 0 to 3 (1): an open frame less, a float more. It moves how the ship lies in the
   * water. No ship sinks.
   */
  floats?: number;
  /** A strut: this share more strength for the whole ship, up to 0.5. */
  brace?: number;

  // Where it fixes, and what fixes to it.
  /** It stacks on others at its top, its bottom. */
  top?: boolean;
  bottom?: boolean;
  /** It goes on the side of another part. `srfR`: from its axis to the face that touches, up to 60 m (`rBot`). `srfY`: how high that is (`h` / 2), up to 200 m. */
  srf?: boolean;
  srfR?: number;
  srfY?: number;
  /** For the `shape` `"propeller"`: how wide its cowling is (radius, m, up to 60) behind the blades, which go by it. The cowling widens from there to `rBot`. */
  front?: number;
  /** Others may go on its side. */
  srfTarget?: boolean;
  /**
   * More places to stack things, 1 to 32, by name (letters, digits, `_`, `-`; not `top`, `bottom` or `surface`). `dir` is the way
   * it looks out, `size` the radius there (`rTop`, or `rBot` if it looks down); `sized: false`: the size is a guess.
   */
  nodes?: Record<string, { at: Vec3; dir: Vec3; size?: number; sized?: false }>;

  // How it looks.
  /** The finish of the game's own shape (`white`). */
  look?: "white" | "steel" | "dark" | "capsule" | "gold" | "foam";
  /** A shape of the game's own, where the kind doesn't say. */
  shape?: PartShape;
  /** A `.glb` in `models/`. */
  model?: string;
  /** Moves the model, m. */
  modelAt?: Vec3;
  /** Materials of the model, each with the other material of the file it gets; up to 100, mostly set by a version. */
  looks?: Record<string, string>;
  /** Pieces of the model that stand another way, up to 200, mostly set by a version. `turn` is a quaternion `[x, y, z, w]`. */
  lie?: Record<
    string,
    { at: Vec3; turn: [number, number, number, number]; size: Vec3 }
  >;
  /** Surfaces of the model that shine or change color, 1 to 8. */
  glow?: GlowJson[];
  /** Pieces of the model that turn to face something, 1 to 4, each inside the one before. */
  point?: PointJson[];
  /** Pieces of the model the engine turns, 1 to 8; needs `engine` and `model`. */
  rotors?: RotorJson[];

  // Blocks that make it work.
  engine?: EngineJson;
  /** `cdA`: drag area, m² (up to 1e6). `maxQ`: the most push of the air it takes, Pa (up to 1e7). `radius`: the canopy's, m (up to 200). */
  chute?: {
    cdA: number;
    maxQ: number;
    radius: number;
    /** How far open it is while reefed, as a share of `cdA`, 0.02 to 1 (0.02). */
    half?: number;
    /** m over the ground, up to 100000: above that it stays reefed, and opens all the way once below (3 s after it is opened, at any height). It takes 8 s to fill from there: too low, and it lands before it is open. 0: it never opens further, a drogue. */
    fullAt?: number;
  };
  /** kg of shell for each m², up to 1e5. */
  fairing?: { areal: number };
  /** A lamp, on the lights switch. A `landing` light shines only with the legs down. */
  light?: {
    type: "strobe" | "landing" | "nav" | "flood" | "dock" | "strip";
    color: Color;
  };
  rcs?: RcsJson;
  /** A vent that empties the tank it sits on: kg/s at most, up to 100. */
  valve?: { rate: number };
  fin?: FinJson;
  /** A flat hull that lifts: as m² of wing (up to 10000), and which way its flat side looks, degrees round from the belly (0). */
  lift?: { area: number; turn?: number };
  /** A panel that swings out to slow the ship: m² (up to 1000), and how far, degrees, up to 90 (70). */
  airbrake?: { area: number; turn?: number };
  /** Takes in air for jets through a mouth of this many m² (up to 10000). `true`: enough for all of them. */
  intake?: boolean | { area: number };
  /** Reaction wheels: N·m on the axis they turn best, W more while turning hard, and the share of it for pitch, roll and yaw, 0 to 1. */
  wheel?: { torque: number; power?: number; axes?: [number, number, number] };
  tire?: TireJson;
  /** A leg's sole when it stands open, and how far it gives (up to 5 m). */
  foot?: { at: Vec3; travel: number };
  power?: PowerJson;

  // People.
  /** Room for crew. */
  crew?: CrewRoomJson;
  /** What it is like inside; only with `crew`. */
  inside?: InsideJson;
  /** A way out with no seat. */
  airlock?: { hatch: Vec3 };
  /** Something to climb: a line from `base` along `up` for `len` m (up to 200), rungs facing `out`. */
  ladder?: { base: Vec3; up: Vec3; out: Vec3; len: number };
  /** Hatches inside, m across (up to 60), by point: `top`, `bottom`, a node's name or `surface`. */
  hatches?: Record<string, number>;
  /** Points that dock, by name (`top`, `bottom` or a node). A part of kind `dock` docks by its ends without this. */
  ports?: string[];
  /** Hatch faces on its sides, up to 32: the middle of each and m across. */
  flanks?: { at: Vec3; size: number }[];
  /** No room of its own, but open from end to end. */
  through?: boolean;
  /** A survival pod on its own: it comes down at up to `speed` m/s, has `days` of air, lets in the share `pass` of radiation. */
  survival?: { speed: number; days: number; pass: number };
  /** A packed pod: the id of the part it becomes when sealed and let go. Needs `crew` and `modules.deploy`. */
  inflates?: string;
  /** An inflatable room: its seats are there only while it is open. Needs `crew` and `modules.deploy`. */
  unfolds?: boolean;

  // Holding and carrying.
  /** Room, kg by kind of store: `{ "ore": 500 }`. */
  holds?: Record<string, number>;
  /** kg it is launched with, by resource, up to 20; no more than it `holds`. */
  carries?: Record<string, number>;
  /** It can be packed in a locker: litres it takes (up to 1e5), and how many lie in one place (1, up to 1000). */
  packs?: { volume: number; stack?: number };
  /** A locker: places (up to 200), litres and kg in all (up to 1e6 each). */
  locker?: { slots: number; volume: number; mass?: number };
  /** A bay: with its doors shut the air doesn't reach what lies in it. */
  bay?: boolean;
  /** Its wall can be made see-through from its menu. */
  seeThrough?: boolean;
  /** A hose: run from the inventory to another ship. */
  hose?: true;

  /** What the part can do, each with its settings. */
  modules?: PartModules;
  /**
   * Choices the player makes in the builder: 1 to 8, each with 2 to 60 options, the first as the file is. `show`: pieces of the
   * model only that option has. `set`: fields in place of the part's own (blocks merge, `null` takes one away; not `id`, `name`,
   * `kind`, `top`, `bottom`, `srf`, `versions`, `model` or `point`). `add`: added to the part's own. `as`: names it had before.
   * `inFlight`: it can be changed on a flying ship too, from the part's menu; what no longer fits is thrown out. Its options then only
   * `set` `prop`, `fuel`, `mono`, `mass`, `holds`, `carries` and `desc`.
   */
  versions?: Record<
    string,
    {
      name: string;
      as?: string[];
      inFlight?: true;
      options: Record<
        string,
        {
          name: string;
          as?: string[];
          show?: string[];
          set?: Record<string, unknown>;
          add?: { mass?: number; prop?: number; mono?: number };
        }
      >;
    }
  >;
}
/** The game's own shapes.
 * @public
 */
export type PartShape =
  | "node"
  | "habitat"
  | "lab"
  | "airlock"
  | "cupola"
  | "truss"
  | "cube"
  | "girder"
  | "beam"
  | "panel"
  | "hub"
  | "dockhub"
  | "dockinline"
  | "dockshield"
  | "claw"
  | "coupler"
  | "openbay"
  | "reactor"
  | "reactorfin"
  | "lighttank"
  | "radiator"
  | "dish"
  | "rack"
  | "depot"
  | "gyro"
  | "flywheel"
  | "seat"
  | "frame"
  | "bed"
  | "crate"
  | "stowage"
  | "lockerbox"
  | "pack"
  | "rollbar"
  | "cockpit"
  | "canopy"
  | "flightdeck"
  | "cabin"
  | "hold"
  | "propeller"
  | "jet"
  | "scoop"
  | "inlet"
  | "lifepod"
  | "lifebag"
  | "raftpack"
  | "raft"
  | "duolander"
  | "duorover"
  | "duolong"
  | "shuttlenose"
  | "shuttlebay"
  | "shuttleadapter"
  | "doubledelta"
  | "deltawing"
  | "splitfin"
  | "bogie"
  | "twin"
  | "twinnose"
  | "wedgenose"
  | "wedgecabin"
  | "wedgebody"
  | "wedgebay"
  | "wedgeadapter"
  | "wedgetwin"
  | "shuttlemount"
  | "shuttleramp"
  | "shuttletail"
  | "shuttlestep"
  | "wedgetail"
  | "uptail"
  | "sidepack";

/** In a part file: `engine`.
 * @public
 */
export interface EngineJson {
  /** N in empty space, up to 1e9. For an engine with `air`: standing still at home, at sea level. */
  thrustVac: number;
  /** s in empty space and at sea level, 0.1 or more. */
  ispVac: number;
  ispSL: number;
  /** s by air pressure (1: home, sea level), where a line between the two doesn't say it. */
  isp?: Curve;
  throttleable: boolean;
  /** The least it runs at, 0 to 1 of full thrust. */
  throttleMin?: number;
  /** How many times it can be lit, 1 to 10000 (any). */
  starts?: number;
  /**
   * The bells, up to 100: where each is (`x`, `z`), its exit radius and length, m, none past 60. Empty only for a part with a
   * `model` or the shape `propeller`; a solid motor needs one.
   */
  nozzles: { x: number; z: number; r: number; len: number }[];
  /** How the flame looks and sounds (`kerolox`). */
  exhaust?:
    "kerolox" | "methalox" | "hydrolox" | "hypergolic" | "solid" | "jet";
  /** What it burns (the one its `exhaust` goes with). A new name, such as `argon`, makes a new propellant for the whole ship. */
  fuel?: string;
  /** Flames of its own, up to 40 layers; `[]`: none. */
  flames?: FlameLayer[];
  sound?: EngineSoundJson;
  /** Thrust as a share of `thrustVac` (up to 10) by the share of propellant left: a solid motor's grain. */
  burn?: Curve;
  /** s from nothing to full thrust, up to 60. */
  spool?: number;
  /** A reactor: `cool`, s of full flow it lets out after each stop; `shine`, radiation 10 m to its side, % a day of a person's limit. */
  nuclear?: { cool: number; shine: number };
  /** How far it swings, degrees, up to 90 (5 if throttleable, else 0). */
  gimbal?: number;
  /** How fast it swings, degrees a second, 1 to 1000 (34). */
  gimbalSpeed?: number;
  /**
   * How far behind the nozzle its flame still heats what is in it, m, up to 200 (from its thrust: 3 × √kN, 2 to 60; a jet's half
   * that, a propeller's none). 0: its jet does no harm. It never burns what hangs in line under it or what is let go before it.
   */
  flame?: number;
  /** K its own running holds it at, at full throttle, up to 5,000 (by its kind, 400 to 600; a reactor 900). Over what the part takes, it overheats. */
  heat?: number;
  /** One that breathes air: the Mach number past which the air it takes in overheats it, 0.5 to 25. */
  maxMach?: number;
  /**
   * A solid motor that pushes a dropped stage clear: it is in no stage and counts for no Δv. As the piece it is on is let go
   * it lights by itself, and burns out on that piece.
   */
  onDrop?: true;
  /** W it needs at full thrust. */
  watts?: number;
  /** W its generator gives at full thrust. */
  makes?: number;
  /** A jet or a propeller: it works by the air. */
  air?: EngineAirJson;
  /** Ways it can run, 1 to 8. The first is the engine itself and gives only `id` and `name`. */
  modes?: EngineModeJson[];
}
/** How an engine does in the air. Thrust is `thrustVac` times `mach` times `density`.
 * @public
 */
export interface EngineAirJson {
  /** It needs air with oxygen, and an open intake on the ship. */
  oxygen?: boolean;
  /** false: it runs on electricity alone, and needs `watts`. */
  fuel?: boolean;
  /** By speed (Mach), 0 to 100. */
  mach: Curve;
  /** By the air's density (1: home, sea level), 0 to 100. */
  density: Curve;
  /** s from nothing to full thrust and back, up to 60. */
  spool?: number;
  /** `mach` times `density` never counts for more than this (up to 100). */
  most?: number;
  /** kg/s of air it needs at full push standing still at home. */
  flow?: number;
}
/** What a mode may change.
 * @public
 */
export type EngineChanges = Partial<Omit<EngineJson, "modes" | "air">>;
/** One more way an engine runs: `id` (letters, digits, `_`, `-`), `name` (at most 40), and only what it changes. `watts: 0` and `air: false`: none in this mode.
 * @public
 */
export interface EngineModeJson extends EngineChanges {
  id: string;
  name: string;
  air?: EngineAirJson | false;
}
/**
 * What an engine sounds like. A `file` is a sound of the mod (`sounds/`, named without the ending) or one of the game's.
 * `loud` and `pitch`: by the throttle, up to 16 points of `[x, y]`, each 0 to 10.
 * @public
 */
export interface EngineSoundJson {
  /** Heard over and over while it runs, up to 4. */
  run: {
    file: string;
    loud?: [number, number][];
    pitch?: [number, number][];
  }[];
  /** As it lights, is shut down, and runs out. */
  on?: string;
  off?: string;
  out?: string;
}
/** Thrusters.
 * @public
 */
export interface RcsJson {
  /** N each, up to 1e7. */
  F: number;
  /** The way each jet pushes the ship, 1 to 64 (+X out of the hull, +Y up). */
  dirs: Vec3[];
  /** The mouth of each nozzle. */
  at?: Vec3[];
  /** One jet's flame, from its mouth straight down. */
  flames?: FlameLayer[];
  /** What it burns (monopropellant). */
  fuel?: string;
  /** s, where it isn't monopropellant's. */
  isp?: number;
}
/** A fin in the part's XY plane. The root chord is `h`.
 * @public
 */
export interface FinJson {
  shape: "plate" | "grid";
  /** m out, up to 60. */
  span: number;
  /** Chord at the tip, and how far back its leading edge is, m. */
  tip: number;
  sweep: number;
  /** m², up to 10000. */
  area: number;
  /** It turns to steer. */
  steer?: boolean;
  /** The share of it that turns, 0 to 1 (1 with `steer`, else 0). */
  flap?: number;
  /** How far that turns, degrees, up to 45 (15). */
  turn?: number;
  /**
   * How far its tip is raised (dihedral) or, below 0, lowered (anhedral), degrees, -30 to 30 (0). Raised, a pair of wings rolls a
   * plane back level when it slips to a side; lowered, it rolls further. Only on a part of kind `fin`: all of the part turns
   * about its root. The builder offers -10 to 10 on every flat one.
   */
  dihedral?: number;
  /** What it steers at first, `[pitch, roll, yaw]`, 0 to 1 each (`[1, 1, 1]`): 0 leaves that one out. The player may change it. */
  axes?: [number, number, number];
  /** How fast that turns, degrees a second, 1 to 1000 (at once). */
  speed?: number;
  /** A wing's top speed at home, sea level, on Hard, m/s, up to 5000: past the push of that air it is torn off (never). Easier levels take more. */
  fast?: number;
  /** The lift it carries on Hard before it is torn off, Pa, up to 1000000 (any). */
  takes?: number;
  /** A winglet at its tip, this share of the span, up to 0.3. */
  winglet?: number;
  /** Cuts in its trailing edge for control surfaces: `[from, to, deep]`, m from the root. */
  slots?: [number, number, number][];
  /** Its tip bends up into a fin with a rudder: its height, its chord at the top, and how far back that is, m. */
  ends?: { reach: number; tip: number; sweep: number };
}
/** A wheel. It rolls along the part's Z.
 * @public
 */
export interface TireJson {
  /** m, up to 20. */
  radius: number;
  width: number;
  /** How far the spring gives, up to 5 m. */
  travel: number;
  /** Up to 10. */
  grip: number;
  /** N, 0 or more. */
  motor: number;
  /** Top speed, up to 1000 m/s. */
  top: number;
  /** m/s of a bump from below that it takes on rough ground without a motor, 0.5 to 500 (left out: what the difficulty says). Coming down, it takes what its part weighs, and on Easy and Standard this at least. */
  strength?: number;
  /** N. */
  brake: number;
  /** Degrees it steers, 0 to 60. */
  steer: number;
  /** Its middle with the spring all the way out. */
  hub: Vec3;
  /** It turns by itself the way the ship goes. */
  align?: boolean;
  /** A thick rubber tyre. */
  rubber?: boolean;
  /** A wheel that folds by its own deploy module: where its middle is folded. */
  fold?: Vec3;
  /** The way the spring pushes, `[x, y, 0]` of length 1 (`[0, 1, 0]`). */
  up?: Vec3;
  /** On a leg that leans out from a belly, m above the wheel's middle: from here down it hangs upright. Only for gear without a model of its own. */
  knee?: number;
  /** Shares of `motor` and of `steer`, 0 to 1, by speed in m/s. */
  pull?: Curve;
  turns?: Curve;
}
/** Electricity, each up to 1e9.
 * @public
 */
export interface PowerJson {
  /** Wh it stores. */
  store?: number;
  /** W it uses. */
  use?: number;
  /**
   * A capsule or probe core: W it uses asleep (less than `use`). With it the part has a switch, "Asleep": asleep, its computer
   * holds nothing and flies nothing: a ship with nobody aboard can't be steered until it is woken.
   */
  sleep?: number;
  /** W it makes; needs `source`. */
  make?: number;
  source?: "sun" | "nuclear" | "fuel";
  /** The way the cells look. */
  face?: Vec3;
}
/** Room for crew.
 * @public
 */
export interface CrewRoomJson {
  /** 1 to 50. */
  seats: number;
  /** How many have to be aboard it before it can be flown from, 0 to `seats` (1). 0: it flies with nobody, as a probe core does. */
  needs?: number;
  /** Where the hatch is. */
  hatch: Vec3;
  /** An open seat, not a cabin: the middle of its cushion, and the way up and ahead, at right angles. `more`: the other seats. */
  sit?: {
    at: Vec3;
    up: Vec3;
    face: Vec3;
    more?: { at: Vec3; face: Vec3 }[];
  };
}
/**
 * The inside of a part: a `.glb` of its own. `at` and `turn` (a quaternion) place it in the part. One can go up to `r` m from the
 * axis, from `low` to `high` along it. Its instruments can work: see CabinLive.
 * @public
 */
export interface InsideJson {
  model: string;
  at: Vec3;
  turn: [number, number, number, number];
  r: number;
  low: number;
  high: number;
  /** Where the crew sit (their hips), the pilot first; up to 50. */
  seats?: { at: Vec3; up: Vec3; face: Vec3 }[];
}
/**
 * A surface of the model, by its material's name, that changes as something does. `keys`: 2 to 8 of `[x, color]`, x from 0 to 1,
 * rising. `drive`: `switch` needs the `lights` module, `open` the `deploy` module.
 * @public
 */
export interface GlowJson {
  material: string;
  drive: "switch" | "open" | "throttle" | "heat" | "rcs";
  /** `glow`: shines by itself; `tint`: its main color; `add`: only adds light (black: not drawn). */
  as: "glow" | "tint" | "add";
  keys: [number, Color][];
  /** For throttle and heat: s it takes to follow, up to 60. */
  seconds?: number;
}
/** A piece of the model that turns about `axis` to bring `face` toward `at`.
 * @public
 */
export interface PointJson {
  piece: string;
  axis: Vec3;
  face: Vec3;
  /** `sun`, `home`, `body`, `up`, `north`, `target`, `prograde`, `retrograde`, `normal`, `antinormal`, or a mod's `<mod>.<name>`. */
  at: string;
  /** `[least, most]`, degrees. */
  range?: [number, number];
}
/** A propeller or fan.
 * @public
 */
export interface RotorJson {
  piece: string;
  axis: Vec3;
  /** At full thrust, up to 5000; less than 0: the other way. */
  rpm: number;
  /** What is seen instead once it is a blur. */
  fast?: { show: string[]; hide: string[]; rpm: number };
}

/**
 * In a part file: `modules`. Every setting may be left out; the value in brackets is used. Sounds are names. Parts with the same
 * `group` act together (`gear` is the G key's). A mod built into the game may add more, named `<mod>.<name>`.
 * The game adds `autoOpen` to every parachute, and `engine`, `flap`, `airbrake`, `valve`, `thrusters`, `gyro` and `tires` to parts
 * that have those blocks; they need not be written.
 * @public
 */
export interface PartModules {
  /** Opens and closes by an animation of the model: panels, antennas, doors, legs, grabbers. */
  deploy?: DeployModule;
  /** Another piece that opens by itself; the model's clip has the module's name. `label` ("Open"), `seconds` (2), `startOpen`, `group`. */
  move1?: MoveModule;
  move2?: MoveModule;
  move3?: MoveModule;
  move4?: MoveModule;
  /** A piece that turns while on; its clip is one turn. `label` ("Run"), `seconds` (4), `startOpen`, `group`. */
  loop1?: MoveModule;
  loop2?: MoveModule;
  /** Lights that switch and fade: `glow` with `drive: "switch"` follows. `label` ("Lights"), `seconds` (0.5), `startOn`, `group`, `onSound`, `offSound`, `watts` (0, up to 1e5). */
  lights?: {
    label?: string;
    seconds?: number;
    startOn?: boolean;
    group?: string;
    onSound?: string;
    offSound?: string;
    watts?: number;
  };
  /** Bends 90 degrees either way. `pivot` (0.2) m up the part, `watts` (300) while moving, `hold` (60000 N·m). Clip `bend`. */
  hinge?: { pivot?: number; watts?: number; hold?: number; sound?: string };
  /** Turns 180 degrees either way. `watts` (200), `hold` (60000 N·m). Clip `turn`. */
  turntable?: { watts?: number; hold?: number; sound?: string };
  /** Comes out `reach` (1) m. `watts` (300), `hold` (50000 N). Clip `extend`. */
  piston?: { reach?: number; watts?: number; hold?: number; sound?: string };
  /**
   * The part swings about a line: `axis` ([1,0,0]) through `at`, from `low` (-90) to `high` (90) degrees. `on`: names of points,
   * comma between, whose side moves (else the part itself turns). `watts` (300), `hold` (60000). Clip `swivel`.
   */
  swivel?: {
    axis?: Vec3;
    at?: Vec3;
    low?: number;
    high?: number;
    on?: string;
    watts?: number;
    hold?: number;
    sound?: string;
  };
  /** Trim for pitch, roll and yaw. */
  trim?: Record<string, never>;
  /** A parachute opens by itself under `below` (5000) m. */
  autoOpen?: { below?: number };
  /** Turns things into other things, one recipe at a time. */
  converter?: {
    /** 1 to 16. */
    recipes: ConverterRecipe[];
    /** It has no switch. */
    always?: boolean;
    /** Anywhere (""), `ground`, `water` (afloat) or `air` (less in thin air). */
    where?: "" | "ground" | "water" | "air";
  };
  /**
   * A warp field: while it is on, the throttle sets how fast it carries the ship the way the part's top points, up to `speed`
   * (2e8, up to 1e9) m/s, for `watts` (50000) at full throttle. In space only, and slower near a planet. The ship's own speed stays
   * what it was. Several add up. `label` ("Warp field"), `group`.
   */
  warp?: { label?: string; speed?: number; watts?: number; group?: string };
  /** Gets rid of up to `cools` (50000) W of heat, its pumps taking `power` (0) W. */
  radiator?: { cools?: number; power?: number };
  /** Draws `watts` (100, up to 1e5) while on. */
  load?: { label?: string; watts?: number };
  /** A radiation counter. `watts` (2). */
  counter?: { label?: string; watts?: number };
  /** A bottle of `air` (or, in orbit, dust), or a scoop of `ground`. `take` ("air"). */
  sample?: { label?: string; take?: "air" | "ground" };
  /** Shows readings and writes them in the notebook. `reads` ("temperature"): of `temperature`, `pressure`, `gravity`, `quakes`, `air`, `field`, `goo`, `materials`, commas between. `watts` (2). `door`: it works while `deploy` is open. */
  instrument?: {
    label?: string;
    reads?: string;
    watts?: number;
    door?: boolean;
  };
  /** A box that holds `room` (6, up to 50) samples. */
  samples?: { label?: string; room?: number };
  /** Works on `room` (1) samples at once, `days` (3) each, taking `watts` (400), with a scientist aboard. */
  lab?: { room?: number; days?: number; watts?: number };
  /** Behaviour written as data. */
  behave?: BehaviourJson;
  /** `swings`, `throttles` (both true): false takes that out of the menu. */
  engine?: { swings?: boolean; throttles?: boolean };
  flap?: Record<string, never>;
  airbrake?: Record<string, never>;
  valve?: Record<string, never>;
  thrusters?: Record<string, never>;
  gyro?: Record<string, never>;
  /** `motor`, `steer` (both true): false takes that out of the menu. */
  tires?: { motor?: boolean; steer?: boolean };
  [mod: `${string}.${string}`]: Record<string, unknown> | undefined;
}
/** `modules.deploy`.
 * @public
 */
export interface DeployModule {
  /** In the menu ("Open"). */
  label?: string;
  /** The model's animation ("deploy"). */
  clip?: string;
  /** How long it takes (4). */
  seconds?: number;
  startOpen?: boolean;
  closedAtLaunch?: boolean;
  /** Down for the start, folded in the builder. */
  openAtLaunch?: boolean;
  group?: string;
  grounded?: boolean;
  /** Opens as the part's engine starts. */
  withEngine?: boolean;
  /** Strong wind doesn't bend it. */
  sturdy?: boolean;
  /** Once open in flight it stays open: it has no way to fold again. */
  once?: boolean;
  openSound?: string;
  closeSound?: string;
  /** A grabber. */
  grabs?: boolean;
  /** A grabber's electromagnet: `only`, or `also` beside its fingers. */
  magnet?: "" | "only" | "also";
  /** W the magnet takes. */
  watts?: number;
  /** Where the grabber holds, if not on top: the middle, the way it looks, and its radius. */
  palm?: { at: Vec3; dir: Vec3; r: number };
}
/** `modules.move1` to `move4`, `loop1` and `loop2`.
 * @public
 */
export interface MoveModule {
  label?: string;
  seconds?: number;
  startOpen?: boolean;
  group?: string;
}
/** A recipe of `modules.converter`.
 * @public
 */
export interface ConverterRecipe {
  /** Letters, digits, `_`, `-`; kept in saves, so don't rename it. */
  id: string;
  /** At most 60. */
  name: string;
  /** kg an hour by resource, up to 12: more than 0 is made, less is taken. `propellant`: what is in the tanks. */
  rates: Record<string, number>;
  /** W it takes; less than 0: it makes that. */
  power?: number;
  /** W of heat, 0 or more. */
  heat?: number;
  /** Things it makes that are thrown out when there is no room. */
  spill?: string[];
}

/**
 * In a cabin's `.glb`: the `live` data that makes its instruments work. Put it in the glTF JSON as
 * `"scenes": [{ "nodes": [0], "extras": { "live": { ... } } }]`, with any tool that can write a scene's extras. All fields are
 * needed (use `{}` or `[]`). A piece is `[prop, name]`: the node called `name` under the node called `prop <number>`. A node's
 * `extras.box`, `[x, y, z, wide, high, deep]`, is where it can be touched (else its mesh's box). Formulas are as in
 * BehaviourJson, and read the ship (`altitude`, `radar`, `climb`, `speed`, `throttle`, `heading`, `pitch`, `roll`, `ap`, `pe`,
 * `on.sas`, `on.gear` and more), your own `defs`, and `kept.<name>`. The game's own panels step aside for a cabin with a screen,
 * or with 8 or more presses that have an `act`.
 * @public
 */
export interface CabinLive {
  /** Numbers worked out from others, by name. */
  defs: Record<string, string>;
  /** What moves, glows and slides. */
  shows: LiveShow[];
  /** Movements by name, for shows and presses. */
  clips: Record<string, { seconds: number; pieces: LiveClip[] }>;
  /** Writing on pieces. */
  labels: LiveLabel[];
  /** What can be pressed. */
  presses: LivePress[];
  screens: LiveScreen[];
  /** Pictures as data URLs, by name. */
  pictures: Record<string, string>;
}
/** A number that moves a piece. Its colors are `[r, g, b]`, 0 to 1.
 * @public
 */
export interface LiveShow {
  on: [number, string];
  /** Formulas: what it goes by, and its two ends. */
  by: string;
  from: string;
  to: string;
  /** One or the other: the second while it is within these shares of the way. */
  step?: [number, number];
  /** On and off so many times a second while on. */
  flash?: number;
  /** The most of the whole way it goes in a second. */
  rate?: number;
  /** Each pair is at `from` and at `to`. */
  glow?: [Vec3, Vec3];
  /** m in the model's axes, degrees round them, times its size: beside how the model has it. */
  move?: [Vec3, Vec3];
  turn?: [Vec3, Vec3];
  size?: [Vec3, Vec3];
  /** Its picture moves across it. */
  slide?: [[number, number], [number, number]];
  /** One of `clips`, in place of the above. */
  clip?: string;
}
/**
 * One piece of a movement: keys spread evenly over it, at least 2, all numbers in one list. `at` and `size` take 3 a key, `turn` 4
 * (a quaternion), `glow` 3 (a color). `at`, `turn` and `size` are the node's own.
 * @public
 */
export interface LiveClip {
  piece: string;
  at?: number[];
  turn?: number[];
  size?: number[];
  glow?: number[];
}
/**
 * Writing. `text` takes `{0}`, `{1:0.0}` for the `values` (formulas), `[b]`, `[i]` and `[#rrggbbaa]`.
 * @public
 */
export interface LiveLabel {
  on: [number, string];
  text: string;
  values?: string[];
  /** Height of a line, m. */
  size: number;
  spacing?: number;
  /** Where it stands from its place: 0 left or top, 0.5 middle, 1 right or bottom. */
  anchor: [number, number];
  align: "left" | "center" | "right";
  offset?: [number, number];
  /** Colors (0 to 1) for `by` above, at and below zero. */
  colors?: [Vec3, Vec3, Vec3];
  by?: string;
  flash?: number;
}
/** A button or switch.
 * @public
 */
export interface LivePress {
  on: [number, string][];
  /**
   * What the game does: `lights`, `sas`, `pro`, `retro`, `rcs`, `gear`, `stage`, `slower`, `faster`, `speed`, `warpAp`, `warpPe`,
   * `warpBurn`, `aim`, `auto`, `map`, `point`, `next` or `dock`. None: it is only a switch.
   */
  act?: string;
  /** It stays as put, as `kept.<name>`. */
  keep?: string;
  /** It springs back. */
  springs?: boolean;
  /** A formula: whether it is on (else by `keep`). */
  is?: string;
  /** Pressable only while this formula is true. */
  when?: string;
  /** On at first. */
  first?: boolean;
  /** Only one of a group is on. */
  group?: string;
  clip?: string;
  /** Times the clip's speed, and played the other way round. */
  speed?: number;
  back?: boolean;
  /** A number, not on or off: added at each press, its limits, whether it goes round, and the start. */
  step?: {
    by: number;
    min: number;
    max: number;
    round: boolean;
    first: number;
  };
}
/** A screen with letters on it.
 * @public
 */
export interface LiveScreen {
  on: [number, string];
  /** Letters across, lines, and the picture's size in pixels. */
  cols: number;
  rows: number;
  w: number;
  h: number;
  /** Names in `pictures` of the letter sheets, each letter 16 × 32 px, in the order of `order`; and a letter's size on screen. */
  fonts: string[];
  order: string;
  lw: number;
  lh: number;
  pages: LivePage[];
}
/** A page of a screen.
 * @public
 */
export interface LivePage {
  name: string;
  /** The piece that calls it up; pages that share one take turns. */
  button?: string;
  text: string[];
  /** Formulas for each line of `text`. */
  values: (string[] | null)[];
  /** One of `pictures`, behind the text. */
  back?: string;
  first?: boolean;
  /** One of the game's cockpit pages painted under the text. */
  ours?: string;
  /** A camera under the text. */
  camera?: "dock" | "out";
}

/**
 * In a part file: `modules.behave`. What the part does, written as data: controls in its menu, numbers that move, and what comes of
 * them. No code runs. Wherever it says a formula, a number will do too. Formulas have + - * / %, < <= > >= == !=, && || !, and min, max, abs,
 * floor, round, sqrt, sin, cos, log (base 10), in(x, a, b), map(x, a, b, c, d) and if(this, then, else). They read the controls and values by name (a choice as
 * `name.option`, 1 while it is chosen), and: flying, landed, water, time, altitude, height, above, speed, climb, orbitSpeed, airDensity,
 * mach, pressure, g, mass, throttle, stage, rcs, gear, crew, scientists, radiation, battery (0 to 1), temperature, sunlit, running, open, and
 * `stores.<resource>` (kg aboard). SI units. In the builder the ship stands on the ground.
 * @public
 */
export interface BehaviourJson {
  /** A line for the part's description. */
  about?: string;
  /** Parts giving it the same name act together. */
  group?: string;
  /**
   * In the part's menu, and on the action buttons. `start` says what it is: true or false a switch, a number a slider (from `min`, 0, to
   * `max`, 100), a text a choice, one of `options` (id: name). Without `start`, with `set`: a button, which sets controls and values by formulas.
   * `when`: a formula of controls and values; it is in the menu while that holds.
   */
  controls?: Record<
    string,
    {
      label: string;
      start?: boolean | number | string;
      min?: number;
      max?: number;
      step?: number;
      unit?: string;
      options?: Record<string, string>;
      set?: Record<string, string | number>;
      when?: string | number;
    }
  >;
  /** Numbers that move by themselves: toward `to`, by `rate` a second (none: at once), or round and round from 0 to 1, `turns` a second. */
  values?: Record<
    string,
    {
      start?: number;
      to?: string | number;
      rate?: string | number;
      turns?: string | number;
    }
  >;
  /** Where each animation of the model stands, 0 to 1, by a formula of controls and values. */
  poses?: Record<string, string | number>;
  /** On stage, liftoff, touchdown, dock, undock, airIn, airOut, sunrise, sunset, batteryEmpty or batteryBack: what it sets. */
  on?: Record<string, Record<string, string | number>>;
  /**
   * Pieces of the model that carry what hangs on them, as an arm does: each turns about a line (or slides along it, `slides`) as one of
   * `values` says, in degrees or m. Its picture is a clip in `poses`. `axis` and `at`, a point on the line, are the part's own, as built.
   */
  joints?: {
    by: string;
    axis: Vec3;
    at: Vec3;
    slides?: boolean;
    /** The number in this list of the joint it stands on (0 the first), which comes before it. None: the part itself. */
    under?: number;
    /** The clip in `poses` that shows it, so that what is solid of its piece moves too. */
    clip?: string;
    /** The names of the points it carries; "grip" is what a grabber in the part has hold of. */
    carries?: string[];
    /** Two corners of the space it takes up: what is fixed to the part's side in there goes with it. */
    box?: [Vec3, Vec3];
  }[];
  /** Resources, kg an hour (less than 0 is used), W of power it takes (less than 0: makes), and W of heat. */
  work?: {
    when?: string | number;
    power?: string | number;
    heat?: string | number;
    rates?: Record<string, string | number>;
    note?: string;
    /** Thrown out when there is no room for it. */
    spill?: string[];
  };
  /** Pushes the ship, along the part's own axes (Y out of its top): N, m from its centre, N·m, m². No more than its mass allows, and only while the ship is flown. */
  push?: {
    when?: string | number;
    force?: [string | number, string | number, string | number];
    at?: [string | number, string | number, string | number];
    torque?: [string | number, string | number, string | number];
    drag?: { area: string | number; cd: string | number };
  };
  /** The throttle of the part's own engine, 0 to 1; less than 0: the ship's. */
  throttle?: string;
  /** Lines to read in its menu. */
  lines?: {
    text: string;
    value?: string | number;
    unit?: string;
    digits?: number;
    when?: string | number;
  }[];
}

/**
 * File: `changes/<name>.json`. Rules that change parts of the game or of other mods, without code. One rule, or a list of them.
 * Rules count in the order mods load, then by file name.
 * @public
 */
export interface ChangeRule {
  /** Which parts, all of it true: a value to equal, `*` in text, `"> 500000"`, a list (any of), `true` (it has it), `false` (it hasn't), `"not": {…}`. `{}` is every part. `id` and `from` (the mod, `"game"` for the game's own) work too. */
  for: Record<string, unknown>;
  /** What differs: `"+10%"`, `"*1.5"`, `"+50"` go by the number there; anything else replaces it; blocks merge; `null` takes a field away. A sum skips a part that doesn't give the field. A sum also goes to the versions and engine modes that have the value. `id`, `kind`, `like`, `art` and `price` can't change. */
  change: Record<string, unknown>;
  /** Used only while that mod is on; `"!other"` while it isn't. A list: all of them. */
  if?: string | string[];
  /** For yourself. */
  note?: string;
}

/**
 * File: `air/<name>.json`. The air of one body, for this mod. Each of `density`, `sound` and `turbulence` is a factor on the game's own
 * or a table; `wind` is a table. A factor multiplies; a table takes the place of the game's figure. The same as the values `air_density`, `air_sound`, `air_turbulence` and `wind`.
 * @public
 */
export interface AirJson {
  /** A body of the game, by name or number. */
  body: string | number;
  /** A factor (0 to 100), or `[[altitude m, kg/m³], …]` (0 to 1000). Tables have 1 to 64 points, altitudes rising. */
  density?: number | [number, number][];
  /** Speed of sound: a factor (0.01 to 100), or `[[altitude m, m/s], …]` (1 to 5000). */
  sound?: number | [number, number][];
  /** A factor (0 to 100), or a table (0 to 100). */
  turbulence?: number | [number, number][];
  /** `[[altitude m, [east, north, up] m/s], …]`, altitudes rising, up to 64 points, each 500 m/s at most. */
  wind?: [number, Vec3][];
}

/**
 * File: `flames/<part id>.json`, such as `flames/eng.k1.json`. Flames for an engine you don't bring. Made for a nozzle 1 m in radius
 * that ends at `[0, 0, 0]` and points down. It has `flames`, `modes` or both. The last mod with some for a part wins.
 * @public
 */
export interface FlamesJson {
  /** Up to 40 layers of light over each other, beginning at 200 points at most in all. */
  flames?: FlameLayer[];
  /** The same, by engine mode. */
  modes?: Record<string, FlameLayer[]>;
  sound?: EngineSoundJson;
}
/** One layer of a flame.
 * @public
 */
export interface FlameLayer {
  /** `tube`: open at both ends; `glow`: a round spot that faces the eye. */
  shape: "tube" | "glow";
  /** Where it begins, one for each nozzle, 1 to 60. */
  at: Vec3[];
  /** Where to; `[0, -1, 0]` if left out. */
  way?: Vec3;
  pattern?: "clouds" | "mist" | "blobs" | "specks" | "grain" | "cells";
  /**
   * Dials, numbers only; `{}` for all the usual. Size (m): `wide`, `long`, `lift`. Times or lengths: `fat`, `tall`, `slip`.
   * Widening: `flare`, `spread`, `burst`, `bell`. Light: `bright`, `fade`, `hold`, `easeIn`, `easeOut`, `rim`, `hollow`, `aim`.
   * Pattern: `rough`, `tileX`, `tileY`, `runX`, `runY`, `lobes`, `gaps`. Colors, 0 to 1: `r0`, `g0`, `b0` to `r1`, `g1`, `b1`,
   * and how soon it changes, `tint`.
   */
  set: Record<string, number>;
  /** Dials that follow the engine, up to 40. */
  drives?: FlameDrive[];
}
/** A dial that follows the throttle, the air (1 at home, sea level) or the speed (Mach).
 * @public
 */
export interface FlameDrive {
  dial: string;
  by: "throttle" | "air" | "mach";
  /** The curve's value is put in place of the dial, times it, added to it or taken from it. */
  how: "set" | "times" | "plus" | "minus";
  /** 1 to 32 points, x rising. */
  curve: Curve;
  /** It flickers by this much either way. */
  jitter?: number;
}

/**
 * File: `paints/<name>.json`, with its images beside it. How surfaces look, and it fits every part that has them. With `for` it is
 * offered only for those parts, and only the surfaces it names change.
 * @public
 */
export interface PaintJson {
  name: string;
  /** Metres of height the image covers; it repeats. Left out: stretched once over each part. */
  size?: number;
  /** Part kinds or ids it is offered for. */
  for?: string[];
  /** `skin`, `band`, `hull`, `metal`, `dark`, `cap`, `bell`, `copper`, `gold`, `shield`, `stripes`, `canopy`, or a material of a part's model. */
  surfaces: Record<string, PaintSurface>;
  /** Exceptions, by part kind or id. */
  parts?: Record<string, Record<string, PaintSurface>>;
}
export interface PaintSurface {
  color?: Color;
  /** A picture beside the file (.png .jpg .webp). */
  image?: string;
  /** 0 to 1. */
  roughness?: number;
  metalness?: number;
  /** `[around, up]`. */
  repeat?: [number, number];
}

/**
 * File: `decor/<name>.json`. What rockets wear by themselves. A model hung in a standard place, or strings of twinkling lights.
 * Weighs nothing.
 * @public
 */
export interface DecorJson {
  /** A `.glb` in `models/`. Needed without `lights`. */
  model?: string;
  /** `tip` (over a nose cone), `hatch` (on a crewed part's door) or `side` (halfway up the front). */
  at?: "tip" | "hatch" | "side";
  /** Scale; for `hatch` and `side` its height in m. */
  size?: number;
  /** Strings of lights, their colours. */
  lights?: Color[];
  /** Only these part kinds or ids. */
  on?: string[];
  /** Moves the model off the surface (m); `turn` turns it (degrees). */
  lift?: number;
  turn?: number;
  /** A switch of the mod's, or a list that must all be on. */
  option?: string | string[];
}

/** File: `crew/<name>.json`. A person who can fly. Looks only: what they can do comes from role and level.
 * @public
 */
export interface CrewJson {
  /** At most 40 letters. */
  name: string;
  role: "pilot" | "engineer" | "scientist" | "commander" | "cadet";
  /** At most 200 letters. */
  bio?: string;
  skin: Color;
  eyes: Color;
  /** `curl` if left out. */
  antenna?: "curl" | "bulb" | "tall" | "droop";
  /** On unless false. */
  freckles?: boolean;
  /** 0.7 to 1.2 (1, a cadet 0.84). */
  size?: number;
  /** A file of this mod's `suits/`, and files of its `gear/`, worn at first, by name without `.json`. */
  outfit?: string;
  gear?: string[];
  /** Colors of the role's own suit, instead of an outfit. */
  suit?: Color;
  trim?: Color;
}

/** File: `suits/<name>.json`, with images beside it. A suit for the crew. It needs `colors`, `cloth` or `badge`.
 * @public
 */
export interface SuitJson {
  name: string;
  /** An image on the chest and the backpack; a .png may be see-through. */
  badge?: string;
  /** An image over chest, arms and legs, tinted by the colours under it; it should tile. */
  cloth?: string;
  /** Metres one repeat of `cloth` covers, 0.02 to 2 (0.25). */
  size?: number;
  /** Any of `main`, `limbs`, `trim`, `boots`, `gloves`, `helmet`, `rim`, `pack`, `belt`. */
  colors?: Record<string, Color>;
}

/** File: `gear/<name>.json`. Something for the crew to wear, one in each place.
 * @public
 */
export interface GearJson {
  name: string;
  /** A `.glb` in `models/`, standing on its origin, +Y up. */
  model: string;
  at: "head" | "chest" | "back";
  /** Scale, 0.01 to 100. */
  size?: number;
  /** Moves it out, -1 to 1 m. */
  lift?: number;
  /** -360 to 360 degrees. */
  turn?: number;
}

/**
 * File: `items/<name>.json`. A thing that people and lockers carry and that is no part of a ship: its id is `<mod>.<name>`. It is
 * listed where lockers are packed in the builder, and costs nothing: it is not sold, traded or recycled.
 * @public
 */
export interface ItemJson {
  /** At most 40 letters. */
  name: string;
  /** At most 300 letters. */
  desc?: string;
  /** kg, more than 0, at most 100000. */
  mass: number;
  /** Liters it takes packed, more than 0, at most 100000. A person's free places take things of up to 5. */
  volume: number;
  /** How many lie in one place, 1 to 1000 (1). */
  stack?: number;
  /** A `.glb` in `models/`, standing on its origin, +Y up. Without one it is drawn as `shape` in `color`. */
  model?: string;
  /** `box`, or `can` for a round one (`box`). */
  shape?: "box" | "can";
  /** `#9aa3ad` if left out. */
  color?: Color;
  /**
   * The player can use it, from the inventory or with a button when outside: the mod hears `itemUsed`. `label` is the button
   * (at most 24 letters), `gesture` what a person outside does, and with `spends` one is gone after use.
   */
  use?: {
    label: string;
    gesture?: "kneel" | "work" | "wave" | "thumb";
    spends?: boolean;
  };
}

/**
 * File: `scenery/<name>.json`. What grows and lies on the ground. Either a `model` in place of some of it (`instead`), or other leaf
 * colors for some trees (`recolor` and `colors`).
 * @public
 */
export interface SceneryJson {
  /** A `.glb` in `models/`, standing up along +Y. Colors come from its materials and vertices, not images; a material whose name starts with `glow` shines. */
  model?: string;
  /** A simpler model for beyond `beyond` metres. */
  far?: string;
  /** More than 0 (200). */
  beyond?: number;
  /** With `model`: `tree` `pine` `shrub` `rock` `boulder` and the other worlds' `mushroom` `spire` `plume` `icespike` `icetower` `crystal` `crystaltree` `cactus`. */
  instead?: string[];
  /** The share of them, more than 0, up to 1. */
  share: number;
  /** Height, as times that of what it replaces (1). */
  size?: number;
  /** Recolour these: `tree`, `pine`. */
  recolor?: string[];
  /** 1 to 8, with `recolor`. */
  colors?: Color[];
  /** A switch of the mod's that must be on. */
  option?: string;
}

/**
 * File: `worlds/<name>.json`, with pictures beside it. A planet, moon or star. The file's name is the world's for good
 * (`<mod>.<name>`). Sizes of planets and moons are written at a tenth of real size. A field the game doesn't know is refused.
 * A planet or moon needs `around`, `orbit`, `radius`, `gravity`, `ground`, `look`, and `day` or `locked`; a star needs `star`,
 * `radius`, `gravity`.
 * @public
 */
export interface WorldJson {
  /** At most 24 letters. */
  name: string;
  /** A world of the game by name, or a mod's by file (`"verda"`, `"farther.verda"`). A star goes only round a mod's star, or nothing. */
  around?: string;
  orbit?: WorldOrbit;
  /** km: 5 to 2000 (20000 for a gas giant; 5 to 1e7 for a star). */
  radius: number;
  /** m/s² on the ground: 0.01 to 100 (up to 1e13 for a star). */
  gravity: number;
  /** Hours, 0.1 to 100000 (a star's: 600 if left out). */
  day?: number;
  /** Always the same face to its planet; no `day` and no `tilt` then. */
  locked?: boolean;
  /** Degrees: how far the axis leans (0 to 180), toward where (0 to 360), and how it is turned at the start. */
  tilt?: number;
  tiltTurn?: number;
  facing?: number;
  /** Up to 4. */
  rings?: WorldRing[];
  air?: WorldAir;
  /** Water over everything below height 0; a block says how it differs. */
  sea?:
    | boolean
    | {
        color?: Color;
        /** 0.2 to 5 (1). */
        density?: number;
        /** 0 to 3 (1). */
        shine?: number;
        fog?: Color;
        /** 0 to 1 (0.5). */
        haze?: number;
        hazard?: WorldHazard;
      };
  ground?: WorldGround;
  look?: WorldLook;
  /** `strength` 0 to 3 (1); `falls`: what falls in its winter; `dry`: in its dry time. */
  seasons?: { strength?: number; falls?: WorldFall; dry?: WorldFall };
  /**
   * Its magnetic field and radiation belts; false: none. Left out: a gas giant has fierce ones, a solid world of 4 m/s² or
   * more with a day of 12 hours or less has ones like Tellus's, the weaker the lighter it is, and no other has any.
   */
  field?:
    | false
    | {
        /** Degrees: how far its magnetic poles lean from its own (0 to 180, 0), and toward where (0 to 360, 0). */
        tilt?: number;
        turn?: number;
        /** Radii: how far its middle is from the world's (0 to 0.9, 0), and how far out it fends things off (1 to 200, 10). */
        off?: number;
        reach?: number;
        /**
         * Up to 3. `at`: radii from the middle, over the equator, from 1.05; `spread`: 0.05 to 2 (0.2); `peak`: 0 to
         * 10000, % of what somebody can take before they must go home, a day.
         */
        belts?: { name?: string; at: number; spread?: number; peak: number }[];
      };
  /**
   * What its ground usually holds (ISRU): `rich`, the part that is ore, and `fuel`, how much of that makes fuel, each 0 to
   * 1; false: none. Left out: by what its ground is like.
   */
  ore?: false | { rich: number; fuel: number };
  /** Named places, the first that fits wins; at most 5 names, at most 24 letters. Each pair is from and to: degrees, or m. */
  regions?: {
    name: string;
    lat?: [number, number];
    lon?: [number, number];
    height?: [number, number];
    sea?: boolean;
  }[];
  /** Named places as a picture: 1 to 5 names, and 64 × 32 digits from the north, each a place in the names. */
  regionMap?: { names: string[]; cells: string };
  /** A star: its light is its own. */
  star?: boolean;
  /** A star's: `power` 0 to 1000 (1); `corona`, its width in radii, 1.1 to 20 (2.6); `glow`, the corona's color. */
  light?: { color?: Color; power?: number; corona?: number; glow?: Color };
  /** A star that is a black hole. */
  hole?: boolean;
  /** A star that goes round nothing: where it stands, AU. Left out: the game gives it a place when the mod is added. */
  at?: Vec3;
  /** In place of `at`, for several stars of one mod: where this one is from their common middle, AU. */
  off?: Vec3;
  /** With `at`: how far its pull reaches, 0.01 to 300 AU. */
  reach?: number;
}
/** The path of a world.
 * @public
 */
export interface WorldOrbit {
  /** Half its long axis: AU round a star, km round a planet. */
  size: number;
  /** How far from round, 0 to 0.89. */
  stretch?: number;
  /** Degrees: its tilt, where it rises through the plane, where its low point is, and where it is at the start. */
  lean?: number;
  node?: number;
  low?: number;
  start?: number;
  /** Make it smaller if it doesn't fit in the reach of what it goes round. */
  fit?: boolean;
  /** Of its line on the map. */
  color?: Color;
  /** How far its own pull reaches, km; worked out if left out. */
  reach?: number;
}
/** A ring. `inner` and `outer`: km from the world's center.
 * @public
 */
export interface WorldRing {
  inner: number;
  outer: number;
  /** Degrees from the equator, 0 to 180. */
  tilt?: number;
  color?: Color;
  /** 0.05 to 1 (0.7). */
  opacity?: number;
  /** How many bands, 0 to 1000. */
  bands?: number;
  /** .png or .webp. */
  picture?: string;
}
/** true: the usual harm of its place; `harm` 0.05 to 5.
 * @public
 */
export type WorldHazard =
  boolean | { kind?: "toxic" | "corrosive" | "hot"; harm?: number };
/** The air.
 * @public
 */
export interface WorldAir {
  /** At the ground, kg/m³ (1.2 at home), 0.0001 to 500. */
  density: number;
  /** km of height for it to thin 2.7 times, 0.5 to 200: at the ground. Higher up the air is colder and thins faster: 50 km over a world like home it is under half as thick as if it thinned so all the way. */
  thins: number;
  /** Where it ends, km, 1 to 2000. */
  top: number;
  /** Jets can breathe it. */
  oxygen?: boolean;
  /** Speed of sound, m/s, 50 to 3000. */
  sound?: number;
  /** How gusty, 0 to 5. */
  rough?: number;
  hazard?: WorldHazard;
  sky?: WorldSky;
}
/** How the sky looks. Colors here are `[r, g, b]` numbers, not text.
 * @public
 */
export interface WorldSky {
  /** How the air scatters each color, up to 0.001 (home's blue). */
  rayleigh?: Vec3;
  /** Haze: how much (up to 0.001) and its height, m. */
  mie?: number;
  hm?: number;
  haze?: number;
  ambient?: Vec3;
  cloudSize?: number;
  cover?: number;
  coverScale?: number;
  /** A deck of clouds: heights in m, `wind` m/s. */
  clouds?: {
    pattern?: "belts" | "stripes" | "chevrons" | "storms" | "froth" | "fronts";
    base?: number;
    top?: number;
    density?: number;
    stretch?: number;
    web?: number;
    wisp?: number;
    wind?: number;
    churn?: number;
    lightning?: number;
    color?: Vec3;
    under?: Vec3;
    glow?: Vec3;
  };
  /** A thin high layer. */
  sheet?: {
    height: number;
    opacity: number;
    cover?: number;
    size?: number;
    stretch?: number;
    wind?: number;
    ripples?: number;
    rippleSize?: number;
    pearl?: number;
    wisps?: number;
    color?: Vec3;
    glow?: Vec3;
  };
}
/** What falls in a season.
 * @public
 */
export interface WorldFall {
  color?: Color;
  /** How deep it gets, 0 to 1 (0.9). */
  deepest?: number;
  /** 0.1 to 20 (1.7). */
  speed?: number;
  /** It also grows ice caps. */
  caps?: boolean;
}
/** The shape of the ground.
 * @public
 */
export interface WorldGround {
  /** `icewater` needs `locked`; `gas` is a gas giant, which needs `look.like` "gas" and air. */
  like:
    | "selene"
    | "rubble"
    | "lava"
    | "desert"
    | "ice"
    | "icewater"
    | "gaia"
    | "cloud"
    | "gas";
  /** 0 to 9999. */
  seed?: number;
  /** Times the usual height, 0 to 3. */
  height?: number;
  /** A grey .png of the heights, black at `low` m, white at `high` m. */
  picture?: string;
  low?: number;
  high?: number;
  /** With `picture`: how much fine ground is added, 0 to 3 (1). */
  detail?: number;
  /** Up to 12 building blocks of your own. */
  layers?: WorldLayer[];
  /** Up to 16 kinds of thing that lie or grow. */
  grows?: WorldGrow[];
  /** How thick they stand, 0 to 1 (1). */
  crowd?: number;
}
/**
 * One layer of the ground. `noise` and `ridges`: `size`, km across a feature, and `height`, m (up to 50000 either way); `detail`, 1 to
 * 8 (4); `abs`. `craters`: `density` 0 to 2 (0.6) and `strength` 0 to 3 (1).
 * @public
 */
export interface WorldLayer {
  kind: "noise" | "ridges" | "craters";
  size?: number;
  height?: number;
  detail?: number;
  abs?: boolean;
  density?: number;
  strength?: number;
  seed?: number;
}
/**
 * Things on the ground. `density` (0.000001 to 0.5) times the bigger `size` squared is at most 0.5, all kinds together 2. `height` (m),
 * `lat` and `lon` (degrees) are four rising numbers: none, all, all, none.
 * @public
 */
export interface WorldGrow {
  kind:
    | "pebble"
    | "rock"
    | "boulder"
    | "grass"
    | "shrub"
    | "tree"
    | "pine"
    | "mushroom"
    | "spire"
    | "plume"
    | "icespike"
    | "icetower"
    | "crystal"
    | "crystaltree"
    | "geyser"
    | "cactus";
  density: number;
  /** m, the smaller first, up to 100. */
  size: [number, number];
  color?: Color;
  height?: [number, number, number, number];
  lat?: [number, number, number, number];
  lon?: [number, number, number, number];
}
/** The colors of the ground.
 * @public
 */
export interface WorldLook {
  /** `terra` shows water and needs `sea`; it takes no `picture`. */
  like:
    | "terra"
    | "moon"
    | "lava"
    | "desert"
    | "ice"
    | "iceocean"
    | "cloud"
    | "gas"
    | "dark";
  light?: Color;
  dark?: Color;
  rock?: Color;
  glow?: Color;
  /** A map of the whole world (.png .jpg .webp). */
  picture?: string;
  /** Its normal map, with `picture`. */
  normals?: string;
  /** Normal maps tiled over the ground, by height (`near` and `far`, 1 to 1e6). `bands`: four numbers from -1 to 1 where they change. */
  tiles?: {
    low?: { picture: string; near: number; far: number };
    mid?: { picture: string; near: number; far: number };
    high?: { picture: string; near: number; far: number };
    steep?: { picture: string; near: number; far: number };
    bands?: [number, number, number, number];
  };
}

/**
 * File: `buildings/<name>.json`. A building for bases and sites. Boxes are `[x0, x1, y0, y1, z0, z1]` in metres on the plot, up to
 * 100 of them in each list.
 * @public
 */
export interface BuildingJson {
  name: string;
  about: string;
  /** Half its plot, across and front to back, m: each a multiple of 4, up to 1040. The road starts at its front edge. */
  half: [number, number];
  /** What nobody can walk through. */
  solids: [number, number, number, number, number, number][];
  /** What can be stood on, at its top. */
  roofs: [number, number, number, number, number, number][];
  /** A `.glb` in `models/`, and where it stands on the plot. */
  model: string;
  at: Vec3;
  /** A pad to start from: where on it. */
  launch?: { at: Vec3 };
  /** A runway: its paved surface, m, up to 2000 long (`across`: it lies along x). */
  runway?: { long: number; wide: number; thick: number; across?: true };
  /** Where it has lamps, lit at night. */
  lamps?: Vec3[];
  /** What it makes for its base, kg an hour on rich ground, with power and people enough: building material, or propellant for a tank. */
  works?: { makes: "material" | "propellant"; rate: number };
  /** W it takes of the base's power. */
  use?: number;
  /** W it gives the base: from cells with the sun overhead, and day and night; and Wh its batteries hold. */
  power?: { sun: number; steady: number; store: number };
  /** How many people can live in it. */
  homes?: number;
  /** kg of propellant it keeps for the base. */
  tank?: number;
  /** kg more of building material the base can hold with it. */
  store?: number;
  /** Tonnes of building material it takes to put up; left out, it goes by its plot. */
  weighs?: number;
  /** Where the figures come from. */
  sources?: string[];
}
