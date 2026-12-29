// @ts-nocheck: a tool to measure with, not part of the game
/**
 * Every kind of job through the list of deeds, with the near misses: what is flown is faked (a snapshot at each step, as the sim
 * would give it), but what judges it is the game's own: DeedWatch, the ledger and the places the terrain gives. node test/fly/run.mjs jobs
 */
import { DeedWatch } from "/src/progress/watch";
import { apartTrips } from "/src/progress/trip";
import { Program, earning } from "/src/progress/program";
import { offers, standing } from "/src/progress/ledger";
import { guestsFor } from "/src/crew/roster";
import { placeOf } from "/src/world/errands";
import { RESOURCES, GOODS } from "/src/vessel/resources";
import { HOME } from "/src/terrain/sites";
import { BODIES, TELLUS } from "/src/sim/bodies";
import { compile } from "/src/vessel/craft";
import { EXAMPLES } from "/src/vessel/stock";
import { add, cross, norm, scale } from "/src/sim/vec";
import { atWorld, spinVec } from "/src/sim/axis";
import { addJobKind, jobFor } from "/src/progress/jobs";

const HOME_DIR = norm(HOME.dir);
const SELENE_BASE = {
  id: "b1",
  name: "Selene 1",
  body: 1,
  dir: norm([-0.9, 0.1, 0.2]),
};
const R = (b) => BODIES[b].radius;
/** m east of a planet-fixed direction. */
const shift = (d, m, b = 0) =>
  norm(add(d, scale(norm(cross([0, 1, 0], d)), m / R(b))));
const NEEDS = {
  dust: ["heat"],
  far: ["@touch"],
  hop: ["capsule", "cabins"],
  ferry: ["props"],
  tour: ["cabins", "hydrogen", "@circle"],
  flyby: ["cabins", "hydrogen", "w37", "@circle"],
  haul: ["props"],
  weather: ["props", "antenna"],
  supply: ["@founded"],
  fuel: ["docking"],
  ore: ["mining"],
};
RESOURCES.set("isru.fuel-ore", { name: "Fuel ore", store: "ore" });

/** A new world where exactly this kind is on offer (along with those that need nothing), and a ship to fly. */
function setup(kind) {
  const list = (NEEDS[kind] ?? []).map((n) =>
    n[0] === "@"
      ? { t: 0, m: 0, s: 0, did: n.slice(1) }
      : { t: 0, m: 0, s: 0, learn: n },
  );
  // (kinds take turns when more than four are possible: turn some down until this one is on offer)
  let world;
  let program;
  let job;
  for (let n = 0; n < 8 && !job; n++) {
    world = earning(
      { id: "w", t: 0, rules: {}, sites: [], agency: { id: "ag" } },
      [...list, ...turned(list, n)],
    );
    program = new Program(
      () => world,
      () => {},
    );
    job = offers("ag", program.now).find((j) => j.kind === kind);
  }
  const craft = compile(EXAMPLES[0]);
  const n = craft.parts.length;
  craft.parts.push({ def: "sci.bottle", seg: 0 }, { def: "sci.scoop", seg: 0 });
  if (kind === "weather") craft.parts.push({ def: "sci.weather", seg: 0 });
  const v = {
    id: "ship1",
    state: { lost: [], crew: { aboard: [], out: [] }, stores: {} },
    trip: undefined,
  };
  const live = {
    world,
    active: v,
    idle: new Map(),
    went: (x, t) => {
      x.trip = t;
    },
  };
  const gone = [];
  let cur = null;
  const news = [];
  const bases = [SELENE_BASE];
  const place = (j) => placeOf(j, { body: 0, dir: HOME_DIR }, bases);
  const known = new Set();
  const worked = [];
  const watch = new DeedWatch({
    live: () => live,
    program,
    snap: () => cur,
    craft: () => craft,
    studied: (m) =>
      m ? worked.some((x) => x.t === m.t) : worked.some((x) => x.body !== 0),
    measured: (kinds) => kinds.some((k) => known.has(k)),
    over: (s) => s.over ?? 0,
    say: (x) => news.push(x),
    add: (e) =>
      program.add(e, {
        agency: "ag",
        site: () => true,
        ship: () => null,
        there: () => false,
      }),
    place,
    atBase: (b, d) =>
      b === 0 &&
      Math.abs(d[0] - HOME_DIR[0]) +
        Math.abs(d[1] - HOME_DIR[1]) +
        Math.abs(d[2] - HOME_DIR[2]) <
        (3000 / R(0)) * 1.7,
    paid: (_v, j) => gone.push(j.id),
  });
  let t = 0;
  /** One moment: where (planet-fixed direction and height over the ground, m), and what is aboard. */
  const at = (body, dir, h, o = {}) => {
    t += 60;
    const B = BODIES[body];
    const r = atWorld(B, t, scale(dir, R(body) + h));
    const landed = o.landed ?? h === 0;
    const aboard = [
      { id: "zap", part: 0, seat: 0 },
      ...(o.guests ?? []).map((id, i) => ({ id, part: 0, seat: i + 1 })),
    ];
    cur = {
      t,
      gen: 1,
      mode: o.mode ?? (landed ? "landed" : "flight"),
      body,
      r,
      // (a speed: a round orbit, the way the world turns)
      v:
        typeof o.v === "number"
          ? scale(norm(cross(spinVec(B), r)), o.v)
          : (o.v ?? [0, 0, 0]),
      press: {},
      stageIdx: 0,
      crew: { aboard, out: [] },
      mods: o.mods ?? {},
      stores: { kg: o.stores ?? {}, room: {} },
      prop: o.prop ?? craft.segments.map(() => 0),
      over: h,
    };
    v.state.crew.aboard = aboard;
    v.state.stores = o.stores ?? {};
    watch.tick();
  };
  /** A full bottle: what is in it was taken just now, the first time it is seen. */
  const taken = new Map();
  const sample = (s) => {
    const k = `${s.kind}/${s.body}/${s.dir}`;
    if (!taken.has(k)) taken.set(k, t + 1);
    return {
      [n]: {
        sample: { full: true, note: "", from: "", ...s, t: taken.get(k) },
      },
    };
  };
  return {
    job,
    program,
    at,
    v,
    sample,
    news,
    gone,
    place: job && place(job),
    watch,
    craft,
    bases,
    known,
    worked,
    t: () => t,
  };
}
const paidOf = (x, kind) =>
  x.program.list.find((e) => e.job?.startsWith(`${kind}:`));
const results = [];
/** A case: what should happen, and the flight that makes it happen. */
function run(kind, name, want, fly) {
  const x = setup(kind);
  if (!x.job) return results.push({ kind, name, want, got: "NO JOB OFFERED" });
  x.at(0, HOME_DIR, 0); // on the pad
  fly(x, x.job);
  const e = paidOf(x, kind);
  const got = !!e;
  results.push({
    kind,
    name,
    want,
    got: got ? "paid" : "not paid",
    pay: e?.m ?? 0,
    ok: got === (want === "paid"),
    job: x.job.say,
    place: x.place?.name,
  });
}
const up = (x, h = 5000) => x.at(0, HOME_DIR, h, { mode: "flight" });
const orbitV = (h) => {
  const r = R(0) + h;
  const B = TELLUS;
  return Math.sqrt(B.mu / r);
};
const ring = (x, h) => {
  x.at(0, HOME_DIR, h, { mode: "rails", v: orbitV(h) });
  x.at(0, HOME_DIR, h, { mode: "rails", v: orbitV(h) });
};

/** The first of the kinds that take turns turned down, n times over. */
function turned(list, n) {
  const out = [];
  for (let i = 0; i < n; i++)
    out.push({
      t: 0,
      m: 0,
      s: 0,
      skip: offers("ag", standing([...list, ...out]))[2].id,
    });
  return out;
}
export function main() {
  const km = (j) => j.km * 1000;
  // ---- air: opened between lo and hi, and down whole
  run("air", "opened in the window, down at the pad", "paid", (x, j) => {
    up(x);
    x.at(0, HOME_DIR, 5000, {
      mode: "flight",
      mods: x.sample({
        kind: "air",
        body: 0,
        dir: HOME_DIR,
        h: ((km(j) + j.to * 1000) / 2) | 0,
        t: x.t(),
      }),
    });
    x.at(0, HOME_DIR, 0, {
      mods: x.sample({
        kind: "air",
        body: 0,
        dir: HOME_DIR,
        h: ((km(j) + j.to * 1000) / 2) | 0,
        t: 1,
      }),
    });
  });
  run("air", "opened too low", "not paid", (x, j) => {
    up(x);
    x.at(0, HOME_DIR, 0, {
      mods: x.sample({
        kind: "air",
        body: 0,
        dir: HOME_DIR,
        h: Math.max(0, km(j) - 1500),
        t: 61,
      }),
    });
  });
  run("air", "opened too high", "not paid", (x, j) => {
    up(x);
    x.at(0, HOME_DIR, 0, {
      mods: x.sample({
        kind: "air",
        body: 0,
        dir: HOME_DIR,
        h: j.to * 1000 + 2000,
        t: 61,
      }),
    });
  });
  // ---- soil and sea: at the place, and back at a base
  for (const kind of ["soil", "sea"]) {
    const spot = (x, m) => shift(x.place.dir, m);
    const s = (x, m, k = kind) =>
      x.sample({ kind: k, body: 0, dir: spot(x, m), h: 0, t: 100 });
    run(kind, "taken 500 m from the place, down at the pad", "paid", (x) => {
      up(x);
      x.at(0, HOME_DIR, 0, { mods: s(x, 500) });
    });
    run(kind, "taken 2 km from the place", "not paid", (x) => {
      up(x);
      x.at(0, HOME_DIR, 0, { mods: s(x, 2000) });
    });
    run(kind, "taken at the place, down far from any base", "not paid", (x) => {
      up(x);
      x.at(0, shift(HOME_DIR, 30_000), 0, { mods: s(x, 500) });
    });
    run(kind, "the other kind of sample", "not paid", (x) => {
      up(x);
      x.at(0, HOME_DIR, 0, {
        mods: s(x, 500, kind === "soil" ? "sea" : "soil"),
      });
    });
    run(
      kind,
      "taken at the place, flown on, and down at the pad",
      "paid",
      (x) => {
        up(x);
        x.at(0, spot(x, 300), 0, { mods: s(x, 300) });
        x.at(0, spot(x, 300), 800, { mode: "flight" });
        x.at(0, HOME_DIR, 0, { mods: s(x, 300) });
      },
    );
  }
  // ---- one sample, one payment
  const dust = (x) =>
    x.sample({ kind: "dust", body: 0, dir: HOME_DIR, h: 200_000 });
  run("dust", "in the other half after undocking", "not paid", (x) => {
    up(x);
    ring(x, 200_000);
    x.at(0, HOME_DIR, 200_000, { mode: "flight", mods: dust(x) });
    x.v.trip = apartTrips(x.v.trip, () => true).mine;
    x.at(0, HOME_DIR, 5000, { mode: "flight" });
    x.at(0, HOME_DIR, 0);
  });
  run("dust", "the half with the bottle", "paid", (x) => {
    up(x);
    ring(x, 200_000);
    x.at(0, HOME_DIR, 200_000, { mode: "flight", mods: dust(x) });
    x.v.trip = apartTrips(x.v.trip, () => true).other;
    x.at(0, HOME_DIR, 5000, { mode: "flight", mods: dust(x) });
    x.at(0, HOME_DIR, 0, { mods: dust(x) });
  });
  run(
    "dust",
    "a full bottle welded onto a ship that never flew",
    "not paid",
    (x) => {
      const b = dust(x);
      x.at(0, HOME_DIR, 0);
      x.at(0, HOME_DIR, 0);
      x.at(0, HOME_DIR, 0, { mods: b });
      x.at(0, HOME_DIR, 0, { mods: b });
    },
  );
  // ---- dust, far
  run("dust", "orbit dust, home", "paid", (x) => {
    up(x);
    ring(x, 200_000);
    x.at(0, HOME_DIR, 0, {
      mods: x.sample({
        kind: "dust",
        body: 0,
        dir: HOME_DIR,
        h: 200_000,
        t: 5000,
      }),
    });
  });
  run("dust", "only air from 30 km", "not paid", (x) => {
    up(x);
    ring(x, 200_000);
    x.at(0, HOME_DIR, 0, {
      mods: x.sample({
        kind: "air",
        body: 0,
        dir: HOME_DIR,
        h: 30_000,
        t: 5000,
      }),
    });
  });
  run("far", "ground of Selene, home", "paid", (x) => {
    up(x);
    x.at(1, norm([-1, 0, 0]), 0, {
      mods: x.sample({ kind: "soil", body: 1, dir: [-1, 0, 0], h: 0, t: 5000 }),
    });
    x.at(0, HOME_DIR, 0, {
      mods: x.sample({ kind: "soil", body: 1, dir: [-1, 0, 0], h: 0, t: 5000 }),
    });
  });
  const selene = (x) => {
    up(x);
    x.at(1, norm([-1, 0, 0]), 0, {
      mods: x.sample({ kind: "soil", body: 1, dir: [-1, 0, 0], h: 0, t: 5000 }),
    });
    x.at(1, norm([-1, 0, 0]), 60_000, { mode: "flight" });
  };
  run("far", "ground of Selene in a box, still out there", "not paid", selene);
  run("far", "the same, worked on in a lab", "paid", (x) => {
    selene(x);
    x.worked.push(...x.v.trip.samples);
    x.at(1, norm([-1, 0, 0]), 60_000, { mode: "flight" });
  });
  run("far", "another sample was worked on, not this one", "not paid", (x) => {
    selene(x);
    x.worked.push({ ...x.v.trip.samples[0], t: 1 });
    x.at(1, norm([-1, 0, 0]), 60_000, { mode: "flight" });
  });
  run("far", "ground of Tellus only", "not paid", (x) => {
    up(x);
    x.at(0, HOME_DIR, 0, {
      mods: x.sample({ kind: "soil", body: 0, dir: HOME_DIR, h: 0, t: 5000 }),
    });
  });
  // ---- people
  const guests = (j, n = j.people) => guestsFor(j.id, n);
  run("hop", "above the air with all aboard, down whole", "paid", (x, j) => {
    const g = guests(j);
    up(x);
    x.at(0, HOME_DIR, 190_000, { mode: "flight", guests: g });
    x.at(0, HOME_DIR, 0, { guests: g });
  });
  run("hop", "only 60 km up", "not paid", (x, j) => {
    const g = guests(j);
    up(x);
    x.at(0, HOME_DIR, 60_000, { mode: "flight", guests: g });
    x.at(0, HOME_DIR, 0, { guests: g });
  });
  run("hop", "one passenger short", "not paid", (x, j) => {
    const g = guests(j, j.people - 1);
    if (!g.length) return;
    up(x);
    x.at(0, HOME_DIR, 190_000, { mode: "flight", guests: g });
    x.at(0, HOME_DIR, 0, { guests: g });
  });
  run("hop", "passengers of another job", "not paid", (x, j) => {
    const g = guestsFor("hop:99", j.people);
    up(x);
    x.at(0, HOME_DIR, 190_000, { mode: "flight", guests: g });
    x.at(0, HOME_DIR, 0, { guests: g });
  });
  run("ferry", "landed 500 m from the place", "paid", (x, j) => {
    const g = guests(j);
    up(x);
    x.at(0, shift(x.place.dir, 500), 0, { guests: g });
  });
  run("ferry", "landed 2 km from the place", "not paid", (x, j) => {
    const g = guests(j);
    up(x);
    x.at(0, shift(x.place.dir, 2000), 0, { guests: g });
  });
  run("ferry", "one passenger short", "not paid", (x, j) => {
    const g = guests(j, j.people - 1);
    if (!g.length) return;
    up(x);
    x.at(0, shift(x.place.dir, 500), 0, { guests: g });
  });
  run("tour", "once round and home", "paid", (x, j) => {
    const g = guests(j);
    up(x);
    ring(x, 200_000);
    x.at(0, HOME_DIR, 0, { guests: g });
  });
  run("flyby", "past Selene and home", "paid", (x, j) => {
    const g = guests(j);
    up(x);
    x.at(1, norm([-1, 0, 0]), 60_000, { mode: "rails", v: [0, 0, 400] });
    ring(x, 200_000);
    x.at(0, HOME_DIR, 0, { guests: g });
  });
  run("tour", "not round: 60 km up and down", "not paid", (x, j) => {
    const g = guests(j);
    up(x);
    x.at(0, HOME_DIR, 60_000, { mode: "flight", guests: g });
    x.at(0, HOME_DIR, 0, { guests: g });
  });
  // ---- goods
  const load = (j, f = 1) => ({ stores: { [GOODS]: j.kg * f } });
  run("haul", "all loaded, landed 300 m from the place", "paid", (x, j) => {
    x.v.trip = { top: 0, goods: j.kg };
    up(x);
    x.at(0, shift(x.place.dir, 300), 0, load(j));
  });
  run("haul", "10% short", "not paid", (x, j) => {
    x.v.trip = { top: 0, goods: j.kg * 0.9 };
    up(x);
    x.at(0, shift(x.place.dir, 300), 0, load(j, 0.9));
  });
  run(
    "haul",
    "goods never loaded at the pad (came from elsewhere)",
    "not paid",
    (x, j) => {
      up(x);
      x.at(0, shift(x.place.dir, 300), 0, load(j));
    },
  );
  run("haul", "landed 2 km from the place", "not paid", (x, j) => {
    x.v.trip = { top: 0, goods: j.kg };
    up(x);
    x.at(0, shift(x.place.dir, 2000), 0, load(j));
  });
  const box = (x, on) => ({
    mods: {
      [x.craft.parts.findIndex((p) => p.def === "sci.weather")]: {
        instrument: { on, lines: [], at: null },
      },
    },
  });
  run("weather", "landed 2 km from the mark", "paid", (x) => {
    up(x);
    x.at(0, shift(x.place.dir, 2000), 0, box(x, true));
  });
  run("weather", "landed 3 km from the mark", "not paid", (x) => {
    up(x);
    x.at(0, shift(x.place.dir, 3000), 0, box(x, true));
  });
  run("weather", "the box switched off", "not paid", (x) => {
    up(x);
    x.at(0, x.place.dir, 0, box(x, false));
  });
  run("weather", "only over it, not down", "not paid", (x) => {
    up(x);
    x.at(0, x.place.dir, 500, { mode: "flight", ...box(x, true) });
  });
  run("weather", "a hop from 5 km away", "not paid", (x) => {
    x.v.trip = { top: 0, from: shift(x.place.dir, 5000) };
    up(x);
    x.at(0, x.place.dir, 0, box(x, true));
  });
  run("supply", "on Selene, 1 km from the base", "paid", (x, j) => {
    x.v.trip = { top: 0, goods: j.kg };
    up(x);
    x.at(1, shift(SELENE_BASE.dir, 1000, 1), 0, load(j));
  });
  run("supply", "on Selene, 4 km from the base", "not paid", (x, j) => {
    x.v.trip = { top: 0, goods: j.kg };
    up(x);
    x.at(1, shift(SELENE_BASE.dir, 4000, 1), 0, load(j));
  });
  run("supply", "10% short", "not paid", (x, j) => {
    x.v.trip = { top: 0, goods: j.kg * 0.9 };
    up(x);
    x.at(1, shift(SELENE_BASE.dir, 1000, 1), 0, load(j, 0.9));
  });
  // ---- fuel, ore
  const tank = (x, kg) =>
    x.craft.segments.map((s, i) =>
      s.prop > 0 && i === x.craft.segments.findIndex((q) => q.prop > 0)
        ? kg
        : 0,
    );
  run("fuel", "in the asked orbit with enough left", "paid", (x, j) => {
    up(x);
    x.at(0, HOME_DIR, 20_000, { mode: "flight" });
    x.at(0, HOME_DIR, km(j), {
      mode: "rails",
      v: orbitV(km(j)),
      prop: tank(x, j.kg + 100),
    });
    x.at(0, HOME_DIR, km(j), {
      mode: "rails",
      v: orbitV(km(j)),
      prop: tank(x, j.kg + 100),
    });
  });
  run("fuel", "10% short", "not paid", (x, j) => {
    up(x);
    x.at(0, HOME_DIR, km(j), {
      mode: "rails",
      v: orbitV(km(j)),
      prop: tank(x, j.kg * 0.9),
    });
    x.at(0, HOME_DIR, km(j), {
      mode: "rails",
      v: orbitV(km(j)),
      prop: tank(x, j.kg * 0.9),
    });
  });
  run("fuel", "an orbit 40 km too low", "not paid", (x, j) => {
    up(x);
    x.at(0, HOME_DIR, km(j) - 40_000, {
      mode: "rails",
      v: orbitV(km(j) - 40_000),
      prop: tank(x, j.kg + 100),
    });
    x.at(0, HOME_DIR, km(j) - 40_000, {
      mode: "rails",
      v: orbitV(km(j) - 40_000),
      prop: tank(x, j.kg + 100),
    });
  });
  run("ore", "ore home from Selene", "paid", (x, j) => {
    up(x);
    x.at(1, norm([-1, 0, 0]), 0, { stores: { "isru.fuel-ore": j.kg } });
    x.at(0, HOME_DIR, 0, { stores: { "isru.fuel-ore": j.kg + 10 } });
  });
  run("ore", "10% short", "not paid", (x, j) => {
    up(x);
    x.at(1, norm([-1, 0, 0]), 0, { stores: { "isru.fuel-ore": j.kg * 0.9 } });
    x.at(0, HOME_DIR, 0, { stores: { "isru.fuel-ore": j.kg * 0.9 } });
  });
  run("ore", "ore dug without leaving Tellus", "not paid", (x, j) => {
    up(x);
    x.at(0, HOME_DIR, 0, { stores: { "isru.fuel-ore": j.kg } });
  });

  // ---- The table
  let bad = 0;
  for (const r of results) {
    const flag =
      r.ok === false || r.got === "NO JOB OFFERED" ? "  <-- NOT AS WANTED" : "";
    if (flag) bad++;
    console.log(
      `${r.kind.padEnd(7)} ${r.got.padEnd(9)} (want ${r.want.padEnd(8)}) ${r.name}${r.pay ? `  +${r.pay}` : ""}${flag}`,
    );
  }
  console.log(`\n${results.length} cases, ${bad} not as wanted`);
  // ---- Mods, and what the ledger refuses
  console.log(
    "mod kind online:",
    addJobKind(
      "ex.thing",
      { needs: {}, define: () => ({ km: 1, money: 1, say: "x" }) },
      true,
    ),
  );
  console.log(
    "mod kind offline:",
    addJobKind(
      "ex.thing",
      { needs: {}, define: () => ({ km: 1, money: 1, say: "x" }) },
      false,
    ),
    jobFor("ag", "ex.thing", 0).say,
  );
  {
    const w = earning(
      { id: "w", t: 0, rules: {}, sites: [], agency: { id: "ag" } },
      [],
    );
    const p = new Program(
      () => w,
      () => {},
    );
    const f = {
      agency: "ag",
      site: () => true,
      ship: () => null,
      there: () => false,
    };
    console.log(
      "a job not on offer is refused:",
      p.add(
        { t: 1, m: jobFor("ag", "ferry", 0).money, s: 0, job: "ferry:0" },
        f,
      ),
      "| one on offer is taken:",
      p.add({ t: 1, m: jobFor("ag", "air", 0).money, s: 0, job: "air:0" }, f),
    );
    const all = [
      ...["props", "heat", "capsule", "docking", "mining"].map((learn) => ({
        t: 0,
        m: 0,
        s: 0,
        learn,
      })),
      ...["touch", "circle", "founded"].map((did) => ({
        t: 0,
        m: 0,
        s: 0,
        did,
      })),
    ];
    console.log("on offer after 0, 1, 2, 3 jobs turned down:");
    for (let n = 0; n < 4; n++) {
      console.log(
        "  ",
        offers("ag", standing([...all, ...turned(all, n)]))
          .map((j) => j.kind)
          .join(","),
      );
    }
    console.log(
      "a kind unlocked in flight takes nobody's place:",
      offers(
        "ag",
        standing([...all.slice(0, 5), { t: 0, m: 0, s: 0, did: "touch" }]),
      )
        .map((j) => j.kind)
        .join(","),
    );
  }
  for (let n = 0; n < 6; n++) {
    const j = jobFor("ag", "weather", n);
    const p = placeOf(j, { body: 0, dir: HOME_DIR }, []);
    console.log(
      `weather ${n}: ${j.money} credits, ${p?.name}, ${Math.round((Math.acos(p.dir[0] * HOME_DIR[0] + p.dir[1] * HOME_DIR[1] + p.dir[2] * HOME_DIR[2]) * R(0)) / 1000)} km`,
    );
  }
  for (const [kind, deed] of [
    ["quakes", "listen"],
    ["air", "climate"],
    ["temperature", "climate"],
  ]) {
    const x = setup("height");
    x.known.add(kind);
    x.at(0, HOME_DIR, 0);
    x.at(0, HOME_DIR, 0);
    console.log(
      `${kind} in the notebook: ${deed} ${x.program.list.filter((e) => e.did === deed).length} times`,
    );
  }
  {
    // Three samples from one landing, all worked on, and the job on offer again: paid once, and not again at home.
    const x = setup("far");
    x.at(0, HOME_DIR, 0);
    up(x);
    x.at(1, [-1, 0, 0], 60_000, { mode: "flight" });
    x.v.trip.samples = [1, 2, 3].map((t) => ({
      kind: "soil",
      body: 1,
      dir: [-1, 0, 0],
      h: 0,
      t,
    }));
    x.worked.push(...x.v.trip.samples);
    const far = () =>
      x.program.list.filter((e) => e.job?.startsWith("far:")).length;
    for (let n = 0; n < 40; n++) {
      x.at(1, [-1, 0, 0], 60_000, { mode: "flight" });
      const j = offers("ag", x.program.now).find(
        (j) => !["height", "orbit", "far"].includes(j.kind),
      );
      x.program.add(
        { t: x.t(), m: 0, s: 0, skip: j.id },
        {
          agency: "ag",
          site: () => true,
          ship: () => null,
          there: () => false,
        },
      );
    }
    const again = offers("ag", x.program.now).some((j) => j.kind === "far");
    x.at(0, HOME_DIR, 0);
    console.log(
      `three samples of one landing: far paid ${far()} times, on offer again: ${again}, first "study" ${x.program.list.filter((e) => e.did === "study").length} times`,
    );
    if (far() !== 1) process.exitCode = 1;
  }
  if (bad) process.exitCode = 1;
}
