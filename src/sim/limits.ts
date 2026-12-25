/** What a ship can stand: heat on the way through the air, and how it may come down. Used by the flight itself (flight.ts) and by what judges a landing ahead of time (landing.ts). */
export const SAFE_SPEED = 5; // m/s, safe touchdown without legs
export const SAFE_SPEED_LEGS = 10; // with landing legs
export const SAFE_SPLASH = 8; // on water
export const SAFE_SPEED_TOUGH = 9; // capsule (+ chute) alone
export const SAFE_TIRE = 8; // a rover's wheel comes down on the ground (an aeroplane's: difficulty.ts, wheels)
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
 */
export const STRESS_LIMIT = 44_000;

/** Deployed fraction of a parachute's drag area, s after deployment: drogue-like reefing, then full. */
export const chuteOpen = (s: number) =>
  s < 3 ? 0.08 : Math.min(1, 0.08 + ((s - 3) / 5) * 0.92);

// Aerodynamic heating: Sutton–Graves stagnation flux q = K·√(ρ/rₙ)·v³ on whichever end meets the
// airflow, into a lumped skin (heat capacity per area) that radiates away εσ(T⁴ − T∞⁴).
// The 1/5-scale planet has orbital speed ~3.4 km/s, not 7.8, and v³ would leave re-entry mild;
// a flat boost would instead cook every ascent. So the boost ramps in with speed, from
// ×1 at 1.9 km/s to ×HEAT_SCALE at 3.2 km/s: the game-tuned part of this model.
const SUTTON_GRAVES = 1.7415e-4; // Earth-air constant, SI
const HEAT_SCALE = 2;
const heatBoost = (v: number) =>
  1 + (HEAT_SCALE - 1) * Math.min(1, Math.max(0, (v - 1900) / 1300)) ** 2;
const SKIN_C = 16_000; // J/(m²·K): a few mm of aluminium plus insulation
const EMISSIVITY = 0.8;
const SIGMA = 5.67e-8;
export const T_AMBIENT = 260; // K
/** W/(m² K) that each K of air over or under a mild day brings into or out of a skin, past MILD K of it. */
const CONVECTS = 0.0375;
const MILD = 20;

/** W/m² on an end of nose radius rn. */
export const airHeat = (speed: number, rho: number, rn: number) =>
  heatBoost(speed) *
  SUTTON_GRAVES *
  Math.sqrt(rho / rn) *
  speed *
  speed *
  speed;
/** A skin at T with a flux q on it, dt later. */
export function skinAfter(
  T: number,
  q: number,
  mach: number,
  dt: number,
  around = T_AMBIENT,
): number {
  // What surrounds it (temperature.ts) is what it cools or warms toward. Far from a mild day, the air brings that in.
  const air = around;
  const conv = Math.max(0, Math.abs(air - T_AMBIENT) - MILD) * CONVECTS;
  // That flux is made for coming back from orbit. Slower than Mach 3 the skin gets no hotter than air brought to rest against it.
  const past = Math.max(0, Math.min(1, mach - 3));
  const most = air * (1 + 0.2 * mach * mach);
  const n = Math.max(1, Math.ceil(dt / 0.1));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    T +=
      (h *
        (q * (past + (1 - past) * Math.max(0, 1 - T / most)) -
          EMISSIVITY * SIGMA * (T ** 4 - air ** 4) +
          conv * (air - T))) /
      SKIN_C;
  }
  return Math.max(Math.min(T_AMBIENT * 0.5, air), T);
}
