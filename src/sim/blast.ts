/** How a destroyed ship goes up. The picture (render/wreck.ts) and the sound (audio/triggers.ts) both ask here, so that they agree. */

/**
 * How far it comes apart: 0 its parts come off whole, 1 those nearest the blow split into chunks, 2 most of it turns to
 * shards. speed: m/s it struck with, or 0 for what broke up or burned; fuel: kg aboard.
 */
export function blastGrade(speed: number, fuel: number): 0 | 1 | 2 {
  const s = speed / 60 + Math.cbrt(Math.max(0, fuel) / 20_000);
  return s >= 2.4 ? 2 : s >= 1 ? 1 : 0;
}

/** Tanks that go up after the first blast: seconds after it, each. */
export function laterBlasts(fuel: number): number[] {
  if (fuel < 300) return [];
  if (fuel < 8_000) return [0.35];
  if (fuel < 60_000) return [0.3, 0.75];
  return [0.28, 0.6, 1.1];
}

/** The speed in what the sim says of a crash ("impact at 41.0 m/s ..."), or 0. */
export const blowSpeed = (reason: string): number =>
  Number(/([\d.]+) m\/s/.exec(reason)?.[1] ?? 0);
