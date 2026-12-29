/** What a ship can stand: heat on the way through the air, and how it may come down. Used by the flight itself (flight.ts) and by what judges a landing ahead of time (landing.ts). */
export const SAFE_SPEED = 5; // m/s, safe touchdown without legs
export const SAFE_SPEED_LEGS = 10; // with landing legs
export const SAFE_SPLASH = 8; // on water
export const SAFE_SPEED_TOUGH = 9; // capsule (+ chute) alone
export const SAFE_TIRE = 8; // what a KSP wheel has to beat for its own figure to stand (ksp/figures.ts)
/**
 * m/s of a blow a part takes, by kind: what the ground or another ship does to it at more is in knock.ts. A game choice,
 * set by the order mods' parts show (tanks and engines give way first, then fittings, then what is built to carry and to come
 * down): a bare tank on the ground is the old 5 m/s for any ship, and nothing takes less.
 */
const KIND_CRASH: Record<string, number> = {
  part: 6,
  pod: 8,
  tank: 5,
  engine: 6,
  solid: 7,
  decoupler: 7,
  radial: 7,
  nose: 6,
  adapter: 7,
  leg: 10,
  chute: 8,
  fairing: 5,
  light: 5,
  rcs: 6,
  mono: 6,
  fin: 7,
  dock: 8,
  shield: 9,
};
/** What a part made to come home takes, where its file gives no `crash` (the old `tough`). */
export const TOUGH_CRASH = 9;
/** m/s of a blow this part takes, before the difficulty has its say (difficulty.ts lands, takes). */
export const crashOf = (d: { kind: string; tough?: boolean; crash?: number }) =>
  d.crash ?? (d.tough ? TOUGH_CRASH : (KIND_CRASH[d.kind] ?? KIND_CRASH.part));
export const FUMES = 50; // kg in a tank: with less than this it only crumples, with more it bursts
export const ONE_BLOW = 0.5; // s: what breaks within this of the last thing that did is still the same blow
export const REVIVES = 0.02; // of its battery: a ship that went flat works again from here
export const MAX_TILT = 15; // deg from the ground normal, without legs
export const MAX_TILT_LEGS = 32;

/**
 * Airframe side-load limit, Pa of dynamic pressure × sin(angle of attack), the angle between the
 * nose and the airflow (flying nose-first is safe at any speed). 44 kPa: broadside to the air at
 * sea level breaks above ~270 m/s (55 kPa felt too hard to break; this is 20% easier). (Real launchers are held to a few degrees through max-Q;
 * this is a forgiving game version.) From half the limit the view shakes (main.ts) as a warning.
 * Standard and Hard take less of it (difficulty.ts airLimit).
 */
export const STRESS_LIMIT = 44_000;

/** How far open a parachute is at its least, reefed, in air that fills it: one whose part doesn't say (chute.half), and none says less. */
export const CHUTE_LEAST = 0.02;
/** s a parachute stays reefed after deployment (longer while it is above its part's chute.fullAt). */
export const CHUTE_REEFED = 3;
/** Deployed fraction of a parachute's drag area, s after deployment: reefed at `half`, then full. */
export const chuteOpen = (s: number, half = CHUTE_LEAST) =>
  s < CHUTE_REEFED
    ? half
    : Math.min(1, half + ((s - CHUTE_REEFED) / 8) * (1 - half));
/** The other way round: s it takes to be so far open. */
export const chuteAge = (open: number, half = CHUTE_LEAST) =>
  open <= half || half >= 1
    ? 0
    : CHUTE_REEFED + ((open - half) / (1 - half)) * 8;
/** s from deployment until a canopy is full. */
export const CHUTE_FULL = 11;
/** The share of its area by which a canopy's load is judged: reefed, it tears as one at least this far open. */
export const chuteLoad = (open: number) => Math.max(0.08, open);

// Aerodynamic heating: Sutton–Graves stagnation flux q = K·√(ρ/rₙ)·v³ on whichever end meets the
// airflow, into a lumped skin (heat capacity per area) that radiates away εσ(T⁴ − T∞⁴).
const SUTTON_GRAVES = 1.7415e-4; // of ordinary air, SI; another gas: times its `heats` (bodies.ts)
const SKIN_C = 16_000; // J/(m²·K): a few mm of aluminium plus insulation
/**
 * The face of a heat shield: it keeps the heat out, so only its charred surface warms, about 2 mm of it (1,400 kg/m³,
 * 1,500 J/(kg·K)). It is as hot as the flux on it within seconds, so a short, steep fall heats it as much as its flux
 * says; a metal end soaks such a pulse up and stays cooler.
 */
export const CHAR_C = 4_000;
/**
 * An ablator is used up. Once its face chars (phenolic resin breaks down from about 600 K to 1,100 K: 800 K here, which is
 * also more than air brought to rest at Mach 3, so no ascent and no aeroplane wears one), the flux on it goes into gas that
 * leaves the face and takes the heat along. kg/m² lost = heat taken / ABLATION, the effective heat of ablation against the
 * flux on a cold wall, as it is measured in an arc jet: 10,200 Btu/lb for Apollo's Avcoat 5026 H/CG, which is 23.7 MJ/kg (NASA
 * Ames, TPSX materials database, tpsx.arc.nasa.gov/Material?id=37; it doesn't say from which test). At that, 12 kg/m²
 * (shield.*.json) are five returns from the moon, or two from the gas giant.
 * The builder sets from a tenth to twice as much (vessel/versions.ts, withAblator).
 */
export const CHAR_TEMP = 800;
export const ABLATION = 23.7e6; // J/kg
/** Below this share of its ablator a face is low on it: the one warning. */
export const ABLATOR_LOW = 0.25;
/** kg/m² of ablator that a face at T K loses to a flux q in dt. */
export const ablated = (T: number, q: number, dt: number) =>
  T >= CHAR_TEMP ? (q * dt) / ABLATION : 0;
const EMISSIVITY = 0.8;
const SIGMA = 5.67e-8;
export const T_AMBIENT = 260; // K
/** W/(m² K) that each K of air over or under a mild day brings into or out of a skin, past MILD K of it. */
const CONVECTS = 0.0375;
const MILD = 20;

/** W/m² on a cold end of nose radius rn. heats: of the gas (bodies.ts, Atmosphere). */
export const airHeat = (speed: number, rho: number, rn: number, heats = 1) =>
  heats * SUTTON_GRAVES * Math.sqrt(rho / rn) * speed * speed * speed;
/** A skin at T with a flux q on it, dt later. stopped: K of the air brought to rest against it (bodies.ts, stoppedAt), which it can get no hotter than; Infinity: a flame. c: its heat capacity per area (a shield's face: CHAR_C). */
export function skinAfter(
  T: number,
  q: number,
  stopped: number,
  dt: number,
  around = T_AMBIENT,
  c = SKIN_C,
): number {
  // What surrounds it (temperature.ts) is what it cools or warms toward. Far from a mild day, the air brings that in.
  const air = around;
  const conv = Math.max(0, Math.abs(air - T_AMBIENT) - MILD) * CONVECTS;
  const n = Math.max(1, Math.ceil(dt / 0.1));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    T +=
      (h *
        (q * Math.max(0, 1 - T / stopped) -
          EMISSIVITY * SIGMA * (T ** 4 - air ** 4) +
          conv * (air - T))) /
      c;
  }
  return Math.max(Math.min(T_AMBIENT * 0.5, air), T);
}
