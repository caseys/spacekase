/**
 * One entry per Mission Control call: everything that decides how it behaves. Triggers are in voice.ts.
 * pri: 4 cuts in (countdown, crash); 3 the moment's safety and milestone calls; 2 coaching and staging; 1 tips.
 * urgent: said as soon as the channel is free; anything else waits if it would run into a timed call.
 * after: the calls that follow it in a flight; once one of those has been made, this one is never said.
 * stale: the moment has passed, or the pilot has already done it.
 * over: may cut off a line of this priority or lower. call: heights and touchdown, which never cut each other off
 *   and of which only the newest waits. gap: silence after it, s. ttl: how long it may wait its turn, s.
 * wording: another take that fits what the controls are doing as the line starts.
 * flash: the controls it names, re-read while it plays; hold: how long they may keep flashing, s.
 */
import { BODIES, SELENE, TELLUS, thinTo, toldKm } from "../sim/bodies";
import { DIP_AIR } from "../sim/goHome";
import { climbHeights, topOff } from "../sim/climb";
import { SHIP } from "../ui/voiceHints";
import { opener } from "./mission";
import type { VoiceFrame } from "./voice";

export const QMAX = 30000;
export const GAP_S = 1.5; // silence after each line
/** s before apoapsis that the burn there is called: half of it lies before the top, and a few seconds to do as told. */
export const burnNowS = (f: VoiceFrame) => Math.max(8, f.circBurn / 2 + 4);
/** And that the warning of it is given. */
export const burnSoonS = (f: VoiceFrame) => burnNowS(f) + 14;
/** The air pushes so hard that a nose turned far off its path, as by a key held a second or two, comes near to breaking the ship. */
/** m: under this the air is still thick, 12 km up at home. */
export const thickAir = (body: number) => thinTo(BODIES[body], 0.21);
/** m: and under this there is still enough of it to fly by, 15 km up at home. */
export const highAir = (body: number) => thinTo(BODIES[body], 0.12);
export const tears = (f: VoiceFrame) => f.q * Math.SQRT1_2 > 0.7 * f.airTakes;

export const SWITCH_S = 6; // time to get back from the map before the burn

interface Flight {
  done: Set<string>;
  qPeak: number;
  length: number;
}
export interface Rule {
  pri: number;
  urgent?: boolean;
  over?: number;
  call?: boolean;
  gap?: number;
  ttl?: number;
  after?: string[];
  stale?: (f: VoiceFrame, flight: Flight) => boolean;
  wording?: (f: VoiceFrame) => string | false;
  flash?: (f: VoiceFrame, touch: boolean) => string[];
  hold?: number;
}

/** The throttle, to be opened or shut. */
const throttle = (to: "full" | "cut") => [
  `#navCluster .nc-thr-pct:not(.nc-g)|${to}`,
  "#navCluster .nc-thr-track",
  "#navCluster .nc-thr-knob",
  "#navCluster .dk-lever",
];
const STAGE = [".stage-btn|stage"];
/** The same on the way down, when the one button opens the parachutes (app/nextStep.ts). */
export const CHUTES = [".step-btn.warn|stage"];
/** The nose, to be brought down to the east. */
const BALL = "#navCluster .nc-ball|yawRight";
const MAP = ".m-map, #leftColumn [data-screen=map]|map";
/** The gear's switch is in the ship menu: that button, and its entry if the menu is open. */
const GEAR = ["[data-hint=ship]|gear", "[data-hint=gear]"];
const sasTo = (mode: string) => [
  `[data-hint=sas]|${mode}`,
  `[data-hint=sas-${mode}]`,
];
const prograde = (f: VoiceFrame) => (f.sasPrograde ? [] : sasTo("prograde"));
const throttleBelow = (x: number) => (f: VoiceFrame) =>
  f.throttle < x ? throttle("full") : [];
const throttleOn = (f: VoiceFrame) => (f.throttle > 0 ? throttle("cut") : []);
const packed = (f: VoiceFrame) => f.chutes.every((c) => c === 0);
/** Ascent coaching is over once the engine has been called off or is off, or the ship is out of the air. */
const ascentOver = (f: VoiceFrame, { done }: Flight) =>
  done.has("ap_ok") || !(f.thrusting && f.altitude < f.atmoTop);
const pitch = (pri: number, more: Partial<Rule> = {}): Rule => ({
  pri,
  stale: ascentOver,
  ttl: 8,
  ...more,
});
const now = (pri: number, more: Partial<Rule> = {}): Rule => ({
  pri,
  urgent: true,
  ...more,
});
/** How far over to be, as the heights for it go by. */
const lean = pitch(2, {
  stale: (f, s) => !!f.sasClimb || ascentOver(f, s),
  flash: () => [BALL],
});
const joke: Rule = { pri: 2, ttl: 10, stale: (f) => f.landed };
/** A height going by: on time or not at all. The last metres cut in over anything but another call. */
const height = (over: number): Rule =>
  now(3, { call: true, over, gap: 0, ttl: 2, stale: (f) => f.landed });
const arrival: Rule = {
  pri: 2,
  ttl: 45,
  stale: (f) => f.landed || f.thrusting,
};
const vacHint = (f: VoiceFrame) => [
  ...(f.sasRetro ? [] : sasTo("retrograde")),
  ...(f.gear === false ? GEAR : []),
];
const vacuum = (flash?: Rule["flash"]): Rule => ({
  pri: 3,
  stale: (f) => f.landed || f.thrusting || !f.ends,
  flash,
  ttl: 30,
  hold: flash ? 20 : undefined,
});
const down = now(3, { call: true, over: 3, ttl: 5 });
/** What's wrong with the approach, said straight after the height. */
const approach = (
  stale: (f: VoiceFrame) => boolean,
  flash?: Rule["flash"],
): Rule => now(3, { ttl: 4, stale: (f) => f.landed || stale(f), flash });

/** Toward a button in the burn panel: the map button first, if the map isn't up. */
const panel =
  (...acts: string[]) =>
  (f: VoiceFrame) =>
    f.map || f.plan.length
      ? [...acts.map((a) => `#node [data-act=${a}]`), ".m-node"]
      : [MAP];
/** A call on the Selene trip: it waits its turn a good while, and is dropped once `stale` says the pilot has moved on. */
const trip = (
  pri: number,
  stale: (f: VoiceFrame) => boolean,
  flash?: Rule["flash"],
  more: Partial<Rule> = {},
): Rule => ({
  pri,
  stale,
  flash,
  ttl: 45,
  hold: flash ? 30 : undefined,
  ...more,
});
const burning = (f: VoiceFrame) => f.thrusting;
const planned = (f: VoiceFrame, kind: string) =>
  f.plan.some((m) => m.kind === kind);
const offCourse = trip(
  3,
  (f) => f.thrusting || f.body !== TELLUS.id,
  panel("intercept", "add"),
  { urgent: true },
);
const orbiting = () =>
  trip(
    2,
    (f) => f.thrusting || f.landed || f.body !== SELENE.id,
    panel("return", "add"),
  );
/** The ball, which is the stick, and the key that moves it so. */
const stick = (way: "pitchUp" | "pitchDown" | "yawLeft" | "yawRight") =>
  `#navCluster .nc-ball|${way}`;
const DEG = Math.PI / 180;
const hello: Rule = { pri: 1, stale: (f) => !f.new, flash: () => STAGE };
/** A step of a plane's lesson: it waits its turn, and is dropped once done or on the ground again. */
const wing = (
  pri: number,
  stale: (f: VoiceFrame) => boolean = () => false,
  flash?: string[],
): Rule => ({
  pri,
  ttl: 12,
  stale: (f) => f.landed || stale(f),
  flash: flash && ((f) => (stale(f) ? [] : flash)),
});
/** Something a plane does wrong: at once or not at all, over any of its lesson. */
const mistake = (target: string, stale: (f: VoiceFrame) => boolean): Rule =>
  now(3, {
    over: 2,
    ttl: 3,
    stale: (f) => f.landed || stale(f),
    flash: (f) => (stale(f) || !target ? [] : [target]),
  });
/** Wrong on the way in: heard out, the heights wait for it. */
const onTheWayIn = (
  target: string,
  stale: (f: VoiceFrame) => boolean,
): Rule => ({ ...mistake(target, stale), pri: 4, over: 3 });
const warp = () => ["#environment .warp, .lc-head .warp|warpUp", ".m-warp"];
/** About to run onto rough ground, rolling or all but: over anything else, or not at all. */
const runsOut = (target: string): Rule =>
  now(4, {
    over: 3,
    ttl: 2,
    stale: (f) => f.drift < 10,
    flash: () => [target],
  });

/** A line of the headset's lessons (src/app/lessons.ts): said at once (voice.teach), and only what matters more cuts in. */
const lesson: Rule = { pri: 1, gap: 0 };

const LINES: Record<string, Rule> = {
  room_hello: lesson,
  room_turn: lesson,
  room_take: lesson,
  room_click: lesson,
  room_wrist: lesson,
  room_copy: lesson,
  room_copy_hands: lesson,
  room_set: lesson,
  room_move: lesson,
  room_out: lesson,
  room_skip: lesson,
  map_turn: lesson,
  map_pick: lesson,
  map_burn: lesson,
  map_back: lesson,
  // Pad and launch
  welcome: {
    pri: 1,
    wording: opener,
    stale: (f) => f.padSeq === null || f.padSeq >= 0,
    flash: (f) => (f.padSeq !== null && f.padSeq < 0 ? STAGE : []),
  },
  cd3: now(4),
  cd2: now(4),
  cd1: now(4),
  ignition: now(4),
  clamps: now(4),
  climb: {
    pri: 2,
    ttl: 6,
    wording: (f) => f.throttle >= 0.95 && "climb_full",
    flash: throttleBelow(0.95),
  },

  // Ascent
  // (ascent.ts says when)
  lean_45: lean,
  lean_on: lean,
  lean_level: lean,
  lean_flat: lean,
  // (too late for it once it leans already)
  turn_late: now(3, {
    over: 2,
    gap: 1,
    ttl: 8,
    stale: (f, s) => f.tilt > 0.25 || ascentOver(f, s),
    flash: (f, touch) => (touch && f.tilt < 0.05 ? [SHIP] : [BALL]),
  }),
  turn_more: pitch(2),
  // (while SAS holds prograde the stick does little)
  turn_flat: pitch(3, {
    wording: (f) => tears(f) && "turn_flat_tap",
    flash: (f) => (f.sasPrograde ? sasTo("stability") : []),
  }),
  orbit_short: { pri: 2, ttl: 20, stale: (f) => f.landed },
  joy_1: joke,
  joy_2: joke,
  joy_3: joke,
  joy_4: joke,
  joy_back: { pri: 2, ttl: 10 },
  pitch_fast: pitch(2),
  pitch_horizon: pitch(1),
  tower: { pri: 1, ttl: 5, stale: (f) => f.altitude > 400 },
  speed_fact: { pri: 1, stale: (f) => f.altitude > highAir(f.body) },
  alt_20: {
    pri: 1,
    after: ["alt_40", "alt_70"],
    stale: (f) => f.altitude > 0.22 * f.atmoTop,
  },
  alt_40: {
    pri: 1,
    after: ["alt_70"],
    stale: (f) => f.altitude > 0.42 * f.atmoTop,
    wording: (f) => !f.thrusting && "alt_40_coast",
  },
  maxq_approach: {
    pri: 3,
    after: ["maxq"],
    stale: (f, { qPeak }) => qPeak > 8000 && f.q < qPeak * 0.9,
    wording: (f) => f.throttle <= 0.9 && "maxq_approach_eased",
    flash: (f) => (f.throttle > 0.9 ? throttle("cut").slice(1) : []),
  },
  maxq: { pri: 3, wording: (f) => f.throttle < 0.95 && "maxq_eased" },
  maxq_eased: { pri: 3, flash: throttleBelow(0.95) },

  // Engines and staging
  stage_soon: now(2, { ttl: 2, stale: (f) => !f.thrusting }),
  meco: now(3, { ttl: 4, after: ["seco"] }),
  seco: now(3, { ttl: 4 }),
  burnout: now(2, {
    stale: (f) => f.thrusting || f.fuelFrac <= 0.001,
    flash: (f) => (f.thrusting ? [] : STAGE),
  }),
  drop_dry: now(3, {
    stale: (f) => !f.spent,
    wording: (f) => f.spent === "line" && "drop_dry_line",
    flash: () => STAGE,
  }),
  stage_sep: { pri: 2 },
  stage_light: { pri: 2 },
  fairing: { pri: 2 },
  fuel_low: now(3, { after: ["pe_ok"] }),
  fuel_out: now(3),
  fuel_out_nochute: now(3),
  fuel_out_vacuum: now(3),

  // Orbit and the circularization burn
  not_yet: now(3, {
    after: ["ap_ok"],
    stale: (f) => !f.thrusting,
    flash: (f) => (f.sasPrograde ? sasTo("stability") : [BALL]),
  }),
  ap_ok: now(3, {
    after: ["pe_ok"],
    wording: (f) => !f.thrusting && "ap_ok_cut",
    flash: throttleOn,
  }),
  burn_ahead: {
    pri: 2,
    after: ["burn_soon", "burn_now", "pe_ok"],
    stale: (f) => f.node || f.thrusting,
  },
  coast: {
    pri: 2,
    after: ["node_set", "auto_on", "burn_soon", "burn_now", "pe_ok"],
    stale: (f) => f.node,
    wording: (f) => f.map && "coast_map",
    flash: (f) =>
      f.node ? [] : f.map ? ["#node [data-act=circ-ap]", ".m-node"] : [MAP],
    hold: 40,
  },
  node_set: now(3, {
    after: ["auto_on", "pe_ok"],
    stale: (f) => f.auto,
    flash: (f) => (f.auto ? [] : ["#node [data-act=auto]", ".m-node"]),
    hold: 30,
  }),
  auto_on: {
    pri: 3,
    after: ["auto_lit", "pe_ok_auto"],
    stale: (f) => f.thrusting,
  },
  auto_lit: { pri: 2 },
  burn_coming: now(3, {
    stale: (f, { length }) =>
      !f.map ||
      f.thrusting ||
      (f.toBurn > 0 && f.toBurn / Math.max(1, f.warp) < length),
    flash: (f) => (f.map ? [MAP] : []),
    hold: 25,
  }),
  burn_soon: now(3, {
    after: ["burn_now", "pe_ok"],
    stale: (f) => (f.auto && f.node) || f.toAp < burnNowS(f) + 6,
    wording: (f) => f.sasPrograde && "burn_soon_held",
    flash: prograde,
  }),
  burn_now: now(3, {
    after: ["pe_ok"],
    stale: (f) => (f.auto && f.node) || f.thrusting,
    flash: throttleBelow(0.95),
  }),
  burn_plan: now(3, {
    after: ["pe_ok"],
    stale: (f) => f.auto || !f.node || f.thrusting,
    flash: (f) => [...sasTo("maneuver"), ...throttleBelow(0.95)(f)],
  }),
  burn_point: now(3, {
    after: ["pe_ok"],
    stale: (f) => (f.auto && f.node) || (f.sasPrograde && f.thrusting),
    flash: (f) => [...prograde(f), ...throttleBelow(0.95)(f)],
  }),
  burn_late: now(3, {
    over: 3,
    after: ["pe_ok"],
    stale: (f) => f.vDown < 0 || (f.auto && f.node),
    flash: (f) => [
      ...(f.sasPrograde ? sasTo("stability") : [BALL]),
      ...throttleBelow(0.95)(f),
    ],
  }),
  burn_saved: now(3, {
    after: ["pe_ok"],
    stale: (f) => f.sasPrograde,
    flash: prograde,
  }),
  pe_ok: now(3, { over: 3, flash: throttleOn }), // (each second of it goes off what is left to come home with)
  pe_ok_auto: { pri: 3 },

  // To Selene and back (mission.ts says when)
  moon_can_land: trip(2, (f) => f.target !== SELENE.id),
  moon_can_orbit: trip(2, (f) => f.target !== SELENE.id),
  moon_small: trip(2, (f) => f.target !== SELENE.id),
  moon_spent: trip(3, (f) => f.target !== SELENE.id),
  moon_plan: trip(
    2,
    (f) => f.thrusting || planned(f, "intercept") || f.target !== SELENE.id,
    panel("intercept", "add"),
  ),
  moon_leave: trip(
    2,
    (f) => f.thrusting || f.auto || !planned(f, "intercept"),
    panel("warp", "auto"),
  ),
  moon_more: trip(
    2,
    (f) => f.thrusting || planned(f, "return") || !planned(f, "intercept"),
    panel("add", "circ-pe", "return"),
  ),
  moon_over: trip(3, (f) => f.enough),
  moon_now: now(3, {
    over: 2,
    ttl: 6,
    stale: (f) => f.thrusting || f.auto,
    flash: throttleBelow(0.95),
  }),
  moon_coast: trip(2, (f) => f.thrusting || f.body !== TELLUS.id, warp),
  moon_miss: offCourse,
  moon_wide: offCourse,
  moon_low: offCourse,
  moon_arrive: trip(
    3,
    (f) => f.thrusting || planned(f, "capture"),
    panel("circ-pe", "add"),
    { urgent: true },
  ),
  moon_arrive_set: trip(3, burning, panel("auto")),
  moon_low_near: trip(
    3,
    burning,
    (f) => [...sasTo("radialout"), ...throttleBelow(0.95)(f)],
    { urgent: true },
  ),
  moon_around: orbiting(),
  moon_again: orbiting(),
  moon_no_land: trip(3, (f) => f.landed, panel("return", "add")),
  moon_down: trip(
    2,
    (f) => f.landed || f.body !== SELENE.id,
    (f) => [...sasTo("retrograde"), ...(f.gear === false ? GEAR : [])],
  ),
  moon_landed: trip(2, (f) => !f.landed),
  moon_up: trip(
    2,
    (f) => f.landed,
    () => [BALL],
    { urgent: true, ttl: 8 },
  ),
  moon_home: trip(2, burning, warp),
  moon_home_high: trip(3, burning, () => sasTo("retrograde")),
  moon_home_steep: trip(3, burning, () => sasTo("prograde")),
  moon_fuel: now(3),

  // Coming home
  home_how: {
    pri: 1,
    stale: (f) => f.node || f.peAlt < f.atmoTop,
    flash: (f) => (f.sasRetro ? [] : sasTo("retrograde")),
    hold: 20,
  },
  home_drop: {
    pri: 2,
    stale: (f) => f.thrusting,
    wording: (f) => !f.home?.drops && "home_bare",
    flash: (f) => (f.home?.drops ? STAGE : []),
  },
  reentry: {
    pri: 3,
    wording: (f) => f.sasRetro && "reentry_held",
    flash: (f) => (f.sasRetro ? [] : sasTo("retrograde")),
  },
  chute_wait: {
    pri: 2,
    after: ["chute_now", "chute_open"],
    stale: (f) => !packed(f),
  },
  chute_now: now(3, {
    after: ["chute_open", "chute_torn", "chute_burned"],
    stale: (f) => !packed(f),
    flash: (f) => (packed(f) ? CHUTES : []),
  }),
  chute_stage: { pri: 3, after: ["chute_open", "chute_torn"] },
  chute_open: { pri: 2 },
  chute_torn: now(3),
  chute_burned: now(3),
  no_chute: now(3),
  overheat_hint: now(3),
  hazard_part: now(3),
  hazard_warn: now(3),
  hazard_lost: now(3),
  h_10000: height(2),
  h_5000: height(2),
  h_1000: height(2),
  h_500: height(2),
  h_100: height(2),
  h_20: height(3),
  h_10: height(3),
  h_5: height(3),
  h_3: height(3),
  h_1: height(3),
  land_fast: approach((f) => f.vDown < 3, throttleBelow(0.95)),
  land_waste: approach((f) => !f.thrusting, throttleOn),
  land_drift: approach((f) => f.drift < 2),
  land_gear: approach(
    (f) => f.gear !== false,
    (f) => (f.gear === false ? GEAR : []),
  ),
  // Airless worlds: can it be landed, and how (landing.ts says when)
  land_cleared: arrival,
  land_cleared_base: arrival,
  land_base_only: arrival,
  land_no_return: arrival,
  land_no_fuel: arrival,
  land_no_power: arrival,
  land_no_control: arrival,
  land_no_engine: arrival,
  land_no_legs: arrival,
  vac_oneway: vacuum(),
  vac_can: vacuum(vacHint),
  vac_tight: vacuum(vacHint),
  vac_no: vacuum(),
  vac_no_fuel: vacuum(),
  vac_no_thrust: vacuum(),
  vac_no_late: vacuum(),
  vac_brake_soon: now(3, {
    ttl: 12,
    stale: (f) => f.thrusting || f.landed,
    flash: (f) => (f.gear === false ? GEAR : []),
  }),
  vac_brake: now(4, {
    ttl: 5,
    stale: (f) => f.thrusting || f.landed,
    flash: throttleBelow(0.95),
  }),
  vac_brake_up: now(4, {
    ttl: 5,
    stale: (f) => f.landed || !f.noseUp,
    flash: throttleBelow(0.95),
  }),
  vac_straight: now(2, { ttl: 6, stale: (f) => f.landed || !f.thrusting }),
  // The survival pod (voice.ts says when)
  pod_away: now(3),
  pod_air_5d: now(3),
  pod_air_1d: now(3),
  pod_air_1h: now(3),
  pod_lost: now(3),
  pod_falling: now(3),
  pod_down: down,
  // On wings (pilot.ts says when): how each kind is flown, then what goes wrong
  welcome_glider: hello,
  welcome_plane: hello,
  welcome_fast: hello,
  welcome_space: hello,
  winch_on: now(2, { over: 1, ttl: 5, stale: (f) => f.height > 150 }),
  winch_off: {
    pri: 2,
    ttl: 12,
    stale: (f) => f.landed,
    flash: () => [stick("yawLeft")],
  },
  wing_rotate: now(3, {
    over: 2,
    ttl: 4,
    stale: (f) => !f.landed,
    flash: (f) => (f.landed ? [stick("pitchUp")] : []),
  }),
  wing_gear: wing(2, (f) => !f.gear, GEAR),
  wing_wide: wing(1),
  wing_cruise: wing(1, (f) => f.throttle < 0.8, [
    stick("pitchDown"),
    ...throttle("cut"),
  ]),
  wing_home: wing(2, undefined, [stick("yawLeft")]),
  wing_fuel: wing(2),
  wing_glide: wing(2, (f) => f.thrusting),
  wing_land: wing(2, (f) => f.height > 300),
  wing_flaps: wing(2, (f) => f.height > 300 || !f.wings?.flapsIn),
  // (after takeoff pilot.ts says when, after a landing in flight school the lesson)
  school_flaps_up: now(2, { ttl: 4, stale: (f) => !!f.wings?.flapsIn }),
  wing_fast: now(2, { ttl: 2, stale: (f) => f.landed || f.vDown < 0 }),
  wing_line_up: now(2, { ttl: 4, stale: (f) => f.landed }),
  wing_flare: now(3, {
    over: 2,
    ttl: 1,
    stale: (f) => f.landed,
    flash: () => [stick("pitchUp")],
  }),
  wheels_down: now(2, {
    ttl: 4,
    stale: (f) => !f.landed || f.rest,
    flash: () => [".nc-pedal|brake"],
  }),
  wing_long: runsOut(".nc-pedal|brake"),
  wing_off_left: runsOut(stick("yawRight")),
  wing_off_right: runsOut(stick("yawLeft")),
  wing_slow: mistake(stick("pitchDown"), (f) => f.stall < 0.8),
  wing_low: onTheWayIn("", (f) => f.vDown <= 0),
  wing_left: onTheWayIn(stick("yawRight"), (f) => f.height < 8),
  wing_right: onTheWayIn(stick("yawLeft"), (f) => f.height < 8),
  wing_high: mistake(stick("pitchDown"), (f) => f.tilt > 75 * DEG),
  wing_dive: {
    ...mistake(stick("pitchUp"), (f) => f.vDown < 10),
    pri: 4,
  },
  wing_sink: mistake(stick("pitchUp"), (f) => f.vDown < 4),
  wing_over: {
    ...mistake("", (f) => !!f.wings?.steady),
    pri: 4, // (no height called cuts it off)
    flash: (f) => (f.wings?.steady ? [] : sasTo("plane")),
    hold: 8,
  },
  wing_bail: now(4, { ttl: 2, stale: (f) => !f.wings?.leave || f.vDown < 15 }),
  // And to orbit on them
  space_east: wing(2, (f) => f.altitude > thickAir(f.body), [
    stick("yawRight"),
  ]),
  space_steep: now(2, {
    over: 1,
    ttl: 5,
    stale: (f) => f.tilt > 78 * DEG || !!f.wings?.rocket,
    flash: () => [stick("pitchDown")],
  }),
  space_rocket: now(3, {
    over: 2,
    ttl: 8,
    stale: (f) => f.altitude > f.atmoTop,
    flash: () => [stick("pitchUp")],
  }),
  space_skip: now(3, {
    over: 2,
    ttl: 20,
    stale: (f) => f.vDown > 0,
    flash: () => [stick("yawLeft")],
  }),
  space_entry: now(3, {
    over: 2,
    ttl: 20,
    flash: () => [stick("pitchUp")],
  }),
  touchdown_ok: down,
  touchdown_off: down,
  touchdown_away: down,
  touchdown_hard: down,
  splashdown: down,
};

/** m: how low the burn home brings the low point: where the air is DIP_AIR thick, 25 km up at home (0: it is never that thick). */
export const homeLow = (body: number) =>
  5000 * Math.round(thinTo(BODIES[body], DIP_AIR) / 5000);
const leanKm = (f: VoiceFrame, at: "half" | "level") =>
  toldKm(climbHeights(BODIES[f.body], f.altitude - f.height)[at]);

/**
 * Shown as words only: a line with no take yet (scripts/voice-manifest.json), or one whose take says another number
 * than this flight needs.
 */
export const UNRECORDED: Record<string, string | ((f: VoiceFrame) => string)> =
  {
    burn_ahead:
      "That's only half of it. One more burn at the top of the arc, or we fall back.",
    lean_45: (f) =>
      `Lean her east, a little at a time: 45 degrees by ${leanKm(f, "half")} kilometers.`,
    lean_on: "Keep leaning.",
    lean_level: (f) => `Level by ${leanKm(f, "level")}.`,
    lean_flat: (f) =>
      `The top is over ${topOff(BODIES[f.body])} seconds off. Nose to the horizon until it isn't.`,
    // (25 km at home; the take still says 30)
    home_how: (f) =>
      `Ready to go home? SAS to retrograde, and burn till periapsis is down to ${homeLow(f.body) / 1000} kilometers.`,
    vac_brake_up:
      "Now! Full throttle, and hold her nose up above retrograde till she stops falling.",
  };

export const lessonLine = (id: string) => /^(room|map)_/.test(id);
/**
 * Is it said? With flight help off, or none here, only a lesson's lines are, which have their own Skip.
 */
export const said = (id: string, help: boolean) => help || lessonLine(id);

/** Unlisted lines are facts; every crash line cuts in. */
export const rule = (id: string): Rule =>
  LINES[id] ?? (id.startsWith("crash") ? now(4) : { pri: 1 });
