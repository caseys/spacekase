import {
  choice,
  kids,
  list,
  mod,
  num,
  nums,
  pieces,
  val,
  type Node,
} from "./cfg.ts";
import { firespitter } from "./perMod/firespitter.ts";
import { interstellar, oneTank } from "./perMod/interstellar.ts";
import { kpbs } from "./perMod/kpbs.ts";
import { kspWheel } from "./perMod/kspWheel.ts";
import { nearFuture } from "./perMod/nearFuture.ts";
import { universalStorage } from "./perMod/universalStorage.ts";
import { usi } from "./perMod/usi.ts";

/**
 * Mods bring modules of their own for things KSP's do too: Firespitter's engines and tank switches, Interstellar's, Near
 * Future's. Here each is said again the way KSP itself (or B9PartSwitch) would, so that the converter has one way to read it.
 *
 * The converter reads what many mods share: KSP's own modules and libraries such as B9PartSwitch, Firespitter, Waterfall and
 * Kopernicus. What only one mod, or one author, uses is left alone, but for these few, small and for popular packs. Add to the
 * list when adding one:
 * - Near Future Propulsion's engines whose thrust and Isp the player sets (VariableISPEngine, VariablePowerEngine), and Near Future
 *   Solar's curved panels (ModuleCurvedSolarPanel): perMod/nearFuture.ts
 * - Firespitter's engines, rotors, wheels, wings and brakes: perMod/firespitter.ts
 * - KSPWheel's wheels and legs: perMod/kspWheel.ts
 * - Kerbal Planetary Base Systems' switches of pieces (ModuleKPBSModelSwitch, ModuleKPBSMeshToggle): perMod/kpbs.ts
 * - KSP Interstellar's and Far Future's engines, reactors, radiators and one-kind tank switches: perMod/interstellar.ts
 * - Kerbetrotter's switch of shapes (ModuleKerbetrotterMeshSwitch), only its first shape: convert.ts
 * - Bluedog's part with two shapes (ModuleBdbSymmetricalPart) and Wild Blue's pieces that come and go (WBIMeshToggle, WBIMeshHelper): `plain`
 * - USI's colony and WOLF modules: perMod/usi.ts
 * - Universal Storage 2's switches (USSwitchControl and those it works): perMod/universalStorage.ts
 * - USI's recycler of supplies (USILS_LifeSupportRecyclerSwapOption), only a note that it does nothing here: works.ts
 * - KIS's inventories and items (ModuleKISInventory, ModuleKISItem): their storage numbers, as KSP's own two modules have them: storage.ts
 * - KAS's modules, by what their names say (`kasOf`): the resource connector is our hose; a winch, cable or tow bar pulls two ships together, and a rigid joint
 *   is a strut, which nothing here does. Only the names and the settings of the part are read, never KAS's code or numbers: storage.ts
 */
/** What one mod's support does, in its own file in perMod/. */
export interface ModSupport {
  /** Some of a part's modules rewritten as one, before each is looked at by itself. */
  together?(modules: Node[], densities?: Map<string, number>): Node[];
  /** One module said KSP's way; undefined: not this mod's. */
  plain?(m: Node, densities?: Map<string, number>): Node[] | undefined;
  /** Rewritten as one once each is said KSP's way. */
  after?(modules: Node[]): Node[];
}
const MODS: ModSupport[] = [
  firespitter,
  kspWheel,
  universalStorage,
  nearFuture,
  kpbs,
  interstellar,
  usi,
];

const SWITCHES = /^(FS|BDFS|Interstellar)(Fuel|Mesh|Texture)Switch2?$/i;
/** Pieces that never show. */
const without = (names: string[]): Node => ({
  name: "MODULE",
  values: [
    ["name", "ModuleB9DisableTransform"],
    ...names.map((x): [string, string] => ["transform", x]),
  ],
  nodes: [],
});

/** One module, said KSP's way; itself if there is nothing to say differently. */
function plain(m: Node, densities?: Map<string, number>): Node[] {
  for (const s of MODS) {
    const said = s.plain?.(m, densities);
    if (said) return said;
  }
  switch (val(m, "name")) {
    case "ModuleMultiStateEngine":
      return []; // two engines side by side: the first is how it usually runs
    case "ModuleBdbJettison":
      // (one that goes by itself is a load ring, all there is of its part: it stays)
      return /true/i.test(val(m, "autoDeploy") ?? "")
        ? [m]
        : [mod("ModuleJettison", { jettisonName: val(m, "jettisonName") })];
    case "ModuleBdbSymmetricalPart":
      return [
        pieces(
          "Shape",
          ["A", "B"].map((k) => [
            val(m, `toggleSideEventGUIName${k}`) ?? k,
            list(val(m, `transformName${k}`), ","),
          ]),
        ),
      ];
    case "ModuleKerbetrotterMeshToggle":
      return [
        pieces("Pieces", [
          ["With them", list(val(m, "transformNames"), ",")],
          ["Without them", []],
        ]),
      ];
    case "WBIMeshHelper": {
      // one lot of its pieces at a time
      const names = list(val(m, "guiNames"));
      const lots = list(val(m, "objects"));
      return lots.length < 2
        ? []
        : [
            pieces(
              "Pieces",
              lots.map((x, i) => [names[i] ?? `${i + 1}`, list(x, ",")]),
            ),
          ];
    }
    case "WBIMeshToggle": {
      const all = list(val(m, "objects"), /[;,]/);
      const on = /true/i.test(val(m, "meshesVisible") ?? "true");
      if (/false/i.test(val(m, "guiVisible") ?? "true"))
        return on ? [] : [without(all)];
      const lots: [string, string[]][] = [
        ["With it", all],
        ["Without it", []],
      ];
      return [
        pieces(
          (val(m, "showMeshesName") ?? "Pieces").replace(/^(Add|Show) /, ""),
          on ? lots : lots.reverse(),
        ),
      ];
    }
    case "ModuleSimpleAdjustableFairing": // our own shell takes the place of its walls
      return [
        mod("ModuleProceduralFairing", {}),
        without(
          m.nodes.flatMap((x) =>
            /^(WALL(_BASE)?|CONE|CAP)$/.test(x.name)
              ? (val(x, "transformName") ?? [])
              : [],
          ),
        ),
      ];
    case "ModuleSEPControlSurface":
      return [
        mod("ModuleControlSurface", {
          deflectionLiftCoeff: num(m, "deflectionLiftCoeff", 1),
          ctrlSurfaceArea: 1,
          // (it lies flat to brake: here it only steers)
          ctrlSurfaceRange: Math.min(
            45,
            nums(val(m, "ctrlSurfaceRange"))[1] || 15,
          ),
          transformName: val(m, "transformName"),
        }),
      ];
    case "BDFSanimateGeneric":
      return [
        {
          ...m,
          values: m.values.map(([k, v]) =>
            k === "name" ? [k, "ModuleAnimateGeneric"] : [k, v],
          ),
        },
      ];
    case "IFSModuleAnchoredDecoupler":
    case "ModuleAnchoredDecouplerBdb":
      return [
        {
          ...m,
          values: m.values.map(([k, v]) =>
            k === "name" ? [k, "ModuleAnchoredDecoupler"] : [k, v],
          ),
        },
      ];
    case "ModuleAnimatedDecoupler":
    case "ModuleAnimatedAnchoredDecoupler":
      return [
        {
          ...m,
          values: m.values.map(([k, v]) =>
            k === "name"
              ? [k, v.replace("Animated", "").replace(/Decoupler$/, "Decouple")]
              : [k, v],
          ),
        },
      ];
    case "AnimatedIntake":
      return [
        mod("ModuleAnimateGeneric", {
          animationName: val(m, "CloseAnimationName"),
        }),
      ];
    case "RealChuteModule": {
      const c = kids(m, "PARACHUTE")[0];
      const d = num(c, "deployedDiameter", num(m, "deployedDiameter", 20));
      return [
        mod("ModuleParachute", {
          canopyName: val(c, "parachuteName"),
          fullyDeployedDrag: ((Math.PI / 4) * d * d * 1.75).toFixed(0), // nylon, Cd 1.75 by its flat size
          deployAltitude: num(c, "deploymentAlt", 700),
        }),
      ];
    }
    default:
      return [m];
  }
}

/** The part with its mods' own modules said the way KSP says them. types: B9_TANK_TYPEs, by name. */
export function plainer(
  part: Node,
  {
    tankTypes,
    densities,
  }: {
    tankTypes?: ReadonlyMap<string, Node>;
    densities?: Map<string, number>;
  } = {},
): Node {
  let modules = MODS.reduce(
    (all, s) => s.together?.(all, densities) ?? all,
    kids(part, "MODULE"),
  );
  const switches = modules.filter((m) => SWITCHES.test(val(m, "name") ?? ""));
  const one = switches.length ? choice(switches) : null;
  const lone = one ? undefined : oneTank(switches);
  modules = modules
    .filter((m) => m !== lone?.from && (!one || !switches.includes(m)))
    .flatMap((m) =>
      plain(m, densities).map((x) => {
        const was = val(m, "name") ?? "";
        return x === m || val(x, "name") === was
          ? x
          : { ...x, values: [...x.values, ["was", was] as [string, string]] };
      }),
    ); // (was: what the mod called it, for what we say is missing)
  if (one) modules.push(one);
  // Beside the first of each kind, which go together: others are for other pieces.
  for (const what of [/Mesh/i, /Texture/i])
    for (const m of switches
      .filter((x) => what.test(val(x, "name")!))
      .slice(1)) {
      const more = choice([m]);
      if (more) modules.push(more);
    }
  modules = MODS.reduce((all, s) => s.after?.(all) ?? all, modules).map((m) =>
    val(m, "name") === "ModuleB9PartSwitch" ? filled(m, tankTypes) : m,
  );
  // What the tank holds is the switch's to say: Firespitter empties the part first, Interstellar those it fills.
  const fuel = one
    ? switches.find((m) => /fuel/i.test(val(m, "name")!))
    : undefined;
  const held = new Set(list(val(fuel, "resourceNames"), /[;,]/));
  const alone = new Set(lone?.resources.map((r) => val(r, "name")));
  const emptied = (n: Node) =>
    n.name === "RESOURCE" &&
    (alone.has(val(n, "name")) ||
      (!!fuel &&
        (/^FS/i.test(val(fuel, "name")!) || held.has(val(n, "name") ?? ""))));
  return {
    ...part,
    nodes: [
      ...part.nodes.filter((n) => n.name !== "MODULE" && !emptied(n)),
      ...(lone?.resources ?? []),
      ...modules,
    ],
  };
}
/** What a switch's kinds of tank hold, from where the mod says it. */
function filled(m: Node, types?: ReadonlyMap<string, Node>): Node {
  const base = num(m, "baseVolume", 0);
  return {
    ...m,
    nodes: m.nodes.map((s) => {
      const t = types?.get(val(s, "tankType") ?? "");
      if (s.name !== "SUBTYPE" || !t) return s;
      const volume = base + num(s, "volumeAdded", 0);
      const mass = num(s, "addedMass", 0) + volume * num(t, "tankMass", 0);
      return {
        ...s,
        values: [
          ...s.values.filter(([k]) => k !== "tankType" && k !== "addedMass"),
          ["addedMass", String(mass)],
        ],
        nodes: [...s.nodes, ...kids(t, "RESOURCE")],
      };
    }),
  };
}

/** The engines that are ways one engine can run, by what MultiModeEngine says of them (or our own list of them, perMod/nearFuture.ts), the usual one first. */
export function modesOf(
  multi: Node | undefined,
  engines: Node[],
  say: (s: string | undefined) => string | undefined,
): { q: Node; name: string }[] {
  if (!multi) return [];
  const first = val(multi, "primaryEngineID");
  const second = val(multi, "secondaryEngineID");
  const all: [string, string | undefined][] =
    first !== undefined || second !== undefined
      ? [
          [first ?? "", val(multi, "primaryEngineModeDisplayName")],
          [second ?? "", val(multi, "secondaryEngineModeDisplayName")],
        ]
      : multi.values.slice(1);
  const out: { q: Node; name: string }[] = [];
  for (const [id, called] of all) {
    const q = engines.find((x) => (val(x, "engineID") ?? "") === id);
    if (!q || out.some((x) => x.q === q)) continue;
    const name = called
      ?.split("|")
      .map((x) => say(x))
      .filter(Boolean)
      .join(", ");
    out.push({ q, name: name || id || (out.length ? "Second" : "First") });
  }
  return out;
}

/**
 * What a KAS module is, by its name (KAS 1.9's own configs were read for them): the resource connector is the fuel hose, which ours
 * does ("hose"); a winch, cable or tow bar make two ships pull on each other ("pull"), which nothing here does; a rigid or
 * two-ends joint is a strut ("strut"), also nothing here. The rest (links, renderers that draw a link, the config) say nothing of
 * what a part is. null: not one of those.
 */
export const kasOf = (name: string): "hose" | "pull" | "strut" | null =>
  name === "KASLinkResourceConnector"
    ? "hose"
    : /^(KASLinkWinch|KASJointCableBase|KASJointTowBar)$/.test(name)
      ? "pull"
      : /^(KASJointRigid|KASJointTwoEndsSphere)$/.test(name)
        ? "strut"
        : null;
