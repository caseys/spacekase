/**
 * app/sink.ts: the cockpit's SINK key, an autopilot that lets the ship down, and the LAND page.
 *
 * What it is for: while `sinking` (ctx) is on, `sinkDown` is called with each reading of the
 * controls and sets the rate of descent by height, slower as the ground nears, within what the
 * engines can hold (`enginePush`, `spareLift`) and what the legs stand (`stands`, in ctx, worked
 * out again each second). `cantSink` says why it can't be started, `endSink` ends it, and
 * `landNow` is what the cockpit's LAND page shows.
 *
 * What it owns: `sinkFast`, `sinkDry`, `sinkAsked`. main.ts writes them through their setters
 * when the SINK key is pressed (cockpit.onAct).
 *
 * Who calls it: main.ts calls `wireSink` where the section stood, handing in `onShip`, `setWarp`
 * and `seenDown`; its body gives `stands` its first value, as that line did there. readControls
 * calls `sinkDown`; the cockpit's readouts call `landNow`, `sinkHas`, `sinkNeeds` and `feetUp`.
 */
import { lands } from "../sim/difficulty";
import { fueled } from "../vessel/feed";
import {
  type Body,
  BODIES,
  burnsLike,
  atmospheres,
  density as densityAt,
  surfaceVelocity,
} from "../sim/bodies";
import { Vec3, dot, len, norm, sub, qRotate } from "../sim/vec";
import { surfaceHeight, surfaceNormal, groundUnder } from "../terrain/height";
import { type Snapshot } from "../sim/protocol";
import {
  craft,
  setSinking,
  setHoldRate,
  control,
  taken,
  setStands,
  verdict,
  simGen,
  stands,
  sinking,
  warpIdx,
  patches,
} from "./ctx";
import { airShare } from "../vessel/engineAir";
import { ispIn } from "../vessel/craft";
import { HOME_AIR, inAir } from "../vessel/curve";
import { showMsg } from "./simLink";
import { engineNow } from "./switched";
import { SAFE_SPEED, MAX_TILT, SAFE_SPEED_TOUGH } from "../sim/limits";
import { landerOf } from "../vessel/lander";
import { steepest, groundEnd } from "../sim/landing";
import { type LandNow } from "../render/cockpitPages";
import { stateAt } from "../sim/predict";
import { atBody } from "../sim/axis";
import { lostIn } from "../sim/switches";
/** What this needs of main.ts, handed in by wireSink. */
export interface SinkHooks {
  onShip: (i: number) => boolean;
  setWarp: (i: number) => void;
  seenDown: (s: Snapshot) => (w: Vec3) => Vec3;
}
let onShip: SinkHooks["onShip"];
let setWarp: SinkHooks["setWarp"];
let seenDown: SinkHooks["seenDown"];

const slopeAt = (B: Body, d: Vec3) =>
  B.ocean && surfaceHeight(B.id, d, B.radius) <= 0
    ? 0
    : (Math.acos(Math.min(1, dot(surfaceNormal(B.id, d, B.radius, 8), d))) *
        180) /
      Math.PI;
/** What its engines, as they are switched, can give so high up, N: where it is, or elsewhere. As Flight.engineThrust has it. */
export function enginePush(s: Snapshot, alt?: number) {
  const B = BODIES[s.body];
  const density = alt === undefined ? s.density : densityAt(B, alt);
  const pressed = atmospheres(B, alt ?? len(s.r) - B.radius, density);
  return craft.engines.reduce((sum, e) => {
    const { on, limit } = engineNow(e.part);
    const rho = density / HOME_AIR;
    if (
      !e.throttleable ||
      e.stage < 0 ||
      e.stage >= s.stageIdx ||
      !onShip(e.part) ||
      !fueled(craft, e, s.stageIdx, s.prop) ||
      !on
    ) {
      return sum;
    }
    const holds = e.air?.oxygen ? burnsLike(B, rho) : rho;
    const breath = e.air && (holds <= 0 ? 0 : airShare(e.air, s.mach, holds));
    const isp = ispIn(e, pressed);
    return sum + e.thrustVac * (breath ?? isp / e.ispVac) * limit;
  }, 0);
}
/** What its engines, as they are switched, can slow its fall by, m/s²: here or down on the ground, whichever is less. Below 0: they can't carry it. */
function spareLift(s: Snapshot) {
  const B = BODIES[s.body];
  const least = Math.min(
    enginePush(s),
    enginePush(s, len(s.r) - B.radius - feetUp(s)),
  );
  return least / s.mass - B.mu / dot(s.r, s.r);
}
const canHover = (s: Snapshot) =>
  spareLift(s) > (0.05 * BODIES[s.body].mu) / dot(s.r, s.r);
/** Why it can't be let down by itself now, or null. */
export function cantSink(s: Snapshot): string | null {
  const l = landNow(s);
  return l.down
    ? "It is down already"
    : s.plane
      ? "Wings have to be flown down"
      : !canHover(s)
        ? "The engines can't carry it: SINK needs more thrust than its weight"
        : l.height > 10_000 || Math.hypot(...l.drift) > 150
          ? "SINK is for the last part: under 10 km, and 150 m/s sideways"
          : l.fall > 3 && l.fall ** 2 > 1.7 * spareLift(s) * l.height
            ? "It is falling too fast for its engines to stop it from here"
            : l.tilt > 45 &&
                l.height <
                  12 * Math.max(0, l.fall) +
                    72 * (BODIES[s.body].mu / dot(s.r, s.r))
              ? "It leans too far for that so low: point the nose up first"
              : sinkHas(s) < 1.05 * sinkNeeds(s, l, true)
                ? `Not enough fuel to come down on the engines: it takes ${Math.ceil(1.05 * sinkNeeds(s, l, true))} m/s, and has ${Math.floor(sinkHas(s))}`
                : null; // (the engine can't hold it until it has turned, about 12 s)
}
/** SINK is over. The ship is left hovering if it is still on altitude hold. */
export function endSink(why?: string) {
  setSinking(false);
  setHoldRate(0);
  if (control.hold !== null) sinkAt(0);
  if (why) showMsg(why);
}
/** The computer's own doing, not an order: it goes on if control is lost. */
function sinkAt(rate: number, push = 0) {
  control.hold = rate;
  control.holdPush = push;
  if (taken) {
    taken.hold = rate;
    taken.holdPush = push;
  }
}
/** How far its feet (s.r is the bottom of the stack) are above the ground, or the pad's deck, m. */
export function feetUp(s: Snapshot) {
  return (
    len(s.r) -
    BODIES[s.body].radius -
    groundUnder(s.body, atBody(BODIES[s.body], s.t, s.r))
  );
}
function standsNow(s: Snapshot) {
  const m = verdict?.body === s.body ? verdict.margins : null;
  const key = `${simGen} ${s.stageIdx} ${Math.floor(performance.now() / 1000)}`;
  if (key !== stands.key) {
    const x = landerOf(craft, s, lostIn(s.switches))?.stages[0];
    setStands({
      safe: x?.safe ?? lands(SAFE_SPEED),
      most: x ? steepest(x) : MAX_TILT,
      key,
    });
  }
  return {
    safe: m?.touchdown.safe ?? stands.safe,
    most: m?.slope?.most ?? stands.most,
  };
}
/** It is short of fuel for SINK, so it comes down as fast as it can stand; what it said last; when it last looked. */
export let sinkFast = false;
export const setSinkFast = (v: typeof sinkFast) => (sinkFast = v);
export let sinkDry = false;
export const setSinkDry = (v: typeof sinkDry) => (sinkDry = v);
export let sinkAsked = 0;
export const setSinkAsked = (v: typeof sinkAsked) => (sinkAsked = v);
/**
 * How fast to come down, h m up: along a curve it can brake on, to a soft touchdown over the last few metres.
 * The braking is kept to what altitude hold follows closely (Flight.updateHold).
 */
function sinkRate(h: number, spare: number, safe: number, fast: boolean) {
  const { soft, brakes, most } = sinkCurve(spare, safe, fast);
  return Math.min(
    most,
    Math.sqrt(soft * soft + 2 * brakes * Math.max(0, h - 3)),
  );
}
function sinkCurve(spare: number, safe: number, fast: boolean) {
  const soft = fast ? safe / 2 : safe >= SAFE_SPEED_TOUGH ? 2 : 1;
  const brakes = fast ? Math.min(0.8 * spare, 4) : Math.min(0.7 * spare, 2.5);
  return { soft, brakes, most: fast ? 80 : 40 };
}
/** m/s its engines have to give for coming down like that from here: flown through in steps, without the help of any air. */
export function sinkNeeds(s: Snapshot, l: LandNow, fast: boolean) {
  const spare = spareLift(s);
  const g = BODIES[s.body].mu / dot(s.r, s.r);
  const dt = 0.25;
  let h = l.height;
  let v = l.fall;
  let dv = Math.hypot(...l.drift);
  for (let i = 0; h > 0 && i < 4000; i++) {
    const push = Math.max(
      0,
      Math.min(g + spare, g + (v - sinkRate(h, spare, l.safe, fast)) / 0.5),
    );
    dv += push * dt;
    v += (g - push) * dt;
    h -= Math.max(0.2, v) * dt;
  }
  return dv;
}
/** m/s the engines lit now still have, in the air there is. Infinity: they aren't of a kind to count it for. */
export function sinkHas(s: Snapshot) {
  const e = landerOf(craft, s, lostIn(s.switches))?.stages[0]?.engine;
  return e
    ? inAir(
        e.dv,
        (e.dv * e.FSL) / e.F,
        atmospheres(
          BODIES[s.body],
          len(s.r) - BODIES[s.body].radius,
          s.density,
        ),
      )
    : Infinity;
}
export function sinkDown(s: Snapshot) {
  if (!sinking) {
    control.holdPush = 0;
    return;
  }
  if (
    s.ground ||
    s.mode === "destroyed" ||
    control.hold === null ||
    control.sas !== "detranslate"
  )
    return endSink();
  if (warpIdx > 0 || s.warpTarget !== null) {
    if (warpIdx > 0) showMsg("No time warp while SINK is on");
    setWarp(0);
  }
  if (!canHover(s))
    return endSink("The engines can't carry it any more: SINK is off");
  const l = landNow(s);
  const now = performance.now();
  if (now - sinkAsked > 1000 && l.height > 3) {
    sinkAsked = now;
    const has = sinkHas(s);
    if (!sinkFast && has < 1.25 * sinkNeeds(s, l, false)) {
      sinkFast = true;
      showMsg("Short of fuel: coming down faster");
    } else if (sinkFast && !sinkDry && has < sinkNeeds(s, l, true)) {
      sinkDry = true;
      showMsg("The fuel won't last to the ground");
    }
  }
  const h = feetUp(s);
  const spare = spareLift(s);
  const rate = sinkRate(h, spare, l.safe, sinkFast);
  const { brakes, most } = sinkCurve(spare, l.safe, sinkFast);
  sinkAt(
    -rate,
    h > 3 && rate < most && l.fall > 0.7 * rate ? (brakes * l.fall) / rate : 0,
  );
}
/** For the cockpit's LAND page. */
export function landNow(s: Snapshot): LandNow {
  const B = BODIES[s.body];
  const up = norm(s.r);
  const under = atBody(B, s.t, up);
  const vs = sub(s.v, surfaceVelocity(B, s.r));
  const rise = dot(vs, up);
  const look = seenDown(s);
  const side = look(vs);
  const nose = dot(qRotate(s.q, [0, 1, 0]), up);
  const height = s.ground ? 0 : Math.max(0, feetUp(s));
  const path =
    height > 1000 && verdict?.body === s.body ? groundEnd(patches) : null;
  const spot = path?.body === s.body ? stateAt(patches, path.t1) : null;
  return {
    body: B.name,
    down: s.ground,
    water: B.ocean && surfaceHeight(B.id, under, B.radius) <= 0,
    height,
    fall: s.ground ? 0 : -rise,
    drift: s.ground ? [0, 0] : [side[0], side[1]],
    tilt: (Math.acos(Math.max(-1, Math.min(1, nose))) * 180) / Math.PI,
    slope: slopeAt(B, spot ? norm(atBody(B, path!.t1, spot.r)) : under),
    there: !!spot,
    ...standsNow(s),
    end:
      verdict?.body === s.body
        ? {
            kind: verdict.kind,
            why: verdict.why,
            in: verdict.t - s.t,
            brake:
              verdict.brakeAt === null || -rise < (sinking ? 45 : 5)
                ? null
                : verdict.brakeAt - s.t,
          }
        : null,
    mount: Math.sqrt(craft.area[s.stageIdx] / Math.PI) + 0.5,
    still: control.sas === "detranslate",
    sinks: sinking,
  };
}
/** Called once by main.ts, where this code used to stand. */
export function wireSink(hooks: SinkHooks) {
  ({ onShip, setWarp, seenDown } = hooks);
  setStands({ safe: lands(SAFE_SPEED), most: MAX_TILT, key: "" });
}
