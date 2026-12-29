import { docks } from "../vessel/pointSize";
import { kids, val, type Node } from "./cfg.ts";
/** A converter by its settings, whatever a mod calls it. */
export const converts = (m: Node) =>
  /^(ModuleResourceConverter|ModuleSystemHeatConverter|ModuleGenerator)$/.test(
    val(m, "name") ?? "",
  ) ||
  (!!val(m, "ConverterName") &&
    kids(m, "OUTPUT_RESOURCE").length > 0 &&
    !(val(m, "name") ?? "").includes("Harvester"));
/** How much of a KSP part there is here. shape: it looks like itself, but what it is for is its mod's own code. */
export type Worth = "works" | "partly" | "shape";
/** What sort of things a part is for, to find mods by. */
export const GROUPS = [
  "Rockets",
  "Planes",
  "Rovers",
  "Stations and bases",
  "Crew pods",
  "Science",
  "Antennas and power",
  "Planets",
] as const;
export type Group = (typeof GROUPS)[number];

/** Modules that mean nothing in our game, or that every part here does anyway: not worth a note. */
export const QUIET =
  /^(ModuleCargoPart|ModuleKISInventory|ModuleKISItem|KAS(Link|Joint|Renderer|Config)\w*|ModuleTestSubject|ModuleToggleCrossfeed|ModuleB9PartSwitch|ModulePartVariants|ModuleDynamicNodes|FlagDecal|ModuleSurfaceFX|ModuleDragModifier|ModuleConductionMultiplier|ModuleColorChanger|ModuleSAS|ModuleProbeControlPoint|ModuleInventoryPart|ModuleB9\w+|ModuleLiftingSurface|ModuleControlSurface|ModuleAeroSurface|ModuleResourceIntake|FXModuleAnimateThrottle|ModuleAnimateHeat|ModuleWheel(Base|Suspension|Steering|Motor|Brakes|Damage|Deployment|Lock|Bogey)|ModulePhysicMaterial|ModuleScienceContainer|FXModuleLookAtConstraint|FXModuleConstrainPosition|ModuleMirrorPlacement|ModuleKerbetrotterMeshSwitch|ModuleScienceLab|ModuleScienceConverter|ModuleExperienceManagement|KerbalSeat|FSplanePropellerSpinner|WBIPropSpinner|ModuleDeployableEngine|ModuleAlternator|FSalternator|CModuleStrut|FXModuleThrottleEffects|ModuleSeeThroughObject|ModuleRoboticServoHinge|FSVTOLrotator)$/;

/** KSP modules nobody misses: a part does what it is for without them. */
const SMALL =
  /^(|undefined|FX\w+|\w*Animat(?!ed)\w*|ModuleLight\w*|\w*(Sound|Lights?|Glow|Decal|Texture|Color|Emissive)(Switch|Anim|Module)?|ModuleKerbNetAccess|TweakScale|CModuleLinkedMesh|ModuleAlternator|ModuleCargoBay|ModuleTripLogger|ModuleDataTransmitter|ModuleFuelJettison|ModuleHighDefCamera|RetractableLadder|ModuleActiveStruts|ModuleMultiJettison|ModuleSystemHeat(Resource|Color)Animator|ModuleUpdateOverride|ModuleCoreHeatNoCatchup|ModuleConnectedLivingSpace|TankPriorityModule|ModuleAdvancedLookAtConstraint|ModuleWaterfallFX|FS(buoyancy|copterThrottle|mimickRotation|externalLandingGearControl|engineSounds|engineMenuCleaner|engineHandCrank|propellerTweak|propellerAtmosphericNerf|switchEngineThrustTransform|wheelAlignment|partDirectionGuide|infoPopup|maintenanceInfo|groundParticles|radarAltitude|inputVisualizer|moveCraftAtLaunch)|ModuleResourceDistributor|ModuleGPS|FStrimAdjustment|ModuleMSLBridle|LaunchClamp)$/;
/** Nor these: looks (mirror finishes, masks, a picture on a screen); buttons, sizes and lists of KSP's own hangar; what the game does for every ship (an autopilot, figures); supplies nobody needs yet; and what puts right or watches over things that never go wrong here: joints that wobble, cold fuel that boils off, engines that light only so often, wings that lift only unfolded. */
const FOR_SHOW = new RegExp(
  `^(${[
    "\\w*(DepthMask|Reflecti(on|ve)|Shader)\\w*",
    "WBI(PlasmaTV|NameTag|PowerMonitor|TextureSwitcher|NodeStripper)",
    "ModuleRestock(Constraints|ModifyFairingMaterials)|ModuleTundraSoot|ModuleFreeIva|USModuleGreeble|ModuleHologramField",
    "ModuleKPBSCorridorNodes|ModuleDisableEditorColliders|ModuleSimpleEditorTransparency",
    "WBIWarpCoil|SW_ModuleWarpCoil|SW_ModuleWarpCore|WarpDriveEnhancer", // (the drive carries the ship by itself here)
    "ModuleStructuralNode(Toggle)?|ModuleAntennaFeed|ModuleCenterFollowTransform|ModuleSpringPhysics",
    "KSPWheel(Damage|DustEffects|Sounds|Constraints|TransformRemoval)",
    "HitpointTracker|PartStatsUpgradeModule|ModuleBdbDefAGHelper|ModuleUnifiedGimbalController",
    "ProceduralChute|AnisotropicPartResizer|TechTreeResizeInfo|KethaneWetMassIndicator|ModuleKISItemEvaTweaker",
    "RasterPropMonitorComputer|MechJeb(Core|AR202)|FlightEngineerModule|BuildEngineerModule",
    "IFI(_Basic|LifeSupport\\w*)",
    "USI_(ModuleRecycleBin|ModuleRecycleablePart|ModuleFieldRepair|InertialDampener)|ModuleWeightDistributableCargo|CSI_WeightTransfer",
    "\\w*Cryo(stat|Tank)|ModuleEngineIgnitor|ModuleCrossFeed",
    "ModuleRTAntennaPassive|ModuleSPU(Passive)?",
    "ModuleDeployableAero|RetractableLiftingSurface",
    "ModuleResourceAutoShiftState", // (stops a joint on an empty battery and starts it again: ours does that itself, modules/joints.ts)
  ].join("|")})$`,
);

/** And these only where it does something else: a reactor's store of spent fuel, but not a container of it. Of Interstellar and Far Future: what only tunes an engine, a wheel or a tank that is there without it, the generator beside a reactor, their buffers, decay, links between buffers, and tags. */
const EXTRA = new RegExp(
  `^(${[
    "RadioactiveStorageContainer|FNRadioActiveStorage",
    "(Thermal|Plasma|Chemical|Fission|Fusion|Daedalus)(Nozzle|Engine)Controller|ElectricEngineController\\w*|ElectricRCSController",
    "InterstellarMagneticNozzleController\\w*|ChemicalEngine(Tag)?|FuelConfiguration|PersistentEngine|EngineLightEffect|FNSimpleEngineIgnatorFX",
    "ZPinchFusionEngine|InterstellarFissionNTR|InterstellarNSWR|FNModuleReactionWheelController",
    "ModuleSystemHeatEngine|ModuleEngineExhaustDamage|ModuleChargeableEngine|ModuleFusionEngine",
    "(Integrated)?(ThermalElectric|ChargedParticles)\\w*Generator|ThermalElectricEffectGenerator|FN(Power|FissionGeneratorAdapter|GeneratorAdapter\\w*)(Generator)?",
    "BandwidthConverter|InterstellarDynamicResourceBuffer|FNWasteheat(Buffer|Explode)|KspiSuperCapacitator|(SuperLithium|AirLithium|FNBatteryGenerator)\\w*",
    "(FN|ModuleElement)RadioactiveDecay|\\w+TransmitterTag",
    "(Module)?AntimatterStorageTank|ModuleAntimatterTank|MetallicHydrogenStorageTank|FNModuleMHTank",
    // What only says what a part draws, and turns a substance from one form into another (gas and liquid, two units of charge).
    "(Interstellar|Generic)PowerSupply|InterstellarResourceConverter",
    // USI's colonies and Konstruction, where our game does it by itself: bonuses, power shared by nearby bases, supply runs and the
    // depot, a base that builds from material, scrapping, weights and welds, unpacking, and living there.
    "MKSModule|ModuleColonyRewards|ModulePower(Coupler|Distributor)|Module(Planetary|Orbital)Logistics|ModuleLogisticsConsumer",
    "ModuleKonstruction(Foreman|Helper)|ModuleKonFabricator|OrbitalKonstructorModule|ModuleDekonstructor|ModuleWeldablePort",
    "ModuleWeightDistributor|ModuleCounterweight|USI_(Basic)?DeployableModule|USI_DeployableMeshModule",
    "USILS_(Habitation|LifeSupportExtender)SwapOption|ModuleHabitation|ModuleLifeSupport(Recycler|Extender)?",
    // Freezing crew saves their supplies and years: nobody needs or ages here, and they sit in its seats as they are.
    "ModuleCryoFreezer",
    // WOLF's network: our base books and supply runs do it for whatever stands at a base, and loading and pumping there are its hoppers.
    "WOLF_(Terminal|Depot|Connector|Transporter|Converter)Module|WOLF_Hopper(Bay|Module|SwapOption)|WOLF_RecipeOption(Controller)?|USIAnimatedFuelTank",
  ].join("|")})$`,
);

/** Has it anything to do, other than being there? */
const does = (p: Record<string, any>) =>
  !["part", "nose", "adapter", undefined].includes(p.kind) ||
  !!(p.crew || p.power || p.tire || p.fin || p.prop || p.intake) ||
  !!(p.holds || p.locker || p.hose || p.bay || p.beam) ||
  Object.keys(p.modules ?? {}).some((m) => m !== "deploy");

/** Jobs the part's other work here already does: a drill that digs the ground does not miss the asteroids there are none of, and what an analyser reads out, the ore map tells. */
const covered = (p: Record<string, any>, m: string) =>
  (/^Module(Asteroid|Comet)Drill$/.test(m) && !!p.modules?.["isru.drill"]) ||
  (/^Module(AnalysisResource|AsteroidAnalysis|CometAnalysis)$/.test(m) &&
    !!(p.modules?.["isru.scanner"] || p.modules?.["isru.localizer"]));

/** lost: KSP modules of it that do nothing here. */
export function worthOf(part: Record<string, any>, lost: readonly string[]) {
  const missed = [...new Set(lost)].filter(
    (m) =>
      !SMALL.test(m) &&
      !FOR_SHOW.test(m) &&
      !(EXTRA.test(m) && does(part)) &&
      !covered(part, m),
  );
  const worth: Worth = !missed.length
    ? "works"
    : does(part)
      ? "partly"
      : "shape";
  return { worth, missed };
}

/** A part of ours standing in for one whose model is KSP's own does what ours does, and the jobs of the mod's part that could be carried over (restyle.ts `withJob`). One that couldn't is missed, unless ours has work of its own. */
export function standWorth(
  stand: Record<string, any>,
  job: { part: Record<string, any>; lost: readonly string[] },
) {
  const works = Object.keys(stand.modules ?? {}).some((m) => m !== "deploy");
  return worthOf(job.part, works ? [] : job.lost);
}

export function groupOf(p: Record<string, any>): Group | undefined {
  if (p.tire) return "Rovers";
  if (p.fin || p.intake || p.category === "Wings") return "Planes";
  if (p.kind === "pod") return p.crew ? "Crew pods" : undefined;
  if (p.crew || docks(p)) return "Stations and bases";
  if (p.category === "Science" || p.modules?.lab) return "Science";
  if (["engine", "solid", "tank", "decoupler", "fairing"].includes(p.kind))
    return p.nozzle?.air ? "Planes" : "Rockets";
  if (p.power || p.category === "Communications") return "Antennas and power";
  return undefined;
}
/** What a mod is mostly: two groups at most, each a good share of it. */
export function groupsOf(of: readonly (Group | undefined)[]): Group[] {
  const n = new Map<Group, number>();
  for (const g of of) if (g) n.set(g, (n.get(g) ?? 0) + 1);
  const all = [...n.values()].reduce((a, b) => a + b, 0);
  return [...n]
    .filter(([, k]) => k >= all * 0.25)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([g]) => g);
}
