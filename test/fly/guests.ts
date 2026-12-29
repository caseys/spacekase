// @ts-nocheck: a tool to measure with, not part of the game
/** The ships for passengers: Puffin over the edge of space, Pelican and Decade (or SHIP) round Tellus, those with the fuel for it past Selene too, and what is left of their price. node test/fly/run.mjs guests */
import { compile } from "/src/vessel/craft";
import { EXAMPLES } from "/src/vessel/stock";
import { Flight } from "/src/sim/flight";
import { billOf } from "/src/progress/parts";
import { add, dot, len, norm, scale, sub, cross } from "/src/sim/vec";
import { lowHeight, surfaceVelocity } from "/src/sim/bodies";
import { el, set, left } from "./ap";
import {
  toOrbit,
  deorbit,
  burn,
  nodeDv,
  coast,
  toSoi,
  trim,
  aimAgain,
} from "./mis";
import { planBurn } from "/src/sim/plan";
import { SELENE, TELLUS } from "/src/sim/bodies";
import { predict } from "/src/sim/predict";
import { propagate, timeToPeAp } from "/src/sim/kepler";
/** Past Selene once and home, without stopping there. */
export function past(f) {
  const p = planBurn({
    kind: "intercept",
    body: 0,
    r: f.r,
    v: f.v,
    t: f.t,
    target: 1,
    tMax: Infinity,
  });
  if ("error" in p) throw new Error(p.error);
  const dv0 = nodeDv(f, p.node);
  const s0 = propagate(f.r, f.v, p.node.t - f.t, f.body.mu);
  const p1 = predict(0, s0.r, add(s0.v, dv0), p.node.t, 2)[1];
  const ta = p1.t0 + timeToPeAp(p1.r0, p1.v0, SELENE.mu).toPe;
  let u = burn(f, p.node.t, dv0);
  u += aimAgain(f, 1, ta, 120);
  coast(f, f.t + 3600);
  // The smallest nudge that passes Selene clear of the ground and leaves it on a way back into the air of Tellus.
  const t1 = f.t + 120;
  const s1 = propagate(f.r, f.v, 120, f.body.mu);
  const P = norm(s1.v);
  const N = norm(cross(s1.r, s1.v));
  const Q = cross(P, N);
  let best = null;
  const miss = (d) => {
    const ps = predict(0, s1.r, add(s1.v, d), t1, 3);
    const m = ps[1];
    const h = ps[2];
    if (
      m?.body !== 1 ||
      h?.body !== 0 ||
      m.el.periapsis < SELENE.radius + 10_000
    )
      return 1e12;
    return Math.abs(h.el.periapsis - TELLUS.radius - 34_000);
  };
  for (let x = -60; x <= 60; x += 1) {
    for (let y = -60; y <= 60; y += 1) {
      const d = add(scale(P, x), scale(Q, y));
      const m = miss(d) + len(d) * 2e4;
      if (!best || m < best.m) best = { d, m };
    }
  }
  for (let step = 0.5; step > 0.001; step /= 2) {
    for (let k = 0; k < 8; k++) {
      for (const [x, y] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const d = add(best.d, add(scale(P, x * step), scale(Q, y * step)));
        const m = miss(d);
        if (m < best.m) best = { d, m };
      }
    }
  }
  u += burn(f, t1, best.d);
  if (!toSoi(f, 1)) throw new Error("missed");
  if (!toSoi(f, 0)) throw new Error("did not leave");
  u += trim(f, 0, TELLUS.radius + 34_000);
  let t = 0;
  const { toPe } = timeToPeAp(f.r, f.v, f.body.mu);
  while (
    t < toPe &&
    len(propagate(f.r, f.v, t, f.body.mu).r) >
      TELLUS.radius + TELLUS.atmosphere.top + 5000
  )
    t += 5;
  coast(f, f.t + t);
  return u;
}
const worth = (c, f) => {
  const gone = new Set(
    f.def.parts.flatMap((p, i) => (f.attached(p.seg) ? [] : [i])),
  );
  return billOf({ ...c, parts: c.parts.filter((_, i) => !gone.has(i)) }).price;
};
const tell = (c, f, top) =>
  console.log(
    `${c.name}: top ${(top / 1000).toFixed(0)} km, ${f.mode}, ${f.message} | price ${billOf(c).price}, home ${worth(c, f)}: costs ${Math.round(billOf(c).price - 0.85 * worth(c, f))} to ${Math.round(billOf(c).price - 0.7 * worth(c, f))}`,
  );
/** Down with nobody touching the parachutes: they open by themselves. */
const fall = (f) => {
  while (f.def.chutes.every((c) => f.stageIdx < c.stage)) f.stageDirect();
  let top = 0;
  let g = 0;
  f.warp = 1;
  for (
    let i = 0;
    i < 60 * 9000 && f.mode !== "destroyed" && f.mode !== "landed";
    i++
  ) {
    const vs = sub(f.v, surfaceVelocity(f.body, f.r));
    const v0 = f.v;
    top = Math.max(top, f.altitude);
    set(
      f,
      f.altitude > 3000
        ? { sas: "maneuver", targetDir: scale(norm(vs), -1) }
        : { sas: "stability" },
    );
    const m0 = f.message;
    f.tick(1 / 60);
    g = Math.max(g, (len(sub(f.v, v0)) * 60) / 9.8);
    if (f.message !== m0 && process.env.V) {
      console.log(
        "    ",
        (f.altitude / 1000).toFixed(1),
        "km",
        len(vs).toFixed(0),
        "m/s",
        f.message,
      );
    }
  }
  console.log("   peak", g.toFixed(0), "g");
  return top;
};
export function main() {
  const of = (n) => EXAMPLES.find((c) => c.name === n);
  for (const lean of [0.05, 0.5]) {
    const c = of("Puffin");
    const f = new Flight(compile(c));
    f.reset("pad", 0);
    f.stageNext();
    const e0 = norm(surfaceVelocity(f.body, f.r));
    console.log("Puffin, leaning", lean);
    for (let i = 0; i < 60 * 400; i++) {
      const up = norm(f.r);
      const h = f.altitude;
      const a = lean * Math.min(1, h / 20_000);
      const off =
        left(f) < 1 || el(f).apoapsis > f.body.radius + lowHeight(f.body);
      if (off && h > 0.8 * lowHeight(f.body)) break;
      if (off && dot(f.v, up) < 0) break;
      set(f, {
        sas: "maneuver",
        targetDir: norm(add(scale(up, Math.cos(a)), scale(e0, Math.sin(a)))),
        throttle: off ? 0 : 1,
      });
      f.tick(1 / 60);
    }
    tell(c, f, fall(f));
  }
  for (const n of (process.env.SHIP ?? "Pelican,Decade").split(",")) {
    const c = of(n);
    try {
      const f = toOrbit(c);
      const far = left(f) > 1300;
      console.log(n, "in orbit with", left(f).toFixed(0), "m/s left");
      deorbit(f, 30_000);
      tell(c, f, fall(f));
      if (!far) continue;
      const m = toOrbit(c);
      const u = past(m);
      console.log(
        n,
        "past Selene:",
        u.toFixed(0),
        "m/s,",
        left(m).toFixed(0),
        "left, day",
        (m.t / 86400).toFixed(1),
        "charge",
        JSON.stringify(m.snapshot().power ?? null).slice(0, 160),
      );
      tell(c, m, fall(m));
    } catch (e) {
      console.log(n, e.message);
    }
  }
}
