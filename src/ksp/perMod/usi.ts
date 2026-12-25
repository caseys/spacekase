import { kids, list, mod, node, num, val, type Node } from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";
import { WATTS } from "../energy.ts";
import { unitKg } from "../works.ts";

/**
 * USI's Kolonization Systems, and WOLF in it, said KSP's way. Only modules' and settings' names are read, never their code;
 * every number here is ours. WOLF counts abstract units in a network of its own: what is a substance runs as a converter or a
 * drill here, at our rate for each unit, and what is only a service of that network (nothing here needs it) is left out.
 * Left out, and still said to be missing: berths and habitation (no seats from a module), repairs
 * by themselves, deposit rocks and crew training.
 */

/** kg an hour for each of WOLF's units, before the part is scaled to our sizes: a large module then matches a small base's buildings. */
const KG_A_UNIT = 10;
/** The isru mod's scales (works.ts): kg an hour a processor handles, and a drill digs, for each W. */
const REFINE = 0.02;
const DIG = 0.08;
/** W for each of WOLF's units of power a module makes. */
const W_A_UNIT = 300;
/** kg of building material for each unit of a crate's payload. */
const KG_A_PAYLOAD = 500;
/** Their power sharing as our dishes: m across, and the W a distributor can send. Modest, about our own comms dish. */
const COUPLER = 1;
const DISTRIBUTOR = 2;
const SENDS = 20_000;

/** Outputs that are only a service in their network: nothing here has to be maintained, studied for, fed or paid to run. */
const SERVICE = /^(Maintenance|Lab|LifeSupport|TransportCredits)$/;
/** Nothing real goes in or out under these names. */
const ABSTRACT =
  /^(Power|Habitation|\w*CrewPoint)$|^(Maintenance|Lab|LifeSupport|TransportCredits)$/;
/** Their substances that are other names here, in shares. */
const OURS: Record<string, [string, number][]> = {
  Fuel: [
    ["LiquidFuel", 0.5],
    ["Oxidizer", 0.5],
  ],
  Xenon: [["XenonGas", 1]],
  // (a name only WOLF has, with no weight of its own)
  Biomass: [["Organics", 1]],
};

const nameOf = (m: Node) => val(m, "name") ?? "";
/** "Water,5,Power,1" */
function pairs(s: string | undefined): [string, number][] {
  const all = list(s, ",");
  return all.flatMap((what, i): [string, number][] =>
    i % 2 === 0 && Number(all[i + 1]) > 0 ? [[what, Number(all[i + 1])]] : [],
  );
}
const words = (s: string) =>
  s.replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`);
const draws = (w: number) =>
  node("INPUT_RESOURCE", { ResourceName: "ElectricCharge", Ratio: w / WATTS });

/** The substances of a recipe's side as KSP's resources; undefined where the weight of one isn't known. */
function flows(
  block: string,
  side: [string, number][],
  densities?: Map<string, number>,
): Node[] | undefined {
  const out: Node[] = [];
  for (const [what, amount] of side) {
    if (ABSTRACT.test(what)) continue;
    for (const [real, share] of OURS[what] ?? [[what, 1]]) {
      const kg = unitKg(real, densities);
      if (!kg) return undefined;
      out.push(
        node(block, {
          ResourceName: real,
          Ratio: (amount * share * KG_A_UNIT) / 3600 / kg,
        }),
      );
    }
  }
  return out;
}

/** One WOLF recipe as a converter or a generator; undefined if it can't be said, or makes nothing that is anything here. */
function recipe(r: Node, densities?: Map<string, number>): Node[] | undefined {
  const takes = pairs(val(r, "InputResources"));
  // (a service of their network is nothing here: the rest of what it makes is made all the same)
  const makes = pairs(val(r, "OutputResources")).filter(
    ([x]) => !SERVICE.test(x),
  );
  if (makes.some(([x]) => x === "Habitation")) return undefined;
  const inputs = flows("INPUT_RESOURCE", takes, densities);
  const outputs = flows("OUTPUT_RESOURCE", makes, densities);
  if (!inputs || !outputs) return undefined;
  const real = makes.filter(([x]) => !ABSTRACT.test(x));
  const power = makes.find(([x]) => x === "Power")?.[1] ?? 0;
  if (!real.length && !power) return undefined;
  if (power)
    outputs.push(
      node("OUTPUT_RESOURCE", {
        ResourceName: "ElectricCharge",
        Ratio: (power * W_A_UNIT) / WATTS,
      }),
    );
  const w = (real.reduce((s, [, n]) => s + n, 0) * KG_A_UNIT) / REFINE;
  const name = words(
    real.length ? real.map(([x]) => x).join(" and ") : "Power",
  );
  return [
    mod(
      inputs.length || real.length
        ? "ModuleResourceConverter"
        : "ModuleGenerator",
      { ConverterName: name },
      [...(w ? [draws(w)] : []), ...inputs, ...outputs],
    ),
  ];
}

/** A harvester: a drill for the ore among its veins, and a note of the rest (works.ts), there being none to find. */
function harvester(recipes: Node[]): Node[] {
  const dug = recipes.flatMap((r) => pairs(val(r, "OutputResources")));
  const ore = dug.find(([x]) => x === "Ore")?.[1];
  if (!ore) return [];
  const w = (ore * KG_A_UNIT) / DIG;
  return [
    mod("ModuleResourceHarvester", { HarvesterType: 0, ResourceName: "Ore" }, [
      draws(w),
    ]),
    ...dug.map(([x]) => mod("USI_HarvesterSwapOption", { ResourceName: x })),
  ];
}

/** A part's WOLF converter or harvester and the recipes it is offered, as ours. As it was where none of them can be said. */
function wolf(modules: Node[], densities?: Map<string, number>): Node[] {
  const own = modules.find((m) =>
    /^WOLF_(Converter|Harvester)Module$/.test(nameOf(m)),
  );
  if (!own) return modules;
  const options = modules.filter((m) => nameOf(m) === "WOLF_RecipeOption");
  const recipes = options.length ? options : [own];
  let out: Node[];
  if (nameOf(own) === "WOLF_HarvesterModule") {
    out = harvester(recipes);
    if (!out.length) return modules;
  } else {
    const said = recipes.map((r) => recipe(r, densities));
    if (said.every((x) => !x)) return modules;
    out = said.flatMap((x) => x ?? []);
    // Ways to make power and nothing of it: one of them runs at a time, so only the strongest.
    const power = (m: Node) =>
      Math.max(0, ...kids(m, "OUTPUT_RESOURCE").map((r) => num(r, "Ratio", 0)));
    const plants = out
      .filter((m) => nameOf(m) === "ModuleGenerator")
      .sort((a, b) => power(b) - power(a));
    out = out.filter((m) => !plants.slice(1).includes(m));
  }
  return [
    ...modules.filter(
      (m) =>
        m !== own &&
        !/^WOLF_(RecipeOption(Controller)?|ConverterModule)$/.test(nameOf(m)),
    ),
    ...out,
  ];
}

/** MKS's power sharing among what stands near: our beam, a distributor sending and a coupler only taking. */
function shared(modules: Node[]): Node[] {
  const sends = modules.some((m) => nameOf(m) === "ModulePowerDistributor");
  if (!sends && !modules.some((m) => nameOf(m) === "ModulePowerCoupler"))
    return modules;
  return [
    ...modules.filter(
      (m) => !/^ModulePower(Coupler|Distributor)$/.test(nameOf(m)),
    ),
    mod("SpaceKaseBeam", {
      dish: sends ? DISTRIBUTOR : COUPLER,
      send: sends ? SENDS : undefined,
    }),
  ];
}

export const usi: ModSupport = {
  plain(m) {
    const name = nameOf(m);
    // A heat pump is a radiator that runs on power, with KSP's own settings.
    if (name === "ModuleHeatPump")
      return [
        {
          ...m,
          values: m.values.map(([k, v]): [string, string] =>
            k === "name" ? [k, "ModuleActiveRadiator"] : [k, v],
          ),
        },
      ];
    // Their survey of the ground a base stands on is KSP's surface analysis, which is our localizer (works.ts).
    if (name === "ModuleResourceSurveyor")
      return [mod("ModuleBiomeScanner", {})];
    if (name !== "WOLF_CargoModule") return undefined;
    const kg = num(m, "Payload", 0) * KG_A_PAYLOAD;
    return kg > 0 ? [mod("SpaceKaseHold", { material: kg })] : undefined;
  },
  together(modules, densities) {
    return shared(wolf(modules, densities));
  },
};
