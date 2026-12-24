import { val, type Node } from "../cfg.ts";
import { modsOf } from "./mods.ts";
import { MOST_OCTAVES } from "../../terrain/layers.ts";
import { first, type Planet } from "./planet.ts";

/** A block of ground in a world file (ground.layers). */
export type Layer = Record<string, string | number | boolean>;
const sig = (x: number) => Number(x.toPrecision(4));
const bare = (n: Node) => n.name.replace(/^[@%]/, "");
const seedOf = (n: Node, ...keys: string[]) =>
  Math.abs(Math.round(first(n, ...keys) ?? 0)) % 10_000;

/** How big its features are: KSP's frequency is how many of them cross the world, and so is ours. */
// (Kept a little inside the game's limits, which rounding must not pass.)
const sizeOf = (km: number, f: number | undefined) =>
  f && f > 0
    ? sig(Math.min((km / 1.5) * 0.999, Math.max((km / 4000) * 1.001, km / f)))
    : undefined;

/** The mods that raise the ground and have no block of ours (yet). */
const UNKNOWN = [
  "VertexPlanet",
  "VertexVoronoi",
  "VertexHeightNoiseVertHeightCurve2",
  "VertexHeightOffset",
];

/** What a mod makes of itself, in blocks: noise and ridges by frequency, height and octaves; craters by thickness and depth. */
function blockOf(m: Node, km: number): Layer | undefined {
  const kind = bare(m);
  if (kind === "VoronoiCraters")
    return {
      kind: "craters",
      density: sig(
        Math.min(1.2, Math.max(0.2, (first(m, "voronoiFrequency") ?? 36) / 60)),
      ),
      strength: sig(
        Math.min(3, Math.max(0.1, (first(m, "deformation") ?? 500) / 500)),
      ),
      seed: seedOf(m, "voronoiSeed"),
    };
  const height = first(m, "deformity");
  const size = sizeOf(km, first(m, "frequency"));
  if (!height || !size) return undefined;
  const octaves = Math.round(
    Math.min(8, Math.max(1, first(m, "octaves") ?? 4)),
  );
  const out: Layer = {
    kind: "noise",
    size,
    height: Math.round(height),
    detail: octaves,
    seed: seedOf(m, "seed"),
  };
  if (kind === "VertexSimplexHeightAbsolute") out.abs = true;
  else if (kind === "VertexHeightNoise") {
    if (/ridge|rigg?ed/i.test(val(m, "noiseType") ?? "")) out.kind = "ridges";
  } else if (kind !== "VertexSimplexHeight") return undefined;
  return out;
}

/**
 * The ground blocks for a world with no height picture, and the names of the mods that have none. Their heights are shrunk
 * together, if they pass an eleventh of the radius: the same as for a ground of our formula's (ground.ts).
 */
export function layersOf(p: Planet, km: number) {
  const layers: Layer[] = [];
  const left = new Set<string>();
  for (const m of modsOf(p)) {
    const l = blockOf(m, km);
    if (l) layers.push(l);
    else if (UNKNOWN.includes(bare(m))) left.add(bare(m));
  }
  const used = layers.slice(0, 12);
  const tall = used.reduce((s, l) => s + Math.abs(Number(l.height ?? 0)), 0);
  const k = tall > 0 ? Math.min(1, (km * 1000) / 11 / tall) : 1;
  if (k < 1)
    for (const l of used)
      if (l.height && l.kind !== "craters")
        l.height = Math.round(Number(l.height) * k);
  const cut = fit(used);
  return { layers: cut.layers, left: [...left], dropped: cut.dropped };
}

const cost = (l: Layer) => (l.kind === "craters" ? 16 : Number(l.detail));
/** Within the game's octaves: the finest and the lowest layers lose detail first, then, if that is not enough, go. */
function fit(layers: Layer[]) {
  const weight = (l: Layer) =>
    Math.abs(Number(l.height)) * (Number(l.size) || 1);
  const order = [...layers].sort((a, b) => weight(a) - weight(b));
  let dropped = 0;
  const total = () => layers.reduce((n, l) => n + cost(l), 0);
  while (total() > MOST_OCTAVES) {
    const l = order.find((x) => x.kind !== "craters" && Number(x.detail) > 1);
    if (l) l.detail = Number(l.detail) - 1;
    else {
      const gone = order.shift()!;
      layers.splice(layers.indexOf(gone), 1);
      dropped++;
    }
  }
  return { layers, dropped };
}
