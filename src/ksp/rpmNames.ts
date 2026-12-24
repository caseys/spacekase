/**
 * What RasterPropMonitor calls the numbers its instruments show, as formulas over ours (app/facts.ts). Its names are in its
 * public documentation; one that isn't here reads 0, and the converter says so.
 */
const yes = (x: string) => `if(${x}, 1, -1)`; // where it has -1 for "there is none"
const same = (names: string, to: string) =>
  Object.fromEntries(names.split(" ").map((n) => [n, to]));

const NAMES: Record<string, string> = {
  ...same("ALTITUDE", "altitude"),
  ...same("RADARALT RADARALTOCEAN", "radar"),
  ...same("ALTITUDEBOTTOM TERRAINDISTANCE", "radar"),
  TERRAINHEIGHT: "altitude - radar",
  ...same("VERTSPEED VERTSPEEDROUNDED", "climb"),
  VERTSPEEDLOG10: "if(climb < 0, -1, 1) * log(1 + abs(climb))",
  ...same("SURFSPEED EASPEED TASPEED IASPEED", "surfaceSpeed"),
  ...same("ORBTSPEED ORBITALSPEED", "orbitSpeed"),
  SPEED: "speed",
  ...same("HORZVELOCITY SURFSPEEDHORZ", "drift"),
  HORZVELOCITYFORWARD: "driftUp",
  HORZVELOCITYRIGHT: "driftRight",
  MACHNUMBER: "mach",
  GFORCE: "g",
  ...same("ACCEL EFFECTIVEACCEL", "acceleration"),
  ...same("MAXACCEL EFFECTIVEACCELMAX", "accelerationMax"),
  ACCELRIGHT: "felt.x",
  ACCELTOP: "felt.z",
  ACCELFORWARD: "felt.y",
  THRUST: "thrust / 1000",
  THRUSTMAX: "thrustMax / 1000",
  TWR: "twr",
  TWRMAX: "twrMax",
  THROTTLE: "throttle",
  ...same("THRUSTLIMIT", "1"),
  MASSWET: "mass / 1000",
  MASSDRY: "dry / 1000",
  MASSRESOURCES: "(mass - dry) / 1000",
  DELTAV: "dv",
  DELTAVSTAGE: "dvStage",
  STAGE: "stage",
  STAGEREADY: "1",
  UTSECS: "ut",
  METSECS: "met",
  TIMEOFDAYSECS: "ut % 86400",
  TIMEWARPCURRENT: "warp",
  TIMEWARPPHYSICS: "0",
  ISONKERBINTIME: "-1",
  HEADING: "heading",
  PITCH: "pitch",
  ROLL: "roll",
  LATITUDE: "latitude",
  LONGITUDE: "longitude",
  APOAPSIS: "ap",
  PERIAPSIS: "pe",
  TIMETOAPSECS: "toAp",
  TIMETOPESECS: "toPe",
  TIMETOAP: "toAp",
  ORBPERIODSECS: "period",
  INCLINATION: "inclination",
  ECCENTRICITY: "eccentricity",
  ORBITMAKESSENSE: yes("!ground"),
  // 1: the high point is next, -1: the low one
  NEXTAPSISTYPE: "if(ground, 0, if(toAp > 0 && toAp < toPe, 1, -1))",
  ORBITBODY: "body",
  SITUATION: "situation",
  BIOMENAME: "place",
  NAME: "name",
  ...same("ATMDENSITY", "density"),
  ATMPRESSURE: "pressure",
  ATMOSPHEREDEPTH: "pressure",
  DYNAMICPRESSURE: "push",
  ...same("EXTERNALTEMPERATURE AMBIENTTEMPERATURE", "outside"),
  ORBITBODYSURFACETEMP: "outside",
  ...same("PODTEMPERATURE", "20"),
  PODTEMPERATUREKELVIN: "293",
  PODMAXTEMPERATUREKELVIN: "1000",
  PODSKINTEMPERATURE: "skin - 273",
  PODSKINTEMPERATUREKELVIN: "skin",
  PODMAXSKINTEMPERATUREKELVIN: "skinMax",
  PODMAXTEMPERATURE: "727",
  HEATSHIELDTEMPERATURE: "skin - 273",
  HOTTESTENGINETEMP: "if(thrust > 0, 900 + 1100 * throttle, 293)",
  HOTTESTENGINEMAXTEMP: "2500",
  HOTTESTENGINETEMPRATIO: "if(thrust > 0, 0.36 + 0.44 * throttle, 0.12)",
  HOTTESTPARTTEMP: "skin",
  HOTTESTPARTMAXTEMP: "skinMax",
  TIMETOIMPACTSECS: "impactIn",
  ...same("SPEEDATIMPACT BESTSPEEDATIMPACT", "surfaceSpeed"),
  SLOPEANGLE: "slope",
  GEARALARM: "radar < 200 && climb < -1 && !on.gear",
  TUMBLEALARM: "0",
  SLOPEALARM: "radar < 200 && slope > 15",
  GROUNDPROXIMITYALARM: "sinking",
  ENGINEOVERHEATALARM: "0",
  PODTEMPERATUREALARM: "skin > 0.9 * skinMax",
  SAS: "on.sas",
  RCS: "on.rcs",
  GEAR: "on.gear",
  LIGHTS: "on.lights",
  BRAKES: "on.brake",
  SASMODE: "0",
  STICKPITCH: "stick.pitch",
  STICKYAW: "stick.yaw",
  STICKROLL: "stick.roll",
  STICKPITCHTRIM: "0",
  TARGETEXISTS: yes("target"),
  TARGETNAME: "target.name",
  TARGETDISTANCE: "target.distance",
  TRGTSPEED: "target.closing",
  TARGETRELATIVEVELOCITY: "target.closing",
  APPROACHSPEED: "target.closing",
  TARGETSAMEREF: yes("target"),
  TARGETCLOSESTAPPROACHTIME: "target.closestIn",
  TARGETCLOSESTAPPROACHDISTANCE: "target.closest",
  MNODEEXISTS: yes("burn"),
  MNODEDV: "burn.dv",
  MNODETIMESECS: "-burn.in",
  MNODEBURNTIMESECS: "burn.length",
  ENCOUNTEREXISTS: "0",
  ENCOUNTERBODY: "''",
  MECHJEBAVAILABLE: "-1",
  SCIENCEDATA: "0",
  RANDOM: "random",
  CONTACT: "ground",
  FLIGHTUIMODE: "0",
  COMMNETVESSELCONNECTED: "1",
  COMMNETVESSELSIGNALSTRENGTH: "1",
  ELECTRICCHARGE: "store.battery",
};
const STORES: Record<string, string> = {
  LIQUIDFUEL: "fuel",
  OXIDIZER: "oxidizer",
  SOLIDFUEL: "solid",
  XENONGAS: "xenon",
  MONOPROPELLANT: "rcs",
  ELECTRICCHARGE: "battery",
  ORE: "ore",
};
/** The formula a name of theirs stands for. undefined: there is no such thing here. */
export function nameOf(
  name: string,
  strings: readonly string[],
): string | undefined {
  if (NAMES[name]) return NAMES[name];
  if (/^-?[\d.]+$/.test(name)) return name;
  let m = /^PERSISTENT_(.+)$/.exec(name);
  if (m) return `kept.${m[1].replace(/[^\w]/g, "_")}`;
  m = /^STOREDSTRING_(\d+)$/.exec(name);
  if (m) return `'${(strings[+m[1]] ?? "").replaceAll("'", "’")}'`;
  m = /^PERIODRANDOM_\d+$/.exec(name);
  if (m) return "random";
  m = /^AGMEMO(\d)$/.exec(name);
  if (m) return `action.${m[1]}`;
  m = /^AG(\d)$/.exec(name);
  if (m) return `action.${m[1]}.on`;
  m = /^CREW(?:LOCAL)?_(\d+)_(PRESENT|FULL|FIRST|LAST|EXISTS)$/.exec(name);
  if (m)
    return /PRESENT|EXISTS/.test(m[2])
      ? `crew.${m[1]}.there`
      : `crew.${m[1]}.name`;
  m = /^LISTR_(\d+)_(NAME|VAL|MAX|PERCENT)$/.exec(name);
  if (m)
    return `list.${m[1]}.${{ NAME: "name", VAL: "now", MAX: "max", PERCENT: "share" }[m[2]]}`;
  m =
    /^SYSR_([A-Z]+?)(STAGE)?(MAX|PERCENT|DELTAINV|DELTA|DENSITY|MASS|MAXMASS)?$/.exec(
      name,
    );
  const what = m && STORES[m[1]];
  if (m && what) {
    const more = {
      MAX: ".max",
      PERCENT: ".share",
      DELTA: ".used",
      DELTAINV: ".used",
    }[m[3] ?? ""];
    if (m[3] === "DENSITY") return "1";
    const of = `store.${what}${more ?? ""}`;
    return m[3] === "DELTAINV" ? `-${of}` : of;
  }
  return m ? "0" : undefined;
}

/** What their switches do, as presses of our own (cockpitPages.ts, Act), and what says that they are on. */
export const ACTIONS: Record<string, { act: string; is?: string }> = {
  gear: { act: "gear", is: "on.gear" },
  lights: { act: "lights", is: "on.lights" },
  brakes: { act: "brake", is: "on.brake" },
  sas: { act: "sas", is: "on.sas" },
  rcs: { act: "rcs", is: "on.rcs" },
  stage: { act: "stage" },
  ...Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [
      `custom${String(i + 1).padStart(2, "0")}`,
      { act: `button:${(i + 1) % 10}`, is: `action.${(i + 1) % 10}.on` },
    ]),
  ),
  ...Object.fromEntries(
    Object.entries({
      StabilityAssist: "stability",
      Prograde: "prograde",
      Retrograde: "retrograde",
      Normal: "normal",
      AntiNormal: "antinormal",
      RadialIn: "radialin",
      RadialOut: "radialout",
      Target: "body",
      Maneuver: "maneuver",
    }).map(([n, m]) => [
      `ButtonSASMode${n}`,
      { act: `sas:${m}`, is: `lit.sas:${m}` },
    ]),
  ),
  ButtonSpeedMode: { act: "speed", is: "surface" },
  ButtonCancelWarp: { act: "warp1" },
  ButtonIncreaseWarpLevel: { act: "faster" },
  ButtonDecreaseWarpLevel: { act: "slower" },
  ButtonWarpToNextEvent: { act: "warpBurn" },
  DeployParachutes: { act: "chutes", is: "lit.chutes" },
  SetDeploySolarPanels: { act: "panels", is: "lit.panels" },
  SetAntennasDeployed: { act: "antennas", is: "lit.antennas" },
  ButtonNodeExecute: { act: "auto", is: "burn.auto" },
  ButtonNode: { act: "sas:maneuver", is: "lit.sas:maneuver" },
  ButtonLandingGuidance: { act: "sink", is: "landing" },
  ButtonDockingGuidance: { act: "dock", is: "docking" },
};
/** What a plugin of theirs tells an instrument, where ours has the same. */
export const TOLD: Record<string, string> = {
  GetWheelBrakes: "on.brake",
};
