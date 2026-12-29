// The size of our worlds: 0.2 = planets at 1/5 real radius with real surface gravity (what it takes to orbit: toOrbit, sim/bodies.ts).
export const SYSTEM_SCALE = 0.2;
/** Every radius typed at a tenth of real size is this many times as wide. */
export const WIDER = SYSTEM_SCALE / 0.1;

export const G0 = 9.80665;

/** Planet-fixed unit vector of the launch site on Tellus (equator). */
export const LAUNCH_SITE: [number, number, number] = [1, 0, 0];

export const WARP_LEVELS = [
  1, 2, 5, 10, 50, 100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000,
];
/** To warp to a time s from now. The fastest is for years between stars: near a world it is a great many small steps. */
export const warpFor = (s: number) => WARP_LEVELS.at(s > 1e8 ? -1 : -2)!;
/** Max warp while integrating forces (thrust, drag, near ground). */
export const PHYSICS_WARP_MAX = 4;

/** Pods carry monopropellant thrusters: thrust per axis (N) and propellant (kg). */
export const RCS_POD: Record<string, { F: number; prop: number }> = {
  "pod.capsule": { F: 450, prop: 60 },
  "pod.capsule3": { F: 900, prop: 120 },
  "pod.probe": { F: 120, prop: 12 },
  "pod.probeXS": { F: 40, prop: 4 },
  "pod.probeXM": { F: 80, prop: 8 },
  "pod.probeM": { F: 200, prop: 20 },
};
/** kg of monopropellant a part has room for: a pod's own, and a tank's. It weighs what is in it. */
export const monoIn = (d: { id: string; mono?: number }) =>
  (RCS_POD[d.id]?.prop ?? 0) + (d.mono ?? 0);
