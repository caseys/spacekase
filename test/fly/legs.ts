// @ts-nocheck: a tool to measure with, not part of the game
/**
 * A flight by itself between any two worlds, a mod's too: the trips are made up (a straight way up and down), what is checked
 * is the legs between, at TIMES other times each. node test/fly/run.mjs legs
 */
import fs from "node:fs";
import { addWorlds } from "/src/sim/added";

export async function main() {
  globalThis.DBG = process.env.DBG;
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
  const { BODIES, WORLDS, surfaceVelocity } = await import("/src/sim/bodies");
  const { Flight } = await import("/src/sim/flight");
  const { poseAt } = await import("/src/sim/idle");
  const { len, sub, norm, cross, scale } = await import("/src/sim/vec");
  const { atBody } = await import("/src/sim/axis");
  const { HOME, setSites } = await import("/src/terrain/sites");
  const { findRoom } = await import("/src/world/sites");
  const { lowOrbit } = await import("/src/sim/transfer");
  const { groundUnder } = await import("/src/terrain/height");
  const { planFlight, whenToGo } = await import("/src/world/routes");
  const { EXAMPLES } = await import("/src/vessel/stock");
  const { compile } = await import("/src/vessel/craft");
  const craft = EXAMPLES[0];
  const save = new Flight(compile(craft)).save();
  const id = (name) => WORLDS.find((b) => b.name === name)?.id;
  const site = (name) => {
    if (name === "Tellus") return HOME;
    const body = id(name);
    return { id: name, name, body, ...findRoom(body, [0.8, 0.05, -0.6]) };
  };
  const made = (from, to) => {
    const A = BODIES[from.body];
    const B = BODIES[to.body];
    const t = 1000;
    const on = (S, B, h, v) => {
      const d = norm(S.dir);
      const r = B.radius + groundUnder(B.id, d) + h;
      const east = norm(cross([0, 1, 0], d));
      return [...scale(d, r), ...scale(east, v), 0, 0, 0, 1];
    };
    const R = lowOrbit(A);
    const u = norm(atBody(A, -t, from.dir));
    const east = norm(cross([0, 1, 0], u));
    const orbit = {
      ...save,
      t: t + 300,
      body: A.id,
      mode: "rails",
      r: scale(u, R),
      v: scale(east, Math.sqrt(A.mu / R)),
    };
    const top = lowOrbit(B) - B.radius - groundUnder(B.id, norm(to.dir));
    // In the turning frame: an orbit there goes round a little slower than the ground turns under it.
    const vg =
      Math.sqrt(B.mu / lowOrbit(B)) -
      len(surfaceVelocity(B, scale(norm(to.dir), lowOrbit(B))));
    const end = {
      ...save,
      mode: "landed",
      body: B.id,
      pf: on(to, B, 3, 0).slice(0, 3),
      qpf: [0, 0, 0, 1],
      gh: groundUnder(B.id, norm(to.dir)),
    };
    return {
      id: "r",
      from: from.id,
      to: to.id,
      craft,
      ship: "x",
      t,
      t0: t,
      end,
      spare: 3000,
      cost: 0,
      sent: 0,
      fast: 1e9,
      up: {
        at: [
          [0, ...on(from, A, 3, 0)],
          [300, ...on(from, A, R - A.radius, 500)],
        ],
        states: [[0, { ...save, t, body: A.id }]],
      },
      orbit,
      ...(from.body !== to.body && { out: orbit }),
      coasts: [orbit],
      down: {
        at: [
          [0, ...on(to, B, top, vg)],
          [300, ...on(to, B, 200, 5)],
          [320, ...on(to, B, 3, 0)],
        ],
        states: [[0, { ...save, t, body: B.id }]],
      },
    };
  };
  const pairs = (
    process.env.PAIRS ??
    "Tellus>Selene,Tellus>Cinder,Tellus>Ochre,Tellus>Nimbus,Selene>Tellus,Selene>Cinder,Selene>Ochre,Ochre>Tellus,Tellus>Verda,Verda>Grin,Verda>Tellus,Selene>Selene"
  ).split(",");
  console.log("worlds", WORLDS.map((b) => b.name).join(" "));
  const TIMES = +(process.env.TIMES ?? 20);
  for (const pair of pairs) {
    const [a, b] = pair.split(">");
    if (id(a) === undefined || id(b) === undefined) {
      console.log(pair, "no such world");
      continue;
    }
    const from = site(a);
    const to =
      a === b
        ? {
            ...site(b),
            id: `${b}2`,
            name: `${b}2`,
            ...findRoom(id(b), [0.79, 0.06, -0.61]),
          }
        : site(b);
    setSites([...new Set([HOME, from, to])]);
    const r = made(from, to);
    let ok = 0;
    let why = "";
    let slow = 0;
    let jump = 0;
    const costs = [];
    const days = [];
    const waits = [];
    for (let k = 0; k < TIMES; k++) {
      const t0 = 60_000 + k * 1_912_345.5;
      const w = performance.now();
      let p;
      try {
        const a = { route: "r", t0, spot: [90, 0], short: false };
        const g = await whenToGo(r, a, async (a) => planFlight(r, a), 3000);
        p = typeof g === "string" ? g : g.plan;
      } catch (e) {
        p = String(e.stack).slice(0, 400);
      }
      slow = Math.max(slow, performance.now() - w);
      if (typeof p === "string") {
        why = p;
        continue;
      }
      let sound = p.phases.every((q, j) => !j || q.t >= p.phases[j - 1].t - 1);
      // Every stretch, at its start, middle and end: somewhere, and not under the ground of a world it coasts by.
      p.phases.forEach((q, j) => {
        const end = p.phases[j + 1]?.t ?? q.t;
        for (const x of [q.t, (q.t + end) / 2, Math.max(q.t, end - 1e-3)]) {
          const o = poseAt(q.state, q.track, x);
          if (![...o.r, ...o.v].every(isFinite)) sound = false;
          else if (
            q.what !== "launch" &&
            len(o.r) < BODIES[o.body].radius * 0.97
          ) {
            sound = false;
            why = `under ${BODIES[o.body].name} in ${q.what}`;
          }
        }
        if (j && q.what !== "arrived") {
          const A = poseAt(p.phases[j - 1].state, p.phases[j - 1].track, q.t);
          const C = poseAt(q.state, q.track, q.t);
          if (A.body === C.body)
            jump = Math.max(jump, len(sub(A.r, C.r)) / BODIES[A.body].radius);
        }
      });
      if (p.phases.at(-1).what !== "down") sound = false;
      if (sound) ok++;
      costs.push(p.cost);
      waits.push((p.wait ?? 0) / 21600);
      days.push((p.arrive - t0) / 21600);
    }
    const lo = (x) => Math.round(Math.min(...x));
    const hi = (x) => Math.round(Math.max(...x));
    console.log(
      pair.padEnd(15),
      `${ok}/${TIMES}`,
      costs.length
        ? `cost ${lo(costs)}..${hi(costs)} m/s, ${lo(days)}..${hi(days)} days, waits ${lo(waits)}..${hi(waits)}, jump ${jump.toFixed(2)} R`
        : "",
      `slowest ${slow.toFixed(0)} ms`,
      why,
    );
  }
}
