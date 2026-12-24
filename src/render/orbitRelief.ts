import { Fn, If, float, vec3 } from "three/tsl";
import { wide } from "./groundNoise";
import { bumpStrength } from "./bumpPic";

type Node = any;

/**
 * Relief for a world seen from far: the tiles give none out there, so low rolling and broad ranges are read from noise
 * at planet scale (slope for bump(), m per m). It comes in as `far` does, where the near layers are still on, and costs two
 * reads, none at all once its features are lost in a pixel or the setting is off.
 */
export function orbitRelief(
  dir: Node,
  radius: number,
  fw: Node,
  far: Node,
): Node {
  return Fn(() => {
    const o = vec3(0).toVar();
    If(bumpStrength.greaterThan(0).and(far.greaterThan(0)), () => {
      const p = dir.mul(radius);
      const small = wide(p, 3_000, fw);
      const broad = wide(p, 30_000, fw);
      o.assign(
        small.yzw.mul(220).add(broad.yzw.mul(1_800)).mul(far).mul(bumpStrength),
      );
    });
    return o;
  })().mul(float(1));
}
