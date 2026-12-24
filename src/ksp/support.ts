import type { Found } from "./pack";

/** How well one kind of thing in a mod works here: works, partly, not yet. A kind the mod doesn't have is left out. */
export type Mark = "f" | "p" | "n";
/** The kinds, in the order they are shown (src/ui/modSupport.ts has their names). */
export const KINDS = [
  "parts",
  "looks",
  "motion",
  "sound",
  "plume",
  "fuel",
  "cabin",
  "code",
] as const;
export type Kind = (typeof KINDS)[number];
/** What a converted KSP pack records of how much of it works (Manifest.support): [works, partly, shape only, failed] parts, and the marks. */
export interface Support {
  parts: [number, number, number, number];
  marks: Partial<Record<Kind, Mark>>;
}

/** KSP modules that move a part by their own code: the ones that make `motion` partly or not yet. */
const MOVERS =
  /Robotic|Servo|Rotor|VTOL|Wheel|Controller|Turner|Hover|Magnet|Translation|Hinge|Strut/i;
const MOTION =
  /^(rotors|tire|tilts?|swivel|unfolds|inflates|hatches|fin|lift|airbrake)$/;

const mark = (done: number, lost: number): Mark | undefined =>
  done && !lost ? "f" : done ? "p" : lost ? "n" : undefined;

/**
 * Of a pack that was converted: parts found (pack), what was kept of them (data and files, by name as the mod keeps them),
 * and how many of its flames are missing others' (lacks). Only from what is already known; nothing is run.
 */
export function supportOf(
  found: readonly Found[],
  data: Record<string, any>,
  files: readonly string[],
  lacks: readonly string[] = [],
): Support {
  const kept = new Set(
    Object.keys(data)
      .filter((f) => /^(parts|buildings)\//.test(f))
      .map((f) => f.replace(/^\w+\/|\.json$/g, "")),
  );
  const mine = found.filter((p) => p.why || kept.has(p.key) || !kept.size);
  const parts: Support["parts"] = [0, 0, 0, 0];
  let lost = 0;
  for (const p of mine) {
    if (p.why) parts[3]++;
    else if (p.building || p.worth === "works") parts[0]++;
    else if (p.worth === "partly") parts[1]++;
    else parts[2]++;
    if (p.missed?.length) lost++;
  }
  const defs = Object.entries(data)
    .filter(([f]) => f.startsWith("parts/"))
    .map(([, d]) => d as Record<string, any>);
  const moves = defs.filter(
    (d) =>
      Object.keys(d).some((k) => MOTION.test(k)) ||
      Object.keys(d.modules ?? {}).some((k) => /^(deploy|move\d*)$/.test(k)),
  ).length;
  const stuck = mine.filter((p) =>
    p.missed?.some((m) => MOVERS.test(m)),
  ).length;
  const engines = defs.filter((d) => d.engine).length;
  const crew = defs.filter((d) => d.crew);
  const ok = mine.length - parts[3];
  const marks: Support["marks"] = {
    parts: parts[0] === ok && ok ? "f" : ok ? "p" : "n",
    looks: parts[3] ? (ok ? "p" : "n") : "f",
    motion: mark(moves, stuck),
    sound: files.some((f) => /\.(mp3|ogg|wav)$/i.test(f)) ? "f" : undefined,
    plume: engines ? (lacks.length ? "p" : "f") : undefined,
    fuel: defs.some((d) => d.prop || d.fuel) ? "f" : undefined,
    cabin: crew.length
      ? crew.every((d) => d.inside)
        ? "f"
        : crew.some((d) => d.inside)
          ? "p"
          : "n"
      : undefined,
    code: lost ? (lost === mine.length ? "n" : "p") : undefined,
  };
  for (const k of KINDS) if (!marks[k]) delete marks[k];
  return { parts, marks };
}
