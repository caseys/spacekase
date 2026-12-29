/**
 * The next step of a flight, whatever is flown: what the one button for it says and does, on a phone (dockNow.ts), in the
 * Staging palette and in the cockpit (render/cockpitPanel.ts); and for planes and gliders, what they have in place of stages.
 */
import type { Snapshot } from "../sim/protocol";
import type { EnvData } from "../ui/environment";
import type { NavData } from "../ui/navCluster";
import { step, type Power, type Step } from "../ui/nextStep";
import { attachedAt } from "../vessel/craft";
import { onBoard } from "../vessel/fuelCheck";
import { autoDock, craft, flownItems } from "./ctx";
import { portNow } from "./docking";
import { inTime } from "./dockNow";
import { phasesNow } from "./targeting";

/** What it goes by: stages; or it has wings and nothing to drop, and is started, or towed up. */
export type Goes = "stages" | "engine" | "winch";
export const goesBy = (s: Snapshot): Goes =>
  !s.plane || flownItems.some((l) => l.some((i) => i.kind !== "ign"))
    ? "stages"
    : craft.engines.length
      ? "engine"
      : "winch";

/** Down, with a parachute still open: a stage cuts it. */
const canopyDown = (s: Snapshot) =>
  !s.pad && (s.ground || s.mode === "landed") && s.chutes.some((f) => f > 0);

/** What firing the next stage does now (Space). Null: there is none left. */
export function stageStep(s: Snapshot): Step | null {
  if (s.cable)
    return s.cable === "ready"
      ? step("stage", "START", "go")
      : step("stage", "RELEASE", "go");
  if (canopyDown(s)) return step("stage", "CUT", "go");
  if (s.stageIdx >= craft.nStages) return null;
  if (s.pad?.held && s.pad.seq < 6) return step("stage", "LAUNCH", "fire");
  const has = new Set(flownItems[s.stageIdx]?.map((i) => i.kind));
  return has.has("sep")
    ? step("stage", "DROP", "fire")
    : has.has("fair")
      ? step("stage", "FAIRING", "fire")
      : has.has("ign")
        ? step("stage", "START", "go")
        : step("stage", "CHUTES", "warn");
}

/** Is there a stage left that lets go of something? */
export const dropsMore = (s: Snapshot) =>
  flownItems.slice(s.stageIdx).some((l) => l.some((i) => i.kind === "sep"));

/** For the cockpit's button. With nothing left to do it keeps the name of what it was for. */
export function cockpitStep(s: Snapshot) {
  const by = goesBy(s);
  const now = stageStep(s);
  const spent = { stages: "STAGE", engine: "START", winch: "RELEASE" }[by];
  return { by, word: now?.word ?? spent, ready: !!now };
}

/** An engine to throttle. */
export const throttles = (s: Snapshot) =>
  !!s.drive ||
  craft.engines.some(
    (e) => e.throttleable && attachedAt(craft, e.seg, s.stageIdx),
  );

/** Down a pillar of fire, with legs to land on. */
export const landing = (s: Snapshot, nav: NavData, env: EnvData) =>
  env.flying && nav.radar !== null && nav.verticalSpeed < -0.5 && !s.plane;

/** A plane is on its way down: it stays so through a bump. And its wheels have been folded since it left the ground. */
let sinks = false;
let folded = false;

/** crew: how many are aboard and can go out. */
export function stepNow(
  s: Snapshot,
  nav: NavData,
  env: EnvData,
  crew: number,
): Step | null {
  const k = s.stageIdx;
  const stage = stageStep(s);
  const brake = step("brake", "BRAKE");
  const gear = nav.gear
    ? step("gear", "GEAR UP")
    : nav.gear === false
      ? step("gear", "GEAR DOWN")
      : null;
  const out = step("crew", "GO OUT", "out");
  if (autoDock) return step("dock", "STOP", "on");
  if (portNow(s.t) && nav.rcs !== null) return step("dock", "DOCK");
  if (nav.drive) return brake;
  if (nav.verticalSpeed < -1.5) sinks = true;
  else if (nav.verticalSpeed > 1 || !env.flying) sinks = false;
  if (!env.flying || nav.plane?.rolls) folded = false;
  else if (nav.gear === false) folded = true;
  if (nav.plane?.rolls)
    // On the runway: what starts it (the winch, the engine), then the brake.
    return s.cable || k === 0 ? (stage ?? brake) : brake;
  if (nav.plane && env.inAir && env.flying) {
    if (typeof s.cable === "object") return stage; // (lets go of it)
    if (k === 0 && stage && throttles(s) && !s.engineLit) return stage;
    const up = nav.radar ?? Infinity;
    // (wheels out again, or near the ground with them: it is coming in to land. A glider sinks all the time)
    if (nav.gear && !(sinks && (folded || up < 150))) return gear;
    const low = up < 1500;
    if (nav.gear === false && sinks && low) return gear;
    if (stage && throttles(s) && !(sinks && low)) return stage;
    // (gear down, coming in: the brake is next)
    return nav.airbrake !== null || nav.gear ? brake : (gear ?? stage);
  }
  // (not at a speed that would tear it: the ship menu has it for whoever wants it then)
  const slow = nav.radar !== null || nav.surfaceSpeed < 350;
  if (
    env.flying &&
    env.inAir &&
    nav.verticalSpeed < -2 &&
    slow &&
    nav.chutes === false
  )
    return step("chute", "CHUTES", "warn");
  // (its legs out, the next thing is the ground)
  if (landing(s, nav, env) && nav.gear !== null) return nav.gear ? null : gear;
  /** There is more in the next stage than a parachute. */
  const more = phasesNow(s).some((p) => p.k > k && p.dv > 1);
  if (canopyDown(s)) return stage;
  if (!env.flying && !s.pad && !more && crew) return out;
  // A parachute wound round the ship: somebody has to go out to it, and only where it coasts.
  if (crew && !env.inAir && s.chutes.includes(-3)) return out;
  // (only parachutes left, and not in the air to open them: they can wait)
  if (stage && !(stage.word === "CHUTES" && env.flying)) return stage;
  if (crew && (env.orbiting || !env.flying)) return out;
  if (env.flying && gear) return gear;
  return nav.rcs !== null ? step("rcs", "RCS", nav.rcs ? "on" : "") : stage;
}

/** The fuel as last weighed, and what goes out of the tanks, kg/s. */
let weighed = { gen: -1, t: 0, kg: 0, rate: 0 };
function lasts(s: Snapshot, kg: number): string {
  const was = weighed;
  const dt = s.t - was.t;
  if (s.gen !== was.gen || dt < 0 || dt > 60 || kg > was.kg + 0.01)
    weighed = { gen: s.gen, t: s.t, kg, rate: 0 };
  else if (dt >= 3)
    weighed = { gen: s.gen, t: s.t, kg, rate: (was.kg - kg) / dt };
  const { rate } = weighed;
  return s.engineLit && rate > 1e-6
    ? inTime(kg / rate)
        .join(" ")
        .trim()
    : "—";
}

/** Null: it goes by stages. */
export function powerNow(s: Snapshot): Power | null {
  const by = goesBy(s);
  if (by === "stages") return null;
  if (by === "winch") {
    const pull = typeof s.cable === "object" ? s.cable.pull : null;
    return {
      title: "Winch",
      what: "Cable",
      state: pull !== null ? "On" : s.cable ? "Ready" : "Off",
      on: pull !== null,
      fuel: null,
      time: "—",
      pull,
    };
  }
  const names = new Map<string, number>();
  for (const i of flownItems.flat())
    names.set(i.name, (names.get(i.name) ?? 0) + i.n);
  let kg = 0;
  let cap = 0;
  for (const x of onBoard(craft, s.prop, s.stageIdx).values()) {
    kg += x.kg;
    cap += x.cap;
  }
  return {
    title: "Engine",
    what: [...names].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", "),
    state: s.engineLit ? "Running" : "Off",
    on: s.engineLit,
    fuel: cap > 0 ? kg / cap : null,
    time: lasts(s, kg),
    pull: null,
  };
}
