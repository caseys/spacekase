import {
  kids,
  mod,
  node,
  num,
  nums,
  val,
  vals,
  type Node,
  type Values,
} from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";

/** Engines of Near Future whose thrust, Isp and power go together: each end of what the player may set is a mode of its own. */
function settings(modules: Node[]): Node[] {
  const isp = modules.find((m) => val(m, "name") === "VariableISPEngine");
  const power = modules.find((m) => val(m, "name") === "VariablePowerEngine");
  const engines = modules.filter((m) =>
    /^ModuleEngines(FX)?$/.test(val(m, "name") ?? ""),
  );
  if ((!isp && !power) || !engines.length) return modules;
  const out: Node[] = [];
  const modes: [string, string][] = [];
  const key = (c: Node | undefined) => vals(c, "key").map(nums);
  const add = (q: Node, id: string, called: string, v: Values, n: number) => {
    const charge = kids(q, "PROPELLANT").map((p) =>
      val(p, "name") === "ElectricCharge" && v.EC !== undefined
        ? node("PROPELLANT", { name: "ElectricCharge", perSecond: v.EC })
        : p,
    );
    out.push({
      ...q,
      values: [
        ["engineID", id],
        ["maxThrust", String(v.thrust ?? num(q, "maxThrust", 1))],
        ...q.values.filter(([k]) => !/^(engineID|maxThrust)$/.test(k)),
      ],
      nodes: [
        ...q.nodes.filter(
          (x) => x.name !== "atmosphereCurve" && x.name !== "PROPELLANT",
        ),
        ...charge,
        node("atmosphereCurve", { key: `0 ${n}` }),
      ],
    });
    modes.push([id, called]);
  };
  const named = ["Most thrust", "Balanced", "Saves the most fuel"];
  for (const [i, q] of engines.entries()) {
    const own = val(q, "engineID") ?? `mode${i + 1}`;
    const said =
      val(
        modules.find((m) => val(m, "name") === "MultiModeEngine"),
        i ? "secondaryEngineModeDisplayName" : "primaryEngineModeDisplayName",
      ) ?? (engines.length > 1 ? own : "");
    if (isp) {
      const c = key(
        kids(kids(isp, "VARIABLEISPMODE")[i], "IspThrustCurve")[0],
      ).sort((a, b) => a[0] - b[0]);
      for (const [k, [s, thrust]] of c.entries())
        add(
          q,
          `${own}${k + 1}`,
          `${said}|${c.length === 3 ? named[k] : `Isp ${s} s`}`,
          { thrust, EC: num(isp, "EnergyUsage", 0) || undefined },
          s,
        );
    } else {
      const by = key(kids(power, "PowerCurve")[0]);
      const c = key(kids(power, "IspCurve")[0]);
      const thrust = num(power, "ConstantThrust", 0) || undefined;
      // Full power first: it is what the engine is for.
      for (const [k, [share, s]] of [...c].reverse().entries())
        add(
          q,
          `${own}${k + 1}`,
          `${said}|${Math.round(share * 100) || "Least"}${share ? "%" : ""} power`,
          { thrust, EC: by.find((x) => x[0] === share)?.[1] },
          s,
        );
    }
  }
  if (!out.length) return modules;
  return [
    ...modules.filter(
      (m) =>
        !engines.includes(m) &&
        !/^(MultiModeEngine|VariableISPEngine|VariablePowerEngine)$/.test(
          val(m, "name") ?? "",
        ),
    ),
    ...out,
    {
      name: "MODULE",
      values: [["name", "MultiModeEngine"], ...modes],
      nodes: [],
    },
  ];
}

/** Near Future Solar's curved panels, as KSP's own; undefined: not one. */
function plain(m: Node): Node[] | undefined {
  if (val(m, "name") !== "ModuleCurvedSolarPanel") return undefined;
  return [
    mod("ModuleDeployableSolarPanel", {
      chargeRate: num(m, "TotalEnergyRate", 1),
      panelType: "CYLINDRICAL",
    }),
    ...(val(m, "DeployAnimation")
      ? [
          mod("ModuleAnimateGeneric", {
            animationName: val(m, "DeployAnimation"),
          }),
        ]
      : []),
  ];
}

export const nearFuture: ModSupport = { plain, after: settings };
