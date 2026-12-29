import { partRate } from "./power";
import { factor } from "./values";
import { partDef } from "../vessel/catalog";
import { strengthOf } from "../modules/tuning";
import type { ModuleStates } from "../modules/types";
import type { Vec3 } from "./vec";

/** What the reaction wheels can turn the ship with about pitch, roll and yaw, N·m (before the crew's hand), and what they draw, W. */
export function wheelsOf(
  parts: { def: string }[],
  fitted: (i: number) => boolean,
  mods: Map<number, ModuleStates>,
) {
  const wheel: Vec3 = [0, 0, 0];
  let watts = 0;
  parts.forEach((p, i) => {
    if (!fitted(i)) return;
    const w = partDef(p.def).wheel;
    if (!w) return;
    const torque =
      w.torque * strengthOf(mods.get(i), "gyro") * factor("wheelTorque", p.def);
    for (let a = 0; a < 3; a++) wheel[a] += torque * (w.axes?.[a] ?? 1);
    watts += (w.power ?? 0) * partRate("drain", parts, i);
  });
  return { wheel, watts };
}
