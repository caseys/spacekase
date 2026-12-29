import { Fn, If, abs, clamp, float, smoothstep, vec2, vec3 } from "three/tsl";
import type { Body, Tile } from "../sim/bodies";
import { WRAP } from "./groundNoise";
import { BumpPic, bumpStrength } from "./bumpPic";

type Node = any;
const BANDS = ["low", "mid", "high", "steep"] as const;
/** m from the camera: the near tiling is all there is inside the first, the far one all there is beyond the second. */
const NEAR = [6_000, 1_500] as const;
/** m: the tiles fade out between these. */
const REACH = [60_000, 20_000] as const;

/** m: tiles smaller than this use the ground's wrapped metres (WRAP holds a whole number of them); bigger ones use the true position, whose float error here is far under a tile's texel. */
const SMALL = 1_000;
const SKIP = 0.05;

/**
 * A pack's ground normal maps, laid over the ground close up by planet-fixed metres, three ways so cliffs don't
 * stretch: one for each band (low, mid and high ground, and steep), blended by height and slope as the pack's colours are.
 */
export class PackTiles {
  private readonly pics = new Map<string, BumpPic>();
  constructor(private readonly body: Body) {
    for (const b of BANDS) {
      const t = body.paint?.tiles?.[b];
      if (t && !this.pics.has(t.picture))
        this.pics.set(t.picture, new BumpPic(t.picture, true));
    }
  }
  private one(t: Tile, P: Node, dir: Node, k: Node, near: Node): Node {
    const pic = this.pics.get(t.picture)!;
    const radius = this.body.radius;
    const lay = (n: number) => {
      const size = (2 * Math.PI * radius) / n;
      const small = size < SMALL;
      const Q = small ? P : dir.mul(radius);
      const s = small ? Math.max(1, Math.round(WRAP / size)) / WRAP : 1 / size;
      // (Green runs towards the top row of the picture.)
      const g = (u: Node) => {
        const v = pic.node.sample(u.mul(s)).rg.mul(2).sub(1);
        const d = v.div(float(1).sub(v.dot(v)).max(0.09).sqrt());
        return vec2(d.x.negate(), d.y);
      };
      const o = vec3(0).toVar();
      If(k.x.greaterThan(SKIP), () => {
        const a = g(vec2(Q.y, Q.z));
        o.addAssign(vec3(0, a.x, a.y).mul(k.x));
      });
      If(k.y.greaterThan(SKIP), () => {
        const a = g(vec2(Q.x, Q.z));
        o.addAssign(vec3(a.x, 0, a.y).mul(k.y));
      });
      If(k.z.greaterThan(SKIP), () => {
        const a = g(vec2(Q.x, Q.y));
        o.addAssign(vec3(a.x, a.y, 0).mul(k.z));
      });
      return o;
    };
    const o = vec3(0).toVar();
    If(near.greaterThan(0), () => o.addAssign(lay(t.near).mul(near)));
    If(near.lessThan(1), () => o.addAssign(lay(t.far).mul(float(1).sub(near))));
    return o;
  }
  /** Slope in planet-fixed axes for bump(). P: planet-fixed metres modulo WRAP; dir: up there; h: m above the mean; steep: 0..1. */
  slope(P: Node, dir: Node, dist: Node, h: Node, steep: Node): Node {
    const tiles = this.body.paint!.tiles!;
    const range = this.body.terrain.picture;
    const bands = tiles.bands;
    const reach = smoothstep(REACH[0], REACH[1], dist);
    return Fn(() => {
      const o = vec3(0).toVar();
      If(bumpStrength.greaterThan(0).and(reach.greaterThan(0)), () => {
        const w = vec3(abs(dir.x), abs(dir.y), abs(dir.z)).pow(4);
        const k = w.div(w.x.add(w.y).add(w.z));
        const near = smoothstep(NEAR[0], NEAR[1], dist);
        // (Where the pack has no height picture, all ground counts as mid.)
        const f = range
          ? clamp(h.sub(range.low).div(range.high - range.low), 0, 1)
          : float(0.5);
        const lo = float(1).sub(smoothstep(bands[0], bands[1], f));
        const hi = smoothstep(bands[2], bands[3], f);
        const weight: Record<(typeof BANDS)[number], Node> = {
          low: lo,
          mid: clamp(float(1).sub(lo).sub(hi), 0, 1),
          high: hi,
          steep: float(1),
        };
        const flat = float(1).sub(steep);
        for (const b of BANDS) {
          const t = tiles[b];
          if (!t) continue;
          const wb = b === "steep" ? steep : weight[b].mul(flat);
          If(wb.greaterThan(0.02), () =>
            o.addAssign(this.one(t, P, dir, k, near).mul(wb)),
          );
        }
        o.assign(o.mul(reach).mul(bumpStrength));
      });
      return o;
    })();
  }
  dispose() {
    for (const p of this.pics.values()) p.dispose();
    this.pics.clear();
  }
}

const made = new Map<Body, PackTiles>();
export function tilesOf(body: Body): PackTiles | undefined {
  if (!body.paint?.tiles) return undefined;
  let t = made.get(body);
  if (!t) made.set(body, (t = new PackTiles(body)));
  return t;
}
export function dropTiles(body: Body) {
  made.get(body)?.dispose();
  made.delete(body);
}
