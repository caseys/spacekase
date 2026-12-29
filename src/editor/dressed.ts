import { modulePose, moduleStates } from "../modules";
import { poseModel, restWheel } from "../render/models";
import { buildPart } from "../render/partmesh";
import { setGhost } from "../render/seeThrough";
import { partDef } from "../vessel/catalog";
import type { LoosePart } from "../vessel/craft";

/** A part's model as it stands in the design: painted, and open or closed. paint: what the ship gives it, if not its own. */
export function dressed(
  p: {
    part: string;
    paint?: string;
    mod?: LoosePart["mod"];
    rot: number;
    pitch?: number;
    roll?: number;
  },
  paint = p.paint,
) {
  const d = partDef(p.part);
  const g = buildPart(d, paint, p);
  const states = moduleStates(d, p.mod);
  if (states) poseModel(g, modulePose(d, states));
  restWheel(g, {
    def: p.part,
    rot: p.rot,
    pitch: p.pitch ?? 0,
    roll: p.roll ?? 0,
  });
  if (d.seeThrough) setGhost(g, true); // while building, the wall shows what lies in it
  return g;
}
