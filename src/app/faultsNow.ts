import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { faultLevels, type Levels, type System } from "../sim/faults";
import type { Snapshot } from "../sim/protocol";
import type { Readout } from "../ui/hud";

/** The air in the cabin for its gauges, 1 is normal; null: nobody aboard to breathe it. A cabin let out (cabinAir.ts) reads empty. */
export const cabinAirNow = (s: Snapshot) =>
  s.crew.aboard.length
    ? (s.cabin ??
      (s.crew.helmets
        ? { pressure: 0, oxygen: 0 }
        : { pressure: 1, oxygen: 1 }))
    : null;
const kPa = (p: number) => `${Math.round(p * 101)} kPa`;
const o2 = (o: number) => `${Math.round(o * 21)}%`;

/** Cabin pressure and oxygen, for the STORES page (nothing: nobody aboard). */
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
    {
      label: "CABIN O2",
      value: o2(air.oxygen),
      level: air.oxygen,
      low: air.oxygen < 0.8,
      system: "oxygen",
      title: "Oxygen in the cabin air. Flashing: it is going.",
    },
  ];
}
/** The same for the cabin's boards (Deck.num and Deck.text); nothing to add without crew. */
export function cabinDeck(s: Snapshot) {
  const air = cabinAirNow(s);
  return {
    num: (air ? { cabin: air.pressure, oxygen: air.oxygen } : {}) as Record<
      string,
      number
    >,
    text: (air
      ? { cabin: kPa(air.pressure), oxygen: o2(air.oxygen) }
      : {}) as Record<string, string>,
  };
}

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
  return faultLevels({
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
