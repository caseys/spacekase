import type { Hurt } from "../world/padHurt";
import type { WayOut } from "./wayOut";
import type { HostedMod } from "../plugins/choices";
import type { ActValue, Row, Run } from "./buttonRuns";
import type { Sample } from "../progress/jobs";
import type { Bob } from "./bob";
import type { Floating, Waves } from "./float";
import type { Bump, Clash, Moved, NearShip, Pose as ShipPose } from "./crowd";
import { type Dome } from "./dome";
import type { Hull } from "./hull";
import type { Beat } from "./beat";
import type { ModuleStates } from "../modules/types";
import type { Fault } from "./faults";
import type { Sounding } from "./alarm";
import type { Grid, PowerLoad } from "./power";
import type { Site } from "../terrain/sites";
import type { CCrew, Compiled } from "../vessel/craft";
import type { Parcels } from "../vessel/cargo";
import type { Parcel } from "../vessel/parcel";
import type { Deal } from "../progress/ledger";
import type { Moored } from "../vessel/moor";
import type { Item } from "../vessel/items";
import type { Kit, Place } from "../vessel/kit";
import type { Level } from "./bodies";
import type { CrewSave } from "./eva";
import type { Player } from "./partyCrew";
import type { Quat, Vec3 } from "./vec";

/**
 * 'plane' flies it as a pilot would: A and D bank, W and S dive and climb, and let go it holds its bank and height.
 * 'target' turns to an attitude set by hand (the wheel, the navball), until it's there; 'body' points at the targeted planet or moon.
 * Radial out is straight up from the body's centre (so it also means "stand upright" for landing).
 */
/** A target: a planet or moon by number, or how far off a ship is, root axes. Not a place: that would be old by the time it is used, and planets move 30 km a second. */
export type Aimed = { body: number } | { off: Vec3 };
import type { SasMode } from "./sas";
export type { SasMode };
export type FlightMode = "landed" | "flight" | "rails" | "destroyed";
/** Put straight into an orbit: where, and how fast, round which body. */
export interface InOrbit {
  body: number;
  r: Vec3;
  v: Vec3;
}
/** Put down on the ground: where, planet-fixed and unit length. */
export interface OnGround {
  body: number;
  ground: Vec3;
}
export type StartAt = "pad" | "orbit" | "moon" | InOrbit | OnGround;

export interface ControlInput {
  pitch: number;
  yaw: number;
  roll: number; // -1..1
  throttle: number; // 0..1
  sas: SasMode;
  targetDir: Vec3 | null; // for sas 'maneuver' and 'body'
  /** Altitude hold: the climb rate to keep, m/s (0: stay at this height); the sim then works the throttle. Null: off. */
  hold: number | null;
  /** With hold: the upward push its changing rate takes by itself, m/s², so that following it needs no error to build up. */
  holdPush?: number;
  /** For sas 'target': a whole attitude to turn to (roll included); set by the touch wheel and the navball. */
  targetQ?: Quat | null;
  /** RCS translation, body axes, -1..1: x right, y along the nose, z toward the belly (+Z). */
  tx?: number;
  ty?: number;
  tz?: number;
  /** Driving: the brake, and once stopped, reverse. */
  brake?: boolean;
  /** Cabin, beacons and floodlights (absent: on). */
  lights?: boolean;
  /** The comms add-on says the ship is in blackout (src/sim/blackout.ts): the worker then refuses orders to a crewless ship, as the page does. */
  dark?: boolean;
}

/** What holds from now on (null: taken back), taken at the start of the next tick. name: `density`, `sound`, `turbulence`, `wind` (key: the body's number), a limit (`heatLimit`, `stressLimit`, `chuteLimit`, `landingSpeed`, `landingTilt`), the lock `stage` (is: the reason), `control` (the controls wanted), or a factor (`thrust`, `fuelFlow`, `drag`, `heating`, `wheelTorque`, `rcsThrust`, `turnRate`); key narrows to a part kind or end. */
export interface ValueMsg {
  type: "value";
  name: string;
  key?: string;
  is: unknown | null;
}

/** A fuel depot that isn't bottomless: kg of propellant in it, and room for more. */
export interface Depot {
  fuel: number;
  room: number;
}

export type ToSim =
  /** A mod's answer to a part module's ask for `work` (src/gate/modules.ts). */
  | {
      type: "work";
      ask: string;
      work?: unknown;
      say?: string;
      state?: Record<string, unknown>;
    }
  /** Stand still, whatever the warp is, until told otherwise: the page is out of sight. */
  | { type: "freeze"; on: boolean }
  | { type: "setWarp"; rate: number }
  /** For s seconds of flight the air is as rough as `strength` (as the hook "turbulence" has it) wherever the ship is, if it isn't rougher. */
  | { type: "shock"; strength: number; s: number }
  | { type: "warpTo"; t: number }
  /** Ahead to a time at once, if it is coasting or on the ground (Flight.skipTo). */
  | { type: "skipTo"; t: number }
  /** Keep to a meeting's time (src/sim/beat.ts; null: its own again). off: from this computer's clock to the server's, s. */
  | { type: "beat"; beat: Beat | null; off: number }
  /**
   * Another page runs this ship and this one runs ahead of it (src/online/rideAlong.ts): where it was there at its time t,
   * to be drawn towards. null: it runs by itself again.
   */
  | {
      type: "follow";
      of: {
        t: number;
        r: Vec3;
        v: Vec3;
        q: Quat;
        w: Vec3;
        mode: FlightMode;
        body: number;
        /** Docked: it stands where the ship it is docked to puts it. */
        docked: boolean;
      } | null;
    }
  /** Begin again from the page that runs this ship, as it was then, and catch up with it. */
  | { type: "adopt"; save: FlightSave }
  | ({ type: "input" } & ControlInput)
  /** direct: fire the next stage now, skipping the pad's launch sequence. auto: the ship does it by itself, in a burn it was told to fly. */
  | { type: "stage"; direct?: boolean; auto?: boolean }
  /** Launch infrastructure: start the countdown, swing the tower arms away / back, open the clamps. */
  | { type: "pad"; act: "sequence" | "arms" | "release" }
  /** A flight begins: at world time t, or from a saved moment, telling the player `say`. */
  | {
      type: "reset";
      gen: number;
      start: StartAt;
      t: number;
      site?: string;
      spot?: string;
      /** How full its tanks are, solid motors and monopropellant aside (absent: full). */
      fill?: number | undefined;
    }
  /** A ship that hasn't left yet goes to another place to start from there (Flight.moveTo). */
  | { type: "moveTo"; site: string; spot: string }
  /** The launch sites there are: the ground under them is level. */
  | { type: "sites"; sites: Site[] }
  /** What has been broken at the bases, by site: a wrecked tower is solid only as far as it stands. */
  | { type: "towers"; towers: Record<string, Hurt> }
  /** What the fuel depots hold, by site. A site that is absent has a bottomless one. */
  | { type: "depots"; depots: Record<string, Depot> }
  | { type: "level"; level: Level; earn: boolean }
  /** joined: this flight is the one the ship started by docking, or by undocking. */
  | {
      type: "reset";
      gen: number;
      save: FlightSave;
      say: string;
      joined?: "dock" | "undock";
      /** And with whom. */
      who?: DockWith;
    }
  /** Answered with a SavedMsg: the flight as it is now. */
  | { type: "save"; id: number }
  /**
   * The clock may not pass `at`: something in the world needs looking after first (src/world). stop: time warp drops
   * and the flight goes on from there; otherwise time stands still until the next limit. Null: no limit.
   */
  | { type: "limit"; limit: { at: number; stop: boolean } | null }
  | { type: "setCraft"; craft: Compiled }
  /** Staging palette: the same craft with its unfired stages reordered or regrouped. */
  | { type: "restage"; craft: Compiled }
  | { type: "gear" }
  /** Stop all rotation at once (V). */
  | { type: "stopSpin" }
  | { type: "rcs" }
  /** Part menu: an engine switched off/on, or its thrust limited (0..1 of full). */
  | { type: "engine"; part: number; on: boolean; limit: number }
  /** Part menu: an engine runs in another of its modes (the number in its own list), and stays in it; -1: it changes by itself. */
  | { type: "engineMode"; part: number; mode: number }
  /** Part menu: a decoupler or docked port lets fuel through (or not) from now on. */
  | { type: "feeds"; part: number; on: boolean }
  | { type: "fuelUse"; part: number; pri?: number; lock?: boolean }
  /** Part menu: open this parachute now (if it's still packed); cut: it burned away (render side). */
  | { type: "chute"; part: number; cut?: boolean }
  /** Part menus: pump propellant from this tank's stage to that one's, or stop. */
  | { type: "transfer"; from: number; to: number; on: boolean }
  /** It shares a base's power, with a battery this full (0 to 1), or no longer does. */
  | { type: "grid"; grid: Grid | null; part: number }
  /** What a beam brings it or takes from it now, or none any more. */
  | { type: "beam"; w: number }
  /** Part menus: fill the tanks and batteries from the fuel depot it stands beside, or stop. */
  | {
      type: "fill";
      on: boolean;
      /** The other way, into the depot. */ into?: boolean;
    }
  /** Part menu: throw out all there is of a resource. */
  | {
      type: "dump";
      resource: string;
      /** Not thrown out: handed over to the base of this id and name. */ to?: {
        id: string;
        name: string;
      };
      /** At most this much. */ kg?: number;
    }
  /** Part menu, landed at a base: take this much of a resource aboard, or what there is room for. */
  | {
      type: "load";
      resource: string;
      kg: number;
      from: { id: string; name: string };
    }
  /** Part menu: something one of the part's modules can do (src/modules). */
  | {
      type: "module";
      part: number;
      module: string;
      action: string;
      on: boolean;
      /** A slider's number, or a choice's id. */ value?: number | string;
    }
  /** An action button: to B (on) or back to A. One still on its way turns round. */
  | { type: "press"; n: number; on: boolean; rows: Row[] }
  /** Somebody on foot by the ship has taken a sample, for its box or lab. */
  | { type: "stow"; sample: Sample; id?: string }
  /** Somebody moves a thing between what they have and a locker within reach, or within what they have (src/sim/kitCrew.ts). */
  | {
      type: "carry";
      id: string;
      part?: number;
      from: Place;
      to: Place;
      n: number;
      /** What lies on the ground that is taken up. */ ref?: string;
      /** The world has room for what is put down on the ground. */ room?: boolean;
      /** The ship it is, in the world (where things came from). */ ship?: string;
      /** The sim answers "moved" with this, once it has been done or has failed. */ token?: number;
    }
  /** A thing of theirs, in a free place or a locker (part), is used up: it has gone on to a ship as a part (the welding tool). */
  | {
      type: "spend";
      id: string;
      part?: number;
      from: Place;
      thing: string;
      token?: number;
      /** A thing with a use was used up (from the hands too): nothing was put down. */ used?: true;
    }
  /** A mod gives (n above 0) or takes (below 0) a thing: of a person (id) or the locker of a part. Answered with "moved". */
  | {
      type: "grant";
      id?: string;
      part?: number;
      item: string;
      n: number;
      token: number;
    }
  /** The player's target, for modules asking `env.to('target')`; null: none. */
  | { type: "target"; at: Aimed | null }
  /** From a plugin's ui half to its sim half; and: its ui half failed, so switch the sim half off too. */
  | { type: "plugin"; plugin: string; name: string; data: unknown }
  | { type: "pluginOff"; plugin: string }
  /** A mod added while the game runs (plugins/live.ts). */
  | { type: "addMod"; id: string; mod: HostedMod }
  | ValueMsg
  | { type: "online" }
  /** Someone outside: how they should move now, and things they can do (src/sim/eva.ts; 'out' leaves the ship). */
  | ({ type: "evaInput"; id: string } & EvaInput)
  | { type: "eva"; id: string; act: EvaAct }
  /** Someone aboard is on foot at a place instead, at the start of a flight. at, face: planet's frame, the middle of the body. */
  | { type: "stand"; id: string; at: Vec3; face: Vec3 }
  /** Someone aboard changes seats: to this part (index), and which seat there (none: any that is free). */
  | { type: "seat"; id: string; part: number; seat?: number }
  /** On the ground: passengers (src/crew/roster.ts guestOf) take seats of this cabin (index), each its own; or those ids are put off again. */
  | {
      type: "board";
      part: number;
      people: { id: string; name: string; role: string; seat: number }[];
    }
  | { type: "unboard"; ids: string[] }
  /** Somebody who plays along from another computer is in this seat (-1: afloat), or the next best (src/sim/players.ts). */
  | ({ type: "join" } & Player)
  /** Someone leaves their seat, or drifts into another module (index). */
  | { type: "float"; id: string; part: number }
  /** Somebody aboard mends this part from inside (a computer). */
  | { type: "mend"; id: string; part: number }
  /** Somebody in this flight is now at this level. */
  | { type: "train"; id: string; level: number; rad?: number }
  /** Trees and rocks near someone outside: see Crew.setPosts. */
  | { type: "posts"; body: number; list: number[] }
  | HitMsg
  /** The other ships within reach (crowd.ts), and the pieces of the one flown. */
  | { type: "near"; list: NearShip[]; up: boolean; domes: Dome[] }
  | { type: "hulls"; hulls: Hull[] }
  /** How many loose bodies the worker may solve at once, by graphics preset (built from `Q().looseSolid`, `Q().loosePairs`, `Q().loosePoints` in src/quality.ts, with litter 32): sent at the start and whenever the preset changes. */
  | { type: "caps"; caps: LooseCaps }
  /** The waves of the sea that is drawn (none: it lies flat). */
  | { type: "sea"; waves: Waves | null }
  | { type: "poses"; list: { id: string; pose: ShipPose }[] }
  /** Another player's browser ran their ship into this one. */
  | { type: "bumped"; bump: Bump }
  /** Docked to another agency's ship, or to one more or less; null: to none. orbit: the one it shares from now on (absent: as it was). push: m/s it gets. */
  | { type: "moor"; dock: Moored | null; orbit?: Orbit; q?: Quat; push?: Vec3 }
  /** Hand this much over to that ship, which this one is docked with, or as much as there is. */
  | {
      type: "give";
      to: { a: string; id: string };
      what: string;
      amount: number;
      /** As half of this: all of it, or nothing. */ deal?: Deal;
    }
  /** One that came for this ship goes in. Told twice, it goes in once. */
  | { type: "get"; parcel: Parcel }
  /** Through a hose: this much into its tanks (more than 0) or out of them, as far as that goes; the sim answers with "poured". */
  | { type: "hose"; what: string; amount: number; token?: number }
  /** See known() in src/vessel/cargo.ts. */
  | { type: "settled"; given: number; waiting: Parcel[] };
/** Where something coasting was at one moment. */
export interface Orbit {
  t: number;
  body: number;
  r: Vec3;
  v: Vec3;
}

export type EvaAct =
  | "out"
  /** Pull up onto the edge ahead. */
  | "ledge"
  /** Bail out, and everybody else aboard before them. */
  | "everyone"
  /** Call a bail out off while it is still being counted down. */
  | "stay"
  /** Pump the air out of the cabin they sit in, without going anywhere. */
  | "vent"
  | "board"
  | "jump"
  | "grab"
  | "pack"
  | "match"
  | "chute"
  | "lamp"
  | "fix";
/** move: which way to go, world axes, length up to 1; climb: up (+) or down a ladder; face: the attitude to hold while flying (null: as they are). */
export interface EvaInput {
  move: Vec3;
  climb: number;
  run: boolean;
  face: Quat | null;
  /** A hand holding on to the ship, adrift: where that has their middle, from the ship's centre of mass in its own axes, and how fast that moves there. */
  hold?: { to: Vec3; v: Vec3 } | null;
  /** In VR: they work the tower's lift from its boards, so it neither comes for them nor takes them. */
  vr?: boolean;
}
/** Someone outside, as the view and the panel need them. r: the middle of the body, relative to `body`. */
export interface EvaSnap {
  id: string;
  body: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  mode: "ground" | "free" | "ladder" | "swim" | "tumble";
  gv: Vec3; // walking speed, planet's frame, m/s
  hull: boolean; // standing on the ship
  pack: boolean;
  dv: number; // jetpack on; what's left in it, 0..1
  jet: Vec3; // its push now, body axes, 0..1
  lamp: boolean;
  climb: number;
  /** s until they are on their feet again, after a tumble. */ down?: number;
  chute: number; // metres up the ladder; canopy open 0..1
  at: { p: Vec3; q: Quat } | null; // on a ladder: the pose against the ship (stack axes), so they don't shake apart
  hatch: boolean;
  /** No weight here: a hand holds anything on the ship. */
  weightless: boolean;
  /** An edge ahead is in reach to pull up onto; s still doing it. */
  ledge?: boolean;
  haul?: number;
  /** What they wear and carry, if not all as they started. */
  kit?: Kit;
  grab: boolean;
  fix: "chute" | "hull" | "tire" | "part" | "engine" | "own" | null; // what is within reach (own: their own parachute wants repacking)
  fixName: string | null; // the broken part or the engine it is
  needs: {
    name: string;
    job: "engineer" | "scientist";
    expert?: true;
  } | null; // something broken or an empty engine within reach that they can't see to
  /** A runway's radio shack whose door or radio is within reach: the site, the runway's id, and whether its door is open. */
  shack: {
    site: string;
    id: string;
    open: boolean;
    door: boolean;
    radio: boolean;
    bench: boolean;
    /** Under its roof. */ inside: boolean;
  } | null;
  o2: number;
  /** How hot they are, 0 to 100 (sim/suitHeat.ts). Absent: cool. */
  heat?: number;
  /** How fouled their suit is, 0..1 (sim/haze.ts). Absent: clean. */
  foul?: number;
  /** How unwell they are, 1 to 3 (sim/unwell.ts). Absent: well. */
  unwell?: number;
  air: boolean; // s of oxygen left; breathing the air outside instead
  ready: boolean; // their parachute is packed
  apart: number | null;
  drift: number | null; // m from the ship, and m/s against it (null: another world, or no ship)
}

/**
 * A push on the vessel from outside the sim (main-thread debris): the spring reaction at staging
 * or a collision. dv: inertial m/s; dw: body rates, rad/s (x pitch, y roll, z yaw); speed: closing
 * speed of a collision (0: not one); lost: part indices torn off; dent: hull dented; destroy.
 */
export interface HitMsg {
  type: "hit";
  dv: Vec3;
  dw: Vec3;
  speed: number;
  lost: number[];
  dent: boolean;
  destroy: boolean;
}

/**
 * Things that happened since the previous snapshot, for sounds and effects (the message text is
 * for people). The pad sequence: countdown → umbilical (arms swing away) → ventStop → deluge →
 * ignition (engines lit, held down) → clampRelease (thrust up) → liftoff.
 */
/** Who a ship docked with or came apart from (what the dock and undock news say; absent: not known). */
export interface DockWith {
  /** The other ship. Its name is not known to a ship moored to another agency's. */
  with?: { id: string; name?: string };
  /** The ports: this ship's part, and the other's where it is known. */
  port?: { mine: number; theirs?: number };
}

export type SimEvent =
  | { type: "countdown" }
  | { type: "umbilical" }
  | { type: "ventStop" }
  | { type: "deluge" }
  | { type: "ignition"; stage: number }
  | { type: "clampRelease" }
  | { type: "liftoff" }
  | { type: "stage"; stage: number; label: string; detaches: boolean }
  | { type: "gear"; deployed: boolean }
  /** The winch's cable went on, or let go. */
  | { type: "winch"; on: boolean }
  /** All there was of a resource went to a base. */
  | { type: "unloaded"; resource: string; kg: number; to: string }
  /** And came from one. */
  | { type: "loaded"; resource: string; kg: number; from: string }
  /** Propellant pumped into a base's depot (less than 0: taken from it). */
  | { type: "depot"; site: string; kg: number }
  | { type: "rcs"; on: boolean }
  | { type: "rcsEmpty" }
  | { type: "tornOff"; parts: number[] }
  | { type: "broken"; parts: number[] }
  /** Hit too hard on a joint: part and all that hangs on it are to come away. */
  | { type: "split"; part: number }
  | { type: "chuteTorn" }
  | { type: "burnout"; segment: string }
  | { type: "overheat" }
  /** A sea or air that does harm: what it did (a part, or someone's suit failing or lost). */
  | {
      type: "hazard";
      where: "sea" | "air";
      what: "part" | "warn" | "lost";
    }
  | { type: "soi"; body: number }
  /** Handed over to another agency's ship, or come from one. left: what there was no room for. */
  | {
      type: "gave";
      to: { a: string; id: string };
      what: string;
      amount: number;
    }
  | { type: "got"; parcel: Parcel; left: number }
  /** How much went through a hose: more than 0 into the ship, less than 0 out of it. */
  | { type: "poured"; what: string; amount: number; token?: number }
  /** An order with a token was done (ok), or was not. */
  | { type: "moved"; token: number; ok: boolean; why?: string }
  /** Joined with another ship, or came apart from one (the flight that follows begins with it), went into the air or out of it, the sun came up or went down on the ship, and the battery ran out or came back. */
  | ({ type: "dock" } & DockWith)
  | ({ type: "undock" } & DockWith)
  | { type: "airIn" }
  | { type: "airOut" }
  | { type: "sunrise" }
  | { type: "sunset" }
  | { type: "batteryEmpty" }
  | { type: "batteryBack" }
  /** The battery fell to saving power (1) or critical (2): for the cockpit's sound. */
  | { type: "batteryLevel"; level: 1 | 2 }
  | { type: "touchdown"; speed: number; water: boolean }
  /** It had gone right under, and has come up again. */
  | { type: "surfaced" }
  | { type: "destroyed"; reason: string }
  /** Somebody took a thing out of a locker, put one in (where: base, ship or ground), or lost what they carried with them (how). */
  | {
      type: "pickedUp";
      who: string;
      thing: string;
      n: number;
      ref?: string;
      /** The flight's own time. */ t?: number;
    }
  | {
      type: "putDown";
      who: string;
      thing: string;
      n: number;
      where: "base" | "ship" | "ground";
      /** On the ground: where (on `body`, fixed to it; bare: on the bare ground), and what the thing keeps. */ body?: number;
      at?: Vec3;
      bare?: boolean;
      kept?: Item["kept"];
      /** The flight's own time. */ t?: number;
    }
  | { type: "thingLost"; who: string; thing: string; n: number; how: string }
  /** Something the crew outside did, or had happen to them. */
  | {
      type: "eva";
      what:
        | "out"
        | "board"
        | "jump"
        | "land"
        | "grab"
        | "pack"
        | "empty"
        | "chute"
        | "splash"
        | "tumble"
        | "lost"
        | "fix";
      id: string;
    }
  /** A part's module made a sound. */
  | { type: "partSound"; part: number; sound: string }
  /** An action button has come to something the page looks after: an engine, its mode, the lights. */
  | { type: "acted"; part: number; k: string; v: ActValue }
  /** An action button came to one of its steps (told to mods). */
  | {
      type: "autoStep";
      button: number;
      part: number;
      action: string;
      value: string;
    }
  | { type: "checkpoint"; save: FlightSave }
  /** The clock has come to the limit set. */
  | { type: "limit"; at: number }
  /** From a plugin's sim half to its ui half; and: its sim half failed and is off. */
  | { type: "plugin"; plugin: string; name: string; data: unknown }
  | { type: "pluginError"; plugin: string; where: string; error: string };

/** A saved moment of a flight, restorable with 'reset': a ship in the world (src/world), or the orbit checkpoint. */
export interface FlightSave {
  /** VERSION.flight of src/world/migrate.ts (absent: 1). */ ver?: number;
  t: number;
  body: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  stageIdx: number;
  prop: number[];
  /** kg in each part's tank, by part number, where the tanks are not each pool spread by size (src/sim/tankState.ts). Absent: spread. */
  tank?: number[];
  /** Where each pool was, as "piece:kind", for a ship with its fuels told apart: so that a changed part file can't shift amounts. Absent: by place. */
  fuels?: string[];
  chuteT: number[];
  rcsOn: boolean;
  rcsProp: number;
  tTop: number;
  tBot: number;
  thrustDv: Vec3;
  /** In gusts: the torque its steering makes up for, N·m (sim/gusts.ts). */ felt?: Vec3;
  crew?: CrewSave;
  mods?: Record<number, ModuleStates>; // what parts' modules keep, by part index
  /** The battery, and what fills and drains it with nobody at the controls. Absent: launched before ships had one, and it never runs out. grid: it shares a base's power, and charge is of its share; cap and load are its own parts'. */
  power?: {
    charge: number;
    cap: number;
    dead: boolean;
    load: PowerLoad;
    grid?: Grid;
    /** W a beam brings it; less than 0: W it sends by one (world/beam.ts). */
    beam?: number;
  };
  stores?: Record<string, number>; // kg of each resource aboard (src/vessel/resources.ts)
  /** What is packed in lockers, where it differs from the design, by part index (src/vessel/inventory.ts). */
  inv?: Record<number, Item[]>;
  /** Docked to ships of other agencies: r is where it is, the orbit it shares is `off` from there. */
  dock?: Moored;
  /** What was handed over to ships of other agencies, and came from them, that the server may not know of yet. */
  parcels?: Parcels;
  plugins?: Record<string, Record<string, any>>; // what plugins keep (ctx.state)
  mode: Exclude<FlightMode, "destroyed">;
  /** Landed: place and attitude in the turning planet's frame (r, v and q follow from them at any time). */
  pf?: Vec3;
  qpf?: Quat;
  /** landed: the ground under it, m above the radius (absent: from before it was kept) */ gh?: number;
  press?: Record<number, number>; // on the ground: m each leg is pressed in, by part index
  w: Vec3; // rad/s
  strength: number;
  lost: number[]; // the airframe's, after dents; parts torn off
  engOff: number[];
  engLimit: [number, number][];
  /** engines run in another mode than the one they were built in: [part, mode] */ engMode?: [
    number,
    number,
  ][];
  /** engines with only so many starts, once lit: [part, times lit, 1 while it runs] */ engStarts?: [
    number,
    number,
    number,
  ][];
  pad: PadState | null;
  throttle: number;
  sas: SasMode;
  flats?: number[]; // wheels that are flat and legs whose damper is spent, by part index
  float?: Floating; // on the water, and not lying still
  /** The same from before float.ts: no longer read. */ bob?: Bob;
  /** s it has been in the water, for the bags that turn a capsule upright (bags.ts). */ wet?: number;
  eaten?: [number, number][]; // how much of what each part stands a sea or air that does harm has used up (sim/hazard.ts)
  leaks?: import("./leaks").LeakSave; // slow leaks of fuel and cabin air (leaks.ts)
  haze?: number; // gas about the ship, 0..1 (haze.ts)
  shield?: true; // a heat shield on its tail: turned to the star, less boils off (boiloff.ts)
  fumes?: number; // s the cabin still smells of it
  broken?: number[]; // parts that don't work until somebody mends them (src/vessel/breaking.ts)
  runs?: Run[]; // action buttons still on their way (sim/buttonRuns.ts)
  orbited: boolean; // its orbit checkpoint has been taken
  /** s its own clock is behind home's (sim/clock.ts). */ behind?: number;
}
/** The meeting's time is too far from this ship's own: it keeps its own again (src/sim/beat.ts, LEAP). */
export interface AdriftMsg {
  type: "adrift";
}
export interface SavedMsg {
  type: "saved";
  id: number;
  save: FlightSave | null;
  /** Pumped to (less than 0: from) a depot since the page was last told, kg. It goes with the state, or a new flight would lose it. */
  depot?: { site: string; kg: number } | undefined;
} // null: destroyed

/** Caps on loose pieces (collide-everything-plan.md section 4). solid: awake pieces in the solver, all owners; litter: pieces at rest, all owners. pairs and points: the GJK pairs and contact points a step may spend on pieces. */
export interface LooseCaps {
  solid: number;
  litter: number;
  pairs: number;
  points: number;
}

/** A loose piece the sim solves (a torn-off part, or parts torn off together), for the page to draw. */
export interface Piece {
  /** Stable for the life of the piece (a number from the worker, never reused). */
  id: number;
  /** Part indices of the flown ship it is (the design's own numbering); the page draws those meshes. */
  parts: number[];
  /** kg. */ mass: number;
  /** Craft-space point of the ship (its own axes, as part positions are) that is the piece's centre of mass: draw a part at r + q·(its place − mid). */
  mid: Vec3;
  /** Where that centre is, relative to the flight's body (same frame as the snapshot's r, inertial), m. */
  r: Vec3;
  /** Attitude of the craft axes, same convention as the snapshot's q. */
  q: Quat;
  /** m/s of the centre, relative to the body, same frame as the snapshot's v. */
  v: Vec3;
  /** rad/s, world axes. */
  w: Vec3;
  /** At rest on the ground (litter): it will not move until it is hit, and is listed only when it fell asleep or changed, so after that the page turns it with the planet itself: pf and qpf are its place and attitude in the planet's own turning frame, as FlightSave's pf and qpf are for a ship at rest (world = atWorld(body, t, pf); q = qAtWorld(body, t) · qpf). r, q, v, w are right at the time of the snapshot only. */
  asleep: boolean;
  pf?: Vec3;
  qpf?: Quat;
}

/** Launch-pad sequence state (null once off the pad). seq: s since the countdown began (-1: not yet). */
export interface PadState {
  seq: number;
  held: boolean;
  deluge: boolean;
  vent: boolean;
  armsAway: boolean;
  /** How hot the engines have made it (0 to 1), when they have: shown with a note behind an "i". */
  heat?: number;
}

/** Mods read this as ctx.flight (src/plugins/api.ts): add fields freely, but rename or remove one only with a look at plugins/ and its guide. */
export interface Snapshot {
  type: "snapshot";
  /** Action buttons still on their way, by number: to B, or back. */ runs?: Record<
    number,
    boolean
  >;
  /** Loose pieces, as updates by id: every awake piece is listed in each snapshot, a sleeping one (asleep) only in the snapshot where it fell asleep or changed. Keep each piece until its id comes in `gone` (or the flight resets). Absent: nothing to update. */
  pieces?: Piece[];
  /** Pieces retired, shattered, merged or put out since the last snapshot. chaff: it went to chaff (a show that fades), not just away. last: where it was (for the chaff to start from); absent when it was only forgotten. A part too small to be solid (under 5 kg) is reported here at once, with a fresh id, chaff true and its pose. */
  gone?: { id: number; chaff: boolean; last?: Piece }[];
  /** Ships this one has moved, and pushes to tell their players of (crowd.ts). */
  others: Moved[];
  bumps: Bump[];
  /** Thuds, scrapes and blasts among the ships, to be seen and heard. */
  clashes: Clash[];
  /** Times a shield has thrown off a ship moved here. */
  bounced: number;
  /** On the ground: at rest ('landed'), or still settling, sliding or falling over ('flight'). */
  ground: boolean;
  /** Throttle in use: the pilot's, or altitude hold's. */
  throttle: number;
  /** s in the water, while it is in some (bags.ts). */ wet?: number;
  gimbal?: [number, number][]; // per engine (compiled order): thrust deflection about X and Z, rad
  engLevel?: number[]; // per engine (compiled order): how far up it runs, 0 to 1
  engMode?: number[]; // per engine (compiled order): the mode it runs in; only with an engine that has more than one
  /** The push an engine that can change to a rocket gets from the air here, as a share of what it has standing still at home; auto: it changes by itself; soon: that is near. Only with such an engine lit. */
  airPush?: { share: number; air: boolean; auto: boolean; soon: boolean };
  engStarts?: number[]; // per engine (compiled order): the starts it has left, -1 for endless; only with an engine that has a number of them
  gen: number; // the reset this belongs to (main drops snapshots from an earlier flight)
  t: number; // simulation time, s
  /** s its own clock is behind home's. */ behind: number;
  warp: number; // requested
  effWarp: number; // actually applied (capped while integrating forces)
  warpTarget: number | null;
  mode: FlightMode;
  body: number; // index into BODIES: the body whose SOI we're in
  r: Vec3; // bottom of the stack, relative to `body`, inertial, m
  v: Vec3; // m/s, relative to `body`
  q: Quat; // attitude; vessel +Y is the nose
  /** rad/s, its own axes (x pitch, y roll, z yaw). */ w?: Vec3;
  stageIdx: number; // stage events fired
  engineLit: boolean;
  prop: number[]; // kg remaining per segment
  tank?: number[]; // and in each part's tank (by part number)
  thrust: number; // N, current
  mass: number; // kg
  density: number; // kg/m³
  mach: number; // speed through the air against that of sound; 0 without air
  thrustDv: Vec3; // cumulative Δv delivered by engines (inertial vector), m/s
  chutes: number[]; // per parachute: open fraction 0..1, -1 torn
  gear: boolean; // landing legs deployed
  heat: {
    top: number;
    bot: number;
    topLimit: number;
    botLimit: number;
    flux: number;
    lead: number;
  }; // skin K, limits K, W/m², +1 nose first
  rough: number; // how hard it blows about where it flies, m/s: 0 in still air
  weather: 0 | 1 | 2; // the weather there: which of weather.ts CONDITIONS
  stress: number; // aerodynamic side load / airframe limit (≥1 for a moment: breakup)
  message: string;
  messageId: number;
  events: SimEvent[];
  /** Docked to ships of other agencies. */
  dock?: Moored;
  /** What is packed in lockers, where it differs from the design, by part index. */
  inv?: Record<number, Item[]>;
  pad: PadState | null;
  /** Who is in which seat, and who is outside. */
  crew: {
    aboard: CCrew[];
    out: EvaSnap[];
    /** The lift of the tower at the ship's pad: 0 down .. 1 up, and how far its doors are open. */
    lift?: { at: number; door: number } | null;
    /** Its computer flies it with nobody aboard (CrewSave). */ auto?: boolean;
    /** The lockers each can reach now, by part index, where there are any. */
    near?: Record<string, number[]>;
    /** The cabin is empty of air or being emptied (cabinAir.ts), and the s still to go. */
    helmets?: boolean;
    pumping?: number;
    /** s still to go of the air coming back after the last one came in. */
    filling?: number;
    /** s still to go of the count before a bail out: alarm, and up high helmets on and the cabin let out. */
    brace?: number;
    /** What getting out is now. */
    way?: WayOut;
  };
  /** Someone (or a probe core) is there to fly it. */
  manned: boolean;
  /** Electricity: Wh and W. sun: light on the panels, 1 at Tellus. dead: the battery is flat and things are off. Null: this ship has no use for it. */
  power: {
    charge: number;
    cap: number;
    make: number;
    use: number;
    sun: number;
    dead: boolean;
    /** 0 fine, 1 saving (lights, drills off), 2 critical (wheels, electric engines off), 3 flat. */
    level?: 0 | 1 | 2 | 3;
    /** It shares a base's: its name, the ships that do, and Wh of all their batteries. */
    grid?: Pick<Grid, "name" | "ships" | "all">;
    /** What a beam brings or takes, and what the ship has to send and take one with. */
    beam?: number;
    beams?: PowerLoad["beam"];
  } | null;
  /** Systems that are failing, for the cockpit to glitch as a clue (sim/faults.ts). The page adds what it can see itself (battery, panels, antennas, heat, damage); leaks, radiation and damage add theirs here. Absent: none. */
  faults?: Fault[];
  /** The alarms sounding now (sim/alarm.ts), for the master alarm. Absent: none. */
  alarms?: Sounding[];
  /** The air in the cabin, 1 is normal (101 kPa). Absent: normal, so nothing reads wrong until something fills it in. */
  cabin?: { pressure: number };
  /** Radiation stage by crew id, as the sim has it (sim/unwell.ts). Absent: everyone is well. */
  rad?: Record<string, number>;
  /** Who is unwell, aboard or outside, by crew id: why and how badly (sim/unwell.ts). Absent: all well. */
  sick?: Record<string, import("./unwell").Sick>;
  /** Gas about the ship that fouls spacesuits, 0..1 (sim/haze.ts). Absent: none. */
  haze?: number;
  /** Holes something is spraying out of (sim/leaks.ts). Absent: none. */
  leaking?: import("./leaks").Leaking[];
  /** Resources aboard: kg of each, and the room by kind of store. Null: nowhere to put any. */
  stores: { kg: Record<string, number>; room: Record<string, number> } | null;
  /** kg of monopropellant aboard (pods and tanks) */
  mono: number;
  /** Propellant being pumped, by a tank part at each end. */
  flows?: { from: number; to: number }[];
  /** It stands beside a fuel depot: filling up, full, or neither. */
  depot?: "filling" | "full" | "ready";
  /** kg in that depot and room for more, where it isn't bottomless. into: the tanks are being pumped into it. */
  depotHas?: Depot & { into: boolean };
  /** What drills, processors and so on are doing, by part index: kg/h as they are going, how hard (0..1), and a line about each thing. */
  works?: Record<
    number,
    { a: number; text: string[]; rates: Record<string, number> }
  >;
  /** What parts' modules keep (open or closed, ...), by part index. */
  mods?: Record<number, ModuleStates>;
  /** On the ground: m each leg is pressed in, by part index. */
  press?: Record<number, number>;
  /** What is left of the airframe's strength, once it has been hurt (absent: all of it). */
  strength?: number;
  /** Parts that don't work, by index; and whether any computer is left to run SAS. */
  broken: number[];
  computer: boolean;
  /** Each wheel, by part index: steered (rad, to the right), rolling (rad/s, forward), flat. Absent: none. */
  wheels?: Record<number, { turn: number; spin: number; flat: boolean }>;
  /** The controls drive it: m/s forward, how near it is to tipping over (0..1), backing up, and the parking brake. */
  drive?: { speed: number; tip: number; reverse: boolean; parked: boolean };
  /** What each plugin's sim half keeps in ctx.state. */
  plugins?: Record<string, Record<string, any>>;
  /** Where SAS is turning the nose (world, unit); null when it isn't pointing at anything. */
  aim: Vec3 | null;
  /** How far each wing's or fin's flap is turned, rad, in the order of the parts, and after those each airbrake (absent: none that turn). */
  fin?: number[];
  /** It has some: B swings them out. */ airbrakes?: boolean;
  /** On the winch's cable: the drum (turning with the planet) and how hard it pulls, in its own weights. 'ready': Space hooks it on. */
  cable?:
    | "ready"
    | {
        at: Vec3;
        pull: number;
        /** the hook, from r, its own axes */ hook: Vec3;
      };
  /** While 'ready': the cable lies hooked on. The drum and the hook, as above. */
  line?: { at: Vec3; hook: Vec3 };
  /** It is a plane: it has wings enough to fly on. rolls: it is on its wheels. stall: as near to stalling as 1. */
  plane?: { rolls: boolean; stall: number };
  /**
   * RCS (pods carry it), null without any. fire: thrust use 0..1 per axis this tick,
   * [pitch, roll, yaw, x, y, z] (signed; rotation in body rates, translation in body axes).
   */
  rcs: {
    on: boolean;
    frac: number;
    fire: [number, number, number, number, number, number];
  } | null;
}
