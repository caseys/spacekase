import type { FlightState, ModCtx } from "../../src/plugins/api";
import type { Cost } from "./modes";

// Meeting a target round the same body: the game's own planner (plan_to_target), asked for the fast way (Intercept, there
// within a few orbits) or the slow one (Phasing). It is planned as soon as the mode is chosen, so that the map shows the way
// and the tab what it costs, before the player says Go.

export type Meeting = "intercept" | "phasing";
/** Intercept: be there within so many orbits. */
const QUICK = 3;

/** The target is a ship (not a planet or moon): only then is there a place beside it to aim for. */
export const isShip = (ctx: ModCtx, s: FlightState) =>
  !!s.target && ctx.world.ships.some((x) => !x.flying && x.name === s.target);

/** What is planned now comes to. */
export function plannedCost(s: FlightState): Cost | null {
  const last = s.plan.at(-1);
  if (!last) return null;
  return {
    dv: s.plan.reduce((n, b) => n + Math.abs(b.delta_v), 0),
    time: last.starts_in + last.seconds,
  };
}

/** Plans it, in place of what was planned. Null: done; otherwise why it can't be. */
export async function planMeeting(
  ctx: ModCtx,
  kind: Meeting,
  offset: number | null,
): Promise<string | null> {
  let s = (await ctx.commands.run("flight_state")).state;
  while (s && s.burns > 0) s = (await ctx.commands.run("delete_burn")).state;
  const a = await ctx.commands.run("plan_to_target", {
    what: "intercept",
    ...(offset !== null ? { offset_m: offset } : {}),
    ...(kind === "intercept" ? { within_orbits: QUICK } : {}),
  });
  return a.ok ? null : a.say;
}
