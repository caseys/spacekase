import type { Parts } from "../../src/gate/surface";
import type { FlightState } from "../../src/plugins/api";
import type { Pilot } from "./pilot";

// The autopilot's modes in orbit: what each costs, worked out from the flight state alone (asked many times a second), and
// how it is flown. Burns are planned with plan_burn, from the orbit as it is: round enough orbits come out right to a few
// km, and the last burn of a transfer makes the orbit round where it ends.

export interface Body {
  mu: number;
  radius: number;
  soi: number;
}
/** What a mode would take: Δv, m/s, and how long until it is done, s. */
export interface Cost {
  dv: number;
  time: number;
}
interface Burn {
  /** Seconds from now to its middle. */
  in: number;
  prograde: number;
  normal?: number;
}
/** Planned burns, and what they come to. */
export interface Trip extends Cost {
  burns: Burn[];
}

/** The soonest a burn may be planned, s (the game wants a minute to turn). */
const LEAD = 70;
const vis = (mu: number, r: number, a: number) =>
  Math.sqrt(mu * (2 / r - 1 / a));
const half = (mu: number, a: number) => Math.PI * Math.sqrt(a ** 3 / mu);

/** A clean orbit: round the body, not into the ground. */
export const inOrbit = (s: FlightState | null): s is FlightState =>
  !!s &&
  s.situation === "coasting" &&
  s.periapsis !== null &&
  s.periapsis > 0 &&
  s.apoapsis !== null &&
  Number.isFinite(s.apoapsis);

/** Where the first burn of a transfer goes: at the low point to go up, at the high point to come down. */
function start(s: FlightState, B: Body, r2: number) {
  const rp = B.radius + s.periapsis!;
  const ra = B.radius + s.apoapsis!;
  const a = (rp + ra) / 2;
  const up = r2 > a;
  const r1 = up ? rp : ra;
  let t = (up ? s.to_periapsis : s.to_apoapsis) ?? 0;
  if (t < LEAD) t += 2 * half(B.mu, a);
  // Round already: no need to wait for a point that hardly differs.
  if (ra - rp < 2000) t = LEAD;
  return { r1, a, t, v1: vis(B.mu, r1, a) };
}

/** Two burns, half an orbit apart, to a round orbit of radius r2. */
export function hohmann(s: FlightState, B: Body, r2: number): Trip {
  const { r1, t, v1 } = start(s, B, r2);
  const at = (r1 + r2) / 2;
  const dv1 = vis(B.mu, r1, at) - v1;
  const dv2 = Math.sqrt(B.mu / r2) - vis(B.mu, r2, at);
  const t2 = t + half(B.mu, at);
  return {
    burns: [
      { in: t, prograde: dv1 },
      { in: t2, prograde: dv2 },
    ],
    dv: Math.abs(dv1) + Math.abs(dv2),
    time: t2,
  };
}

/** How far out a bi-elliptic transfer goes: well past both, inside the body's pull. */
export const farOut = (B: Body, r1: number, r2: number) =>
  Math.min(0.5 * B.soi, 3 * Math.max(r1, r2));

/** Three burns: out to rb, then to r2 from there, then round at r2. */
export function biElliptic(s: FlightState, B: Body, r2: number): Trip | null {
  const { r1, t, v1 } = start(s, B, r2);
  const rb = farOut(B, r1, r2);
  if (rb <= Math.max(r1, r2) * 1.05) return null;
  const a1 = (r1 + rb) / 2;
  const a2 = (rb + r2) / 2;
  const dv1 = vis(B.mu, r1, a1) - v1;
  const dv2 = vis(B.mu, rb, a2) - vis(B.mu, rb, a1);
  const dv3 = Math.sqrt(B.mu / r2) - vis(B.mu, r2, a2);
  const t2 = t + half(B.mu, a1);
  const t3 = t2 + half(B.mu, a2);
  return {
    burns: [
      { in: t, prograde: dv1 },
      { in: t2, prograde: dv2 },
      { in: t3, prograde: dv3 },
    ],
    dv: Math.abs(dv1) + Math.abs(dv2) + Math.abs(dv3),
    time: t3,
  };
}

/** What matching the target's plane costs: the turn of the velocity at a crossing, about. */
export function planesCost(s: FlightState): Cost | null {
  const di = s.target_inclination;
  if (di === null || di < 0.05) return null;
  // When the crossing comes, the planner says: the tab shows the cost alone.
  return { dv: 2 * s.orbit_speed * Math.sin((di * Math.PI) / 360), time: NaN };
}

/** Plans what a trip is, and flies it. */
export async function flyTrip(p: Pilot, trip: Trip) {
  await p.clear();
  for (const b of trip.burns)
    await p.order(() =>
      p.ctx.ship.planBurn({
        in_seconds: Math.max(LEAD, Math.round(b.in)),
        prograde: Math.round(b.prograde * 10) / 10,
        ...(b.normal ? { normal: b.normal } : {}),
      }),
    );
  await p.flyBurns();
}

/** Matches the target's plane: the game's own planner, at the cheaper crossing. */
export async function flyPlanes(p: Pilot) {
  await p.clear();
  await p.order(() => p.ctx.ship.planToTarget({ what: "planes" }));
  await p.flyBurns();
}

/** The body the ship goes round, as a Body. */
export function bodyOf(ctx: Parts, s: FlightState): Body | null {
  const b = ctx.world.bodies?.find((x) => x.name === s.body);
  return b ? { mu: b.mu, radius: b.radius, soi: b.soi } : null;
}
