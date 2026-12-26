import { rotY, type Vec3 } from "../sim/vec";
import { nodeOf, partDef } from "./catalog";
import {
  autoStage,
  boxFace,
  nextId,
  ring,
  stackOn,
  surfacePose,
  type Craft,
  type CraftPart,
} from "./craft";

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
): CraftPart[][] {
  const first = partDef(parts[0]);
  const half = first.h / 2;
  return ring(c, to, by, n, up + half, sym).map((dec) => {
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
/** An engine set below full thrust: the real ones are strong for rockets this small. Off the pad it should push 1.7 times the weight or so: with 1.4, whoever tips over and holds prograde falls over (test/fly/people.ts). */
const limited = (p: CraftPart, limit: number) => {
  p.limit = limit;
  return p;
};
/** Parts one below the other, under `to`. Returns the last. */
const stack = (c: Craft, to: CraftPart | null, ...parts: string[]) =>
  parts.reduce<CraftPart | null>((p, d) => stackOn(c, p, d), to)!;

/** One seat to orbit, in two stages. More: with thrusters and fuel to change the orbit it is in. */
function pathfinder(more = false): Craft {
  const c: Craft = {
    name: more ? "Pathfinder II" : "Pathfinder I",
    parts: [],
    told: true,
  };
  const cap = stackOn(c, null, "pod.capsule");
  stackOn(c, cap, "chute.main", "top");
  const upper = stack(c, cap, "shield.S", "dec.S", "tank.k2");
  ring(c, upper, "gen.cell", 1, 1.2, 0);
  if (more) ring(c, upper, "rcs.quad", 4, 1.7, 2, Math.PI / 4);
  const push = limited(stackOn(c, upper, "eng.e9"), 0.6);
  const lower = stack(
    c,
    push,
    "dec.S",
    ...(more ? ["tank.k6", "tank.k6", "tank.k2"] : ["tank.k6"]),
  );
  limited(stackOn(c, lower, "eng.k1"), more ? 1 : 0.5);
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
  const upper = stackOn(c, mono, "tank.h6");
  ring(c, upper, "rcs.quad", 4, 5.5, 1, Math.PI / 4);
  ring(c, upper, "solar.panel", 2, 3, 2);
  // The core is long, so that its gentle upper engine only has the last of the way up left.
  const lower = stack(
    c,
    upper,
    "eng.rl10",
    "dec.S",
    "tank.k6",
    "tank.k6",
    "tank.k6",
  );
  stackOn(c, lower, "eng.k1");
  ring(c, lower, "fin.steer", 4, 0.75, 3, Math.PI / 4);
  strapOn(c, lower, ["srb.40", "nose.small"], 2, -0.5, 4);
  autoStage(c);
  return c;
}
/** Round Selene and home, with a science module and two small solid boosters. */
function heavy(): Craft {
  const c: Craft = { name: "Pathfinder H", parts: [], told: true };
  const cap = stackOn(c, null, "pod.capsule");
  stackOn(c, cap, "chute.main", "top");
  const upper = stack(
    c,
    cap,
    "shield.S",
    "dec.S",
    "lab.S",
    "tank.h6",
    "tank.hXM4",
  );
  ring(c, upper, "gen.cell", 1, 1.2, 0);
  const low = stack(
    c,
    upper,
    "eng.rl10",
    "dec.S",
    "tank.k6",
    "tank.k6",
    "tank.k2",
  );
  stackOn(c, low, "eng.k1");
  ring(c, low, "fin.steer", 4, 0.75, 12, Math.PI / 4); // its cabin up there catches the wind
  strapOn(c, low, ["srb.48", "nose.small"], 2, -0.5, 1);
  autoStage(c);
  return c;
}
/** The lander for either moon: it flies to orbit folded inside a fairing, on a wide rocket with a hydrogen stage that takes it on to the moon. */
function lander(): Craft {
  const c: Craft = { name: "Pathfinder L", parts: [], told: true };
  const cap = stackOn(c, null, "pod.capsule");
  stackOn(c, cap, "chute.main", "top");
  const top = stack(c, cap, "shield.S", "dec.S", "tank.sXM2");
  const t = stack(c, top, "tank.s2");
  // The wide tank is the lower one: on the narrow one the legs stand too close, and it tips over on a slope.
  // Four legs low on the lower tank; feet end 2 m below it, under the engine bell.
  ring(c, t, "leg.fixed", 4, 0.3, 9, Math.PI / 4);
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
    "adapt.SM",
    "tank.hM8",
  );
  const core = stack(c, hydrogen, "eng.vinci", "dec.M", "tank.kM8", "tank.kM8");
  limited(stackOn(c, core, "eng.m4"), 0.75);
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}
/** The Selene lander with a crate where its crew sat, for a base there. It goes one way, so it needs a shorter rocket. */
function mule(): Craft {
  const c: Craft = { name: "Mule", parts: [], told: true };
  const probe = stackOn(c, null, "pod.probe");
  const t = stack(c, probe, "crate.S", "tank.s2");
  ring(c, t, "leg.fixed", 4, 0.3, 9, Math.PI / 4);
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
  const core = stack(c, hydrogen, "eng.vinci", "dec.M", "tank.kM4", "tank.kM8");
  limited(stackOn(c, core, "eng.m4"), 0.55);
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  autoStage(c);
  return c;
}
/** A space tug: a docking port, thrusters and a hydrogen stage, put into orbit with its tank full. */
function drover(): Craft {
  const c: Craft = { name: "Drover", parts: [], told: true };
  const probe = stackOn(c, null, "pod.probe");
  stackOn(c, probe, "dock.S", "top");
  ring(c, probe, "light.dock", 2, 0.25, 1);
  const fore = stack(c, probe, "mono.S", "tank.h6");
  ring(c, fore, "rcs.quad", 4, 5.5, 2, Math.PI / 4);
  const tank = stack(c, fore, "tank.h6");
  ring(c, tank, "rcs.quad", 4, 0.5, 3, Math.PI / 4);
  ring(c, tank, "gen.rtg", 1, 3, 0);
  const core = stack(
    c,
    tank,
    "eng.rl10",
    "dec.S",
    "fair.S",
    "tank.k6",
    "tank.k6",
    "tank.k6",
  );
  stackOn(c, core, "eng.k1");
  ring(c, core, "fin.steer", 4, 0.7, 4, Math.PI / 4);
  autoStage(c);
  return c;
}
/** A probe on a hydrogen stage, under a fairing. */
function farseer(): Craft {
  const c: Craft = { name: "Farseer", parts: [], told: true };
  const upper = stack(c, null, "pod.probe", "tank.h6");
  ring(c, upper, "gen.rtg", 1, 5, 0);
  const low = stack(
    c,
    upper,
    "eng.rl10",
    "dec.S",
    "fair.S",
    "tank.k6",
    "tank.k6",
  );
  limited(stackOn(c, low, "eng.k1"), 0.85);
  ring(c, low, "fin.steer", 4, 0.7, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** Three seats and a living module, for months between the planets: three nuclear engines and a tank of hydrogen, lifted to orbit by one big Kerolox stage. */
function colossus(): Craft {
  const c: Craft = { name: "Colossus", parts: [], told: true };
  const cap = stackOn(c, null, "pod.capsule3");
  stackOn(c, cap, "chute.heavy", "top");
  const home = stack(c, cap, "shield.L", "dec.L", "adapt.LS", "hab.S");
  // Nobody starts in the module: it stays behind when the capsule comes home.
  c.crew = { [home.id]: [null, null, null] };
  const tank = stack(c, home, "adapt.SL", "adapt.LXL", "tank.lXL20");
  ring(c, tank, "solar.wing", 2, 17, 1);
  ring(c, tank, "gen.cell", 1, 16, 0, Math.PI / 2);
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
  limited(stackOn(c, low, "eng.k5"), 0.8);
  ring(c, low, "fin.swept", 4, 2.1, 5, Math.PI / 4);
  autoStage(c);
  return c;
}

/** Two seats, a battery, a cargo bed and four wheels: it starts on the ground beside the pad. */
function rambler(): Craft {
  const c: Craft = { name: "Rambler", parts: [], told: true };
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
  const c: Craft = { name: "Nomad", parts: [], told: true };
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
  const c: Craft = { name: "Swift", parts: [], told: true };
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
  const c: Craft = { name: "Heron", parts: [], told: true };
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
  const c: Craft = { name: "Kestrel", parts: [], told: true };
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
  const c: Craft = { name: "Peregrine", parts: [], told: true };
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
  const c: Craft = { name: "Albatross", parts: [], told: true };
  const seat = stackOn(c, null, "cockpit.closed.S");
  stackOn(c, seat, "intake.nose.S", "top");
  const fore = stackOn(c, seat, "fuse.tank.S");
  const hold = stackOn(c, fore, "fuse.hold.S");
  const jet = stackOn(c, hold, "jet.small.S");
  for (const a of [0, Math.PI])
    onSide(c, hold, "wing.straight.L@tank=full", a, 1.8, 1);
  for (const a of [0, Math.PI]) onSide(c, jet, "tail.plane.L", a, 0.1, 2);
  onSide(c, jet, "tail.fin.L", BACK, 0, 0);
  onSide(c, seat, "gear.nose.L", BELLY, 1.6, 0);
  for (const a of [-0.6, 0.6])
    onSide(c, hold, "gear.main.L", BELLY + a, 0.8, 3);
  autoStage(c);
  return c;
}

/** An electric plane: batteries in the body, long wings, and panels that open on the ground to fill them again. */
function moth(): Craft {
  const c: Craft = { name: "Moth", parts: [], told: true };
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

/** A spaceplane: a jet that turns rocket, jet fuel in a tank and in the big delta wings, Kerolox behind it for above the air, and a probe core to turn it in space. */
function swallow(): Craft {
  const c: Craft = { name: "Swallow", parts: [], told: true };
  const seat = stackOn(c, null, "cockpit.closed");
  stackOn(c, seat, "intake.nose", "top");
  const core = stackOn(c, seat, "pod.probeXM");
  const fore = stackOn(c, core, "fuse.tank.L");
  const aft = stackOn(c, fore, "tank.kXM4");
  const jet = stackOn(c, aft, "jet.rocket");
  for (const a of [0, Math.PI])
    onSide(c, aft, "wing.delta.L@tank=full", a, 2, 1);
  for (const a of [0, Math.PI]) onSide(c, jet, "tail.plane.L", a, 0, 2);
  onSide(c, jet, "tail.fin.L", BACK, 0, 0);
  for (const a of [0, Math.PI]) onSide(c, fore, "intake.side", a, 0.6, 5); // the nose one alone starves it above Mach 2.5
  for (const a of [-0.7, 0.7])
    onSide(c, fore, "intake.side", BELLY + a, 0.6, 6);
  onSide(c, seat, "gear.nose.L", BELLY, 1.2, 0);
  for (const a of [-0.55, 0.55])
    onSide(c, aft, "gear.main.L", BELLY + a, 0.5, 3); // just behind its mass when dry, so that the nose lifts in time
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
  const c: Craft = { name: "Puffin", parts: [], told: true };
  const tank = stack(c, guestsIn(c), "tank.k2");
  stackOn(c, tank, "eng.e9");
  ring(c, tank, "fin.steer", 4, 0.75, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** The same three, once round Tellus, with enough left to pass Selene and fall home. */
function pelican(): Craft {
  const c: Craft = { name: "Pelican", parts: [], told: true };
  const upper = stack(c, guestsIn(c), "tank.k2");
  ring(c, upper, "gen.cell", 1, 1.2, 0);
  const push = limited(stackOn(c, upper, "eng.e9"), 0.6);
  const lower = stack(c, push, "dec.S", "tank.k6", "tank.k6", "tank.k2");
  stackOn(c, lower, "eng.k1");
  ring(c, lower, "fin.delta", 4, 0.7, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** Two solid motors and a probe: to space and back. Everything in it is given. */
function cricket(): Craft {
  const c: Craft = { name: "Cricket", parts: [], told: true };
  const probe = stackOn(c, null, "pod.probeXS");
  minding(stackOn(c, probe, "chute.stackXS", "top"));
  stack(c, probe, "dec.XS", "srb.24", "dec.XS", "srb.24");
  onSide(c, probe, "sci.bottle", BACK, 0, 0);
  autoStage(c);
  return c;
}
/** The Cricket with two dishes and two more motors to carry them: the camp's way of putting an antenna above the air. One dish alone tips it over. */
function chirp(): Craft {
  const c = cricket();
  c.name = "Chirp";
  stack(c, c.parts.at(-2)!, "dec.XS", "srb.24", "dec.XS", "srb.24");
  ring(c, c.parts[0], "comms.dish", 2, 0, 1);
  autoStage(c);
  return c;
}
/** The smallest plane with an engine. Everything in it is given. */
function gull(): Craft {
  const c: Craft = { name: "Gull", parts: [], told: true };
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
  const c: Craft = { name: "Finch", parts: [], told: true };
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
/** The smallest thing that goes round Tellus and comes home. Kerosene and a heat shield, and a little tank and engine on each side to get it going. */
function sparrow(): Craft {
  const c: Craft = { name: "Sparrow", parts: [], told: true };
  const probe = stackOn(c, null, "pod.probeXS");
  minding(stackOn(c, probe, "chute.stackXS", "top"));
  const tank = stack(c, probe, "shield.XS", "dec.XS", "tank.kXS2", "tank.kXS2");
  stackOn(c, tank, "eng.ruth");
  strapOn(c, tank, ["eng.ruth", "tank.kXS2", "nose.XS"], 2, 0, 1);
  autoStage(c);
  return c;
}
/** A satellite to any orbit, or a probe to either moon, with a dish to listen. Two small stages, one way: for a field station. */
function lark(): Craft {
  const c: Craft = { name: "Lark", parts: [], told: true };
  const probe = stackOn(c, null, "pod.probeXS");
  const upper = stack(c, probe, "bat.XS", "tank.kXS2");
  const push = limited(stackOn(c, upper, "eng.ruth"), 0.5);
  const lower = stack(c, push, "dec.XS", "adapt.XSXM", "tank.kXM4");
  limited(stackOn(c, lower, "eng.e9"), 0.7);
  ring(c, lower, "fin.steer", 4, 0.75, 1, Math.PI / 4);
  ring(c, upper, "comms.dish", 2, 0.4, 2);
  autoStage(c);
  return c;
}
/** Somebody to orbit and home, on one engine: for a field station. Cheap enough for a sponsor to pay (progress/steps.ts SPONSOR), which Pathfinder I is not. */
function robin(): Craft {
  const c: Craft = { name: "Robin", parts: [], told: true };
  const cap = stackOn(c, null, "pod.capsule");
  minding(stackOn(c, cap, "chute.main", "top"));
  const tank = stack(
    c,
    cap,
    "shield.S",
    "dec.S",
    "tank.k6",
    "tank.k6",
    "tank.k2",
  );
  stackOn(c, tank, "eng.k1");
  ring(c, tank, "fin.delta", 4, 0.5, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** The first one down on Selene: a probe that lands on its own wheels, and drives off on them. For a field station. */
function magpie(): Craft {
  const c: Craft = { name: "Magpie", parts: [], told: true };
  const probe = stackOn(c, null, "pod.probeXM");
  const t = stack(c, probe, "bat.XM", "tank.sXM2");
  ring(c, t, "wheel.large", 4, 0.42, 9, Math.PI / 4);
  ring(c, t, "light.landing", 2, 0.9, 10);
  ring(c, t, "solar.panel", 2, 1.35, 11);
  const core = stack(c, t, "eng.lmde", "dec.XM", "tank.kXM8");
  stackOn(c, core, "eng.e9");
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  strapOn(c, core, ["srb.40", "nose.small"], 2, -0.5, 1);
  autoStage(c);
  return c;
}
/** Ten to orbit and home: three in the capsule, seven in the cabin under it. */
function decade(): Craft {
  const c: Craft = { name: "Decade", parts: [], told: true };
  const cap = stackOn(c, null, "pod.capsule3");
  stackOn(c, stackOn(c, cap, "chute.heavy", "top"), "chute.heavy", "top");
  const upper = stack(c, cap, "hab.L", "shield.L", "dec.L", "tank.kL4");
  ring(c, upper, "gen.cell", 2, 2, 0);
  const lower = stack(c, upper, "eng.kvac", "dec.L", "tank.kL8");
  limited(stack(c, lower, "adapt.LM", "eng.m4"), 0.75);
  ring(c, lower, "fin.steer", 4, 0.75, 1, Math.PI / 4);
  autoStage(c);
  return c;
}
/** Small enough for a field station, and with the port a second one fits: launch two, and join them. */
function wren(): Craft {
  const c: Craft = { name: "Wren", parts: [], told: true };
  const probe = stackOn(c, null, "pod.probeXM");
  stackOn(c, probe, "dock.XM", "top");
  ring(c, probe, "light.dock", 2, 0.2, 1);
  const t = stack(c, probe, "mono.XM", "bat.XM", "tank.kXM2");
  ring(c, t, "rcs.quad", 4, 1.7, 2, Math.PI / 4); // at its middle, so that they push it straight
  ring(c, t, "solar.panel", 2, 1.1, 11);
  const core = stack(c, t, "eng.ruth", "dec.XM", "tank.kXM8");
  stackOn(c, core, "eng.e9");
  ring(c, core, "fin.steer", 4, 0.75, 12, Math.PI / 4);
  strapOn(c, core, ["srb.48", "nose.small"], 2, 0.3, 3);
  autoStage(c);
  return c;
}
/** A small station on its own rocket: a cabin for four under a node with a cupola and two docking ports. */
function roost(): Craft {
  const c: Craft = { name: "Roost", parts: [], told: true };
  const node = stackOn(c, null, "node.M");
  stackOn(c, node, "dock.S", "top");
  ring(c, node, "cupola.S", 1, 1, 0, -Math.PI / 2); // toward the planet, as placed in orbit
  ring(c, node, "dock.side", 1, 1, 0, Math.PI / 2);
  const hab = stack(c, node, "hab.M");
  ring(c, hab, "solar.wing", 2, 1.6, 1, Math.PI / 4);
  const upper = stack(c, hab, "bat.M", "pod.probeM", "dec.M", "tank.hM8");
  const engine = stack(c, upper, "eng.vinci", "dec.M", "fair.M");
  const low = stack(c, engine, "adapt.ML", "tank.kL8");
  limited(stack(c, low, "adapt.LM", "eng.m4"), 0.67);
  ring(c, low, "fin.swept", 4, 2.1, 2, Math.PI / 4);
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
}

export const STOCK: StockShip[] = [
  {
    craft: pathfinder(),
    group: "Orbit",
    about:
      "The one to start with. One seat and two stages: up to a low orbit, then home under a parachute.",
  },
  {
    craft: pathfinder(true),
    group: "Orbit",
    only: "earned",
    about:
      "One seat, with thrusters and more fuel: change your orbit, or go round Selene and home. Round Cinder and home only if launched into its tilt.",
  },
  {
    craft: heavy(),
    group: "Moons",
    only: "earned",
    about:
      "For a trip round Selene. A science module, two small solid boosters, a hydrogen stage, and fuel to go into orbit there and come home. It can't land.",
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
      "Ten to a low orbit and home: three in the capsule, seven in the cabin under it. The most people on one rocket, with fuel for a trip round Selene.",
  },
  {
    craft: farseer(),
    group: "Planets",
    about:
      "For the outer planets. A probe with nobody aboard, on a hydrogen stage: into orbit round Magnus, with fuel left to visit its moons.",
  },
  {
    craft: colossus(),
    group: "Planets",
    only: "own",
    placeAt: "Ochre",
    about:
      "For the inner planets. Three people and a living module, into orbit round Ochre and home again, on three nuclear engines. They push gently: a long burn, begun early. Keep walkers away from them while they run. Come home in the capsule. Placed in orbit, it starts round Ochre.",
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
      "The space tug. Nobody aboard: it reaches low orbit with fuel to spare, waits there, docks with up to eight tonnes, takes it into orbit round Selene and comes back.",
  },
  {
    craft: cricket(),
    group: "Orbit",
    only: "earned",
    about:
      "Small and cheap. Two solid motors take a probe to space, and it comes back under a parachute. Let go of the last motor before it falls into the air again.",
  },
  {
    craft: chirp(),
    group: "Orbit",
    only: "earned",
    about:
      "A camp's antenna above the air: the Cricket with two dishes and four motors. Let go of the last motor before it falls into the air again.",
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
      "One seat to a low orbit and home, on a single engine. Simpler and cheaper than Pathfinder.",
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
      "Three passengers once round Tellus and home, or with care past Selene and back. The capsule and the cabin come down together, and the parachute opens by itself.",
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
    only: "earned",
    about:
      "The smallest plane with an engine. Space starts it, Z is full throttle, S lifts the nose at about 35 m/s. It cruises at 50 m/s, with fuel of its own for two hours. To land, throttle down, keep the wings level, then hold B to brake.",
  },
  {
    craft: swift(),
    group: "Planes and rovers",
    about:
      "A light propeller plane, and the one to learn on. It starts on the runway: Space to start the engine, Z for full throttle, S to lift the nose at about 40 m/s. Y is plane mode.",
  },
  {
    craft: heron(),
    group: "Planes and rovers",
    about:
      "The plane that carries: four passengers in the cabin, two tonnes in the hold. Load and board them at your own base, from the menu of each. Lift the nose at about 50 m/s; full, it wants 500 m of runway.",
  },
  {
    craft: kestrel(),
    group: "Planes and rovers",
    about:
      "A light jet. Lift the nose at about 70 m/s; it needs 450 m of runway, and flies at nearly 190 m/s down low.",
  },
  {
    craft: peregrine(),
    group: "Planes and rovers",
    only: "own",
    about:
      "The fastest plane: a delta with an afterburner, past the speed of sound low down and near Mach 1.8 high up. Space, then Z; lift the nose at about 90 m/s. Switch the jet to Afterburner in its menu, which drinks the fuel: under five minutes of it low down. Come in at about 70 m/s.",
  },
  {
    craft: albatross(),
    group: "Planes and rovers",
    only: "own",
    about:
      "The big carrier: six tonnes in the hold. Load it at your own base from the menu of the hold. Lift the nose at about 70 m/s empty, 90 full; full, it wants a kilometre of runway, and more than that to stop. Come in at about 75 m/s empty, 90 full.",
  },
  {
    craft: moth(),
    group: "Planes and rovers",
    only: "own",
    about:
      "An electric plane, for worlds with air nobody can breathe: Nimbus and Nebula above all. At home it is weak: turn gently and keep clear of hills. About 25 minutes on its batteries, so turn back in good time. Lift the nose at about 28 m/s at home. Open its panels on the ground to charge.",
  },
  {
    craft: swallow(),
    group: "Planes and rovers",
    only: "own",
    about:
      "A spaceplane to orbit and back. Take off on the jet, lifting the nose at about 100 m/s. Turn east, then hold the nose about 8 degrees up at full throttle and let it gather speed: near 29 km, past 1,100 m/s, the engine turns rocket by itself. Steeper than 12 degrees and it will not get there. Then climb at about 30 degrees and level off toward 80 km. In orbit, slow down until the low point is 30 km, fold the wheels, and hold the nose 45 degrees above your path, belly down, until you are slow. When it starts to climb again, bank to 60 degrees, or it skips along the top of the air for an hour. It glides home: land at about 80 m/s.",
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
