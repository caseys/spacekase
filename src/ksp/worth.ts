import { docks } from "../vessel/pointSize";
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
  /^(ModuleCargoPart|ModuleKISInventory|ModuleKISItem|KAS(Link|Joint|Renderer|Config)\w*|ModuleTestSubject|ModuleToggleCrossfeed|ModuleB9PartSwitch|ModulePartVariants|FlagDecal|ModuleSurfaceFX|ModuleDragModifier|ModuleConductionMultiplier|ModuleColorChanger|ModuleSAS|ModuleProbeControlPoint|ModuleInventoryPart|ModuleB9\w+|ModuleLiftingSurface|ModuleControlSurface|ModuleAeroSurface|ModuleResourceIntake|FXModuleAnimateThrottle|ModuleAnimateHeat|ModuleWheel(Base|Suspension|Steering|Motor|Brakes|Damage|Deployment|Lock|Bogey)|ModulePhysicMaterial|ModuleScienceContainer|FXModuleLookAtConstraint|FXModuleConstrainPosition|ModuleMirrorPlacement|ModuleKerbetrotterMeshSwitch|ModuleScienceLab|ModuleScienceConverter|ModuleExperienceManagement|KerbalSeat|FSplanePropellerSpinner|WBIPropSpinner|ModuleDeployableEngine|ModuleAlternator|FSalternator|CModuleStrut|FXModuleThrottleEffects|ModuleSeeThroughObject|ModuleRoboticServoHinge|FSVTOLrotator)$/;

/** KSP modules nobody misses: a part does what it is for without them. */
const SMALL =
  /^(|undefined|FX\w+|\w*Animat(?!ed)\w*|ModuleLight\w*|\w*(Sound|Lights?|Glow|Decal|Texture|Color|Emissive)(Switch|Anim|Module)?|ModuleKerbNetAccess|TweakScale|CModuleLinkedMesh|ModuleAlternator|ModuleCargoBay|ModuleTripLogger|ModuleDataTransmitter|ModuleFuelJettison|ModuleHighDefCamera|RetractableLadder|ModuleActiveStruts|ModuleMultiJettison|ModuleSystemHeat(Resource|Color)Animator|ModuleUpdateOverride|ModuleCoreHeatNoCatchup|ModuleConnectedLivingSpace|TankPriorityModule|ModuleAdvancedLookAtConstraint|ModuleWaterfallFX|FS(buoyancy|copterThrottle|mimickRotation|externalLandingGearControl|engineSounds|engineMenuCleaner|engineHandCrank|propellerTweak|propellerAtmosphericNerf|switchEngineThrustTransform|wheelAlignment|partDirectionGuide|infoPopup|maintenanceInfo|groundParticles|radarAltitude|inputVisualizer|moveCraftAtLaunch)|ModuleResourceDistributor|ModuleGPS|FStrimAdjustment|ModuleMSLBridle|LaunchClamp)$/;

/** And these only where it does something else: a reactor's store of spent fuel, but not a container of it. */
const EXTRA = /^(RadioactiveStorageContainer)$/;

/** Has it anything to do, other than being there? */
const does = (p: Record<string, any>) =>
  !["part", "nose", "adapter", undefined].includes(p.kind) ||
  !!(p.crew || p.power || p.tire || p.fin || p.prop || p.intake) ||
  Object.keys(p.modules ?? {}).some((m) => m !== "deploy");

/** lost: KSP modules of it that do nothing here. */
export function worthOf(part: Record<string, any>, lost: readonly string[]) {
  const missed = [...new Set(lost)].filter(
    (m) => !SMALL.test(m) && !(EXTRA.test(m) && does(part)),
  );
  const worth: Worth = !missed.length
    ? "works"
    : does(part)
      ? "partly"
      : "shape";
  return { worth, missed };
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
