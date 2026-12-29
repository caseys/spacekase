import type * as THREE from "three";
import { byOf, type Craft, type CraftPart } from "../vessel/craft";
import { qmul } from "../sim/vec";
import { linksIn, type JointState, type PistonSet } from "../modules/joints";
import { modulePose, moduleStates } from "../modules";
import { poseModel } from "../render/models";
import { partDef, type PartDef } from "../vessel/catalog";
import { partQ } from "../vessel/dock";
import { bendsOf, movedTo, movesOf } from "../vessel/pose";

/**
 * The ship in the hangar with its joints bent (the Auto tab), or as it was built (everywhere else: parts are put on it there).
 * group: its parts, each with its id (userData.pid). True: it is shown bent.
 */
function showBent(craft: Craft, group: THREE.Group, bent: boolean) {
  const joints = craft.parts.flatMap((p, i) =>
    linksIn(partDef(p.part).modules).length ? [i] : [],
  );
  if (!joints.length) return false;
  const at = new Map(craft.parts.map((p, i) => [p.id, i]));
  const parts = craft.parts.map((p) => ({
    def: p.part,
    on: at.get(p.parent),
    via: [p.node, byOf(p)] as [typeof p.node, ReturnType<typeof byOf>],
    pos: p.pos,
    rot: p.rot,
    pitch: p.pitch ?? 0,
    roll: p.roll ?? 0,
  }));
  const how: Record<number, number[]> = {};
  for (const i of joints)
    how[i] = bent
      ? bendsOf({ [i]: craft.parts[i].mod ?? {} }, i, parts[i])
      : [];
  const moves = movesOf({ parts }, how);
  for (const o of group.children) {
    const i = at.get(o.userData.pid as number);
    if (i === undefined) continue;
    o.position.set(...movedTo(moves[i], parts[i].pos));
    o.quaternion.set(...qmul(moves[i].q, partQ(parts[i])));
    if (!(i in how)) continue;
    const d = partDef(parts[i].def);
    poseModel(
      o,
      modulePose(d, moduleStates(d, bent ? craft.parts[i].mod : undefined)!),
    );
  }
  return bent;
}
/** A part without its joint: that is set in the Auto tab, where it is seen to move. */
export function jointless(d: PartDef): PartDef {
  const [j] = linksIn(d.modules);
  if (!j) return d;
  const modules = { ...d.modules };
  delete modules[j.module];
  return { ...d, modules };
}
/** A piston that was made shorter is not left further out than it goes. */
export function withinReach(p: CraftPart) {
  const set = partDef(p.part).modules?.piston as PistonSet | undefined;
  const s = p.mod?.piston as JointState | undefined;
  if (!set || !s) return;
  s.at = Math.min(s.at, set.reach);
  s.to = Math.min(s.to, set.reach);
}
/** Shows the ship as it was built or as its joints are, as the tab that is open wants it. */
export class Bent {
  private bent = false;
  constructor(
    private readonly craft: () => Craft,
    private readonly group: THREE.Group,
    private readonly ui: () => HTMLElement,
  ) {}
  /** The ship has just been drawn, or a part of it has moved. */
  show() {
    const auto = this.ui().classList.contains("auto-tab");
    this.bent = showBent(this.craft(), this.group, auto);
  }
  step(moving: boolean) {
    if (moving || this.bent || this.ui().classList.contains("auto-tab"))
      this.show();
  }
}
