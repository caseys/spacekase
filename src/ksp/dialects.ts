import { kids, num, nums, val, vals, type Node } from "./cfg.ts";
import { unitKg } from "./works.ts";

/**
 * Mods bring modules of their own for things KSP's do too: Firespitter's engines and tank switches, Interstellar's, Near
 * Future's. Here each is said again the way KSP itself (or B9PartSwitch) would, so that the converter has one way to read it.
 *
 * The converter reads what many mods share: KSP's own modules and libraries such as B9PartSwitch, Firespitter, Waterfall and
 * Kopernicus. What only one mod, or one author, uses is left alone, but for these few, small and for popular packs. Add to the
 * list when adding one:
 * - Near Future Propulsion's engines whose thrust and Isp the player sets (VariableISPEngine, VariablePowerEngine): `settings`
 * - Near Future Solar's curved panels (ModuleCurvedSolarPanel): `plain`
 * - Kerbetrotter's switch of shapes (ModuleKerbetrotterMeshSwitch), only its first shape: convert.ts
 * - USI's recycler of supplies (USILS_LifeSupportRecyclerSwapOption), only a note that it does nothing here: works.ts
 * - KIS's inventories and items (ModuleKISInventory, ModuleKISItem): their storage numbers, as KSP's own two modules have them: storage.ts
 * - KAS's modules, by what their names say (`kasOf`): the resource connector is our hose; a winch, cable or tow bar pulls two ships together, and a rigid joint
 *   is a strut, which nothing here does. Only the names and the settings of the part are read, never KAS's code or numbers: storage.ts
 */
type Values = Record<string, string | number | undefined>;
const node = (name: string, values: Values, nodes: Node[] = []): Node => ({
  name,
  values: Object.entries(values).flatMap(([k, v]): [string, string][] =>
    v === undefined ? [] : [[k, String(v)]],
  ),
  nodes,
});
const mod = (name: string, values: Values, nodes: Node[] = []) =>
  node("MODULE", { name, ...values }, nodes);
const list = (s: string | undefined, by: string | RegExp = ";") =>
  (s ?? "")
    .split(by)
    .map((x) => x.trim())
    .filter(Boolean);
const path = (s: string) =>
  s
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\.(dds|png|tga|mbm)$/i, "");

/** Firespitter writes a curve on one line: "0,1;200,0.8". */
const curve = (name: string, s: string | undefined) => {
  const keys = list(s).map((k) => nums(k).slice(0, 4).join(" "));
  return keys.length
    ? [
        {
          name,
          values: keys.map((k): [string, string] => ["key", k]),
          nodes: [],
        },
      ]
    : [];
};
/** Firespitter's engine, a propeller or a jet: it says how much it burns a second, where KSP says its Isp. */
function engine(m: Node, densities?: Map<string, number>): Node[] {
  const thrust = num(m, "maxThrust", 0);
  if (!thrust) return [];
  const burns = list(val(m, "resources")).map((r) => {
    const [what, ratio] = r.split(",").map((x) => x.trim());
    return { what, ratio: Number(ratio) || 1 };
  });
  if (burns.every((b) => b.what === "ElectricCharge"))
    burns.push({ what: "IntakeAtm", ratio: 1 }); // an electric propeller still needs air
  const most = list(val(m, "fuelConsumption")).at(-1);
  const units = (most ? nums(most)[1] || 0 : 0) * thrust; // a second, for each 1 of ratio
  const kg = burns
    .filter((b) => !/^(ElectricCharge|Intake)/.test(b.what))
    .reduce((s, b) => s + (unitKg(b.what, densities) ?? 0) * b.ratio, 0);
  const flow = units * kg; // kg/s at full thrust
  const isp = flow > 0 ? (thrust * 1000) / (flow * 9.80665) : 4000;
  return [
    mod(
      "ModuleEnginesFX",
      {
        engineID: "Firespitter",
        thrustVectorTransformName: val(m, "thrustTransformName"),
        maxThrust: thrust,
        useVelCurve: val(m, "velocityLimit") ? "true" : undefined,
        useAtmCurve: val(m, "atmosphericThrust") ? "true" : undefined,
        atmChangeFlow: "true",
      },
      [
        ...burns.map((b) =>
          node("PROPELLANT", {
            name: b.what,
            ratio: b.ratio,
            // Its Isp here is of the fuel alone.
            ignoreForIsp: b.what.startsWith("Intake") ? "true" : undefined,
            perSecond:
              b.what === "ElectricCharge"
                ? units * b.ratio || undefined
                : undefined,
          }),
        ),
        ...curve("velCurve", inMach(val(m, "velocityLimit"))),
        ...curve("atmCurve", val(m, "atmosphericThrust")),
        node("atmosphereCurve", {
          key: `0 ${Math.round(Math.min(30000, isp))}`,
        }),
      ],
    ),
  ];
}
/** Its curve over speed is in m/s; KSP's is in times the speed of sound. */
const inMach = (s: string | undefined) =>
  list(s)
    .map((k) => {
      const [v, ...rest] = nums(k);
      return [(v / 330).toPrecision(4), ...rest.slice(0, 1)].join(",");
    })
    .join(";") || undefined;

/**
 * Firespitter's wheel as KSP's: a collider and a wheel mesh, a brake, springs. Its motor is for taxiing and starts off, so it is left
 * out unless it starts on. Its radius isn't said (it is the collider's): the converter measures the mesh.
 */
function wheel(m: Node): Node[] {
  const on =
    /true/i.test(val(m, "hasMotor") ?? "") &&
    !/false/i.test(val(m, "motorEnabled") ?? "true");
  return [
    mod("ModuleWheelBase", {
      wheelType: on ? "MOTORIZED" : "FREE",
      wheelColliderTransformName: val(m, "wheelColliderName"),
      wheelTransformName: val(m, "wheelMeshName"),
    }),
    mod("ModuleWheelSuspension", {
      suspensionTransformName: val(m, "suspensionParentName"),
      suspensionDistance: 0.15,
    }),
    mod("ModuleWheelBrakes", { maxBrakeTorque: num(m, "brakeTorque", 3) / 3 }),
    ...(on
      ? [
          mod("ModuleWheelMotor", { wheelSpeedMax: num(m, "maxSpeed", 30) }, [
            node("torqueCurve", { key: `0 ${num(m, "motorTorque", 1)}` }),
          ]),
        ]
      : []),
    ...(val(m, "animationName")
      ? [
          // its clip folds the gear up, from standing
          mod("ModuleWheelDeployment", {
            animationStateName: val(m, "animationName"),
            deployedPosition: 0,
          }),
        ]
      : []),
  ];
}

/**
 * Firespitter's wing: its sections of lift are modules of their own, and what steers is the one named for it (a flap, aileron,
 * elevator, rudder, "ctrl"), or the only one. That is one of KSP's control surfaces here, and the rest lift as they are.
 */
function wing(modules: Node[]): Node[] {
  const w = modules.find((m) => val(m, "name") === "FSwing");
  if (!w) return modules;
  const lifts = modules.filter((m) => val(m, "name") === "FSliftSurface");
  const steers = ["pitch", "roll", "yaw"].some(
    (a) => num(w, `${a}Response`, 0) !== 0,
  );
  const flap = !steers
    ? undefined
    : (lifts.find((m) =>
        /ctrl|flap|aileron|elevator|rudder/i.test(
          val(m, "liftTransformName") ?? "",
        ),
      ) ?? (lifts.length === 1 ? lifts[0] : undefined));
  return modules
    .filter((m) => m !== w)
    .map((m) =>
      m === flap
        ? mod("ModuleControlSurface", {
            deflectionLiftCoeff: (num(m, "wingArea", 1) / 3.52).toFixed(4),
            ctrlSurfaceArea: 1,
            ctrlSurfaceRange: num(w, "ctrlSurfaceRange", num(w, "flapMax", 15)),
          })
        : m,
    );
}

/** How far a multi-axis engine turns its thrust, degrees: the most of the axes it has an object for. */
function turnOf(m: Node) {
  const by = nums(val(m, "axisMultiplier")); // pitch, roll, yaw
  const has = ["pitchObject", "rollObject", "yawObject"].map(
    (k) => (val(m, k) ?? "none") !== "none",
  );
  return Math.min(30, Math.max(0, ...by.filter((_, i) => has[i])) || 5);
}

/** Switches of tanks, pieces and pictures that go by lists, one entry for each option, as one switch of B9's. */
function choice(part: Node, own: Node[]): Node | null {
  const of = (re: RegExp) => own.filter((m) => re.test(val(m, "name") ?? ""));
  const fuel = of(/^(FS|Interstellar)FuelSwitch$/i)[0];
  const mesh = of(/^(FS|Interstellar)MeshSwitch$/i)[0];
  const skin = of(/^(FS|Interstellar)TextureSwitch2?$/i)[0];
  // FSfuelSwitch is told which tank it is by the switch of pieces or pictures beside it.
  const setups = [mesh, skin]
    .filter((m) => /true/i.test(val(m, "useFuelSwitchModule") ?? ""))
    .map((m) => list(val(m, "fuelTankSetups")).map(Number))[0];
  const tanks = list(val(fuel, "resourceNames"));
  const amounts = list(val(fuel, "resourceAmounts"));
  const weights = list(val(fuel, "tankMass")).map(Number);
  const titles = list(val(fuel, "tankSwitchNames") ?? val(fuel, "resourceGui"));
  const pieces = list(val(mesh, "objects"));
  const called = [
    list(val(mesh, "objectDisplayNames")),
    list(val(skin, "textureDisplayNames")),
  ].find((x) => x.length);
  const root = path(val(skin, "textureRootFolder") ?? "");
  const pictures = [
    ...list(val(skin, "textureNames")),
    ...(kids(skin, "textures")[0]?.values ?? []).map(([, v]) => v),
  ].map(path);
  const bumps = list(val(skin, "mapNames")).map(path);
  const on = [
    ...list(val(skin, "objectNames")),
    ...(kids(skin, "objects")[0]?.values ?? []).map(([, v]) => v),
  ];
  const n = Math.max(
    setups?.length ?? 0,
    pieces.length,
    pictures.length,
    setups ? 0 : tanks.length,
  );
  if (n < 2) return null;
  const at = (p: string) => (p.includes("/") || !root ? p : `${root}/${p}`);
  const names = new Set<string>();
  const options = Array.from({ length: n }, (_, i): Node => {
    const t = setups ? setups[i] : i;
    const held = list(tanks[t], ",");
    const much = list(amounts[t], ",").map(Number);
    let name = called?.[i] ?? titles[t] ?? (held.join(" and ") || `${i + 1}`);
    while (names.has(name)) name += " 2";
    names.add(name);
    const show = list(pieces[i], ",");
    return {
      ...node("SUBTYPE", {
        name,
        title: name,
        addedMass: weights[t] || undefined,
      }),
      values: [
        ["name", name],
        ["title", name],
        ...(weights[t] ? ([["addedMass", `${weights[t]}`]] as const) : []),
        ...show.map((p): [string, string] => ["transform", p]),
      ] as [string, string][],
      nodes: [
        ...held.flatMap((r, k) =>
          /^(Structural|None|Empty)$/i.test(r) || !much[k]
            ? []
            : [node("RESOURCE", { name: r, unitsPerVolume: much[k] })],
        ),
        ...[
          [pictures[i], "_MainTex"],
          [bumps[i], "_BumpMap"],
        ].flatMap(([p, property]) =>
          p
            ? [
                {
                  ...node("TEXTURE", {
                    texture: at(p),
                    shaderProperty: property,
                  }),
                  values: [
                    ["texture", at(p)],
                    ["shaderProperty", property],
                    ...on.map((x): [string, string] => ["transform", x]),
                  ] as [string, string][],
                },
              ]
            : [],
        ),
      ],
    };
  });
  return mod(
    "ModuleB9PartSwitch",
    {
      moduleID: "switch",
      switcherDescription: fuel ? "Contents" : "Version",
      baseVolume: 1,
    },
    options,
  );
}
const SWITCHES = /^(FS|Interstellar)(Fuel|Mesh|Texture)Switch2?$/i;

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

/** One module, said KSP's way; itself if there is nothing to say differently. */
function plain(m: Node, densities?: Map<string, number>): Node[] {
  switch (val(m, "name")) {
    case "FSengineBladed": // a helicopter's rotor, as a fan that pushes; its tail rotor only looks like one (nothing here turns a helicopter back)
      return /true/i.test(val(m, "tailRotor") ?? "")
        ? []
        : engine(m, densities);
    case "FSrotorTrim": // the rotor's disc tips to steer, as a gimbal does
      return [mod("ModuleGimbal", { gimbalRange: num(m, "steerAmount", 5) })];
    case "FSmultiAxisEngine": // an engine whose thrust turns about the axes it has a piece for, the most of them
      return [mod("ModuleGimbal", { gimbalRange: turnOf(m) })];
    case "FSwheel":
      return wheel(m);
    case "FSpartTurner": // a landing gear's steering, about the part's own up, which is what a wheel's steering is here
      return [
        mod("ModuleWheelSteering", {
          caliperTransformName: val(m, "targetPartObject"),
          steeringRange: Math.min(60, num(m, "steerMultiplier", 20)),
        }),
      ];
    case "FSengine":
      return engine(m, densities);
    case "ModuleMultiStateEngine":
      return []; // two engines side by side: the first is how it usually runs
    case "ModuleCurvedSolarPanel":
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
    case "FSairBrake":
      return [
        mod("ModuleAeroSurface", {
          ctrlSurfaceRange: num(m, "deployedAngle", 45),
          transformName: val(m, "targetPartObject"),
        }),
      ];
    case "FSliftSurface":
      return [
        mod("ModuleLiftingSurface", {
          deflectionLiftCoeff: (num(m, "wingArea", 1) / 3.52).toFixed(4),
        }),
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
  let modules = wing(kids(part, "MODULE"));
  const switches = modules.filter((m) => SWITCHES.test(val(m, "name") ?? ""));
  const one = switches.length ? choice(part, switches) : null;
  modules = modules
    .filter((m) => !one || !switches.includes(m))
    .flatMap((m) => plain(m, densities));
  if (one) modules.push(one);
  modules = settings(modules).map((m) =>
    val(m, "name") === "ModuleB9PartSwitch" ? filled(m, tankTypes) : m,
  );
  // What the tank holds is the switch's to say: Firespitter empties the part first, Interstellar those it fills.
  const fuel = one
    ? switches.find((m) => /fuel/i.test(val(m, "name")!))
    : undefined;
  const held = new Set(list(val(fuel, "resourceNames"), /[;,]/));
  const emptied = (n: Node) =>
    !!fuel &&
    n.name === "RESOURCE" &&
    (/^FS/i.test(val(fuel, "name")!) || held.has(val(n, "name") ?? ""));
  return {
    ...part,
    nodes: [
      ...part.nodes.filter((n) => n.name !== "MODULE" && !emptied(n)),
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

/** The engines that are ways one engine can run, by what MultiModeEngine says of them (or our own list of them, `settings`), the usual one first. */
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
