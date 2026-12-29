import assert from "node:assert/strict";
import test from "node:test";
import { flightsIn } from "../src/ksp/savedGame";
import { worldFromSave } from "../src/ksp/saveWorld";
import { airLoads, wingOf } from "../src/sim/aero";
import { BODIES, WORLDS, surfaceVelocity } from "../src/sim/bodies";
import { atBody } from "../src/sim/axis";
import { Flight } from "../src/sim/flight";
import { homeHeight } from "../src/sim/goHome";
import { carryOn, trackOf } from "../src/sim/idle";
import type { Hull } from "../src/sim/hull";
import { propagate } from "../src/sim/kepler";
import { partDef } from "../src/vessel/catalog";
import { orient } from "../src/vessel/craft";
import { note, seenAt } from "../src/world/course";
import type { FlightSave } from "../src/sim/protocol";
import { predict } from "../src/sim/predict";
import { chain } from "../src/sim/queue";
import { add, cross, len, norm, scale, sub, type Vec3 } from "../src/sim/vec";
import { compile } from "../src/vessel/craft";
import { EXAMPLES } from "../src/vessel/stock";
import { grabbedPort, gripPort, join, part } from "../src/vessel/dock";
import type { Hooks } from "../src/world/live";
import {
  NoStore,
  fromFile,
  newWorld,
  toFile,
  type Vessel,
} from "../src/world/store";

/**
 * A ship taken out of the world and put back carries on exactly as if it had never left. This alone catches a piece
 * of flight state missing from FlightSave, or a pose stored in the wrong frame: neither shows on screen at once, and
 * both quietly ruin saved worlds.
 */
const craft = compile(EXAMPLES[0]);
const fly = (f: Flight, s: number) => {
  for (let i = 0; i < s * 60; i++) f.tick(1 / 60);
};
/** Out to a file and back, as a saved world is. (A file leaves out what it is docked to, and handed over: nobody else is in there.) */
const kept = (s: FlightSave): FlightSave => ({
  ...fromFile(
    toFile({
      world: newWorld("w"),
      designs: [{ hash: "d", craft: EXAMPLES[0] }],
      vessels: [
        {
          id: "v",
          name: "v",
          design: "d",
          state: s,
          rolledOut: 0,
          flown: true,
        },
      ],
    }),
  ).vessels[0].state,
  ...(s.dock && { dock: structuredClone(s.dock) }),
  ...(s.parcels && { parcels: structuredClone(s.parcels) }),
});
const again = (s: FlightSave) => {
  const f = new Flight(craft);
  f.restore(s, "");
  return f;
};
const near = (a: Vec3, b: Vec3, most: number, what: string) =>
  assert.ok(len(sub(a, b)) < most, `${what}: ${len(sub(a, b))} apart`);

const at: Record<string, () => Flight> = {
  "on the pad": () => {
    const f = new Flight(craft);
    f.reset("pad", 5000);
    fly(f, 3);
    return f;
  },
  "counting down": () => {
    const f = new Flight(craft);
    f.reset("pad", 5000);
    f.stageNext();
    fly(f, 3);
    return f;
  },
  "climbing under thrust": () => {
    const f = new Flight(craft);
    f.reset("pad", 5000);
    f.stageNext();
    fly(f, 30);
    assert.equal(f.mode, "flight");
    return f;
  },
  "coasting in orbit": () => {
    const f = new Flight(craft);
    f.reset("orbit", 5000);
    fly(f, 5);
    return f;
  },
  // Its orbit isn't where it stands: forgotten in one place, it shifts by that much every time it is saved.
  "docked with another agency's ship": () => {
    const f = new Flight(craft);
    f.reset("orbit", 5000);
    fly(f, 5);
    const { t, body, r, v } = f.save();
    f.docked.moor(
      {
        off: [30, -200, 120],
        to: [{ a: "a", id: "b", part: 0, end: "top", since: t }],
      },
      { t, body, r, v },
    );
    f.docked.give({ a: "a", id: "b" }, ".fuel", 100, 0);
    fly(f, 5);
    return f;
  },
};
for (const [name, start] of Object.entries(at)) {
  test(`saved and restored ${name}`, () => {
    const a = start();
    const b = again(kept(a.save()));
    fly(a, 20);
    fly(b, 20);
    const x = a.save();
    const y = b.save();
    assert.equal(y.mode, x.mode);
    assert.equal(y.stageIdx, x.stageIdx);
    near(x.r, y.r, 0.01, "place");
    near(x.v, y.v, 0.001, "speed");
    assert.ok(
      Math.abs(x.q.reduce((s, c, i) => s + c * y.q[i], 0)) > 1 - 1e-9,
      "attitude",
    );
    x.prop.forEach((p, i) =>
      assert.ok(Math.abs(p - y.prop[i]) < 0.01, "propellant"),
    );
    assert.deepEqual(y.chuteT, x.chuteT);
    assert.deepEqual(y.parcels, x.parcels); // forgotten, what it handed over would be in its tanks and theirs
    assert.equal(!!x.parcels, !!x.dock);
  });
}

for (const name of [
  "on the pad",
  "coasting in orbit",
  "docked with another agency's ship",
]) {
  test(`left to itself ${name}`, () => {
    const a = at[name]();
    const s = kept(a.save());
    const T = 40_000;
    a.warpTo(a.t + T);
    fly(a, 50); // (at the 1 000× of a low orbit)
    assert.equal(a.warpTarget, null, "there");
    const idle = carryOn(s, s.mode === "landed" ? null : trackOf(s), a.t);
    near(a.r, idle.r, 0.5, "place");
    near(a.v, idle.v, 0.01, "speed");
    const told = seenAt(
      note(null, s, s.mode === "landed" ? null : trackOf(s)),
      a.t,
      a.t,
    ); // as the others see it
    assert.ok(told.is === "here");
    near(a.r, told.r, 0.5, "place, told");
    const b = again(idle);
    fly(a, 1);
    fly(b, 1);
    near(a.r, b.r, 0.5, "place, flown on");
  });
}

/**
 * Return home from every moon, out of a level orbit, a tilted one and a backward one, arrives at the height meant. This
 * alone catches a burn that misses: nobody flies home from all of them, and one that comes in too low kills the crew.
 */
test("home from every moon", () => {
  for (const M of WORLDS) {
    for (const tilt of [0, 0.5, 2.6]) {
      const P = M.parent === null ? null : BODIES[M.parent];
      if (!P || P.star) continue;
      const R =
        M.radius +
        Math.max(M.atmosphere?.top ?? 0, M.terrain.maxHeight) +
        12_000;
      const v = Math.sqrt(M.mu / R);
      const [got] = chain(
        predict(
          M.id,
          [R, 0, 0],
          [0, v * Math.sin(tilt), -v * Math.cos(tilt)],
          5000,
        ),
        5000,
        [
          {
            t: 0,
            pg: 0,
            nm: 0,
            rd: 0,
            recipe: { kind: "return", body: M.id },
            solve: true,
          },
        ],
      );
      assert.ok(!("error" in got), `${M.name}: ${"error" in got && got.error}`);
      assert.equal(got.path[1].body, P.id, M.name);
      assert.ok(
        Math.abs(got.path[1].el.periapsis - homeHeight(P).rp) < 2_000,
        `${M.name}: ${got.path[1].el.periapsis - homeHeight(P).rp} m off`,
      );
    }
  }
});

/** Air only ever takes speed away. This alone catches a wrong sign in the lift of a wing at some odd angle: a ship that speeds up by itself, once in a while; or a glider its own flaps keep up for hours. */
test("air never pushes a ship along", () => {
  let x = 7;
  const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const one = () => rnd() * 2 - 1;
  for (let i = 0; i < 20_000; i++) {
    const n: Vec3 = [one(), one(), one()];
    const l = len(n);
    const v: Vec3 = [one() * 900, one() * 900, one() * 900];
    const w: Vec3 = [one(), one(), one()];
    const span = 0.2 + 5 * rnd();
    const area = 0.1 + 9 * rnd();
    const f = {
      i: 0,
      pos: [one() * 5, one() * 5, one() * 5] as Vec3,
      n: [n[0] / l, n[1] / l, n[2] / l] as Vec3,
      area,
      steer: true,
      ...wingOf(span, area, rnd() < 0.2, rnd(), 60 * rnd()),
    };
    const { F, damp } = airLoads(
      v,
      w,
      [0, 0, 0],
      1,
      4 * rnd(),
      { x: [9, 0, 30], z: [5, 0, 20] },
      1,
      [f],
      () => true,
    );
    assert.ok(
      F[0] * v[0] + F[1] * v[1] + F[2] * v[2] <= 0,
      `pushed along at ${v.join()}, wing facing ${f.n.join()}`,
    );
    const still = airLoads(
      [0, 0, 0],
      w,
      [0, 0, 0],
      1,
      0,
      { x: [0, 0, 0], z: [0, 0, 0] },
      1,
      [f],
      () => true,
    ).damp;
    assert.ok(
      still[0] * w[0] + still[1] * w[1] + still[2] * w[2] <= 1e-9,
      `spun up, turning at ${w.join()}`,
    );
    assert.ok(damp.every(isFinite));
    const calm = airLoads(
      v,
      [0, 0, 0],
      [0, 0, 0],
      1,
      4 * rnd(),
      { x: [0, 0, 0], z: [0, 0, 0] },
      1,
      [f],
      () => true,
    );
    const t = one(); // its flap turned part of the way
    for (const g of calm.flaps) {
      const gives = v.reduce(
        (p, x, a) => p + x * (calm.F[a] + t * g.F[a] + t * t * g.drag[a]),
        0,
      );
      assert.ok(
        gives <= 1e-6 * len(v) ** 3,
        `pushed along by a flap turned ${t} at ${v.join()}, wing facing ${f.n.join()}`,
      );
    }
  }
});

/**
 * Ships never pass through each other. This alone catches a step that jumps one past the other: at orbital speed they
 * cross a ship's width in less than a thousandth of a frame, and nobody would see it happen.
 */
test("head-on in orbit, on long frames, both are wrecked", () => {
  const hulls: Hull[] = craft.parts.map((p, part) => {
    const d = partDef(p.def);
    return {
      part,
      pts: Array.from({ length: 24 }, (_, i): Vec3 => {
        const a = ((i >> 1) / 12) * 2 * Math.PI;
        const r = Math.max(0.05, i & 1 ? d.rTop : d.rBot);
        return add(
          p.pos,
          orient(p, [r * Math.cos(a), i & 1 ? d.h : 0, r * Math.sin(a)]),
        );
      }),
    };
  });
  const f = new Flight(craft);
  f.reset("orbit", 5000);
  f.hulls = hulls;
  // Another, coming the other way, that will be here in one second.
  const s = f.save();
  const mu = f.body.mu;
  const at = propagate(s.r, s.v, 1, mu);
  const U = 4000;
  const back = propagate(
    at.r,
    sub(at.v, scale(norm(cross(at.v, at.r)), U)),
    -1,
    mu,
  );
  f.crowd.set(
    [
      {
        id: "b",
        name: "B",
        how: "mine",
        craft,
        hulls,
        track: null,
        state: { ...s, r: back.r, v: back.v, mode: "rails" },
      },
    ],
    f.t,
  );
  let other = "";
  for (let i = 0; i < 12 && f.mode !== "destroyed"; i++) {
    f.tick(0.25);
    for (const m of f.snapshot().others) other ||= m.gone ?? "";
  }
  assert.equal(f.mode, "destroyed");
  assert.ok(other, "the other one too");

  // The same, with the other another agency's and its shield up. This alone catches a shield that lets a fast ship through or damages it.
  const g = new Flight(craft);
  g.reset("orbit", 5000);
  g.hulls = hulls;
  g.crowd.set(
    [
      {
        id: "b",
        name: "B",
        how: "linked",
        mass: 1000,
        shield: true,
        craft,
        hulls,
        track: null,
        state: { ...s, r: back.r, v: back.v, mode: "rails" },
      },
    ],
    g.t,
  );
  for (let i = 0; i < 12; i++) g.tick(0.25);
  assert.notEqual(g.mode, "destroyed");
  assert.equal(g.crowd.bounced, 1, "thrown off once");
  assert.equal(g.lost.size, 0);
  // Kilometres off by now, and no shield: its word that it ran into this one moves nothing.
  g.crowd.set(
    [
      {
        id: "b",
        name: "B",
        how: "linked",
        mass: 1000,
        craft,
        hulls,
        track: null,
        state: {
          ...g.save(),
          r: add(g.r, scale(norm(g.r), 5000)),
          mode: "rails",
        },
      },
    ],
    g.t,
  );
  const was = [...g.v];
  g.meeting.bumped({ id: "b", J: [5e7, 0, 0], at: [0, 0, 0] });
  assert.deepEqual([...g.v], was, "not pushed from afar");
  // A base's dome, met with no other ship about. This alone catches a dome that is only felt when a ship is near, or that flings whoever is inside.
  const d = new Flight(craft);
  d.reset("orbit", 5000);
  d.hulls = hulls;
  const B = d.body;
  // Low in the air, where bases are.
  d.r = scale(norm(d.r), B.radius + 5000);
  d.v = add(surfaceVelocity(B, d.r), scale(norm(cross(d.r, [0, 1, 0])), 200));
  d.mode = "flight";
  d.tick(0.25);
  const fixed = (p: Vec3) => atBody(B, d.t, p);
  d.crowd.domes.set([{ id: "x", body: B.id, at: fixed(d.r), r: 300 }]);
  d.tick(0.25);
  assert.equal(d.crowd.bounced, 0, "inside when it came up");
  d.crowd.domes.set([
    {
      id: "y",
      body: B.id,
      at: fixed(add(d.r, scale(sub(d.v, surfaceVelocity(B, d.r)), 2))),
      r: 100,
    },
  ]);
  for (let i = 0; i < 12; i++) d.tick(0.25);
  assert.equal(d.crowd.bounced, 1, "thrown off the dome");
});

/** The world being played. Nothing is drawn, but its files ask for a screen as they load. */
async function liveWorld() {
  const any: unknown = new Proxy(() => any, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => "" : any),
    set: () => true,
    construct: () => any as object,
  });
  for (const k of ["matchMedia", "addEventListener", "document", "window"])
    if (!(k in globalThis)) Object.assign(globalThis, { [k]: any });
  return (await import("../src/world/live")).LiveWorld;
}

/**
 * A save opened while the mod of one of its worlds is off, kept as a file (as the backup does) and opened again with it
 * on: the ship and the base there are back. This alone catches a place that drops what it can't show: nothing on screen
 * tells, and the next save makes it final.
 */
test("what is at a world from a mod outlasts the mod being off", async () => {
  const LiveWorld = await liveWorld();
  const all = BODIES as Record<number, (typeof BODIES)[number]>;
  const far = { ...BODIES[1], id: 1_234_567, name: "Far" };
  const w = newWorld("Test");
  w.sites.push({
    id: "base",
    name: "Base",
    agency: w.agency.id,
    body: far.id,
    dir: [1, 0, 0],
    height: 5,
  });
  w.stock = { base: { material: 70 } as never };
  w.flags = [
    {
      body: far.id,
      at: [1, 0, 0],
      face: [0, 1, 0],
      by: "Zib",
      name: "Far",
      color: "#ffffff",
    },
  ];
  const ship = (id: string, body: number): Vessel => ({
    id,
    name: id,
    design: "d",
    state: { ...kept(new Flight(craft).save()), body },
    rolledOut: 0,
    flown: true,
  });
  const design = { hash: "d", craft: EXAMPLES[0] };
  const none = new Proxy({}, { get: () => () => undefined });
  const open = (text: string) => {
    const c = fromFile(text);
    return new LiveWorld(c.world, c, new NoStore(), none as Hooks);
  };
  const off = open(
    toFile({
      world: w,
      vessels: [ship("here", 0), ship("there", far.id)],
      designs: [design],
    }),
  );
  assert.deepEqual(
    off.all.map((v) => v.id),
    ["here"],
  );
  assert.equal(off.world.sites.length, 1);
  off.back(off.before()); // a checkpoint from meanwhile has it too
  const file = toFile(off.contents());
  all[far.id] = far;
  try {
    const on = open(file);
    assert.deepEqual(on.all.map((v) => v.id).sort(), ["here", "there"]);
    assert.equal(on.world.sites[1]?.id, "base");
    assert.ok(on.world.stock?.base);
    assert.equal(on.world.flags.length, 1);
    assert.equal(on.world.away, undefined);
  } finally {
    delete all[far.id];
  }
});

/**
 * A supply run comes down while nobody watches. What this alone catches: a landing that is told again after a reload, or never
 * once time was gone back, so that a base's books get the same load twice or not at all, and nothing says so.
 */
test("a supply ship lands once, whatever is reloaded or gone back", async () => {
  const LiveWorld = await liveWorld();
  const down = kept(new Flight(craft).save());
  const track = { stop: null, until: Infinity } as never;
  const plan = {
    phases: [
      { t: 0, state: down, track, what: "launch" as const },
      { t: 100, state: down, track, what: "down" as const },
    ],
    cost: 0,
    arrive: 100,
  };
  let landings = 0;
  const hooks = new Proxy(
    {
      auto: () => Promise.resolve(structuredClone(plan)),
      landed: () => void landings++,
    },
    { get: (o, k) => o[k as keyof Hooks] ?? (() => undefined) },
  ) as Hooks;
  const again = (l: InstanceType<typeof LiveWorld>) => {
    const c = l.contents(); // (what the browser keeps; a file leaves flights like this out)
    return new LiveWorld(c.world, c, new NoStore(), hooks);
  };
  const world = newWorld("Test");
  const none = { world, vessels: [], designs: [] };
  const first = new LiveWorld(world, none, new NoStore(), hooks);
  first.send("Run", EXAMPLES[0], plan, {
    route: "a>b",
    t0: 0,
    spot: [0, 0],
    short: false,
  });
  await first.look(() => 50);
  assert.equal(landings, 0);
  const l = again(first); // closed and opened on the way
  const before = l.before();
  await l.look(() => 200);
  assert.equal(landings, 1);
  await l.look(() => 300);
  await again(l).look(() => 400); // and after it was down
  assert.equal(landings, 1);
  l.back(before);
  await l.look(() => 200);
  assert.equal(landings, 2); // gone back to before it: once more, as the books were taken back too
});

/**
 * A ship a grabber holds has no port of its own to be let go by: all there is of the joint is what the design keeps.
 * Lost or misread in a save, the two can never come apart again. (With engines that have been lit, as letting go once
 * never ended then.)
 */
test("a held ship comes apart after saving and loading", () => {
  const ship = (name: string) => {
    const made = structuredClone(EXAMPLES.find((c) => c.name === "Drover")!);
    if (name === "tug")
      made.parts.find((p) => p.part === "dock.S")!.part = "claw.XM";
    const c = compile(made);
    const f = new Flight(c);
    f.reset("orbit", 0);
    return { name, craft: made, c, s: f.save() };
  };
  const a = ship("tug");
  const b = ship("other");
  const claw = a.c.parts.findIndex((p) => p.def === "claw.XM");
  const pb = grabbedPort(a, claw, b, 0, [1, 0, 0], 0.4);
  const held = join(a, gripPort(a.c, claw), b, pb);
  held.s.engStarts = [[held.c.engines[0].part, 1, false]];
  const back = fromFile(
    toFile({
      world: newWorld("w"),
      designs: [{ hash: "d", craft: held.craft }],
      vessels: [
        {
          id: "v",
          name: "v",
          design: "d",
          state: held.s,
          rolledOut: 0,
          flown: true,
        },
      ],
    }),
  );
  const craft = back.designs[0].craft;
  const c = compile(craft);
  const { rest, other } = part(
    { name: "v", craft, c, s: back.vessels[0].state },
    c.joints[0].part,
  );
  const claws = (x: typeof rest) =>
    x.craft.parts.filter((p) => p.part === "claw.XM").length;
  assert.deepEqual([claws(rest), claws(other)], [1, 0]);
  assert.ok(other.craft.parts.length > 1);
  assert.equal(
    rest.craft.parts.length + other.craft.parts.length,
    held.craft.parts.length,
  );
});

/**
 * A KSP saved game brought in loses nobody and starts nothing over. This alone catches somebody who is on no ship and not at
 * home either (no seat in our cabin, out on a walk, their world not here), and a ship whose spent stage would fire again.
 */
test("a KSP save keeps its people, charge and stage", () => {
  // (a save is indented, and what is in it is found by that)
  const node = (name: string, values: string[], ...inner: string[]): string =>
    `${name}\n{\n${[...values, ...inner].join("\n").replace(/^/gm, "\t")}\n}`;
  const pod = (...crew: string[]) =>
    node(
      "PART",
      [
        "name = mk1pod",
        "position = 0,0,0",
        "rotation = 0,0,0,1",
        "istg = -1",
      ].concat(crew.map((c) => `crew = ${c}`)),
      node("RESOURCE", [
        "name = ElectricCharge",
        "amount = 10",
        "maxAmount = 50",
      ]),
    );
  const chute = node(
    "PART",
    ["name = parachuteSingle", "parent = 0", "position = 0,1,0"].concat([
      "rotation = 0,0,0,1",
      "attN = bottom, 0",
      "istg = 1",
    ]),
    node("MODULE", ["name = ModuleParachute", "persistentState = CUT"]),
  );
  const ship = (name: string, type: string, ref: number, ...parts: string[]) =>
    node(
      "VESSEL",
      [
        `name = ${name}`,
        `type = ${type}`,
        "sit = ORBITING",
        "root = 0",
        "stg = 1",
      ],
      ...parts,
      node("ORBIT", [
        "SMA = 800000",
        ...["ECC", "INC", "LPE", "LAN", "MNA", "EPH"].map((k) => `${k} = 0`),
        `REF = ${ref}`,
      ]),
    );
  const text = node(
    "GAME",
    [],
    node(
      "FLIGHTSTATE",
      ["UT = 0"],
      ship("Two in one seat", "Ship", 1, pod("Ann", "Ben"), chute),
      ship("Empty", "Ship", 2, pod()),
      ship("Cat", "EVA", 2, pod("Cat")),
      ship("Nowhere", "Ship", 77, pod("Dan")),
    ),
    node(
      "ROSTER",
      [],
      ...["Ann", "Ben", "Cat", "Dan", "Evelyn", "Gus"].map((n) =>
        node("KERBAL", [
          `name = ${n}`,
          "type = Crew",
          `state = ${n === "Gus" ? "Dead" : "Available"}`,
        ]),
      ),
    ),
  );
  const { contents: made, notes } = worldFromSave("w", [...flightsIn(text)]);
  const contents = fromFile(toFile(made)); // (reading a world drops whoever isn't sound)
  const [two, empty] = contents.vessels.map((v) => v.state);
  assert.deepEqual(contents.world.crew.hired.map((m) => m.name).sort(), [
    "Ann",
    "Ben",
    "Cat",
    "Dan",
    "Evelyn",
  ]);
  assert.deepEqual(
    two.crew?.aboard.map((c) => c.name),
    ["Ann"],
  );
  assert.deepEqual(
    empty.crew?.aboard.map((c) => c.name),
    ["Cat"],
  );
  assert.match(notes.join("\n"), /No seat in reach: Ben, Dan/);
  assert.equal(two.power!.charge, 0.2 * two.power!.cap);
  assert.equal(two.stageIdx, 1);
  assert.deepEqual(two.chuteT, [-Infinity]);
});
