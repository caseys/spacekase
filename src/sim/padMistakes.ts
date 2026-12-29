/**
 * Mistakes on the pad, as plain sums (adversity plan, piece A). Nothing here moves anything: flight.ts asks and acts.
 * Graded: a warning, then what stands out burns off (tearing.ts, whatBurns), then the ship itself.
 */

/** s a ship at full throttle needs to take the pad's heat from none to all. */
export const HEAT_S = 30;
/** s the pad takes to shed all of it with the engines off (at full throttle the engines still win). */
export const COOL_S = 60;
/** Heat (0 to 1) at which it is said, and at which the first parts burn off (whatBurns: the rest follow as it climbs). */
export const HEAT_WARN = 0.5;
export const HEAT_LAST = 0.85;
export const HEAT_PARTS = 0.7;
/** s at the top, with nothing left to burn off, before the ship goes. */
export const HEAT_GRACE = 3;

/** The pad's heat (0 to 1) after dt s with engines at this throttle (0 to 1, their mean): a low throttle cools it, as it should. */
export const heatAfter = (heat: number, throttle: number, dt: number) =>
  Math.min(1, Math.max(0, heat + dt * (throttle / HEAT_S - 1 / COOL_S)));

/** The tower feeds a ship's power until its umbilicals go, or its engines are lit: after that it lives on its own battery. */
export const groundPowered = (
  pad: { held: boolean; armsAway: boolean } | null,
  lit: boolean,
) => !!pad?.held && !pad.armsAway && !lit;

/** What the HUD says, and behind its "i". Null: nothing to say. */
export function padHeatNote(
  heat: number,
): { text: string; why: string } | null {
  if (heat < HEAT_WARN) return null;
  return {
    text: `Engines hot ${Math.round(heat * 100)}%`,
    why: "Engines left running on the pad heat it and themselves. Throttle down or cut them, or lift off. Past 70% what sticks out near the engines burns off; at 100% the ship is lost.",
  };
}

/** What the pad's heat has come to, for one ship: how long at the top, and when a part last burned off. */
export class PadHeat {
  private over = 0;
  private last = -Infinity;
  /**
   * One step. pad.heat is kept. burnable: the part that may burn off at this heat (-1: none). Says what is said (if
   * anything), the part that burns off now (-1: none), and whether the ship is lost.
   */
  step(
    pad: { heat?: number },
    burn: number,
    dt: number,
    t: number,
    burnable: (heat: number) => number,
  ): { say?: string; part: number; lost?: string } {
    const was = pad.heat ?? 0;
    const now = (pad.heat = heatAfter(was, burn, dt));
    this.over = now >= 1 ? this.over + dt : 0;
    const crossed = (l: number) => was < l && now >= l;
    const part = now >= HEAT_PARTS && t - this.last >= 2 ? burnable(now) : -1;
    if (part >= 0) this.last = t;
    return {
      say: crossed(HEAT_LAST)
        ? "Engines about to fail: cut them now"
        : crossed(HEAT_WARN)
          ? "Engines are heating the pad: throttle down or cut them"
          : undefined,
      part,
      lost:
        part < 0 && this.over > HEAT_GRACE
          ? "Vessel destroyed: engines left running on the pad overheated. Backspace to reset."
          : undefined,
    };
  }
}

/** What is said when staging fires n parachutes on the pad (stage is the number the player sees). */
export const chuteNote = (n: number, stage: number) =>
  `Stage ${stage} fired ${n} parachute${n > 1 ? "s" : ""} on the pad: ${n > 1 ? "they lie" : "it lies"} in a heap. Move ${n > 1 ? "them" : "it"} to a later stage; someone outside can repack`;

/** Mean of these throttles (0 with none). */
export const meanOf = (xs: number[]) =>
  xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0;

/** What is said when these parts burn off. */
export const burnedNote = (names: string[]) =>
  `${names.join(", ")} burned off by the engines' heat on the pad`;
