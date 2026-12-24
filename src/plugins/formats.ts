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
  /** Letters, digits, `_` and `-`, at most 40; the same as the folder name. */
  id: string;
  name: string;
  version: string;
  /** The mod API it was made for. The game runs any up to its own (now 4); the API only grows. */
  api: number;
  /** On unless false, until the player chooses. */
  enabled?: boolean;
  /** Mods it can't work without: not loaded if one is missing or off. */
  needs?: string[];
  /** Mods to load after, when they are there. */
  after?: string[];
  /** false: it stays out of the online world. Only mods built into the game ever run there. */
  online?: boolean;
  /** Switches of its own in the Mods list. */
  options?: PluginOption[];
  /** For a mod from a web address: every file it has, such as `parts/panel.json`. */
  files?: string[];
  /** The permissions it needs beyond looking, its own things and showing: `fly`, `physics`, `build`, `delete`, `files`. (From the wall's slice on.) */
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
 * File: `parts/<name>.json`. A part; its id is `<mod>.<name>`. Only the common fields are listed: the full list, with every unit, is in
 * the guide ("Parts"), and the game says what is wrong with a file in the Mods list.
 * A file with `like` starts from another part, and every other field says what differs, as `changes/` does ("+10%", "*2").
 * @public
 */
export interface PartJson {
  name: string;
  desc?: string;
  /** Another part's id to start from. */
  like?: string;
  /** What the game gives it: its behaviour and, without a model, its look. */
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
  /** kg, dry. */
  mass: number;
  /** Height, m. */
  h: number;
  /** Radius at the top and the bottom, m. */
  rTop: number;
  rBot: number;
  /** It stacks on others at its top, its bottom. At least one of top, bottom, nodes or srf is needed. */
  top?: boolean;
  bottom?: boolean;
  /** It goes on the side of another part; `srfR` is its depth, m. */
  srf?: boolean;
  srfR?: number;
  /** More places to stack things, by name. */
  nodes?: Record<string, { at: Vec3; dir: Vec3; size?: number }>;
  /** kg of propellant. */
  prop?: number;
  /** A `.glb` in `models/`. */
  model?: string;
  /** Where the parts list shows it. A new name makes a new category. */
  category?: string;
  /** Electricity: `store` Wh, `use` W, `make` W from a `source`, and `face`, the way the cells look. */
  power?: {
    store?: number;
    use?: number;
    make?: number;
    source?: "sun" | "nuclear" | "fuel";
    face?: Vec3;
  };
  /** What the part can do: `behave` (a behaviour of its own, BehaviourJson), `deploy`, `lights`, `autoOpen`, `instrument`, `samples`, `lab`, `counter` and the rest, each with its settings. */
  modules?: Record<string, Record<string, unknown>>;
  /** Blocks of a kind: `engine`, `chute`, `fairing`, `rcs`, `tire`, `foot`, `fin`, `light`, `mono`, `airbrake`, `lift`, `inside`. */
  engine?: Record<string, unknown>;
  /** Choices the player makes in the builder. */
  versions?: Record<
    string,
    {
      name: string;
      options: Record<
        string,
        {
          name: string;
          show?: string[];
          set?: Record<string, unknown>;
          add?: { mass?: number; prop?: number; mono?: number };
        }
      >;
    }
  >;
  /** Packing: volume in litres, and how many lie in one place. */
  packs?: { volume: number; stack?: number };
  /** A locker: places, litres and kg in all. */
  locker?: { slots: number; volume: number; mass?: number };
}

/**
 * In a part file: `modules.behave`. What the part does, written as data: controls in its menu, numbers that move, and what comes of
 * them. No code runs. Wherever it says a formula, a number will do too. Formulas have + - * / %, < <= > >= == !=, && || !, and min, max, abs,
 * floor, round, sqrt, sin, cos, in(x, a, b), map(x, a, b, c, d) and if(this, then, else). They read the controls and values by name (a choice as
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
  /** What differs: `"+10%"`, `"*1.5"`, `"+50"` go by the number there; anything else replaces it; blocks merge; `null` takes a field away. `id`, `kind` and `like` can't change. */
  change: Record<string, unknown>;
  /** Used only while that mod is on; `"!other"` while it isn't. A list: all of them. */
  if?: string | string[];
  /** For yourself. */
  note?: string;
}

/**
 * File: `air/<name>.json`. The air of one body, for this mod. Each of `density`, `sound` and `turbulence` is a factor on the game's own
 * or a table; `wind` is a table. The same as the values `air_density`, `air_sound`, `air_turbulence` and `wind`.
 * @public
 */
export interface AirJson {
  /** A body of the game, by name or number. */
  body: string | number;
  /** A factor (0 to 1000) or `[[altitude m, factor], …]` with altitudes rising. */
  density?: number | [number, number][];
  /** Speed of sound: a factor (1 to 5000) or a table. */
  sound?: number | [number, number][];
  /** A factor (0 to 100) or a table. */
  turbulence?: number | [number, number][];
  /** `[[altitude m, [east, north, up] m/s], …]`, altitudes rising, up to 64 points, each 500 m/s at most. */
  wind?: [number, Vec3][];
}

/**
 * File: `flames/<part id>.json`, such as `flames/eng.k1.json`. Flames for an engine you don't bring. Made for a nozzle 1 m in radius
 * that ends at `[0, 0, 0]` and points down. The last mod with some for a part wins.
 * @public
 */
export interface FlamesJson {
  /** Up to 40 layers of light over each other. */
  flames?: FlameLayer[];
  /** The same, by engine mode. */
  modes?: Record<string, FlameLayer[]>;
  /** The engine's sound, as in a part's `engine.sound`. */
  sound?: Record<string, unknown>;
}
/** One layer of a flame.
 * @public
 */
export interface FlameLayer {
  /** `tube`: open at both ends; `glow`: a round spot that faces the eye. */
  shape: "tube" | "glow";
  /** Where it begins, one for each nozzle. */
  at: Vec3[];
  /** Where to; `[0, -1, 0]` if left out. */
  way?: Vec3;
  pattern?: "clouds" | "mist" | "blobs" | "specks" | "grain" | "cells";
  /** Dials: `wide`, `long` (m), `lift`, `flare`, `spread` and more; each has a default. */
  set?: Record<string, number | string>;
  /** Dials that follow the throttle or the air. */
  drives?: Record<string, unknown>;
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
  /** A `.glb` in `models/`. */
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
  name: string;
  role?: "pilot" | "engineer" | "scientist" | "commander" | "cadet";
  bio?: string;
  skin: Color;
  eyes: Color;
  antenna?: "curl" | "bulb" | "tall" | "droop";
  freckles?: boolean;
  /** 0.7 to 1.2. */
  size?: number;
  /** A file of this mod's `suits/`, and files of its `gear/`, worn at first. */
  outfit?: string;
  gear?: string[];
  /** Colours of the role's own suit, instead of an outfit. */
  suit?: Color;
  trim?: Color;
}

/** File: `suits/<name>.json`, with images beside it. A suit for the crew.
 * @public
 */
export interface SuitJson {
  name: string;
  /** An image on the chest and the backpack; a .png may be see-through. */
  badge?: string;
  /** An image over chest, arms and legs, tinted by the colours under it; it should tile. */
  cloth?: string;
  /** Metres one repeat of `cloth` covers (0.25). */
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
  /** Scale. */
  size?: number;
  /** Moves it out, m. */
  lift?: number;
  /** Degrees. */
  turn?: number;
}

/**
 * File: `scenery/<name>.json`. What grows and lies on the ground. A model in place of some of it, or other leaf colours for some trees.
 * @public
 */
export interface SceneryJson {
  model?: string;
  /** A simpler model for beyond `beyond` metres. */
  far?: string;
  beyond?: number;
  /** `tree` `pine` `shrub` `rock` `boulder` and the other worlds' `mushroom` `spire` `plume` `icespike` `icetower` `crystal` `crystaltree` `cactus`. */
  instead?: string[];
  /** The share of them, 0 to 1. */
  share?: number;
  /** Height, next to what it replaces. */
  size?: number;
  /** Recolour these kinds of tree with `colors`. */
  recolor?: string[];
  colors?: Color[];
}

/** File: `worlds/<name>.json`, with pictures beside it. A planet, moon or star. The file's name is the world's for good (`<mod>.<name>`).
 * @public
 */
export interface WorldJson {
  name: string;
  /** A world of the game by name, or a mod's by file (`"verda"`, `"farther.verda"`). */
  around?: string;
  /** `size` in AU (round a star) or km (round a planet); `stretch` 0 to 0.89; `lean`, `node`, `low`, `start` degrees; `color`; `reach` km. */
  orbit?: {
    size: number;
    stretch?: number;
    lean?: number;
    node?: number;
    low?: number;
    start?: number;
    color?: Color;
    reach?: number;
  };
  /** km, 5 to 2000 (20000 for a gas giant). */
  radius: number;
  /** m/s² on the ground. */
  gravity: number;
  /** Hours; or `locked`: always the same face to its planet. */
  day?: number;
  locked?: boolean;
  tilt?: number;
  tiltTurn?: number;
  facing?: number;
  rings?: {
    inner: number;
    outer: number;
    tilt?: number;
    color?: Color;
    opacity?: number;
    bands?: number[];
    picture?: string;
  }[];
  /** `density` at the ground in kg/m³ (1.2 at home), `thins` km per factor 2.7, `top` km, `hazard`. */
  air?: {
    density: number;
    thins: number;
    top: number;
    hazard?: boolean | { kind: "toxic" | "corrosive" | "hot"; harm: number };
  };
  /** Water over everything below height 0; a block says how it differs. */
  sea?:
    | boolean
    | {
        color?: Color;
        density?: number;
        shine?: number;
        fog?: Color;
        haze?: number;
        hazard?: unknown;
      };
  ground?: {
    like: string;
    seed?: number;
    height?: number;
    picture?: string;
    low?: number;
    high?: number;
    layers?: Record<string, unknown>[];
    grows?: Record<string, unknown>[];
  };
  look?: {
    like: string;
    light?: Color;
    dark?: Color;
    rock?: Color;
    glow?: Color;
    picture?: string;
  };
  seasons?: { strength?: number; falls?: unknown; dry?: unknown };
  regions?: {
    name: string;
    lat?: number[];
    lon?: number[];
    height?: number[];
    sea?: boolean;
  }[];
  /** A star: it goes round nothing. */
  star?: boolean;
  light?: { color?: Color; power?: number; glow?: Color };
}

/**
 * File: `buildings/<name>.json`, with its model beside it. A building for bases and sites. Boxes are
 * `[x0, x1, y0, y1, z0, z1]` in metres on the plot.
 * @public
 */
export interface BuildingJson {
  name: string;
  about: string;
  /** Half its plot, across and front to back, in whole cells. */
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
  /** A runway: its paved surface (`across`: it lies along x). */
  runway?: { long: number; wide: number; thick: number; across?: true };
  /** Where it has lamps, lit at night. */
  lamps?: Vec3[];
}
