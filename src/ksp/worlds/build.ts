import { AU_M } from "../../sim/bodies.ts";
import { val } from "../cfg.ts";
import type { RegionMap } from "../../sim/regionTypes.ts";
import { airOf } from "./air.ts";
import { biomesOf, type BiomesWant } from "./biomes.ts";
import { bareOf, GAS, scaleOf, seedOf } from "./ground.ts";
import { growsOf } from "./grows.ts";
import { layersOf } from "./layers.ts";
import { paintFrom, type Paint } from "./look.ts";
import { colorMapOf, heightMapOf, normalMapOf } from "./mods.ts";
import { orbitOf } from "./orbit.ts";
import { ringsOf } from "./rings.ts";
import { aroundOf } from "./parents.ts";
import { seaOf } from "./sea.ts";
import { sizeOf } from "./size.ts";
import { isStar, starOf, type Group } from "./star.ts";
import {
  groundFor,
  mostOf,
  reliefOf,
  standFor,
  templateOf,
} from "./templates.ts";
import { BANDS, tilesOf, type TilesWant } from "./tiles.ts";
import { block, no, Refused, yes, type Planet } from "./planet.ts";

/** What of its pictures were read: the world is made with those. */
export interface Got {
  height: boolean;
  /** Read, and the colors seen in it; or none. */
  color: false | { paint?: Paint };
  /** Its normal map was read. */
  normals?: boolean;
  /** Which bands of its ground got their normal map read. */
  tiles?: Partial<Record<(typeof BANDS)[number], boolean>>;
  /** Which of its rings' pictures were read. */
  rings?: boolean[];
  /** Its largest biomes, as the game's regions. */
  regions?: RegionMap;
}
/** The pictures a world asks for, as the pack names them. */
export interface Wanted {
  height?: { map: string; low: number; high: number };
  color?: string;
  normals?: string;
  tiles?: TilesWant;
  /** For each ring that has one, its picture; undefined for the others. */
  rings?: (string | undefined)[];
  biomes?: BiomesWant;
}
export interface Made {
  title: string;
  file: Record<string, unknown>;
  notes: string[];
  wanted: Wanted;
}
export interface Ctx {
  words: ReadonlyMap<string, string>;
  /** The pack's worlds: name in lower case to file name. */
  stems: ReadonlyMap<string, string>;
  /** Those that are stars, by name in lower case; and where the ones that go round nothing stand. */
  stars: ReadonlySet<string>;
  group: Group;
  /** Those that are black holes, by name in lower case. */
  holes: ReadonlySet<string>;
  /** What a world it goes round pulls with (m³/s²), by our name or the pack's file name. */
  muOf?: (around: string) => number | undefined;
}

const nameOf = (p: Planet, ctx: Ctx) => {
  const shown = val(block(p.node, "Properties"), "displayName")?.trim();
  const said =
    shown &&
    (ctx.words.get(shown) ?? (shown.startsWith("#") ? undefined : shown));
  // (Localized names end in a mark for their gender: Plock^N.)
  return said?.replace(/\^\w$/, "").trim() || p.name;
};

/** A star of the pack: round another of its stars, or by itself with a place it gets as the mod is added (sim/galaxy.ts). */
function buildStar(p: Planet, ctx: Ctx): Made {
  const { star, radius, gravity, day, light } = starOf(p);
  const mine = ctx.group.get(p.name.toLowerCase());
  const around = mine ? undefined : aroundOf(p, ctx.stems, ctx.stars);
  const title = nameOf(p, ctx);
  return {
    title,
    file: {
      name: title.slice(0, 24),
      star,
      ...(ctx.holes.has(p.name.toLowerCase()) && { hole: true }),
      ...(mine ?? {
        around: around!.name,
        orbit: orbitOf(p, around!.star, ctx.muOf?.(around!.name)),
      }),
      radius,
      gravity,
      day,
      light,
    },
    notes: [],
    wanted: {},
  };
}
/** One world of the pack as a world file of ours, or why not (Refused). got: what its pictures came to; none: as if all were there. */
export function buildWorld(p: Planet, ctx: Ctx, got?: Got): Made {
  const template = templateOf(p);
  if (block(p.node, "Wormhole"))
    throw new Refused("It is a wormhole, and the game has none yet");
  if (isStar(p)) return buildStar(p, ctx);
  const around = aroundOf(p, ctx.stems, ctx.stars);
  const table = groundFor(template);
  const own = !!block(p.node, "PQS");
  const size = sizeOf(p, standFor(template));
  const km = size.radius / 1000;
  const air = airOf(p.node, table);
  const ocean = block(p.node, "Ocean");
  const wet = ocean
    ? !no(ocean, "enabled")
    : !!table?.sea && !yes(block(p.node, "Template"), "removeOcean");
  const ground =
    table && (table.like === "gas" ? !own : !p.gas)
      ? table
      : own && !p.gas
        ? bareOf(!!air, wet, km)
        : GAS;
  const gas = ground.like === "gas";
  if (km > (gas ? 20_000 : 2000) || km < 5)
    throw new Refused(
      `Its radius of ${Math.round(km).toLocaleString("en-US")} km is outside what the game takes (5 to ${gas ? "20,000" : "2,000"} km)`,
    );
  if (gas && !air) throw new Refused("A gas giant needs air, and it has none");
  const sea = gas ? undefined : seaOf(p, wet);
  const height = heightMapOf(p, size.radius);
  const color = colorMapOf(p);
  const normals = normalMapOf(p);
  const biomes = gas ? undefined : biomesOf(p, ctx.words);
  const tiles = gas ? undefined : tilesOf(p);
  const stem = ctx.stems.get(p.name.toLowerCase())!;
  const withHeight = !!height && (got ? got.height : true);
  // Ground of noise and craters only where no picture gives the shape: with one, our own detail is added.
  const {
    layers: blocks,
    left,
    dropped,
  } = gas || withHeight
    ? { layers: [], left: [], dropped: 0 }
    : layersOf(p, size.radius / 1000);
  // The pack's own noise is the ground, so none of our formula's hills are left; with none, our formula as strong as its relief.
  const rough = blocks.length
    ? 0
    : gas || withHeight
      ? 1
      : scaleOf(reliefOf(p), mostOf(ground.like), size.radius);
  // What lies and grows: what the pack scatters, else what our look gives, kept sparse.
  const scatter = gas ? { notes: [] as string[] } : growsOf(p);
  const seen = got ? got.color : color ? {} : false;
  const like =
    ground.look === "terra" && (seen || !sea?.sea) ? "desert" : ground.look;
  const plants = scatter.grows?.some((g) => /^(grass|shrub)$/.test(g.kind));
  if (plants && like !== "terra")
    scatter.notes.push(
      "It grows grass or shrubs, which only worlds that look like home have here: they are left out",
    );
  const paint = (seen && seen.paint) || paintFrom(p);
  const orbit = orbitOf(p, around.star, ctx.muOf?.(around.name));
  // Its reach, as worldFile.ts works it out, with room to spare for an orbit made smaller to fit: no ring is to end farther out than 0.3 of it.
  const parentMu = ctx.muOf?.(around.name);
  const reach = parentMu
    ? orbit.size *
      (around.star ? AU_M : 1000) *
      ((size.gravity * size.radius ** 2) / parentMu) ** 0.4 *
      0.3
    : undefined;
  const ringed = ringsOf(p, size.radius, reach);
  const picked = ringed.rings.map((r, i) =>
    r.map && (got ? got.rings?.[i] : true)
      ? `${stem}-ring${i}.webp`
      : undefined,
  );
  const file: Record<string, unknown> = {
    name: nameOf(p, ctx).slice(0, 24),
    around: around.name,
    orbit,
    radius: size.km,
    gravity: size.gravity,
    ...size.spin,
    ...(ringed.rings.length && {
      rings: ringed.rings.map(({ map: _map, ...r }, i) => ({
        ...r,
        ...(picked[i] && { picture: picked[i] }),
      })),
    }),
    ...(air && { air }),
    ...(sea?.sea && { sea: sea.sea }),
    ...(got?.regions && { regionMap: got.regions }),
    ground: {
      like: ground.like,
      seed: seedOf(p.name),
      ...(rough !== 1 && { height: rough }),
      ...(blocks.length && { layers: blocks }),
      ...(!gas && (scatter.grows ? { grows: scatter.grows } : { crowd: 0.3 })),
      ...(withHeight && {
        picture: `${stem}-height.png`,
        low: Math.round(height.low),
        high: Math.round(height.high),
      }),
    },
    look: {
      // "terra" makes its own colors and shows water: not with a picture, nor without a sea
      like,
      ...(seen && { picture: `${stem}-color.webp` }),
      ...(seen &&
        normals &&
        (got ? got.normals : true) && { normals: `${stem}-normals.webp` }),
      ...(tiles && tilesFile(tiles, stem, got)),
      ...paint,
    },
  };
  return {
    title: nameOf(p, ctx),
    file,
    notes: [
      ...size.notes,
      ...ringed.notes,
      ...(sea?.notes ?? []),
      ...scatter.notes,
      ...(dropped
        ? ["Some of its ground layers were left out, to keep the ground cheap"]
        : []),
      ...(left.length
        ? [`Its ground mods ${left.join(", ")} have no building block here yet`]
        : []),
    ],
    wanted: {
      ...(height && { height }),
      ...(color && { color }),
      ...(normals && { normals }),
      ...(tiles && { tiles }),
      ...(biomes && { biomes }),
      ...(ringed.rings.some((r) => r.map) && {
        rings: ringed.rings.map((r) => r.map),
      }),
    },
  };
}

/** The file of a world's ground tiles: each band's picture (bands with the same map share one) and its tilings. */
export const tileName = (
  t: TilesWant,
  band: (typeof BANDS)[number],
  stem: string,
) =>
  `${stem}-tile-${BANDS.find((o) => t.tiles[o]?.map === t.tiles[band]?.map)}.webp`;
function tilesFile(t: TilesWant, stem: string, got?: Got) {
  const out: Record<string, unknown> = {};
  for (const b of BANDS) {
    const w = t.tiles[b];
    if (w && (got ? got.tiles?.[b] : true))
      out[b] = {
        picture: tileName(t, b, stem),
        near: Math.min(1e6, Math.max(1, w.near)),
        far: Math.min(1e6, Math.max(1, w.far)),
      };
  }
  return Object.keys(out).length
    ? {
        tiles: {
          ...out,
          bands: t.bands.map((x) => Math.min(1, Math.max(-1, x))),
        },
      }
    : {};
}
