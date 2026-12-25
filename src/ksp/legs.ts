import type { Vector3 } from "three";
import { nums, val, type Node } from "./cfg.ts";
import { FOOT_MOST } from "../modules/level.ts";
import type { PartDef } from "../vessel/catalog.ts";

/** The modules of legs that level what stands on them: legsOf sees to them. */
export const LEG_MODULES = /^Module(AdjustableLeg|LevelingBase)$/;

/** A piece of the model, as far as this needs it. */
interface Piece<O> {
  o: { mesh?: unknown };
  kids: O[];
  hidden?: boolean;
}
const meshes = <O extends Piece<O>>(o: O): O[] =>
  o.hidden
    ? []
    : [...(o.o.mesh ? [o] : []), ...o.kids.flatMap((k) => meshes(k))];
const round = (x: number) => Math.round(x * 1000) / 1000;

/**
 * A mod's levelling legs as our feet: each at the sole under its foot in the model, going the way from the leg's base to
 * its foot, as far as its extender goes. The extender is the piece that is seen to move (render/models.ts). standing:
 * the corners of pieces, part axes; fit: how much bigger than in KSP the part is made.
 */
export function legsOf<O extends Piece<O>>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  placeOf: (o: O) => Vector3,
  standing: (all: O[]) => Vector3[],
  asRole: (o: O, role: string) => void,
  fit: number,
  note: (s: string) => void,
): Pick<PartDef, "feet" | "modules"> {
  const feet: NonNullable<PartDef["feet"]> = [];
  for (const m of modules) {
    if (val(m, "name") !== "ModuleAdjustableLeg") continue;
    const named = (key: string) => find(val(m, key)?.trim());
    const foot = named("FootTransformName");
    const range =
      nums(val(m, "ExtenderMax"))[0] - (nums(val(m, "ExtenderMin"))[0] || 0);
    if (!foot || !(range > 0) || feet.length >= 8) {
      note("One of its levelling legs wasn't found: it doesn't reach");
      continue;
    }
    const at = placeOf(foot);
    const base = named("BaseTransformName");
    const down = base && at.clone().sub(placeOf(base)).normalize();
    const way = down && down.lengthSq() > 0.5 ? down : undefined;
    const slides = named("ExtenderTransformName");
    if (slides) {
      // (the foot's own mark is often a little inside the pad)
      if (way) {
        const corners = standing(meshes(slides)).map((v) => v.sub(at).dot(way));
        at.addScaledVector(
          way,
          corners.reduce((a, b) => Math.max(a, b), 0),
        );
      }
      asRole(slides, `footRise${feet.length}`);
    }
    feet.push({
      at: at.toArray().map(round) as [number, number, number],
      reach: Math.min(FOOT_MOST, round(range * fit)),
      ...(way
        ? { down: way.toArray().map(round) as [number, number, number] }
        : {}),
    });
  }
  return feet.length
    ? {
        feet,
        modules: { level: { label: "Level by itself", group: "level" } },
      }
    : {};
}
