import { val, type Node } from "../cfg.ts";
import { packColor } from "./color.ts";
import { modNamed } from "./mods.ts";
import { MOST_COVER, MOST_COVER_ALL } from "../../sim/worldFile.ts";
import { block, first, no, yes, type Planet } from "./planet.ts";

/** What lies or grows somewhere, as a world file says it (ground.grows). */
export interface Grow {
  kind: string;
  density: number;
  size: [number, number];
  color?: string;
  height?: number[];
  lat?: number[];
  lon?: number[];
}

/** For each kind of ours: its smallest size (the pack's scale is a multiple of it, m) and how thickly it lies where the pack says "1" (per m²). */
const BASE: Record<string, [number, number]> = {
  pebble: [0.08, 0.05],
  rock: [0.4, 0.004],
  boulder: [2, 0.0003],
  grass: [0.35, 0.1],
  shrub: [0.8, 0.0018],
  tree: [7, 0.003],
  pine: [8, 0.003],
  cactus: [5, 0.0005],
  crystal: [4, 0.0007],
  crystaltree: [10, 0.0008],
  spire: [24, 0.0003],
  icespike: [5, 0.001],
  icetower: [20, 0.0003],
  mushroom: [14, 0.0006],
  plume: [10, 0.0006],
  geyser: [30, 0.0003],
};
/** Which of ours a scatter is, by the words in its name and mesh: first match. null: lies under water, which we have none of. */
const WORDS: [RegExp, string | null][] = [
  [/coral|kelp|weed|anemone|sponge|seagrass|plankton/, null],
  [/cact/, "cactus"],
  [/mushroom|fung|toadstool/, "mushroom"],
  [/crystal|gem/, "crystal"],
  [/geyser|fumarole|vent/, "geyser"],
  [/icespike|spike|stalag|icicle|shard/, "icespike"],
  [/spire|tower|pillar|column|hoodoo|monolith/, "spire"],
  [/pine|fir|conifer|spruce/, "pine"],
  [/palm|tree|oak|birch|trunk|log\b/, "tree"],
  [/bush|shrub|fern|hedge/, "shrub"],
  [/grass|reed|tuft|weed|moss|flower/, "grass"],
  [/pebble|gravel/, "pebble"],
  [/boulder|big_?rock/, "boulder"],
  [/rock|stone|rubble/, "rock"],
];
const kindOf = (words: string) =>
  WORDS.find(([re]) => re.test(words))?.[1] ??
  (WORDS.some(([re]) => re.test(words)) ? null : "rock");

interface Scatter {
  kind: string | null;
  min: number;
  max: number;
  color?: string;
  factor: number;
}
const hex = (v: string | undefined) => {
  const c = v ? packColor(v) : undefined;
  if (!c || !(c[3] > 0)) return undefined;
  return `#${c
    .slice(0, 3)
    .map((x) =>
      Math.round(Math.min(1, x) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};
const sig = (x: number) => Number(x.toPrecision(3));

/** A range of the pack's (0 to 1 of the way across) as four numbers that go up, in these units; none where it takes in everything. */
function range(n: Node | undefined, offset: number, by: number, most: number) {
  if (!n) return undefined;
  const r = ["startStart", "startEnd", "endStart", "endEnd"].map(
    (k) => first(n, k) ?? NaN,
  );
  if (r.some((x) => !Number.isFinite(x)) || r.some((x, i) => i && x < r[i - 1]))
    return undefined;
  if (r[1] <= 0 && r[2] >= 1) return undefined;
  const at = (x: number) => Math.min(most, Math.max(-most, offset + x * by));
  return r.map((x) => sig(at(x)));
}

/**
 * What the pack scatters, from the land classes of its LandControl: our rocks and plants in its colors and sizes, where its
 * classes put them. undefined: it says none. notes: what could not come.
 */
export function growsOf(p: Planet) {
  const lc = modNamed(p, "LandControl")[0];
  const defs = new Map<string, Scatter>();
  for (const v of block(lc, "scatters")?.nodes ?? []) {
    const name = val(v, "name")?.trim();
    if (!name) continue;
    const mesh = (val(v, "mesh") ?? "").split("/").pop() ?? "";
    defs.set(name, {
      kind: kindOf(`${name} ${mesh}`.toLowerCase()),
      min: first(v, "minScale") ?? 1,
      max: first(v, "maxScale") ?? first(v, "minScale") ?? 1,
      color: hex(val(block(v, "Material"), "color")),
      factor: first(v, "densityFactor") ?? 1,
    });
  }
  const notes: string[] = [];
  if (!lc || no(lc, "createScatter") || !defs.size) return { notes };
  const top = first(lc, "vHeightMax") ?? 10_000;
  const out: Grow[] = [];
  let under = 0;
  let spare = 0;
  for (const c of block(lc, "LandClasses")?.nodes ?? []) {
    // With latitudeDouble a class has a second band as well, on the same 0 (south pole) to 1 (north pole): both caps, say.
    const band = block(c, "latitudeDoubleRange");
    const lats = [range(block(c, "latitudeRange"), -90, 180, 90)];
    if (yes(c, "latitudeDouble") && band) lats.push(range(band, -90, 180, 90));
    if (lats.includes(undefined)) lats.splice(0, 2, undefined); // (one of them is everywhere)
    const lon = range(block(c, "longitudeRange"), -180, 360, 360);
    const height = range(block(c, "altitudeRange"), 0, top, 100_000);
    for (const s of block(c, "scatters")?.nodes ?? []) {
      const def = defs.get(val(s, "scatterName")?.trim() ?? "");
      if (!def) continue;
      if (!def.kind) {
        under++;
        continue;
      }
      const [lo, thick] = BASE[def.kind];
      for (const l of lats) {
        if (out.length >= 16) {
          spare++;
          continue;
        }
        const small = Math.max(0.01, lo * def.min);
        const big = Math.min(100, Math.max(small, lo * def.max));
        out.push({
          kind: def.kind,
          density: Math.min(
            MOST_COVER / big ** 2,
            0.5,
            Math.max(
              1e-6,
              sig(thick * (first(s, "density") ?? 1) * def.factor),
            ),
          ),
          size: [sig(Math.min(small, big)), sig(big)],
          ...(def.color && { color: def.color }),
          ...(height && { height }),
          ...(l && { lat: l }),
          ...(lon && { lon }),
        });
      }
    }
  }
  if (under)
    notes.push(
      "What lies under its water (coral and the like) is left out: the game has none",
    );
  if (spare)
    notes.push("It scatters more than sixteen things: the rest are left out");
  // All together they cover no more than MOST_COVER_ALL of the ground: thin them all alike where they would.
  const all = out.reduce((n, g) => n + g.density * g.size[1] ** 2, 0);
  if (all > MOST_COVER_ALL)
    for (const g of out) g.density = sig(g.density * (MOST_COVER_ALL / all));
  return { grows: out.length ? out : undefined, notes };
}
