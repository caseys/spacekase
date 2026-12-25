/**
 * The controls: keys held, SAS and steering, altitude hold, throttle, wheels, and what of it the sim is sent each frame. main.ts hands in what it takes (wireControls).
 */
import {
  renderer,
  onFoot,
  navQ0,
  wheel,
  snap,
  evaId,
  float,
  pod,
  vr,
  menu,
  appMode,
  editor,
  craft,
  earning,
  camera,
  setThrottleTarget,
  control,
  throttleTarget,
  setHoldRate,
  holdRate,
  lightsOn,
  setBrakeSet,
  setWheelsUp,
  setTaken,
  setAutoExec,
  setLastInput,
  queue,
  setTargetAgency,
  taken,
  wheelsUp,
  keys,
  autoDock,
  brakeSet,
  lastInput,
  infraOn,
  browsing,
  mapMode,
  live,
  picker,
  crashBox,
  setSinking,
} from "./ctx";
import { padSticks, startPad } from "../ui/gamepad";
import { toggleHud } from "./shots/panels";
import { send, showMsg, refused, cutOff, onFlight } from "./simLink";
import { online } from "./online";
import {
  burnTime,
  preset,
  addNode,
  removeNode,
  focusBody,
  phasesNow,
  lastPredict,
  recompute,
  planBusy,
  remainingNow,
} from "./targeting";
import { burnName, editNode, warpToBurn, toggleAutoBurn } from "./nodePanel";
import { shipName, shipWorld } from "./othersView";
import {
  transferTo,
  planTransferAt,
  pathText,
  waitingOrbit,
  askWindows,
} from "./transferTab";
import {
  chooseSite,
  sitesChanged,
  addSite,
  siteHeld,
  dropSite,
} from "./ownShips";
import { rollOut } from "./switching";
import { type Craft, type Compiled } from "../vessel/craft";
import { onSimEvent } from "../sim/events";
import {
  type Quat,
  cross,
  len,
  dot,
  scale,
  qmul,
  type Vec3,
  norm,
  qRotate,
  qFromBasis,
} from "../sim/vec";
import {
  portPair,
  startDocking,
  stopDocking,
  noDocking,
  nudge,
  gently,
  GENTLE,
} from "./docking";
import { setWarp, centreOnVessel, setCamMode, pickTarget } from "./viewState";
import { type SasMode, type Snapshot, type SimEvent } from "../sim/protocol";
import { northHere } from "../sim/north";
import { level } from "../sim/bodies";
import { type SasPick } from "../ui/navCluster";
import { type When } from "./launching";
import { wireCommands } from "./commands";
import { warpToApsis } from "./cockpitReadouts";
import { warpUntil } from "../plugins/alarms";
import { closeView, meansAt, buildAt } from "./builderMap";
import { buttonsNow } from "./pressing";
import { usable, pressButton, partMenuFor } from "./partMenus";
import { worksOf } from "../progress/ledger";
import { type Wheels, wheelsOf } from "../sim/wheels";
import { flyingPlan, autoPilot } from "./autoBurn";
import { evaControls } from "./evaControls";
import { withTrim } from "../modules/trim";
import { stickBrakes, wingsOf } from "./vrSeat";
import { toTarget } from "./cabin";
import { sinkDown } from "./sink";
import { toggleMap } from "./keyboard";
import { down, type ActionId, type KeySet } from "../ui/bindings";

/** What it takes of main.ts. */
export interface ControlsHooks {
  steer: () => void;
}
let main: ControlsHooks;

/** What a command holds the stick at, as the keys would, until that moment of that flight. */
export interface Stick {
  pitch: number;
  yaw: number;
  roll: number;
  brake: boolean;
  until: number;
  gen: number;
}
let stick: Stick | null = null;

// ---- Controls: keys held, SAS and steering, altitude hold, throttle, wheels ----

/** Heading and pitch of the direction SAS is turning to, and how far off the nose is (degrees). */
export function aimReadout(q: Quat, r: Vec3, aim: Vec3 | null) {
  if (!aim) return null;
  const up = norm(r);
  const north = norm(northHere(up));
  const east = cross(north, up);
  const deg = 180 / Math.PI;
  return {
    hdg: (Math.atan2(dot(aim, east), dot(aim, north)) * deg + 360) % 360,
    pit: Math.asin(Math.max(-1, Math.min(1, dot(aim, up)))) * deg,
    off:
      Math.acos(Math.max(-1, Math.min(1, dot(qRotate(q, [0, 1, 0]), aim)))) *
      deg,
  };
}
export function setHold(on: boolean) {
  control.hold = on ? holdRate : null;
  setThrottleTarget(null);
  if (!on && control.sas === "detranslate") control.sas = "radialout"; // it leans on the hold's thrust
}

/** Emergency stop; a mode that points somewhere would start turning again, so hold this direction (altitude hold stays on). */
export function stopSpin() {
  send({ type: "stopSpin" });
  if (control.hold === null)
    pickSas(sasShown() === "plane" ? "plane" : "stability");
}

/** Choose a SAS mode. Hold altitude (nose up) and Detranslate (leaning to stop) work the throttle too; any other choice hands it back. */
export function pickSas(m: SasPick) {
  const hold = m === "altitude" || m === "detranslate";
  if (m !== "off" && snap && !snap.computer && appMode === "flight") {
    return showMsg(
      "No computer works, so there is no SAS: fly by hand until a scientist mends one",
    );
  }
  if (m === "plane" && !snap?.plane)
    return showMsg("It has no wings to fly on");
  if (m !== "off") sasOn = m === "plane" ? m : "stability";
  else sasOn = sasShown() === "plane" ? "plane" : "stability";
  control.sas = m === "altitude" ? "radialout" : m;
  if (hold !== (control.hold !== null)) setHold(hold);
}

/**
 * Steering by dragging (the wheel round the ship, the navball) is the same as holding the keys: the ship turns to where
 * you dragged it, and that ends it. SAS then steadies it there if it was on, and leaves it alone if it was off.
 */
let steerThen: SasMode = "stability";
let steerBest = Infinity;
let steerIdle = 0;

/** Its wings carry it, so it doesn't come down where a falling thing would. */
export function onWings(s: Snapshot) {
  return (
    !!s.plane &&
    sasShown() === "plane" &&
    s.mode === "flight" &&
    s.density > 0.02
  );
}

/** What switching SAS on gives: what it was before it was switched off, if that was plane mode. */
let sasOn: SasMode = "stability";
export function sasAgain(): SasMode {
  return sasOn === "plane" && !snap?.plane ? "stability" : sasOn;
}

/** The SAS mode to show, and to go back to: steering isn't one. */
export function sasShown(): SasMode {
  return control.sas === "target" ? steerThen : control.sas;
}

/** Off to the pad with it. The builder has it too, for when the player comes back. */
export function launchShip(c: Craft, when?: When) {
  editor.load(c);
  if (when) void rollOut(c, when);
  else editor.launchNow();
}
export function steerTo(q: Quat) {
  if (control.sas !== "target") {
    steerThen =
      control.sas === "off" || control.sas === "plane"
        ? control.sas
        : "stability";
  }
  control.sas = "target";
  control.targetQ = q;
  steerBest = Infinity;
  steerIdle = 0;
}

/** SAS changed by the game, not by the pilot's order: it goes through even when the ship can't be given orders. */
function setSasFor(m: SasMode) {
  control.sas = m;
  if (taken) taken.sas = m;
}

/** Done steering: there (and the finger is off), or getting no closer (no control, hanging from a parachute). */
function endSteer(dt: number) {
  if (
    control.sas !== "target" ||
    !control.targetQ ||
    !snap ||
    snap.effWarp <= 0
  )
    return;
  const a = snap.q;
  const b = control.targetQ;
  const off =
    2 *
    Math.acos(
      Math.min(
        1,
        Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]),
      ),
    );
  if (wheel.dragging || navQ0) {
    steerBest = Infinity;
    steerIdle = 0;
    return;
  }
  if (off < steerBest - 5e-4) {
    steerBest = off;
    steerIdle = 0;
  } else steerIdle += dt;
  if (off < 0.002 || steerIdle > 3) setSasFor(steerThen);
}
export let cableGen = -1; // the flight its cable was last drawn for
export const setCableGen = (v: typeof cableGen) => (cableGen = v);

/** The ship's state changes what the controls hold. A parachute opening takes over from SAS: the ship hangs from it. */
export function handOver(was: Snapshot | null, s: Snapshot) {
  if (wheelsUp && s.plane?.rolls) {
    setWheelsUp(false);
    // (on Hard it is flown by hand unless Fly level is asked for)
    if (control.sas === "stability" && level !== "hard") setSasFor("plane");
  }
  if (control.sas === "plane" && !s.plane) setSasFor("stability"); // no wings (any more)
  if (
    wheelsUp &&
    was?.gen === s.gen &&
    s.mode === "flight" &&
    !s.ground &&
    !s.plane
  )
    setWheelsUp(false);
  if (was?.gen === s.gen && s.ground && !was.ground && control.hold !== null) {
    setHold(false);
    control.sas = "stability";
    control.throttle = 0;
    setHoldRate(0);
  } // down: altitude hold is over, engines off
  if (
    was?.gen !== s.gen ||
    s.mode === "landed" ||
    was.chutes.length !== s.chutes.length ||
    !s.chutes.some((f, i) => f > 0 && was.chutes[i] === 0)
  ) {
    return;
  }
  if (control.hold !== null) setHold(false);
  steerThen = "off";
  setSasFor("off");
}

/** The engines lighting for a launch: the first stage, or whichever the countdown reached. */
export const padIgnition = (e: SimEvent) =>
  e.type === "ignition" &&
  snap?.mode === "landed" &&
  (e.stage === 0 || (snap.pad?.seq ?? -1) >= 0);

/** Does the brake do anything: on its wheels, or with airbrakes? */
export function brakes(s: Snapshot | null | undefined) {
  return !!s?.drive || !!s?.plane?.rolls || !!s?.airbrakes;
}

/** The brake pedal on the panel is held down; when the controls last drove a ship on wheels, sim s. */
export let pedal = false;
export const setPedal = (v: typeof pedal) => (pedal = v);
let droveAt = -Infinity;
let droveGen = -1;

/** The ship's wheels, and its attitude as a driver sees it: the way it rolls is ahead, its top is up. */
let wheelsFor: Compiled | null = null;
let wheelsNow: Wheels | null = null;
export function driversView(q: Quat): Quat {
  if (wheelsFor !== craft) {
    wheelsFor = craft;
    wheelsNow = wheelsOf(craft.parts);
  }
  if (!wheelsNow) return q;
  const { fwd, up } = wheelsNow;
  const down = scale(up, -1);
  return qmul(q, qFromBasis(cross(fwd, down), fwd, down));
}

// ---- Reading the controls each frame and sending them to the sim (readControls) ----

/** In comms blackout with nobody aboard: the sim is told too (ControlInput.dark), so that it refuses orders as this page does. */
export let blackedOut = false;
export const setBlackedOut = (v: typeof blackedOut) => (blackedOut = v);

/** Cut off, the ship keeps the throttle and SAS it was given; only its own autopilot changes them. */
function holdOrders() {
  if (cutOff !== null) {
    const c = control;
    const byHand = !!(c.pitch || c.yaw || c.roll || c.tx || c.ty || c.tz);
    Object.assign(c, { pitch: 0, yaw: 0, roll: 0, tx: 0, ty: 0, tz: 0 });
    const changed =
      !!taken &&
      !flyingPlan &&
      (c.sas !== taken.sas ||
        c.hold !== taken.hold ||
        (c.hold === null && c.throttle !== taken.throttle));
    if (changed) {
      Object.assign(c, {
        sas: taken!.sas,
        hold: taken!.hold,
        throttle: taken!.throttle,
        targetQ: taken!.targetQ,
      });
      setThrottleTarget(null);
    }
    if (snap?.drive) {
      c.throttle = 0;
      c.brake = false;
    } // nobody to drive it: it rolls to a stop
    if (byHand || changed) refused();
  }
  setTaken({ ...control });
}
/**
 * A plane on its wings: keys, the headset's sticks and a game controller each say how much to bank and how much rudder,
 * left counted as 1, and they bank it alike under Fly level and by hand.
 */
function flyWings(
  s: Snapshot,
  held: { pitch: number; yaw: number; roll: number } | null,
  pad: typeof padSticks | null,
) {
  // A gamepad banks with the stick that turns a rocket; a flight stick with its own sideways.
  const flat = pad?.standard;
  const bank =
    control.yaw || held?.roll || (pad && (flat ? pad.yaw : -pad.roll)) || 0;
  const rudder =
    -control.roll || held?.yaw || (pad && (flat ? -pad.roll : pad.yaw)) || 0;
  control.pitch ||= held?.pitch || pad?.pitch || 0;
  const byHand = sasShown() !== "plane" && !s.ground;
  // (by hand a roll of 1 banks left; under Fly level it is yaw that banks, and roll the rudder. On the ground, yaw steers.)
  control.yaw = byHand ? rudder : bank || (s.ground ? held?.yaw || 0 : 0);
  control.roll = byHand ? bank : rudder;
}
export function readControls(dt: number) {
  evaControls(dt);
  if (snap && !snap.computer && control.sas !== "off") {
    control.sas = "off";
    setHold(false);
  } // nothing left to run it
  const k = (id: ActionId) => (!evaId && !float.id ? down(keys, id) : 0); // someone outside or afloat has the keys: the ship keeps its settings
  control.pitch = k("pitchDown") - k("pitchUp");
  control.yaw = k("yawLeft") - k("yawRight"); // right: nose to the vessel's +X side (east on the pad)
  control.roll = k("rollRight") - k("rollLeft");
  const held =
    vr?.on && !evaId && !onFoot && !float.id && !pod?.loose ? vr.sticks : null;
  const pad = !evaId && !float.id ? padSticks : null;
  if (snap?.plane && snap.density > 0.02 && wingsOf(craft))
    flyWings(snap, held, pad);
  else {
    control.pitch ||= held?.pitch || pad?.pitch || 0;
    control.yaw ||= held?.yaw || pad?.yaw || 0;
    control.roll ||= held?.roll || pad?.roll || 0;
  }
  if (pad && pad.lever !== null) {
    setHold(false);
    setThrottleTarget(null);
    control.throttle = pad.lever;
  }
  if (stick && (snap?.gen !== stick.gen || snap.t >= stick.until)) stick = null;
  if (stick) {
    control.pitch ||= stick.pitch;
    control.yaw ||= stick.yaw;
    control.roll ||= stick.roll;
  }
  online?.steer(control);
  // The keys take over from a drag still being steered to.
  if (
    (control.pitch || control.yaw || control.roll) &&
    control.sas === "target"
  )
    control.sas = steerThen;
  endSteer(dt);
  withTrim(control, snap?.mods); // trim parts move what the stick gives, with the autopilot off
  // RCS translation (only with RCS on): forward/back along the nose, toward/away
  // from the belly, sideways.
  const rcs = !!snap?.rcs?.on;
  control.ty = rcs ? k("rcsForward") - k("rcsBack") : 0;
  control.tz = rcs ? k("rcsUp") - k("rcsDown") : 0;
  control.tx = rcs ? k("rcsRight") - k("rcsLeft") : 0;
  if (autoDock) {
    if (
      control.pitch ||
      control.yaw ||
      control.roll ||
      control.tx ||
      control.ty ||
      control.tz ||
      k("stage")
    ) {
      stopDocking("You have the controls");
    } else if (cutOff === null) [control.tx, control.ty, control.tz] = nudge;
  } else if (gently) {
    control.tx *= GENTLE.push;
    control.ty *= GENTLE.push;
    control.tz *= GENTLE.push;
  }
  // Shift: throttle up; Control (or Alt): throttle down.
  const driving = !!snap?.drive;
  if (snap && snap.gen !== droveGen) {
    droveGen = snap.gen;
    droveAt = -Infinity;
  } // another ship, or another moment
  if (driving && snap!.t - droveAt > 10) {
    control.throttle = 0;
    setThrottleTarget(null);
  } // what the engines were set to isn't the gas
  if (snap && !driving && droveAt > -Infinity && snap.ground) {
    control.throttle = 0;
    setThrottleTarget(null);
    droveAt = -Infinity;
  }
  if (driving) droveAt = snap!.t;
  const B = k("brake") > 0 || !!held?.brake;
  const can = brakes(snap);
  const rolls = driving || !!snap?.plane?.rolls;
  const foot = stickBrakes(held, rolls, (...a) => vr!.tell(...a), snap);
  control.brake = can && (B || pedal || brakeSet || foot || !!stick?.brake);
  if (B || !can) setBrakeSet(false);
  if (control.brake && driving) {
    control.throttle = 0;
    setThrottleTarget(null);
  }
  const thr = k("throttleUp") || -k("throttleDown") || (held?.throttle ?? 0);
  if (thr) setHold(false); // the pilot's throttle always wins
  if (control.hold !== null && snap) control.throttle = snap.throttle; // the lever follows what it does
  if (throttleTarget !== null) {
    const d = throttleTarget - control.throttle;
    const step = (!driving ? 3 : d > 0 ? 1 / 3 : 1) * dt; // the gas builds up, as under a foot
    control.throttle =
      Math.abs(d) <= step
        ? throttleTarget
        : control.throttle + Math.sign(d) * step;
    if (control.throttle === throttleTarget) setThrottleTarget(null);
  }
  control.throttle = Math.max(
    0,
    Math.min(1, control.throttle + thr * dt * (driving ? 0.5 : 0.8)),
  );
  autoPilot(dt);
  holdOrders();
  const rem = remainingNow();
  control.targetDir =
    control.sas === "maneuver" && rem && len(rem) > 0.05 ? norm(rem) : null;
  if (control.sas === "body" && snap) control.targetDir = toTarget(snap);
  if (control.sas !== "target") control.targetQ = null;
  control.lights = lightsOn;
  control.dark = blackedOut;
  if (snap) sinkDown(snap);
  const sig = JSON.stringify(control);
  if (sig !== lastInput) {
    setLastInput(sig);
    send({ type: "input", ...control });
  }
}

export function wireControls(hooks: ControlsHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startControls() {
  onFlight(() => {
    control.throttle = 0;
    setHold(false);
    setHoldRate(0);
    setSinking(false);
    setPedal(setBrakeSet(false));
    setTaken(null);
    control.sas = "stability"; // (a key pressed on foot must not leave the next flight without it)
    setAutoExec(false); // or the first press of Auto burn would turn it off
    setLastInput(""); // the new Flight starts with default controls: resend
  }, "here");
  wireCommands({
    online: () => !!online?.playing(),
    joined: () => !!online?.joined(),
    paused: () => menu.open || snap?.effWarp === 0,
    phases: () => (snap ? phasesNow(snap) : []),
    sasShown: () => sasShown(),
    pickSas,
    steerTo,
    holdStick: (s) => {
      stick = s;
    },
    throttleTo: (share) => {
      setHold(false);
      setThrottleTarget(share);
    },
    steer: () => {
      main.steer();
      if (performance.now() - lastPredict > 250) recompute();
    },
    settled: () => !planBusy && !queue.some((n) => n.fresh && !n.err),
    plan: {
      toggleMap,
      focusBody,
      focusShip: centreOnVessel,
      camera: (c) => {
        setCamMode(c);
      },
      setWarp: (i) => setWarp(i),
      warpToBurn,
      warpToApsis,
      preset,
      addNode,
      editNode,
      removeNode,
      toggleAutoBurn,
      burnTime,
      burnName,
      remaining: remainingNow,
      warpTo: (t) => send({ type: "warpTo", t: warpUntil(t) }),
      events: pathText,
    },
    space: {
      aim: (i) => {
        setTargetAgency(null);
        pickTarget(i);
      },
      nameOfShip: shipName,
      whereShip: shipWorld,
      ports: portPair,
      noDocking,
      dock: (id) => {
        if (id === null) stopDocking("Docking stopped");
        else startDocking(id);
      },
      preset,
      windows: async () => {
        const to = transferTo();
        if (!to)
          return "The target has to be another planet, a moon of one, or another star";
        const { why } = waitingOrbit();
        return { to, w: await askWindows(to), why };
      },
      transfer: planTransferAt,
      events: pathText,
    },
    canvas: renderer.domElement,
    ships: { launch: launchShip, chooseSite, closeView },
    buttons: {
      building: () => editor.shown,
      rebuild: (c) => editor.load(c),
      buttons: () => buttonsNow(usable).map((b) => b.n),
      press: pressButton,
    },
    partMenu: partMenuFor,
    bases: {
      means: meansAt,
      works: (id) =>
        earning.on ? worksOf(earning.program.now, id) : undefined,
      build: buildAt,
      addSite,
      sitesChanged,
      siteHeld,
      dropSite,
    },
  });

  // Altitude hold ends with a launch from the pad (unless it was asked to climb).
  onSimEvent((e) => {
    if (padIgnition(e) && holdRate <= 0) setHold(false);
  });
}

/** Whose actions a controller's button asks for just now. */
function padSets(): KeySet[] {
  if (menu.open) return [];
  if (appMode === "editor") return ["build"];
  if (infraOn) return ["base"];
  if (browsing) return ["map", "view"];
  const out = !!evaId || !!float.id;
  if (mapMode) return ["map", "view", ...(out ? [] : ["flight" as const])];
  return out ? ["out", "view"] : ["flight", "view"];
}

/** And what runs further on. */
export function startControls2() {
  startPad({
    sets: padSets,
    pointing: () =>
      menu.open ||
      appMode !== "flight" ||
      infraOn ||
      !live ||
      !!picker?.open ||
      crashBox.classList.contains("open"),
    hidePanels: toggleHud,
  });
  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
}
