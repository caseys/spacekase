import { list, mod, node, num, nums, val, type Node } from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";
import { unitKg } from "../works.ts";

/** Firespitter's modules: its propellers, jets, rotors, wheels, wings and brakes. Its switches go by lists, as others' do (`choice`). */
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

/** One module of Firespitter's, said KSP's way; undefined: not one of these. */
function plain(m: Node, densities?: Map<string, number>): Node[] | undefined {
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
    default:
      return undefined;
  }
}

export const firespitter: ModSupport = { together: wing, plain };
