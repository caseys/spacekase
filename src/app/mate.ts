import { BODIES, bodyPos } from "../sim/bodies";
import { propagate } from "../sim/kepler";
import type { Patch } from "../sim/predict";
import type { Snapshot } from "../sim/protocol";
import { add, sub, type Vec3 } from "../sim/vec";
import { patchLine } from "../render/cockpitMap";
import type { MateNow } from "../render/orbitPage";
import { roundOf } from "./chart";
import { caCur, patches, queue, target, targetShip } from "./ctx";

/** A body, what it goes round, and so on up to the star. */
const above = (id: number): number[] => {
  const p = BODIES[id].parent;
  return p === null ? [id] : [id, ...above(p)];
};
/**
 * Both ways round, seen from the body they share: a ship at the moon aiming at the next planet has the star in the
 * middle. home: what the target goes round. at: where it is from there. path: its way round it.
 */
function wideNow(
  s: Snapshot,
  home: number,
  at: Vec3,
  path: Vec3[],
): MateNow["wide"] {
  const ours = above(s.body);
  const theirs = above(home);
  const mid = ours.find((b) => theirs.includes(b));
  if (mid === undefined) return null;
  const C = BODIES[mid];
  const from = (b: number) => sub(bodyPos(BODIES[b], s.t), bodyPos(C, s.t));
  /** The moon or planet of the one in the middle that it is at. */
  const under = (chain: number[]) => BODIES[chain[chain.indexOf(mid) - 1]];
  return {
    name: C.name,
    radius: C.radius,
    here: add(s.r, from(s.body)),
    there: add(at, from(home)),
    path: mid === home ? path : roundOf(under(theirs)),
    ways: [
      ...(mid === s.body ? [] : [roundOf(under(ours))]),
      ...patches.filter((p) => p.body === mid).map((p) => patchLine(p)),
    ],
  };
}
/** The target on the cockpit's ORBIT page: its way round, if it is round the same body, and the nearest pass. */
export function mateNow(
  s: Snapshot,
  ships: {
    shipWorld(id: string, t: number): { body: number; r0: Vec3 } | null;
    shipPath(id: string, t: number): Patch[] | null;
    shipName(id: string): string | null;
  },
): MateNow | null {
  const near = caCur && caCur.t > s.t ? caCur : null;
  const closest = near && {
    in: near.t - s.t,
    dist: near.dist,
    meet:
      queue.length || near.t > (patches[0]?.t1 ?? 0)
        ? null
        : propagate(s.r, s.v, near.t - s.t, BODIES[s.body].mu).r,
  };
  if (targetShip !== null) {
    const w = ships.shipWorld(targetShip, s.t);
    const path = ships.shipPath(targetShip, s.t)?.[0];
    return {
      name: ships.shipName(targetShip) ?? "",
      at: w?.body === s.body ? w.r0 : null,
      path: path?.body === s.body ? patchLine(path) : [],
      closest,
      wide:
        w &&
        wideNow(s, w.body, w.r0, path?.body === w.body ? patchLine(path) : []),
    };
  }
  if (target === null) return null;
  const T = BODIES[target];
  const round = T.parent === s.body && !!T.orbit;
  return {
    name: T.name,
    at: round ? sub(bodyPos(T, s.t), bodyPos(BODIES[s.body], s.t)) : null,
    path: round ? roundOf(T) : [],
    closest,
    // (aiming at what it already goes round, or what that goes round: that one is in the middle)
    wide:
      T.parent === null || above(s.body).includes(T.id)
        ? wideNow(s, T.id, [0, 0, 0], [])
        : wideNow(
            s,
            T.parent,
            sub(bodyPos(T, s.t), bodyPos(BODIES[T.parent], s.t)),
            roundOf(T),
          ),
  };
}
