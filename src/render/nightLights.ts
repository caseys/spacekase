import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  asin,
  atan,
  exp2,
  float,
  floor,
  fract,
  log2,
  max,
  mix,
  mx_cell_noise_float,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { tilted } from "./groundNoise";
import { Q } from "../quality";
import { worldsName } from "../sim/added";
import { NIGHT_H, NIGHT_TEXEL, NIGHT_W } from "../terrain/nightMap";
import nightWorker from "../terrain/nightWorker.ts?worker&url";
import { keepMap, keptMap } from "./keptMaps";

type Node = any;

/** The night map at half the width: each dot the mean of four, a few rows at a time so that no frame waits long. */
async function halved(full: Uint8Array) {
  const [w, h] = [NIGHT_W / 2, NIGHT_H / 2];
  const out = new Uint8Array(w * h * 2);
  const row = NIGHT_W * 2;
  for (let j = 0, k = 0; j < h; j++) {
    if (j % 128 === 0) await new Promise((r) => setTimeout(r));
    for (let i = 0; i < w; i++)
      for (let c = 0, a = j * 2 * row + i * 4; c < 2; c++, a++, k++)
        out[k] =
          (full[a] + full[a + 2] + full[a + row] + full[a + row + 2] + 2) >> 2;
  }
  return out;
}

/** Share of the places for a point of light that have one, at most. */
const MOST = 0.4;

/**
 * Points of light a few pixels apart, at two sizes that blend into each other as one comes nearer. p: where, m; lit: how
 * many of them there are, 0 to 1; fw: m that a pixel covers; least: m, they're no closer together than this. level: all of p is
 * on a plane of one y, where each is seen whole.
 */
export function sparks(
  p: Node,
  lit: Node,
  fw: Node,
  least: number,
  level = false,
): Node {
  const size = log2(fw.mul(3.5).max(least)).toVar();
  const points = (n: Node) => {
    const q = p.div(exp2(n)).toVar();
    const cell = floor(q).add(n.mul(17)).toVar();
    const on = mx_cell_noise_float(cell);
    const hue = mx_cell_noise_float(cell.add(311)).toVar();
    // Not in the middle of its cell, or they stand in rows.
    const off = fract(vec3(71.3, 137.9, 293.1).mul(hue)).sub(0.5);
    const r = fract(q)
      .sub(0.5)
      .sub(off.mul(0.5))
      .mul(vec3(1, level ? 0 : 1, 1))
      .length();
    return (
      mix(vec3(1, 0.5, 0.17), vec3(1, 0.78, 0.5), hue)
        // (However lit it is, there is dark between them: they don't run together.)
        .mul(step(float(1).sub(lit.mul(1.1).min(MOST)), on))
        .mul(smoothstep(0.5, 0.08, r))
        .mul(hue.mul(1.4).add(0.5))
    );
  };
  const n = floor(size).toVar();
  return mix(points(n), points(n.add(1)), fract(size));
}

/**
 * Where a town is drawn itself (cities.ts) the ground under and round it is not lit as well, or it would stand in a halo.
 * For the nearest city and the nearest small town: its middle (unit direction), how far it goes, m, and how much of this.
 */
export const DRAWN = [0, 1].map(() => ({
  dir: uniform(new THREE.Vector3(0, 1, 0)),
  r: uniform(1),
  much: uniform(0),
}));
/** What is left of the ground's own light at planet-fixed unit direction dir. */
export const unlessDrawn = (dir: Node, radius: number): Node =>
  DRAWN.reduce((left: Node, t) => {
    const d = dir.sub(t.dir).length().mul(radius).div(t.r);
    return left.mul(smoothstep(2.4, 1.1, d).mul(t.much).oneMinus());
  }, float(1));

/**
 * Tellus's lights as seen from orbit: a map of how lit each place is (terrain/nightMap.ts), broken up into single points
 * of light about as fine as the screen shows, so that it stays crisp from any height. Nearer than some 50 km it fades:
 * down there only the cities and towns that are there are lit (render/cities.ts; beyond those, the ground in terrain.ts).
 */
export class NightLights {
  private readonly tex: THREE.DataTexture;
  private readonly ready: Node;
  private readonly uTexel = uniform(NIGHT_TEXEL); // m along the equator a dot of the picture held covers
  private worker: Worker | null = null;
  private width = 0; // of the picture held, or being made
  private asked = 0;

  constructor() {
    this.tex = new THREE.DataTexture(new Uint8Array(2), 1, 1, THREE.RGFormat);
    // (Looked at as it is drawn with, so that a change of level is followed.)
    this.ready = uniform(0).onRenderUpdate(() => this.fit());
    this.fit();
  }

  /** Have the picture as wide as the level has it: the map as it is, or half that. */
  private fit() {
    const width = Q().cityLights < NIGHT_W ? NIGHT_W / 2 : NIGHT_W;
    if (width === this.width) return;
    this.width = width;
    // (The whole map is not held on to for this: it is got again, and what was there is shown until then.)
    const asked = ++this.asked;
    this.worker?.terminate();
    void keptMap("night", nightWorker).then((kept) => {
      if (asked !== this.asked) return;
      if (kept) return this.show(kept as Uint8Array, asked);
      const w = new Worker(nightWorker, { type: "module", name: worldsName() });
      this.worker = w;
      w.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
        w.terminate();
        keepMap("night", nightWorker, data);
        void this.show(data, asked);
      };
      w.onerror = () => w.terminate();
    });
  }

  private async show(full: Uint8Array, asked: number) {
    const width = this.width;
    const data = width < NIGHT_W ? await halved(full) : full;
    if (asked !== this.asked) return;
    const t = this.tex;
    t.dispose();
    t.image = { data, width, height: width / 2 };
    t.wrapS = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    this.uTexel.value = (NIGHT_TEXEL * NIGHT_W) / width;
    this.ready.value = 1;
  }

  dispose() {
    this.asked++;
    this.worker?.terminate();
    this.tex.dispose();
  }

  private read(dir: Node, fw: Node): Node {
    const uv = vec2(
      atan(dir.z, dir.x)
        .div(2 * Math.PI)
        .add(0.5),
      asin(dir.y.clamp(-1, 1)).div(Math.PI).add(0.5),
    );
    return texture(this.tex, uv).level(max(log2(fw.div(this.uTexel)), 0));
  }
  /** How much of a small town the ground at dir is, 0 to 1. */
  town(dir: Node, fw: Node): Node {
    return smoothstep(0.12, 0.6, this.read(dir, fw).y);
  }

  /** The light of the ground at planet-fixed unit direction dir. dark: 0 by day, 1 at night. fw: m that a pixel covers. */
  at(dir: Node, radius: number, dist: Node, fw: Node, dark: Node): Node {
    return Fn(() => {
      const o = vec3(0).toVar();
      // The small towns show from nearer than the rest: they are really there.
      const w = smoothstep(9_000, 16_000, dist)
        .mul(dark)
        .mul(this.ready)
        .toVar();
      If(w.greaterThan(0), () => {
        const here = this.read(dir, fw).toVar();
        const lit = here.x
          .mul(smoothstep(18_000, 55_000, dist))
          .max(here.y.mul(0.55))
          .mul(unlessDrawn(dir, radius))
          .toVar();
        If(lit.greaterThan(0.004), () => {
          const fine = sparks(tilted(dir.mul(radius)), lit, fw, 90);
          const haze = vec3(1, 0.55, 0.24).mul(lit.min(0.5)).mul(0.14);
          o.assign(fine.mul(lit.mul(0.9).add(0.9)).add(haze).mul(w));
        });
      });
      return o;
    })();
  }
}
