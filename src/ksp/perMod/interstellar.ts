import { kids, list, mod, node, num, val, type Node } from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";
import { WATTS } from "../energy.ts";
import { unitKg } from "../works.ts";

/**
 * KSP Interstellar, its expansions, Far Future Technologies and what uses the same modules, said KSP's and SystemHeat's way.
 * Only settings are read, by their names; every number here is ours. Left out: beamed power, warp drives, photon sails, what
 * an engine needs of a reactor and the heat it makes.
 */

/** Our W of heat at work for each MW their reactor says it gives: with theirs taken as real, no radiator here could cool one. */
const PER_MW = 1000;
/** The share of a reactor's heat made electricity, where its part has no generator that says. */
const GENERATES = 0.33;
/** kW a radiator sheds here for each m² its file says it has. */
const RADIATES = 10;
/** The most a part file may say, W (works.ts). */
const MOST = 1e9;
/** What a reactor burns, by what its module is called: J from each kg of it, as physics has it, and the name it is weighed by. */
const FUELS: [RegExp, number, string][] = [
  [/Antimatter/, 9e16, "Antimatter"],
  [/Fusion|Confinement|Tokamak/, 3e14, "LqdDeuterium"],
  [/Fission|MoltenSalt|PebbleBed/, 8e13, "EnrichedUranium"],
];
/** Engines of a kind of their own, that are engines to us too. */
const NOZZLES = /^ModuleEngines(ThermalNozzle|MagneticNozzle|Warp)$/;

const nameOf = (m: Node) => val(m, "name") ?? "";
/** A setting that goes by tech level: as at first. */
const first = (m: Node, key: string) => num(m, `${key}Mk1`, num(m, key, 0));
/** The node with these settings in place of its own. */
const set = (n: Node, values: Record<string, string>): Node => ({
  ...n,
  values: [
    ...n.values.filter(([k]) => !(k in values)),
    ...Object.entries(values),
  ],
});
const curve = (name: string, y: number) => node(name, { key: `0 ${y}` });

/** An engine of ours reads it: under KSP's own name, and with what its controller says it does at first, where one does. */
function engine(m: Node, all: Node[]): Node {
  const said = NOZZLES.test(nameOf(m));
  if (said && !(num(m, "maxThrust", 0) > 0 && kids(m, "PROPELLANT").length))
    return m;
  if (!said && !/^ModuleEngines(FX)?$/.test(nameOf(m))) return m;
  let out = said ? set(m, { name: "ModuleEnginesFX" }) : m;
  const ctl = all.find((x) => num(x, "maxThrustMk1", 0) > 0);
  if (!ctl) return out;
  out = set(out, { maxThrust: val(ctl, "maxThrustMk1")! });
  const isp = num(ctl, "thrustIspMk1", 0);
  if (isp)
    out = {
      ...out,
      nodes: out.nodes.map((n) =>
        n.name === "atmosphereCurve"
          ? {
              ...n,
              values: n.values.map(([k, v]): [string, string] =>
                k === "key" && /^0(\.0*)?\s/.test(v) ? [k, `0 ${isp}`] : [k, v],
              ),
            }
          : n,
      ),
    };
  return out;
}

/** A reactor as SystemHeat's: steady electricity, heat to be rid of, and fuel by the energy it gives. */
function reactor(
  m: Node,
  all: Node[],
  densities?: Map<string, number>,
): Node | undefined {
  const give = (power: number, heat: number, fuel: Node[]) => ({
    ...mod("ModuleSystemHeatFissionReactor", { was: nameOf(m) }),
    nodes: [
      curve("ElectricalGeneration", power / WATTS),
      curve("HeatGeneration", heat / 1000),
      ...fuel,
    ],
  });
  if (nameOf(m) === "FusionReactor") {
    // Far Future's and Near Future's: in KSP's charge and SystemHeat's kW already; the first way it runs.
    const way = kids(m, "FUSIONMODE")[0];
    const power = num(way, "PowerGeneration", 0) * WATTS;
    return power
      ? give(
          Math.min(MOST, power),
          Math.min(MOST, num(m, "SystemPower", 0) * 1000),
          kids(way, "INPUT_RESOURCE"),
        )
      : undefined;
  }
  // (a nuclear rocket says how strong its core is too: it is an engine here, and nothing else)
  const mw = nameOf(m).endsWith("NTR") ? 0 : first(m, "basePowerOutput");
  const burns = FUELS.find(([re]) => re.test(nameOf(m)));
  const kg = burns && unitKg(burns[2], densities);
  if (!mw || !burns || !kg) return undefined;
  const made = Math.min(MOST, mw * PER_MW);
  const power =
    made *
    Math.min(
      1,
      Math.max(0, ...all.map((x) => num(x, "efficiencyMk1", 0))) || GENERATES,
    );
  return give(power, made - power, [
    node("INPUT_RESOURCE", {
      ResourceName: burns[2],
      Ratio: made / burns[1] / kg,
    }),
  ]);
}

/** Their radiators by their size, where KSP's or SystemHeat's module on the part says nothing of what it sheds. */
function radiators(modules: Node[]): Node[] {
  const sized = (m: Node) =>
    nameOf(m).includes("Radiator") && num(m, "radiatorArea", 0) > 0;
  const area = modules
    .filter(sized)
    .reduce((s, m) => s + num(m, "radiatorArea", 0), 0);
  if (!area) return modules;
  const rest = modules.filter((m) => !sized(m));
  return rest.some((m) => /^Module(Active|SystemHeat)Radiator$/.test(nameOf(m)))
    ? rest
    : [
        ...rest,
        {
          ...mod("ModuleSystemHeatRadiator", {}),
          nodes: [curve("temperatureCurve", area * RADIATES)],
        },
      ];
}

/** An InterstellarFuelSwitch with one thing to hold is a plain tank: what it holds, as the part's own. */
export function oneTank(switches: Node[]) {
  const from = switches.find((m) => nameOf(m) === "InterstellarFuelSwitch");
  const tanks = list(val(from, "resourceNames"));
  if (!from || tanks.length !== 1) return undefined;
  const much = list(list(val(from, "resourceAmounts"))[0], ",");
  const full = list(list(val(from, "initialResourceAmounts"))[0], ",");
  const resources = list(tanks[0], ",").flatMap((name, i) =>
    /^(Structural|None|Empty)$/i.test(name) || !(Number(much[i]) > 0)
      ? []
      : [
          node("RESOURCE", {
            name,
            amount: full[i] ?? much[i],
            maxAmount: much[i],
          }),
        ],
  );
  return { from, resources };
}

export const interstellar: ModSupport = {
  together(modules, densities) {
    let burning = false;
    const out = modules.map((m) => {
      const r = !burning && reactor(m, modules, densities);
      if (!r) return engine(m, modules);
      burning = true;
      return r;
    });
    // A reactor's ModuleGenerator that takes nothing only stands for what the reactor itself gives.
    return radiators(
      burning
        ? out.filter(
            (m) =>
              nameOf(m) !== "ModuleGenerator" ||
              kids(m, "INPUT_RESOURCE").length > 0,
          )
        : out,
    );
  },
};
