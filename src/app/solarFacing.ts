/**
 * solarFacing.ts: what solar cells that look one way are making, in words, for a part's menu.
 */
import { BODIES } from "../sim/bodies";
import { facing as cellsFacing, lookFrom } from "../sim/aims";
import type { Snapshot } from "../sim/protocol";
import type { Vec3 } from "../sim/vec";
import { partDef } from "../vessel/catalog";
import { orient, type Compiled } from "../vessel/craft";
import { fmtW, powerOf } from "../vessel/power";

export function madeFacing(
  part: Compiled["parts"][number],
  s: Snapshot,
  make: number,
  sun: number,
): string {
  const d = partDef(part.def);
  const ax = (v: Vec3) => orient(part, v);
  const k = cellsFacing(
    {
      face: ax(powerOf(d)!.face!),
      turns: d.point?.map((x) => ({
        ...x,
        axis: ax(x.axis),
        face: ax(x.face),
      })),
    },
    lookFrom({ body: BODIES[s.body], r: s.r, v: s.v, t: s.t }, s.q),
  );
  return k < 0.01
    ? "Facing away from the sun: no power"
    : `Making ${fmtW(make * sun * k)} (${Math.round(k * 100)}% facing the sun)`;
}
