import { Undercarriage } from "./undercarriage";
import { Command } from "./command";
import { Meeting } from "./meeting";
import { Airflow } from "./airflow";
import { LaunchPad } from "./launchPad";
import { Engines } from "./engines";
import { Chutes } from "./chutes";
import { Wear } from "./wear";
import { Docked, GROUND_STEP } from "./docked";
import { Winch, CABLE_MOST } from "./winch";
import { Breathing } from "./breathing";
import { Rcs } from "./rcs";
import { ShipModules } from "./shipModules";
import { Pumps } from "./pumps";
import { Electric } from "./electric";
import { FinLoads, offAirflow } from "./tearing";
import { Alarms, type AlarmKind } from "./alarm";
import { damageOf } from "./damage";
import { Leaks } from "./leaks";
import { chuteNote } from "./padMistakes";
import { wentUp } from "./flung";
import { tick } from "./clock";
import { boilOff, shielded } from "./boiloff";
import { Haze } from "./haze";
import { SuitHeat } from "./suitHeat";
import { Unwell } from "./unwell";
import { jetsOf } from "./jets";
import { Bending } from "./bending";
import { ShipButtons } from "./buttonRuns";
import { landingLimits } from "./landingLimits";
import { takes } from "./difficulty";
import { mend } from "./verlet";
import { misalignTorque } from "./misalign";
import { orbiting } from "./orbiting";
import { groundAt } from "./groundAt";
import {
  BURN_WARP_MAX,
  burnAim,
  burnStep,
  burnWhy,
  fuelTime,
  burnRate,
  holdTorque,
  type TorqueHeld,
  type BurnView,
} from "./burnWarp";
import { cableClimb, flyLevel, wingsOf, type Level } from "./planeMode";
import { covered, inAir } from "../vessel/plane";
import { feels, turnedBy } from "./gusts";
import { toward } from "../vessel/engineAir";
import { carryOn, mended, trackOf } from "./idle";
import { G0, PHYSICS_WARP_MAX, warpFor } from "../config";
import {
  Compiled,
  attachedAt,
  burns,
  carriedOf,
  engineMdot,
  orient,
} from "../vessel/craft";
import { TankState } from "./tankState";
import { wontLight } from "../vessel/fuelCheck";
import { rcsKinds, useStore } from "./shipStore";
import { drawn, extraAt, restoredProp, savedKeys } from "../vessel/pools";
import { PartyCrew } from "./partyCrew";
import { restageInto } from "../vessel/staging";
import {
  BODIES,
  fateAt,
  Body,
  SELENE,
  TELLUS,
  bodyPos,
  mayChangeSoi,
  nextSoi,
  reframe,
  soiGuard,
  surfaceVelocity,
} from "./bodies";
import { elements, propagate } from "./kepler";
import { MassProps, massProps, thrustLoads } from "./massprops";
import { MAX_HEIGHT, groundHeight, groundUnder } from "../terrain/height";
import { AtSea } from "./atSea";
import {
  PAD,
  besidePad,
  siteById,
  named,
  placeName,
  standAt,
  startAt,
  startsAt,
  type Placed,
  type Spot,
} from "../terrain/sites";
import {
  Aimed,
  ControlInput,
  FlightMode,
  FlightSave,
  SimEvent,
  Snapshot,
  StartAt,
} from "./protocol";
import { fromOrbit, orbitPoint } from "../vessel/moor";
import { partDef } from "../vessel/catalog";
import { powerOf } from "../vessel/power";
import {
  DENTS,
  SAFE_SPEED,
  SAFE_SPEED_LEGS,
  SAFE_SPEED_TOUGH,
  SAFE_SPLASH,
  STRESS_LIMIT,
  T_AMBIENT,
  airHeat,
} from "./limits";
import {
  carriers,
  shareOut,
  turned,
  waveDrag,
  type Brake,
  type Surface,
} from "./aero";
import { Contact, outline, type Rigid } from "./contact";
import { GetUp, type Faller } from "./getUp";
import { massItems } from "./massItems";
import {
  launchAside,
  putAside,
  takeAside,
  type Aside,
} from "../vessel/standIn";
import { heldFrom, moreKg, savedHeld } from "./lockers";
import {
  conj,
  damping,
  levelRate,
  swingRate,
  turnRateTo,
  swungTo,
} from "./turning";
import { Crowd, radiusOf } from "./crowd";
import type { Hull } from "./hull";
import { BREAKS, comesOff, stillOn } from "./knock";
import { letOut, showJets, valvesOpen } from "./valves";
import { LEAK_PUSH, aboard, leakRate } from "./boom";
import { Driving } from "./driving";
import { HOLDS } from "./weather";
import { batteryLevel } from "./power";
import {
  launchModules,
  moduleStates,
  runAction,
  hasWork,
  tickModules,
} from "../modules";
import { strengthOf, tiresOf } from "../modules/tuning";
import { scorch, stepNear } from "./nearHole";
import { eatParts, Gone } from "./soak";
import { heatSkin } from "./skin";
import { Env, ModuleStates } from "../modules/types";
import { canBreak } from "../vessel/breaking";
import { factor, lockedBy, numberOr, wantedControls } from "./values";
import { takeValues } from "./valueMsg";
import { steer } from "./steering";
import {
  Quat,
  Vec3,
  add,
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qFromBasis,
  qmul,
  qNorm,
  qRotate,
  scale,
  sub,
} from "./vec";
import { VERSION } from "../world/migrate";
import { atBody, atWorld, qAtBody, qAtWorld, spinVec, turnedFor } from "./axis";
const SUBSTEP = 0.02; // s, max integration step
/** Hanging under open parachutes, high enough: as much faster as this, in the same steps. */
const CHUTE_WARP = 10;
const CHUTE_WARP_ABOVE = 300; // m over the ground
const CHUTE_WARP_BELOW = 40; // m/s: faster than this it isn't yet a quiet fall
const STEADY = 12; // 1/s: how hard SAS and the legs' dampers stop a ship from rocking, in the moment after a foot comes down
const STEADY_S = 1.5;
const SWING = 0.6; // rad/s: how fast a nozzle swivels
const TURN_RATE = 0.5; // rad/s, max commanded rotation rate
/** What can be broken: what breaks by itself, and in a collision an engine or a tank too. */
const breaks = (id: string) => {
  const d = partDef(id);
  return canBreak(d) || d.kind === "engine" || d.prop > 0;
};
const SAFE_TIRE = 8; // a wheel comes down on the ground
const BOUNCES = 8;
const MOST_BOUNCE = 6; // m/s: a survival pod bounces off what it hits faster than this, and no faster than that

/** Seconds over the limit before the airframe gives way: time to straighten up or throttle back. */
const STRESS_TIME = 1.0;
const BURN_GRACE = 8; // s over the heat limit, with nothing left to burn off, before the end itself goes
const TEAR_AFTER = 1; // s over the limit before the first thing gives way, and again after each

const SOI_CHUNK = 60; // s, rails step when an SOI change is possible
const FLOOR_CHUNK = 5; // s, rails step when the orbit dips below the rails floor
/**
 * The flight model for one vessel, using patched conics: only the body whose
 * sphere of influence (SOI) we're in pulls on us. Pure simulation: no DOM.
 * `r`/`v` are relative to `body`, inertial doubles; `r` is the bottom of the stack.
 *
 * What it carries has files of its own, each a piece made here with the fields it alone keeps: electric, pumps, shipModules,
 * rcs, breathing, winch, docked, wear, chutes, engines, launchPad, airflow, meeting, command, undercarriage.
 * Here are the state they share, the modes, the step, the forces and the save.
 *
 * The order of the methods in step() and advanceBy() is the physics, and the fields are what a save is made of:
 * read this before moving anything.
 *
 * FRAMES AND UNITS. SI everywhere, angles in rad.
 *   t           s of game time. Where the bodies are and how far each has turned follows from t alone (spin, nextSoi).
 *   body        The one body that pulls. r, v and q are in its frame, and switchBody() moves them to another's.
 *   r, v        m and m/s from the centre of `body`, in axes that don't turn with it (it spins about +Y). r is the
 *               bottom of the stack as it is staged now (bottomAt), not the centre of mass: rigid() gives that.
 *               So dropping a stage moves r up the nose (fireStage).
 *   q           [x, y, z, w]: from the craft's own axes to those of r. Craft +Y is the nose, +Z the belly.
 *   w           rad/s about the craft's own axes: x pitch, y roll, z yaw. rigid() turns it into the axes of r.
 *   pf, qpf     r and q in the frame that turns with the body. While 'landed' these are what is kept, and
 *               syncLanded() makes r, v, q from them and t: a ship at rest goes round with its planet at any warp
 *               and never creeps.
 *   epochR/V/T  While on 'rails': a state on the orbit and its time. Every later r, v is propagated from it, not from
 *               the step before, so no error builds up however long or fast it coasts. Whoever changes r or v by
 *               hand on rails calls setEpoch(). Docked, it is the shared orbit, and r stands dock.off from it.
 *   prop        kg in each pool. rcsProp: kg of monopropellant. stores: kg by resource. charge: Wh.
 *   tTop, tBot  K, the skin at the nose end and the tail end.
 *   thrustDv    m/s, in the axes of r: the sum of what engines, RCS and leaking tanks have pushed, all flight long.
 *   chuteT      Per parachute: t when it opened; NaN packed, -Infinity torn.
 *   pilot       The controls as the player set them. input: what is flown this tick, after a plugin's 'control'
 *               hook and after what the ship can't do is taken out (step).
 *
 * MODES (FlightMode), and where they change.
 *   'landed'     At rest on the ground, on water or on the pad: where it is isn't integrated, only kept. Any warp.
 *   'rails'      Coasting above body.railsFloor with nothing pushing: exact Kepler propagation. Any warp.
 *   'flight'     Everything else, integrated in small steps, at most PHYSICS_WARP_MAX times as fast. A ship that
 *                touches the ground but isn't at rest is in 'flight' too (`touched` is set, `grounded` is true).
 *   'destroyed'  Until reset() or restore(). Only someone outside still moves (aftermath).
 *
 *   landed -> flight     advanceBy: thrust or a module's push beats weight, or the wheels drive (pushesOff, setsOff,
 *                        modules.lifts), and the clamps are off; another ship disturbs it; setDown(). Also fireStage() (a stage dropped on the ground),
 *                        hit(), bumped(), hookOn(), and reset() for a plane, which starts on its wheels in 'flight'.
 *   flight -> landed     settle(): touching and all but still for 1 s. checkWater(): splashdown.
 *   flight -> rails      The end of advanceBy, once railsOk().
 *   rails -> flight      advanceBy: railsOk() fails (thrust, RCS translation, a module's push, a leaking tank, a ship near, too low),
 *                        or railsAdvance() stopped at the floor; coastDocked() there too. Also hit(), bumped().
 *   -> rails             moor(), reset('orbit' | 'moon').
 *   -> destroyed         press() (the ground, another ship), checkWater(), heat() (burned up, broke up), hit(),
 *                        struck().
 *
 * ONE TICK: tick(realDt) -> step(). In this order:
 *   1. tellHeld(): say why warp is held down. Destroyed: nothing more happens but to those outside.
 *   2. todo: what was asked since the last tick (the buttons'). Never in the middle of a step.
 *   3. dt = realDt x effWarp, then cut short at warpTarget, at what someone outside can take (crewReach) and at
 *      `limit`. No step goes past any of these, so warp can't skip them.
 *   4. input: the 'control' hook, then the control the ship has ('none', 'basic', 'full'), then holdStill() if docked.
 *   5. Part modules tick, then autoChutes() and spin(): all before the advance, which flies with what they switched.
 *   6. advance(dt). It may get less far than dt (a ship comes near, the orbit meets the floor), so everything after
 *      it goes by t - t0, the time really flown.
 *   7. pump, powerStep, fillUp: what is aboard. Then watch, bend, tearGrounded: what the ship went through. Then
 *      the crew outside.
 *   8. tick() says `stopped` last, so nothing said in the step talks over why warp ended.
 *
 * ONE ADVANCE: advance(dt) flies alone until another ship is near enough to matter (meets), then `engaged` for the
 * rest, in small steps. Each time it calls advanceBy(), which does one of:
 *   docked   coastDocked(): on along the shared orbit.
 *   landed   The hold and the pad's countdown, then t += dt and syncLanded(). If it lifts off instead, it goes on
 *            below as 'flight' in the same call.
 *   rails    railsAdvance(): along the orbit, in chunks where the floor or an SOI may be crossed, bisected to the
 *            crossing. Turning goes on only up to PHYSICS_WARP_MAX. If it can't stay on rails the mode changes
 *            and the call ends: what is left of dt is not flown.
 *   flight   Substeps of at most SUBSTEP, or GROUND_STEP near the ground or a ship. In each: nearGround() (the
 *            outline against the ground), updateHold (throttle), updateAttitude (w and q), integrate (forces, then
 *            RK4, or press() where something can be touched), heat, t += h, the SOI check, then settle() or
 *            checkWater(). Attitude comes before integrate, so the thrust of a step points where the nose has
 *            just been turned to. t moves after both, so the ground under a step is where it was at its start.
 *            After the last substep: back on rails if railsOk().
 */
export class Flight {
  t = 0;
  warp = 1;
  warpTarget: number | null = null;
  mode: FlightMode = "landed";
  body: Body = TELLUS;
  r: Vec3 = [0, 0, 0];
  v: Vec3 = [0, 0, 0];
  q: Quat = [0, 0, 0, 1];
  w: Vec3 = [0, 0, 0]; // body angular rate (x pitch, y roll, z yaw), rad/s
  stageIdx = 0; // stage events fired so far
  prop: number[] = []; // kg per pool
  readonly tanks = new TankState(); // and where in each pool: tank by tank (tankState.ts)
  thrustDv: Vec3 = [0, 0, 0];
  /** Landing legs deployed. They are parts of the "gear" group, which always moves as one, so any of them tells. */
  get gear() {
    return (
      this.gearParts.length > 0 &&
      !!this.mods.get(this.gearParts[0])?.deploy.open
    );
  }
  gearParts: number[] = [];
  hot = 0; // K the air is over a cold day, in air that does harm (hazard.ts)
  tTop = T_AMBIENT; // K, skin temperature of the nose end and the tail end
  tBot = T_AMBIENT;
  heatFlux = 0; // W/m², stagnation flux on the leading end (for effects)
  stress = 0; // aerodynamic side load q·sin α as a fraction of the airframe's limit
  private finLoads = new FinLoads();
  private overHeat = 0; // s with an end past its limit
  burnedAt = -Infinity;
  private overStress = 0; // s spent over the limit (a brief wobble is survivable)
  strength = 1; // airframe strength left after dents (scales the stress limit)
  lost = new Gone(); // parts torn off by debris hits
  broken = new Set<number>(); // parts that are there and don't work (src/vessel/breaking.ts)
  heatLead = 1; // +1 nose into the airflow, −1 tail first
  private heatWarned = false;
  /** Its parachutes: opened, by themselves too, how far they are out, cut (chutes.ts). */
  readonly chutes: Chutes = new Chutes(this);
  input: ControlInput = {
    pitch: 0,
    yaw: 0,
    roll: 0,
    throttle: 0,
    sas: "stability",
    targetDir: null,
    hold: null,
  };
  message = "";
  messageId = 0;
  /** Events since the last snapshot. */
  private events: SimEvent[] = [];
  rcsOn = false;
  rcsProp = 0;
  /** The RCS thrusters: what they can push, do push, and burn (rcs.ts). */
  readonly rcs: Rcs = new Rcs(this);
  fins: Surface[] = [];
  /** Those inside a fairing, by part: the segment whose going uncovers them. */
  housed = new Map<number, number>();
  held = new Map<number, number>();
  /** How far each wing's or fin's flap is turned, rad, in the order of `fins`; and what that adds, N, in its own axes. */
  private flapAt: number[] = [];
  brakes: Brake[] = [];
  private flapF: Vec3 = [0, 0, 0];
  /**
   * Pad launch sequence (pad starts only): the first Space runs a countdown instead of lighting
   * the engines at once. seq: s since it began (-1 idle); held: clamps still on.
   */
  pad: {
    seq: number;
    held: boolean;
    deluge: boolean;
    vent: boolean;
    armsAway: boolean;
    heat?: number;
  } | null = null;

  // Landed: position/attitude fixed in the rotating body frame.
  pf: Vec3 = [0, 0, 0];
  qpf: Quat = [0, 0, 0, 1];
  // On rails: exact Kepler propagation from this epoch.
  private epochR: Vec3 = [0, 0, 0];
  private epochV: Vec3 = [0, 0, 0];
  private epochT = 0;
  /** Docked to other ships: held still, coasting on the shared orbit, and what is handed over (docked.ts). */
  readonly docked: Docked = new Docked(this);

  /** Everyone aboard and outside. */
  crew!: PartyCrew;

  constructor(readonly def: Compiled) {
    this.reset("pad");
  }
  /** Who is in command: crew and computers, and what the crew has to do with the ship (command.ts). */
  readonly command: Command = new Command(this);

  // ---- Mods: the values and aims they set ---------------------------------------------------------
  /** Actions waiting for the next tick: never in the middle of a step. */
  todo: (() => void)[] = [];
  /** The pilot's own controls; `input` is what's used, after any mod's values and aims. */
  pilot: ControlInput = { ...this.input };
  /** A mod had the controls at the last tick. */
  private wasWanted = false;
  setInput(i: ControlInput) {
    this.getUp.told(i, this.input);
    this.pilot = this.unwell.answer(i, this.pilot);
    this.input = { ...this.pilot };
  }
  // ---- Electricity (power.ts) ---------------------------------------------------------------------

  /** The battery, what makes power and what uses it (electric.ts). */
  readonly power: Electric = new Electric(this);
  // Resources (src/vessel/resources.ts): what is aboard, and the parts that dig, make and use them.
  stores: Record<string, number> = {};
  /** Propellant and stores: pumped between tanks, filled from a depot or the water, loaded and thrown out (pumps.ts). */
  readonly pumps: Pumps = new Pumps(this);
  /** Go to stage event n: what was on the parts let go (stores, monopropellant) went with them. */
  private stageTo(n: number) {
    const [bins, cap] = [this.pumps.bins(), this.rcs.rcsCap()];
    this.stageIdx = n;
    this.tanks.touch();
    this.pumps.keepStores(bins);
    this.rcsProp *= this.rcs.rcsCap() / Math.max(cap, 1e-9); // (no room: nothing aboard)
  }
  // On the ground but not at rest (contact.ts): still 'flight', as everything it does there is physics.
  readonly contact = new Contact();
  // ---- Other ships (crowd.ts) ---------------------------------------------------------------------------------------
  readonly crowd = new Crowd((at, fuel) => this.crew.blast(at, fuel));
  /** The pieces of this ship, as the page drew them. */
  hulls: Hull[] = [];
  /** Meeting other ships: near enough to matter, touched, struck (meeting.ts). */
  readonly meeting: Meeting = new Meeting(this);
  private wentUp = false;
  splitAt = -Infinity;
  /** The ship has just been destroyed: what it had aboard goes up among the ships near it. */
  private goUp() {
    if (this.wentUp) return;
    this.wentUp = true;
    const at = this.rigid(this.massProps()).com;
    const fuel = aboard(this.def, this.stageIdx, this.prop) + this.rcsProp;
    this.crowd.blow(at, fuel);
    wentUp(this.crew, this, at, fuel);
    this.crowd.explode(this.body, this.t, null, null);
  }
  // ---- On the ground: touching it, on wheels, afloat (contact.ts, driving.ts) --------------------------------------

  private bent = -Infinity; // when the ground last dented it
  get grounded() {
    return (
      this.mode === "landed" ||
      (this.mode === "flight" && !!this.meeting.touched)
    );
  }
  /** Wheels and legs: driving, braking, standing on them, and folding them away (undercarriage.ts). */
  readonly wheels: Undercarriage = new Undercarriage(this);
  /** Its wheels are under it, not beside it as when it stands on its tail. */
  get upright() {
    const W = this.wheels.driving.wheels;
    return !!W && dot(qRotate(this.q, W.up), norm(this.r)) > 0.5;
  }
  /** It flies on wings: not much more than a tonne on each square metre of them. */
  get winged() {
    return this.wingArea > 0 && this.mass < 1000 * this.wingArea;
  }
  /** Of the wings still on it, m². */
  get wingArea() {
    return carriers(this.fins, (i) => this.fitted(i)).area;
  }
  get weight() {
    return (this.mass * this.body.mu) / dot(this.r, this.r);
  }
  private readonly getUp = new GetUp();
  private faller(): Faller {
    const W = this.wheels.driving.wheels;
    return {
      ground: this.grounded && !this.pad && !this.afloat(),
      top: W && (this.wheels.lies || this.wheels.rover) ? W.up : [0, 1, 0],
      rover: this.wheels.rover,
      flown: this.command.control === "full" && !this.crew.out.length,
      rigid: () => {
        const mp = this.massProps();
        return { b: this.rigid(mp), com: mp.com, holds: this.crowd.holds };
      },
    };
  }
  private setsOff() {
    const p = this.wheels.pedals();
    return (
      this.wheels.rover && p.manned && p.power && (p.gas > 0.005 || p.brake)
    );
  }
  private floats: { pf: Vec3; is: boolean } | null = null;
  /** On the water (atSea.ts). */
  readonly sea: AtSea = new AtSea(this);
  afloat() {
    if (this.mode !== "landed") return false;
    if (this.floats?.pf !== this.pf)
      this.floats = {
        pf: this.pf,
        is: groundAt(this.body, norm(this.pf)).water,
      };
    return this.floats.is;
  }
  /** What is only meant for the ground doesn't survive leaving it open. */
  private tearGrounded() {
    if (this.mode === "landed" || this.meeting.touched) return;
    const torn = [...this.mods]
      .filter(
        ([i, s]) =>
          s.deploy?.at > 0.02 &&
          this.fitted(i) &&
          partDef(this.def.parts[i].def).modules!.deploy?.grounded,
      )
      .map(([i]) => i);
    if (!torn.length) return;
    const bins = this.pumps.bins();
    for (const i of torn) this.lost.add(i);
    this.pumps.keepStores(bins);
    this.emit({ type: "tornOff", parts: torn });
    this.say(
      `${partDef(this.def.parts[torn[0]].def).name} torn off: fold it before you leave the ground`,
    );
  }
  // ---- Propellant from tank to tank ------------------------------------------------------------------

  // ---- Filling up at a fuel depot ----------------------------------------------------------------------

  // ---- Resources: by a water tower, thrown out, taken aboard, and the parts at work on them ------------------------

  // ---- Electricity, each step: what it holds, what is drawn, and powerStep (power.ts) ------------------------------

  // ---- Part modules (src/modules): their states, by part index ------------------------------------
  readonly mods = new Map<number, ModuleStates>();
  /** The parts' modules: what they are told, what they see of the ship, and what of it they hear (shipModules.ts). */
  readonly modules: ShipModules = new ShipModules(this);
  readonly buttons: ShipButtons = new ShipButtons(this);
  // ---- What modules are told (src/modules/env.ts): nothing is worked out until one reads it ------------
  /** The target, as the main thread last said (null: none). */
  target: Aimed | null = null;
  /** The way to the target from the ship, world axes. */
  towardTarget(): Vec3 | null {
    const at = this.targetAt();
    return at && sub(at, add(bodyPos(this.body, this.t), this.r));
  }
  targetAt(): Vec3 | null {
    const x = this.target;
    return !x
      ? null
      : "body" in x
        ? bodyPos(BODIES[x.body], this.t)
        : add(add(bodyPos(this.body, this.t), this.r), x.off);
  }
  // ---- The air and what engines give in it; rcsThrust, heatLimit and turnRate, which a plugin may change -----------

  /** The air at the ship and through its engines: pressure, intakes, spinning up, thrust (breathing.ts). */
  readonly breathing: Breathing = new Breathing(this);
  rcsThrust(part: number, F: number) {
    return (
      F *
      strengthOf(this.mods.get(part), "thrusters") *
      factor("rcsThrust", this.def.parts[part].def)
    );
  }
  private heatLimit(end: "top" | "bottom") {
    const h = (end === "top" ? this.def.heatTop : this.def.heatBot)[
      this.stageIdx
    ];
    return numberOr("heatLimit", h.limit, h.name);
  }
  private get turnRate() {
    return TURN_RATE * (1 + 0.08 * this.crew.hand) * factor("turnRate");
  }

  // ---- A new flight: reset() --------------------------------------------------------------------------------------
  // A fresh ship of this craft: on the pad or beside it, on its wheels, or in orbit. restore() calls it first and then
  // puts back what was saved, so a field that neither sets goes on from the flight before.
  /** site: the launch site's id (the first there is if it isn't there). spot: where there (spotsOf; absent: what suits the ship). */
  reset(start: StartAt, t = 0, site?: string, spot?: Spot) {
    this.wentUp = false;
    this.splitAt = -Infinity;
    this.saved = false;
    this.orbitCoast = 0;
    this.docked.dock = null;
    this.docked.parcels = undefined;
    this.t = t;
    this.power.behind = 0;
    this.limit = null;
    this.engines.engOff.clear();
    this.buttons.runs = [];
    this.engines.engMode = new Map();
    this.engines.used.clear();
    this.engines.auto.clear();
    this.engines.engLimit = new Map(
      this.engines.engs.flatMap((e) =>
        e.limit === undefined ? [] : [[e.part, e.limit] as [number, number]],
      ),
    );
    this.warp = 1;
    this.warpTarget = null;
    const at = siteById(site);
    this.body = BODIES[at.body];
    this.prop = this.def.pools.map((s) => s.cap);
    this.tanks.reset();
    this.chutes.chuteT = this.def.chutes.map(() => NaN);
    this.tTop = this.tBot = T_AMBIENT;
    this.heatFlux = 0;
    this.heatWarned = false;
    this.thrustDv = [0, 0, 0];
    this.w = [0, 0, 0];
    this.airflow.feltJolt = null;
    this.lost.clear();
    this.broken.clear();
    this.leaks.restore(undefined, 0);
    this.haze.restore(undefined);
    this.unwell.reset();
    this.alarms.reset();
    this.strength = 1;
    this.crew = new PartyCrew(this.command.crewShip());
    this.wheels.driving = new Driving(this.def.parts);
    this.wheels.driving.tuned = (i) => tiresOf(this.mods.get(i));
    this.input.throttle = this.pilot.throttle = 0;
    this.todo = [];
    this.mods.clear();
    this.aside = launchAside(this.def);
    this.modules.was = null;
    this.def.parts.forEach((p, i) => {
      const d = partDef(p.def);
      const s = moduleStates(d, p.mod);
      if (s) {
        launchModules(d, s);
        this.mods.set(i, s);
      }
    });
    this.gearParts = [...this.mods.keys()].filter(
      (i) => partDef(this.def.parts[i].def).modules!.deploy?.group === "gear",
    );
    if (this.gearParts.some((i) => !this.mods.get(i)!.deploy.open)) {
      for (const i of this.gearParts) {
        const g = this.mods.get(i)!.deploy;
        g.open = false;
        g.at = 0;
      }
    } // all as one, from the start
    this.joints.start();
    this.rcsOn = false;
    this.rcs.jets = jetsOf(this.def);
    this.wheels.lowest.key = "";
    this.level = null;
    this.breathing.spun.clear();
    this.breathing.choked.clear();
    this.breathing.intakes = this.def.parts.flatMap((p, i) =>
      partDef(p.def).intake ? [i] : [],
    );
    this.flapAt = [];
    this.flapF = [0, 0, 0];
    Object.assign(this, inAir(this.def));
    this.rcsProp = this.rcs.rcsCap();
    this.power.electric = this.def.parts.flatMap((p, i) => {
      const e = powerOf(partDef(p.def));
      return e ? [{ i, p: e }] : [];
    });
    this.pumps.binParts = this.def.parts.flatMap((p, i) => {
      const { holds } = partDef(p.def);
      return holds ? [{ i, holds }] : [];
    });
    this.power.workers = [...this.mods.keys()].filter((i) =>
      hasWork(partDef(this.def.parts[i].def)),
    );
    this.pumps.flows = [];
    this.rcs.rcsK = rcsKinds(this.def);
    this.rcs.rcsW = new Float64Array(this.rcs.rcsK.fuels.length);
    this.pumps.filling = this.pumps.depotNear = false;
    this.stores = this.pumps.binParts.length ? carriedOf(this.def) : {};
    this.pumps.packed = {};
    this.mpStage = -1; // the middle of mass is worked out again
    this.power.working = {};
    this.power.workUse = this.power.workMake = 0;
    this.power.dead = this.power.unpowered = this.power.flatSaid = false;
    this.power.powerLevel = 0;
    this.power.wheelWork = this.power.cellsNow = 0;
    this.rcs.rcsFire = [0, 0, 0, 0, 0, 0];
    this.winch.cable = null;
    this.meeting.touched = null;
    this.meeting.quiet = false;
    this.meeting.steady = 0;
    this.meeting.legsIn = {};
    this.bent = -Infinity;
    this.meeting.shaped = "";
    this.contact.leave();
    const sb = BODIES[at.body];
    // (the site's own directions turn with its world: the pad's, as seen from space at this time)
    const up = atWorld(sb, t, at.up);
    const north = atWorld(sb, t, at.north);
    const east = cross(north, up);
    if (start !== "pad") {
      // The booster already spent. With no place given, a circular orbit: 100 km over Tellus or 30 km over Selene.
      const B = start === "moon" ? SELENE : TELLUS;
      const r0 = B.radius + (start === "moon" ? 30_000 : 100_000);
      const there =
        typeof start === "object"
          ? start
          : {
              body: B.id,
              r: scale(up, r0),
              v: scale(east, Math.sqrt(B.mu / r0)),
            };
      this.body = BODIES[there.body];
      // Everything below the last stage that lights an engine is already spent.
      const lastIgn = this.engines.engs.reduce(
        (m, e) => Math.max(m, e.stage),
        -1,
      );
      this.stageTo(lastIgn + 1); // only what is still attached is aboard
      this.r = [...there.r];
      this.v = [...there.v];
      const ahead = norm(this.v);
      const down = scale(norm(this.r), -1);
      this.q = qFromBasis(cross(ahead, down), ahead, down); // nose prograde, screen-up = radial out
      this.mode = "rails";
      this.pad = null;
      if (typeof start === "object") this.openWings();
      this.power.charge = this.power.powerCap();
      this.setEpoch();
      this.say(`${this.def.name} in orbit around ${this.body.name}`);
      return;
    }
    this.stageIdx = 0;
    this.power.charge = this.power.powerCap();
    this.stand(...standAt(site, spot));
  }
  /** A ship that hasn't left yet, to another place at the site, as it is otherwise. */
  moveTo(site: string, spot: Spot) {
    if (this.mode === "destroyed" || this.wentUp || (this.pad?.seq ?? -1) >= 0)
      return;
    this.winch.cable = null;
    this.meeting.touched = null;
    this.w = [0, 0, 0];
    this.contact.leave();
    this.stand(...standAt(site, spot));
  }
  /** On the pad, on its wheels at the start of a runway, or beside the pad. */
  private stand(at: Placed, spot?: Spot) {
    const { up, north } = at;
    const strip = startsAt(at, spot);
    this.mode = "landed";
    this.sea.rest();
    const drives =
      !this.engines.engs.length && !!this.wheels.driving.wheels?.motor;
    if (this.wheels.lies && (strip || (!drives && spot !== PAD)))
      return this.standOnWheels(at, strip ?? at.strips[0]);
    if (drives || strip) {
      // Nothing to launch with: it stands on the level ground beside the pad, ready to drive. Or it is wanted on a runway.
      const { d, ahead: n } = startAt(at, strip, this.body.radius, [
        0,
        besidePad(at.pad),
      ]);
      this.pad = null;
      this.pf = scale(
        d,
        this.body.radius + groundHeight(this.body.id, d, this.body.radius),
      );
      this.qpf = qFromBasis(cross(d, n), d, n);
      this.syncLanded();
      // With its wheels folded away it is put down on whatever is lowest instead.
      if (
        this.wheels.driving.wheels?.list.some((w) => !this.wheels.open(w.part))
      )
        this.doubt = 1;
      this.say(
        `${this.def.name} ${placeName(strip)}${named(at)}${drives ? ": throttle up to drive, B to brake" : ". Space starts its engines."}`,
      );
      return;
    }
    this.pad = {
      seq: -1,
      held: true,
      deluge: false,
      vent: true,
      armsAway: false,
      heat: 0,
    };
    this.launch.holdT = 0;
    this.pf = scale(up, this.body.radius + at.deck);
    // Nose up, belly (+Z) north, +X west: pitch (W) tips the nose north and yaw (D) east, so seen
    // from the default camera (south of the pad, looking north) D starts the pitch-over to the east.
    this.qpf = qFromBasis(cross(up, north), up, north);
    this.syncLanded();
    this.say(
      `${this.def.name} on the pad${named(at)}. Space to start the launch sequence.`,
    );
  }

  /** Its solar panels already open: it was placed up there, and has been there a while. */
  private openWings() {
    for (const [i, s] of this.mods) {
      const d = partDef(this.def.parts[i].def);
      if (d.power?.source === "sun" && !d.modules!.deploy?.grounded && s.deploy)
        s.deploy = { ...s.deploy, open: true, at: 1 };
    }
  }

  /** On its wheels with its nose ahead: at the end of a runway, or with none, on the level ground beside the pad. */
  private standOnWheels(at: Placed, strip: ReturnType<typeof startsAt>) {
    const B = this.body;
    const W = this.wheels.driving.wheels!;
    const { d, ahead: fwd } = startAt(at, strip, B.radius, [
      -100,
      besidePad(at.pad),
    ]);
    if (this.gearParts.length && !this.gear)
      runAction(this.modules.acting(this.gearParts), "deploy", "toggle", true);
    for (const i of this.gearParts) {
      const g = this.mods.get(i)!.deploy;
      if (g.open) g.at = 1;
    }
    // Its wheels' up and forward onto the ground's.
    const own = qFromBasis(cross(W.fwd, W.up), W.fwd, W.up);
    const q = qmul(qFromBasis(cross(fwd, d), fwd, d), conj(own));
    const low = Math.min(
      ...W.list.map((w) => dot(sub(w.hub, scale(w.up, w.tire.radius)), W.up)),
    );
    const mid = scale(
      W.list.reduce<Vec3>((s, w) => add(s, w.hub), [0, 0, 0]),
      1 / W.list.length,
    );
    const foot = add(sub(mid, scale(W.up, dot(mid, W.up))), scale(W.up, low));
    const R = B.radius + groundHeight(B.id, d, B.radius) + 0.02;
    this.pad = null;
    this.pf = sub(
      scale(d, R),
      qRotate(q, [foot[0], foot[1] - this.bottomAt(this.stageIdx), foot[2]]),
    );
    this.qpf = q;
    this.syncLanded();
    this.mode = "flight";
    this.leaveRest();
    this.meeting.quiet = true; // it settles on its wheels
    const where = placeName(strip);
    this.say(
      `${this.def.name} ${where}${named(at)}. ${this.winch.glider && this.winch.winchNear() ? "Space: the winch pulls you up." : this.engines.engs.length ? "Space starts its engines, B brakes." : "It has no engine, and there is no winch here to pull it up."}`,
    );
  }
  // ---- The club's winch (terrain/winch.ts): a cable from under its belly to a drum at the far end ----

  /** The winch that tows a glider up: hooked on, pulling, let go (winch.ts). */
  readonly winch: Winch = new Winch(this);

  // ---- Restaging; say() and emit(), which everything here talks through; then engines and the throttle -------------
  /** New staging for the events not fired yet (the fired ones are the same). */
  restage(c: Compiled) {
    restageInto(this.def, c);
  }

  say(m: string) {
    this.message = m;
    this.messageId++;
  }
  emit(e: SimEvent) {
    this.events.push(e);
    this.modules.toModules(e);
  }

  attached(seg: number) {
    return attachedAt(this.def, seg, this.stageIdx);
  }
  /** The engines: which burn, how hard, their modes and limits, and the throttle that holds a height (engines.ts). */
  readonly engines: Engines = new Engines(this);
  // ---- Parachutes --------------------------------------------------------------------------------------------------
  // ---- Mass, blows from outside (hit), landing legs, nose and altitude ---------------------------------------------

  get mass() {
    let m =
      -this.rcs.monoUsed() +
      this.pumps.storesMass() +
      this.def.segments.reduce(
        (m, s, i) => m + (this.attached(i) ? s.dry + this.prop[i] : 0),
        0,
      ) +
      extraAt(this.def, this.prop, this.stageIdx) +
      moreKg(this.def, this.pumps.packed, (i) => this.fitted(i));
    for (const p of this.lost)
      if (this.attached(this.def.parts[p].seg))
        m -= partDef(this.def.parts[p].def).mass + (this.def.parts[p].kg ?? 0);
    return m;
  }
  /** Leaks and crushed tanks (leaks.ts), and the one rule for alarms: warp stops once for each (alarm.ts). */
  readonly leaks: Leaks = new Leaks(this);
  /** Gas about the ship, which fouls spacesuits (haze.ts). */
  readonly haze: Haze = new Haze(this);
  /** How hot each spacewalker is (suitHeat.ts). */
  readonly suitHeat: SuitHeat = new SuitHeat(this);
  /** What being unwell does to somebody (unwell.ts). */
  readonly unwell: Unwell = new Unwell(this);
  private readonly alarms = new Alarms();
  alarm(kind: AlarmKind, key: string, text: string) {
    return this.alarms.raise(this, kind, key, text);
  }
  clearAlarm(key: string) {
    this.alarms.clear(key);
  }
  /** What breaks, bends, burns off and comes off the ship (wear.ts). */
  readonly wear: Wear = new Wear(this);
  /** On the launch pad: the countdown, the clamps, lifting off, and heating the pad (launchPad.ts). */
  readonly launch: LaunchPad = new LaunchPad(this);
  /** Bottom of the stack (craft space) at stage k with the current gear state. */
  bottomAt(k: number) {
    return this.gear ? this.def.bottom[k] : this.def.bottomStowed[k];
  }

  /** The emergency brake for a tumble: no physics, the spin is simply gone. */
  stopSpin() {
    if (this.mode === "landed" || this.mode === "destroyed") return;
    this.w = [0, 0, 0];
    this.wPrev = [0, 0, 0];
    this.say("Rotation stopped");
  }
  get nose(): Vec3 {
    return qRotate(this.q, [0, 1, 0]);
  }
  get altitude() {
    return len(this.r) - this.body.radius;
  }
  // ---- Parts that are gone or broken -------------------------------------------------------------------------------
  fitted(i: number) {
    return this.attached(this.def.parts[i].seg) && !this.lost.has(i);
  }
  works(i: number) {
    return this.fitted(i) && !this.broken.has(i);
  }
  /** It is a sealed survival pod on its own: what that takes is in its part (PartDef.survival). */
  get survival() {
    return this.def.parts.length === 1
      ? partDef(this.def.parts[0].def).survival
      : undefined;
  }
  // ---- RCS, and the air on hull and wings --------------------------------------------------------------------------

  /** The air rushing past: gusts, how rough it is, its forces on wings and flaps (airflow.ts). */
  readonly airflow: Airflow = new Airflow(this);
  readonly inWind = (i: number) =>
    this.fitted(i) &&
    !covered(
      this,
      i,
      (seg) => this.attached(seg),
      (b) => (this.fitted(b) ? (this.mods.get(b)?.deploy?.at ?? 0) : 1),
    );
  toggleRcs() {
    if (!this.rcs.hasRcs) return this.say("No RCS on this vessel");
    if (!this.rcs.rcsCap() && this.rcs.rcsK.fuels.length < 2)
      return this.say("RCS has no monopropellant: add a tank");
    this.rcsOn = !this.rcsOn;
    this.say(
      this.rcsOn
        ? this.rcsProp > 0
          ? "RCS on"
          : "RCS on: no propellant"
        : "RCS off",
    );
    this.emit({ type: "rcs", on: this.rcsOn });
  }

  // ---- Thrust now, and time warp -----------------------------------------------------------------------------------
  get thrusting() {
    return this.engines.engs.some(
      (e) => this.engines.burning(e) && this.engines.throttleOf(e) > 0,
    );
  }
  thrustNow(): number {
    const pr = this.breathing.pressure;
    let F = 0;
    for (const e of this.engines.engs) {
      if (this.engines.burning(e))
        F += this.breathing.engineThrust(e, this.engines.throttleOf(e), pr);
    }
    return F;
  }

  get effWarp() {
    if (this.crew.busy || this.meeting.engaged)
      return Math.min(this.warp, PHYSICS_WARP_MAX);
    if (this.mode === "rails" || (this.mode === "landed" && !this.thrusting))
      return this.warp;
    return Math.min(this.warp, this.fast ? BURN_WARP_MAX : this.airWarp);
  }
  /** The most warp for what is flown in small steps and isn't a burn. */
  private get airWarp(): number {
    const c = this.chutes;
    if (this.mode !== "flight" || this.thrusting || !c.chuteArea())
      return PHYSICS_WARP_MAX;
    // (one still unfolding is where the pull changes)
    if (this.def.chutes.some((_, i) => c.chuteFrac(i) % 1))
      return PHYSICS_WARP_MAX;
    const d = norm(atBody(this.body, this.t, this.r));
    const above =
      this.altitude - groundHeight(this.body.id, d, this.body.radius);
    return above > CHUTE_WARP_ABOVE &&
      len(sub(this.v, surfaceVelocity(this.body, this.r))) < CHUTE_WARP_BELOW
      ? CHUTE_WARP
      : PHYSICS_WARP_MAX;
  }
  /** Burning faster than PHYSICS_WARP_MAX: far from air, ground and ships, held where it points (burnWarp.ts). Decided each tick. */
  private fast = false;
  /** What the burn check sees. */
  private burnView(): BurnView {
    return {
      body: this.body,
      r: this.r,
      v: this.v,
      altitude: this.altitude,
      air: this.breathing.air(),
      w: this.w,
      input: this.input,
      warp: this.warp,
      tied: this.holed.length
        ? "a tank is venting"
        : this.docked.dock ||
            this.winch.cable ||
            this.wheels.rover ||
            this.chutes.chuteArea() > 0
          ? "it is held to something"
          : null,
      fuel: () => fuelTime(this.draws()),
      holds: () => this.holding().why,
      ships: (s) => this.meeting.meets(s),
    };
  }
  /** Each burning engine's draw, kg/s, and what it has left to draw on, kg (by pool, or the ship's own stores). */
  private draws() {
    return this.engines.engs
      .filter((e) => this.engines.burning(e) && burns(e))
      .map((e) => ({
        flow: drawn(
          e,
          engineMdot(e) *
            this.engines.throttleOf(e) *
            this.breathing.share(e) *
            (e.air ? this.breathing.breath(e) : 1),
        ),
        have: e.ship
          ? [e.ship === "mono" ? this.rcsProp : (this.stores[e.ship] ?? 0)]
          : this.tanks.have(this.def, e, this.stageIdx),
      }));
  }
  /** Whether the ship's turning is held against the engines' own torque: why not (null: it is), and how hard wheels and RCS work. */
  private holding(): TorqueHeld {
    const com = this.massProps().com;
    return holdTorque(
      this.rcs.thrusters(false),
      com,
      scale(this.wheels.wheelsNow().wheel, 1 + 0.06 * this.crew.hand),
      (a, sign) => (this.rcs.rcsF > 0 ? this.rcs.rcsTorque(a, sign, com) : 0),
    );
  }
  /** Back to PHYSICS_WARP_MAX at once, for something that happens now (staging, a new sphere of influence). */
  private slow(why: string) {
    if (!this.fast) return;
    this.fast = false;
    this.warp = PHYSICS_WARP_MAX;
    this.say(`Time warp held at ${PHYSICS_WARP_MAX}×: ${why}`);
  }
  /** Burning at speed, the ship is only held (or slewed) where it points: the dynamics of turning don't survive long steps. */
  private slew(h: number) {
    const q0 = this.q;
    this.aim = burnAim(this.input, this.r, this.v);
    const held = this.holding(); // what wheels and RCS do to hold it
    this.power.wheelWork = held.work;
    this.rcs.rcsFire.fill(0);
    if (held.rcs > 0) this.rcs.rcsBurn(this.rcs.rcsF * 0.3 * held.rcs, h);
    this.w = [0, 0, 0];
    this.wPrev = [0, 0, 0];
    this.gimbalNow = [];
    this.flapF = [0, 0, 0];
    if (!this.aim) return;
    this.q = swungTo(q0, this.nose, this.aim, this.turnRate * h);
    this.swing(q0);
  }
  /** The vessel turned about its centre of mass, from q0; r is the bottom of the stack, so it swings. */
  private swing(q0: Quat) {
    const mp = this.massProps();
    const c: Vec3 = [
      mp.com[0],
      mp.com[1] - this.bottomAt(this.stageIdx),
      mp.com[2],
    ];
    this.r = add(this.r, sub(qRotate(q0, c), qRotate(this.q, c)));
  }

  /** Touching down or colliding ends time warp: at rest nothing caps it any more, so what was only asked for in the air would set in. */
  realTime() {
    this.warp = Math.min(this.warp, 1);
    this.warpTarget = null;
  }

  warpTo(t: number) {
    if (t <= this.t) return;
    this.warpTarget = t;
    this.warp = warpFor(t - this.t);
  }

  // ---- Staging, and the pad's controls -----------------------------------------------------------------------------
  stageNext() {
    if (this.mode === "destroyed") return;
    if (!this.command.piloted)
      return this.say("Nobody aboard to fly it: it needs crew or a probe core");
    // Pressed again as it starts to roll, it is the same press: the cable takes a moment to pull.
    if (
      this.winch.cable &&
      this.contact.touching &&
      this.t - this.winch.cable.t < 5
    )
      return this.say("On the cable: here it comes");
    if (this.winch.cable)
      return this.winch.letGo(
        "Off the cable. A and D turn: stay near the runway",
      );
    const winch =
      this.winch.glider && !this.engines.engineLit
        ? this.winch.winchNear()
        : null;
    if (winch) return this.winch.hookOn(winch);
    if (this.pad?.held) {
      if (this.pad.seq < 0) {
        this.pad.seq = 0;
        this.emit({ type: "countdown" });
        this.say("Launch sequence started: T−6 s");
      } else if (this.pad.seq < 6) this.say("Countdown in progress");
      else this.fireStage(); // still held after T−0: whatever was staged didn't light an engine
      return;
    }
    this.fireStage();
  }

  /** Fire the next stage now; on the pad this skips the launch sequence (the clamps still hold
   *  until thrust has beaten weight for a moment, and tear the tower arms free if still connected). */
  stageDirect() {
    if (this.mode === "destroyed") return;
    if (!this.command.piloted)
      return this.say("Nobody aboard to fly it: it needs crew or a probe core");
    this.fireStage();
  }

  fireStage() {
    const k = this.stageIdx;
    if (this.docked.dock)
      return this.say("Docked with another agency's ship: undock first");
    if (k >= this.def.nStages) return this.say("No stages left");
    if (this.wheels.rover) this.input.throttle = this.pilot.throttle = 0; // that was the gas
    const joint = this.def.joints.find(
      (j) => this.attached(j.seg) && this.def.segments[j.seg].detach === k,
    );
    if (joint)
      return this.say(
        `Undock ${joint.name} first: this stage would take it along`,
      );
    const aboard = this.crew.aboard.find(
      (c) => this.def.segments[this.def.parts[c.part].seg].detach === k,
    );
    if (aboard) {
      return this.say(
        this.def.joints.length
          ? "This stage would drop the crew: undock first"
          : `This stage would drop ${aboard.name}: move them to another cabin first`,
      );
    }
    const held = lockedBy("stage");
    if (held) return this.say(held);
    // Dropping parts can move the bottom of the stack up the nose. On the ground that leaves the
    // rest standing on nothing: it falls (staged in the wrong order, it lands on what it dropped).
    const onPad = this.mode === "landed" && !!this.pad;
    this.slow("staging");
    const rise = this.bottomAt(k + 1) - this.bottomAt(k);
    this.r = add(this.r, scale(this.nose, rise));
    if (this.mode === "landed" && this.def.detaches[k] && rise > 0.05) {
      this.mode = "flight";
      this.leaveRest();
      this.pad = null;
      this.say("Stage separated on the ground!");
    }
    const store = this.power.powerCap();
    this.stageTo(this.stageIdx + 1);
    if (store > 0) this.power.charge *= this.power.powerCap() / store;
    // A newly exposed end starts cool.
    if (this.def.heatTop[k + 1].id !== this.def.heatTop[k].id)
      this.tTop = T_AMBIENT;
    if (this.def.heatBot[k + 1].id !== this.def.heatBot[k].id)
      this.tBot = T_AMBIENT;
    let tangled = 0;
    this.def.chutes.forEach((c, i) => {
      if (
        c.stage === k &&
        attachedAt(this.def, c.seg, this.stageIdx) &&
        isNaN(this.chutes.chuteT[i])
      ) {
        // On the pad it can't fill: it lies in a heap (not fatal; repacked at rest, as any torn one).
        this.chutes.chuteT[i] = onPad ? -Infinity : this.t;
        tangled += +onPad;
      }
    });
    this.say(`Stage ${k + 1}: ${this.def.labels[k]}`);
    if (tangled) this.say(chuteNote(tangled, k + 1));
    this.emit({
      type: "stage",
      stage: k,
      label: this.def.labels[k],
      detaches: this.def.detaches[k],
    });
    if (this.engines.engs.some((e) => e.stage === k))
      this.emit({ type: "ignition", stage: k });
    if (
      this.engines.engs.some(
        (e) => e.stage === k && e.watts && !this.engines.fed(e),
      )
    ) {
      this.say("The electric engine has no power: it gives no thrust");
    }
    for (const m of wontLight(this.def, this.engines.engs, k)) this.say(m);
    if (this.mode === "rails") this.setEpoch();
  }

  // ---- One tick: step() (the order is in the class header) ---------------------------------------------------------
  /** The ship is gone but someone was outside: time goes on for them, and the wreck stays where it fell. */
  private aftermath(dt: number) {
    if (this.altitude < MAX_HEIGHT[this.body.id] + 1000) {
      this.r = turnedFor(this.body, this.r, this.t, this.t + dt);
      this.v = surfaceVelocity(this.body, this.r);
    } else
      ({ r: this.r, v: this.v } = propagate(this.r, this.v, dt, this.body.mu));
    this.t += dt;
    this.crew.step(dt);
    this.haze.step(dt);
    this.suitHeat.step(dt, false);
  }

  /** No step takes someone adrift outside past the edge of the air or down among the mountains, nor anyone's oxygen past a warning: warp stops there, as for the ship. */
  private crewReach(dt: number): number {
    const c = this.crew.reach(dt);
    if (!c) return dt;
    this.warp = 1;
    this.warpTarget = null;
    this.stopped = `${c.why}: time warp stopped`;
    return c.dt;
  }
  /** See ToSim 'limit'. */
  limit: { at: number; stop: boolean } | null = null;
  private limitSaid: object | null = null;
  stopped = ""; // said once the step is done, so nothing in it talks over this
  /** Say why, when only someone outside keeps the warp down. */
  private heldBy: string | null = null;
  private tellHeld() {
    const free =
      this.mode !== "flight" && !(this.mode === "landed" && this.thrusting);
    const burn =
      this.warp > PHYSICS_WARP_MAX &&
      this.mode === "flight" &&
      this.thrusting &&
      !this.crew.busy &&
      !this.meeting.engaged
        ? burnWhy(this.burnView())
        : undefined;
    this.fast = burn === null;
    const why =
      this.warp <= PHYSICS_WARP_MAX
        ? null
        : ((free ? this.crew.holds : null) ??
          (this.holed.length && this.mode === "flight"
            ? "a tank is venting"
            : null) ??
          burn ??
          null);
    if (why && why !== this.heldBy)
      this.say(`Time warp held at ${PHYSICS_WARP_MAX}×: ${why}`);
    this.heldBy = why;
  }

  tick(realDt: number) {
    this.step(realDt);
    if (this.stopped) {
      this.say(this.stopped);
      this.stopped = "";
    }
  }
  private step(realDt: number) {
    this.tellHeld();
    if (this.mode === "destroyed") {
      this.meeting.engaged = false;
      this.goUp();
      this.crowd.stop(this.t);
      if (this.crew.out.length)
        this.aftermath(this.crewReach(realDt * this.effWarp));
      return;
    }
    for (const act of this.todo.splice(0)) act();
    this.tellHeld(); // (again: staged, or told to do something, it may have changed)
    let dt = realDt * this.effWarp;
    let arrived = false;
    if (this.warpTarget !== null && this.t + dt >= this.warpTarget) {
      dt = Math.max(0, this.warpTarget - this.t);
      arrived = true;
    }
    const most = this.crewReach(stepNear(this, dt));
    if (most < dt) {
      dt = most;
      arrived = false;
    }
    const lim = this.limit;
    if (lim && this.t + dt >= lim.at) {
      dt = Math.max(0, lim.at - this.t);
      arrived = false;
      if (lim.stop) {
        this.limit = null;
        this.warp = Math.min(this.warp, 1);
        this.warpTarget = null;
      }
      if (this.limitSaid !== lim) {
        this.limitSaid = lim;
        this.emit({ type: "limit", at: lim.at });
      }
      if (!dt) return;
    }
    if (takeValues()) this.breathing.airAt = this.airflow.soundAt = NaN; // the air may be another now
    const late = this.unwell.due(); // an unwell pilot's stick arrives
    if (late) {
      this.pilot = { ...this.pilot, ...late };
      this.input = { ...this.input, ...late };
    }
    const wanted = steer(this, wantedControls()); // the values, then what a mod aims for
    if (wanted) this.input = { ...this.pilot, ...wanted };
    else if (this.wasWanted) this.input = { ...this.pilot }; // given back
    this.wasWanted = !!wanted;
    const control = this.command.control;
    if (control !== this.command.wasControl) {
      this.command.wasControl = control;
      this.input = { ...this.pilot };
    }
    if (control === "basic")
      this.input = {
        ...this.input,
        hold: null,
        sas: "off",
        tx: 0,
        ty: 0,
        tz: 0,
      };
    if (control === "full" && !this.command.computer)
      this.input = { ...this.input, hold: null, sas: "off" };
    if (control === "none") {
      this.input = {
        ...this.input,
        pitch: 0,
        yaw: 0,
        roll: 0,
        throttle: 0,
        hold: null,
        sas: "stability",
        tx: 0,
        ty: 0,
        tz: 0,
      };
    }
    if (this.docked.dock) this.docked.holdStill();
    this.buttons.tick(dt);
    this.joints.weigh();
    let ship: Env | null = null;
    for (const [i, s] of this.mods) {
      if (!this.wear.idleBroken(i) && this.fitted(i)) {
        tickModules(partDef(this.def.parts[i].def), s, dt, () =>
          this.modules.partEnv((ship ??= this.modules.shipEnv()), i, (sound) =>
            this.emit({ type: "partSound", part: i, sound }),
          ),
        );
      }
    }
    this.joints.move(dt);
    this.chutes.autoChutes();
    this.breathing.spin(dt);
    const t0 = this.t;
    const was = this.r;
    this.advance(dt);
    if (this.winch.cable && this.mode !== "flight") {
      this.winch.letGo(
        (this.mode as FlightMode) === "destroyed" ? "" : "The cable has let go",
      ); // down, or broken up
    }
    this.pumps.pump(this.t - t0);
    this.power.powerStep(t0);
    boilOff(this, this.t - t0);
    this.leaks.step(this.t - t0);
    this.leaks.overpressure(this.stress);
    scorch(this, was);
    this.power.behind = tick(
      this.power.behind,
      this.body,
      this.r,
      this.v,
      this.t - t0,
      (m) => this.say(m),
    );
    this.pumps.fillUp(this.t - t0);
    this.modules.watch();
    this.wear.bend();
    if (this.t > t0) this.tearGrounded(); // not before the first step has touched anything
    if (this.crew.abroad && this.t > t0) this.crew.step(this.t - t0);
    this.haze.step(this.t - t0);
    this.suitHeat.step(this.t - t0, true);
    if (arrived) {
      this.warpTarget = null;
      this.warp = 1;
    }
  }

  /** The orbit checkpoint: taken the first time the vessel is in a real orbit, and again round each body it reaches. (The others: src/main.ts.) */
  private saved = false;
  private orbitCoast = 0;
  private checkOrbit(dt: number) {
    if (this.saved || (this.mode !== "flight" && this.mode !== "rails")) return;
    // In orbit, engines quiet for a few seconds.
    const inOrbit =
      orbiting(this.body, this.r, this.v) && this.thrustNow() === 0;
    this.orbitCoast = inOrbit ? this.orbitCoast + dt : 0;
    if (this.orbitCoast < 3) return;
    this.saved = true;
    this.emit({ type: "checkpoint", save: this.save() });
  }
  // ---- Save and restore --------------------------------------------------------------------------------------------
  // A field that changes how the flight goes on has to be in save() and in restore(): test/world.test.ts flies a
  // restored copy beside the original and compares them.
  save(): FlightSave {
    return putAside(this.def, this.flownSave(), this.aside);
  }
  /** What the parts that are missing had (vessel/standIn.ts). */
  private aside: Aside | null = null;
  private flownSave(): FlightSave {
    return {
      ver: VERSION.flight,
      t: this.t,
      body: this.body.id,
      r: [...this.r],
      v: [...this.v],
      q: [...this.q] as Quat,
      stageIdx: this.stageIdx,
      prop: [...this.prop],
      ...this.tanks.save(this.def, this.prop),
      ...savedKeys(this.def),
      chuteT: [...this.chutes.chuteT],
      rcsOn: this.rcsOn,
      rcsProp: this.rcsProp,
      tTop: this.tTop,
      tBot: this.tBot,
      thrustDv: [...this.thrustDv],
      ...(this.airflow.feltJolt && { felt: this.airflow.feltJolt }),
      mods: this.modules.plainMods(),
      crew: this.crew.save(),
      mode: this.meeting.drifts ? "rails" : (this.mode as FlightSave["mode"]),
      ...(this.mode === "landed"
        ? {
            pf: [...this.pf] as Vec3,
            qpf: [...this.qpf] as Quat,
            gh: groundUnder(this.body.id, this.pf),
          }
        : {}),
      ...(this.grounded && Object.keys(this.meeting.legsIn).length
        ? { press: { ...this.meeting.legsIn } }
        : {}),
      w: [...this.w],
      strength: this.strength,
      lost: [...this.lost],
      ...this.lost.saved(),
      ...(this.buttons.runs.length && {
        runs: structuredClone(this.buttons.runs),
      }),
      engOff: [...this.engines.engOff],
      engLimit: [...this.engines.engLimit],
      ...(this.engines.engMode.size
        ? { engMode: [...this.engines.engMode] }
        : {}),
      ...(this.engines.used.size
        ? { engStarts: this.engines.saveStarts() }
        : {}),
      pad: this.pad && { ...this.pad },
      throttle: this.wheels.rover ? 0 : this.pilot.throttle,
      ...(this.wheels.driving.flat.size
        ? { flats: [...this.wheels.driving.flat] }
        : {}),
      ...(this.broken.size ? { broken: [...this.broken] } : {}),
      ...this.leaks.save(),
      ...this.haze.save(),
      ...(shielded(this) && { shield: true as const }),
      ...this.sea.saved(),
      sas: this.pilot.sas,
      orbited: this.saved,
      ...(this.power.behind && { behind: this.power.behind }),
      ...(this.power.unpowered
        ? {}
        : {
            power: {
              charge: this.power.charge,
              cap: this.power.powerCap(),
              dead: this.power.dead,
              load: this.power.powerLoad(
                true,
                this.power.dead
                  ? []
                  : this.power.workNow().list.map((x) => x.work),
              ),
            },
          }),
      ...(this.pumps.binParts.length ? { stores: { ...this.stores } } : {}),
      ...savedHeld(this.pumps.packed),
      ...(this.docked.dock ? { dock: structuredClone(this.docked.dock) } : {}),
      ...(this.docked.parcels
        ? { parcels: structuredClone(this.docked.parcels) }
        : {}),
    };
  }
  /**
   * Ahead to time t at once, as far as nobody needs to be asked: its path is known while it coasts or stands.
   * False: not now.
   */
  skipTo(t: number): boolean {
    if (
      (this.mode !== "rails" &&
        this.mode !== "landed" &&
        !this.meeting.drifts) ||
      (this.pad && this.pad.seq >= 0) ||
      this.sea.fresh ||
      (this.meeting.engaged && !this.meeting.drifts) ||
      this.crowd.busy ||
      this.crowd.touching
    ) {
      return false;
    }
    const to = Math.min(t, this.limit?.at ?? Infinity);
    if (to <= this.t) return false;
    this.sea.rest();
    const s = this.save();
    const track = s.mode === "rails" ? trackOf(s) : null;
    if (track && to >= (track.stop ?? track.until)) return false;
    const { limit, message, messageId, warp, doubt } = this;
    this.restore(carryOn(s, track, to), "");
    this.limit = limit;
    this.message = message;
    this.messageId = messageId;
    this.warp = warp;
    this.doubt = doubt;
    return true;
  }
  /** Back to a saved moment: a fresh Flight of the same craft, carrying on as if it had never stopped. */
  restore(saved: FlightSave, say: string) {
    const s = mended(saved);
    this.reset("pad", s.t);
    this.body = BODIES[s.body] ?? TELLUS;
    this.r = [...s.r];
    this.v = [...s.v];
    this.q = [...s.q] as Quat;
    this.w = [0, 0, 0];
    // Saved by position in the craft. A part that has changed since then may have a tank or chute more or less: full, or packed.
    const { pools, chutes, nStages, parts } = this.def;
    this.stageIdx = Math.min(s.stageIdx, nStages);
    this.prop = restoredProp(pools, s);
    this.tanks.restore(this.def, this.prop, s.tank);
    this.chutes.chuteT = chutes.map((_, i) => s.chuteT[i] ?? NaN);
    this.rcsOn = s.rcsOn;
    this.rcsProp = s.rcsProp;
    this.tTop = s.tTop;
    this.tBot = s.tBot;
    this.thrustDv = [...s.thrustDv];
    if (s.crew) this.crew.restore(s.crew);
    for (const i of this.mods.keys())
      this.mods.set(
        i,
        moduleStates(partDef(this.def.parts[i].def), s.mods?.[i])!,
      );
    this.w = [...s.w];
    this.wPrev = [...s.w];
    this.airflow.feltJolt = s.felt ? [...s.felt] : null;
    this.strength = s.strength;
    this.power.behind = s.behind ?? 0;
    this.lost = new Gone(
      s.lost.filter((i) => i < parts.length),
      s.eaten?.filter(([i]) => i < parts.length),
    );
    this.buttons.restore(s.runs, parts.length);
    this.engines.engOff = new Set(s.engOff.filter((i) => i < parts.length));
    this.engines.engLimit = new Map(
      s.engLimit.filter(([i]) => i < parts.length),
    );
    this.engines.engMode = new Map(
      (s.engMode ?? []).filter(([i]) => i < parts.length),
    );
    this.engines.restoreStarts(s.engStarts, parts.length);
    this.input.throttle = this.pilot.throttle = s.throttle;
    this.input.sas = this.pilot.sas = s.sas;
    this.pad = s.pad && { ...s.pad };
    this.joints.start();
    this.mode = s.mode;
    this.meeting.quiet = s.mode === "flight";
    this.meeting.legsIn = { ...s.press };
    for (const i of s.flats ?? [])
      if (i < parts.length) this.wheels.driving.flat.add(i);
    this.broken = new Set(
      (s.broken ?? []).filter((i) => i < parts.length && breaks(parts[i].def)),
    );
    this.leaks.restore(s.leaks, parts.length);
    this.alarms.reset();
    for (const i of s.leaks?.fuel ?? [])
      this.alarms.known("leak", `leak:fuel:${i[0]}`, this.leaks.named(i[0]));
    if (s.leaks?.cabin) this.alarms.known("air", "leak:cabin", "Cabin leak");
    this.haze.restore(s);
    for (const [key, text] of this.suitHeat.restore())
      this.alarms.known("heat", key, text);
    this.saved = s.orbited;
    if (s.mode === "landed") {
      this.pf = [...s.pf!];
      this.qpf = [...s.qpf!] as Quat;
      this.sea.load(s);
      this.syncLanded();
    }
    this.docked.dock = s.dock ? structuredClone(s.dock) : null;
    this.docked.parcels = structuredClone(s.parcels);
    this.setEpoch();
    this.stores = { ...s.stores };
    this.pumps.packed = heldFrom(s.inv, this.def);
    this.mpStage = -1;
    this.power.unpowered = !s.power && !s.pad?.held;
    this.power.charge = s.power?.charge ?? this.power.powerCap();
    this.power.dead = !!s.power?.dead;
    this.power.powerLevel = batteryLevel(1, 0, this.power.dead); // the next step works out the rest
    this.command.wasControl = this.command.control;
    for (const e of this.engines.engs) {
      if (
        this.engines.litOn(e) &&
        this.engines.fed(e) &&
        (!e.air || this.breathing.breath(e) > 0)
      )
        this.breathing.spun.set(e.part, this.engines.asked(e)); // it was running: no waiting for it
    }
    this.takeAside(s);
    this.doubt = 0;
    if (say) this.say(say);
  }
  /** Set what the missing parts had aside, and fly without it. */
  private takeAside(s: FlightSave) {
    const rcs = this.rcs.rcsCap();
    const power = this.power.powerCap();
    const bins = this.pumps.bins();
    this.aside = takeAside(this.def, s, { rcs, power, bins });
    if (!this.aside) return;
    this.prop = this.prop.map((kg, j) => Math.min(kg, this.def.pools[j].cap));
    this.tanks.touch();
    this.rcsProp = Math.min(this.rcsProp, rcs);
    this.power.charge = Math.min(this.power.charge, power);
    for (const [id, kg] of Object.entries(this.aside.stores ?? {}))
      this.stores[id] -= kg;
  }
  /**
   * Just loaded, and at rest: it may have been saved with nothing under it (its ground or its parts have changed since),
   * and then is set down on the ground. Looked at some ticks from now, once what else it may stand on is here and known.
   */
  mayHang() {
    if (this.mode === "landed") this.doubt = 300;
  }
  private doubt = 0;
  /** The points it can touch the ground with, as its gear and folding wheels are now. */
  private outline() {
    return outline(
      this.def,
      this.stageIdx,
      this.gear,
      (i) => this.fitted(i),
      this.wheels.open,
    );
  }
  private setDown() {
    const mp = this.massProps();
    this.contact.shape(this.outline(), mp.com);
    this.meeting.shaped = "";
    this.contact.look(
      this.body,
      this.t,
      this.meeting.me(mp, this.rigid(mp), true),
      mp.com,
    );
    const gap = this.contact.clear;
    const com = this.rigid(mp).com;
    const held = !!this.crowd.solidAt(
      com,
      this.contact.reach + 0.5,
      this.body.id,
      this.t,
    ); // another ship or a relic, which it may stand on
    this.contact.leave();
    if (!(gap > 0.15 && gap < Infinity) || held) return;
    this.pf = scale(this.pf, 1 - (gap - 0.05) / len(this.pf));
    this.syncLanded();
    this.mode = "flight";
    this.leaveRest();
    this.meeting.quiet = true; // it finds its feet
  }

  // ---- One advance: which mode flies dt, and when the mode changes -------------------------------------------------
  /** On by dt: alone as far as that goes, with the others from where one comes within reach. */
  private advance(dt: number) {
    this.meeting.engaged = false;
    // Debris never holds warp back: past what is stepped, loose pieces are pictures.
    if (this.warp > PHYSICS_WARP_MAX && this.crowd.loose.count)
      this.crowd.loose.hurry();
    const free = this.meeting.meets(dt);
    if (free > 1e-3) this.advanceBy(Math.min(free, dt));
    if (free >= dt || this.mode === "destroyed") return;
    this.meeting.engaged = true;
    if (this.warp > PHYSICS_WARP_MAX || this.warpTarget !== null) {
      this.warp = 1;
      this.warpTarget = null;
      this.stopped = "Another ship is close: time warp stopped";
    }
    this.advanceBy(Math.min(dt - Math.max(0, free), PHYSICS_WARP_MAX / 10));
  }
  private advanceBy(dt: number) {
    this.checkOrbit(dt);
    eatParts(this, dt);
    if (this.docked.dock) return this.docked.coastDocked(dt);
    if (this.meeting.engaged && this.mode === "rails") {
      this.mode = "flight";
      this.meeting.quiet = true;
    }
    if (this.meeting.engaged && this.mode === "landed" && !this.pad?.held) {
      const mp = this.massProps();
      const me = this.meeting.me(mp, this.rigid(mp), true);
      this.contact.shape(this.outline(), mp.com);
      this.meeting.shaped = "";
      this.contact.look(this.body, this.t, me, mp.com);
      if (
        this.crowd.disturbs(
          this.body.id,
          this.t,
          dt,
          me,
          this.contact.clear > 0.3 && !this.afloat(),
        )
      ) {
        this.mode = "flight";
        this.leaveRest();
        this.meeting.quiet = true;
      }
      this.contact.leave();
    }
    if (
      this.doubt > 0 &&
      this.mode === "landed" &&
      !--this.doubt &&
      !this.pad &&
      !this.afloat()
    )
      this.setDown();
    if (this.mode === "landed") {
      this.engines.updateHold(dt);
      if (this.pad) this.launch.padSequence(dt);
      if (
        (this.launch.pushesOff() ||
          this.setsOff() ||
          this.modules.lifts() ||
          (!this.pad && this.wheels.moving) ||
          this.getUp.wakes(this, () => this.faller())) &&
        !this.pad?.held
      ) {
        this.mode = "flight";
        this.leaveRest();
        this.meeting.quiet = !this.launch.pushesOff();
        if (this.launch.liftoffAccel() > 0 || this.modules.lifts()) {
          this.say("Liftoff!");
          this.emit({ type: "liftoff" });
        }
        this.pad = null;
        this.clearAlarm("heat:pad");
      } else {
        this.t += dt;
        this.sea.step(dt);
        this.syncLanded();
        this.wheels.driving.standing(dt, this.wheels.pedals().steer);
        this.flapAt = this.airflow.setFlaps(dt);
        this.heatStep(dt, 0);
        this.launch.padHeating(dt);
        if (this.meeting.engaged) this.docked.others(dt);
        return;
      }
    }

    if (this.mode === "rails") {
      this.engines.updateHold(dt);
      this.heatStep(dt, 0);
      if (this.railsOk() && this.railsAdvance(dt)) {
        if (this.effWarp <= PHYSICS_WARP_MAX) this.updateAttitude(dt);
        return;
      }
      this.mode = "flight";
      return;
    }

    // Powered / atmospheric / low flight: RK4 with fixed substeps.
    for (let left = dt; left > 1e-9 && this.mode === "flight";) {
      const near = this.nearGround();
      const most =
        near || this.meeting.engaged
          ? GROUND_STEP
          : this.fast
            ? burnStep(this.effWarp)
            : SUBSTEP;
      let h = left / Math.max(1, Math.ceil(left / most - 1e-6));
      if (this.meeting.engaged) {
        const mp = this.massProps();
        h = this.crowd.limit(
          h,
          this.meeting.me(mp, this.rigid(mp), false),
          this.body.id,
          this.t,
        );
      }
      left -= h;
      this.engines.updateHold(h);
      this.airflow.blow();
      this.airflow.feltJolt = feels(
        this.airflow.feltJolt,
        this.airflow.jolt,
        h,
      );
      if (this.fast && !near) this.slew(h);
      else this.updateAttitude(h, near);
      if (this.crowd.domes.list.length) this.domed(h);
      this.integrate(h, near);
      if ((near || this.meeting.engaged) && this.mode !== "flight") return;
      this.heat(h);
      this.t += h;
      const nb = nextSoi(this.body, this.t, this.r);
      if (nb) this.switchBody(nb);
      if (near) this.settle(h);
      else this.checkWater();
      if (!this.meeting.engaged) {
        this.crowd.touching = false;
        this.crowd.holds = [];
      }
    }
    if (this.mode === "flight" && this.railsOk()) {
      this.mode = "rails";
      this.setEpoch();
    }
  }

  /** Held off by the shield over another agency's base. */
  private domed(h: number) {
    const mp = this.massProps();
    const b = this.rigid(mp);
    const radius = radiusOf(
      this.hulls,
      mp.com,
      stillOn(this.def, this.stageIdx, this.lost),
    );
    const met = this.crowd.domes.meet(
      this.body,
      this.t,
      h,
      b.com,
      radius,
      this.v,
    );
    this.v = met.v;
    this.crowd.bounced += met.thrown;
  }
  // ---- Docked to another agency's ship (vessel/moor.ts) --------------------------------------------------------

  // ---- Handed over between the two (src/vessel/cargo.ts) -----------------------------------------------------------

  // ---- Docked, each step: nobody steers, and it coasts on the shared orbit -----------------------------------------

  // ---- At rest with another ship near ------------------------------------------------------------------------------

  // ---- On rails: along the orbit, to the next body, back to physics at the floor -----------------------------------
  /** Move r/v into the frame of the body whose SOI we just crossed into. */
  private switchBody(to: Body) {
    ({ r: this.r, v: this.v } = reframe(this.body, to, this.t, this.r, this.v));
    this.body = to;
    this.slow("new sphere of influence");
    this.saved = false;
    this.orbitCoast = 0;
    this.say(`Entering ${this.body.name}'s sphere of influence`);
    this.emit({ type: "soi", body: this.body.id });
  }

  /**
   * Advance along the Kepler orbit. When the orbit can dip below the rails floor
   * (atmosphere or low terrain) or cross an SOI boundary, step in chunks and
   * bisect to the exact crossing, so high warp never skips past an event.
   * Returns false if it stopped at the floor (physics takes over).
   */
  railsAdvance(dt: number): boolean {
    const end = this.t + dt;
    while (this.t < end) {
      const B = this.body;
      const mu = B.mu;
      const at = (time: number) =>
        propagate(this.epochR, this.epochV, time - this.epochT, mu);
      const el = elements(this.epochR, this.epochV, mu);
      const floorR = B.radius + B.railsFloor;
      const dips = el.periapsis < floorR;
      const soi = mayChangeSoi(B, el.periapsis, el.apoapsis);
      let chunk = end - this.t;
      if (dips) chunk = FLOOR_CHUNK;
      else if (soi) {
        // Skip ahead while clear of every SOI boundary; sample finely inside a band (see soiGuard).
        const vmax = Math.sqrt(
          mu * Math.max(0, 2 / Math.max(el.periapsis, 1) - 1 / el.a),
        );
        const g = soiGuard(B, this.r, len(this.v), vmax);
        chunk = g.inBand
          ? Math.max(0.5, Math.min(SOI_CHUNK, g.step))
          : Math.max(1, g.safe * 0.9);
      }
      const t1 = Math.min(end, this.t + chunk);
      const s1 = at(t1);
      const put = (x: { r: Vec3; v: Vec3 }) => {
        this.r = fromOrbit(x.r, this.docked.dock ?? undefined);
        this.v = x.v;
      };

      const bisect = (hit: (time: number) => boolean) => {
        let lo = this.t;
        let hi = t1;
        for (let i = 0; i < 50 && hi - lo > 1e-4; i++) {
          const mid = (lo + hi) / 2;
          if (hit(mid)) hi = mid;
          else lo = mid;
        }
        this.t = hi;
        put(at(hi));
      };

      if (dips && len(s1.r) <= floorR) {
        bisect((time) => len(at(time).r) <= floorR);
        if (this.warp > PHYSICS_WARP_MAX || this.warpTarget !== null) {
          this.warp = 1;
          this.warpTarget = null;
          this.say(
            B.atmosphere
              ? "Entering atmosphere: time warp stopped"
              : "Approaching surface: time warp stopped",
          );
        }
        return false;
      }
      if (soi && nextSoi(B, t1, s1.r)) {
        bisect((time) => nextSoi(B, time, at(time).r) !== null);
        const to = nextSoi(
          B,
          this.t,
          orbitPoint(this.r, this.docked.dock ?? undefined),
        );
        if (to) this.switchBody(to);
        this.setEpoch();
        continue;
      }
      this.t = t1;
      put(s1);
    }
    return true;
  }

  private railsOk() {
    return (
      this.altitude > this.body.railsFloor &&
      !this.thrusting &&
      !this.rcs.rcsTranslating &&
      !this.modules.pushes() &&
      !this.meeting.engaged &&
      !this.holed.length
    );
  }
  /**
   * Another page runs this ship, and this one runs ahead of it (src/online/rideAlong.ts): moved by part of how far it is
   * off that one: dr m, dv m/s, the turn R about the world's axes, dw rad/s in its own. Never on the ground or docked (worker.ts).
   */
  nudge(dr: Vec3, dv: Vec3, R: Quat, dw: Vec3) {
    this.r = add(this.r, dr);
    this.v = add(this.v, dv);
    this.q = qNorm(qmul(R, this.q));
    this.w = add(this.w, dw);
    this.setEpoch(); // (on rails it goes on from there; otherwise it isn't used)
  }
  setEpoch() {
    this.epochR = [...orbitPoint(this.r, this.docked.dock ?? undefined)];
    this.epochV = [...this.v];
    this.epochT = this.t;
  }
  // ---- Landed: the pad's countdown, leaving the ground, and r, v, q from pf, qpf -----------------------------------

  syncLanded() {
    this.r = this.breathing.worldOf(this.pf);
    this.v = surfaceVelocity(this.body, this.r);
    this.v = add(this.v, this.breathing.worldOf(this.sea.sway()));
    this.q = qmul(qAtWorld(this.body, this.t), this.qpf);
    this.w = [0, 0, 0];
  }
  // ---- In flight: gravity and drag, parachutes, leaks, and one integration step ------------------------------------
  private accel(r: Vec3, v: Vec3, mass: number, thrust: Vec3): Vec3 {
    const B = this.body;
    const r2 = dot(r, r);
    const rm = Math.sqrt(r2);
    let a = scale(r, -B.mu / (r2 * rm));
    const rho = this.breathing.air(rm - B.radius);
    if (rho > 0) {
      const still = this.airflow.throughAir(r, v);
      const vrel = this.airflow.gust ? sub(still, this.airflow.gust.v) : still;
      const s = len(vrel);
      const k = this.stageIdx;
      const chutes = this.chutes.chuteArea();
      const all = this.def.cd[k] * this.def.area[k] * factor("drag") + chutes;
      // side on it isn't its end that meets the air: that part is in airLoads
      const on = s > 1 && !this.wheels.rover ? dot(this.nose, vrel) / s : 1;
      const end = Math.max(on, -on * this.def.back[k]);
      const cdA =
        Math.min(all, chutes) +
        Math.max(0, all - chutes) *
          waveDrag(s / this.airflow.sound(), this.def.wave[k]) *
          end;
      a = add(a, scale(vrel, (-0.5 * rho * s * cdA) / mass));
    }
    return add(a, scale(thrust, 1 / mass));
  }

  /** Snapshot.faults, cabin and leaking from the leaks, the haze and its fumes, and the alarms. */
  private leakView() {
    const faults = [...this.leaks.faults(), ...this.haze.faults()];
    const cabin = this.leaks.cabinAir();
    return {
      ...(faults.length ? { faults } : {}),
      ...(cabin ? { cabin } : {}),
      ...this.leaks.view(),
      ...this.haze.view(),
      ...this.unwell.view(),
      ...this.alarms.snap(),
    };
  }
  /** Tanks with a hole in them and something still to come out of it. */
  private get holed() {
    return [...this.broken].filter(
      (i) =>
        this.fitted(i) &&
        partDef(this.def.parts[i].def).prop > 0 &&
        this.prop[this.def.parts[i].pool] > 0,
    );
  }
  private hissed = 0;
  /** h s of what comes out of them: the propellant goes, the ship is pushed and turned. The push, world axes, N. */
  private vent(h: number): Vec3 {
    let F: Vec3 = [0, 0, 0];
    const holes = this.holed;
    const valves = valvesOpen(
      this.def,
      this.prop,
      this.broken,
      this.mods,
      this.input,
      this.rcsOn,
      this.power.dead,
      (i: number) => this.fitted(i),
    );
    if (holes.length + valves.length === 0) return F;
    const mp = this.massProps();
    const gone = letOut(valves, this.def, this.prop, mp.com, mp.I, this.w, h);
    F = add(F, qRotate(this.q, gone.push));
    this.w = gone.w;
    for (const i of holes) {
      const p = this.def.parts[i];
      const d = partDef(p.def);
      const rate = leakRate(d.prop);
      const a = i * 2.4;
      this.prop[p.pool] = Math.max(0, this.prop[p.pool] - rate * h);
      const out = orient(p, [Math.cos(a), 0, Math.sin(a)]);
      const at = add(
        add(p.pos, orient(p, [0, d.h / 2, 0])),
        scale(out, Math.max(d.rTop, d.rBot)),
      );
      const push = scale(out, -rate * LEAK_PUSH);
      const turn = cross(sub(at, mp.com), push);
      F = add(F, qRotate(this.q, push));
      this.w = [
        this.w[0] + (turn[0] / mp.I[0]) * h,
        this.w[1] + (turn[1] / mp.I[1]) * h,
        this.w[2] + (turn[2] / mp.I[2]) * h,
      ];
      if (this.t - this.hissed > 0.08) {
        this.crowd.vented(
          add(this.rigid(mp).com, qRotate(this.q, sub(at, mp.com))),
          qRotate(this.q, out),
        );
      }
    }
    if (this.t - this.hissed > 0.08) {
      this.hissed = this.t;
      showJets(this.crowd, gone.jets, this.rigid(mp).com, mp.com, this.q);
    }
    return F;
  }
  private integrate(h: number, near = false) {
    const mass = this.mass;
    let thrust = this.thrustForce();
    // RCS translation: body-axis thrust from the pods, burning monopropellant.
    const F = this.rcs.rcsTranslating ? this.rcs.rcsF : 0;
    if (F > 0) {
      const i = this.input;
      const t = ([i.tx ?? 0, i.ty ?? 0, i.tz ?? 0] as Vec3).map((x, a) =>
        x ? x * this.rcs.rcsPush(a, Math.sign(x)) : 0,
      ) as Vec3;
      thrust = add(thrust, qRotate(this.q, t));
      this.rcs.rcsBurn(Math.abs(t[0]) + Math.abs(t[1]) + Math.abs(t[2]), h);
    }
    thrust = add(thrust, this.vent(h));
    const felt = thrust;
    const { r: r0, v: v0 } = this;
    const fins = this.airflow.airOn(this.massProps().com);
    if (fins) {
      // held for the whole step, so on something very light it can't do more than stop it
      fins.F = add(fins.F, this.flapF);
      if (this.airflow.jolt) fins.F = add(fins.F, this.airflow.jolt.F);
      this.airflow.airF = fins.F;
      const most =
        (0.5 *
          mass *
          len(sub(this.airflow.overAir(), this.airflow.gust?.v ?? [0, 0, 0]))) /
        h;
      const F = len(fins.F);
      thrust = add(
        thrust,
        qRotate(this.q, F > most ? scale(fins.F, most / F) : fins.F),
      );
    }
    if (this.winch.cable) thrust = add(thrust, this.winch.cableForce());
    const pushed = this.modules.pushes();
    if (pushed) thrust = add(thrust, qRotate(this.q, pushed.F));
    const dm = this.fast ? burnRate(this.draws()) : 0; // the mass it burns, kg/s: thrust per kg grows through a long step
    if (near || this.meeting.engaged) {
      if (!this.press(h, mass, thrust, near)) return;
    } else {
      const { r, v } = this;
      const k1v = this.accel(r, v, mass, thrust);
      const k1r = v;
      const r2 = add(r, scale(k1r, h / 2));
      const v2 = add(v, scale(k1v, h / 2));
      const k2v = this.accel(r2, v2, mass - (dm * h) / 2, thrust);
      const k2r = v2;
      const r3 = add(r, scale(k2r, h / 2));
      const v3 = add(v, scale(k2v, h / 2));
      const k3v = this.accel(r3, v3, mass - (dm * h) / 2, thrust);
      const k3r = v3;
      const r4 = add(r, scale(k3r, h));
      const v4 = add(v, scale(k3v, h));
      const k4v = this.accel(r4, v4, mass - dm * h, thrust);
      const k4r = v4;
      const sum = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) =>
        add(add(a, scale(b, 2)), add(scale(c, 2), d));
      this.r = add(r, scale(sum(k1r, k2r, k3r, k4r), h / 6));
      this.v = add(v, scale(sum(k1v, k2v, k3v, k4v), h / 6));
    }
    this.thrustDv = add(this.thrustDv, scale(felt, h / (mass - (dm * h) / 2)));
    this.wear.underG(h, v0, r0, !near && !this.meeting.engaged);

    // Parachutes tear if the load (dynamic pressure × open fraction) passes their limit.
    const rho = this.breathing.air();
    if (rho > 0) {
      const vrel = this.airflow.overAir();
      const q = 0.5 * rho * dot(vrel, vrel);
      this.def.chutes.forEach((c, i) => {
        const fr = this.chutes.chuteFrac(i);
        if (
          fr > 0 &&
          q * fr > numberOr("chuteLimit", c.maxQ, this.def.parts[c.part].def)
        ) {
          this.chutes.chuteT[i] = -Infinity;
          this.say(
            `Parachute torn off: deployed too fast (${(q / 1000).toFixed(1)} kPa)`,
          );
          this.emit({ type: "chuteTorn" });
        }
      });
    }
    this.tanks.tick(h, this.def, this.prop, this);
    for (const e of this.engines.engs) {
      if (!this.engines.burning(e) || !burns(e)) continue;
      const throttle = this.engines.throttleOf(e);
      const flow =
        drawn(
          e,
          engineMdot(e) *
            throttle *
            this.breathing.share(e) *
            (e.air ? this.breathing.breath(e) : 1),
        ) * factor("fuelFlow", this.def.parts[e.part].def);
      if (e.ship) {
        if (e.ship === "mono")
          this.rcsProp = Math.max(0, this.rcsProp - flow * h);
        else useStore(this.stores, e.ship, flow * h);
        continue;
      }
      for (const j of this.tanks.burn(
        this.def,
        e,
        this.stageIdx,
        this.prop,
        flow * h,
      )) {
        const name = this.def.segments[this.def.pools[j].seg].name;
        this.say(`${name} burnout`);
        this.emit({ type: "burnout", segment: name });
      }
    }
  }

  // ---- Heating and the air's side load -----------------------------------------------------------------------------
  private heat(h: number) {
    const rho = this.breathing.air();
    if (rho <= 0) {
      this.heatFlux = 0;
      this.stress = 0;
      this.overStress = 0;
      this.clearAlarm("heat");
      return this.heatStep(h, 0);
    }
    const still = this.airflow.overAir();
    const vrel = this.airflow.gust ? sub(still, this.airflow.gust.v) : still;
    const s = len(vrel);
    const c = s > 1 ? dot(this.nose, vrel) / s : 1;
    this.heatLead = c >= 0 ? 1 : -1;
    const k = this.stageIdx;
    const rn = (c >= 0 ? this.def.heatTop : this.def.heatBot)[k].rn;
    this.heatFlux = airHeat(s, rho, rn) * factor("heating");
    // With a shield on the tail, the hull behind it takes the flow as the ship turns side-on to it (past 60°).
    const spill = this.def.heatBot[k].shield
      ? Math.min(1, Math.max(0, (0.5 - Math.abs(c)) * 2))
      : 0;
    this.heatStep(
      h,
      this.heatFlux,
      Math.abs(c),
      spill,
      s / this.airflow.sound(),
    );
    if (this.mode === "destroyed") return;
    const top = this.def.heatTop[k];
    const bot = this.def.heatBot[k];
    const topLimit = this.heatLimit("top");
    const botLimit = this.heatLimit("bottom");
    const past = (temp: number, limit: number) =>
      damageOf({ kind: "heat", temp, limit }).level === 3;
    const over = past(this.tTop, topLimit)
      ? top
      : past(this.tBot, botLimit)
        ? bot
        : null;
    this.overHeat = over ? this.overHeat + h : 0;
    const burnTop = this.wear.burnOff("top", this.tTop, topLimit);
    const burnt = this.wear.burnOff("bottom", this.tBot, botLimit) || burnTop;
    if (over && !burnt && this.overHeat > BURN_GRACE) {
      this.mode = "destroyed";
      this.say(
        `Vessel destroyed: ${over.name} burned up (${Math.round(over === top ? this.tTop : this.tBot)} K, limit ${Math.round(over === top ? topLimit : botLimit)} K). Backspace to reset.`,
      );
      this.emit({ type: "destroyed", reason: "burnup" });
      return;
    }
    // Aerodynamic breakup: air hitting the side of a long vehicle bends it. The load scales with
    // dynamic pressure × sin(angle of attack); flying nose- or tail-first is safe at any speed,
    // a hard turn near max-Q snaps it. A capsule on its own is a blunt, stubby body: exempt.
    if (this.def.tough[k] || s < 1) {
      this.stress = 0;
      this.overStress = 0;
    } else {
      const q = 0.5 * rho * s * s;
      this.stress =
        (q * Math.sqrt(Math.max(0, 1 - c * c))) /
        (numberOr("stressLimit", STRESS_LIMIT) *
          this.strength *
          this.wear.braced);
      const wrecked = damageOf({ kind: "air", load: this.stress }).level === 3;
      this.overStress = wrecked ? this.overStress + h : 0;
      const loose = this.finLoads.step(
        h,
        this.t,
        this.stress,
        this.fins,
        this.massProps().com,
        (i) => this.fitted(i),
      );
      if (loose >= 0) this.wear.tearOff(loose, this.stress);
      if (this.overStress > TEAR_AFTER && this.wear.tearUnderLoad(q, c)) {
        // Something gave way and eased the load: the clock starts again.
        this.overStress = 0;
      } else if (this.overStress > STRESS_TIME) {
        this.mode = "destroyed";
        this.say(
          `Vessel destroyed: broke up turning ${offAirflow(q, c)}. Turn gently while the air is thick. Backspace to reset.`,
        );
        this.emit({ type: "destroyed", reason: "aero" });
        return;
      }
    }
    const near = this.tTop > 0.85 * topLimit || this.tBot > 0.85 * botLimit;
    if (near && !this.heatWarned) {
      this.say("Warning: overheating");
      this.emit({ type: "overheat" });
      this.alarm("heat", "heat", "Overheating");
    }
    if (!near) this.clearAlarm("heat");
    this.heatWarned = near;
  }

  /** Lumped skin of both ends over dt: flux q on the leading end (scaled by how square it meets the flow). */
  heatStep(dt: number, q: number, align = 1, spill = 0, mach = 9) {
    heatSkin(this, dt, q, align, spill, mach);
  }

  // ---- The ground: where it is, one step in touch with it (press), coming to rest (settle), water ------------------
  /** Ground under planet-fixed direction d: radius and outward normal (planet-fixed). Oceans are flat at sea level. */

  /** Off a rest, with the ground still under it. */
  leaveRest() {
    this.meeting.touched = { t: this.t, calm: 0 };
    this.meeting.off = 0;
    this.meeting.quiet = false;
    this.sea.leave();
  }
  /** Its outline and where the ground is under it. False: too far up, or over water, for the ground to matter in the next step. */
  private nearGround(): boolean {
    const B = this.body;
    const rl = len(this.r);
    const C = this.contact;
    const far = () => {
      C.leave();
      this.meeting.legsIn = {};
      if (this.meeting.touched) this.meeting.touched = null;
      return false;
    };
    this.airflow.over = Infinity;
    if (rl > B.radius + MAX_HEIGHT[B.id] + 500) return far();
    const folding = (this.wheels.driving.wheels?.list ?? []).map((w) =>
      w.tire.fold ? Math.round(this.wheels.open(w.part) * 20) : "",
    );
    const key = `${this.stageIdx} ${this.lost.size} ${this.gear} ${folding.join()}`;
    const mp = this.massProps();
    if (key !== this.meeting.shaped) {
      this.meeting.shaped = key;
      C.shape(this.outline(), mp.com);
    }
    const b = this.rigid(mp);
    const d = norm(atBody(B, this.t, b.com));
    const v = len(sub(this.v, surfaceVelocity(B, this.r)));
    const h = groundHeight(B.id, d, B.radius);
    this.airflow.over = len(b.com) - B.radius - (B.ocean ? Math.max(0, h) : h);
    if (
      len(b.com) - B.radius - h > 3 * C.reach + 10 + v * 0.1 &&
      !this.crowd.touching
    )
      return far(); // (standing on a tall ship is still standing)
    if (B.ocean && h <= 0 && groundAt(this.body, d).water) return far();
    C.look(B, this.t, b, mp.com);
    return (
      C.clear < 1 + v * 0.05 || !!this.meeting.touched || this.crowd.touching
    );
  }
  /** It as the contact solver sees it. r is the bottom of the stack; what moves freely is its center of mass. */
  rigid(mp: MassProps): Rigid {
    const c: Vec3 = [
      mp.com[0],
      mp.com[1] - this.bottomAt(this.stageIdx),
      mp.com[2],
    ];
    return {
      com: add(this.r, qRotate(this.q, c)),
      v: this.v,
      w: qRotate(this.q, this.w),
      q: this.q,
      m: mp.m,
      I: mp.I,
    };
  }
  /** One step near the ground, or near other ships. force: all but gravity and drag, N. near: the ground can be met. False: it broke. */
  private press(h: number, mass: number, force: Vec3, near: boolean): boolean {
    const B = this.body;
    const mp = this.massProps();
    const b = this.rigid(mp);
    b.m = mass;
    const a0 = this.accel(this.r, this.v, mass, force);
    b.v = add(this.v, scale(a0, h));
    const down = this.wheels.legsOk && this.gear;
    const tough = this.def.tough[this.stageIdx];
    const pod = this.survival;
    const limitsOf = (legs: boolean) =>
      landingLimits(B.id, legs, tough, pod ? pod.speed : null);
    const limits = new Map<boolean, ReturnType<typeof limitsOf>>();
    let hit = 0;
    const off: number[] = [];
    const bare = takes(SAFE_SPEED);
    const tire = takes(SAFE_TIRE);
    const ride = this.wheels.driving;
    const rl = len(b.com);
    if (!near) this.contact.leave();
    const drives = near
      ? ride.plan(
          h,
          b,
          mp.com,
          sub(b.v, surfaceVelocity(B, b.com)),
          scale(b.com, -B.mu / (rl * rl * rl)),
          this.wheels.pedals(),
          (i) => this.wheels.rolls(i),
          this.contact,
          HOLDS[this.airflow.weather],
        )
      : null;
    const met: Parameters<Contact["begin"]>[7] = (point, into, along, n) => {
      // Its legs' dampers, or the canopy it still hangs from, which only then comes down.
      if (
        into > 0.1 &&
        ((point.leg && this.input.sas !== "off") ||
          (!this.meeting.touched && this.chutes.chuteArea() > 0))
      )
        this.meeting.steady = STEADY_S;
      if (into < 0.5 && along < 2) {
        hit = Math.max(hit, into);
        return null;
      }
      if (point.wheel) {
        // rolls, whatever the speed over the ground: only a drop hurts it
        if (off.includes(point.part)) return 0;
        hit = Math.max(hit, into);
        if (into <= tire) return null;
        if (into > tire * 2) {
          off.push(point.part);
          return tire;
        }
        if (!ride.flat.has(point.part)) {
          ride.flat.add(point.part);
          this.say(
            `Came down on a wheel at ${into.toFixed(1)} m/s (safe: ${tire}): it is flat. Someone outside can mend it`,
          );
        }
        return null;
      }
      if (off.includes(point.part)) return 0; // another corner of what has just come off
      const legs = down || point.leg;
      if (!limits.has(legs)) limits.set(legs, limitsOf(legs));
      const limit = limits.get(legs)!;
      // What it stands on takes more than its side does: that far over, it counts as bare.
      const tilt =
        (Math.acos(Math.max(-1, Math.min(1, dot(this.nose, n)))) * 180) /
        Math.PI;
      const safe =
        tilt <= limit.tilt ? limit.speed : Math.min(limit.speed, bare);
      // Sliding along the ground is easier on it than running into it.
      // A plane on its belly over level ground most of all.
      const speed = Math.hypot(
        into,
        along /
          (tilt > 55 && into < bare && dot(n, norm(b.com)) > 0.95 ? 10 : 2),
      );
      const wing =
        point.part >= 0 && !!partDef(this.def.parts[point.part].def).fin;
      hit = Math.max(hit, speed);
      if (speed <= safe) return null;
      // Too fast: what hit comes off if it can, and takes some of the speed with it; a hull dents; much too fast, and that's it.
      const over = speed / safe;
      if (
        (over <= BREAKS || wing) &&
        point.part >= 0 &&
        (point.leg || over > DENTS || wing) &&
        comesOff(this.def, point.part, (i) => this.fitted(i))
      ) {
        off.push(point.part);
        return safe * 0.6;
      }
      if (over <= DENTS && !pod) {
        // (a pod's skin doesn't dent: past what it takes, it bursts)
        if (this.t - this.bent > 0.5) {
          this.realTime();
          this.bent = this.t;
          this.strength = Math.max(0.4, this.strength - 0.15);
          this.alarm("damage", "damage:hull", "Hull dented");
          this.leaks.hurt(
            damageOf({ kind: "impact", speed, safe }).level,
            point.part,
          );
          const what = this.wear.jar((over - 1) / (DENTS - 1), point.part);
          this.say(
            `Hit the ground at ${speed.toFixed(1)} m/s: hull dented (airframe at ${Math.round(this.strength * 100)}%)${what ? `, ${what} broken` : ""}`,
          );
        }
        return null;
      }
      const why = fateAt(
        B,
        !this.meeting.touched
          ? `impact at ${speed.toFixed(1)} m/s`
          : tilt > limit.tilt
            ? `fell over and hit at ${speed.toFixed(1)} m/s`
            : `hit the ground at ${speed.toFixed(1)} m/s`,
        safe,
        legs || pod
          ? ""
          : this.wheels.hasLegs
            ? `, ${takes(SAFE_SPEED_LEGS)} with legs deployed: G`
            : `, ${takes(SAFE_SPEED_LEGS)} with landing legs`,
      );
      this.mode = "destroyed";
      this.realTime();
      this.say(`Vessel destroyed: ${why}. Backspace to reset.`);
      this.emit({ type: "destroyed", reason: why });
      return Infinity;
    };
    const turning = (2 * Math.PI) / B.rotationPeriod;
    if (this.meeting.engaged) {
      const ground = near
        ? this.contact.begin(B, this.t, b, mp.com, turning, h, drives, met)
        : null;
      if (near && !ground) return false;
      if (
        !this.crowd.step(
          h,
          B,
          this.t,
          this.meeting.me(mp, b, !!this.pad?.held),
          ground,
          this.meeting.struck,
        )
      )
        return false;
    } else if (
      !this.contact.step(B, this.t, b, mp.com, turning, h, drives, met)
    )
      return false;
    this.meeting.legsIn = this.contact.pressed();
    if (near) ride.after(h, b, mp.com, this.contact);
    // A pod's skin takes the blow up, spin and all, and gives a little of it back as a bounce.
    if (pod && hit > BOUNCES) {
      b.v = add(
        surfaceVelocity(B, b.com),
        scale(norm(b.com), Math.min(MOST_BOUNCE, hit * 0.03)),
      );
      b.w = spinVec(B);
    }
    if (near && (this.contact.touching || this.crowd.touching)) {
      if (!this.meeting.touched) {
        this.meeting.touched = { t: this.t, calm: 0 };
        if (!this.meeting.quiet) {
          this.realTime();
          this.say(`Touchdown on ${B.name} at ${hit.toFixed(1)} m/s`);
          this.emit({ type: "touchdown", speed: hit, water: false });
        }
      }
      this.meeting.off = 0;
    } else this.meeting.off += h;
    if (this.contact.touching || this.contact.clear > 1)
      this.meeting.quiet = false;
    // One foot down before the others would throw it over; a slope too steep to stand on still does.
    if (this.meeting.steady > 0) {
      this.meeting.steady -= h;
      const turn = spinVec(B);
      b.w = add(turn, scale(sub(b.w, turn), Math.exp(-STEADY * h)));
    }
    this.v = b.v;
    this.q = b.q;
    this.w = qRotate([-b.q[0], -b.q[1], -b.q[2], b.q[3]], b.w);
    this.wPrev = [...this.w];
    this.r = sub(
      b.com,
      qRotate(b.q, [
        mp.com[0],
        mp.com[1] - this.bottomAt(this.stageIdx),
        mp.com[2],
      ]),
    );
    // free of the ground and of the others: a symmetric step, as the exact orbits of sleeping ships are (verlet.ts)
    mend(a0, (r, v) => this.accel(r, v, mass, force), this, h, [
      this.contact,
      this.crowd,
    ]);
    if (off.length) {
      this.realTime();
      if (!this.meeting.touched) {
        this.meeting.touched = { t: this.t, calm: 0 };
        this.emit({ type: "touchdown", speed: hit, water: false });
      }
      this.emit({ type: "tornOff", parts: off });
      this.say(
        `Hit the ground at ${hit.toFixed(1)} m/s: ${[...new Set(this.wear.breakOff(off))].join(", ")} torn off`,
      );
    }
    return true;
  }
  /**
   * Back in the air, or come to rest? At rest it is 'landed': its place and attitude kept in the turning planet's frame, at
   * no cost, at any warp. Every ship ends there: one that only creeps is stopped in the end.
   */
  private settle(h: number) {
    const on = this.meeting.touched;
    if (!on) return;
    if (this.meeting.off > 2 && this.contact.clear > 1) {
      this.meeting.touched = null;
      return;
    }
    const B = this.body;
    const i = this.input;
    const weight = B.mu / dot(this.r, this.r);
    const slow = Math.max(0.03, Math.sqrt(weight / G0));
    const b = this.rigid(this.massProps());
    const turn = spinVec(B);
    const moves =
      len(sub(b.v, surfaceVelocity(B, b.com))) +
      len(sub(b.w, turn)) * this.contact.reach;
    const late = Math.max(0, Math.min(3, (this.t - on.t - 60) / 60)); // minutes past the first
    const still =
      (this.contact.touching || this.crowd.touching) &&
      !this.launch.pushesOff() &&
      !this.setsOff() &&
      !this.joints.moving &&
      !this.rcs.rcsTranslating &&
      !i.pitch &&
      (!i.yaw || this.wheels.rover) &&
      !i.roll &&
      (this.contact.stands(
        b,
        this.massProps().com,
        scale(b.com, -1),
        this.crowd.holds,
      )
        ? moves < 0.04 * slow * (1 + late)
        : // On another ship or a relic the points it bears on come and go from step to step: three of them and next to still will do.
          (this.crowd.holds.length > 2 && moves < 0.02 * slow) ||
          (late > 2 && moves < 0.01 * slow));
    on.calm = still ? on.calm + h : 0;
    if (on.calm < 1) return;
    this.pf = this.breathing.fixedOf();
    this.qpf = qmul(qAtBody(B, this.t), this.q);
    this.getUp.rests(this, this.faller(), (news) => this.say(news));
    this.mode = "landed";
    this.meeting.touched = null;
    this.contact.leave();
    this.wheels.driving.rest();
    this.flapAt = this.airflow.setFlaps(h);
    this.syncLanded();
  }

  /** Coming down on water: it goes under, comes up and floats (float.ts). */
  private checkWater() {
    const B = this.body;
    const rl = len(this.r);
    if (!B.ocean || rl > B.radius + 10) return;
    const d = norm(this.breathing.fixedOf());
    const g = groundAt(this.body, d);
    if (!g.water || rl >= g.R) return;
    const fall = sub(this.v, surfaceVelocity(B, this.r));
    if (dot(fall, this.r) > 0) return; // afloat it lies partly under, and starts from there
    this.realTime();
    const tough = this.def.tough[this.stageIdx];
    const speed = this.wheels.driving.wheels
      ? Math.max(Math.abs(dot(fall, norm(this.r))), len(fall) / 2)
      : len(fall); // driven in, it isn't a fall
    const safe = numberOr(
      "landingSpeed",
      takes(
        this.survival?.speed ?? (tough ? SAFE_SPEED_TOUGH + 1 : SAFE_SPLASH),
      ),
      "water",
    );
    if (speed > safe) {
      this.mode = "destroyed";
      const why = `impact at ${speed.toFixed(1)} m/s (safe: ${safe} m/s)`;
      this.say(`Vessel destroyed: ${why}. Backspace to reset.`);
      this.emit({ type: "destroyed", reason: why });
      return;
    }
    // It goes on from here as it came: how it ends up is for the water to say (float.ts).
    this.pf = this.breathing.fixedOf();
    this.qpf = qmul(qAtBody(B, this.t), this.q);
    this.sea.plunge(
      this.breathing.fixedOf(fall),
      this.breathing.fixedOf(qRotate(this.q, this.w)),
      d,
    );
    this.mode = "landed";
    this.say(`Splashdown at ${speed.toFixed(1)} m/s`);
    this.emit({ type: "touchdown", speed, water: true });
    this.syncLanded();
  }

  // ---- Attitude: what the controls, SAS and plane mode ask for -----------------------------------------------------
  /** near: the ground takes part, so this only gives it its turning rate (integrate does the rest). */
  private updateAttitude(h: number, near = false) {
    this.aim = null;
    this.flapF = [0, 0, 0];
    if (this.mode === "landed" || this.mode === "destroyed") return;
    const { pitch, yaw, roll, targetDir } = this.input;
    const bears = near && this.contact.touching;
    const rises = this.getUp.looks(this, near ? this.faller() : null);
    // Standing, there is nothing to point at: it keeps the way it lies. But fallen over, up is the way to get up.
    const sas =
      bears && this.input.sas !== "off" && !this.thrusting && !rises
        ? "stability"
        : this.input.sas;
    // Under an open parachute the capsule hangs below the canopy, nose (chute) into the airflow.
    // Only once it pulls with a good part of the vessel's weight: a chute opened in space, or in the
    // thin upper air, pulls on nothing, and the vessel steers as usual.
    const canopy = this.chutes.chuteArea();
    if (canopy > 0 && !bears) {
      const vrel = sub(
        this.airflow.overAir(),
        this.airflow.gust?.v ?? [0, 0, 0],
      );
      if (
        len(vrel) > 1 &&
        0.5 * this.breathing.air() * dot(vrel, vrel) * canopy >
          (0.25 * this.mass * this.body.mu) / dot(this.r, this.r)
      ) {
        this.w = [0, 0, 0];
        this.q = swungTo(this.q, this.nose, scale(norm(vrel), -1), 1.2 * h);
        return;
      }
    }
    // Body axes: +X pitch (nose toward +Z), +Y roll, +Z yaw.
    let wDes: Vec3 | null = null;
    if (
      (sas !== "plane" && !(this.winch.cable && sas !== "off")) ||
      !this.flies()
    )
      this.level = null; // chosen again, it keeps what it finds then
    const ride = near && this.wheels.rover ? this.wheels.driving.wheels! : null;
    const down = ride
      ? ride.list.filter((x) => this.contact.wheels.get(x.part)?.on).length
      : 0;
    if (ride) {
      // Driving: W/S and Q/E lean it, A/D steers (off the ground, it turns it). On its wheels nothing else takes part;
      // on two of them, or in the air, SAS brings it level with the ground.
      const r = this.turnRate;
      const lean = pitch || roll || (yaw && !bears);
      if (lean) {
        wDes = add(
          scale(ride.right, -pitch * r),
          add(scale(ride.fwd, roll * r), scale(ride.up, bears ? 0 : yaw * r)),
        );
      } else if (
        (down < 3 ||
          (this.wheels.driving.tip > 0.8 && !this.wheels.driving.parked)) &&
        this.wheels.driving.stood < 8 &&
        this.input.sas !== "off"
      ) {
        const n = this.contact.slope;
        const up = n ? this.breathing.worldOf(n) : norm(this.r);
        wDes = levelRate(this.q, ride.up, up, r);
      }
    } else if (this.wheels.rolling && this.contact.touching) {
      // on its wheels they steer, and the pilot only lifts or lowers the nose
      this.level = null;
      if (
        this.winch.cable &&
        sas !== "off" &&
        pitch <= 0 &&
        len(this.airflow.overAir()) > 1.25 * this.winch.slowest
      ) {
        wDes = [-3, 0, 0]; // up, off the ground
      } else if (pitch || (roll && sas !== "plane"))
        // Its weight on the front wheel holds the nose down: all the tail can do, till it comes up.
        wDes = [
          pitch * (this.turnRate + Math.max(0, 2 - 8 * Math.abs(this.w[0]))),
          0,
          0,
        ];
    } else if (
      (sas === "plane" || (this.winch.cable && sas !== "off")) &&
      this.flies()
    )
      wDes = this.flyLevel(h);
    else if (pitch || yaw || roll) {
      const w = this.turnRate;
      wDes = [pitch * w, -roll * w, -yaw * w];
    } else if (sas !== "off") {
      wDes = [0, 0, 0];
      if (sas === "prograde" || sas === "retrograde") {
        const surf = this.altitude < this.body.surfaceRefAlt;
        const ref = surf ? this.airflow.overAir() : this.v;
        if (len(ref) > 1)
          wDes = this.rateToward(scale(norm(ref), sas === "prograde" ? 1 : -1));
      } else if ((sas === "maneuver" || sas === "body") && targetDir) {
        wDes = this.rateToward(targetDir);
      } else if (sas === "radialout" || sas === "radialin") {
        wDes = this.rateToward(
          rises ?? scale(norm(this.r), sas === "radialout" ? 1 : -1),
        );
      } else if (sas === "normal" || sas === "antinormal") {
        const n = cross(this.r, this.v);
        if (len(n) > 1)
          wDes = this.rateToward(scale(norm(n), sas === "normal" ? 1 : -1));
      } else if (sas === "detranslate") {
        wDes = this.rateToward(this.engines.brakeDir());
      } else if (sas === "target" && this.input.targetQ) {
        wDes = turnRateTo(this.q, this.input.targetQ, this.turnRate * 0.5);
      }
    }
    if (this.command.control === "none") wDes = null; // nobody and nothing there to steer it
    const mp = this.massProps();
    const alpha = this.angularAccel(h, wDes, mp); // on rails too: coasting in orbit still turns
    this.w = add(this.w, scale(alpha, h));
    if (this.airflow.jolt)
      this.w = turnedBy(this.w, this.airflow.jolt.tau, mp.I, h);
    // RCS: fires on any change of rotation rate (commanded turns and SAS damping/steering); with it
    // off the reaction wheels do the same job silently.
    if (this.rcs.rcsF > 0) {
      const dw = sub(this.w, this.wPrev);
      const a = h > 0 ? 1 / (h * Math.max(1e-3, this.turnRate) * 5) : 0;
      const f = (x: number) => Math.max(-1, Math.min(1, x * a));
      this.rcs.rcsFire[0] = f(dw[0]);
      this.rcs.rcsFire[1] = f(dw[1]);
      this.rcs.rcsFire[2] = f(dw[2]);
      this.rcs.rcsBurn(
        this.rcs.rcsF *
          0.3 *
          (Math.abs(this.rcs.rcsFire[0]) +
            Math.abs(this.rcs.rcsFire[1]) +
            Math.abs(this.rcs.rcsFire[2])),
        h,
      );
    } else this.rcs.rcsFire[0] = this.rcs.rcsFire[1] = this.rcs.rcsFire[2] = 0;
    const i = this.input;
    const tr = this.rcs.rcsTranslating;
    this.rcs.rcsFire[3] = tr ? (i.tx ?? 0) : 0;
    this.rcs.rcsFire[4] = tr ? (i.ty ?? 0) : 0;
    this.rcs.rcsFire[5] = tr ? (i.tz ?? 0) : 0;
    this.wPrev = [...this.w];
    if (near) return;
    const wm = len(this.w);
    if (wm > 1e-9) {
      const q0 = this.q;
      this.q = qNorm(qmul(q0, qAxisAngle(scale(this.w, 1 / wm), wm * h)));
      if (this.mode === "flight") this.swing(q0);
    }
  }

  /** The bank, and the climb (rad) or the height (m) that plane mode keeps while the stick is let go. */
  level: Level | null = null;
  /** How near its wings are to stalling, however it is steered: 1 as near as plane mode lets it, or past that. */
  private nearStall() {
    const v = qRotate(conj(this.q), this.airflow.overAir());
    return Math.max(
      0,
      Math.min(
        1,
        Math.atan2(v[2], Math.max(0.1, v[1])) / (0.85 * this.stallAt),
      ),
    );
  }
  /** It has wings, and goes fast enough through enough air for them to do something. */
  private flies() {
    if (!this.winged) return false;
    const s = this.airflow.mach * this.airflow.sound();
    return (
      0.5 * this.breathing.air() * s * s * this.wingArea > 0.15 * this.weight
    );
  }
  /** Plane mode (planeMode.ts). */
  private flyLevel(h: number): Vec3 {
    const cable = this.winch.cable;
    const cap = this.def.pools.reduce((a, s) => a + s.cap, 0);
    const [rate, level] = flyLevel(
      {
        input: this.input,
        q: this.q,
        up: norm(this.r),
        v: this.airflow.overAir(),
        weight: this.weight,
        mass: this.mass,
        air: this.breathing.air(),
        wings: this.wingArea,
        ...wingsOf(
          this.def,
          this.fins,
          (i) => this.fitted(i),
          cap ? this.prop.reduce((a, b) => a + b, 0) / cap : 1,
        ),
        most: 4,
        glides: this.thrustNow() < 0.03 * this.weight,
        stall: this.stallAt,
        altitude: this.altitude,
        clear: this.contact.clear,
        carried: -this.airflow.airF[2] / this.weight,
        level: this.level,
        cable: cable && {
          pull: cable.pull,
          way: norm(sub(this.breathing.worldOf(cable.at), this.r)),
          climb: (s, hung) =>
            cableClimb(
              this.contact.clear,
              s / (this.winch.slowest * Math.sqrt(1 + hung)),
              CABLE_MOST - this.winch.cableDown,
            ),
        },
      },
      h,
    );
    this.level = level;
    return rate;
  }
  /** The angle to the wind at which the first of its wings stalls, rad. */
  get stallAt() {
    return carriers(this.fins, (i) => this.fitted(i)).stall;
  }

  wPrev: Vec3 = [0, 0, 0];

  // ---- Rigid-body attitude: thrust torque about the centre of mass, gimbal / wheels / RCS to steer ----
  /** Per-engine thrust deflection [about X, about Z] (rad), compiled engine order. Zero when fixed or off. */
  gimbalNow: [number, number][] = [];
  /** What mpVal was worked out for: stage, parts lost, propellant per segment in 5 kg steps. */
  mpStage = -1;
  private mpLost = -1;
  private mpMono = -1;
  private mpOre = 0;
  private mpProp: number[] = [];
  private mpVal: MassProps = { m: 1, com: [0, 0, 0], I: [1, 1, 1] };
  /** Centre of mass and inertia of what's still attached (propellant spread over its segment's tanks). */
  massProps(): MassProps {
    const mono = Math.round(this.rcsProp / 5);
    const full = this.rcs.rcsCap() > 0 ? this.rcsProp / this.rcs.rcsCap() : 1;
    const ore = Math.round(this.pumps.storesMass() / 5);
    const lv = this.tanks.sync(this.def, this.prop);
    let same =
      this.mpOre === ore &&
      this.mpMono === mono &&
      this.mpStage === this.stageIdx &&
      this.mpLost === this.lost.size &&
      this.mpProp.length === lv.length;
    for (let i = 0; same && i < lv.length; i++)
      same = this.mpProp[i] === Math.round(lv[i] / 5);
    if (same) return this.mpVal;
    const items = this.lumps(full);
    this.mpOre = ore;
    this.mpMono = mono;
    this.mpStage = this.stageIdx;
    this.mpLost = this.lost.size;
    this.mpProp = lv.map((p) => Math.round(p / 5));
    return (this.mpVal = items.length
      ? massProps(items)
      : { m: 1, com: [0, 0, 0], I: [1, 1, 1] });
  }
  /** For tankState.ts: where the centre of mass is, what the engines push with about it, and how much of the push is air. */
  balance() {
    const com = this.massProps().com;
    const loads = thrustLoads(this.rcs.thrusters(false), com);
    const air = this.airflow.airOn(com);
    return { com, loads, air: air ? len(air.F) : 0 };
  }
  /** What it is made of now, each part that is there with what it holds. */
  lumps(full = this.rcs.rcsCap() > 0 ? this.rcsProp / this.rcs.rcsCap() : 1) {
    return massItems(this.def, (i) => this.fitted(i), {
      prop: this.prop,
      tank: this.tanks.sync(this.def, this.prop),
      stores: this.stores,
      bins: this.pumps.bins(),
      mono: full,
      held: this.pumps.packed,
    });
  }
  // ---- Joints (bending.ts) -----------------------------------------------------------------------------------------
  readonly joints: Bending = new Bending(this);
  reshaped() {
    this.rcs.jets = jetsOf(this.def);
    Object.assign(this, inAir(this.def));
    this.reweigh();
    this.meeting.shaped = this.wheels.lowest.key = "";
    this.wheels.driving.reshape(this.def.parts);
    this.crew.reshape();
  }
  reweigh() {
    this.mpStage = -1;
  }
  recentred(was: Vec3, now: Vec3) {
    const by = qRotate(this.q, sub(was, now));
    this.r = add(this.r, by);
    if (this.docked.dock)
      this.docked.dock = {
        ...this.docked.dock,
        off: add(this.docked.dock.off, by),
      };
    if (this.mode === "rails") this.setEpoch();
  }
  stir() {
    if (this.mode !== "landed" || this.afloat() || this.pad?.held) return;
    this.mode = "flight";
    this.leaveRest();
    this.meeting.quiet = true;
  }
  /** Net engine force in the world frame, N. */
  thrustForce(): Vec3 {
    const ts = this.rcs.thrusters(true);
    if (!ts.length) return [0, 0, 0];
    return qRotate(this.q, thrustLoads(ts, [0, 0, 0]).F);
  }
  private aim: Vec3 | null = null;
  /** The body-frame rate that would swing the nose to `dir` (world), at the usual turn rate. */
  private rateToward(dir: Vec3): Vec3 {
    this.aim = dir;
    return swingRate(this.q, dir, this.turnRate);
  }
  /**
   * Turn the wanted rate into torque. Thrust through the engines' real positions makes a torque of its
   * own (off-centre or tilted engines); gimbal deflects to meet what's asked, then wheels and RCS top it up.
   * Returns the angular acceleration (rad/s²) and sets gimbalNow.
   */
  private angularAccel(h: number, wDes: Vec3 | null, mp: MassProps): Vec3 {
    const I = mp.I;
    const base = this.rcs.thrusters(false);
    const was = this.gimbalNow;
    this.gimbalNow = this.engines.engs.map(() => [0, 0]);
    this.flapAt = this.airflow.setFlaps(h);
    const fins = this.airflow.airOn(mp.com);
    if (fins) fins.tau = add(fins.tau, damping(I, this.w, fins.damp, h));
    const mine = this.modules.pushTorque(mp.com) ?? [0, 0, 0];
    const push = add(
      add(thrustLoads(base, mp.com).tau, misalignTorque(base, mp.com)),
      mine,
    );
    const dist = fins ? add(push, fins.tau) : push;
    this.flapF = [0, 0, 0];
    if (!wDes) this.power.wheelWork = 0;
    if (!wDes) return [dist[0] / I[0], dist[1] / I[1], dist[2] / I[2]];
    const k = Math.min(5, 1 / Math.max(h, 1e-6));
    const hard = this.getUp.effort(this, k, h);
    const want: Vec3 = [0, 1, 2].map(
      (a) =>
        I[a] * (wDes[a] - this.w[a]) * hard.k -
        (this.airflow.feltJolt?.[a] ?? 0),
    ) as Vec3; // torque for the wanted change
    // Gimbal: pitch (about X) deflects thrust along Z, yaw (about Z) along X; each engine by its lever up/down the stack.
    let ax = 0;
    for (const t of base) ax += t.thrust * t.g * Math.abs(t.pos[1] - mp.com[1]);
    if (ax > 0) {
      const fx = Math.max(-1, Math.min(1, (want[0] - dist[0]) / ax));
      const fz = Math.max(-1, Math.min(1, (want[2] - dist[2]) / ax));
      for (const t of base) {
        const s = Math.sign(t.pos[1] - mp.com[1]) || 1;
        this.gimbalNow[t.idx] = [-fz * t.g * s, fx * t.g * s].map((to, i) =>
          toward(was[t.idx]?.[i] ?? 0, to, SWING * h),
        ) as [number, number];
      }
    }
    let tau = add(
      add(thrustLoads(this.rcs.thrusters(true), mp.com).tau, mine),
      misalignTorque(base, mp.com),
    );
    if (fins) tau = add(tau, fins.tau);
    // Wheels and RCS take what gimbal can't (and roll, which engines on the axis can't do).
    let work = 0;
    const { wheel: w0, watts } = this.wheels.wheelsNow();
    const wheels = scale(w0, (1 + 0.06 * this.crew.hand) * hard.wheel);
    this.power.wheelWatts = watts;
    if (fins?.flaps.length) {
      // the flaps first
      const turn = shareOut(fins.flaps, sub(want, tau));
      fins.flaps.forEach((f, i) => {
        this.flapAt[f.k] +=
          turn[i] * this.fins[f.k].swing * (this.fins[f.k].most ?? 1);
        const t = turn[i];
        this.flapF = add(this.flapF, add(scale(f.F, t), scale(f.drag, t * t)));
        tau = add(tau, scale(f.tau, t));
      });
    }
    const rcs = this.rcs.rcsF > 0;
    const out: Vec3 = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const need = want[a] - tau[a];
      const sign = Math.sign(need);
      const wheel = wheels[a];
      const most =
        wheel +
        (rcs && sign ? this.rcs.rcsTorque(a, sign, mp.com) * hard.rcs : 0);
      if (wheel > 0) work = Math.max(work, Math.min(1, Math.abs(need) / wheel));
      out[a] = (tau[a] + Math.max(-most, Math.min(most, need))) / I[a];
    }
    this.power.wheelWork = work;
    return out;
  }
  // ---- What the page is told ---------------------------------------------------------------------------------------

  snapshot(): Omit<Snapshot, "gen"> {
    const load = this.power.powerLoad();
    const cap = this.power.powerCap();
    return {
      power:
        this.power.unpowered || !cap
          ? null
          : {
              charge: Math.min(cap, this.power.charge),
              cap,
              make: this.pad?.held
                ? load.use
                : load.steady +
                  this.power.solar +
                  this.power.cellsNow +
                  this.power.workMake,
              use: load.use + (this.pad?.held ? 0 : this.power.workUse),
              sun: this.power.light,
              dead: this.power.dead,
              level: this.power.powerLevel,
            },
      stores: this.pumps.binParts.length
        ? { kg: { ...this.stores }, room: this.pumps.bins() }
        : null,
      works: this.power.workers.length ? this.power.working : undefined,
      depot: this.pumps.byDepot
        ? this.pumps.filling
          ? "filling"
          : this.pumps.lacks()
            ? "ready"
            : "full"
        : undefined,
      flows: this.pumps.flows.length
        ? this.pumps.flows.map((f) => ({ ...f }))
        : undefined,
      mods: this.modules.plainMods(),
      ...(this.grounded ? { press: { ...this.meeting.legsIn } } : {}),
      ...this.wheels.wheelSnap(),
      broken: [...this.broken].filter((i) => this.fitted(i)),
      ...this.leakView(),
      computer: this.command.computer,
      crew: this.crew.snapshot(),
      ...savedHeld(this.pumps.packed),
      manned: this.command.manned,
      type: "snapshot",
      runs: this.buttons.now(),
      others: this.crowd.report(this.t),
      ...this.crowd.loose.report(this.body, this.t),
      bumps: this.crowd.pushed(),
      clashes: this.crowd.clashed(),
      bounced: this.crowd.bounced,
      t: this.t,
      behind: this.power.behind,
      warp: this.warp,
      effWarp: this.effWarp,
      warpTarget: this.warpTarget,
      mode: this.mode,
      ground: this.grounded,
      body: this.body.id,
      r: this.r,
      v: this.v,
      q: this.q,
      w: this.w,
      stageIdx: this.stageIdx,
      engineLit: this.engines.engineLit,
      prop: [...this.prop],
      tank: [...this.tanks.sync(this.def, this.prop)],
      throttle: this.engines.throttle,
      thrust: this.thrustNow(),
      mass: this.mass,
      density: this.breathing.air(),
      mach: this.airflow.mach,
      thrustDv: this.thrustDv,
      gear: this.gear,
      heat: {
        top: this.tTop,
        bot: this.tBot,
        topLimit: this.heatLimit("top"),
        botLimit: this.heatLimit("bottom"),
        flux: this.heatFlux,
        lead: this.heatLead,
      },
      rough: this.airflow.rough,
      weather: this.airflow.weather,
      stress: Math.max(this.stress, this.wear.strain),
      chutes: this.def.chutes.map((_, i) =>
        this.chutes.chuteT[i] === -Infinity ? -1 : this.chutes.chuteFrac(i),
      ),
      message: this.message,
      messageId: this.messageId,
      events: this.events.splice(0),
      ...(this.docked.dock ? { dock: this.docked.dock } : {}),
      pad: this.pad && this.mode === "landed" ? { ...this.pad } : null,
      engLevel: this.engines.engs.map((e) =>
        this.engines.burning(e)
          ? this.engines.throttleOf(e)
          : (this.breathing.spun.get(e.part) ?? 0),
      ),
      ...(this.engines.engs.some((e) => e.modes)
        ? { engMode: this.engines.engs.map((e) => e.mode ?? 0) }
        : {}),
      ...(this.engines.engs.some((e) => e.modes)
        ? { airPush: this.engines.airPush() }
        : {}),
      ...(this.engines.engs.some((e) => e.starts)
        ? {
            engStarts: this.engines.engs.map((e) =>
              e.starts === undefined
                ? -1
                : Math.max(0, e.starts - (this.engines.used.get(e.part) ?? 0)),
            ),
          }
        : {}),
      wet: this.sea.bagged(),
      gimbal: this.engines.engs.some((e) => e.gimbal > 0)
        ? this.gimbalNow.map((g) => [g[0], g[1]] as [number, number])
        : undefined,
      aim: this.aim,
      ...(this.winch.cable
        ? {
            cable: {
              at: this.winch.cable.at,
              pull: this.winch.cable.pull / this.weight,
              hook: [
                0,
                this.massProps().com[1] - this.bottomAt(this.stageIdx),
                Math.sqrt(this.def.area[this.stageIdx] / Math.PI) * 0.9,
              ] as Vec3,
            },
          }
        : this.winch.glider && !this.engines.engineLit && this.winch.winchNear()
          ? { cable: "ready" as const }
          : {}),
      ...(this.winged
        ? {
            plane: {
              rolls: this.wheels.rolling,
              stall:
                this.mode === "flight" && !this.contact.touching && this.flies()
                  ? this.nearStall()
                  : 0,
            },
          }
        : {}),
      mono: this.rcsProp,
      airbrakes: this.brakes.some((b) => !b.gear && this.fitted(b.i)),
      fin:
        this.brakes.length || this.fins.some((f) => f.steer)
          ? turned(this.fins, this.flapAt, this.brakes)
          : undefined,
      rcs:
        this.rcs.hasRcs && this.rcs.rcsCap()
          ? {
              on: this.rcsOn,
              frac: this.rcsProp / this.rcs.rcsCap(),
              fire: [...this.rcs.rcsFire] as [
                number,
                number,
                number,
                number,
                number,
                number,
              ],
            }
          : null,
    };
  }
}

export { BODIES };
