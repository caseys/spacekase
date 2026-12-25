import { choice, mod, val, type Node } from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";

/** Universal Storage's switches, each button with the tanks and pieces it changes, as one of B9's each. */
function asOne(modules: Node[]): Node[] {
  const US = /^US(Fuel|Mesh|Drag)Switch$/;
  const buttons = modules.filter((m) => val(m, "name") === "USSwitchControl");
  if (!buttons.length) return modules;
  const id = (m: Node) => val(m, "SwitchID") ?? "0";
  const done = new Set(buttons);
  const made = buttons.flatMap((b) => {
    const names = val(b, "ObjectNames");
    const its = modules.filter(
      (m) => US.test(val(m, "name") ?? "") && id(m) === id(b),
    );
    const of = (what: string) =>
      its.find((m) => val(m, "name") === `US${what}Switch`);
    const mesh = of("Mesh");
    const fuel = of("Fuel");
    const it = choice([
      ...(fuel
        ? [
            mod("FSfuelSwitch", {
              ...Object.fromEntries(fuel.values),
              name: "FSfuelSwitch",
              tankSwitchNames: names,
            }),
          ]
        : []),
      ...(mesh
        ? [
            mod("FSmeshSwitch", {
              objects: val(mesh, "MeshTransforms"),
              objectDisplayNames: names,
            }),
          ]
        : []),
    ]);
    if (it) for (const m of its) done.add(m);
    else done.delete(b);
    return it ?? [];
  });
  return [...modules.filter((m) => !done.has(m)), ...made];
}

export const universalStorage: ModSupport = { together: asOne };
