import type { Curve } from "./curve";

/**
 * What an engine sounds like, where its part file says ("sound" in its engine, or in one of its modes). Each "file" is a sound
 * of the same mod, by its name without the ending, or one of the game's own.
 */
export interface EngineSound {
  /** Heard over and over while it runs: how loud and how high, by the throttle. */ run: {
    file: string;
    loud?: Curve;
    pitch?: Curve;
  }[];
  /** As it lights, as it is shut down, and as its propellant runs out. */ on?: string;
  off?: string;
  out?: string;
}
const name = (v: unknown) => typeof v === "string" && /^[\w.-]{1,120}$/.test(v);
const curve = (v: unknown) =>
  v === undefined ||
  (Array.isArray(v) &&
    v.length > 0 &&
    v.length <= 16 &&
    v.every(
      (k, i) =>
        Array.isArray(k) &&
        k.length === 2 &&
        k.every((x) => Number.isFinite(x) && x >= 0 && x <= 10) &&
        (!i || k[0] > v[i - 1][0]),
    ));
export function badSound(v: unknown): string | undefined {
  const s = v as EngineSound;
  if (!s || typeof s !== "object" || !Array.isArray(s.run) || s.run.length > 4)
    return 'must be { "run": [...] }, with at most 4 sounds in it';
  if (Object.keys(s).some((k) => !["run", "on", "off", "out"].includes(k)))
    return 'may only have "run", "on", "off" and "out"';
  if (!s.run.every((r) => name(r?.file) && curve(r.loud) && curve(r.pitch)))
    return '"run" must be sounds, each { file, loud: [[throttle, 0..10], ...], pitch: [...] }';
  if (![s.on, s.off, s.out].every((x) => x === undefined || name(x)))
    return '"on", "off" and "out" must be names of sounds';
  return undefined;
}
/** The same with other names. */
export function renamed(
  s: EngineSound,
  to: (file: string) => string | undefined,
): EngineSound | undefined {
  const run = s.run.flatMap((r) => {
    const file = to(r.file);
    return file ? [{ ...r, file }] : [];
  });
  const one = (k: "on" | "off" | "out") => {
    const file = s[k] && to(s[k]);
    return file ? { [k]: file } : {};
  };
  return run.length
    ? { run, ...one("on"), ...one("off"), ...one("out") }
    : undefined;
}
