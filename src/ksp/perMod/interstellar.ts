import { kids, list, mod, node, num, val, type Node } from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";
import { WATTS } from "../energy.ts";
import { FIT } from "../fit.ts";
import { unitKg } from "../works.ts";
import { converts } from "../worth.ts";

/**
 * KSP Interstellar, its expansions, Far Future Technologies and what uses the same modules, said KSP's and SystemHeat's way.
 * Only settings are read, by their names; every number here is ours. Their refineries' recipes are in the mod's code, so each
 * process gets one of ours, by what its module is called. Their beams are ours without wavelengths or facing. Left out: beams
 * that feed an engine its heat, photon sails, the solar wind collector, what an engine needs of a reactor and the heat it makes.
 */

/** Our W of heat at work for each MW their reactor says it gives: with theirs taken as real, no radiator here could cool one. */
const PER_MW = 1000;
/** The share of a reactor's heat made electricity, where its part has no generator that says. */
const GENERATES = 0.33;
/** kW a radiator sheds here for each m² its file says it has. */
const RADIATES = 10;
/** m/s. */
const C = 299_792_458;
/** W a process takes for each ton of its part, where its file says no power: ours, to match our own ore processors. */
const W_PER_T = 2000;
/** kg an hour a process handles for each W: the isru mod's scale (REFINE in works.ts). */
const REFINE = 0.02;
/** Of the ore, what is left as building material (the isru processor's share), and as reactor fuel. */
const MATERIAL = 0.25;
const FISSILE = 0.001;
/** A trace of fusion fuel, of what else is made: enough to feed a reactor over days. */
const TRACE = 1e-6;
/** The share of the power that ends up as antimatter, E = mc²: far kinder than physics, or none would ever be made. */
const MADE = 0.1;
/** The most a part file may say, W (works.ts). */
const MOST = 1e9;
/** W to hold antimatter, for each unit of charge their tank says it needs: ours. */
const CONTAINS = 50;
/** kg of antimatter an hour a collector gathers in space, times what its file says it is better by: ours, a trickle. */
const COLLECTS = 1e-8;
/** Their modules that send a beam, take one in, and only say how (wavelengths, which ours has none of). */
const SENDS = /^MicrowavePowerTransmitter$/;
const TAKES =
  /^((MicrowavePower|RectennaPower|PhotovoltaicPower|ThermalPower)Receiver\w*|SolarBeamedPowerReceiver\w*)$/;
const HOW =
  /^(BeamConfiguration|BandwidthConverter|RectennaConverter|\w+TransmitterTag|(Integrated)?BeamGenerator(Module)?)$/;
/** What makes electricity of the heat a receiver takes. */
const FROM_HEAT = /^(Integrated)?ThermalElectric\w*Generator$/;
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

type Process =
  | "propellant"
  | "material"
  | "regolith"
  | "air"
  | "sea"
  | "fuel"
  | "antimatter"
  | "drill";
/** Their processes by their modules' names, the first that matches. */
const PROCESSES: [RegExp, Process][] = [
  [/Alumin\w*Electroly/, "material"],
  [/RegolithProcessor/, "regolith"],
  [/Electroly[sz]er|Sabatier|Haber|Pyrolysis|MethaneOxidation/, "propellant"],
  [/Atmospher\w*(Processor|Extractor)/, "air"],
  [/Ocean(Processor|Extractor)/, "sea"],
  [/NuclearFuelReprocessor/, "fuel"],
  [/AntimatterFactory/, "antimatter"],
  [/CrustExtractor|RegolithCollector/, "drill"],
];

/**
 * A process as KSP's converters and drills, for works.ts to read; none where a weight it needs isn't known. The ore that
 * becomes propellant goes to the isru mod's processor, and air and sea are drills there and then, as KSP's are.
 */
function process(
  kind: Process,
  w: number,
  densities?: Map<string, number>,
): Node[] {
  const kgh = w * REFINE;
  /** So many kg an hour, in their units. */
  const flow = (block: string, what: string, much: number) => {
    const kg = unitKg(what, densities);
    return kg
      ? [node(block, { ResourceName: what, Ratio: much / 3600 / kg })]
      : [];
  };
  const takes = (what: string, much: number) =>
    flow("INPUT_RESOURCE", what, much);
  const gives = (what: string, much: number) =>
    flow("OUTPUT_RESOURCE", what, much);
  const power = node("INPUT_RESOURCE", {
    ResourceName: "ElectricCharge",
    Ratio: w / WATTS,
  });
  const run = (ConverterName: string, out: Node[], ore = kgh) =>
    out.length
      ? [
          {
            ...mod("ModuleResourceConverter", { ConverterName }),
            nodes: [power, ...(ore ? takes("Ore", ore) : []), ...out],
          },
        ]
      : [];
  const dig = (
    ConverterName: string,
    HarvesterType: number,
    what: string,
    much: number,
  ) => {
    const kg = unitKg(what, densities);
    // (works.ts takes a tenth of Efficiency as their units a second)
    return kg
      ? [
          {
            ...mod("ModuleResourceHarvester", {
              ConverterName,
              HarvesterType,
              ResourceName: what,
              Efficiency: (much / 3600 / kg) * 10,
            }),
            nodes: [power],
          },
        ]
      : [];
  };
  switch (kind) {
    case "propellant":
      return run("Propellant from ore", [
        ...gives("LiquidFuel", kgh / 2),
        ...gives("Oxidizer", kgh / 2),
      ]);
    case "material":
    case "regolith":
      return run("Material from ore", [
        ...gives("MaterialKits", kgh * MATERIAL),
        ...(kind === "regolith" ? gives("LqdDeuterium", kgh * TRACE) : []),
      ]);
    case "fuel":
      return run("Reactor fuel from ore", [
        ...gives("EnrichedUranium", kgh * FISSILE),
      ]);
    case "antimatter":
      return run(
        "Antimatter",
        gives("Antimatter", ((w * MADE) / (C * C)) * 3600),
        0,
      );
    // (an oxidizer alone is `propellant` here: whatever the tanks take)
    case "air":
      return dig("Propellant from air", 2, "Oxidizer", kgh);
    case "sea":
      return [
        ...dig("Propellant from the sea", 1, "Oxidizer", kgh),
        ...dig("Fusion fuel from the sea", 1, "LqdDeuterium", kgh * TRACE),
      ];
    case "drill":
      return dig("Drill", 0, "Ore", kgh);
  }
}

const yes = (m: Node, key: string) => /true/i.test(val(m, key) ?? "");

/**
 * Their transmitters and receivers as our one dish, `fit` times as big as theirs like all of the part. A receiver that
 * only takes heat, with nothing on the part to make electricity of it, stays as it was, and is missed.
 */
function beamed(modules: Node[], fit: number): Node[] {
  const heats = modules.some((m) => FROM_HEAT.test(nameOf(m)));
  const sends = modules.filter((m) => SENDS.test(nameOf(m)));
  const takes = modules.filter(
    (m) =>
      TAKES.test(nameOf(m)) &&
      (heats || yes(m, "isEnergyReceiver") || !yes(m, "isThermalReceiver")),
  );
  const dish = Math.max(
    0,
    ...sends.map((m) => num(m, "apertureDiameter", 0)),
    ...takes.map(
      (m) =>
        num(m, "diameter", 0) ||
        Math.sqrt((4 / Math.PI) * num(m, "collectorArea", 0)) ||
        2 * num(m, "radius", 0),
    ),
  );
  if (!dish) return modules;
  const send = Math.max(
    0,
    ...sends.map(
      (m) =>
        PER_MW * (first(m, "maximumPower") || first(m, "maximumElectricPower")),
    ),
  );
  const relay = sends.some((m) =>
    ["isMirror", "canRelay", "buildInRelay"].some((k) => yes(m, k)),
  );
  return [
    ...modules.filter(
      (m) =>
        !sends.includes(m) &&
        !takes.includes(m) &&
        !HOW.test(nameOf(m)) &&
        !(heats && FROM_HEAT.test(nameOf(m))),
    ),
    mod("SpaceKaseBeam", {
      dish: dish * fit,
      send: Math.min(MOST, send) || undefined,
      relay: relay ? "true" : undefined,
    }),
  ];
}

/** A refinery controller that names no process has every one a converter here can run, for the player to pick. */
const GENERAL: Process[] = ["propellant", "regolith", "fuel", "antimatter"];
const CONTROLLER = /^(Interstellar|Nuclear)RefineryController$/;

/**
 * What goes by the part's size and weight: their radiators (their file's area, or the part's own side) and their processes.
 * r and h in m, mass in kg, fit: how much bigger than KSP's. A process that can't be said stays as it was, and is missed.
 */
export function fitted(
  modules: Node[],
  {
    r,
    h,
    mass,
    fit = FIT,
  }: { r: number; h: number; mass: number; fit?: number },
  densities?: Map<string, number>,
): Node[] {
  const kindOf = (m: Node) => PROCESSES.find(([re]) => re.test(nameOf(m)))?.[1];
  const kinds = new Set(modules.map(kindOf));
  // Air and sea are where a whole converter works (works.ts): only where the part makes nothing else.
  const busy =
    ["material", "regolith", "fuel", "antimatter"].some((k) =>
      kinds.has(k as Process),
    ) ||
    (kinds.has("air") && kinds.has("sea")) ||
    modules.some((m) => converts(m) || nameOf(m).endsWith("FissionReactor"));
  const done = new Set<Process>();
  let area = 0;
  const out = modules.flatMap((m) => {
    const name = nameOf(m);
    const said = num(m, "radiatorArea", 0);
    if (name.includes("Radiator") && (said > 0 || !name.startsWith("Module"))) {
      const times = num(m, "areaMultiplier", num(m, "autoAreaMultiplier", 1));
      area += said > 0 ? said : 2 * Math.PI * r * h * times;
      return [];
    }
    const kind = kindOf(m);
    // (one that says itself what it makes of what is read as it is)
    if (!kind || converts(m) || (busy && (kind === "air" || kind === "sea")))
      return [m];
    if (done.has(kind)) return [];
    const w =
      PER_MW * (num(m, "mwRequirements", 0) || num(m, "powerCapacity", 0)) ||
      (W_PER_T * mass) / 1000;
    const nodes = w > 0 ? process(kind, Math.min(MOST, w), densities) : [];
    if (!nodes.length) return [m];
    done.add(kind);
    return nodes;
  });
  // The window that runs their refinery says nothing by itself.
  // A refinery's window says nothing by itself: what its part's own converters or processes do is what it runs.
  let made = done.size > 0 || out.some(converts);
  const window = out.some((m) => CONTROLLER.test(nameOf(m)));
  const w = Math.min(MOST, (W_PER_T * mass) / 1000);
  const all =
    window && !made && w > 0
      ? GENERAL.flatMap((k) => process(k, w, densities))
      : [];
  made ||= all.length > 0;
  let rest = made
    ? [...out.filter((m) => !CONTROLLER.test(nameOf(m))), ...all]
    : out;
  rest = beamed(rest, fit);
  return !area ||
    rest.some((m) => /^Module(Active|SystemHeat)Radiator$/.test(nameOf(m)))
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
  plain(m, densities) {
    const name = nameOf(m);
    // (what moves along the ship moves by itself here)
    if (/^(FNResourceTransfer|ThermalPowerTransport)$/.test(name)) return [];
    if (/^(Module)?AntimatterStorageTank$/.test(name)) {
      const watts = first(m, "chargeNeeded") * CONTAINS;
      return watts > 0
        ? [mod("SpaceKaseContain", { watts: Math.min(MOST, watts) })]
        : undefined;
    }
    const kg = unitKg("Antimatter", densities);
    if (name !== "AntimatterCollector" || !kg) return undefined;
    const much = COLLECTS * num(m, "collectionMultiplier", 1);
    return [
      mod(
        "ModuleResourceConverter",
        { ConverterName: "Antimatter from space", where: "space" },
        [
          node("OUTPUT_RESOURCE", {
            ResourceName: "Antimatter",
            Ratio: much / 3600 / kg,
          }),
        ],
      ),
    ];
  },
  together(modules, densities) {
    let burning = false;
    const out = modules.map((m) => {
      const r = !burning && reactor(m, modules, densities);
      if (!r) return engine(m, modules);
      burning = true;
      return r;
    });
    // A reactor's ModuleGenerator that takes nothing only stands for what the reactor itself gives.
    return burning
      ? out.filter(
          (m) =>
            nameOf(m) !== "ModuleGenerator" ||
            kids(m, "INPUT_RESOURCE").length > 0,
        )
      : out;
  },
};
