import { kindOf, ofStage } from "./fuelSets.ts";
import { kids, num, nums, val, vals, type Node } from "./cfg.ts";
import type { Recipe } from "../modules/works.ts";
import type { PartDef } from "../vessel/catalog.ts";
import { converts } from "./worth.ts";

/**
 * What KSP parts do with resources: converters, generators, reactors, drills and radiators, whatever mod they are from, as our
 * `converter` and `radiator` (src/modules/works.ts) and the drills and processors of the isru mod.
 */

/** kg a unit of KSP's resources, and those of the packs most mods share. Others come with the pack (RESOURCE_DEFINITION). */
const KG: Record<string, number> = {
  LiquidFuel: 5,
  Oxidizer: 5,
  SolidFuel: 7.5,
  IntakeAir: 5,
  Ore: 10,
  XenonGas: 0.1,
  MonoPropellant: 4,
  Water: 1,
  WasteWater: 1.005,
  Food: 0.281,
  Waste: 0.561,
  Oxygen: 0.00141,
  CarbonDioxide: 0.00195,
  Hydrogen: 0.0000899,
  Nitrogen: 0.00125,
  LqdHydrogen: 0.07085,
  LqdOxygen: 1.141,
  LqdMethane: 0.42561,
  ArgonGas: 0.001784,
  Lithium: 0.534,
  Supplies: 1,
  Mulch: 1,
  Fertilizer: 1,
  Machinery: 1,
  EnrichedUranium: 10.97,
  DepletedFuel: 10.97,
  Snacks: 1,
  Minerals: 1,
  Substrate: 1,
  Silicates: 1,
  Metals: 7.8,
  MetalOre: 2,
  RocketParts: 2.5,
  MaterialKits: 1,
  SpecializedParts: 1,
};
/** What mods build bases and ships of there, and mend them with: our building material, all of it. */
const BUILT_OF = /^(MaterialKits|SpecializedParts|RocketParts)$/;
/** The stores of ours that several of theirs share, by name: what a reactor or a far engine burns. */
const SHARED: [RegExp, string][] = [
  [BUILT_OF, "material"],
  [
    /^((Lqd)?(Deuterium|Tritium|He3|Helium3)|FusionPellets|UltraDenseDeuterium|LithiumDeuteride)$/,
    "fusion-fuel",
  ],
  [
    /^(EnrichedUranium|Uranium-?23[35]|UraniumNitride|UraniumTetrabromide|UF4|Thorium|ThF4|FissionPellets)$/,
    "reactor-fuel",
  ],
  [/^(Antimatter|AntiHydrogen|Positrons)$/, "antimatter"],
];
/** Our name for one of theirs: 'DepletedFuel' → 'depleted-fuel'. */
export const resourceId = (name: string) =>
  (SHARED.find(([re]) => re.test(name))?.[1] ?? name)
    .replace(/([a-z\d])([A-Z])/g, "$1-$2")
    .replace(/[^\w]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 40);
export const unitKg = (name: string, more?: Map<string, number>) =>
  more?.get(name) ?? KG[name];
/** The weights a pack's own files give its resources, kg a unit. */
export function readDensities(cfg: Node, into: Map<string, number>) {
  for (const r of cfg.nodes) {
    if (r.name === "RESOURCE_DEFINITION") {
      const n = val(r, "name");
      const d = num(r, "density", 0);
      if (n && d > 0 && d < 1) into.set(n, d * 1000);
    }
  }
}

/** Is it something `worksOf` speaks for? */
export const isWork = (m: Node) =>
  converts(m) ||
  WORKS.test(val(m, "name") ?? "") ||
  WARPS.test(val(m, "name") ?? "");
/** A warp drive, whichever mod's: ours carries the ship at our speed and on our power (modules/warp.ts), since each of theirs goes by its mod's own code. */
const WARPS =
  /^(USI_ModuleWarpEngine|WBIWarpEngine|SW_ModuleWarpGenerator|AlcubierreDrive|StandAloneAlcubierreDrive)$/;
const WORKS =
  /^(ModuleResourceConverter|ModuleSystemHeatConverter|ModuleGenerator|ModuleResourceHarvester|ModuleSystemHeatHarvester|ModuleResourceScanner|ModuleOrbitalScanner|ModuleOrbitalSurveyor|ModuleBiomeScanner|ModuleActiveRadiator|ModuleDeployableRadiator|ModuleSystemHeatRadiator|ModuleSystemHeatFissionReactor|FissionReactor|FissionGenerator|ModuleCoreHeat|ModuleSystemHeat|ModuleOverheatDisplay|ModuleAnimationGroup|DischargeCapacitor|ModuleSystemHeatFissionFuelContainer|USI_SwapController|USI_SwappableBay|USI_Converter|USI_Harvester|USI_HarvesterSwapOption|USI_ModuleResourceWarehouse|USILS_LifeSupportRecyclerSwapOption|SpaceKaseBeam|SpaceKaseContain|SpaceKaseHold)$/;
/** The isru mod's scale: kg an hour for each W. KSP's drills dig tens of tons an hour, and ours would be worth nothing next to them. */
const DIG = 0.08;
const REFINE = 0.02;
const round = (x: number) => +x.toPrecision(4);
/** kg an hour */
const FASTEST = 9e5;
/** KSP gives its shell in tons for each m², and how wide it begins: the part itself may be narrower there. */
export const fairingOf = (m: Node, r: number, fit: number) => ({
  fairing: { areal: Math.max(1, round(num(m, "UnitAreaMass", 0.02) * 1000)) },
  rTop: round(Math.max(r, num(m, "baseRadius", 0) * fit)),
});

interface Ctx {
  WATTS: number;
  note: (s: string) => void;
  say: (s: string | undefined) => string | undefined;
  densities?: Map<string, number>;
  kg: Record<string, number>;
}
interface Did {
  modules: Record<string, any>;
  power?: { make: number; source: "nuclear" | "fuel" };
  needs: string[];
  category?: string;
  /** Plain fields of the part file. */
  flags: {
    seeThrough?: true;
    beam?: PartDef["beam"];
    holds?: PartDef["holds"];
    carries?: PartDef["carries"];
  };
}

export function worksOf(
  modules: Node[],
  { WATTS, note, say, densities, kg: fuels }: Ctx,
): Did {
  const named = (...n: string[]) =>
    modules.filter((m) => n.includes(val(m, "name") ?? ""));
  const recipes: Recipe[] = [];
  const out: Did = { modules: {}, needs: [], flags: {} };
  if (named("ModuleSeeThroughObject").length) out.flags.seeThrough = true;
  if (modules.some((m) => WARPS.test(val(m, "name") ?? "")))
    out.modules.warp = {};
  // Said so by a mod's own file (perMod/), for what only we have: power by beam, and keeping antimatter off the walls.
  const beam = named("SpaceKaseBeam")[0];
  if (beam) {
    const send = num(beam, "send", 0);
    const relay = val(beam, "relay") === "true";
    out.flags.beam = {
      dish: round(num(beam, "dish", 1)),
      ...(send ? { send: round(send) } : {}),
      ...(relay ? { relay } : {}),
    };
    if (send || relay) out.modules.beam = {};
  }
  // A crate by its module's say-so, full as our crates leave; such a part has no tanks of its own.
  const crate = named("SpaceKaseHold")[0];
  if (crate) {
    const material = round(num(crate, "material", 0));
    out.flags.holds = { material };
    out.flags.carries = { material };
  }
  const keeps = named("SpaceKaseContain").map((m) => num(m, "watts", 0));
  if (keeps.length) out.modules.contain = { watts: Math.max(...keeps) };
  let always = false;
  let where = "";
  let category: string | undefined;
  /** times: how many times what its recipe says it runs at. */
  const flow = (m: Node, block: string, times = 1) =>
    kids(m, block)
      .map((r) => ({
        what: val(r, "ResourceName") ?? val(r, "name") ?? "",
        n: num(r, "Ratio", num(r, "rate", 0)) * times,
        dump: /true/i.test(val(r, "DumpExcess") ?? ""),
      }))
      .filter((r) => r.what && r.n > 0);
  /** kW from a curve's highest point. */
  const peak = (m: Node, curve: string) =>
    Math.max(0, ...vals(kids(m, curve)[0], "key").map((k) => nums(k)[1] || 0));
  const core = named("ModuleCoreHeat")[0];
  /** W. KSP gives the most its own converters can have cooled, for the whole part (they need less than half of it), SystemHeat for each. */
  const heatOf = (m: Node) =>
    round(
      1000 *
        (num(m, "systemPower", 0) ||
          (core && !/false/i.test(val(m, "GeneratesHeat") ?? "true")
            ? num(core, "MaxCoolant", 0) * 0.4
            : 0)),
    );
  const add = (
    name: string,
    takes: ReturnType<typeof flow>,
    makes: ReturnType<typeof flow>,
    heat: number,
    extra = 0,
  ): Recipe | undefined => {
    const rates: Record<string, number> = {};
    const spill = new Set<string>();
    let power = extra;
    for (const [list, way] of [
      [takes, -1],
      [makes, 1],
    ] as const) {
      const kind = kindOf(list.map((r) => r.what));
      for (const { what, n, dump } of list) {
        if (what === "ElectricCharge") {
          power -= way * n * WATTS;
          continue;
        }
        if (fuels[what]) {
          // what makes a kind of tank's propellant makes that kind (Kerolox, Hydrolox...); the rest, whatever the tanks take
          const to =
            kind?.used.includes(what) &&
            kind.fuel !== "solid" &&
            ofStage(kind.fuel)
              ? kind.fuel
              : "propellant";
          rates[to] = (rates[to] ?? 0) + way * n * fuels[what] * 3600;
          continue;
        }
        const u = unitKg(what, densities);
        if (what === "MonoPropellant" || what === "IntakeAir" || !u) {
          note(`${name}: ${what} is left out of it`);
          continue;
        }
        const kg = way * n * u * 3600;
        if (what === "Ore") {
          if (!out.needs.includes("isru")) out.needs.push("isru");
          for (const k of ["isru.fuel-ore", "isru.oxidizer-ore"])
            rates[k] = (rates[k] ?? 0) + kg / 2;
          continue;
        }
        const id = resourceId(what);
        rates[id] = (rates[id] ?? 0) + kg;
        if (way > 0 && dump) spill.add(id);
      }
    }
    // Nothing is built of what came from nowhere.
    if (rates.material > 0 && !Object.values(rates).some((x) => x < 0)) {
      note(`${name}: it makes building material of nothing, so it is left out`);
      return undefined;
    }
    // A launch pad's pump fills a ship in seconds: no part here is that fast.
    const fast = Math.max(1, ...Object.values(rates).map(Math.abs)) / FASTEST;
    for (const k in rates) {
      rates[k] = round(rates[k] / Math.max(1, fast));
      if (!rates[k]) delete rates[k];
    }
    // (kits made into machinery, or one kind of deuterium into another: the same store either way)
    const same = takes.some((a) =>
      makes.some((b) => resourceId(a.what) === resourceId(b.what)),
    );
    if (!Object.keys(rates).length && (!power || same)) return undefined;
    const base = resourceId(name) || "recipe";
    let id = base;
    for (let i = 2; recipes.some((r) => r.id === id); i++)
      id = `${base.slice(0, 36)}-${i}`;
    const r: Recipe = {
      id,
      name: name.replace(/[<>"]/g, "").slice(0, 60) || "Run",
      rates,
      ...(power ? { power: round(power) } : {}),
      ...(heat ? { heat } : {}),
    };
    const s = [...spill].filter((k) => rates[k] > 0);
    if (s.length) r.spill = s;
    recipes.push(r);
    return r;
  };

  let refine = 0;
  let refineHeat = 0;
  let refineFrom = 0;
  // (what works only in space comes last: a part's converter works in one place)
  const far = (m: Node) => val(m, "where") === "space";
  for (const m of modules
    .filter(converts)
    .sort((a, b) => Number(far(a)) - Number(far(b)))) {
    const gen = val(m, "name") === "ModuleGenerator";
    // (none at all: its mod's own code sets it as it runs)
    const bonus = num(m, "EfficiencyBonus", 1);
    const times = bonus > 0 ? bonus : 1;
    const takes = flow(m, "INPUT_RESOURCE", times);
    const makes = flow(m, "OUTPUT_RESOURCE", times);
    const burns = (r: { what: string }) => !!fuels[r.what];
    const ec = makes
      .filter((r) => r.what === "ElectricCharge")
      .reduce((s, r) => s + r.n, 0);
    if (ec && !takes.length && makes.length === 1) {
      out.power = {
        make: round(ec * WATTS + (out.power?.make ?? 0)),
        source: "nuclear",
      };
      category ??= "Power";
      continue;
    }
    if (ec && takes.length && takes.every(burns) && !out.power) {
      out.power = { make: round(ec * WATTS), source: "fuel" };
      category ??= "Power";
      continue;
    }
    const rest = takes.filter((r) => r.what !== "ElectricCharge");
    if (
      rest.length &&
      rest.every((r) => r.what === "Ore") &&
      makes.length &&
      makes.every((r) => burns(r) || r.what === "MonoPropellant")
    ) {
      // it makes propellant: the isru mod's own way
      const w =
        takes
          .filter((r) => r.what === "ElectricCharge")
          .reduce((s, r) => s + r.n, 0) * WATTS;
      if (makes.some(burns)) {
        refineFrom = Math.max(refineFrom, w || 1000);
        refine = Math.max(refine, round((w || 1000) * REFINE));
        refineHeat = heatOf(m);
      }
      continue;
    }
    const name =
      say(val(m, "ConverterName")) ?? (gen ? "Generator" : "Converter");
    if (far(m) && recipes.length) {
      note(`${name} is left out: it works only in space, the rest anywhere`);
      continue;
    }
    const r = add(
      name.startsWith("#") ? "Converter" : name,
      takes,
      makes,
      heatOf(m),
    );
    if (
      r &&
      /true/i.test(val(m, "AlwaysActive") ?? val(m, "isAlwaysActive") ?? "")
    )
      always = true;
    if (r && far(m)) where = "space";
    category ??= r && (r.power ?? 0) < 0 ? "Power" : "Life support";
  }
  if (refine) {
    out.modules["isru.processor"] = {
      rate: refine,
      power: round(refineFrom),
      ...(refineHeat ? { heat: refineHeat } : {}),
    };
    out.needs.push("isru");
    category = "Mining";
  }

  // An ore scanner (KSP's type 0 is the one for orbit) is the isru mod's, which maps ore from orbit as KSP's does.
  for (const m of named("ModuleResourceScanner")) {
    if (num(m, "ScannerType", 0) !== 0 || val(m, "ResourceName") !== "Ore")
      continue;
    out.modules["isru.scanner"] = { low: 15000, high: 1.5 };
    out.needs.push("isru");
    category = "Mining";
  }
  // KSP's survey from orbit and its overlay are that same map. Its surface analysis, which improves the map where it stands, is our localizer.
  if (named("ModuleOrbitalScanner", "ModuleOrbitalSurveyor").length) {
    out.modules["isru.scanner"] = { low: 15000, high: 1.5 };
    out.needs.push("isru");
    category ??= "Mining";
  }
  if (named("ModuleBiomeScanner").length) {
    out.modules["isru.localizer"] = {};
    out.needs.push("isru");
    category ??= "Mining";
  }
  // USI's say what they dig apart from how: a drill with one of ours in it for all it can be set to.
  const digs = named("USI_HarvesterSwapOption").map(
    (m) => val(m, "ResourceName") ?? "",
  );
  const ores = (m: Node) => val(m, "ResourceName") ?? digs[0] ?? "";
  for (const m of named(
    "ModuleResourceHarvester",
    "ModuleSystemHeatHarvester",
    "USI_Harvester",
  )) {
    const type = num(m, "HarvesterType", 0);
    const what = ores(m);
    const w =
      flow(m, "INPUT_RESOURCE")
        .filter((r) => r.what === "ElectricCharge")
        .reduce((s, r) => s + r.n, 0) * WATTS || 500;
    if (type === 0) {
      // Ore is all there is in the ground here. The strongest, where it has more than one.
      if ((out.modules["isru.drill"]?.power ?? 0) >= round(w)) continue;
      const other = [...new Set(digs.length ? digs : [what])].filter(
        (x) => x && x !== "Ore",
      );
      if (other.length)
        note(
          `It digs ore here, and no ${other.slice(0, 4).join(", ")}${other.length > 4 ? " or the like" : ""}: there is none to find`,
        );
      out.modules["isru.drill"] = {
        rate: round(w * DIG),
        power: round(w),
        ...(heatOf(m) ? { heat: heatOf(m) } : {}),
      };
      out.needs.push("isru");
      category = "Mining";
    } else if (type === 1 || type === 2) {
      if (!recipes.length) where = type === 1 ? "water" : "air";
      else if (where !== (type === 1 ? "water" : "air")) {
        note(`It doesn't gather ${what}`);
        continue;
      }
      add(
        say(val(m, "ConverterName")) ?? what,
        flow(m, "INPUT_RESOURCE"),
        [{ what, n: num(m, "Efficiency", 1) * 0.1, dump: false }],
        heatOf(m),
      );
    } else note(`It doesn't gather ${what}: there is none to find here`);
  }
  if (
    named("ModuleAsteroidDrill", "ModuleCometDrill").length &&
    !out.modules["isru.drill"]
  )
    note("It drills asteroids and comets: there are none here");

  if (named("USILS_LifeSupportRecyclerSwapOption").length) {
    note("It makes supplies last longer in KSP. Nobody needs any here yet");
  }
  // Reactors: one module in the SystemHeat mod, two before that. The power and heat they give at their most.
  for (const m of named("ModuleSystemHeatFissionReactor", "FissionReactor")) {
    const gen = named("FissionGenerator")[0];
    const ec =
      peak(m, "ElectricalGeneration") ||
      (gen ? num(gen, "PowerGeneration", 0) : 0);
    const heat = peak(m, "HeatGeneration") || num(m, "HeatGeneration", 0) / 50;
    if (!ec) {
      note("Its reactor makes no electricity here");
      continue;
    }
    add(
      "Reactor",
      flow(m, "INPUT_RESOURCE"),
      flow(m, "OUTPUT_RESOURCE"),
      round(heat * 1000),
      -ec * WATTS,
    );
    category = "Power";
  }
  const cools =
    named("ModuleActiveRadiator").reduce(
      (s, m) => s + num(m, "maxEnergyTransfer", 0) / 50,
      0,
    ) ||
    named("ModuleSystemHeatRadiator").reduce(
      (s, m) => s + peak(m, "temperatureCurve"),
      0,
    ); // kW: KSP shows a fiftieth of what its files say
  if (cools) {
    const w =
      named("ModuleActiveRadiator", "ModuleSystemHeatRadiator").reduce(
        (s, m) =>
          s +
          kids(m, "RESOURCE")
            .concat(kids(m, "INPUT_RESOURCE"))
            .filter(
              (r) =>
                (val(r, "name") ?? val(r, "ResourceName")) === "ElectricCharge",
            )
            .reduce((t, r) => t + num(r, "rate", num(r, "Ratio", 0)), 0),
        0,
      ) * WATTS;
    out.modules.radiator = {
      cools: round(cools * 1000),
      ...(w ? { power: round(w) } : {}),
    };
    category ??= "Power";
  }
  if (recipes.length) {
    if (recipes.length > 16) note("Only the first 16 things it makes are here");
    out.modules.converter = {
      recipes: recipes.slice(0, 16),
      ...(always && recipes.length === 1 ? { always: true } : {}),
      ...(where ? { where } : {}),
    };
  }
  if (category) out.category = category;
  out.needs = [...new Set(out.needs)];
  return out;
}
