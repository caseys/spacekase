import type { Curve } from "../vessel/curve.ts";
import { renamed, type EngineSound } from "../vessel/sound.ts";
import { kids, nums, val, vals, type Node } from "./cfg.ts";

/** What a KSP engine sounds like: the AUDIO in its part's EFFECTS, as ours (vessel/sound.ts), with the paths of the files. */
const ONCE = /^(engage|disengage|flameout)$/i;
const within = (y: number) => Math.max(0, Math.min(10, y));
const curveOf = (n: Node, key: string): Curve | undefined => {
  const all = vals(n, key).map((v) => nums(v).filter(Number.isFinite));
  if (all.length === 1 && all[0].length === 1) return [[0, within(all[0][0])]];
  const keys = all
    .filter((k) => k.length >= 2)
    .map(([x, y]) => [x, within(y)] as [number, number])
    .filter(([x]) => x >= 0 && x <= 10)
    .sort((a, b) => a[0] - b[0])
    .filter((k, i, s) => !i || k[0] > s[i - 1][0])
    .slice(0, 16);
  return keys.length ? keys : undefined;
};
const audio = (n: Node | undefined) =>
  (n?.nodes ?? []).filter(
    // KSP's own sounds have no folder, and aren't ours to bring.
    (a) => a.name.startsWith("AUDIO") && val(a, "clip")?.includes("/"),
  );
export function soundOf(
  engine: Node,
  part: Node,
  alone: boolean,
): EngineSound | undefined {
  // (Jets and propellers have theirs made by the game: audio/aircraft.ts.)
  if (kids(engine, "PROPELLANT").some((p) => val(p, "name") === "IntakeAir"))
    return undefined;
  const all = kids(part, "EFFECTS").at(-1)?.nodes ?? [];
  const by = (key: string, usual?: string) => {
    const name = val(engine, `${key}EffectName`) ?? usual;
    return all.find((e) => e.name === name);
  };
  const named = ["running", "power", "spool", "directThrottle"].flatMap(
    (k) => by(k) ?? [],
  );
  const run = (
    named.length ? named : alone ? all.filter((e) => !ONCE.test(e.name)) : []
  )
    .flatMap(audio)
    .filter((a) => /true/i.test(val(a, "loop") ?? ""))
    .slice(0, 4)
    .map((a) => {
      const loud = curveOf(a, "volume");
      const pitch = curveOf(a, "pitch");
      return {
        file: val(a, "clip")!,
        ...(loud ? { loud } : {}),
        ...(pitch ? { pitch } : {}),
      };
    });
  if (!run.length) return undefined;
  const once = (key: string) => {
    const a = audio(by(key, key))[0];
    return a && val(a, "clip");
  };
  return {
    run,
    on: once("engage"),
    off: once("disengage"),
    out: once("flameout"),
  };
}

/** Brings a sound file over, by its path without the ending, and says its name here. undefined: it isn't there. */
export type Bring = (clip: string) => Promise<string | undefined>;
async function brought(s: EngineSound, bring: Bring | undefined) {
  const names = new Map<string, string | undefined>();
  for (const f of [...s.run.map((r) => r.file), s.on, s.off, s.out])
    if (f && !names.has(f)) names.set(f, await bring?.(f));
  return renamed(s, (f) => names.get(f));
}
/** The sounds of these engines, brought over; one that has none is left without. */
export async function hear(
  all: { sound?: EngineSound }[],
  bring: Bring | undefined,
) {
  for (const e of all) {
    if (!e.sound) continue;
    const s = await brought(e.sound, bring);
    if (s) e.sound = s;
    else delete e.sound;
  }
}
