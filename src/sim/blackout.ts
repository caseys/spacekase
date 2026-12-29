/**
 * Comms blackout: one place for what the page and the sim worker must agree on.
 *
 * A blackout is a ship with no link to the ground (behind a planet, out of range, its antennas lost). Who is flying it
 * decides what that means: with nobody aboard it takes no orders (a burn already programmed still runs, and it keeps the
 * throttle and SAS it had); with a pilot aboard nothing changes in control, only Capcom is silent. The comms add-on works
 * out the link (it runs in a wall and cannot import this) and says so as the value `blackout`; the page and the worker
 * both ask `locksControl` and the same list of orders.
 */
import type { ToSim } from "./protocol";

/** Does the ship refuse orders? Only a crewless one in blackout. */
export const locksControl = (blackout: boolean, crewed: boolean) =>
  blackout && !crewed;

/** Messages that are orders to the ship (the rest are the game's own bookkeeping). Cutting a chute is always allowed, and a burn already programmed drops its own empty stages. */
export const ORDERS = new Set<ToSim["type"]>([
  "stage",
  "stageAs",
  "gear",
  "rcs",
  "engine",
  "engineMode",
  "feeds",
  "fuelUse",
  "module",
  "press",
  "pad",
  "stopSpin",
  "chute",
  "dump",
  "transfer",
  "fill",
]);
export const isOrder = (m: ToSim) =>
  ORDERS.has(m.type) &&
  !(m.type === "chute" && m.cut) &&
  !(m.type === "stage" && m.auto);

/** What an order that is waited for is answered with (WordMsg). Not the hose's: the sim says itself what has gone through. */
export const tokenOf = (m: ToSim) =>
  m.type !== "hose" && "token" in m ? m.token : undefined;

/** Said to the player when an order is refused: how long it lasts, if the add-on knows (s). */
export function blackoutWhy(length: number | null | undefined): string {
  if (length == null || !Number.isFinite(length))
    return "no signal, the probe can't hear you";
  const m = Math.round(length / 60);
  const span =
    length < 90
      ? `${Math.round(length)} s`
      : m < 60
        ? `${m} min`
        : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
  return `no signal for about ${span}, the probe can't hear you`;
}
