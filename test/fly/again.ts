// @ts-nocheck: a tool to measure with, not part of the game
/**
 * Trips flown in the simulation, recorded as the game does, and sent again at TIMES other times: do they arrive, and is the way
 * unbroken? TRIPS=Selene,Tellus,Cinder,Ochre,Verda TIMES=20 node test/fly/run.mjs again. Tellus: back from Selene, with the same ship.
 */
import fs from "node:fs";
import { addWorlds } from "/src/sim/added";
const SHIPS = {
  Selene: "Pathfinder L",
  Cinder: "Pathfinder L",
  Verda: "Colossus",
};

export async function main() {
  const dir = "plugins/farther/worlds";
  addWorlds(
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => ({
        id: `farther.${f.slice(0, -5)}`,
        mod: "Farther",
        file: JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8")),
      })),
  );
  const { Flight } = await import("/src/sim/flight");
  const { EXAMPLES } = await import("/src/vessel/stock");
  const { BODIES, WORLDS } = await import("/src/sim/bodies");
  const { poseAt } = await import("/src/sim/idle");
  const { propagate } = await import("/src/sim/kepler");
  const { atBody } = await import("/src/sim/axis");
  const { len, sub, norm } = await import("/src/sim/vec");
  const { groundUnder } = await import("/src/terrain/height");
  const { Recorder, prove, planFlight, freeSpots, whenToGo, spareOf } =
    await import("/src/world/routes");
  const { HOME, setSites, siteById, placed, fromPad } =
    await import("/src/terrain/sites");
  const { findRoom } = await import("/src/world/sites");
  const { lowOrbit } = await import("/src/sim/transfer");
  const { bestAscent, left, el } = await import("./ap");
  const { toMoon, planet, lift, fromSelene, home, tickN } =
    await import("./mis");
  const { down, waitFor } = await import("./trip");
  const { ring } = await import("/src/vessel/craft");
  // The probe for far planets, with something to stand on.
  const legged = structuredClone(EXAMPLES.find((x) => x.name === "Farseer"));
  legged.name = "Farseer L";
  const tank = legged.parts.find((p) => p.part === "tank.h6");
  ring(legged, tank, "leg.fixed", 4, 0.1, 9, Math.PI / 4);
  legged.parts.find((p) => p.part === "eng.rl10").limit = 0.3; // (it can't be throttled down far enough to land on)
  const TIMES = +(process.env.TIMES ?? 20);
  const idOf = (name) => WORLDS.find((b) => b.name === name).id;
  const sites = [HOME];
  const found = (body, dir) => {
    const g = findRoom(body, dir);
    if (typeof g === "string") throw new Error(g);
    const name = BODIES[body].name;
    const s = { id: `at${name}`, name, body, ...g };
    sites.push(s);
    setSites(sites);
    return s;
  };

  let tape = [];
  let was = "";
  let n = 0;
  const { tick, restore } = Flight.prototype;
  Flight.prototype.tick = function (dt) {
    tick.call(this, dt);
    if (this.looking) return;
    const k = `${this.mode} ${this.stageIdx} ${this.body.id}`;
    const s = k !== was;
    if (s || ++n % 15 === 0)
      tape.push({ s: structuredClone(this.snapshot()), x: this.save() });
    was = k;
  };
  Flight.prototype.restore = function (...a) {
    this.looking = true; // the copies the autopilot tries things on
    return restore.apply(this, a);
  };
  const siteFor = (s) => {
    const B = BODIES[s.body];
    if (len(s.r) > B.radius + 8000) return null;
    const d = norm(atBody(B, s.t, s.r));
    return (
      sites.find(
        (x) => x.body === s.body && len(sub(norm(x.dir), d)) * B.radius < 3000,
      )?.id ?? null
    );
  };
  /** Down to a site under its orbit; or, where that is out of its way, wherever it comes down, and the base is founded there. */
  const land = (f) => {
    const P = el(f).period;
    const at = f.t + 1.3 * P;
    const under = norm(
      atBody(f.body, at, propagate(f.r, f.v, 1.3 * P, f.body.mu).r),
    );
    const s = found(f.body.id, under);
    const near = len(sub(norm(s.dir), under)) * f.body.radius < 1500;
    if (!near) {
      sites.pop();
      setSites(sites);
    }
    const spot = near
      ? norm(fromPad(placed(s), [1, 0, 95 / f.body.radius]))
      : under;
    const g = down(f, spot, waitFor(f, spot));
    tickN(f, 60 * 60);
    console.log(
      `   down ${g.d.toFixed(0)} m from its spot, ${f.mode} (${f.message}), ${left(f).toFixed(0)} m/s left`,
    );
    return near ? s : ashore(f);
  };
  /** The nearest dry place to where it splashed down, as a site by the shore would be. */
  const ashore = (f) => {
    const d = norm(atBody(f.body, f.t, f.r));
    for (let m = 0; m < 400; m++) {
      try {
        return found(
          f.body.id,
          norm([d[0] + m * 0.004, d[1], d[2] + m * 0.002]),
        );
      } catch {
        /* sea */
      }
    }
    throw new Error("no land near");
  };
  const quiet = async (go) => {
    const L = console.log;
    if (!process.env.LOG) console.log = () => {};
    try {
      return await go();
    } finally {
      console.log = L;
    }
  };

  const check = async (name, to, craft) => {
    let rec;
    let i = 0;
    const r = new Recorder(async () => structuredClone(tape[i].x));
    for (; i < tape.length; i++)
      await r.feed(tape[i].s, rec, siteFor(tape[i].s), (x) => (rec = x));
    const kB = (JSON.stringify(rec ?? null).length / 1024).toFixed(0);
    if (!rec?.end) return console.log(name, "NOT RECORDED", kB, "kB");
    const w = performance.now();
    const route = prove(rec, to.id, craft, craft.name, "r1");
    if (typeof route === "string")
      return console.log(name, "NOT PROVEN:", route);
    const took = performance.now() - w;
    if (process.env.OUT)
      fs.writeFileSync(
        `${process.env.OUT}/${name}.json`,
        JSON.stringify({ route, sites }),
      );
    const spots = freeSpots(siteById(to.id), []);
    const T = { cost: [], days: [], spare: [] };
    let ok = 0;
    let worst = 0;
    let slow = 0;
    const why = new Set();
    for (let k = 0; k < TIMES; k++) {
      const t0 = route.t + 60_000 + k * 1_091_234.5;
      const a = {
        route: "r1",
        t0,
        spot: spots[k % spots.length],
        short: false,
      };
      const g = await whenToGo(
        route,
        a,
        async (x) => {
          const w = performance.now();
          const p = planFlight(route, x);
          slow = Math.max(slow, performance.now() - w);
          return p;
        },
        route.spare + route.cost,
      );
      if (typeof g === "string") {
        why.add(g);
        continue;
      }
      const p = g.plan;
      const spare = spareOf(route, p);
      T.cost.push(p.cost);
      T.days.push((p.arrive - t0) / 21600);
      T.spare.push(spare);
      let sound = true;
      const at = (j, x) => poseAt(p.phases[j].state, p.phases[j].track, x);
      p.phases.forEach((q, j) => {
        if (j) {
          const A = at(j - 1, q.t - 1e-3);
          const C = at(j, q.t);
          if (A.body === C.body) {
            const d = len(sub(A.r, C.r));
            worst = Math.max(worst, d);
            if (d > 3000)
              why.add(
                `${p.phases[j - 1].what} to ${q.what} jumps ${(d / 1000).toFixed(0)} km`,
              );
          }
        }
        const end = Math.min(p.phases[j + 1]?.t ?? q.t, q.t + 1e8);
        for (let x = q.t; x <= end; x += Math.max(0.5, (end - q.t) / 300)) {
          const o = at(j, x);
          const B = BODIES[o.body];
          if (o.r.some((y) => !isFinite(y))) {
            sound = false;
            why.add("nowhere");
          } else if (q.what !== "launch" && !B.ocean) {
            const h = len(o.r) - B.radius;
            if (
              h < B.terrain.maxHeight &&
              h < groundUnder(B.id, atBody(B, x, o.r)) - 1
            ) {
              sound = false;
              why.add(`under the ground of ${B.name} in ${q.what}`);
              if (process.env.LOG)
                console.log(
                  "under",
                  q.what,
                  (x - q.t).toFixed(0),
                  "of",
                  (end - q.t).toFixed(0),
                  h.toFixed(0),
                  groundUnder(B.id, atBody(B, x, o.r)).toFixed(0),
                );
            }
          }
        }
      });
      if (p.phases.at(-1).what !== "down") sound = false;
      if (spare < 0) why.add("not enough fuel");
      else if (sound) ok++;
    }
    const r2 = (x) =>
      `${Math.round(Math.min(...x))}..${Math.round(Math.max(...x))}`;
    console.log(
      `${name}: ${ok}/${TIMES} arrive | flown: used ${route.cost.toFixed(0)}, spare ${route.spare.toFixed(0)} | sent: ${r2(T.cost)} m/s, spare ${r2(T.spare)}, ${r2(T.days)} days | jump ${worst.toFixed(0)} m | ${kB} kB, proof ${took.toFixed(0)} ms, slowest plan ${slow.toFixed(0)} ms`,
      [...why].join("; "),
    );
  };

  for (const name of (
    process.env.TRIPS ?? "Selene,Tellus,Cinder,Ochre,Verda"
  ).split(",")) {
    if (name === "Tellus") continue; // (with Selene)
    const ship = process.env.SHIP ?? SHIPS[name] ?? "Farseer L";
    const craft = [legged, ...EXAMPLES].find((x) => x.name === ship);
    sites.length = 1;
    setSites(sites);
    try {
      let f;
      const s = await quiet(() => {
        const { r } = bestAscent(craft); // (the last it tries is the one: only that is on the tape from its start)
        f = r.f;
        f.warp = 1;
        while (
          tape.length &&
          tape.findLastIndex((x) => x.s.t < 5 && x.s.mode === "landed") > 0
        )
          tape = tape.slice(
            tape.findLastIndex((x) => x.s.t < 5 && x.s.mode === "landed"),
          );
        const B = BODIES[idOf(name)];
        if (B.parent === f.body.id)
          toMoon(
            f,
            B.id,
            Math.max(B.railsFloor + 5000, lowOrbit(B) - B.radius),
          );
        else
          planet(f, B.id, B.atmosphere?.seaLevelDensity > 0.1 ? "air" : "low");
        if (B.atmosphere?.seaLevelDensity > 0.1) {
          home(f);
          tickN(f, 600);
          return ashore(f);
        }
        return land(f);
      });
      await check(name, s, craft);
      if (name !== "Selene" || !process.env.TRIPS?.includes("Tellus")) continue;
      tape = [];
      const h = await quiet(() => {
        tickN(f, 120);
        lift(f);
        fromSelene(f);
        home(f);
        tickN(f, 600);
        return ashore(f);
      });
      await check("Tellus", h, craft);
    } catch (e) {
      console.log(name, ship, "NOT FLOWN:", e.message);
      if (process.env.LOG) console.log(e.stack);
    } finally {
      tape = [];
    }
  }
}
