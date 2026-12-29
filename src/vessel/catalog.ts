import type { Flame } from "./flames";
import type { EngineSound } from "./sound";
import type { Curve } from "./curve";
import type { Glow } from "./glow";
import n0 from "./parts/rcs.quad.json";
import n1 from "./parts/rcs.single.json";
import valve0 from "./parts/valve.json";
import n2 from "./parts/mono.S.json";
import n3 from "./parts/mono.side.json";
import n4 from "./parts/fin.delta.json";
import n5 from "./parts/fin.swept.json";
import n6 from "./parts/fin.steer.json";
import n12 from "./parts/airbrake.json";
import n7 from "./parts/fin.grid.json";
import n8 from "./parts/chute.stack.json";
import n9 from "./parts/dock.S.json";
import n11 from "./parts/dock.side.json";
import n10 from "./parts/ladder.fixed.json";
import n13 from "./parts/ladder.telescopic.json";
import c0 from "./parts/seat.open.json";
import c1 from "./parts/seat.side.json";
import f0 from "./parts/fair.S.json";
import f1 from "./parts/fair.L.json";
import l0 from "./parts/light.strobe.json";
import l1 from "./parts/light.landing.json";
import p0 from "./parts/pod.capsule.json";
import p1 from "./parts/pod.probe.json";
import coupleS2 from "./parts/couple.S2.json";
import coupleS3 from "./parts/couple.S3.json";
import coupleS4 from "./parts/couple.S4.json";
import coupleL2 from "./parts/couple.L2.json";
import coupleL3 from "./parts/couple.L3.json";
import coupleL4 from "./parts/couple.L4.json";
import hubS from "./parts/hub.S.json";
import hubDock from "./parts/hub.dock.json";
import dockInline from "./parts/dock.inline.json";
import dockShielded from "./parts/dock.shielded.json";
import clawS from "./parts/claw.S.json";
import clawXM from "./parts/claw.XM.json";
import panelL from "./parts/panel.L.json";
import bayH from "./parts/bay.H.json";
import tankKL4 from "./parts/tank.kL4.json";
import tankKL2 from "./parts/tank.kL2.json";
import cockpitClosedS from "./parts/cockpit.closed.S.json";
import fuseTankS from "./parts/fuse.tank.S.json";
import fuseHoldS from "./parts/fuse.hold.S.json";
import fuseTailS from "./parts/fuse.tail.S.json";
import intakeNoseS from "./parts/intake.nose.S.json";
import jetSmallS from "./parts/jet.small.S.json";
import jetAfterS from "./parts/jet.after.S.json";
import jetRocketS from "./parts/jet.rocket.S.json";
import p26 from "./parts/pod.capsule3.json";
import podDuo from "./parts/pod.duo.json";
import p27 from "./parts/chute.heavy.json";
import p2 from "./parts/chute.main.json";
import p3 from "./parts/tank.k2.json";
import p4 from "./parts/tank.k6.json";
import p5 from "./parts/tank.s2.json";
import p6 from "./parts/tank.h6.json";
import p7 from "./parts/tank.kL8.json";
import p8 from "./parts/tank.kL16.json";
import p9 from "./parts/tank.hL16.json";
import p10 from "./parts/eng.k1.json";
import p10a from "./parts/eng.k420.json";
import p10b from "./parts/eng.k1600.json";
import p11 from "./parts/eng.aj10.json";
import p11b from "./parts/eng.lmde.json";
import p11c from "./parts/eng.nerva.json";
import p11d from "./parts/eng.nerva2.json";
import p11e from "./parts/tank.lM8.json";
import p11f from "./parts/tank.lL16.json";
import p11h from "./parts/mount.XL.json";
import p11g from "./parts/tank.lXL20.json";
import p12 from "./parts/eng.rl10.json";
import p13 from "./parts/eng.kvac.json";
import p13s from "./parts/eng.kvacS.json";
import p13v from "./parts/eng.v120.json";
import p14 from "./parts/eng.k9.json";
import p15 from "./parts/eng.twin.json";
import p16 from "./parts/eng.rs25.json";
import p17 from "./parts/srb.40.json";
import p18 from "./parts/dec.S.json";
import p19 from "./parts/dec.L.json";
import p20 from "./parts/dec.radial.json";
import p21 from "./parts/leg.fixed.json";
import p21l from "./parts/leg.level.json";
import w0 from "./parts/wheel.rover.json";
import g20 from "./parts/gear.main.S.json";
import g21 from "./parts/gear.nose.S.json";
import g22 from "./parts/gear.main.L.json";
import g23 from "./parts/gear.nose.L.json";
import g27 from "./parts/gear.nose.M.json";
import g24 from "./parts/gear.main.M.json";
import g25 from "./parts/gear.main.H.json";
import g26 from "./parts/gear.nose.H.json";
import a0 from "./parts/wing.straight.S.json";
import wingLong from "./parts/wing.long.S.json";
import a1 from "./parts/wing.straight.L.json";
import a2 from "./parts/wing.swept.S.json";
import a3 from "./parts/wing.swept.L.json";
import a4 from "./parts/wing.delta.S.json";
import a5 from "./parts/wing.delta.L.json";
import a6 from "./parts/tail.fin.S.json";
import a7 from "./parts/tail.fin.L.json";
import a8 from "./parts/tail.plane.S.json";
import a9 from "./parts/tail.plane.L.json";
import a8r from "./parts/tail.twin.S.json";
import a9r from "./parts/tail.twin.L.json";
import a10 from "./parts/cockpit.open.json";
import a11 from "./parts/cockpit.jet.json";
import a11c from "./parts/cockpit.closed.json";
import propLight from "./parts/prop.light.json";
import b0 from "./parts/prop.piston.json";
import b1 from "./parts/jet.small.json";
import b2 from "./parts/intake.side.json";
import g40 from "./parts/fuse.tank.json";
import g40L from "./parts/fuse.tank.L.json";
import g41 from "./parts/fuse.tail.json";
import fuseBoom from "./parts/fuse.boom.json";
import g42 from "./parts/fuse.cabin.json";
import g43 from "./parts/fuse.hold.json";
import shNose from "./parts/cockpit.shuttle.json";
import shBay from "./parts/fuse.bay.L.json";
import shAdapt from "./parts/fuse.adapt.L.json";
import shWing from "./parts/wing.double.XL.json";
import shDelta from "./parts/wing.delta.XL.json";
import shFin from "./parts/tail.fin.XL.json";
import wNose from "./parts/cockpit.shuttle.S.json";
import wCrew from "./parts/fuse.crew.S.json";
import wProbe from "./parts/fuse.probe.S.json";
import wFuel from "./parts/fuse.fuel.S.json";
import wFuelLong from "./parts/fuse.fuel.long.S.json";
import wMono from "./parts/fuse.mono.S.json";
import wBay from "./parts/fuse.bay.S.json";
import wAdapt from "./parts/fuse.adapt.S.json";
import wTwin from "./parts/fuse.twin.S.json";
import tlMount from "./parts/fuse.mount.L.json";
import tlRamp from "./parts/fuse.ramp.L.json";
import tlTail from "./parts/fuse.tail.L.json";
import tlStep from "./parts/fuse.adapt.LS.json";
import tsTail from "./parts/fuse.tail.flat.S.json";
import trTail from "./parts/fuse.tail.up.S.json";
import g44 from "./parts/cabin.S.json";
import g45 from "./parts/chute.drogue.json";
import chuteSide from "./parts/chute.side.json";
import b3 from "./parts/prop.turbo.json";
import g30 from "./parts/prop.electric.json";
import g31 from "./parts/jet.after.json";
import g32 from "./parts/jet.rocket.json";
import g33 from "./parts/intake.nose.json";
import v0 from "./parts/wheel.small.json";
import v1 from "./parts/wheel.large.json";
import wheelMedium from "./parts/wheel.medium.json";
import wheelFold from "./parts/wheel.fold.json";
import v2 from "./parts/wheel.free.json";
import v3 from "./parts/frame.S.json";
import v4 from "./parts/frame.M.json";
import v5 from "./parts/frame.L.json";
import v6 from "./parts/bed.rover.json";
import v7 from "./parts/bat.deck.json";
import v8 from "./parts/rollbar.rover.json";
import v9 from "./parts/light.head.json";
import p22 from "./parts/adapt.SL.json";
import p28 from "./parts/adapt.LS.json";
import p23 from "./parts/nose.S.json";
import p24 from "./parts/nose.small.json";
import p25 from "./parts/nose.L.json";
import x0 from "./parts/tank.kXL12.json";
import x1 from "./parts/tank.kXL24.json";
import x2 from "./parts/tank.hXL8.json";
import x3 from "./parts/tank.hXL20.json";
import x4 from "./parts/eng.f1.json";
import x5 from "./parts/eng.k5.json";
import x6 from "./parts/eng.h4.json";
import x7 from "./parts/eng.j5.json";
import x8 from "./parts/dec.XL.json";
import x9 from "./parts/adapt.LXL.json";
import x10 from "./parts/nose.XL.json";
import x11 from "./parts/nose.M.json";
import x12 from "./parts/fair.XL.json";
import x13 from "./parts/dec.radialH.json";
import x14 from "./parts/srb.L.json";
import x14m from "./parts/srb.M.json";
import e0 from "./parts/bat.side.json";
import e1 from "./parts/bat.S.json";
import e2 from "./parts/bat.L.json";
import e3 from "./parts/gen.rtg.json";
import e4 from "./parts/gen.cell.json";
import e7 from "./parts/gen.reactor.json";
import h0 from "./parts/shield.S.json";
import h1 from "./parts/shield.L.json";
import h2 from "./parts/shield.XL.json";
import s0 from "./parts/node.S.json";
import s1 from "./parts/hab.S.json";
import habM from "./parts/hab.M.json";
import habL from "./parts/hab.L.json";
import s2 from "./parts/lab.S.json";
import nodeM from "./parts/node.M.json";
import nodeL from "./parts/node.L.json";
import labM from "./parts/lab.M.json";
import labL from "./parts/lab.L.json";
import airlockS from "./parts/airlock.S.json";
import cupolaS from "./parts/cupola.S.json";
import trussM from "./parts/truss.M.json";
import trussL from "./parts/truss.L.json";
import radS from "./parts/rad.S.json";
import radL from "./parts/rad.L.json";
import commsDish from "./parts/comms.dish.json";
import crateM from "./parts/crate.M.json";
import crateL from "./parts/crate.L.json";
import monoL from "./parts/mono.L.json";
import batTruss from "./parts/bat.truss.json";
import depotM from "./parts/depot.M.json";
import depotL from "./parts/depot.L.json";
import nodeRing from "./parts/node.ring.json";
import crateS from "./parts/crate.S.json";
import crateSide from "./parts/crate.side.json";
import storeXM from "./parts/store.XM.json";
import ownChute from "./parts/own.chute.json";
import ownJet from "./parts/own.jet.json";
import ownRadio from "./parts/own.radio.json";
import ownSample from "./parts/own.sample.json";
import ownSuit from "./parts/own.suit.json";
import kitRepair from "./parts/kit.repair.json";
import kitHose from "./parts/kit.hose.json";
import solarMini from "./parts/solar.mini.json";
import batMini from "./parts/bat.mini.json";
import storeS from "./parts/store.S.json";
import storeM from "./parts/store.M.json";
import storeL from "./parts/store.L.json";
import lockerSideS from "./parts/locker.side.S.json";
import lockerSideL from "./parts/locker.side.L.json";
import rackRover from "./parts/rack.rover.json";
import s3 from "./parts/cmg.S.json";
import cmgL from "./parts/cmg.L.json";
import rwXM from "./parts/rw.XM.json";
import rwS from "./parts/rw.S.json";
import rwM from "./parts/rw.M.json";
import s4 from "./parts/bat.XL.json";
import s5 from "./parts/dock.L.json";
import s6 from "./parts/solar.wing.json";
import g0 from "./parts/light.nav.red.json";
import g1 from "./parts/light.nav.green.json";
import g2 from "./parts/light.nav.white.json";
import g3 from "./parts/light.flood.json";
import sciCounter from "./parts/sci.counter.json";
import sciBottle from "./parts/sci.bottle.json";
import sciScoop from "./parts/sci.scoop.json";
import sciWeather from "./parts/sci.weather.json";
import sciListener from "./parts/sci.listener.json";
import camHull from "./parts/cam.hull.json";
import sciBoom from "./parts/sci.boom.json";
import hingeXS from "./parts/hinge.XS.json";
import hingeXM from "./parts/hinge.XM.json";
import hingeS from "./parts/hinge.S.json";
import turntableXS from "./parts/turntable.XS.json";
import turntableXM from "./parts/turntable.XM.json";
import turntableS from "./parts/turntable.S.json";
import pistonXS from "./parts/piston.XS.json";
import pistonXM from "./parts/piston.XM.json";
import pistonS from "./parts/piston.S.json";
import cubeXS from "./parts/cube.XS.json";
import girderXS from "./parts/girder.XS.json";
import beamS from "./parts/beam.S.json";
import strutS from "./parts/strut.S.json";
import beamM from "./parts/beam.M.json";
import beamL from "./parts/beam.L.json";
import panelXM from "./parts/panel.XM.json";
import panelS from "./parts/panel.S.json";
import panelM from "./parts/panel.M.json";
import hubXS from "./parts/hub.XS.json";
import bayS from "./parts/bay.S.json";
import bayM from "./parts/bay.M.json";
import bayL from "./parts/bay.L.json";
import sciBox from "./parts/sci.box.json";
import g4 from "./parts/light.dock.json";
import g5 from "./parts/light.strip.json";
import e5 from "./parts/solar.panel.json";
import e6 from "./parts/solar.array.json";
import { partsOfMod, partsWith, readParts, restyled } from "../plugins/parts";
import type { PartPower } from "./power";
import z0 from "./parts/tank.kXS1.json";
import z1 from "./parts/tank.kXS2.json";
import z2 from "./parts/tank.kXM2.json";
import z3 from "./parts/tank.kXM4.json";
import z4 from "./parts/tank.kXM8.json";
import z5 from "./parts/tank.kM4.json";
import z6 from "./parts/tank.kM8.json";
import z7 from "./parts/tank.kH10.json";
import z8 from "./parts/tank.kH20.json";
import z9 from "./parts/tank.hXM4.json";
import z10 from "./parts/tank.hM8.json";
import z11 from "./parts/tank.hH14.json";
import z12 from "./parts/tank.sXS1.json";
import z13 from "./parts/tank.sXM2.json";
import z14 from "./parts/tank.sM4.json";
import z15 from "./parts/mono.XS.json";
import ion0 from "./parts/eng.ion.json";
import ion1 from "./parts/eng.mono.json";
import ion2 from "./parts/tank.xe.XS.json";
import ion3 from "./parts/tank.xe.M.json";
import z16 from "./parts/mono.XM.json";
import z17 from "./parts/mono.M.json";
import z18 from "./parts/eng.ruth.json";
import z19 from "./parts/eng.kestrel.json";
import z20 from "./parts/eng.e9.json";
import z21 from "./parts/eng.oms.json";
import z22 from "./parts/eng.hm7.json";
import z23 from "./parts/eng.rs27.json";
import z24 from "./parts/eng.m4.json";
import z25 from "./parts/eng.vinci.json";
import z25h from "./parts/eng.h430.json";
import z26 from "./parts/eng.rs68.json";
import z27 from "./parts/eng.nk4.json";
import z28 from "./parts/eng.j2x.json";
import z29 from "./parts/srb.24.json";
import z30 from "./parts/srb.48.json";
import srbS from "./parts/srb.S.json";
import z31 from "./parts/dec.XS.json";
import z32 from "./parts/dec.XM.json";
import z33 from "./parts/dec.M.json";
import z34 from "./parts/dec.H.json";
import z35 from "./parts/nose.XS.json";
import z36 from "./parts/nose.XM.json";
import z37 from "./parts/nose.H.json";
import z38 from "./parts/fair.XS.json";
import z39 from "./parts/fair.XM.json";
import z40 from "./parts/fair.M.json";
import z41 from "./parts/fair.H.json";
import z42 from "./parts/shield.XS.json";
import z43 from "./parts/shield.XM.json";
import z44 from "./parts/shield.M.json";
import z45 from "./parts/shield.H.json";
import z46 from "./parts/bat.XS.json";
import z47 from "./parts/bat.XM.json";
import z48 from "./parts/bat.M.json";
import z49 from "./parts/pod.probeXS.json";
import z50 from "./parts/pod.probeXM.json";
import z51 from "./parts/pod.probeM.json";
import z52 from "./parts/chute.stackXS.json";
import z53 from "./parts/chute.stackXM.json";
import z54 from "./parts/chute.stackM.json";
import z55 from "./parts/dock.XM.json";
import z56 from "./parts/dock.M.json";
import z57 from "./parts/adapt.XSXM.json";
import z58 from "./parts/adapt.XMXS.json";
import z59 from "./parts/adapt.XMS.json";
import z60 from "./parts/adapt.SXM.json";
import z61 from "./parts/adapt.SM.json";
import z62 from "./parts/adapt.MS.json";
import z63 from "./parts/adapt.ML.json";
import z64 from "./parts/adapt.LM.json";
import z65 from "./parts/adapt.LH.json";
import z66 from "./parts/adapt.HL.json";
import z67 from "./parts/adapt.HXL.json";
import z68 from "./parts/adapt.XLH.json";
import z69 from "./parts/adapt.XLL.json";
import y0 from "./parts/plate.M.json";
import y1 from "./parts/plate.L.json";
import y2 from "./parts/plate.H.json";
import y3 from "./parts/plate.XL.json";
import y4 from "./parts/plate.XS.json";
import y5 from "./parts/plate.XM.json";
import y6 from "./parts/plate.S.json";
import life0 from "./parts/lifepod.chrysalis.json";
import cold0 from "./parts/bat.cold.json";
import life1 from "./parts/lifepod.sealed.json";
import raft0 from "./parts/raft.pack.json";
import raft1 from "./parts/raft.open.json";
import { readVersion } from "./partFile";
import { scaledDef } from "./scale";
import { scaleOf, unscaled } from "./scaleName";
import { shieldLoad, type Versions } from "./versions";
import type { Turn } from "../sim/aims";
import { REGISTRY } from "../plugins/modRegistry";
import { isStandId, standDef } from "./standIn";
import { isPlanId, planBases, planDef } from "./shapedWing";
import { difficulty } from "../sim/difficulty";

// Part catalog. Each part is a JSON file in ./parts: real-world-class stats (public
// figures, rounded, cited in `sources`), generic names, attach nodes and an optional
// glTF model. Every part's origin is its bottom stack node, on its axis.

/** What the game does with a part. 'part': nothing of its own; its model and modules say what it is. */
export type PartKind =
  | "part"
  | "pod"
  | "tank"
  | "engine"
  | "solid"
  | "decoupler"
  | "radial"
  | "nose"
  | "adapter"
  | "leg"
  | "chute"
  | "fairing"
  | "light"
  | "rcs"
  | "mono"
  | "fin"
  | "dock"
  | "shield";
export type Look = "white" | "steel" | "dark" | "capsule" | "gold" | "foam";

/** The rudder of a fin on a tailplane's tip (fin.ends): its share of that fin; and how far the fin leans out, degrees. */
export const END_FLAP = 0.35;
export const END_CANT = 10;

/** Propellant family, for the exhaust plume's look. */
export type LightType =
  "strobe" | "landing" | "nav" | "flood" | "dock" | "strip";
export type Exhaust =
  "kerolox" | "methalox" | "hydrolox" | "hypergolic" | "solid" | "jet";
export interface Nozzle {
  x: number;
  z: number;
  r: number;
  len: number;
} // exit radius, bell length
export interface EngineSpec {
  thrustVac: number; // N
  ispVac: number; // s
  ispSL: number; // s
  throttleable: boolean;
  /** The least it runs at, as a share of full thrust, 0 to 1: below it, it stays there; at 0 it stops. Left out: any. As the real one; the world's level eases it (craft.ts). */
  throttleMin?: number;
  /** How many times it can be lit. Left out: as often as you like. As the real one, eased the same way. */
  starts?: number;
  nozzles: Nozzle[];
  exhaust?: Exhaust; // plume look (default kerolox)
  /** What it burns (propellants.ts): the one its exhaust goes with, if left out. */
  fuel?: string;
  /** Flames of its own, drawn in place of that. */ flames?: Flame[];
  /** What it sounds like, in place of what that does. */ sound?: EngineSound;
  /** Isp, s, by air pressure (1: the home planet's sea level), where a line between ispVac and ispSL doesn't say it. */
  isp?: Curve;
  /** Thrust, as a share of thrustVac, by how much of its propellant is left, 1 to 0: how a solid's grain burns. */
  burn?: Curve;
  /** s from nothing to full thrust. It stops at once, so that a burn ends where it should. */ spool?: number;
  /** A reactor heats its propellant. cool: s of full flow it lets out to cool down each time it stops, without pushing. shine: the radiation 10 m to its side at full thrust, % a day of what somebody can take; its own shield keeps nearly all of it off whatever is ahead of it (science/shield.ts). */
  nuclear?: { cool: number; shine: number };
  gimbal?: number; // max thrust-vector deflection, degrees (default 5 for liquids, 0 for solids)
  /** Degrees a second it swings at (sim/attitude.ts SWING where it doesn't say). */ gimbalSpeed?: number;
  /** m its flame heats to, K its running holds it at, and the Mach past which air overheats it (sim/engineHeat.ts). */
  flame?: number;
  heat?: number;
  maxMach?: number;
  /** It lights only as its piece is dropped, and on that piece (render/debris.ts): in no stage. */ onDrop?: true;
  /** Electric power it needs at full thrust, W, in proportion to the throttle. With a flat battery it gives no thrust. It makes no power of its own. */
  watts?: number;
  /** W its generator gives at full thrust; without it, an engine that can be throttled gives a little. */
  makes?: number;
  /** It works by the air round it: a jet or a propeller. thrustVac is then what it gives standing still at the home planet's sea level, and ispVac what it burns for that. */
  air?: EngineAir;
  /** Ways it can run, the player choosing one. The first is the engine as written above, and the default; each later one gives only what it changes. */
  modes?: EngineMode[];
}
/** One way an engine can run. A later mode's Isp curve is the first one's unless it gives ispVac, ispSL or its own. */
export interface EngineMode extends Partial<Omit<EngineSpec, "modes" | "air">> {
  id: string;
  name: string;
  /** false: it breathes no air in this mode */ air?: EngineAir | false;
}
/**
 * How an engine does in the air it is in. Thrust is thrustVac × mach × density, and propellant goes by the thrust it really gives.
 * oxygen: it only runs in air with oxygen, and with an open intake on the ship (PartDef.intake). fuel: false for one that runs on
 * electricity alone. mach: by speed against that of sound. density: by that of the air, 1 at the home planet's sea level.
 * spool: s from nothing to full thrust, and back. most: mach × density never counts for more than this.
 * flow: kg/s of air it needs at full push standing still at home, in proportion to its push elsewhere; the intakes may give
 * less, and it then pushes that much less. Without it, any open intake is enough.
 */
export interface EngineAir {
  oxygen?: boolean;
  fuel?: boolean;
  mach: Curve;
  density: Curve;
  spool?: number;
  most?: number;
  flow?: number;
}
/** Whether an engine can change by itself between breathing air and not: it has a mode of each kind. It does so unless its craft says which mode to run in. */
export const switches = (e: EngineSpec | undefined): boolean => {
  const on = e?.modes?.map((m) => !!engineIn(e, m.id).air) ?? [];
  return on.includes(true) && on.includes(false);
};
/** The engine as it is in the mode with this id (the first if there is none such): everything it does, set out. */
export function engineIn(
  e: EngineSpec,
  id?: string,
): Omit<EngineSpec, "modes"> {
  const { modes, ...base } = e;
  const m = modes?.find((x) => x.id === id);
  if (!m || m === modes![0]) return base;
  const { id: _i, name: _n, air, ...own } = m;
  const drop = own.ispVac !== undefined || own.ispSL !== undefined;
  return {
    ...base,
    ...(drop ? { isp: undefined } : {}),
    ...(own.exhaust ? { flames: undefined, sound: undefined } : {}), // the base's are in its place, not this one's
    ...own,
    air: air === undefined ? base.air : air || undefined,
  };
}
/**
 * A wheel that rolls on the ground (src/sim/wheels.ts). m, N, m/s and degrees; hub: its middle with the suspension all the way
 * out, part axes; travel: how far that gives. It rolls along the part's Z, or with align, by itself the way the ship goes.
 * up: the way its suspension pushes the ship, square to Z (default: the part's +Y). Gear under the belly of a ship that lies
 * down has [-1, 0, 0]. A model's `wheelTurn` then stands in a node turned so that its own +Y looks that way and its Z stays.
 */
export interface Tire {
  radius: number;
  width: number;
  travel: number;
  grip: number;
  motor: number;
  top: number;
  /** m/s of a bump from below that it takes on rough ground (landingLimits.ts rollsTo); coming down, it takes what its weight says. */
  strength?: number;
  brake: number;
  steer: number;
  hub: [number, number, number];
  align?: boolean;
  /** A wheel that folds by its own deploy module: where its middle is folded. It does not go with the landing gear. */
  fold?: [number, number, number];
  /** Drawn with a thick rubber tyre, not a bare drum with cleats. */ rubber?: boolean;
  up?: [number, number, number];
  /** m along the leg above `hub`: from here down it hangs upright, however the leg leans out from the belly (wheels.ts standOf). */
  knee?: number;
  /** How hard it drives, as a share of motor, and how far it steers, as a share of steer, by speed, m/s. */
  pull?: Curve;
  turns?: Curve;
}
/** A propeller or fan: a piece of the model that turns about axis (the piece's own) with the engine. fast: what is seen in its place once it is a blur. */
export interface Rotor {
  piece: string;
  axis: [number, number, number];
  rpm: number; // at full thrust; below 0 the other way
  fast?: { show: string[]; hide: string[]; rpm: number };
}
/** A named attach point (part axes, from its origin): where, which way it looks out (unit), and the radius there. */
export interface PartNode {
  at: [number, number, number];
  dir: [number, number, number];
  size: number;
  /** false: the file gave no size, so `size` is a guess and never counts when snapping. */
  sized?: false;
}
export interface PartDef {
  id: string;
  name: string;
  short: string; // for stage labels
  kind: PartKind;
  desc: string;
  mass: number; // dry, kg
  prop: number; // propellant, kg
  /** What `prop` is (propellants.ts). Left out: ships from before the table. */
  fuel?: string;
  h: number; // m
  rTop: number; // m, radius at the top node
  rBot: number; // m, radius at the bottom node
  top: boolean; // stack node at y = h
  bottom: boolean; // stack node at y = 0
  nodes?: Record<string, PartNode>; // more attach points than top and bottom, by name (nodeOf)
  srf: boolean; // may be surface-attached to another part
  srfTarget: boolean; // other parts may surface-attach to it
  srfR: number; // distance from its axis to its contact face when surface-attached
  srfY?: number; // height of its attach point (default h / 2)
  front?: number; // m, radius of a propeller's cowling behind the blades, which go by it, where it is narrower than rBot
  look: Look;
  engine?: EngineSpec;
  /** drag area (m²), max dynamic pressure × open fraction (Pa), canopy radius (m); half: how far open it is reefed (limits.ts CHUTE_LEAST); fullAt: m over the ground above which it stays reefed */
  chute?: {
    cdA: number;
    maxQ: number;
    radius: number;
    half?: number;
    fullAt?: number;
  };
  fairing?: { areal: number }; // shell mass per m²
  tough?: boolean; // survives a 9 m/s touchdown (crew capsules)
  /** A packed survival pod: the id of the part it becomes when it is sealed and let go. Nobody is aboard it at launch, and nobody gets in before it is inflated (its "deploy" module). */
  inflates?: string;
  /** An inflatable room: its seats are only there while it is open (its "deploy" module), and it can't be folded up round anybody. */
  unfolds?: boolean;
  /** Alone as a ship: it comes down at up to speed (m/s, any way up, on land or water), has days (of 24 h) of air, lets this share of radiation in, and blows and debris do it no harm. */
  survival?: { speed: number; days: number; pass: number };
  /** The step that opens it, for what no rule of ours could tell: it was learned from something found (progress/steps.ts). */
  alien?: string;
  hidden?: boolean; // not in the builder's parts list
  /** How many times as big as the part's file says (scale.ts); left out at 1. Its values are already at this size, its model is drawn at it. */
  scale?: number;
  /**
   * A thing to carry, no part of a ship. "loose": listed in lockers only, and it costs nothing. "unlisted": listed nowhere, and
   * not sold, traded or recycled (a mod's own).
   */
  thing?: "loose" | "unlisted";
  /** A thing of a mod's items/ folder (plugins/items.ts): carried and stored, never part of a ship. */
  item?: {
    shape: "box" | "can";
    color: string;
    use?: {
      label: string;
      gesture?: "kneel" | "work" | "wave" | "thumb";
      spends?: boolean;
    };
  };
  /** A hose: run from the inventory to another ship, it carries what a hose does (src/app/hose.ts). */
  hose?: true;
  maxTemp?: number; // K, skin temperature limit (default by kind)
  shieldTemp?: number; // K, limit of the bottom face when it is a heat shield
  /** kg of ablator per m² of its underside when new (ablatorOf). It is used up (sim/limits.ts ABLATION), and then the face has only maxTemp. */
  ablator?: number;
  maxG?: number; // g it takes before it breaks off (default by kind)
  crash?: number; // m/s of a blow it takes (crashOf: by kind)
  /** Where the middle of its weight is, m from its own middle, part axes (sim/massItems.ts). */
  massAt?: [number, number, number];
  /** A blunt end that leads into the air (vessel/shell.ts, leads): where the air's push on it goes through, m from where its shape has that. */
  liftAt?: [number, number, number];
  /** A computer (breaking.ts isComputer): the holds it can do besides stability (sim/sas.ts). Without: all. */
  sas?: string[];
  /** What it costs, in place of the rule (progress/parts.ts). */
  price?: number;
  /** A decoupler: N·s it shoves the two sides apart with as it lets go (without: a set speed, render/debris.ts). */
  push?: number;
  /**
   * No propellant goes through it (craft.ts segments, feed.ts); "switch": unless its switch in the builder says so. A decoupler
   * or docking port, which has that switch: "open", it starts open; true or false, it has none and always or never lets through.
   */
  feed?: boolean | "switch" | "open";
  /** A decoupler: its staging is hot unless the ship says otherwise (CraftPart.hot, sim/flight.ts fireStage). */
  hotStage?: true;
  /** A decoupler: the end that lets go (craft.ts farEnd); without, the one it hangs by. */
  release?: string;
  /** kg of propellant its going off is worth, besides what is in it; 0: never (sim/boom.ts volatile). */
  explosive?: number;
  /** How hard the propellant in it goes off, times what it would, 0 to 3 (1 if left out); 0: never (sim/boom.ts charge, volatile). The function `bursts` there is something else: whether a blow sets a tank off. */
  bursts?: number;
  /** The share of its size that holds the water off (sim/float.ts bitsOf); 1 without. */
  floats?: number;
  /** A strut or brace: this share more airframe strength for the whole ship (the sum of them, at most 0.5). */
  brace?: number;
  light?: { type: LightType; color: string }; // a lamp, on the lights switch (a landing light only with the legs down)
  /** Thrusters: N each, and which way each pushes the craft (part axes: +X out of the hull, +Y up). at: the mouth of each nozzle. flames: one jet's, from its mouth straight down (flames.ts). */
  rcs?: {
    F: number;
    /** What it burns (propellants.ts): monopropellant, if left out. */ fuel?: string;
    /** s, where it isn't monopropellant's. */ isp?: number;
    dirs: [number, number, number][];
    at?: [number, number, number][];
    flames?: Flame[];
  };
  mono?: number; // monopropellant, kg (for RCS; counted apart from `prop`)
  /** A vent: lets out what is in the tank it sits on, rate kg/s at most, and gives a push of what it lets out (sim/flight.ts, modules/tuning.ts). */
  valve?: { rate: number };
  /** A fin in the part's XY plane. span and chords in m (root chord = h), area in m². steer: turns to steer. */
  fin?: {
    shape: "plate" | "grid";
    span: number;
    tip: number;
    sweep: number;
    area: number;
    steer?: boolean;
    /** The share of it that turns to steer (all of it with steer, else none), and how far, degrees (15). */ flap?: number;
    turn?: number;
    /** Degrees its tip is raised (below 0: lowered) about its root (plane.ts leanOf). */ dihedral?: number;
    /** What it steers at first, [pitch, roll, yaw]: 0 leaves that one out. */ axes?: [
      number,
      number,
      number,
    ];
    /** Degrees a second its flap turns (at once). */ speed?: number;
    /** A wing: the speed at home, sea level, m/s, past which it shakes itself off, and the lift it carries before it breaks, Pa (wingLimits). None: only the air's side load and g take it. */ fast?: number;
    takes?: number;
    /** A winglet at its tip, as tall as this share of its span. */ winglet?: number;
    /** Cut out of its trailing edge, for the control surfaces that hang there: from and to how far out, and how deep (m), from the root on. */
    slots?: [from: number, to: number, deep: number][];
    /** Its tip bends up into an upright fin with a rudder: how high that is (m), its chord at its top (at its foot it is the tip's), and how far back its leading edge is there. */
    ends?: { reach: number; tip: number; sweep: number };
  };
  /** A flat hull that lifts as it meets the air at an angle: as how many m² of wing, and which way its flat side looks, degrees round from the belly (0). */
  lift?: { area: number; turn?: number };
  /** A panel that swings out to slow it down: m², and how far it swings, degrees (70). */
  airbrake?: { area: number; turn?: number };
  /** Room for crew: how many, and where the hatch is (part axes). sit: it is an open seat, not a cabin: the middle of its cushion, and which way is up and ahead for whoever sits there. */
  crew?: {
    seats: number;
    /** How many have to be aboard it to fly from it (1). 0: it flies with nobody. */
    needs?: number;
    hatch: [number, number, number];
    sit?: {
      at: [number, number, number];
      up: [number, number, number];
      face: [number, number, number];
      /** Where the others sit, by seat from the second on, where a part has more than one. */
      more?: { at: [number, number, number]; face: [number, number, number] }[];
    };
  };
  /** Hatches inside, by attach point (top, bottom, a node's own name, surface: its face when fixed by a side): m across. */
  hatches?: Record<string, number>;
  /** Its points that are docking ports, by name (top, bottom, or one of its own), each at its point's size. A part of kind "dock" docks by its ends without this. */
  ports?: string[];
  /** m: its ports are this size, whatever its points measure. A mod's port of a standard size is one of ours by this. */
  portSize?: number;
  /** Power by beam (world/beam.ts). dish: m across, of what takes a beam in; send: W it can send, with its "beam" module on. relay: it sends on what it takes, and makes none. */
  beam?: { dish: number; send?: number; relay?: true };
  /** Hatch faces on its flanks, that something fixed to its side may sit over: the middle of each (part axes) and m across. */
  flanks?: { at: [number, number, number]; size: number }[];
  /** No room of its own, but open from one end to the other. */
  through?: boolean;
  /** A way out with no seat: whoever floats in here can go outside by it, and come back (with `ladder`). */
  airlock?: { hatch: [number, number, number] };
  /** Something to climb: a line from base along up for len m, rungs facing out (unit vectors, part axes). */
  ladder?: {
    base: [number, number, number];
    up: [number, number, number];
    out: [number, number, number];
    len: number;
  };
  power?: PartPower; // electricity it stores, makes and uses (power.ts has the usual for capsules, probe cores and lamps)
  /**
   * Reaction wheels (the biggest are called control moment gyroscopes; they work the same): N·m about the axis they turn best,
   * and W more while turning the ship hard. axes: the share of it about pitch, roll and yaw, 0 to 1 (all of it, if not said).
   */
  wheel?: { torque: number; power?: number; axes?: [number, number, number] };
  tire?: Tire;
  /** Open inside: while its doors are shut the air doesn't reach what lies in it. */ bay?: boolean;
  /** Its wall can be made see-through from the part's menu, to see what lies inside. */ seeThrough?: boolean;
  /** Takes in air for the ship's jets, through a mouth this large, m², that looks along the part. true: enough for all of them. */
  intake?: boolean | { area: number };
  /** A leg's foot as it stands open, its sole, part axes (default: our own leg's), and how far it gives, m. */
  foot?: { at: [number, number, number]; travel: number };
  /** Feet that go out to stand level (modules/level.ts): where each is when in, part axes, how far it reaches, m, and the way it goes (unit; default: down the part). */
  feet?: {
    at: [number, number, number];
    reach: number;
    down?: [number, number, number];
  }[];
  shape?:
    | "node"
    | "habitat"
    | "lab"
    | "airlock"
    | "cupola"
    | "truss"
    | "radiator"
    | "dish"
    | "rack"
    | "depot"
    | "gyro"
    | "flywheel"
    | "seat"
    | "frame"
    | "bed"
    | "crate"
    | "stowage"
    | "lockerbox"
    | "pack"
    | "rollbar"
    | "cockpit"
    | "canopy"
    | "flightdeck"
    | "cabin"
    | "hold"
    | "propeller"
    | "jet"
    | "scoop"
    | "inlet"
    | "lifepod"
    | "lifebag"
    | "raftpack"
    | "raft"
    | "duolander"
    | "duorover"
    | "duolong"
    /** The big retractable legs: a four-wheel bogie, two wheels side by side, two steering wheels at the nose. */
    | "bogie"
    | "twin"
    | "twinnose"
    | "cube"
    | "girder"
    | "beam"
    | "panel"
    | "hub"
    | "dockhub"
    | "dockinline"
    | "dockshield"
    | "claw"
    | "coupler"
    | "openbay"
    | "reactor"
    | "reactorfin"
    | "lighttank"
    | "twotanks"
    | "classicrocket"
    | "shuttletank"
    | "openstruts"
    | "shuttlenose"
    | "shuttlebay"
    | "shuttleadapter"
    | "doubledelta"
    | "deltawing"
    | "splitfin"
    | "wedgenose"
    | "wedgecabin"
    | "wedgebody"
    | "wedgebay"
    | "wedgeadapter"
    | "wedgetwin"
    | "shuttlemount"
    | "shuttleramp"
    | "shuttletail"
    | "shuttlestep"
    | "wedgetail"
    | "uptail"
    /** A parachute in a flat case on the side of a hull. */
    | "sidepack"; // procedural mesh, where the kind doesn't say
  /** A rectangle, not round: its half width (X) and half depth (Z), m. What fixes to its side goes flat on one of those four faces. */
  box?: [number, number];
  /** Of a box: where its ±X sides are flat, from, to along Z, m (a hull with sloped corners); all of them if left out. What fixes to a side stays there. */
  flatSide?: [number, number];
  holds?: Record<string, number>; // kg of room, by kind of store (resources.ts)
  /** Converted from KSP: where its own origin is in our axes, and how that stands (a quaternion), to put it where a .craft says. */
  origin?: {
    at: [number, number, number];
    turn: [number, number, number, number];
    /** How much bigger it is than in KSP (ksp/fit.ts). None: from before they were made bigger; ships that have it keep it. */
    fit?: number;
  };
  carries?: Record<string, number>; // kg it is launched with, by resource: within what it holds
  /** Can be packed in a locker: the liters it takes, and how many lie in one slot (1). */
  packs?: { volume: number; stack?: number };
  /** Holds things one can count: places, liters in all, and kg in all (absent: no limit of its own). */
  locker?: { slots: number; volume: number; mass?: number };
  model?: string; // glTF (.glb) under /models, or the plugin's own models folder; procedural mesh if absent
  modelAt?: [number, number, number]; // how far the model is moved, m: for a version whose bottom is elsewhere
  /** What it is like inside: a model of its own, in this part's axes. r, low, high: how far from its axis one can go, and from where to where along it, m. */
  inside?: {
    model: string;
    at: [number, number, number];
    turn: [number, number, number, number];
    r: number;
    low: number;
    high: number;
    /** Where its crew sit (their hips), the pilot first. */
    seats?: {
      at: [number, number, number];
      up: [number, number, number];
      face: [number, number, number];
    }[];
    /** Its model has instruments that work (render/instrumentSpec.ts). */ live?: true;
  };
  looks?: Record<string, string>; // surfaces of its model swapped for others the file has, by material name: for a version
  lie?: Record<
    string,
    {
      at: [number, number, number];
      turn: [number, number, number, number];
      size: [number, number, number];
    }
  >; // pieces of its model that stand another way, in what they hang on: for a version
  versions?: Versions; // choices the player has in the builder (versions.ts)
  base?: string; // a version's: the part it is one of
  hides?: string[]; // pieces of the model this version doesn't have
  point?: (Turn & { piece: string })[]; // pieces of its model that turn to face something (src/sim/aims.ts), each inside the one before
  rotors?: Rotor[]; // pieces of its model that its engine turns
  modules?: Record<string, Record<string, any>>; // what it can do (src/modules), and the settings for it
  glow?: Glow[]; // what shines or changes color, and by what (glow.ts)
  category?: string; // where the parts list shows it (default by kind); a new name makes a new category
  era?: number; // how advanced it is, 1 (early) to 10 (far future): the parts list sorts by it within a category
  plugin?: string; // the plugin it came from (set by the game)
  like?: string; // the part it was made from (partChanges.ts)
  art?: string; // whose its model is, if it isn't from its own mod: a plugin, or "" for the game (set by the game)
  stand?: boolean; // a plain grey body for a part only its owner has (standIn.ts)
  sources: string[];
}

const STOCK = [
  p0,
  p26,
  podDuo,
  c0,
  c1,
  p1,
  p2,
  p3,
  p4,
  p5,
  p6,
  p7,
  p8,
  p9,
  p10,
  p10a,
  p10b,
  p11,
  p11b,
  p11c,
  p11d,
  p11e,
  p11f,
  p11g,
  p11h,
  p12,
  p13,
  p13s,
  p13v,
  p14,
  p15,
  p16,
  p17,
  p18,
  p19,
  p20,
  p21,
  p21l,
  w0,
  p22,
  p28,
  p23,
  p24,
  p25,
  p27,
  f0,
  f1,
  l0,
  l1,
  n0,
  n1,
  valve0,
  n2,
  n3,
  n4,
  n5,
  n6,
  n12,
  n7,
  n8,
  n9,
  n11,
  n10,
  n13,
  x0,
  x1,
  x2,
  x3,
  x4,
  x5,
  x6,
  x7,
  x8,
  x9,
  x10,
  x11,
  x12,
  x13,
  x14,
  x14m,
  e0,
  cold0,
  e1,
  e2,
  e3,
  e4,
  e7,
  h0,
  h1,
  h2,
  e5,
  e6,
  s0,
  s1,
  habM,
  habL,
  s2,
  crateM,
  crateL,
  monoL,
  batTruss,
  depotM,
  depotL,
  nodeRing,
  nodeM,
  nodeL,
  labM,
  labL,
  airlockS,
  cupolaS,
  trussM,
  trussL,
  radS,
  radL,
  commsDish,
  s3,
  s4,
  s5,
  s6,
  g0,
  g1,
  g2,
  g3,
  sciCounter,
  sciBottle,
  sciScoop,
  sciWeather,
  sciListener,
  camHull,
  sciBoom,
  hingeXS,
  hingeXM,
  hingeS,
  turntableXS,
  turntableXM,
  turntableS,
  pistonXS,
  pistonXM,
  pistonS,
  cubeXS,
  girderXS,
  coupleS2,
  coupleS3,
  coupleS4,
  coupleL2,
  coupleL3,
  coupleL4,
  hubS,
  hubDock,
  dockInline,
  dockShielded,
  clawS,
  clawXM,
  panelL,
  bayH,
  tankKL4,
  tankKL2,
  cockpitClosedS,
  fuseTankS,
  fuseHoldS,
  fuseTailS,
  intakeNoseS,
  jetSmallS,
  jetAfterS,
  jetRocketS,
  beamS,
  strutS,
  rwXM,
  rwS,
  rwM,
  cmgL,
  beamM,
  beamL,
  panelXM,
  panelS,
  panelM,
  hubXS,
  bayS,
  bayM,
  bayL,
  sciBox,
  g4,
  g5,
  z0,
  z1,
  z2,
  z3,
  z4,
  z5,
  z6,
  z7,
  z8,
  z9,
  z10,
  z11,
  z12,
  z13,
  z14,
  z15,
  z16,
  z17,
  ion0,
  ion1,
  ion2,
  ion3,
  z18,
  z19,
  z20,
  z21,
  z22,
  z23,
  z24,
  z25,
  z25h,
  z26,
  z27,
  z28,
  z29,
  z30,
  srbS,
  z31,
  z32,
  z33,
  z34,
  z35,
  z36,
  z37,
  z38,
  z39,
  z40,
  z41,
  z42,
  z43,
  z44,
  z45,
  z46,
  z47,
  z48,
  z49,
  z50,
  z51,
  z52,
  z53,
  z54,
  z55,
  z56,
  z57,
  z58,
  z59,
  z60,
  z61,
  z62,
  z63,
  z64,
  z65,
  z66,
  z67,
  z68,
  z69,
  y0,
  y1,
  y2,
  y3,
  y4,
  y5,
  y6,
  v0,
  v1,
  wheelMedium,
  wheelFold,
  v2,
  v3,
  v4,
  v5,
  v6,
  v7,
  v8,
  v9,
  a0,
  wingLong,
  a1,
  a2,
  a3,
  a4,
  a5,
  a6,
  a7,
  a8,
  a9,
  a8r,
  a9r,
  a10,
  a11,
  a11c,
  propLight,
  b0,
  b1,
  b2,
  b3,
  g20,
  g21,
  g22,
  g23,
  g27,
  g24,
  g25,
  g26,
  g30,
  g31,
  g32,
  g33,
  g40,
  g40L,
  g41,
  fuseBoom,
  g42,
  g43,
  shNose,
  shBay,
  shAdapt,
  shWing,
  shDelta,
  shFin,
  wNose,
  wCrew,
  wProbe,
  wFuel,
  wFuelLong,
  wMono,
  wBay,
  wAdapt,
  wTwin,
  tlMount,
  tlRamp,
  tlTail,
  tlStep,
  tsTail,
  trTail,
  g44,
  g45,
  chuteSide,
  crateS,
  crateSide,
  storeXM,
  ownChute,
  ownJet,
  ownRadio,
  ownSample,
  ownSuit,
  kitRepair,
  kitHose,
  solarMini,
  batMini,
  storeS,
  storeM,
  storeL,
  lockerSideS,
  lockerSideL,
  rackRover,
  life0,
  life1,
  raft0,
  raft1,
] as { id: string }[];
const OURS = STOCK.map((value) => ({ id: value.id, value, path: value.id }));
/** Every part: the game's own, then plugins'. All come from part files read the same way (partFile.ts). */
export const PLAIN = readParts(OURS); // the game's own, as no mod has touched them
const settled = (all: PartDef[]) =>
  all
    .map(restyled)
    .map((d) => (d.thing === "unlisted" ? { ...d, hidden: true } : d)); // never in the parts list
export const PARTS: PartDef[] = settled(partsWith(OURS, PLAIN));

/** The plugin that has its model. undefined: the game. */
export const artOf = (d: PartDef) =>
  d.art === undefined ? d.plugin : d.art || undefined;

/** An attach point of a part by name: top, bottom or one of its own. null: it has none like that. */
/** A plain docking port: put on a side, it stands on its foot looking out, not upright beside the hull. */
export const onFoot = (d: PartDef) =>
  d.kind === "dock" && !d.shape && (d.top || d.bottom);
/** Where a docking port's ring begins, of its height: below it is its base. */
export const PORT_RING = 0.55;
/**
 * How far a docking port that stands on its foot on a hull goes into it: all its base but a short collar under the ring; on a
 * round hull r m across, as far as the hull falls away under the base's rim, so no gap shows there, but never past the base.
 * 0 for the rest.
 */
export function portSink(d: PartDef, r = 0): number {
  if (!onFoot(d)) return 0;
  const R = d.rBot;
  const fall = r > R ? r - Math.sqrt(r * r - R * R) : 0;
  // (on a hull too narrow for it, no deeper than its base: the ring stays out)
  return Math.min(PORT_RING * d.h, Math.max(PORT_RING * d.h - 0.04, fall));
}
/** Of a flat-sided part (box): from, to along Z, where its ±X sides are flat. */
export const flatSide = (d: PartDef): [number, number] =>
  d.flatSide ?? [-d.box![1], d.box![1]];
export function nodeOf(d: PartDef, name: string): PartNode | null {
  if (name === "top")
    return d.top ? { at: [0, d.h, 0], dir: [0, 1, 0], size: d.rTop } : null;
  if (name === "bottom")
    return d.bottom ? { at: [0, 0, 0], dir: [0, -1, 0], size: d.rBot } : null;
  return d.nodes && Object.hasOwn(d.nodes, name) ? d.nodes[name] : null;
}
export const soundIn = (d: PartDef, mode?: string) =>
  d.engine && engineIn(d.engine, mode).sound;
/** Every attach point of a part that can have a part stacked on it: top, bottom, then its own. */
/** How far apart two points' sizes are, in doublings: 0 when they match, or when either size is a guess. */
export const sizeMiss = (x: PartNode, y: PartNode) =>
  x.sized === false || y.sized === false
    ? 0
    : Math.abs(Math.log2(Math.max(x.size, 1e-3) / Math.max(y.size, 1e-3)));
export const nodesOf = (d: PartDef): [string, PartNode][] =>
  ["top", "bottom", ...Object.keys(d.nodes ?? {})].flatMap((n) => {
    const x = nodeOf(d, n);
    return x ? [[n, x] as [string, PartNode]] : [];
  });
/** Which way a point looks, when that is straight up or down (1, -1); 0 for the rest, which the builder doesn't use yet. */
export const facing = (n: PartNode): number =>
  n.dir[1] > 0.99 ? 1 : n.dir[1] < -0.99 ? -1 : 0;
/** Can anything be stacked on it? */
export const stacks = (d: PartDef) => d.top || d.bottom || !!d.nodes;

/** Nobody can be in it until it is open: a packed pod, an inflatable room. */
export const packs = (d: PartDef) => !!d.inflates || !!d.unfolds;
/** Is this part, if any, one of those and not all the way open (open: 0 shut .. 1 open)? */
export const packedUp = (id: string | undefined, open: number) =>
  id !== undefined && open < 1 && packs(partDef(id));
/** A probe core: flies a ship with nobody aboard. */
export const isProbe = (d: PartDef) => d.kind === "pod" && !d.crew;
/** It flies a ship with nobody in it: a probe core, or a cabin that needs none aboard (crew.needs 0). */
export const fliesAlone = (d: PartDef) => isProbe(d) || d.crew?.needs === 0;

/** Skin temperature limits by kind, K: aluminium structure ~1250, nozzle extensions and nose caps higher. */
const KIND_TEMP: Record<PartKind, number> = {
  part: 1300,
  pod: 1500,
  tank: 1250,
  engine: 1250,
  solid: 1250,
  decoupler: 1300,
  radial: 1300,
  nose: 1700,
  adapter: 1300,
  leg: 1300,
  chute: 1400,
  fairing: 1500,
  light: 1300,
  rcs: 1400,
  mono: 1250,
  fin: 1500,
  dock: 1400,
  shield: 1300,
};
/** g a part takes before it breaks off, by kind. */
const KIND_G: Record<PartKind, number> = {
  part: 12,
  pod: 25,
  tank: 12,
  engine: 16,
  solid: 18,
  decoupler: 15,
  radial: 12,
  nose: 20,
  adapter: 14,
  leg: 12,
  chute: 25,
  fairing: 10,
  light: 15,
  rcs: 15,
  mono: 12,
  fin: 12,
  dock: 12,
  shield: 30,
};
export const gLimit = (d: PartDef) =>
  Math.round((d.maxG ?? KIND_G[d.kind]) * difficulty().g * 10) / 10;
/**
 * What a wing takes in this world, Pa: `air`, the push of the air it flies through (it goes by that and not by speed, so high up
 * it may go faster), and `lift`. Infinity: its file doesn't say (a fin, a tail).
 */
export function wingLimits(d: PartDef) {
  const { fast, takes } = d.fin ?? {};
  const { g } = difficulty();
  return {
    air: fast ? (1.225 / 2) * fast * fast * g : Infinity,
    lift: takes ? takes * g : Infinity,
  };
}
export { crashOf } from "../sim/limits";
/** A capsule's underside once its own thin layer of ablator is gone: a normal reentry from orbit goes well past this. */
const BARE_TEMP = 900;
/** The same, as this world's difficulty has it. */
export const bareTemp = () => BARE_TEMP * difficulty().heatLimit;
/** The underside of a part, m². */
export const faceArea = (d: PartDef) => Math.PI * d.rBot * d.rBot;
/**
 * kg of ablator per m² of a part's underside when new. A file says how much; a shield or capsule that doesn't (a mod's, an
 * imported one) has what ours have, and no shield more than four tenths of what it weighs.
 */
export const ablatorOf = (d: PartDef): number =>
  d.ablator ?? (shieldLoad(d) || (d.kind === "pod" ? p0.ablator : 0));
/** What the charring face of a thin layer takes, where its file doesn't say (shieldTemp): pod.capsule.json has the source. */
const LAYER_TEMP = 2800;
/** Temperature limit of a part's top or bottom face, whichever meets the airflow. worn: its ablator is gone. */
export const tempLimit = (
  d: PartDef,
  face: "top" | "bottom",
  worn = false,
): number => Math.round(madeFor(d, face, worn) * difficulty().heatLimit);
/** The same as the part is made, whatever the difficulty. */
function madeFor(d: PartDef, face: "top" | "bottom", worn: boolean): number {
  if (face === "bottom" && !worn && ablatorOf(d) > 0)
    return d.shieldTemp ?? LAYER_TEMP;
  if (face === "bottom" && (d.kind === "engine" || d.kind === "solid"))
    return 1900; // nozzle
  if (face === "bottom" && d.kind === "pod") return d.maxTemp ?? BARE_TEMP; // the hull's own underside
  return d.maxTemp ?? KIND_TEMP[d.kind];
}

export const PART = new Map(PARTS.map((p) => [p.id, p]));
// The shaped wings' kinds, so that a name of one is a part of the game where names are looked up by their base.
for (const d of planBases((x) => PART.get(x))) PART.set(d.id, d);
/** The parts of a mod added while the game runs (plugins/live.ts). Only new ones: one there already stays as it is until the game loads again. */
export function addParts(id: string): PartDef[] {
  const fresh = settled(partsOfMod(id).filter((d) => !PART.has(d.id)));
  for (const d of fresh) {
    PARTS.push(d);
    PART.set(d.id, d);
  }
  return fresh;
}
/** Parts of the mods in our registry that are off here: known for drawing other players' ships, and nothing else (the builder and the workers never see them). Filled by plugins/guests.ts. */
export const GUEST = new Map<string, PartDef>();
/** Is this part from a mod that is neither in the game nor in the registry? Only its owner has it. */
export const isOutside = (d: PartDef) => !!d.plugin && !REGISTRY.has(d.plugin);
/** Versions of parts, made when first asked for. Not more than this many at once: strangers' ships ask for them too. */
const MADE = new Map<string, PartDef>();
const MOST_MADE = 1000;
/** Stand-ins, apart, so that strangers' ships can't push real versions out. */
const STOOD = new Map<string, PartDef>();
export const partDef = (id: string): PartDef => {
  const d = PART.get(id) ?? MADE.get(id) ?? GUEST.get(id);
  if (d) return d;
  const size = scaleOf(id);
  if (size !== 1 && unscaled(id) !== id) {
    const made = scaledDef(partDef(unscaled(id)), size);
    if (MADE.size >= MOST_MADE) MADE.delete(MADE.keys().next().value!);
    MADE.set(id, made);
    return made;
  }
  if (isStandId(id) || isPlanId(id)) {
    // checked every time it is made: the name came from a stranger
    const s =
      STOOD.get(id) ??
      (isStandId(id) ? standDef(id) : planDef(id, (x) => PART.get(x)));
    if (!s) throw new Error(`Unknown part ${id.slice(0, 40)}`);
    if (!STOOD.has(id)) {
      if (STOOD.size >= MOST_MADE) STOOD.delete(STOOD.keys().next().value!);
      STOOD.set(id, s);
    }
    return s;
  }
  let v: PartDef | null = null;
  try {
    v = readVersion(id, true);
  } catch (e) {
    console.warn(`${id}: ${(e as Error).message}. The usual version is used`);
  } // choices that only together don't work
  v =
    v ??
    PART.get(id.split("@", 1)[0]) ??
    GUEST.get(id.split("@", 1)[0]) ??
    null;
  if (!v) throw new Error(`Unknown part ${id}`);
  if (v.id !== id)
    console.warn(`${id}: there is no such version any more, so it is ${v.id}`);
  if (MADE.size >= MOST_MADE) MADE.delete(MADE.keys().next().value!);
  MADE.set(id, v);
  return v;
};
/** Is there a part by exactly this name? */
export const hasPart = (id: string): boolean => {
  if (PART.has(id) || GUEST.has(id) || MADE.get(id)?.id === id) return true;
  if (isStandId(id)) return !!standDef(id);
  if (isPlanId(id)) return !!planDef(id, (x) => PART.get(x));
  if (unscaled(id) !== id) return scaleOf(id) !== 1 && hasPart(unscaled(id));
  try {
    return !!readVersion(id) && partDef(id).id === id;
  } catch {
    return false;
  }
};
/** A design with every part's name as it is now: a version that has gone from its mod becomes the nearest there is, or nobody else could read it. */
export const renamed = <
  C extends {
    parts: { part: string }[];
    loose?: { parts: { part: string }[] }[];
  },
>(
  c: C,
): C => {
  for (const p of [...c.parts, ...(c.loose ?? []).flatMap((l) => l.parts)]) {
    if (p.part.includes("@") && PART.has(p.part.split("@", 1)[0]))
      p.part = partDef(p.part).id;
  }
  return c;
};
/** The part it is, whichever version. */
export const usual = (d: PartDef) => d.base ?? d.id;

export const CATEGORIES: { name: string; kinds: PartKind[] }[] = [
  { name: "Command", kinds: ["pod", "shield"] },
  { name: "Propellant", kinds: ["tank", "mono"] },
  { name: "Engines", kinds: ["engine", "solid"] },
  { name: "Structure", kinds: ["decoupler", "radial", "adapter", "leg"] },
  { name: "Aero", kinds: ["nose", "fin", "fairing"] },
  { name: "Utility", kinds: ["chute", "dock", "rcs", "light", "part"] },
];
for (const { category } of PARTS) {
  if (category && !CATEGORIES.some((c) => c.name === category))
    CATEGORIES.push({ name: category, kinds: [] });
}
/** Where a leg's sole is, part axes, and how far the leg gives, m. */
export const footOf = (d: PartDef) => d.foot ?? FOOT;
const FOOT: NonNullable<PartDef["foot"]> = { at: [1.1, 0, 0], travel: 0.35 };
/** It folds with the landing gear (G). */
export const folds = (d: PartDef) => d.modules?.deploy?.group === "gear";
export const categoryOf = (d: PartDef) =>
  d.category ?? CATEGORIES.find((c) => c.kinds.includes(d.kind))?.name ?? "";
