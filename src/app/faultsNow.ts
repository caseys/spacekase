import { folds, partDef, type PartDef } from "../vessel/catalog";
import { powerOf } from "../vessel/power";
import type { Compiled } from "../vessel/craft";
import { faultLevels, type Levels, type System } from "../sim/faults";
import type { Snapshot } from "../sim/protocol";
import type { Readout } from "../ui/hud";

/** The air in the cabin for its gauges, 1 is normal; null: nobody aboard to breathe it. A cabin let out (cabinAir.ts) reads empty. */
export const cabinAirNow = (s: Snapshot) =>
  s.crew.aboard.length
    ? (s.cabin ?? (s.crew.helmets ? { pressure: 0 } : { pressure: 1 }))
    : null;
const kPa = (p: number) => `${Math.round(p * 101)} kPa`;

/** Cabin pressure, for the STORES page (nothing: nobody aboard). */
export function cabinRows(s: Snapshot): Readout[] {
  const air = cabinAirNow(s);
  if (!air) return [];
  return [
    {
      label: "CABIN AIR",
      value: kPa(air.pressure),
      level: air.pressure,
      low: air.pressure < 0.8,
      system: "cabin",
      title: "Cabin pressure. A leak makes it fall, and this meter flash.",
    },
  ];
}
/** The same for the cabin's boards (Deck.num and Deck.text); nothing to add without crew. */
export function cabinDeck(s: Snapshot) {
  const air = cabinAirNow(s);
  return {
    num: (air ? { cabin: air.pressure } : {}) as Record<string, number>,
    text: (air ? { cabin: kPa(air.pressure) } : {}) as Record<string, string>,
  };
}

// ---- The moment a part goes ----

/**
 * What jolts when a part is lost: a system's meters, lamps that flicker before they go dead ("lamps": all of them), or the
 * picture of a docking or hull camera, which breaks up.
 */
export type Struck =
  System | "legs" | "chute" | "lamps" | "dock" | "camera" | `engine:${number}`;
/** s of the ship's clock at its worst, and until it has settled. */
const WORST = 1.5;
const SETTLED = 5;
const BLINK = 0.3;
const struck = new Map<Struck, number>(); // when each was last struck

/** What shows the loss of part i, by what the part is. engines: the parts behind the engine switches, in their order. */
function shownBy(d: PartDef, i: number, engines: number[]): Struck[] {
  const out: Struck[] = [];
  const power = powerOf(d);
  if (d.modules?.["comms.antenna"]) out.push("comms");
  if (power && (power.store || power.make)) out.push("power");
  const n = engines.indexOf(i);
  if (n >= 0) out.push(`engine:${n + 1}`);
  else if (d.kind !== "engine" && (d.prop > 0 || d.rcs)) out.push("fuel");
  if (d.kind === "leg" || folds(d)) out.push("legs");
  if (d.kind === "chute") out.push("chute");
  if (d.kind === "shield") out.push("heat");
  if (d.kind === "dock") out.push("dock");
  if (d.modules?.camera) out.push("camera");
  return out.length ? out : ["hull"];
}

/** Parts have gone, at t (ship's clock, s). split: a whole half of the ship, whose engine numbers go with it. */
export function partsGone(
  parts: Iterable<number>,
  craft: Compiled,
  engines: number[],
  t: number,
  split = false,
) {
  const hit = new Set<Struck>(split ? ["lamps"] : []);
  for (const i of parts)
    for (const k of shownBy(
      partDef(craft.parts[i].def),
      i,
      split ? [] : engines,
    ))
      hit.add(k);
  for (const k of hit) struck.set(k, t);
  return hit;
}

/** What is still shaken at t, and how badly. */
export function shaken(t: number) {
  const now = new Map<Struck, 2 | 3>();
  for (const [k, at] of struck) {
    const age = t - at;
    if (age < 0 || age >= (k === "lamps" ? BLINK : SETTLED)) struck.delete(k);
    else now.set(k, age < WORST ? 3 : 2);
  }
  return now;
}
const isLamp = (k: Struck) =>
  k === "legs" || k === "chute" || k === "lamps" || k.startsWith("engine:");
const isSystem = (k: Struck): k is System =>
  !isLamp(k) && k !== "dock" && k !== "camera";
/** The lamps to flicker at t. */
export const flickering = (t: number) => [...shaken(t).keys()].filter(isLamp);

/** The share of its panels and of its antennas that are lost (torn or broken), 0..1: worked out again only when something changed. */
let lostKey = "";
let lostShare = { sun: 0, ant: 0 };
function lostParts(
  s: Snapshot,
  craft: Compiled,
  torn: ReadonlySet<number>,
  onShip: (i: number) => boolean,
) {
  const key = `${craft.parts.length}:${s.stageIdx}:${torn.size}:${s.broken.length}`;
  if (key === lostKey) return lostShare;
  lostKey = key;
  const n = { sun: [0, 0], ant: [0, 0] };
  craft.parts.forEach((p, i) => {
    if (!onShip(i)) return;
    const d = partDef(p.def);
    const kind =
      d.power?.source === "sun"
        ? n.sun
        : d.modules?.["comms.antenna"]
          ? n.ant
          : null;
    if (!kind) return;
    kind[0]++;
    if (torn.has(i) || s.broken.includes(i)) kind[1]++;
  });
  return (lostShare = {
    sun: n.sun[0] ? n.sun[1] / n.sun[0] : 0,
    ant: n.ant[0] ? n.ant[1] / n.ant[0] : 0,
  });
}
/** Which systems are failing and how badly, from what the snapshot says: the cockpit's meters glitch for them (render/glitch.ts). */
export function faultsNow(
  s: Snapshot,
  heat: number,
  ship: {
    craft: Compiled;
    torn: ReadonlySet<number>;
    onShip: (i: number) => boolean;
    blackout: boolean;
  },
): Levels {
  const lost = lostParts(s, ship.craft, ship.torn, ship.onShip);
  const levels = faultLevels({
    listed: s.faults,
    power: s.power?.level,
    sunLost: lost.sun,
    antLost: lost.ant,
    blackout: ship.blackout,
    heat,
    broken: s.broken.length,
    torn: ship.torn.size,
    stress: s.stress,
    cabin: s.cabin,
  });
  for (const [k, level] of shaken(s.t)) {
    if (isSystem(k) && level > (levels[k] ?? 0)) levels[k] = level;
  }
  return levels;
}

let heard: Levels = {};
/** True once when a system has just got bad (level 2 or more): the cockpit buzzes (the audio cue 'glitch'). */
export function glitchStarted(now: Levels): boolean {
  let start = false;
  for (const k of Object.keys(now) as System[])
    if ((now[k] ?? 0) >= 2 && (heard[k] ?? 0) < 2) start = true;
  heard = { ...now };
  return start;
}
