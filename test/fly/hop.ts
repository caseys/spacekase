// @ts-nocheck: a tool to measure with, not part of the game
/** Hops between two bases on Selene, planned and followed closely. START: a file again.ts wrote (OUT). KM: how far. node test/fly/run.mjs hop */
import fs from "node:fs";
import { BODIES, spin } from "/src/sim/bodies";
import { poseAt, carryOn } from "/src/sim/idle";
import { add, dot, len, norm, qRotate, rotY, scale, sub } from "/src/sim/vec";
import { HOME, setSites, siteById } from "/src/terrain/sites";
import { findRoom } from "/src/world/sites";
import { groundUnder } from "/src/terrain/height";
import { compile } from "/src/vessel/craft";
import { freeSpots, hopTo, planFlight } from "/src/world/routes";
export function main() {
  const { route, site } = JSON.parse(
    fs.readFileSync(process.env.START, "utf8"),
  );
  const R = BODIES[1].radius;
  const km = +(process.env.KM ?? 20);
  const o = 60 / 57.3 + (km * 1000) / R;
  const g = findRoom(1, [Math.cos(o), 0.002, -Math.sin(o)]);
  const two = { id: "two", name: "Second", body: 1, ...g };
  setSites([HOME, site, two]);
  const c = compile(route.craft);
  const full = route.end.prop.map((p, i) =>
    i === route.end.prop.findIndex((x) => x > 1) ? c.segments[i].prop : p,
  );
  const own = { ...route.end, t: 1e5, stores: { material: 3000 }, prop: full };
  if (process.env.OUT)
    fs.writeFileSync(
      process.env.OUT,
      JSON.stringify({ site, two, own, craft: route.craft }),
    );
  let jump = 0;
  let dig = 0;
  let bad = 0;
  let why = "";
  let s = own;
  const spares = [];
  let lean = 0;
  let turn = 0;
  let slow = 0;
  let off = 0;
  let n = 0;
  for (let k = 0; k < 30; k++) {
    const r = k % 2 ? hopTo("two", site.id) : hopTo(site.id, "two");
    const spots = freeSpots(siteById(r.to), []);
    const t0 = s.t + 10 + k * 777;
    const me = {
      ...carryOn(s, null, t0 - 5),
      prop: full,
      power: own.power,
      stores: { material: k % 2 ? 0 : 3000 },
    };
    const w = performance.now();
    const p = planFlight(
      r,
      {
        route: r.id,
        t0,
        spot: spots[(k * 5) % spots.length],
        short: false,
        own: me,
      },
      route.craft,
    );
    slow = Math.max(slow, performance.now() - w);
    if (typeof p === "string") {
      bad++;
      why = p;
      continue;
    }
    if (k < 2) {
      console.log(
        `${r.id}: ${p.cost.toFixed(0)} m/s, ${(p.arrive - t0).toFixed(0)} s, fuel ${full.map(Math.round)} > ${p.phases.at(-1).state.prop.map(Math.round)}, phases ${p.phases.map((x) => `${x.what} ${(x.t - t0).toFixed(0)}`)}`,
      );
    }
    spares.push(p.spare);
    let was = poseAt(me, null, t0);
    const pose = (t) => {
      const q = p.phases.reduce((m, x) => (x.t <= t ? x : m));
      return poseAt(q.state, q.track, t);
    };
    for (let t = t0; t <= p.arrive + 2; t += 0.25, n++) {
      const x = pose(t);
      jump = Math.max(
        jump,
        len(sub(x.r, add(was.r, scale(add(was.v, x.v), t > t0 ? 0.125 : 0)))),
      );
      const a =
        Math.acos(
          Math.min(1, dot(qRotate(x.q, [0, 1, 0]), qRotate(was.q, [0, 1, 0]))),
        ) * 57.3;
      if (a > turn) {
        turn = a;
        off = t - t0;
      }
      const pf = rotY(x.r, -spin(BODIES[1], t));
      dig = Math.min(dig, len(pf) - R - groundUnder(1, pf));
      was = x;
    }
    s = p.phases.at(-1).state;
    lean = Math.max(
      lean,
      Math.acos(Math.min(1, dot(qRotate(s.qpf, [0, 1, 0]), norm(s.pf)))) * 57.3,
    );
  }
  console.log(
    `30 hops, refused ${bad} ${why} | biggest jump ${jump.toFixed(2)} m, turn in 0.25 s ${turn.toFixed(1)} deg at ${off.toFixed(0)} s | lowest above ground ${dig.toFixed(1)} m | leans ${lean.toFixed(1)} | spare ${Math.min(...spares).toFixed(0)} to ${Math.max(...spares).toFixed(0)} | slowest plan ${slow.toFixed(0)} ms | ${n} looks`,
  );
  for (const [name, x] of [
    ["heavy", { ...own, stores: { material: 60000 } }],
    ["dry", { ...own, prop: own.prop.map((q) => q * 0.02) }],
  ]) {
    const p = planFlight(
      hopTo(site.id, "two"),
      { route: "x", t0: 2e5, spot: [90, 0], short: false, own: x },
      route.craft,
    );
    console.log(name, typeof p === "string" ? p : "GOES");
  }
}
