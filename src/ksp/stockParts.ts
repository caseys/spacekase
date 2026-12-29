import { fitFor } from "./fit.ts";

/** Ours for KSP's engines whose push is nearer to these than to an older one of ours, by ratio. */
const UPPER_120 = "eng.v120";
const PAD_420 = "eng.k420";
const PAD_1600 = "eng.k1600";

/**
 * KSP's own parts can't be shipped here (the art is Squad's), so a .craft that uses them gets the nearest part of ours: the
 * same job, one size up: its 0.625, 1.25, 1.875, 2.5, 3.75 and 5 m are our XM, S, M, L, H and XL, so that its capsules for one
 * and for three are ours (1.8 and 3.7 m). Its 7.5 m stays at our widest.
 * Names are KSP's internal part names; a file may write a dot for an underscore, so they are matched by letters and digits only.
 * Only pairs that are sure are here. A part not in this list is missing, and says so.
 * A tank or booster goes to ours of the same propellant at its width after the size rule (fit.ts), the nearest in fuel; where
 * that is far off, to one scaled to the width ("*1.5"). An engine goes by thrust among ours of its width or a little under
 * (KSP's figures from memory). With KSP's own parts converted (Mods, "Folder") those are used instead, from their own figures.
 */
const PAIRS: [string[], string][] = [
  // Command pods and probe cores
  [["mk1pod", "mk1pod.v2"], "pod.capsule"],
  [["mk1-3pod"], "pod.capsule3"],
  [["landerCabinSmall"], "pod.capsule"],
  [["crewCabin"], "hab.L"],
  [["Large.Crewed.Lab"], "lab.L"],
  [
    [
      "probeCoreOcto",
      "probeCoreOcto.v2",
      "probeCoreOcto2.v2",
      "probeCoreCube",
      "probeCoreSphere",
      "probeCoreSphere.v2",
      "probeCoreHex",
      "probeCoreHex.v2",
    ],
    "pod.probeXM",
  ],
  [["probeStackLarge", "HECS2.ProbeCore"], "pod.probe"],
  // Tanks
  [["miniFuelTank"], "tank.kXM2"],
  [["Size1p5_Tank_05"], "tank.kM8"],
  [["fuelTank.long"], "tank.k6"],
  [["Rockomax32.BW"], "tank.kL4"],
  [["Rockomax16.BW", "Rockomax8BW"], "tank.kL2"],
  [["Rockomax64.BW"], "tank.kL8"],
  [["Size3SmallTank"], "tank.kL2*1.311"],
  [["Size3MediumTank"], "tank.kL4*1.311"],
  [["Size3LargeTank"], "tank.kH10"],
  [["Size4.Tank.01", "Size4.Tank.02"], "tank.kL2*1.622"],
  [["Size4.Tank.03"], "tank.kL4*1.622"],
  [["Size4.Tank.04"], "tank.kXL12"],
  [["RCSFuelTank"], "mono.S"],
  [["Size1p5_Monoprop"], "mono.M"],
  [["RCSTank1-2"], "mono.L"],
  [["rcsTankMini"], "mono.XM"],
  [["radialRCSTank", "rcsTankRadialLong"], "mono.side"],
  // Engines
  [["microEngine", "microEngine.v2"], "eng.ruth"],
  [["liquidEngine1-2", "liquidEngineMainsail.v2"], "eng.twin"],
  [["engineLargeSkipper", "engineLargeSkipper.v2"], PAD_1600],
  [["liquidEngine2-2", "liquidEngine2-2.v2"], "eng.kvacS"],
  [["LiquidEngineRE-J10"], "eng.kvac"],
  [["solidBooster.sm", "solidBooster.sm.v2"], "srb.48*1.5"],
  [["solidBooster1-1"], "srb.S"],
  [["Shrimp", "Mite"], "srb.24"],
  [["MassiveBooster"], "srb.M"],
  // KIS's containers (names match with . or _): our lockers and storage sections, one size up; what they held is read as for any locker
  [
    ["KIS.Container1", "SEP_Box", "SEP_StorageShort", "KAS.RTS1"],
    "locker.side.S",
  ],
  [["SEP_StorageLong"], "locker.side.L"],
  [["KIS.Container4", "KIS.Container6"], "store.S"],
  [["KIS.Container8"], "store.M"],
  [
    ["KIS.Container2", "KIS.Container3", "KIS.Container5", "KIS.Container7"],
    "store.L",
  ],
  // Decouplers, parachutes, legs
  [
    ["Decoupler.0", "Separator.0", "stackDecouplerMini", "stackSeparatorMini"],
    "dec.XM",
  ],
  [["Decoupler.1", "Separator.1", "stackDecoupler", "stackSeparator"], "dec.S"],
  [["Decoupler_1p5", "Separator_1p5"], "dec.M"],
  [["Decoupler.2", "Separator.2", "stackSeparatorBig"], "dec.L"],
  [["Decoupler.3", "Separator.3"], "dec.H"],
  [["Decoupler.4", "Separator.4"], "dec.XL"],
  // Adapters: ours is the one with the small end where KSP's has it (these two are small end up)
  [
    ["adapterSmallMiniShort", "adapterSmallMiniTall", "noseConeAdapter"],
    "adapt.XMS",
  ],
  [["Size3To2Adapter", "Size3To2Adapter.v2"], "adapt.LH"],
  [["radialDecoupler", "radialDecoupler1-2", "radialDecoupler2"], "dec.radial"],
  [["parachuteLarge"], "chute.heavy"],
  [["parachuteSingle", "parachuteDrogue"], "chute.stack"],
  [["radialDrogue"], "chute.drogue"],
  [["parachuteRadial"], "chute.side"],
  [["landingLeg1", "landingLeg1-2", "miniLandingLeg"], "leg.fixed"],
  // Power
  [
    [
      "solarPanels1",
      "solarPanels2",
      "solarPanels3",
      "solarPanels4",
      "solarPanels5",
      "solarPanels6",
      "solarPanelOX10C",
      "solarPanelOX10L",
      "solarPanelSP10C",
      "solarPanelSP10L",
    ],
    "solar.panel",
  ],
  [["largeSolarPanel"], "solar.wing"],
  [["batteryPack", "ksp.r.largeBatteryPack"], "bat.side"],
  [["batteryBankMini"], "bat.XM"],
  [["rtg"], "gen.rtg"],
  [["FuelCell", "FuelCellArray"], "gen.cell"],
  [["radPanelSm", "radPanelEdge", "foldingRadSmall", "foldingRadMed"], "rad.S"],
  [["radPanelLg", "foldingRadLarge"], "rad.L"],
  // Steering, docking, heat, shape
  [["RCSBlock", "RCSBlock.v2", "RCSblock_01_small"], "rcs.quad"],
  [["linearRcs", "RCSLinearSmall", "vernierEngine"], "rcs.single"],
  [["dockingPort1", "dockingPort2", "dockingPort3"], "dock.XM"],
  [["dockingPortLarge"], "dock.M"],

  [["HeatShield0"], "shield.XM"],
  [["HeatShield1"], "shield.S"],
  [["HeatShield1p5"], "shield.M"],
  [["HeatShield2"], "shield.L"],
  [["HeatShield3"], "shield.H"],
  [["fairingSize1"], "fair.S"],
  [["fairingSize1p5"], "fair.M"],
  [["fairingSize2"], "fair.L"],
  [["fairingSize3"], "fair.H"],
  [["fairingSize4"], "fair.XL"],
  [["basicFin", "R8winglet", "winglet"], "fin.delta"],
  [["delta.small", "tailfin", "winglet3"], "fin.swept"],
  [["airbrake1"], "airbrake"],
  [["CanardController", "AdvancedCanard"], "fin.steer"],
  [
    ["noseCone", "standardNoseCone", "pointyNoseConeA", "pointyNoseConeB"],
    "nose.S",
  ],
  [["avionicsNoseCone"], "nose.S"],
  [["Size_1_5_Cone"], "nose.M"],
  [["rocketNoseCone", "rocketNoseCone.v2", "rocketNoseCone.v3"], "nose.L"],
  [["rocketNoseConeSize3"], "nose.H"],
  [["rocketNoseConeSize4"], "nose.XL"],
  [["seatExternalCmd"], "seat.side"], // it straps on to a hull's side
  [["navLight1"], "light.nav.white"],
  [["stripLight1"], "light.strip"],
  [["spotLight1", "spotLight2", "spotLight3"], "light.landing"],
  [["longAntenna", "SurfAntenna"], "comms.whip"],
  [
    [
      "HighGainAntenna5",
      "HighGainAntenna5.v2",
      "mediumDishAntenna",
      "RelayAntenna5",
      "RelayAntenna50",
    ],
    "comms.dish",
  ],
  [["commDish", "RelayAntenna100"], "comms.dish-big"],
  [["sasModule"], "rw.XM"],
  [["advSasModule"], "rw.S"],
  [["asasmodule1-2"], "cmg.L"],
  // Science: the nearest of ours by what it measures
  [["sensorThermometer", "sensorBarometer", "sensorAtmosphere"], "sci.weather"],
  [["sensorAccelerometer"], "sci.listener"],
  [["sensorGravimeter", "Magnetometer"], "sci.boom"],
  [["ScienceBox"], "sci.box"],
  [["GooExperiment"], "sci.bottle"],
  // ISRU
  [["RadialOreTank"], "isru.ore-side"],
  [["OrbitalScanner", "SurveyScanner"], "isru.scanner"],
  [["trussPiece3x"], "truss.M"],
  // As older versions of KSP called them
  [["decoupler1-2"], "dec.L"],
  [["fuelTank1-2"], "tank.kL8"],
  [["fuelTank2-2", "fuelTank4-2"], "tank.kL4"],
  [["Mark1-2Pod"], "pod.capsule3"],
  [["probeCoreOcto2"], "pod.probeXM"],
  // These are only near: what holds a ship together matters more than what it was. (A fuel adapter is a tank as wide as its narrow end.)
  [["Mk2Pod", "kv1Pod", "kv2Pod", "kv3Pod"], "pod.capsule"],
  [["mk3Cockpit.Shuttle"], "cockpit.shuttle"],
  [["roverBody", "roverBody.v2"], "pod.probe"],
  [["MpoProbe", "MtmStage"], "pod.probeM"],
  [["mk3CrewCabin"], "hab.L"],
  [
    [
      "toroidalFuelTank",
      "externalTankToroid",
      "externalTankCapsule",
      "externalTankRound",
    ],
    "tank.kXS1", // small: a few hundred kilos of fuel at most
  ],
  [["Size1p5.Size1.Adapter.01"], "tank.k2"],
  [["mk3FuselageLFO.25", "mk3FuselageLF.25"], "tank.kL4"],
  [
    [
      "mk3FuselageLFO.100",
      "mk3FuselageLFO.50",
      "mk3FuselageLF.100",
      "mk3FuselageLF.50",
      "adapterSize3-Mk3",
      "Size3.Size4.Adapter.01",
    ],
    "tank.kH10",
  ],
  [["mk3FuselageMONO"], "mono.L"],
  [["monopropMiniSphere"], "mono.XM"],
  [["xenonTank", "xenonTankRadial"], "tank.xe.M"],
  [["xenonTankLarge"], "tank.xe.M"],
  [["Size1p5.Size0.Adapter.01", "Size1p5.Size1.Adapter.02"], "adapt.SM"],
  [["largeAdapter", "largeAdapter2"], "adapt.SL"],
  [["adapterMk3-Size2", "adapterMk3-Size2Slant"], "fuse.adapt.L"], // the shuttle hull to a round stack
  [["adapterMk3-Mk2"], "fuse.adapt.LS"],
  [["mk3CargoBayL", "mk3CargoBayM", "mk3CargoBayS"], "fuse.bay.L"],
  [["trussAdapter", "Size1to0ServiceModule"], "adapt.XMS"],
  [["ionEngine"], "eng.ion"],
  [["LiquidEngineRK-7"], "eng.k1"],
  [["LiquidEngineRV-1"], UPPER_120],
  [["Size2LFB", "Size2LFB.v2"], "eng.k9"],
  [["Clydesdale", "Thoroughbred"], "srb.L"],
  [["Pollux"], "srb.40"],
  [["turboFanSize2"], "jet.after.S"],
  // Engine plates: ours, with as many engines as the file has on it (plateCount, craftFile.ts)
  [["EnginePlate5"], "plate.S"],
  [["EnginePlate1p5"], "plate.M"],
  [["EnginePlate2"], "plate.L"],
  [["EnginePlate3"], "plate.H"],
  [["EnginePlate4"], "plate.XL"],
  [["Size1p5.Strut.Decoupler"], "dec.M"],
  [["smallHardpoint", "structuralPylon"], "dec.radial"],
  [["mk2DockingPort", "InflatableAirlock"], "dock.XM"],
  [["GrapplingDevice"], "claw.S"],
  [["smallClaw", "SMX.Radialklaw"], "claw.XM"],
  [["dockingPortLateral"], "dock.inline"],
  [["LgRadialSolarPanel"], "solar.panel"],
  [["HighGainAntenna"], "comms.dish"],
  [["spotLight1.v2", "spotLight2.v2"], "light.landing"],
  [["domeLight1"], "light.flood"],
  [["cargoContainer", "science.module"], "store.S"],
  [["CargoStorageUnit"], "store.L"],
  [["ConformalStorageUnit", "smallCargoContainer"], "locker.side.S"],
  [["noseconeTiny", "noseconeVS"], "nose.XM"],
  [["LaunchEscapeSystem"], "nose.S"],
  [["InflatableHeatShield"], "shield.L"],
  [["SurfaceScanner"], "isru.scanner"],
  [["ISRU"], "isru.processor-big"],
  [["MiniISRU"], "isru.processor-small"],
  [["RadialDrill", "MiniDrill"], "isru.processor-small"],
  [["LargeTank"], "isru.ore-L"],
  [["SmallTank"], "isru.ore-S"],
  [["strutCube", "strutOcto"], "cube.XS"],
  [["trussPiece1x"], "girder.XS"],
  [["structuralIBeam1"], "beam.S"],
  [["structuralIBeam3"], "beam.M"],
  [["structuralIBeam2"], "beam.L"],
  [["Panel0", "Triangle0", "EquiTriangle0"], "panel.XM"],
  [["structuralPanel1", "Panel1", "Triangle1", "EquiTriangle1"], "panel.S"],
  [["Panel1p5", "Triangle1p5", "EquiTriangle1p5"], "panel.M"],
  [["structuralPanel2", "Panel2", "Triangle2", "EquiTriangle2"], "panel.L"],
  [["structuralMiniNode", "stackPoint1"], "hub.XS"],
  [["stationHub"], "hub.S"],
  [["stackBiCoupler", "stackBiCoupler.v2"], "couple.S2"],
  [["stackTriCoupler", "stackTriCoupler.v2"], "couple.S3"],
  [["stackQuadCoupler"], "couple.S4"],
  [["adapterLargeSmallBi"], "couple.L2"],
  [["adapterLargeSmallTri"], "couple.L3"],
  [["adapterLargeSmallQuad"], "couple.L4"],
  [["adapterEngines"], "fuse.mount.L"],
  [["mk3CargoRamp"], "fuse.ramp.L"],
  [["Size4.EngineAdapter.01"], "plate.XL"],
  [["ServiceBay.125", "ServiceBay.125.v2", "Tube1"], "bay.S"],
  [["ServiceModule18", "Tube1p5"], "bay.M"],
  [
    ["ServiceBay.250", "ServiceBay.250.v2", "ServiceModule25", "Tube2"],
    "bay.L",
  ],
  [["Tube3", "Tube4"], "bay.H"],

  [["ladder1"], "ladder.fixed"],
  [["telescopicLadder", "telescopicLadderBay"], "ladder.telescopic"],
  [["roverWheel1"], "wheel.rover"],
  [["roverWheelM1-F", "SMX.DeployableWheel"], "wheel.fold"],
  [["roverWheel2"], "wheel.small"],
  [["wheelMed"], "wheel.medium"],
  [["roverWheel3"], "wheel.large"],
  [["fuelTank", "fuelTankSmall", "fuelTankSmallFlat"], "tank.k2"],
  [["Size1p5_Tank_01", "Size1p5_Tank_02", "Size1p5_Tank_03"], "tank.kL2*0.649"],
  [["Size1p5_Tank_04"], "tank.kM4"],
  [["mk2LanderCabin", "mk2LanderCabin.v2"], "pod.duo"],
  [["MEMLander"], "pod.capsule3"],
  [["cupola"], "pod.capsule"],
  [
    ["liquidEngine", "liquidEngine.v2", "liquidEngine2", "liquidEngine2.v2"],
    "eng.k1",
  ],
  [["toroidalAerospike"], PAD_420],
  [["nuclearEngine"], "eng.nerva2"],
  [["Size3EngineCluster"], "eng.nk4"],
  [["batteryBank"], "bat.S"],
  [["batteryBankLarge"], "bat.L"],
  [["adapterSize2-Size1", "adapterSize2-Size1Slant"], "tank.k2"],
  [["Size1p5.Size2.Adapter.01"], "tank.kM4"],
  [
    [
      "smallRadialEngine",
      "smallRadialEngine.v2",
      "radialEngineMini",
      "radialEngineMini.v2",
    ],
    "eng.ruth",
  ],
  [["omsEngine"], "eng.lmde"],
  [["radialLiquidEngine1-2"], PAD_420],
  [["liquidEngine3", "liquidEngine3.v2"], "eng.e9"],
  [["SSME"], "eng.m4"],
  [["LiquidEngineRE-I2", "LiquidEngineLV-TX87"], "eng.rs27"],
  [["LiquidEngineLV-T91"], PAD_420],
  [["Size3AdvancedEngine"], "eng.nk4"],
  [["LiquidEngineKE-1"], "eng.twin"],
  [["liquidEngineMini", "liquidEngineMini.v2"], UPPER_120],
  [["solidBooster", "solidBooster.v2"], "srb.S"],
  [["probeStackSmall"], "pod.probe"],
  // Its flat Mk2 hull: our small spaceplane's, on any ship (a rover's wheels go on its flat sides). Its LiquidFuel is our jet fuel, with oxidizer our kerolox.
  [["mk2Cockpit.Standard", "mk2Cockpit.Inline"], "cockpit.shuttle.S"],
  [["mk2CrewCabin"], "fuse.crew.S"],
  [["mk2DroneCore"], "fuse.probe.S"],
  [["mk2FuselageShortLiquid"], "fuse.fuel.S"],
  [["mk2FuselageShortLFO"], "fuse.fuel.S@holds=kerolox"],
  [["mk2FuselageShortMono"], "fuse.mono.S"],
  [["mk2Fuselage"], "fuse.fuel.long.S"],
  [["mk2FuselageLongLFO"], "fuse.fuel.long.S@holds=kerolox"],
  [["mk2CargoBayS"], "fuse.bay.S"],
  [["mk2CargoBayL"], "fuse.bay.S@length=L"],
  [["mk2SpacePlaneAdapter", "mk2.1m.AdapterLong"], "fuse.adapt.S"],
  [["adapterSize2-Mk2"], "fuse.adapt.S@end=L"],
  [["mk2.1m.Bicoupler"], "fuse.twin.S"],
];
/**
 * What KSP's own liquid engines push in space, kN, and how wide they stack there, m (0: on the side), from memory. A ship
 * brought in is held to it where ours in their place is stronger (craftFile.ts).
 */
const PUSH: [string[], number, number][] = [
  [["microEngine", "microEngine.v2"], 2, 0.625],
  [["radialEngineMini", "radialEngineMini.v2"], 2, 0],
  [["smallRadialEngine", "smallRadialEngine.v2"], 16, 0],
  [["radialLiquidEngine1-2"], 120, 0],
  [["omsEngine"], 20, 0],
  [["LiquidEngineRV-1"], 32, 0],
  [["liquidEngineMini", "liquidEngineMini.v2"], 20, 0.625],
  [["liquidEngine", "liquidEngine.v2"], 240, 1.25],
  [["liquidEngine2", "liquidEngine2.v2"], 215, 1.25],
  [["toroidalAerospike"], 180, 1.25],
  [["liquidEngine3", "liquidEngine3.v2"], 60, 1.25],
  [["LiquidEngineLV-T91"], 125, 1.25],
  [["nuclearEngine"], 60, 1.25],
  [["SSME"], 1000, 1.25],
  [["LiquidEngineLV-TX87"], 400, 1.875],
  [["liquidEngine2-2", "liquidEngine2-2.v2"], 250, 2.5],
  [["LiquidEngineRE-J10"], 375, 2.5],
  [["LiquidEngineRE-I2"], 300, 2.5],
  [["LiquidEngineKE-1"], 1350, 2.5],
  [["engineLargeSkipper", "engineLargeSkipper.v2"], 650, 2.5],
  [["liquidEngine1-2", "liquidEngineMainsail.v2"], 1500, 2.5],
  [["Size2LFB", "Size2LFB.v2"], 2000, 2.5],
  [["Size3AdvancedEngine"], 2000, 3.75],
  [["Size3EngineCluster"], 4000, 3.75],
];
/** What one of KSP's (squashed) would push here, N, after the size rule; undefined if it isn't known. */
export function stockPush(key: string): number | undefined {
  const at = PUSH.find(([names]) => names.some((n) => squash(n) === key));
  return at && at[1] * 1000 * fitFor(at[2]) ** 3;
}
/** What stands in for a wing or a control surface on a ship that isn't a plane. */
const ROCKET_FINS = { wing: "fin.swept", ctrl: "fin.steer" };
/** Points called otherwise on these parts than on ours: KSP's flat panels have their "top" at an edge, and its tubes theirs inside. */
const PLATE = /^(equi)?triangle\d|^panel\d/;
const POINTS: [RegExp, Record<string, string>][] = [
  // Its "bottom" looks up.
  [/^mtmstage$/, { top: "bottom", bottom: "top" }],
  // Left and right change over with the x axis (poses.ts), and front and back lie the other way.
  [
    /^(stationhub|structuralmininode)$/,
    { left: "right", right: "left", front: "back", back: "front" },
  ],
  [
    PLATE,
    {
      top: "front",
      topleft: "front",
      topright: "front",
      bottom: "rear",
      bottomleft: "rear",
      bottomright: "rear",
      left: "left",
      lefttop: "left",
      leftbottom: "left",
      right: "right",
      righttop: "right",
      rightbottom: "right",
      back: "top",
      front: "bottom",
    },
  ],
  [
    /^tube\d/,
    { top1: "top2", bottom1: "bottom2", top2: "top", bottom2: "bottom" },
  ],
];
/** What ours calls a point of KSP's part (squashed). */
export const pointOf = (part: string, point: string): string => {
  // An engine plate's points are N<count>_<which>: ours are engine1…n, as many as it was set to.
  const mount = part.startsWith("engineplate") && /^n\d+_(\d+)$/i.exec(point);
  if (mount) return `engine${mount[1]}`;
  const called = POINTS.find(([re]) => re.test(part))?.[1];
  return called && Object.hasOwn(called, point)
    ? called[point]
    : point.replace(/^(bottom|top)0+(?=\d)/, "$1");
};
/** Plates that make boxes and floors, edge to edge at any angle: they lie in their own axes as ours do. */
export const plates = (...parts: string[]) =>
  parts.every((k) => PLATE.test(squash(k)));
/** Letters and digits only, lower case: "mk1pod.v2" and "mk1pod_v2" are the same name. */
export const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** KSP part name (squashed) to the id of ours. */
export const STOCK_PARTS = new Map<string, string>(
  PAIRS.flatMap(([names, id]) =>
    names.map((n) => [squash(n), id] as [string, string]),
  ),
);
/** These are ours even when KSP's own are here: its fairings are drawn by its code, and converted they are only the ring. */
export const OURS_FIRST = /^fairingsize\d/;
/** KSP parts a ship does without here: the pad holds it, its stages don't bend, fuel goes through decouplers (fuelLines.ts), any pod runs its joints, and flags are paint. */
export const NOT_NEEDED = new Set(
  [
    "launchClamp1",
    "fuelLine",
    "controller1000",
    "sepMotor1",
    "flagPartFlat",
    "flagPartSize0",
    "flagPartSize1",
    "flagPartSize1p5",
    "flagPartSize2",
    "flagPartSize3",
    "flagPartSize4",
    // KAS's joints, struts, cables, winches, hooks and pipe sockets, and KIS's tools: none needed here (struts may come
    // later). KAS's pipe socket is a small locker with a hose of ours in it (below, and kasHose.ts).
    "KAS.JS1",
    "KAS.PortPylon",
    "KAS.PortPylonPwr",
    "KAS.TJ1",
    "KAS.TJ2",
    "KAS.TB60",
    "KAS.W1",
    "KAS.W2",
    "KAS.GrapplingHook",
    "KAS.Harpoon",
    "KAS.CH1",
    "KAS.PCB1",
    "KIS.ContainerMount1",
    "KIS.bomb1",
    "KIS.concreteBase1",
    "KIS.electricScrewdriver",
    "KIS.evapropellant",
    "KIS.guide",
    "KIS.wrench",
    // Boxes that only carry a program: ships here have an autopilot and all their figures without one.
    "mumech.MJ2.AR202",
    "mumech.MJ2.AR202.features",
    "Engineer7500",
    "EngineerChip",
  ].map(squash),
);

/**
 * Only for a plane (a ship from the SPH with wings): its wings, tails, jets, intakes, cockpits, fuselages and gear, by job and size.
 * Wings and control surfaces are put where they hang and sized from the area of the wing they make together, so the id here is only the default.
 */
export const PLANE_PARTS = new Map<string, string>(
  (
    [
      [["Mark1Cockpit", "Mark2Cockpit"], "cockpit.closed.S"],
      [
        ["MK1Fuselage", "MK1IntakeFuselage", "radialEngineBody", "nacelleBody"],
        "fuse.tank.S",
      ],
      [["miniFuselage"], "fuse.tank.S*0.667"],
      [["Mk1FuselageStructural"], "fuse.tank.S"],
      [["MK1CrewCabin"], "cabin.S"],
      [["airplaneTail"], "fuse.tail.S"],
      [["airplaneTailB"], "fuse.tail.up.S"],
      [["JetEngine", "turboFanEngine", "miniJetEngine"], "jet.small.S"],
      [["turboJet"], "jet.after.S"],
      [["RAPIER"], "jet.rocket.S"],
      [["shockConeIntake", "CircularIntake"], "intake.nose.S"],
      [
        ["ramAirIntake", "miniIntake", "IntakeRadialLong", "airScoop"],
        "intake.side",
      ],
      [["SmallGearBay", "GearSmall", "GearFixed"], "gear.main.S"],
      [["GearFree"], "gear.nose.L"],
      [["GearMedium"], "gear.main.M"],
      [["GearLarge"], "gear.main.H"],
      [["airlinerTailFin"], "tail.fin.L"],
      [["wingShuttleRudder"], "tail.fin.L"],
    ] as [string[], string][]
  ).flatMap(([names, id]) =>
    names.map((n) => [squash(n), id] as [string, string]),
  ),
);
/**
 * Lifting wings: the shape of ours that suits, and KSP's own area, square metres (these figures were allowed, 2026-12-24):
 * of its outline where we have measured it, else what its lift figure stands for (3.52 m² to 1).
 * plan: its outline where we have measured it (allowed too): chord at the root and tip, span, how far back the tip's leading edge is, m.
 */
export const WINGS = new Map<
  string,
  {
    shape: "delta" | "straight" | "swept";
    area: number;
    plan?: [root: number, tip: number, span: number, sweep: number];
  }
>(
  (
    [
      ["deltaWing", "delta", 7.9, [4, 0.4, 3.6, 3.6]],
      ["wingStrake", "delta", 1.8],
      ["wingShuttleDelta", "delta", 14.8, [5.8, 0.3, 4.8, 5.4]],
      ["wingShuttleStrake", "delta", 3.5],
      ["structuralWing", "straight", 3.5],
      ["structuralWing2", "straight", 3.5],
      ["structuralWing3", "straight", 1.8],
      ["structuralWing4", "straight", 0.9],
      ["wingConnector", "straight", 7],
      ["wingConnector2", "straight", 7],
      ["wingConnector3", "straight", 3.5],
      ["wingConnector4", "straight", 1.8],
      ["wingConnector5", "straight", 1.8],
      ["airlinerMainWing", "swept", 46.7, [7.6, 1, 10.8, 6.5]],
      ["sweptWing", "swept", 4.8],
      ["sweptWing1", "swept", 4],
      ["sweptWing2", "swept", 11.4, [4, 2.2, 3.7, 1.8]],
    ] as [
      string,
      "delta" | "straight" | "swept",
      number,
      [number, number, number, number]?,
    ][]
  ).map(([n, shape, area, plan]) => [squash(n), { shape, area, plan }]),
);
/**
 * Control surfaces (elevons, flaps, rudders): KSP's own area, square metres, as for WINGS, and length along the wing, m (allowed
 * too, 2026-12-24): as measured, else from its area and how far its lift is behind its hinge.
 */
export const CTRLS = new Map<string, { area: number; long: number }>(
  (
    [
      ["elevon2", 1.1, 1.4],
      ["elevon3", 1.5, 1.8],
      ["elevon5", 1.4, 1.9],
      ["smallCtrlSrf", 0.6, 0.8],
      ["StandardCtrlSrf", 0.9, 1.8],
      ["airlinerCtrlSrf", 3, 3.5],
      ["wingShuttleElevon1", 2.2, 1.9],
      ["wingShuttleElevon2", 4.1, 5.4],
    ] as [string, number, number][]
  ).map(([n, area, long]) => [squash(n), { area, long }]),
);
/** Tail fins, canards and winglets: KSP's own area, square metres, as for WINGS. */
export const FINS = new Map<string, number>(
  (
    [
      ["airlinerTailFin", 11.6],
      ["wingShuttleRudder", 16.1],
      ["tailfin", 2.4],
      ["CanardController", 2.3],
      ["AdvancedCanard", 1.4],
      ["R8winglet", 1.8],
      ["winglet3", 2.4],
      ["winglet", 1.3],
      ["delta.small", 1.8],
      ["basicFin", 0.5],
    ] as [string, number][]
  ).map(([n, a]) => [squash(n), a]),
);
/** Fins and winglets of KSP: where they hang on a wing they are part of it. */
export const WINGLETS = new Set(
  [
    "basicFin",
    "R8winglet",
    "winglet",
    "winglet3",
    "delta.small",
    "CanardController",
    "AdvancedCanard",
  ].map(squash),
);
/** Fuselages of KSP with an intake built in: ours is a tank, with a pair of side intakes on it. */
export const INTAKE_BODIES = new Set(["MK1IntakeFuselage"].map(squash));
/** Intakes that hang on the side: where they stood matters, but not which way they point. */
export const SIDE_INTAKES = new Set(
  ["ramAirIntake", "miniIntake", "IntakeRadialLong", "airScoop"].map(squash),
);
/** What takes the place of one of KSP's parts (squashed); wing: what it is as one, on a plane. */
export const oursFor = (
  key: string,
  wing?: { k: string; shape?: string },
): string | undefined =>
  STOCK_PARTS.get(key) ??
  (wing?.k === "wing"
    ? `wing.${wing.shape}.S`
    : wing?.k === "ctrl"
      ? "tail.plane.S"
      : (PLANE_PARTS.get(key) ??
        (WINGS.has(key)
          ? ROCKET_FINS.wing
          : CTRLS.has(key)
            ? ROCKET_FINS.ctrl
            : undefined)));

/** The model files of KSP's own that a mod's part may still use (the name a MODEL ends in, or its folder's), and the part of ours that takes their place, or KSP's part of that model where we have one for it. */
const MODEL_PARTS = new Map<string, string>(
  (
    [
      ["AeroSpike", PAD_420],
      ["RE-I2", "eng.rs27"],
      ["turboRamJet", "jet.after.S"],
      ["turboFanSize1", "jet.small.S"],
      ["smallJet", "miniJetEngine"],
      ["probeRoverBody_v2", "pod.probeXM"],
      ["hecs2", "HECS2.ProbeCore"],
      ["Size1_5_Decoupler", "dec.M"],
      ["decouplerRadialHDM", "radialDecoupler"],
      ["commsDish16", "comms.dish"],
      ["shuttleDeltaWing", "wing.delta.L"],
      ["shuttleStrake", "wing.delta.S"],
      ["elevon4", "fin.steer"],
      ["airbrake", "airbrake1"],
      ["structuralHollow", "Mk1FuselageStructural"],
      ["nacelle1", "nacelleBody"],
      ["nacelle2", "radialEngineBody"],
      ["fuselage", "MK1Fuselage"],
      ["intakeFuselage", "MK1IntakeFuselage"],
      ["radialIntake", "airScoop"],
      ["tinyCone", "noseconeTiny"],
      ["fuselageShortLiquid", "mk2FuselageShortLiquid"],
      ["fuselageShortLFO", "mk2FuselageShortLFO"],
      ["fuselageShortMono", "mk2FuselageShortMono"],
      ["fuselageLongLiquid", "mk2Fuselage"],
      ["fuselageLongLFO", "mk2FuselageLongLFO"],
      ["LF_25", "mk3FuselageLF.25"],
      ["LF_50", "mk3FuselageLF.50"],
      ["LF_100", "mk3FuselageLF.100"],
      ["Size3-Mk3", "adapterSize3-Mk3"],
      ["RCSTankRadial", "radialRCSTank"],
      ["radialTank_Capsule", "externalTankCapsule"],
      ["radialTank_Round", "externalTankRound"],
      ["Size1Tank_02", "fuelTankSmall"],
      ["Size1Tank_03", "fuelTank"],
      ["Rockomax16", "Rockomax16.BW"],
      ["LqdEnginePoodle_v2", "liquidEngine2-2"],
      ["liquidEnginePoodle", "liquidEngine2-2"],
      ["liquidEngineLV-N", "nuclearEngine"],
      ["liquidEngineLV-909", "liquidEngine3"],
      ["TerrierV2", "liquidEngine3"],
      ["Ant", "microEngine"],
      ["Spider", "radialEngineMini"],
      ["SparkV2", "liquidEngineMini"],
      ["liquidEngine48-7S", "liquidEngineMini"],
      ["SRB_RT5", "solidBooster.sm"],
      ["SRB5", "solidBooster.sm"],
      ["SRB10", "solidBooster"],
      ["solidBoosterRT-10", "solidBooster"],
      ["MassiveSRB", "MassiveBooster"],
      ["VernorEngine", "vernierEngine"],
      ["RCSBlockRV-105", "RCSBlock"],
      ["RCSBlock105", "RCSBlock"],
      ["z-100Battery", "batteryPack"],
      ["z-400Battery", "ksp.r.largeBatteryPack"],
      ["z-1kBattery", "batteryBank"],
      ["1x6SolarPanels", "solarPanels4"],
      ["1x6ShroudSolarPanels", "solarPanels2"],
      ["mk2LanderCan", "mk2LanderCabin"],
      ["externalCommandSeat", "seatExternalCmd"],
      ["probeStackSphere_v2", "probeCoreSphere"],
      ["hitchhikerStorageContainer", "crewCabin"],
      ["roverWheelTR-2L", "wheelMed"],
      ["roverWheelM1", "roverWheel1"],
      ["GearExtraLarge", "GearLarge"],
      ["parachuteMk1", "parachuteSingle"],
      ["parachuteMk12-R", "radialDrogue"],
      ["dockingPortSr", "dockingPortLarge"],
      ["dockingPortShielded", "dock.shielded"],
      ["spotLightMk1", "spotLight1"],
      ["trussGirderAdapter", "trussAdapter"],
      ["strutCubicOcto", "strutCube"],
      ["adapterSmallMiniTall_v2", "adapterSmallMiniTall"],
      ["adapterSmallMiniShort_v2", "adapterSmallMiniShort"],
      ["science_module_small", "science.module"],
    ] as [string, string][]
  ).map(([n, id]) => [squash(n), id]),
);
/** Of ours, what stands in for a part whose models (as a MODEL names them) are KSP's own: the first that has one. */
export const forModels = (models: readonly string[]): string | undefined => {
  for (const m of models) {
    // (a file called model is named by its folder)
    const at = m.split(/[\\/]/);
    for (const name of [at.at(-1)!, at.at(-2) ?? ""]) {
      const as = MODEL_PARTS.get(squash(name));
      const k = squash(as ?? name);
      const id = STOCK_PARTS.get(k) ?? PLANE_PARTS.get(k) ?? as;
      if (id) return id;
    }
  }
};

/** The two-seat can's shape, as the file chose it: its lander or its rover cab. Says so when the file names neither. */
export function duoShape(
  key: string,
  variant: string | undefined,
): { id: string; note?: string } | undefined {
  if (STOCK_PARTS.get(key) !== "pod.duo") return undefined;
  if (variant && /rover/i.test(variant)) return { id: "pod.duo@shape=rover" };
  if (variant && /lander/i.test(variant)) return { id: "pod.duo" };
  // KSP writes "Lander" out and leaves the line out for the rover cab: every can without it is on a car.
  return {
    id: "pod.duo@shape=rover",
    note: `Two-seat can made a rover cab: the file ${variant ? `names its shape "${variant}"` : "doesn't name its shape"}`,
  };
}
