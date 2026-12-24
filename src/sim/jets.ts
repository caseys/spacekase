import { partDef } from "../vessel/catalog";
import { orient, type Compiled } from "../vessel/craft";
import { add } from "./vec";

/** Where its thrusters are, and which way each pushes. */
export const jetsOf = (def: Compiled) =>
  def.parts.flatMap((p, i) => {
    const d = partDef(p.def);
    const pos = add(p.pos, orient(p, [0, d.h / 2, 0]));
    return (d.rcs?.dirs ?? []).map((u) => ({
      i,
      pos,
      dir: orient(p, u),
      F: d.rcs!.F,
    }));
  });
