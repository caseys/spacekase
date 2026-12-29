/**
 * Every KSP part names the research step that opens it (`TechRequired`): one of the stock game's, or one of the many more a
 * community tree adds, which hundreds of mods use. This is our own table of what such a name means, by the words of the name,
 * for all mods alike: never one mod's. Unknown names mean nothing here: no category, no era, no warning.
 *
 * Each line: era (1 early stock, 10 far future), our category for a plain part ("-": none, the part's kind says), what the part
 * should have (see `Want`), then the step ids.
 */
export type Want = "nuclear" | "ion" | "plasma" | "power" | "science" | "crew";
export interface Step {
  era: number;
  category?: string;
  want?: Want;
}
const TABLE = `
1 - - start basicRocketry engineering101 survivability stability
1 Science science basicScience
2 - - generalRocketry fuelSystems flightControl landing subsonicFlight aviation generalConstruction
2 Power power electrics
2 Science science scienceTech
2 Command - simpleCommandModules unmannedTech
3 - - advRocketry advFuelSystems advLanding advFlightControl actuators spaceExploration miniaturization precisionEngineering storageTech
3 Aero - aerodynamicSystems
3 Power power advElectrics
3 Command - commandModules
3 Science science fieldScience
4 - - heavyRocketry electronics advConstruction advExploration logistics advUnmanned
4 Aero - advAerodynamics supersonicFlight highAltitudeFlight
4 Station crew shortTermHabitation
5 - - advMetalworks aerospaceTech specializedConstruction highPerformanceFuelSystems specializedFuelStorage advancedMotors precisionPropulsion automation largeUnmanned specializedControl advActuators efficientFlightSystems heatManagementSystems specializedLanders heavyLanding
5 Aero - heavyAerodynamics
5 Power power specializedElectrics largeElectrics advSolarTech
5 Science science advScienceTech
5 Command - specializedCommandModules
6 - - veryHeavyRocketry highTechElectricalSystems advLogistics specializedFlightSystems aerospaceComposites advHeatManagement mechatronics orbitalAssembly composites
6 Aero - hypersonicFlight
6 Power power advPVMaterials advEMSystems nuclearPower
6 Science science longTermScienceTech specializedScienceTech
6 Station crew longTermHabitation
6 Life_support - hydroponics
6 Command - specializedCommandCenters
6 Mining - resourceExploitation
6 Cargo - nuclearFuelSystems colonization
6 - nuclear nuclearPropulsion
7 - - colossalRocketry heavyLanders advAerospaceEngineering specializedRadiators scientificOutposts
7 - ion ionPropulsion advGriddedThrusters
7 - nuclear improvedNuclearPropulsion
7 Aero - experimentalAerodynamics
7 Power power experimentalElectrics highPowerElectricalSystems advNuclearPower
7 Science science experimentalScience
7 - - experimentalMotors enhancedSurvivability recycling heavyCommandModules
8 - - experimentalRocketry ultraHeavyRocketry nanolathing metaMaterials expAircraftEngines exoticAlloys experimentalActuators offworldManufacturing artificialIntelligence advColonization heavyCommandCenters
8 Mining - advOffworldMining
8 - ion advIonPropulsion
8 - nuclear advNuclearPropulsion
8 - plasma plasmaPropulsion
8 Power power cuttingEdgeSolarTech microwavePowerTransmission largeNuclearPower specializedPlasmaGeneration
8 Science science highEnergyScience appliedHighEnergyPhysics
9 - - giganticRocketry orbitalMegastructures exoticFuelStorage
9 - ion expGriddedThrusters
9 - nuclear expNuclearPropulsion
9 - plasma fusionRockets
9 Power power fusionPower expNuclearPower experimentalElectricalSystems
9 Science science ultraHighEnergyPhysics quantumReactions advFusionReactions
10 - - extremeFuelStorage exoticRadiators
10 - nuclear exoticNuclearPropulsion
10 - plasma exoticPlasmaPropulsion
10 Power power antimatterPower exoticNuclearPower exoticSolarTech exoticElectricalSystems
10 Science science exoticReactions unifiedFieldTheory
`;
const STEPS = new Map<string, Step>();
for (const line of TABLE.trim().split("\n")) {
  const [era, cat, want, ...ids] = line.split(" ");
  for (const id of ids)
    STEPS.set(id, {
      era: Number(era),
      ...(cat === "-" ? {} : { category: cat.replace("_", " ") }),
      ...(want === "-" ? {} : { want: want as Want }),
    });
}
/** What a step id means, or nothing for one we don't know. */
export const stepOf = (id: string | undefined) =>
  id ? STEPS.get(id.trim()) : undefined;
