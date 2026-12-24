// @ts-nocheck: a tool to measure with, not part of the game
/** A trip to Selene flown in the simulation, recorded as the game does, and sent again at other times: is its way unbroken? node test/fly/run.mjs again */
import { Flight } from "/src/sim/flight";
import { EXAMPLES } from "/src/vessel/stock";
import { BODIES, bodyPos, bodyVel } from "/src/sim/bodies";
import { poseAt } from "/src/sim/idle";
import { add, len, sub, norm, dot, qRotate, rotY } from "/src/sim/vec";
import { groundUnder } from "/src/terrain/height";
import { Recorder, prove, planFlight, freeSpots } from "/src/world/routes";
import { siteById } from "/src/terrain/sites";
import { trip, ASC, settle } from "./trip";
const SHIP = process.env.SHIP ?? "Pathfinder L";
export async function main() {
  const site = settle(1, +(process.env.LAT ?? 0), 60);
  const tape = [];
  const tick = Flight.prototype.tick;
  let was = "";
  let n = 0;
  let on = true;
  Flight.prototype.tick = function (dt) {
    tick.call(this, dt);
    if (!on || this.looking) return;
    const k = `${this.mode} ${this.stageIdx} ${this.body.id}`;
    const s = k !== was;
    if (s || ++n % 15 === 0)
      tape.push({ s: { ...this.snapshot() }, x: this.save() });
    was = k;
  };
  const R = Flight.prototype.restore;
  Flight.prototype.restore = function (...a) {
    this.looking = true;
    return R.apply(this, a);
  }; // the copies the autopilot tries things on
  const t = trip(SHIP, ASC[SHIP], 5000);
  on = false;
  console.log(
    "flown",
    t.ok,
    t.why,
    "spare",
    t.spare?.toFixed(0),
    "tape",
    tape.length,
  );
  let rec;
  let end;
  let i = 0;
  const r = new Recorder(async () => structuredClone(tape[i].x));
  for (; i < tape.length; i++) {
    await r.feed(tape[i].s, rec, i < 5 || !rec ? "home" : null, (x, e) => {
      rec = x;
      if (e) end = x.end;
    });
  }
  console.log(
    "recorded",
    !!rec,
    "up",
    rec?.up.at.length,
    rec?.up.states.length,
    "low",
    rec?.low?.length,
    "down",
    rec?.down?.at.length,
    rec?.down?.states.length,
    "ended",
    end?.mode,
    "kB",
    (JSON.stringify(rec).length / 1024).toFixed(0),
  );
  const w = performance.now();
  const route = prove(
    rec,
    "col",
    EXAMPLES.find((x) => x.name === SHIP),
    SHIP,
    "r1",
  );
  if (typeof route === "string") return console.log("NOT PROVEN", route);
  console.log(
    "proven in",
    (performance.now() - w).toFixed(0),
    "ms, spare",
    route.spare.toFixed(0),
    "cost",
    route.cost.toFixed(0),
  );
  const spots = freeSpots(siteById("col"), []);
  if (process.env.OUT)
    (await import("node:fs")).writeFileSync(
      process.env.OUT,
      JSON.stringify({ route, site, rec }),
    );
  let bad = 0;
  let worst = 0;
  let slow = 0;
  const costs = [];
  const days = [];
  for (let k = 0; k < 30; k++) {
    const t0 = 60_000 + k * 91_234.5;
    const a = performance.now();
    const p = planFlight(route, {
      route: "r1",
      t0,
      spot: spots[k % spots.length],
      short: false,
    });
    slow = Math.max(slow, performance.now() - a);
    if (typeof p === "string") {
      bad++;
      console.log("no plan", k, p);
      continue;
    }
    costs.push(p.cost);
    days.push((p.arrive - t0) / 86400);
    // Its place and speed, all the way, just before and after each change and along each stretch.
    const at = (j, x) => {
      const o = poseAt(p.phases[j].state, p.phases[j].track, x);
      const B = BODIES[o.body];
      return { r: add(bodyPos(B, x), o.r), v: add(bodyVel(B, x), o.v), o };
    };
    p.phases.forEach((q, j) => {
      if (j) {
        const A = at(j - 1, q.t);
        const C = at(j, q.t);
        const d = len(sub(A.r, C.r));
        worst = Math.max(worst, d);
        if (d > 50 && k < 3) {
          console.log(
            `  flight ${k}: ${p.phases[j - 1].what} > ${q.what} jumps ${d.toFixed(0)} m, speed ${len(sub(A.v, C.v)).toFixed(1)}`,
          );
        }
      }
    });
    let low = Infinity;
    for (const [j, q] of p.phases.entries()) {
      const to = p.phases[j + 1]?.t ?? q.t;
      for (let x = q.t; x < to; x += Math.max(0.5, (to - q.t) / 400)) {
        const o = at(j, x).o;
        if (q.what !== "launch" && o.body === 1) {
          low = Math.min(
            low,
            len(o.r) - BODIES[1].radius - groundUnder(1, rotY(o.r, -0)),
          );
        }
        if (o.r.some((y) => !isFinite(y))) bad++;
      }
    }
    const e = p.phases.at(-1).state;
    const up = norm(e.pf);
    const lean =
      Math.acos(Math.min(1, dot(qRotate(e.qpf, [0, 1, 0]), up))) * 57.3;
    if (
      lean > 1 ||
      Math.abs(
        len(e.pf) -
          BODIES[1].radius -
          groundUnder(1, e.pf) -
          (len(route.end.pf) - BODIES[1].radius - route.end.gh),
      ) > 0.1
    ) {
      bad++;
      console.log("stands badly", lean, len(e.pf));
    }
  }
  console.log(
    "flights 30, bad",
    bad,
    "| biggest jump",
    worst.toFixed(1),
    "m | slowest plan",
    slow.toFixed(0),
    "ms | cost",
    Math.min(...costs).toFixed(0),
    "to",
    Math.max(...costs).toFixed(0),
    "| days",
    Math.min(...days).toFixed(2),
    "to",
    Math.max(...days).toFixed(2),
    "| spots",
    spots.length,
  );
}
