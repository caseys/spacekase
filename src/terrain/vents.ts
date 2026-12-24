import type { Vec3 } from "../sim/vec";

const unit = (x: number, y: number, z: number): Vec3 => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

/**
 * Cinder's volcanoes, the same for everyone: where each stands (unit, planet-fixed), how high its cone rises (m) and how
 * wide it is at its foot (m). Each has a glowing crater at the top and a plume of steam over it.
 */
export const VOLCANOES: readonly { at: Vec3; high: number; foot: number }[] = [
  { at: unit(0.62, 0.35, -0.7), high: 950, foot: 6_500 },
  { at: unit(-0.4, 0.15, 0.9), high: 800, foot: 5_500 },
  { at: unit(-0.85, -0.3, -0.4), high: 1_050, foot: 7_000 },
  { at: unit(0.3, -0.6, 0.74), high: 700, foot: 5_000 },
  { at: unit(0.1, 0.85, 0.2), high: 850, foot: 6_000 },
];
/** The crater at a volcano's top, across, m. */
export const CRATER = 900;
/** How high Cinder's ice flats lie, m from its mean radius: they fill the low ground to here. */
export const ICE_LEVEL = -250;

/** A cone with a crater in its top, by distance from its middle (m): its height. */
export function cone(x: number, high: number, foot: number): number {
  if (x >= foot) return 0;
  const t = x / foot;
  const body = high * (1 - t) ** 1.7;
  const pit = x < CRATER / 2 ? 160 * (1 - ((2 * x) / CRATER) ** 2) : 0;
  return body - pit;
}
