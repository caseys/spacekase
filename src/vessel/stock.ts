import {
  lowHeight,
  steepTo,
  TELLUS,
  thinTo,
  toldKm,
  WORLDS,
} from "../sim/bodies";
import { FLAP_STEPS } from "../sim/aero";
import { flatAbove, levelBy, topOff } from "../sim/climb";
import { DIP_AIR } from "../sim/goHome";
import { rotY, type Vec3 } from "../sim/vec";
import type { Surface } from "../terrain/ground";
import { nodeOf, PART, partDef } from "./catalog";
import {
  autoStage,
  boxFace,
  compactStages,
  compile,
  nextId,
  ring,
  stackOn,
  surfacePose,
  type Craft,
  type CraftPart,
} from "./craft";
import { approachSpeed, flapsOf, planeFacts, withFlaps } from "./plane";

// The ships that come with the game: how each is put together, and what it is for.

/** Boosters of `parts` (bottom up) round `to` on side decouplers, their feet `up` above the bottom of it. Returns each one's parts. */
function strapOn(
  c: Craft,
  to: CraftPart,
  parts: string[],
  n: number,
  up: number,
  sym: number,
  by = "dec.radial",
  turn = 0,
): CraftPart[][] {
  const first = partDef(parts[0]);
  const half = first.h / 2;
  return ring(c, to, by, n, up + half, sym, turn).map((dec) => {
    const u = rotY([1, 0, 0], dec.rot);
    const face = partDef(by).srfR;
    const at = surfacePose(
      parts[0],
      [
        dec.pos[0] + u[0] * face,
        to.pos[1] + up + half,
        dec.pos[2] + u[2] * face,
      ],
      u,
    );
    const out: CraftPart[] = [
      {
        id: nextId(c),
        part: parts[0],
        parent: dec.id,
        node: "surface",
        pos: at.pos,
        rot: at.rot,
        ...(at.roll ? { roll: at.roll } : {}),
        stage: -1,
        sym: sym + 1,
      },
    ];
    c.parts.push(out[0]);
    parts.slice(1).forEach((q, i) => {
      const p = stackOn(c, out[i], q, "top");
      p.sym = sym + 2 + i;
      out.push(p);
    });
    return out;
  });
}
/** Parts one below the other, under `to`. Returns the last. */
const stack = (c: Craft, to: CraftPart | null, ...parts: string[]) =>
  parts.reduce<CraftPart | null>((p, d) => stackOn(c, p, d), to)!;

/**
 * Paints of their own for some tanks, counted from the top, where the ship's mode (render/paints.ts) is wrong for them: it
 * puts the bold shape on the top tank of the first stage, and roll blocks there stand halfway up a stage of several.
 */
function ownPaint(c: Craft, paints: Record<number, string>) {
  const tanks = c.parts.filter((p) => partDef(p.part).kind === "tank");
  for (const [i, id] of Object.entries(paints)) tanks[+i].paint = `core.${id}`;
}
/** One seat to orbit, in two stages. More: with thrusters and fuel to change the orbit it is in. */
function pathfinder(more = false): Craft {
  const c: Craft = {
    name: more ? "Pathfinder II" : "Pathfinder I",
    parts: [],
    told: true,
    theme: "core.ship.roll",
  };
  const cap = stackOn(c, null, "pod.capsule");
  stackOn(c, cap, "chute.main", "top");
  const upper = stack(
    c,
    cap,
    "shield.S",
    "dec.S",
    more ? "tank.h6" : "tank.k2",
  );
  ring(c, upper, "gen.cell", 1, 1.2, 0);
  if (more) ring(c, upper, "rcs.quad", 4, 4, 2, Math.PI / 4);
  // (without that little one the first stage takes the light ship so fast so soon that a minute is left to burn at the top)
  const engine = more
    ? ["tank.kXM2@holds=hydrolox", "eng.rl10"]
    : ["tank.kXM2", "eng.v120"];
  const lower = stack(c, upper, ...engine, "dec.S", "tank.k6");
  stackOn(c, lower, "eng.k420");
  ring(c, lower, more ? "fin.steer" : "fin.delta", 4, 0.7, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** Three seats to a station and back: a docking port on its nose, thrusters all round, and fuel for the meeting. */
function tern(): Craft {
  const c: Craft = { name: "Tern", parts: [], told: true };
  const cap = stackOn(c, null, "pod.capsule3");
  stackOn(c, stackOn(c, cap, "chute.heavy", "top"), "dock.S", "top");
  const mono = stack(c, cap, "shield.L", "dec.L", "adapt.LS", "mono.S");
  const upper = stack(c, mono, "adapt.SM", "tank.hM8");
  ring(c, upper, "rcs.quad", 4, 7.5, 1, Math.PI / 4);
  ring(c, upper, "solar.panel", 2, 3, 2);
  const lower = midStage(c, upper);
  ring(c, lower, "fin.steer", 6, 0.75, 3, Math.PI / 4);
  autoStage(c);
  return c;
}
/**
 * The hydrogen engine under a 2.4 m tank, and the first stage of the middle-sized ships below it: one engine on two long tanks,
 * 31 t of Kerolox, for 25 to 29 t on top. Returns its lowest tank.
 */
function midStage(c: Craft, to: CraftPart): CraftPart {
  const low = stack(
    c,
    to,
    "eng.h430",
    "dec.M",
    "adapt.MS",
    "tank.k6",
    "tank.k6",
  );
  stackOn(c, low, "eng.k1");
  return low;
}
/** The same for the wide ones, 2.4 m all the way: 54 t of Kerolox, for about 40 t on top. */
function wideStage(c: Craft, to: CraftPart): CraftPart {
  const low = stack(c, to, "eng.h430", "dec.M", "tank.kM4", "tank.kM8");
  stackOn(c, low, "eng.k1600");
  return low;
}
/** And for what is 3.7 m wide: 61 t of Kerolox, for about 41 t on top. */
function broadStage(c: Craft, to: CraftPart): CraftPart {
  const low = stack(
    c,
    to,
    "eng.h430",
    "dec.L",
    "tank.kL4",
    "adapt.LM",
    "tank.kM4",
  );
  stackOn(c, low, "eng.k1600");
  return low;
}
/** Round Selene and home, with a science module. */
function heavy(): Craft {
  const c: Craft = {
    name: "Pathfinder H",
    parts: [],
    told: true,
    theme: "core.ship.roll",
  };
  const cap = stackOn(c, null, "pod.capsule");
  stackOn(c, cap, "chute.main", "top");
  const upper = stack(c, cap, "shield.S", "dec.S", "lab.S", "tank.h6");
  ring(c, upper, "gen.cell", 1, 1.2, 0);
  // Its engine lights five times, and the trip takes them all: the thrusters are for what has to be put right on the way.
  ring(c, upper, "rcs.quad", 4, 4, 2, Math.PI / 4);
  const low = midStage(c, stack(c, upper, "adapt.SM", "tank.hM8"));
  ring(c, low, "fin.steer", 4, 0.75, 12, Math.PI / 4); // its cabin up there catches the wind
  ownPaint(c, { 2: "bars", 3: "roll-bars" });
  autoStage(c);
  return c;
}
/** The lander for either moon: it flies to orbit folded inside a fairing, on a wide rocket with a hydrogen stage that takes it on to the moon. */
function lander(): Craft {
  const c: Craft = {
    name: "Pathfinder L",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const cap = stackOn(c, null, "pod.capsule");
  stackOn(c, cap, "chute.main", "top");
  const top = stack(c, cap, "shield.S", "dec.S", "tank.sXM2");
  const t = stack(c, top, "tank.s2");
  // The wide tank is the lower one: on the narrow one the legs stand too close, and it tips over on a slope.
  // Four legs low on the lower tank; feet end 2 m below it, under the engine bell.
  ring(c, t, "leg.level", 4, 0.3, 9, Math.PI / 4);
  // Two floodlights between the legs, aimed at the ground, and a pair of red beacons up top, flashing together.
  ring(c, t, "light.landing", 2, 0.9, 10);
  ring(c, top, "light.strobe", 2, 1.7, 11);
  // Rungs under the hatch, from the capsule's own down past both tanks.
  for (const [tank, y] of [
    [top, 1.65],
    [top, 0.55],
    [t, 1.35],
    [t, 0.15],
  ] as const)
    ring(c, tank, "ladder.fixed", 1, y, 0, Math.PI / 2);
  ring(c, top, "gen.cell", 1, 1.2, 0, Math.PI * 1.5);
  const hydrogen = stack(
    c,
    t,
    "eng.lmde",
    "dec.S",
    "fair.S",
    "tank.k2@holds=hydrolox",
    "adapt.SM",
    "tank.hM8",
    "tank.kM4@holds=hydrolox",
  );
  const core = wideStage(c, hydrogen);
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}
/** The Selene lander with a crate where its crew sat, for a base there. It goes one way, so it needs a smaller rocket. */
function mule(): Craft {
  const c: Craft = {
    name: "Mule",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const probe = stackOn(c, null, "pod.probe");
  const t = stack(c, probe, "crate.S", "tank.s2");
  ring(c, t, "leg.level", 4, 0.3, 9, Math.PI / 4);
  ring(c, t, "light.landing", 2, 0.9, 10);
  ring(c, t, "light.strobe", 2, 1.7, 11);
  ring(c, t, "gen.cell", 1, 1.2, 0, Math.PI * 1.5);
  const hydrogen = stack(
    c,
    t,
    "eng.lmde",
    "dec.S",
    "fair.S",
    "adapt.SM",
    "tank.hM8",
  );
  const core = stack(c, hydrogen, "eng.h430", "dec.M", "tank.kM8");
  stackOn(c, core, "eng.rs27");
  ring(c, core, "fin.steer", 6, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}
/** An engine plate under `to`, with one of these on each of its mounts. Returns the plate, for the decoupler under it. */
function onPlate(
  c: Craft,
  to: CraftPart,
  part: string,
  engine: string,
  sym: number,
) {
  const plate = stackOn(c, to, part);
  for (const [node, n] of Object.entries(partDef(part).nodes!)) {
    if (!node.startsWith("engine")) continue;
    const e = stackOn(c, plate, engine);
    e.node = node;
    e.pos = [n.at[0], plate.pos[1] + n.at[1] - partDef(engine).h, n.at[2]];
    e.sym = sym;
  }
  return plate;
}
/**
 * A lander with nobody aboard, for worlds with air and without: a shield under its engine for the way in, and a parachute. Returns
 * the decoupler it stands on.
 */
function probeLander(c: Craft): CraftPart {
  const probe = stackOn(c, null, "pod.probeXM");
  minding(stackOn(c, probe, "chute.stackXS", "top"));
  const wheels = stack(c, probe, "rw.XM"); // its own are too weak to turn all that is under it
  const body = stack(c, wheels, "bat.XM", "adapt.XMXS");
  // Low and wide: two tanks at the sides of the one in the middle, and a leg on each side.
  const t = stackOn(c, body, "tank.sXS1");
  const sides = ring(c, t, "tank.sXS1", 2, 0.5, 8);
  for (const [i, tank] of [...sides, t, t].entries()) {
    const a = [0, Math.PI, Math.PI / 2, -Math.PI / 2][i];
    onSide(c, tank, "leg.level", a, 0.3, 9);
    delete c.parts.at(-1)!.mirror;
  }
  ring(c, body, "gen.rtg", 2, 0.1, 1); // one alone falls a little short of what the wheels draw
  return stack(c, t, "eng.lmde", "dec.S", "shield.S", "dec.S");
}
/** That lander, and a stage for the way there on two that take it to orbit. */
function dipper(): Craft {
  const c: Craft = {
    name: "Dipper",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  // This engine can be lit fifteen times: there and down take seven burns or more.
  const far = stack(
    c,
    probeLander(c),
    "fair.S",
    "tank.h6",
    "eng.rl10",
    "dec.S",
  );
  const core = midStage(
    c,
    stack(c, far, "tank.k2@holds=hydrolox", "adapt.SM", "tank.hM8"),
  );
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}
const LEGS_APART = 0.9; // rad to either side of straight out: the six feet stand nearly evenly round it
/**
 * What lands on a world with some weight and takes off again, under `top`: a tank and an engine in the middle, and three like
 * it round it, two levelling legs on each. Those three empty first and are let go on the way up. Returns the middle tank and engine.
 */
function fourTanks(c: Craft, top: CraftPart) {
  const mid = stackOn(c, top, "tank.s2");
  // The hatch and its ladder are at a quarter turn: the three leave that side open.
  const from = Math.PI / 2 + Math.PI / 3;
  strapOn(c, mid, ["tank.s2", "nose.S"], 3, 0, 6, "dec.radial", from).forEach(
    ([pod], i) => {
      stackOn(c, pod, "eng.lmde").sym = 9;
      const turn = from + (i * 2 * Math.PI) / 3;
      // (two on each: under full tanks one alone gives way at 3 m/s)
      for (const a of [-LEGS_APART, LEGS_APART]) {
        onSide(c, pod, "leg.level", turn + a, 0.3, 10);
        delete c.parts.at(-1)!.mirror;
      }
      c.parts.find((p) => p.id === pod.parent)!.feeds = true;
    },
  );
  return { mid, engine: stackOn(c, mid, "eng.lmde") };
}
/** One person down on Ochre and home: the lander that comes back is one stage, and a hydrogen stage takes it there. */
function osprey(): Craft {
  const c: Craft = {
    name: "Osprey",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const cap = stackOn(c, null, "pod.capsule");
  stackOn(c, cap, "chute.main", "top");
  const { mid, engine } = fourTanks(c, stack(c, cap, "shield.S", "dec.S"));
  // Rungs from the capsule's own down to where it is a short hop to the ground.
  for (const y of [1.75, 0.35])
    ring(c, mid, "ladder.fixed", 1, y, 0, Math.PI / 2);
  // Two parachutes for Ochre between the tanks: let go on the ground, for open they would hold it back on the way up.
  const side = [7 / 6, 11 / 6].flatMap((a) => {
    ring(c, mid, "gen.rtg", 1, 0.6, 5, a * Math.PI);
    return strapOn(
      c,
      mid,
      ["chute.side"],
      1,
      1.3,
      12,
      "dec.radial",
      a * Math.PI,
    ).flat();
  });
  // One long first stage takes it nearly to orbit; the engine above it can be lit five times.
  const far = stack(
    c,
    engine,
    "dec.S",
    "adapt.SL",
    "fair.L",
    "tank.kL8@holds=hydrolox",
    "tank.kL2@holds=hydrolox",
    "eng.h430",
  );
  const low = stack(
    c,
    far,
    "dec.L",
    "tank.kL2",
    "tank.kL8",
    "adapt.LXL",
    "tank.kXL12",
  );
  stackOn(c, low, "eng.k9");
  ring(c, low, "tail.fin.XL", 4, 2.1, 12, Math.PI / 4); // what stands on it is wide and light: smaller ones turn it over at 14 km
  autoStage(c);
  // After the landing engines: Space opens those two, then lets them go, then the three tanks.
  const held = side.map((p) => c.parts.find((d) => d.id === p.parent)!);
  const at = held[0].stage;
  for (const p of c.parts) if (p.stage >= at && !held.includes(p)) p.stage += 2;
  for (const p of side) p.stage = at;
  for (const d of held) d.stage = at + 1;
  return c;
}
/** A space tug: a docking port, thrusters and a hydrogen stage, put into orbit with its tank full. */
function drover(): Craft {
  const c: Craft = {
    name: "Drover",
    parts: [],
    told: true,
    theme: "core.ship.spear",
  };
  const probe = stackOn(c, null, "pod.probe");
  stackOn(c, probe, "dock.S", "top");
  ring(c, probe, "light.dock", 2, 0.25, 1);
  const fore = stack(c, probe, "mono.S", "tank.h6");
  ring(c, fore, "rcs.quad", 4, 5.5, 2, Math.PI / 4);
  const tank = stack(c, fore, "tank.k2@holds=hydrolox");
  ring(c, tank, "rcs.quad", 4, 0.5, 3, Math.PI / 4);
  ring(c, tank, "gen.rtg", 1, 1.4, 0);
  // Two stages take it up, so that it is up there with its own tanks full.
  const up = stack(
    c,
    tank,
    "eng.rl10",
    "dec.S",
    "fair.S",
    "adapt.SM",
    "tank.hM8",
  );
  const core = midStage(c, up);
  ring(c, core, "fin.steer", 4, 0.7, 4, Math.PI / 4);
  autoStage(c);
  return c;
}
/** A probe on a hydrogen stage, under a fairing. */
function farseer(): Craft {
  const c: Craft = {
    name: "Farseer",
    parts: [],
    told: true,
    theme: "core.ship.spear",
  };
  const upper = stack(
    c,
    null,
    "pod.probe",
    "tank.k2@holds=hydrolox",
    "tank.h6",
  );
  ring(c, upper, "gen.rtg", 1, 5, 0);
  const low = stack(c, upper, "eng.rl10", "dec.S", "fair.S", "tank.k6");
  stackOn(c, low, "eng.k420");
  ring(c, low, "fin.delta", 8, 0.7, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** Three seats and a living module, for months between the planets: three nuclear engines and two tanks of hydrogen, lifted to orbit by one big Kerolox stage. */
function colossus(): Craft {
  const c: Craft = {
    name: "Colossus",
    parts: [],
    told: true,
    theme: "core.ship.solid",
  };
  const cap = stackOn(c, null, "pod.capsule3");
  stackOn(c, cap, "chute.heavy", "top");
  const home = stack(c, cap, "shield.L", "dec.L", "adapt.LS", "hab.S");
  // Nobody starts in the module: it stays behind when the capsule comes home.
  c.crew = { [home.id]: [null, null, null] };
  const fore = stack(c, home, "adapt.SL", "tank.kL4@holds=hydrogen");
  // For the last corrections on the way home: its engines are too strong for them.
  ring(c, fore, "rcs.quad", 4, 2, 4, Math.PI / 4);
  ring(c, fore, "mono.side", 2, 2, 6);
  const tank = stack(c, fore, "adapt.LXL", "tank.lXL20");
  ring(c, tank, "solar.wing", 2, 17, 1);
  ring(c, tank, "gen.cell", 1, 16, 0, Math.PI / 2);
  ring(c, tank, "rad.S", 2, 13, 3, Math.PI / 2); // for the reactors, between the wings
  const mount = stackOn(c, tank, "mount.XL");
  // Three in a row: the shroud on the decoupler under the middle one goes round them all.
  const [, , middle] = ["engine1", "engine3", "engine5"].map((node) => {
    const at = partDef(mount.part).nodes![node].at;
    const p = stackOn(c, mount, "eng.nerva");
    p.node = node;
    p.pos = [at[0], mount.pos[1] - partDef(p.part).h, at[2]];
    p.sym = node === "engine5" ? 0 : 2;
    return p;
  });
  const low = stack(c, middle, "dec.XL", "tank.kXL12");
  stackOn(c, low, "eng.k9");
  // Its light tanks catch the wind: without them it turns over. With heavier ones it is still so low at burnout that the air breaks it.
  ring(c, low, "tail.fin.plan_5_2_6_2.5", 8, 2.1, 5, Math.PI / 8);
  autoStage(c);
  return c;
}
/** Dipper's lander on a nuclear stage, for the worlds that are too far for Dipper. */
function petrel(): Craft {
  const c: Craft = {
    name: "Petrel",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const load = stack(c, probeLander(c), "fair.S", "adapt.SL");
  const long = stackOn(c, load, "tank.lL16");
  ring(c, long, "rad.S", 2, 3, 3, Math.PI / 2); // for the reactor, or it burns up in a long burn; low, out of the air that heats the nose
  const tank = stackOn(c, long, "tank.kL4@holds=hydrogen");
  const up = stack(
    c,
    tank,
    "eng.nerva2",
    "dec.L",
    "tank.kL2@holds=hydrolox",
    "tank.kL2@holds=hydrolox",
  );
  const core = broadStage(c, up);
  ring(c, core, "tail.fin.L", 4, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}

/** Two seats, a battery, a cargo bed and four wheels: it starts on the ground beside the pad. */
function rambler(): Craft {
  const c: Craft = {
    name: "Rambler",
    parts: [],
    told: true,
    theme: "core.ship.chevron",
  };
  const frame = stackOn(c, null, "frame.M");
  const put = (
    part: string,
    to: CraftPart,
    node: string,
    pos: Vec3,
    sym = 0,
  ) => {
    const p: CraftPart = {
      id: nextId(c),
      part,
      parent: to.id,
      node,
      pos,
      rot: 0,
      stage: -1,
      sym,
    };
    c.parts.push(p);
    return p;
  };
  const deck = (part: string, node: string) =>
    put(part, frame, node, [...nodeOf(partDef("frame.M"), node)!.at]);
  deck("seat.open", "frontLeft");
  deck("seat.open", "frontRight");
  const battery = deck("bat.deck", "middle");
  put("rollbar.rover", battery, "top", [
    0,
    battery.pos[1] + partDef("bat.deck").h,
    0,
  ]);
  deck("bed.rover", "rear");
  const side = (part: string, x: number, z: number, sym: number) => {
    const f = boxFace(frame, partDef("frame.M"), [x, 0, z]);
    const at = surfacePose(part, f.p, f.n);
    c.parts.push({
      id: nextId(c),
      part,
      parent: frame.id,
      node: "surface",
      pos: at.pos,
      rot: at.rot,
      ...(at.roll ? { roll: at.roll } : {}),
      stage: -1,
      sym,
    });
  };
  for (const z of [1.25, -1.25])
    for (const x of [1, -1]) side("wheel.rover", x, z, 2);
  for (const x of [0.55, -0.55]) side("light.head", x, 2, 3);
  return c;
}

/** A two-seat rover cab, a cargo bed and two batteries behind it, a generator on the cab's back, six wheels. */
function nomad(): Craft {
  const c: Craft = {
    name: "Nomad",
    parts: [],
    told: true,
    theme: "core.ship.roll",
  };
  const frame = stackOn(c, null, "frame.L");
  const put = (part: string, to: CraftPart, node: string, pos: Vec3) => {
    const p: CraftPart = {
      id: nextId(c),
      part,
      parent: to.id,
      node,
      pos,
      rot: 0,
      stage: -1,
      sym: 0,
    };
    c.parts.push(p);
    return p;
  };
  const deck = (part: string, node: string) =>
    put(part, frame, node, [...nodeOf(partDef("frame.L"), node)!.at]);
  const cab = deck("pod.duo@shape=wide", "front");
  deck("bat.deck", "middleLeft");
  deck("bat.deck", "middleRight");
  deck("bed.rover", "rear");
  const side = (
    to: CraftPart,
    part: string,
    x: number,
    z: number,
    sym: number,
  ) => {
    const f = boxFace(to, partDef(to.part), [x, 0, z]);
    const at = surfacePose(part, f.p, f.n);
    put(part, to, "surface", at.pos).rot = at.rot;
    c.parts[c.parts.length - 1].sym = sym;
  };
  for (const z of [1.9, 0, -1.9])
    for (const x of [2, -2]) side(frame, "wheel.medium", x, z, 2);
  side(cab, "gen.rtg", -1.1, -2, 0);
  // A ladder under the door, folded away: open, it goes down to just over the ground.
  side(cab, "ladder.telescopic@length=short", 2, cab.pos[2] - 0.76, 0);
  c.parts[c.parts.length - 1].pos[1] = 0.21;
  return c;
}

/** Something on the side of a part that stands in a stack: a: round from +X (-π/2: under the belly, as it flies), y: up the part, sym: its group, a pair left and right. */
function onSide(
  c: Craft,
  to: CraftPart,
  part: string,
  a: number,
  y: number,
  sym: number,
) {
  const d = partDef(to.part);
  const r = d.rBot + (d.rTop - d.rBot) * (y / d.h);
  const u = rotY([1, 0, 0], a);
  const at = surfacePose(
    part,
    [to.pos[0] + u[0] * r, to.pos[1] + y, to.pos[2] + u[2] * r],
    u,
  );
  c.parts.push({
    id: nextId(c),
    part,
    parent: to.id,
    node: "surface",
    pos: at.pos,
    rot: at.rot,
    stage: -1,
    sym,
    ...(sym ? { mirror: "x" as const } : {}),
  });
}
const BELLY = -Math.PI / 2;
const BACK = Math.PI / 2;
/** A light propeller plane: straight wings, three wheels, slow and forgiving. */
function swift(): Craft {
  const c: Craft = {
    name: "Swift",
    parts: [],
    told: true,
    theme: "core.ship.solid",
  };
  const seat = stackOn(c, null, "cockpit.open");
  stackOn(c, seat, "prop.piston", "top");
  const tank = stackOn(c, seat, "fuse.tank");
  const tail = stackOn(c, tank, "fuse.tail");
  for (const a of [0, Math.PI]) onSide(c, seat, "wing.straight.S", a, 0.3, 1);
  for (const a of [0, Math.PI]) onSide(c, tail, "tail.plane.S", a, 0.5, 2);
  onSide(c, tail, "tail.fin.S", BACK, 0.6, 0);
  onSide(c, seat, "gear.nose.S", BELLY, 1.6, 0);
  for (const a of [-0.35, 0.35])
    onSide(c, seat, "gear.main.S", BELLY + a, 0.1, 3);
  onSide(c, tank, "sci.scoop", BELLY + 0.5, 0.4, 0);
  autoStage(c);
  return c;
}
/** The one that carries: four passengers behind a closed cockpit, or two tonnes in the hold between its wings. */
function heron(): Craft {
  const c: Craft = {
    name: "Heron",
    parts: [],
    told: true,
    theme: "core.ship.roll",
  };
  const seat = stackOn(c, null, "cockpit.closed");
  stackOn(c, seat, "prop.turbo", "top");
  const cabin = stackOn(c, seat, "fuse.cabin");
  const hold = stackOn(c, cabin, "fuse.hold");
  const tank = stackOn(c, hold, "fuse.tank");
  const tail = stackOn(c, tank, "fuse.tail");
  for (const a of [0, Math.PI]) onSide(c, hold, "wing.straight.L", a, 2.1, 1);
  for (const a of [0, Math.PI]) onSide(c, tail, "tail.plane.L", a, 0.2, 2);
  for (const a of [-0.5, 0.5]) onSide(c, tail, "tail.fin.S", BACK + a, 0.3, 4);
  onSide(c, seat, "gear.nose.L", BELLY, 1.5, 0);
  for (const a of [-0.7, 0.7])
    onSide(c, hold, "gear.main.L", BELLY + a, 0.2, 3);
  onSide(c, tank, "sci.scoop", BELLY, 0.4, 0);
  onSide(c, tail, "sci.bottle", BELLY, 0.2, 0);
  autoStage(c);
  return c;
}
/** A light jet with swept wings. */
function kestrel(): Craft {
  const c: Craft = {
    name: "Kestrel",
    parts: [],
    told: true,
    theme: "core.ship.spear",
  };
  const seat = stackOn(c, null, "cockpit.jet");
  stackOn(c, seat, "intake.nose", "top");
  const fore = stackOn(c, seat, "fuse.tank");
  const tank = stackOn(c, fore, "fuse.tank");
  const aft = stackOn(c, tank, "fuse.tank");
  const jet = stackOn(c, aft, "jet.small");
  for (const a of [0, Math.PI]) onSide(c, aft, "wing.swept.L", a, 0.6, 1);
  for (const a of [0, Math.PI]) onSide(c, jet, "tail.plane.L", a, 0.1, 2);
  onSide(c, jet, "tail.fin.L", BACK, 0, 0);
  onSide(c, seat, "gear.nose.L", BELLY, 1.2, 0);
  for (const a of [-0.5, 0.5])
    onSide(c, aft, "gear.main.L", BELLY + a, 0.05, 3); // behind its mass with the tanks empty too, or it sits down on its tail
  autoStage(c);
  return c;
}

/** A supersonic delta: an afterburning jet, two long tanks, and wings that are half the plane. */
function peregrine(): Craft {
  const c: Craft = {
    name: "Peregrine",
    parts: [],
    told: true,
    theme: "core.ship.chevron",
  };
  const seat = stackOn(c, null, "cockpit.jet");
  stackOn(c, seat, "intake.nose", "top");
  const fore = stackOn(c, seat, "fuse.tank.L");
  const aft = stackOn(c, fore, "fuse.tank.L");
  const jet = stackOn(c, aft, "jet.after");
  for (const a of [0, Math.PI])
    onSide(c, aft, "wing.delta.L@tank=half", a, 0.6, 1);
  for (const a of [0, Math.PI]) onSide(c, jet, "tail.plane.L", a, 0, 2);
  onSide(c, jet, "tail.fin.L", BACK, 0, 0);
  onSide(c, seat, "gear.nose.L", BELLY, 1.2, 0);
  for (const a of [-0.55, 0.55]) onSide(c, jet, "gear.main.L", BELLY + a, 3, 3);
  autoStage(c);
  return c;
}
/** The big carrier, in 1.8 m parts: six tonnes in the hold between its wings. */
function albatross(): Craft {
  const c: Craft = {
    name: "Albatross",
    parts: [],
    told: true,
    theme: "core.ship.solid",
  };
  const seat = stackOn(c, null, "cockpit.closed.S");
  stackOn(c, seat, "intake.nose.S", "top");
  const fore = stackOn(c, seat, "fuse.tank.S");
  const hold = stackOn(c, fore, "fuse.hold.S");
  const jet = stackOn(c, hold, "jet.small.S");
  for (const a of [0, Math.PI])
    onSide(c, hold, "wing.plan_4_1.7_7.8_2.4_w_f_0.4", a, 1.9, 1);
  for (const a of [0, Math.PI])
    onSide(c, jet, "tail.plane.plan_2.9_1.3_3.8_1.6", a, 0, 2);
  onSide(c, jet, "tail.fin.L", BACK, 0, 0);
  onSide(c, seat, "gear.nose.L", BELLY, 1.6, 0);
  for (const a of [-0.6, 0.6])
    onSide(c, hold, "gear.main.L", BELLY + a, 0.7, 3);
  autoStage(c);
  return c;
}

/** An electric plane: batteries in the body, long wings, and panels that open on the ground to fill them again. */
function moth(): Craft {
  const c: Craft = {
    name: "Moth",
    parts: [],
    told: true,
    theme: "core.ship.roll",
  };
  const seat = stackOn(c, null, "cockpit.closed");
  stackOn(c, stackOn(c, seat, "adapt.XSXM", "top"), "prop.electric", "top");
  const front = stack(c, seat, "bat.XM", "bat.XM");
  const back = stack(c, front, "bat.XM", "bat.XM");
  const tail = stackOn(c, back, "fuse.tail");
  for (const a of [0, Math.PI]) onSide(c, seat, "wing.straight.L", a, -0.05, 1);
  for (const a of [0, Math.PI]) onSide(c, tail, "tail.plane.S", a, 0.3, 2);
  onSide(c, tail, "tail.fin.S", BACK, 0.3, 0);
  for (const a of [-0.6, 0.6]) onSide(c, tail, "solar.panel", BACK + a, 0.2, 4);
  onSide(c, seat, "gear.nose.S", BELLY, 1.8, 0);
  for (const a of [-0.55, 0.55])
    onSide(c, seat, "gear.main.S", BELLY + a, -0.6, 3);
  autoStage(c);
  return c;
}

/** A spaceplane: a jet that turns rocket, jet fuel in a tank and in the delta wings, Kerolox behind it for above the air, and a probe core to turn it in space. Small wings at its nose lift that off the runway, so that the big ones can sit far enough back to keep it straight with its tanks empty. */
function swallow(): Craft {
  const c: Craft = {
    name: "Swallow",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const seat = stackOn(c, null, "cockpit.closed");
  stackOn(c, seat, "intake.nose", "top");
  const core = stackOn(c, seat, "pod.probeXM");
  const fore = stackOn(c, core, "fuse.tank.L");
  const mid = stack(c, fore, "fuse.tank.L", "tank.kXM4");
  const aft = stackOn(c, mid, "tank.kXM4");
  const jet = stackOn(c, aft, "jet.rocket");
  for (const a of [0, Math.PI])
    onSide(c, aft, "wing.plan_5.5_0.5_4.2_4.4_f_0.5", a, 2.9, 1);
  for (const a of [0, Math.PI])
    onSide(c, jet, "tail.plane.plan_1.6_0.7_3.7_1", a, 0, 2);
  for (const a of [0, Math.PI]) onSide(c, seat, "tail.plane.S", a, 0.5, 8);
  onSide(c, jet, "tail.fin.L", BACK, 0, 0);
  for (const a of [0, Math.PI]) onSide(c, fore, "intake.side", a, 0.6, 5); // the nose one alone starves it above Mach 2.5
  for (const a of [-0.7, 0.7])
    onSide(c, fore, "intake.side", BELLY + a, 0.6, 6);
  onSide(c, seat, "gear.nose.M", BELLY, 1.2, 0);
  // Two wheels a side, for it lands heavy and fast; just behind its mass when dry, so that the nose lifts in time.
  for (const a of [-0.55, 0.55])
    for (const y of [0.1, 0.9]) onSide(c, aft, "gear.main.L", BELLY + a, y, 3);
  for (const a of [0.5, -0.5]) onSide(c, aft, "airbrake", BACK + a, 2, 7); // B: it comes in as fast as a plane twice its size
  autoStage(c);
  return c;
}

// ---- What one begins with where progress is earned (src/progress/): each needs no more than a first evening brings ----
/** A parachute that opens by itself on the way down. */
const minding = (p: CraftPart) => {
  p.mod = { autoOpen: { on: true } };
  return p;
};
/** The capsule and the cabin that come home together, with three passengers in it. */
function guestsIn(c: Craft): CraftPart {
  const cap = stackOn(c, null, "pod.capsule");
  minding(stackOn(c, cap, "chute.heavy", "top"));
  const cabin = stackOn(c, cap, "cabin.S");
  ring(c, cabin, "chute.drogue", 2, 1.28, 3, Math.PI / 4).forEach(minding);
  return stack(c, cabin, "shield.S", "dec.S");
}
/** Three passengers over the edge of space and back, on one engine. */
function puffin(): Craft {
  const c: Craft = {
    name: "Puffin",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const tank = stack(c, guestsIn(c), "tank.k2", "tank.k2");
  stackOn(c, tank, "eng.e9");
  ring(c, tank, "fin.steer", 4, 0.75, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** The same three, once round Tellus and home. */
function pelican(): Craft {
  const c: Craft = {
    name: "Pelican",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const upper = stack(
    c,
    guestsIn(c),
    "tank.k2@holds=hydrolox",
    "tank.k2@holds=hydrolox",
    "tank.kXM2@holds=hydrolox",
  );
  ring(c, upper, "gen.cell", 1, 1.2, 0);
  const lower = stack(c, upper, "eng.rl10", "dec.S", "tank.k6");
  stackOn(c, lower, "eng.k420");
  ring(c, lower, "fin.delta", 4, 0.7, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
const MOTOR = ["dec.XS", "srb.24"];
/** Three solid motors and a probe: to space and back. Everything in it is given. */
function cricket(): Craft {
  const c: Craft = {
    name: "Cricket",
    parts: [],
    told: true,
  };
  const probe = stackOn(c, null, "pod.probeXS");
  minding(stackOn(c, probe, "chute.stackXS", "top"));
  stack(c, probe, ...MOTOR, ...MOTOR, ...MOTOR);
  onSide(c, probe, "sci.bottle", BACK, 0, 0);
  autoStage(c);
  return c;
}
/** The Cricket with two dishes and three more motors to carry them: the camp's way of putting an antenna above the air. One dish alone tips it over. */
function chirp(): Craft {
  const c = cricket();
  c.name = "Chirp";
  const low = stack(c, c.parts.at(-2)!, "dec.XS", "srb.24");
  strapOn(c, low, ["srb.24", "nose.XS"], 2, 0, 3);
  // The dishes up there turn it over in a gust once the lowest is gone: small fins on the two that burn next.
  for (const [i, motor] of c.parts
    .filter((p) => p.part === "srb.24")
    .slice(1, 3)
    .entries())
    ring(c, motor, "tail.fin.S*0.34", 4, 0.1, 5 + i, Math.PI / 4);
  ring(c, c.parts[0], "comms.dish", 2, 0, 1);
  autoStage(c);
  // The two at the sides are burnt out when the one between them is, and go with it.
  for (const p of c.parts) if (p.part === "dec.radial") p.stage = -1;
  compactStages(c);
  return c;
}
/** The smallest plane with an engine. Everything in it is given. */
function gull(): Craft {
  const c: Craft = {
    name: "Gull",
    parts: [],
    told: true,
    theme: "core.ship.chevron",
  };
  const seat = stackOn(c, null, "cockpit.open");
  stackOn(c, seat, "prop.light", "top");
  const cone = stackOn(c, seat, "fuse.tail");
  for (const a of [0, Math.PI]) onSide(c, seat, "wing.straight.S", a, 0.68, 1);
  for (const a of [0, Math.PI]) onSide(c, cone, "tail.plane.S", a, 0.3, 2);
  onSide(c, cone, "tail.fin.S", BACK, 0.3, 0);
  onSide(c, seat, "gear.nose.S", BELLY, 1.6, 0);
  for (const a of [-0.35, 0.35])
    onSide(c, seat, "gear.main.S", BELLY + a, 0.35, 3);
  autoStage(c);
  return c;
}
/** The club's glider: a seat in the nose, long slender wings, and a T tail far back on a thin boom. The winch pulls it up. */
function finch(): Craft {
  const c: Craft = {
    name: "Finch",
    parts: [],
    told: true,
    theme: "core.ship.spear",
  };
  const seat = stackOn(c, null, "cockpit.open");
  stackOn(c, seat, "nose.XM", "top");
  const cone = stackOn(c, seat, "fuse.tail");
  const boom = stackOn(c, cone, "fuse.boom");
  for (const a of [0, Math.PI]) onSide(c, seat, "wing.long.S", a, 0.65, 1);
  onSide(c, boom, "tail.fin.S", BACK, 0.1, 0);
  const fin = c.parts.at(-1)!;
  for (const a of [0, Math.PI]) {
    onSide(c, boom, "tail.plane.S", a, 0.1, 2);
    // (on the fin's top)
    const half = c.parts.at(-1)!;
    half.parent = fin.id;
    half.pos = [Math.sign(half.pos[0]) * 0.02, half.pos[1], half.pos[2]];
    half.pos[1] = fin.pos[1] - 0.05;
    half.pos[2] = fin.pos[2] - 1.55;
  }
  onSide(c, seat, "gear.nose.S@leg=short", BELLY, 1.6, 0);
  for (const a of [-0.35, 0.35])
    onSide(c, cone, "gear.main.S@leg=short", BELLY + a, 1.6, 3);
  autoStage(c);
  return c;
}
/** The smallest thing that goes round Tellus and comes home. Kerosene and a heat shield, and little tanks and an engine on each side to get it going. */
function sparrow(): Craft {
  const c: Craft = {
    name: "Sparrow",
    parts: [],
    told: true,
    theme: "core.ship.spear",
  };
  const probe = stackOn(c, null, "pod.probeXS");
  minding(stackOn(c, probe, "chute.stackXS", "top"));
  const tank = stack(
    c,
    probe,
    "shield.XS",
    "dec.XS",
    "tank.kXS2",
    "tank.kXS2",
    "tank.kXS2",
    "tank.kXS2",
  );
  stackOn(c, tank, "eng.ruth");
  // Two small fins on each side tank, or it turns over at a press of a key where the air is thick. They go with the tanks.
  for (const [i, [, side]] of strapOn(
    c,
    tank,
    ["eng.ruth", "tank.kXS2", "tank.kXS1", "nose.XS"],
    2,
    0,
    1,
  ).entries()) {
    for (const a of [-1, 1])
      ring(
        c,
        side,
        "tail.fin.S*0.68",
        1,
        0.4,
        5,
        i * Math.PI + (a * Math.PI) / 4,
      );
  }
  autoStage(c);
  return c;
}
/** A satellite to any orbit, or a probe to either moon, with a dish to listen. Two small stages, one way: for a field station. */
function lark(): Craft {
  const c: Craft = {
    name: "Lark",
    parts: [],
    told: true,
    theme: "core.ship.spear",
  };
  const probe = stackOn(c, null, "pod.probeXS");
  const upper = stack(
    c,
    probe,
    "bat.XS",
    "tank.kXS2",
    "tank.kXS2",
    "tank.kXS2",
  );
  const lower = stack(
    c,
    upper,
    "eng.ruth",
    "dec.XS",
    "adapt.XSXM",
    "tank.kXM4",
  );
  onPlate(c, lower, "plate.XM", "eng.ruth", 3);
  ring(c, lower, "fin.delta", 4, 0.75, 1, Math.PI / 4);
  ring(c, upper, "comms.dish", 2, 0.4, 2);
  autoStage(c);
  return c;
}
/** Somebody to orbit and home, on one engine and in one stage: for a field station. A sponsor pays for it (progress/steps.ts SPONSOR). */
function robin(): Craft {
  const c: Craft = {
    name: "Robin",
    parts: [],
    told: true,
    theme: "core.ship.roll",
  };
  const cap = stackOn(c, null, "pod.capsule");
  minding(stackOn(c, cap, "chute.main", "top"));
  const tank = stack(
    c,
    cap,
    "shield.S",
    "dec.S",
    "tank.k6",
    "tank.k2",
    "tank.kXM2",
  );
  stackOn(c, tank, "eng.k420");
  ring(c, tank, "fin.delta", 4, 0.5, 1, Math.PI / 4);
  ownPaint(c, { 0: "bars", 1: "roll-bars" });
  autoStage(c);
  return c;
}
/** Somebody to the edge of space and down in the sea, and no further: Robin's capsule and lower tanks on a small engine. */
function fledgling(): Craft {
  const c: Craft = {
    name: "Fledgling",
    parts: [],
    told: true,
    theme: "core.ship.roll",
  };
  const cap = stackOn(c, null, "pod.capsule");
  minding(stackOn(c, cap, "chute.main", "top"));
  const tank = stack(c, cap, "shield.S", "dec.S", "tank.k2", "tank.kXM2");
  stackOn(c, tank, "eng.e9");
  ring(c, tank, "fin.delta", 4, 0.5, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** The first one down on Selene: a probe that lands on its own wheels, and drives off on them. For a field station. */
function magpie(): Craft {
  const c: Craft = {
    name: "Magpie",
    parts: [],
    told: true,
    theme: "core.ship.band",
  };
  const probe = stackOn(c, null, "pod.probeXM");
  const t = stack(c, probe, "bat.XM", "tank.sXM2");
  ring(c, t, "wheel.large", 4, 0, 9, Math.PI / 4); // as low as the tank goes: the engine's bell must hang clear of the ground, or it stands on that and can't drive
  ring(c, t, "light.landing", 2, 0.9, 10);
  ring(c, t, "solar.panel", 2, 1.35, 11);
  // (A probe core alone isn't heard from as far as Selene. With the add-on off there are none, and nothing needs one.)
  if (PART.has("comms.whip"))
    ring(c, t, "comms.whip", 2, 1.35, 13, Math.PI / 2);
  const upper = stack(
    c,
    t,
    "eng.lmde",
    "dec.XM",
    "adapt.XMS",
    "tank.k2@holds=hydrolox",
    "tank.k2@holds=hydrolox",
  );
  const core = stack(c, upper, "eng.rl10", "dec.S", "tank.k6");
  stackOn(c, core, "eng.k420");
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}
/** Ten to orbit and home: three in the capsule, seven in the cabin under it. */
function decade(): Craft {
  const c: Craft = { name: "Decade", parts: [], told: true };
  const cap = stackOn(c, null, "pod.capsule3");
  stackOn(c, stackOn(c, cap, "chute.heavy", "top"), "chute.heavy", "top");
  const upper = stack(
    c,
    cap,
    "hab.L",
    "shield.L",
    "dec.L",
    "tank.kL4@holds=hydrolox",
    "tank.kL2@holds=hydrolox",
  );
  ring(c, upper, "gen.cell", 2, 1.2, 0);
  const lower = broadStage(c, upper);
  ring(c, lower, "fin.steer", 4, 0.75, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** Small enough for a field station, and with the port a second one fits: launch two, and join them. */
function wren(): Craft {
  const c: Craft = {
    name: "Wren",
    parts: [],
    told: true,
    theme: "core.ship.spear",
  };
  const probe = stackOn(c, null, "pod.probeXM");
  stackOn(c, probe, "dock.XM", "top");
  ring(c, probe, "light.dock", 2, 0.2, 1);
  const t = stack(c, probe, "mono.XM", "bat.XM", "tank.kXM4");
  ring(c, t, "rcs.quad", 4, 1.7, 2, Math.PI / 4); // at its middle, so that they push it straight
  ring(c, t, "solar.panel", 2, 1.1, 11);
  const plate = onPlate(c, t, "plate.XM@count=x3", "eng.ruth", 13);
  const core = stack(c, plate, "dec.XM", "tank.kXM2", "tank.kXM4");
  stackOn(c, core, "eng.e9");
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}
/** A small station on its own rocket: a cabin for four under a node with a cupola and two docking ports. */
function roost(): Craft {
  const c: Craft = {
    name: "Roost",
    parts: [],
    told: true,
    theme: "core.ship.solid",
  };
  const node = stackOn(c, null, "node.M");
  stackOn(c, node, "dock.S", "top");
  ring(c, node, "cupola.S", 1, 1, 0, -Math.PI / 2); // toward the planet, as placed in orbit
  ring(c, node, "dock.side", 1, 1, 0, Math.PI / 2);
  const hab = stack(c, node, "hab.M");
  ring(c, hab, "solar.wing", 2, 1.6, 1, Math.PI / 4);
  const upper = stack(
    c,
    hab,
    "bat.M",
    "pod.probeM",
    "dec.M",
    "fair.M",
    "tank.hM8",
    "tank.hM8",
  );
  const low = wideStage(c, upper);
  ring(c, low, "fin.swept", 4, 0.75, 2, Math.PI / 4);
  autoStage(c);
  return c;
}
/** A big station, too wide and too long for one rocket: it is put in orbit as it is (ui/place.ts). */
function aerie(): Craft {
  const c: Craft = { name: "Aerie", parts: [], told: true };
  // From the far port down to the gyroscope.
  const far = stack(c, null, "dock.S", "airlock.S", "adapt.SM", "node.M");
  ring(c, far, "dock.side", 2, 1, 1);
  const hab = stack(c, far, "adapt.ML", "hab.L");
  ring(c, hab, "light.nav.white", 2, 1.8, 2);
  const node = stackOn(c, hab, "node.L");
  ring(c, node, "cupola.S", 1, 1.3, 0, -Math.PI / 2); // toward the planet
  ring(c, node, "dock.side", 1, 1.3, 0, Math.PI / 2);
  const cabin = stack(c, node, "lab.L", "hab.L");
  // Seven live here: the second cabin is for guests.
  c.crew = { [cabin.id]: Array<null>(7).fill(null) };
  const boom = stack(c, cabin, "bat.L", "adapt.LM", "truss.L");
  ring(c, boom, "solar.wing", 4, 3.4, 3);
  ring(c, boom, "rad.S", 2, 1.4, 4, Math.PI / 4);
  stack(c, boom, "cmg.S", "pod.probe");
  autoStage(c);
  return c;
}
/** The ships that come with the game, and what each is for. Each has what its job takes and a little over. The first is the one to start with. */
/** What the ships are for: the order of the chooser, and said on each card. */
export const GROUPS = [
  "Orbit",
  "Moons",
  "Stations",
  "Planets",
  "Cargo",
  "Planes and rovers",
] as const;
export interface StockShip {
  craft: Craft;
  about: string;
  group: (typeof GROUPS)[number];
  /** In one line-up only: where progress is earned, or in a world of one's own. Without it, in both. */
  only?: "earned" | "own";
  /** The world the place dialog opens on, in orbit, by name (left out: the first). */
  placeAt?: string;
  /** A plane's runs on each surface, m, hold empty, as `npm run fleet` measures them, which tells when one is out of date: to take off, tanks full, its flaps as in `flapsUp`, the nose lifted at what its card says; and to stop from first touch, its flaps out to land and in from there, the longer of landing light and with tanks full (light can be the longer). The glider has none: the winch pulls it up. */
  runs?: Record<Surface, [takeoff: number, stop: number]>;
  /** Steps of flaps it takes off with (aero.ts FLAP_STEPS; left out: none). The rule is WORTH in scripts/fleet.ts, which tells when it no longer picks this. */
  flapsUp?: 0 | 1;
  /** m/s its nose is lifted at to take off, those flaps out: tanks full, and with its hold full too where that is another. Its card says it, and Mission Control goes by it (audio/pilot.ts). `npm run fleet` measures it, and tells when it is out of date. */
  lifts?: [starts: number, laden?: number];
}
/** Times the run it takes, standstill to wheels off with the nose lifted at what its card says, or to stop if that is longer: the runway to have. 15% more, as real rules want of a takeoff that goes as it should. */
export const FIELD = 1.15;

// Heights on the cards follow from the air there (sim/bodies.ts), each worked out when its card is read.
/** km, in fives: where a world's air has thinned to `rho` kg/m³. */
const thinKm = (world: string, rho: number) =>
  5 *
  Math.round(
    thinTo(
      WORLDS.find((b) => b.name === world)!,
      rho,
    ) / 5000,
  );
/** km, in tens: half as high again as home's air goes. */
const overKm = () => 10 * Math.round((1.5 * TELLUS.atmosphere!.top) / 10_000);
export const STOCK: StockShip[] = [
  {
    craft: pathfinder(),
    group: "Orbit",
    get about() {
      return `The one to start with. One seat and two stages: up to a low orbit, then home under a parachute. Lean it east a little at a time, to 45 degrees by about ${toldKm(steepTo(TELLUS))} km, and keep leaning: level by about ${toldKm(levelBy(TELLUS))} km. Above ${flatAbove(TELLUS) / 1000} km, keep it on the horizon while the top of the path is over ${topOff(TELLUS)} seconds off. The mark on the ball shows where the nose belongs.`;
    },
  },
  {
    craft: pathfinder(true),
    group: "Orbit",
    only: "earned",
    about:
      "One seat, with thrusters and more fuel: change your orbit, or fly past Selene and home. Round Cinder and home only if launched into its tilt.",
  },
  {
    craft: heavy(),
    group: "Moons",
    only: "earned",
    about:
      "For a trip round Selene. A science module, a hydrogen stage, and fuel to go into orbit there and come home. That takes all five starts of its engine; small corrections are for its thrusters. It can't land.",
  },
  {
    craft: lander(),
    group: "Moons",
    placeAt: "Selene",
    about:
      "For landing on Selene or Cinder. It rides up folded inside a fairing on a 2.4 m rocket, sets one person down on four legs, and brings them home.",
  },
  {
    craft: mule(),
    group: "Cargo",
    placeAt: "Selene",
    about:
      "Brings three tonnes of building material to a base on Selene, with nobody aboard. Land it by the pad, then unload the crate from its menu. It stays there.",
  },
  {
    craft: decade(),
    group: "Stations",
    only: "earned",
    about:
      "Ten to a low orbit and home: three in the capsule, seven in the cabin under it. The most people on one rocket, with fuel to fly past Selene and come home.",
  },
  {
    craft: farseer(),
    group: "Planets",
    about:
      "For the outer planets. A probe with nobody aboard, on a hydrogen stage: into a long, loose orbit round Magnus, one way.",
  },
  {
    craft: dipper(),
    group: "Planets",
    only: "own",
    placeAt: "Ochre",
    get about() {
      return `The probe that lands on other worlds, one way: Ochre and its moons, or Nimbus. Two stages take it to orbit; the third, on hydrogen, takes it there, into orbit and out of it again. Into air, go in with the heat shield first. Let the shield go once it is slow, or on Ochre about ${thinKm("Ochre", 0.0096)} km up, for the landing engine is above it. The parachute opens by itself; on Ochre the engine has to do the rest.`;
    },
  },
  {
    craft: petrel(),
    group: "Planets",
    only: "own",
    placeAt: "Rime",
    get about() {
      return `Dipper's lander on a nuclear engine, one way, for the worlds that are too far for Dipper: Rime, or Thalassa and Nebula round Magnus. It pushes gently: burn in two goes, a round apart, and it loses less. Don't stop in orbit there: let the lander go and dive straight in with the heat shield first, low point ${thinKm("Rime", 0.0107)} to ${thinKm("Rime", 0.0062)} km at Rime, where under ${thinKm("Rime", 0.0193)} tears it apart and over ${thinKm("Rime", 0.0034)} flies on, and about ${thinKm("Nebula", 0.095)} at the other two. Come up on Thalassa and Nebula from behind, or it is too fast. The parachute opens by itself. Keep walkers away from the engine while it runs.`;
    },
  },
  {
    craft: osprey(),
    group: "Planets",
    only: "own",
    placeAt: "Ochre",
    get about() {
      return `One person down on Ochre and home. The hydrogen stage takes it into a low orbit there. Come down tail first and brake with the engines from about ${thinKm("Ochre", 0.00086)} km up. Space opens two parachutes, once it is slower than about 900 m/s at ${thinKm("Ochre", 0.0022)} km. On the ground, Space again lets them go before you take off, and once more drops the three side tanks when they are empty. Come home in the capsule.`;
    },
  },
  {
    craft: colossus(),
    group: "Planets",
    only: "own",
    placeAt: "Ochre",
    get about() {
      return `For the planets. Three people and a living module, to Ochre, Nimbus or Magnus and home again, on three nuclear engines. They push gently: split the burn that leaves home in two, a round apart. Round Magnus stay in a loose orbit, and wait 284 days there for the way home. From there aim for a low point of ${(thinTo(TELLUS, 0.0027) / 1000).toFixed(1)} km at home, and set it right a last time with the thrusters about an hour before. Keep walkers away from the engines while they run. Come home in the capsule. Placed in orbit, it starts round Ochre.`;
    },
  },
  {
    craft: tern(),
    group: "Stations",
    about:
      "The ferry. Three seats up to a station and back, with a docking port on its nose, thrusters to line up with, and fuel for the meeting.",
  },
  {
    craft: wren(),
    group: "Stations",
    only: "earned",
    about:
      "The small one that docks. A probe with a port on its nose and thrusters all round. Launch one, then another, target the first, and join them: two Wrens always fit.",
  },
  {
    craft: drover(),
    group: "Stations",
    only: "earned",
    about:
      "The space tug. Nobody aboard: it reaches low orbit with fuel to spare, waits there, docks with up to five tonnes, takes it into orbit round Selene and comes back.",
  },
  {
    craft: cricket(),
    group: "Orbit",
    only: "earned",
    about:
      "Small and cheap. Three solid motors take a probe to space, and it comes back under a parachute. Let go of the last motor before it falls into the air again.",
  },
  {
    craft: chirp(),
    group: "Orbit",
    only: "earned",
    about:
      "A camp's antenna above the air: the Cricket with two dishes and six motors. Send it straight up. Let go of the last motor before it falls into the air again.",
  },
  {
    craft: sparrow(),
    group: "Orbit",
    only: "earned",
    about:
      "The smallest way to orbit, from a field station. A probe with a heat shield: round Tellus and home. Stage once on the way up to drop the two side tanks.",
  },
  {
    craft: lark(),
    group: "Orbit",
    only: "earned",
    about:
      "A field station's ship: a satellite with a dish, at any tilt or height, or into orbit round either moon, one way. Nobody aboard, and battery for about 60 hours.",
  },
  {
    craft: robin(),
    about:
      "One seat to a low orbit and home, on a single engine and in a single stage. Simpler and cheaper than Pathfinder, with less fuel to spare.",
    group: "Orbit",
    only: "earned",
  },
  {
    craft: fledgling(),
    get about() {
      return `One seat over the edge of space and down in the sea. It can't reach orbit. Lean it about 20 degrees east once it is clear of the tower, and hold it there: it isn't going into orbit. Cut the engine when the top of its path reads ${overKm()} km, and drop the tanks up there.`;
    },
    group: "Orbit",
    only: "earned",
  },
  {
    craft: puffin(),
    group: "Orbit",
    only: "earned",
    about:
      "Three passengers to the edge of space and back, on one engine. Lean it over a little on the way up. The capsule and the cabin come down together, and the parachute opens by itself.",
  },
  {
    craft: pelican(),
    group: "Orbit",
    only: "earned",
    about:
      "Three passengers once round Tellus and home. The capsule and the cabin come down together, and the parachute opens by itself.",
  },
  {
    craft: magpie(),
    group: "Moons",
    only: "earned",
    about:
      "The cheapest way down to Selene. A probe that lands standing on four driven wheels, then goes where you like: once down, switch the engine off in its menu, and the throttle is the gas. A and D steer, B brakes. Keep it slow, it is tall. Put an antenna on it and it hears more.",
  },
  {
    craft: rambler(),
    group: "Planes and rovers",
    about:
      "A rover for two. It starts on the ground beside the pad: Shift for gas, A and D to steer, B to brake and back up, U for the headlights.",
  },
  {
    craft: nomad(),
    group: "Planes and rovers",
    only: "own",
    about:
      "A rover with a cab for two, on six wheels, with a cargo bed behind. A small nuclear generator keeps its batteries filled. It starts beside the pad: Shift for gas, A and D to steer, B to brake and back up, U for the lights. To get in on foot, open the ladder under the door: right-click it, or hold a finger on it. On Selene keep to half throttle, or it can roll over, and stay off steep slopes: the brakes don't hold there.",
  },
  {
    craft: finch(),
    group: "Planes and rovers",
    only: "earned",
    about:
      "The club's glider, and the first thing to fly. Space: the winch at the far end of the runway pulls you up, and lets go at the top. A and D turn, S and W raise and lower the nose. Come round, land on the runway you left, and hold B to brake.",
  },
  {
    craft: gull(),
    group: "Planes and rovers",
    runs: { tarmac: [227, 104], gravel: [238, 106], grass: [275, 123] },
    flapsUp: 0,
    lifts: [30],
    only: "earned",
    get about() {
      return `The smallest plane with an engine. Space starts it, Z is full throttle, S lifts the nose at about ${this.lifts![0]} m/s. It cruises at 50 m/s, with fuel of its own for two hours. To land, throttle down, keep the wings level, then hold B to brake.`;
    },
  },
  {
    craft: swift(),
    group: "Planes and rovers",
    runs: { tarmac: [220, 156], gravel: [227, 170], grass: [250, 196] },
    flapsUp: 0,
    lifts: [35],
    get about() {
      return `A light propeller plane, and the one to learn on. It starts on the runway: Space to start the engine, Z for full throttle, S to lift the nose at about ${this.lifts![0]} m/s. Y is plane mode.`;
    },
  },
  {
    craft: heron(),
    group: "Planes and rovers",
    runs: { tarmac: [374, 198], gravel: [378, 222], grass: [384, 267] },
    flapsUp: 1,
    lifts: [40, 50],
    get about() {
      return `The plane that carries: four passengers in the cabin, two tonnes in the hold. Load and board them at your own base, from the menu of each. Lift the nose at about ${this.lifts![1]} m/s with a step of flaps; full, it wants 900 m of runway.`;
    },
  },
  {
    craft: kestrel(),
    group: "Planes and rovers",
    runs: { tarmac: [414, 232], gravel: [422, 272], grass: [446, 332] },
    flapsUp: 0,
    lifts: [60],
    get about() {
      return `A light jet. Lift the nose at about ${this.lifts![0]} m/s; it needs 500 m of runway, and flies at nearly 190 m/s down low.`;
    },
  },
  {
    craft: peregrine(),
    group: "Planes and rovers",
    runs: { tarmac: [311, 336], gravel: [314, 397], grass: [321, 492] },
    flapsUp: 1,
    lifts: [70],
    only: "own",
    get about() {
      return `The fastest plane: a delta with an afterburner, past the speed of sound low down and near Mach 1.7 high up. Space, then Z; lift the nose at about ${this.lifts![0]} m/s with a step of flaps. Switch the jet to Afterburner in its menu, which drinks the fuel: under five minutes of it low down.`;
    },
  },
  {
    craft: albatross(),
    group: "Planes and rovers",
    runs: { tarmac: [194, 224], gravel: [196, 268], grass: [204, 332] },
    flapsUp: 1,
    lifts: [45, 60],
    only: "own",
    get about() {
      return `The big carrier: six tonnes in the hold. Load it at your own base from the menu of the hold. Lift the nose at about ${this.lifts![0]} m/s empty, ${this.lifts![1]} full, with a step of flaps; full, it wants 800 m of runway.`;
    },
  },
  {
    craft: moth(),
    group: "Planes and rovers",
    runs: { tarmac: [596, 117], gravel: [633, 118], grass: [783, 141] },
    flapsUp: 1,
    lifts: [30],
    only: "own",
    get about() {
      return `An electric plane, for worlds where nothing burns: Thalassa and Nebula above all. At home it is weak: turn gently and keep clear of hills. About 25 minutes on its batteries, so turn back in good time. Lift the nose at about ${this.lifts![0]} m/s at home with a step of flaps. Open its panels on the ground to charge.`;
    },
  },
  {
    craft: swallow(),
    group: "Planes and rovers",
    runs: { tarmac: [1436, 1074], gravel: [1464, 1191], grass: [1557, 1463] },
    flapsUp: 1,
    lifts: [105],
    only: "own",
    get about() {
      return `A spaceplane to orbit and back. Take off on the jet with a step of flaps, lifting the nose at about ${this.lifts![0]} m/s. Turn east, then hold the nose about 5 degrees up at full throttle and let it gather speed: where the jet can do no more, the engine turns rocket by itself. Under 4 or over 8 it may not get there. Then climb at about 30 degrees and level off toward ${thinKm("Tellus", 8.6e-7)} km; cut at ${lowHeight(TELLUS) / 1000 + 10}. In orbit, slow down until the low point is ${thinKm("Tellus", DIP_AIR)} km, fold the wheels, and hold the nose 45 degrees above your path, belly down, until you are slow. When it starts to climb again, bank to 60 degrees, or it skips along the top of the air for an hour. It glides home. Start it from the long runway: it needs 1.7 km of it.`;
    },
  },
  {
    craft: roost(),
    group: "Stations",
    about:
      "A small station that goes up in one launch. Four people, a cupola to look out of, and two docking ports for the Tern. Open its solar wings once it is up. The last stage has fuel left to take it as far as Selene.",
  },
  {
    craft: aerie(),
    group: "Stations",
    only: "own",
    about:
      "A big station: two cabins, a laboratory, an airlock, a cupola and four docking ports. It is too big for one rocket, so it can only be placed in orbit, in a world of your own.",
  },
];
// (their ports are new ones: what is built onto one shares no fuel until it is switched on)
for (const { craft } of STOCK)
  for (const p of craft.parts)
    if (partDef(p.part).kind === "dock") p.valve = true;
/** What is said about one: for a plane, also how fast to come in, its flaps all the way out, from its own figures. */
export function aboutStock({ craft, about }: StockShip): string {
  const c = withFlaps(compile(craft), FLAP_STEPS[2]);
  const f = planeFacts(c);
  if (!f?.wheels) return about;
  const laden = c.parts.map((p) => ({
    ...p,
    kg: (p.kg ?? 0) + (partDef(p.def).holds?.material ?? 0),
  }));
  // (as it starts, its hold empty; at sea level at home)
  const now = approachSpeed(f.stall);
  const empty = approachSpeed(f.stallDry);
  const full = approachSpeed(planeFacts({ ...c, parts: laden })!.stall);
  const out = flapsOf(c).length ? " with the flaps out" : "";
  const but = out ? `${out} and` : " with";
  return `${about} Come in at about ${now} m/s${out}${now - empty >= 10 ? `, ${empty}${but} its tanks empty` : ""}${full - now >= 10 ? `, ${full}${but} its hold full` : ""}.`;
}
/** The ships offered where progress is earned, or in a world of one's own. */
export const stockFor = (earns: boolean) =>
  STOCK.filter((s) => s.only !== (earns ? "own" : "earned"));
export const EXAMPLES: Craft[] = STOCK.map((s) => s.craft);
/** The first ship where progress is earned: it can be launched at once. */
const FIRST = "Finch";
const named = (n: string) => EXAMPLES.find((c) => c.name === n)!;
/** What everybody is given to fly first. */
export const clubGlider = () => named(FIRST);
/** What the builder opens with where ships have to be earned: the furthest of the first few that can be launched. */
export function starter(can: (c: Craft) => boolean): Craft {
  const first = [FIRST, "Sparrow", "Robin"].map(named);
  return first.filter(can).at(-1) ?? first[0];
}
