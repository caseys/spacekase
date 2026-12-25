import { kids, mod, node, num, val, type Node } from "../cfg.ts";
import type { ModSupport } from "../dialects.ts";

/** KSPWheel's wheels and legs, a module for each thing they do, as KSP's. One that nothing rolls in is a leg. */
function wheels(modules: Node[]): Node[] {
  const of = (what: string) =>
    modules.find((m) => val(m, "name") === `KSPWheel${what}`);
  const base = of("Base");
  if (!base) return modules;
  const [rolls, steers, springs, brakes, folds] = [
    "Rotation",
    "Steering",
    "Suspension",
    "Brakes",
    "Deployment",
  ].map(of);
  const motor = of("Motor") ?? of("Tracks");
  const one = kids(base, "WHEEL")[0]; // it may list them: the first
  const radius = num(one, "radius", num(base, "wheelRadius", 0.25));
  const gear = num(motor, "gearRatio", 1) || 1;
  return [
    ...modules.filter(
      (m) =>
        !/^KSPWheel(Base|Rotation|Steering|Suspension|Brakes|Deployment|Motor)$/.test(
          val(m, "name") ?? "",
        ),
    ),
    mod("ModuleWheelBase", {
      wheelType: motor ? "MOTORIZED" : rolls || steers ? "FREE" : "LEG",
      wheelColliderTransformName:
        val(one, "colliderName") ?? val(base, "wheelColliderName"),
      wheelTransformName: val(rolls, "wheelMeshName"),
      radius,
    }),
    mod("ModuleWheelSuspension", {
      suspensionTransformName: val(springs, "suspensionName"),
      suspensionDistance: num(
        one,
        "travel",
        num(base, "suspensionTravel", 0.15),
      ),
    }),
    ...(brakes
      ? [
          mod("ModuleWheelBrakes", {
            maxBrakeTorque: num(brakes, "maxBrakeTorque", 1),
          }),
        ]
      : []),
    ...(steers
      ? [
          mod("ModuleWheelSteering", {
            caliperTransformName: val(steers, "steeringName"),
            steeringRange: num(steers, "maxSteeringAngle", 20),
          }),
        ]
      : []),
    ...(motor
      ? [
          mod(
            "ModuleWheelMotor",
            {
              wheelSpeedMax: (
                ((num(motor, "maxRPM", 600) / 60) * 2 * Math.PI * radius) /
                gear
              ).toFixed(1),
            },
            [
              node("torqueCurve", {
                key: `0 ${num(motor, "maxMotorTorque", 1) * gear}`,
              }),
            ],
          ),
        ]
      : []),
    ...(folds
      ? [
          mod("ModuleWheelDeployment", {
            animationStateName: val(folds, "animationName"),
            deployedPosition: /true/i.test(val(folds, "invertAnimation") ?? "")
              ? 0
              : 1,
          }),
        ]
      : []),
  ];
}

export const kspWheel: ModSupport = { together: wheels };
