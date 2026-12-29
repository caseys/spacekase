import { partDef } from "../vessel/catalog";
import { scaleId } from "../vessel/scaleName";
import { versionId } from "../vessel/versions";
import {
  add,
  cross,
  len,
  norm,
  qFromBasis,
  qRotate,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { asPart, vec } from "./poses";
import { kids, val, type Node } from "./cfg";
import { FIT } from "./fit";
import { numberOf } from "./fuelLines";
import { squash } from "./stockParts";

/**
 * KSP's struts (the EAS-4, `strutConnector`) as our Strut. In the file a strut is a CompoundPart: it
 * stands where its near end is, on the side of the part it hangs on, and its PARTDATA has the part it reaches (`tgt`, by its number)
 * and the far end in the strut's own axes (`pos`).
 */
export const isStrut = (key: string) => key === squash("strutConnector");

const STRUT = "strut.S";
const MOST = 400;
/** Shorter than this it is no strut. */
const LEAST = 0.15;

/** A strut in the file: the part it hangs on and the one it reaches (by their place in the file), and both ends, in our axes and lengths as the file has them. */
export interface Filed {
  at: number;
  to: number;
  near: Vec3;
  far: Vec3;
}

/**
 * The struts of a file. ks: each part's number in its name, where it is and how it stands (ours axes, as craftFile reads them);
 * srfOf: the part each hangs on the side of. A strut that hangs on nothing or reaches nothing in the file is left out.
 */
export function filedStruts(
  blocks: Node[],
  ks: { token: string; name: string; pos: Vec3; q: Quat }[],
  srfOf: number[],
): { struts: Filed[]; lost: number } {
  const byNumber = new Map(ks.map((k, i) => [numberOf(k.token), i]));
  const struts: Filed[] = [];
  let lost = 0;
  ks.forEach((k, i) => {
    if (!isStrut(squash(k.name))) return;
    const d = kids(blocks[i], "PARTDATA")[0];
    const to = byNumber.get((val(d, "tgt") ?? "").trim()) ?? -1;
    const v = vec(val(d, "pos")).map((x) => x * FIT) as Vec3;
    // (One of no length was never fixed in KSP: it reaches nothing.)
    if (
      srfOf[i] < 0 ||
      to < 0 ||
      to === i ||
      len(v) < LEAST ||
      struts.length >= MOST
    ) {
      lost++;
      return;
    }
    const far = add(k.pos, qRotate(k.q, [-v[0], v[1], v[2]]));
    struts.push({ at: srfOf[i], to, near: k.pos, far });
  });
  return { struts, lost };
}

/** Our Strut from a to b: its foot at a, the length that is nearest, sized to reach b. Null: a and b are the same place, or much further apart than the file's was (was). */
export function strutFrom(a: Vec3, b: Vec3, was: number) {
  const L = len(sub(b, a));
  if (!(L >= LEAST) || L > 2 * was + 2) return null;
  const d = partDef(STRUT);
  const opts = Object.entries(d.versions!.length.options).map(([k, o]) => ({
    k,
    h: (o.set?.h as number | undefined) ?? d.h,
  }));
  const best = opts.reduce((x, y) =>
    Math.abs(Math.log(y.h / L)) < Math.abs(Math.log(x.h / L)) ? y : x,
  );
  const part = scaleId(
    versionId(STRUT, d.versions, { length: best.k }),
    L / best.h,
  );
  const Y = norm(sub(b, a));
  const side: Vec3 = Math.abs(Y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const X = norm(cross(Y, side));
  return { part, ...asPart({ p: a, q: qFromBasis(X, Y, cross(X, Y)) }) };
}
