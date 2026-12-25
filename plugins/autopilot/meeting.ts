import type { Parts } from "../../src/gate/surface";
import type { FlightState } from "../../src/plugins/api";
import type { Cost } from "./modes";
import { SETTLE, sleep } from "./pilot";

// Meeting a target round the same body: the game's own planner (plan_to_target), asked for the fast way (Intercept, there
// within a few orbits) or the slow one (Phasing). It is planned as soon as the mode is chosen, so that the map shows the way
// and the tab what it costs, before the player says Go.

export type Meeting = "intercept" | "phasing";
/** Intercept: be there within so many orbits. */
const QUICK = 3;

/** The target is a ship (not a planet or moon): only then is there a place beside it to aim for. */
export const isShip = (ctx: Parts, s: FlightState) =>
  !!s.target &&
  !!ctx.world.ships?.some((x) => !x.flying && x.name === s.target);

/** What is planned now comes to. */
export function plannedCost(s: FlightState): Cost | null {
  const last = s.plan.at(-1);
  if (!last) return null;
  return {
    dv: s.plan.reduce((n, b) => n + Math.abs(b.delta_v), 0),
    time: last.starts_in + last.seconds,
  };
}

/** Plans it, in place of what was planned. Null: done, or called off; otherwise why it can't be. */
export async function planMeeting(
  ctx: Parts,
  kind: Meeting,
  offset: number | null,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    let s: FlightState | null = await ctx.ship.flightState();
    while (s && s.burns > 0 && !signal?.aborted) {
      await ctx.ship.deleteBurn();
      await sleep(SETTLE);
      s = await ctx.ship.flightState();
    }
    if (signal?.aborted) return null;
    await ctx.ship.planToTarget({
      what: "intercept",
      ...(offset !== null ? { offset_m: offset } : {}),
      ...(kind === "intercept" ? { within_orbits: QUICK } : {}),
    });
    await sleep(SETTLE);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
