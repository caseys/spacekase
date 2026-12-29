import type { Levels, System } from "../sim/faults";
import type { Deck } from "./consoles";
import { anyFault, glitch } from "./glitch";

/**
 * Which of the boards' dials, lamps and figures are the systems' (names in Deck.num, .lit and .text). A failing system
 * throws its needles about, flickers its lamps and drops its figures out, by the one look in glitch.ts.
 */
const OF: Record<System, { num: string[]; lit: string[]; text: string[] }> = {
  power: {
    num: ["battery", "power"],
    lit: ["sun", "BATT"],
    text: ["battery", "power"],
  },
  comms: {
    num: ["signal", "link"],
    lit: ["heard", "home", "antennas"],
    text: ["link"],
  },
  heat: { num: ["heat"], lit: ["HEAT"], text: ["heat"] },
  fuel: { num: ["fuel", "rcs"], lit: ["FUEL"], text: ["fuel", "rcs"] },
  cabin: { num: ["cabin"], lit: [], text: ["cabin"] },
  hull: { num: ["load"], lit: ["broken", "LOAD"], text: ["load"] },
};
/** How far a needle is thrown at most, of its whole sweep. */
const THROW = 0.3;

/** Change what the boards will show (in place), for time t in s. Nothing to do while nothing fails. */
export function glitchDeck(
  d: Deck,
  faults: Levels,
  t: number,
  blink: string[] = [],
) {
  // (a lamp whose part has just gone flickers before it goes dead; "lamps": the lot of them, once)
  blink.forEach((k, i) => {
    if (k === "lamps") for (const name in d.lit) d.lit[name] &&= false;
    else {
      const l = glitch("power", 3, t, 40 + i);
      d.lit[k] = !l.out && !l.dim;
    }
  });
  if (!anyFault(faults)) return;
  for (const system of Object.keys(faults) as System[]) {
    const level = faults[system];
    const of = OF[system];
    of.num.forEach((k, i) => {
      if (d.num[k] === undefined) return;
      const l = glitch(system, level, t, i);
      // (a needle at the stop is thrown the other way, so that it shows)
      const v = d.num[k];
      const jolt = l.dx * THROW * (1 - 0.5 * l.dim);
      d.num[k] = l.out
        ? 0
        : Math.max(0, Math.min(1, v + jolt < 0 ? v - jolt : v + jolt));
    });
    of.lit.forEach((k, i) => {
      if (!d.lit[k]) return; // (null: the ship has none; false: nothing to put out)
      const l = glitch(system, level, t, 8 + i);
      if (l.out || l.dim > 0.6) d.lit[k] = false;
    });
    of.text.forEach((k, i) => {
      if (d.text[k] === undefined || d.text[k] === "NONE") return;
      if (glitch(system, level, t, 16 + i).out) d.text[k] = "--";
    });
    if (system === "fuel")
      d.tanks?.forEach((x, i) => {
        const l = glitch(system, level, t, 24 + i);
        x.level = l.out ? 0 : Math.max(0, Math.min(1, x.level + l.dx * THROW));
        if (l.out) x.amount = "--";
      });
  }
}
