import {
  Fn,
  If,
  asin,
  atan,
  clamp,
  cross,
  float,
  fract,
  fwidth,
  max,
  normalize,
  select,
  vec2,
  vec3,
} from "three/tsl";
import { BumpPic, bumpStrength } from "./bumpPic";
import type { Body } from "../sim/bodies";

type Node = any;

/** A world's normal map from a mod (Body.paint.normals), laid like its color picture: north up, longitude 0 in the middle. */
export class WorldNormals {
  private readonly pic: BumpPic;
  private readonly node: Node;
  constructor(ref: string) {
    this.pic = new BumpPic(ref, false);
    this.node = this.pic.node;
  }
  /** The slope it gives at a planet-fixed unit direction, in planet-fixed axes (m per m), for bump(); zero when switched off. */
  slope(dir: Node): Node {
    return Fn(() => {
      const o = vec3(0).toVar();
      If(bumpStrength.greaterThan(0), () => {
        const u = atan(dir.z.negate(), dir.x)
          .div(2 * Math.PI)
          .add(0.5)
          .toVar();
        const v = asin(clamp(dir.y, -1, 1))
          .div(-Math.PI)
          .add(0.5);
        // (Where the picture's ends meet, as in worldPicture.ts.)
        const other = fract(u.add(0.5)).sub(0.5).toVar();
        const way = select(
          fwidth(u).lessThan(fwidth(other).add(1e-4)),
          u,
          other,
        );
        const t = this.node.sample(vec2(way, v)).rg.mul(2).sub(1);
        const up = max(float(1).sub(t.dot(t)), 0.09).sqrt();
        const east = normalize(
          vec3(dir.z, 0, dir.x.negate()).add(vec3(1e-6, 0, 0)),
        );
        const north = cross(dir, east);
        o.assign(
          east.mul(t.x).add(north.mul(t.y)).div(up).negate().mul(bumpStrength),
        );
      });
      return o;
    })();
  }
  dispose() {
    this.pic.dispose();
  }
}

const made = new Map<Body, WorldNormals>();
/** Its normal map, made when it has one and kept till dispose. */
export function normalsOf(body: Body): WorldNormals | undefined {
  const ref = body.paint?.normals;
  if (!ref) return undefined;
  let n = made.get(body);
  if (!n) made.set(body, (n = new WorldNormals(ref)));
  return n;
}
export function dropNormals(body: Body) {
  made.get(body)?.dispose();
  made.delete(body);
}
