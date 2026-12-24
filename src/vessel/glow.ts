/**
 * What glows or changes color on a part, in a part file's "glow": a list of surfaces of the model (by their material's
 * name there), each with colors against how far something is, 0..1, and what that something is.
 */
export interface Glow {
  /** The material's name in the model. Every piece that has it changes together. */
  material: string;
  /** What moves it: the part's "lights" switch, how far its "deploy" is open, the engine's throttle, how hard a thruster of the part fires, or how hot the part is (the share of its temperature limit). */
  drive: "switch" | "open" | "throttle" | "heat" | "rcs";
  /** glow: what shines by itself (its emissive map, in this color); tint: its main color; add: a soft shell or card that only adds light, in this color (black: not drawn). */
  as: "glow" | "tint" | "add";
  /** Colors from the lowest x up, joined by straight lines: [x, "#rrggbb"]. */
  keys: [number, string][];
  /** Throttle and heat only: s the color takes to follow, if it is slow to. */
  seconds?: number;
}
export const MOST_GLOW = 8;
export const MOST_KEYS = 8;
const DRIVES = ["switch", "open", "throttle", "heat", "rcs"];
const HEX = /^#[0-9a-f]{6}$/i;

/** What is wrong with a part's "glow" (undefined: nothing). modules: the part's, to check that what drives it is there. */
export function badGlow(
  v: unknown,
  modules: Record<string, unknown> | undefined,
): string | undefined {
  if (!Array.isArray(v) || !v.length || v.length > MOST_GLOW) {
    return `must be a list of 1 to ${MOST_GLOW} surfaces, each { material, drive, as, keys }`;
  }
  for (const [i, g] of v.entries()) {
    const say = (s: string) => `surface ${i + 1}: ${s}`;
    if (!g || typeof g !== "object")
      return say("must be { material, drive, as, keys }");
    for (const k of Object.keys(g)) {
      if (!["material", "drive", "as", "keys", "seconds"].includes(k))
        return say(`unknown field "${k}"`);
    }
    if (
      typeof g.material !== "string" ||
      !/^[\w .:-]{1,60}$/.test(g.material)
    ) {
      return say('"material" must be the name of a material of the model');
    }
    if (v.findIndex((x) => x?.material === g.material) < i)
      return say(`"${g.material}" is there twice`);
    if (!DRIVES.includes(g.drive))
      return say(`"drive" must be one of ${DRIVES.join(", ")}`);
    if (g.drive === "switch" && !modules?.lights)
      return say('"switch" needs the "lights" module');
    if (g.drive === "open" && !modules?.deploy)
      return say('"open" needs the "deploy" module');
    if (g.as !== "glow" && g.as !== "tint" && g.as !== "add")
      return say('"as" must be glow, tint or add');
    if (
      g.seconds !== undefined &&
      !(typeof g.seconds === "number" && g.seconds >= 0 && g.seconds <= 60)
    ) {
      return say('"seconds" must be 0 to 60');
    }
    const k = g.keys;
    if (
      !Array.isArray(k) ||
      k.length < 2 ||
      k.length > MOST_KEYS ||
      !k.every(
        (x: unknown) =>
          Array.isArray(x) &&
          x.length === 2 &&
          typeof x[0] === "number" &&
          x[0] >= 0 &&
          x[0] <= 1 &&
          HEX.test(String(x[1])),
      )
    ) {
      return say(
        `"keys" must be 2 to ${MOST_KEYS} of [x from 0 to 1, "#rrggbb"]`,
      );
    }
    if (k.some((x: [number], j: number) => j && x[0] <= k[j - 1][0]))
      return say('"keys" must go from the lowest x up');
  }
}
