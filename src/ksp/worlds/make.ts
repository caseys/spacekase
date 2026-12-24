import { WIDER } from "../../config.ts";
import { OURS } from "../../sim/bodies.ts";
import { widest } from "../../terrain/pictures.ts";
import { kids, readCfg, val, type Node } from "../cfg.ts";
import { buildWorld, type Ctx, type Got, type Made } from "./build.ts";
import { normalPicture } from "./normals.ts";
import { tileName } from "./build.ts";
import { BANDS } from "./tiles.ts";
import { regionMapOf } from "./biomes.ts";
import { colorPicture, decode, grayPng, heights, wideFor } from "./pictures.ts";
import {
  block,
  findPlanets,
  Refused,
  type Patch,
  type Planet,
} from "./planet.ts";
import { applyPatch } from "./patch.ts";
import { standIn, STOCK } from "./names.ts";
import { withoutMiddles } from "./middles.ts";
import { counts, partOf } from "./when.ts";
import { stemOf } from "./parents.ts";
import { stripOf } from "./ringStrip.ts";
import { sizeOf } from "./size.ts";
import { groupOf, isStar } from "./star.ts";
import { standFor, templateOf } from "./templates.ts";
import { Bundle } from "./unity.ts";
import type { Image } from "../image.ts";
import { writeWebp } from "../webp.ts";

/** A world found in a pack. why: it can't come over, and this is the reason. */
export interface FoundWorld {
  key: string;
  title: string;
  /** What it goes round, as the pack names it. */ around: string;
  why?: string;
  notes: string[];
  /** As it would be without its pictures: for the game's own check of it. */ file?: Record<
    string,
    unknown
  >;
}
/** What the files of a pack can give. */
export interface Files {
  list: { path: string; size: number }[];
  find(path: string): string | undefined;
  read(path: string): Promise<Uint8Array>;
}
/** A world made: its file, and the pictures that go with it (name, bytes). */
export interface World {
  key: string;
  title: string;
  file: Record<string, unknown>;
  pictures: { file: string; bytes: Uint8Array; type: string }[];
  notes: string[];
}

/** How hard a world of the pack pulls, m³/s²; 0 where it doesn't say. */
function pullOf(p: Planet): number {
  try {
    const z = sizeOf(p, standFor(templateOf(p)));
    return z.gravity * z.radius ** 2;
  } catch {
    return 0;
  }
}
const EXTENSIONS = ["dds", "png", "tga", "jpg", "jpeg"];

/** Finds the planets in a pack's cfg files, and makes worlds of them. */
export class Worlds {
  planets: Planet[] = [];
  /** Changes to worlds that are not the pack's: left out. */ changes = 0;
  /** Changes to its own worlds that can't be made. */ unmade = 0;
  private patches: Patch[] = [];
  private ctx: Ctx = {
    words: new Map(),
    stems: new Map(),
    stars: new Set(),
    group: new Map(),
    holes: new Set(),
  };
  /** Blocks with the pack's settings, which its conditions look at. */
  private settings: Node[] = [];
  /** Its black holes, by name in lower case. */
  private holes = new Set<string>();
  /** The mods that are part of it, for its conditions. */
  private mods = new Set(["kopernicus", "modularflightintegrator", "squad"]);
  private bundles: Promise<(Bundle | string)[]> | null = null;
  constructor(private files: Files) {}

  /** One cfg file's text, if it has worlds. */
  add(path: string, text: string) {
    if (/^\s*\w*Settings\s*\{?\s*$/im.test(text))
      this.settings.push(
        ...readCfg(text).nodes.filter((n) => /^\w*Settings$/i.test(n.name)),
      );
    if (/^\s*Singularity_object\b/m.test(text))
      for (const n of readCfg(text).nodes)
        for (const o of kids(n, "Singularity_object"))
          if (!val(o, "wormholeTarget"))
            this.holes.add(val(o, "name")?.trim().toLowerCase() ?? "");
    if (!/^\s*[@%+!-]?Kopernicus(?![A-Za-z])/m.test(text)) return;
    const root = readCfg(text);
    for (const n of root.nodes)
      for (const m of partOf(n.name)) this.mods.add(m);
    const found = findPlanets(root, path);
    this.planets.push(...found.planets);
    this.patches.push(...found.patches);
    this.changes += found.others;
  }
  /** The mod's own folder in GameData where most of the worlds are. */
  folder(): string {
    const n = new Map<string, number>();
    for (const p of this.planets) {
      const top = /(?:^|\/)GameData\/([^/]+)\//i.exec(p.path)?.[1];
      if (top) n.set(top, (n.get(top) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  }
  /** What stands under a condition that isn't met here goes: beside mods that aren't in the zip, or with a setting that is off. */
  private weed() {
    for (const f of this.files.list) {
      // Its folder in GameData, or the first there is, where it was zipped without; and what its code is called.
      const top =
        /(?:^|\/)GameData\/([^/]+)\//i.exec(f.path)?.[1] ??
        /^([^/]+)\//.exec(f.path)?.[1];
      if (top) this.mods.add(top.toLowerCase());
      const code = /([^/]+)\.dll$/i.exec(f.path)?.[1];
      if (code) this.mods.add(code.toLowerCase());
    }
    const all: Node = {
      name: "",
      values: [],
      nodes: [
        ...this.settings,
        ...STOCK.map((n) => ({
          name: "Body",
          values: [["name", n]] as [string, string][],
          nodes: [],
        })),
        ...this.planets.map((p) => ({ ...p.node, name: "Body" })),
      ],
    };
    // (What a change to one world asks of it with HAS, it asks of that world.)
    const met = ([outer, inner]: readonly string[], it: Node) =>
      counts(outer, this.mods, all) && counts(inner, this.mods, it);
    const patched = (name: string) =>
      this.planets.find((p) => p.name.toLowerCase() === name.toLowerCase());
    this.patches = this.patches.filter((p) =>
      met(p.when, patched(p.target)?.node ?? all),
    );
    this.planets = this.planets.filter((p) => met(p.when, p.node));
  }
  /** Once all files are read: names are unique, and #LOC words are known. */
  settle(words: ReadonlyMap<string, string>) {
    // Only the first of a name: another is a change to it. A KSP world's own name is a change to ours, which stands in for it.
    this.weed();
    const before = this.planets.length;
    this.planets = this.planets.filter(
      (p, i) =>
        standIn(p.name) === undefined &&
        this.planets.findIndex(
          (q) => q.name.toLowerCase() === p.name.toLowerCase(),
        ) === i,
    );
    this.changes += before - this.planets.length;
    for (const { target, node } of this.patches) {
      const p = this.planets.find(
        (x) => x.name.toLowerCase() === target.toLowerCase(),
      );
      if (!p) this.changes++;
      else if (!applyPatch(p.node, node)) this.unmade++;
    }
    this.patches = [];
    this.planets = withoutMiddles(this.planets, pullOf);
    const stems = new Map<string, string>();
    const taken = new Set<string>();
    for (const p of this.planets) {
      let stem = stemOf(p.name);
      for (let i = 2; taken.has(stem); i++) stem = `${stemOf(p.name)}-${i}`;
      taken.add(stem);
      stems.set(p.name.toLowerCase(), stem);
    }
    const muOf = (around: string) => {
      const ours = OURS.find((b) => b.name === around);
      // (in the measure of the pack's own: worldFile.ts makes its worlds WIDER)
      if (ours) return ours.star ? ours.mu : ours.mu / WIDER ** 2;
      const q = this.planets.find(
        (x) => stems.get(x.name.toLowerCase()) === around,
      );
      return (q && pullOf(q)) || undefined;
    };
    const stars = new Set(
      this.planets.filter(isStar).map((p) => p.name.toLowerCase()),
    );
    this.ctx = {
      words,
      stems,
      stars,
      group: groupOf(this.planets),
      holes: this.holes,
      muOf,
    };
  }

  /** Each world as it would be without its pictures, to say what there is. */
  found(): FoundWorld[] {
    return this.planets.map((p) => {
      const key = this.ctx.stems.get(p.name.toLowerCase())!;
      const around = val(block(p.node, "Orbit"), "referenceBody")?.trim() ?? "";
      try {
        const m = buildWorld(p, this.ctx);
        return { key, title: m.title, around, notes: m.notes, file: m.file };
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        return { key, title: p.name, around, notes: [], why: e.message };
      }
    });
  }
  /** The dry files, for the game's own check of them. */
  dry(): { key: string; file: Record<string, unknown> }[] {
    return this.planets.flatMap((p) => {
      try {
        return [
          {
            key: this.ctx.stems.get(p.name.toLowerCase())!,
            file: buildWorld(p, this.ctx).file,
          },
        ];
      } catch {
        return [];
      }
    });
  }

  /** Each bundle in the pack that can be read, and why the others can't. */
  private async bundled() {
    this.bundles ??= Promise.all(
      this.files.list
        .filter((f) => /\.unity3d$/i.test(f.path))
        .map(async (f) => {
          try {
            if (f.size > 512 * 1024 * 1024)
              throw new Error("it is over 512 MB");
            return new Bundle(await this.files.read(f.path));
          } catch (e) {
            return `${f.path.split("/").pop()}: ${(e as Error).message}`;
          }
        }),
    );
    return this.bundles;
  }
  /** A picture the pack names: as a file, by any of the usual endings, or inside a Unity bundle. */
  private async picture(map: string): Promise<Image> {
    if (/^BUILTIN\//i.test(map))
      throw new Error(`${map.slice(8)} is one of KSP's own`);
    const bare = map.replace(/\.[a-z0-9]+$/i, "");
    for (const end of [map.split(".").pop()!, ...EXTENSIONS]) {
      const path = this.files.find(`${bare}.${end}`);
      if (path) return decode(await this.files.read(path), path);
    }
    const name = bare.split(/[\\/]/).pop()!.toLowerCase();
    const why: string[] = [];
    for (const b of await this.bundled()) {
      if (typeof b === "string") why.push(b);
      else {
        const t = b.textures.find((x) => x.name === name);
        if (t) return b.picture(t);
      }
    }
    throw new Error(
      `there is no ${map.split(/[\\/]/).pop()} in this zip${why.length ? ` (a bundle can't be read: ${why.join("; ")})` : ""}`,
    );
  }

  /** One world, with its pictures. most: how wide its height picture may be. undefined: it can't come over. */
  async make(key: string, most = Infinity): Promise<World | undefined> {
    const p = this.planets.find(
      (q) => this.ctx.stems.get(q.name.toLowerCase()) === key,
    )!;
    let wanted: Made["wanted"];
    try {
      wanted = buildWorld(p, this.ctx).wanted;
    } catch {
      return undefined;
    }
    const got: Got = { height: false, color: false };
    const pictures: World["pictures"] = [];
    const notes: string[] = [];
    const radius = Number(buildWorld(p, this.ctx).file.radius) * 1000 * WIDER;
    if (wanted.height)
      try {
        const im = await this.picture(wanted.height.map);
        const wide = wideFor(im, Math.min(most, widest(radius)));
        if (!wide) throw new Error("it is under 64 points wide");
        pictures.push({
          file: `${key}-height.png`,
          bytes: await grayPng(heights(im, wide), wide),
          type: "image/png",
        });
        got.height = true;
      } catch (e) {
        notes.push(`Its height picture was left out: ${(e as Error).message}`);
      }
    if (wanted.color)
      try {
        const c = await colorPicture(await this.picture(wanted.color));
        pictures.push({
          file: `${key}-color.webp`,
          bytes: c.file,
          type: "image/webp",
        });
        got.color = { paint: c.paint };
      } catch (e) {
        notes.push(`Its color picture was left out: ${(e as Error).message}`);
      }
    if (wanted.normals && got.color)
      try {
        pictures.push({
          file: `${key}-normals.webp`,
          bytes: await normalPicture(await this.picture(wanted.normals)),
          type: "image/webp",
        });
        got.normals = true;
      } catch (e) {
        notes.push(`Its normal map was left out: ${(e as Error).message}`);
      }
    if (wanted.tiles) {
      const done = new Map<string, boolean>();
      got.tiles = {};
      for (const b of BANDS) {
        const w = wanted.tiles.tiles[b];
        if (!w) continue;
        if (!done.has(w.map))
          try {
            pictures.push({
              file: tileName(wanted.tiles, b, key),
              bytes: await normalPicture(await this.picture(w.map)),
              type: "image/webp",
            });
            done.set(w.map, true);
          } catch (e) {
            done.set(w.map, false);
            notes.push(
              `A normal map of its ground was left out: ${(e as Error).message}`,
            );
          }
        got.tiles[b] = done.get(w.map);
      }
    }
    if (wanted.biomes)
      try {
        const r = regionMapOf(
          await this.picture(wanted.biomes.map),
          wanted.biomes.list,
        );
        if (r) {
          got.regions = r.map;
          if (r.cut)
            notes.push(
              `Its biome map has ${r.cut} more places than the game keeps (the largest ${r.map.names.length} are kept): the smallest were left out`,
            );
        }
      } catch (e) {
        notes.push(`Its biome map was left out: ${(e as Error).message}`);
      }
    got.rings = [];
    for (const [i, map] of (wanted.rings ?? []).entries())
      try {
        if (!map) throw new Error("it has no picture");
        const strip = await writeWebp(stripOf(await this.picture(map)), "cut");
        pictures.push({
          file: `${key}-ring${i}.webp`,
          bytes: strip,
          type: "image/webp",
        });
        got.rings[i] = true;
      } catch (e) {
        got.rings[i] = false;
        if (map)
          notes.push(`A ring's picture was left out: ${(e as Error).message}`);
      }
    const m = buildWorld(p, this.ctx, got);
    return {
      key,
      title: m.title,
      file: m.file,
      pictures,
      notes: [...m.notes, ...notes],
    };
  }
}
