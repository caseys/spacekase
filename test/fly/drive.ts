// @ts-nocheck: a tool to measure with, not part of the game
/** How our rovers ride over ordinary ground: which wheels bear, how hard it shakes, what goes wrong. node test/fly/run.mjs drive   (SHIP=name, ON=body numbers, GAS=0..1 with commas between, SECS=each, LEVEL=easy|standard|hard) */
import { EXAMPLES } from "/src/vessel/stock";
import { compile } from "/src/vessel/craft";
import { Flight } from "/src/sim/flight";
import { BODIES, surfaceVelocity, useLevel } from "/src/sim/bodies";
import { groundUnder } from "/src/terrain/height";
import { wheelsOf } from "/src/sim/wheels";
import { add, dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { set } from "./ap";
const SECS = +(process.env.SECS ?? 30);
const slopeAt = (b, d, m = 4) => {
  const R = BODIES[b].radius;
  const h = (y, z) => groundUnder(b, norm(add(d, [0, y / R, z / R])));
  return (
    Math.atan(Math.hypot(h(m, 0) - h(-m, 0), h(0, m) - h(0, -m)) / (2 * m)) *
    57.3
  );
};
/** Places of the middling slope there, dry. */
const places = (b, n) => {
  const all = [];
  for (let i = 0; i < 300; i++) {
    const d = norm([1, 0.3 * Math.sin(i * 2.4), 0.6 * Math.cos(i * 1.7)]);
    if (BODIES[b].ocean && groundUnder(b, d) < 20) continue;
    all.push({ d, s: slopeAt(b, d) });
  }
  all.sort((x, y) => x.s - y.s);
  const m = Math.floor(all.length * 0.4);
  return all.slice(m, m + n);
};
export function main() {
  useLevel(process.env.LEVEL ?? "standard");
  const on = (process.env.ON ?? "0,1,2,4").split(",").map(Number);
  for (const ex of EXAMPLES) {
    if (process.env.SHIP && !process.env.SHIP.split(",").includes(ex.name))
      continue;
    const c = compile(ex);
    const W = wheelsOf(c.parts);
    if (!W?.motor) continue;
    for (const b of on) {
      const B = BODIES[b];
      for (const gas of (process.env.GAS ?? "0.4,1").split(",").map(Number)) {
        const sum = {
          n: 0,
          all: 0,
          none: 0,
          full: 0,
          v: 0,
          a2: 0,
          tip: 0,
          over: 0,
          flat: 0,
          lost: 0,
          top: 0,
          dead: 0,
        };
        const at = places(b, 4);
        for (const { d } of at) {
          const f = new Flight(c);
          f.reset({ body: b, ground: d });
          const up0 = () => dot(qRotate(f.q, W.up), norm(f.r));
          for (let i = 0; i < 120; i++) f.tick(1 / 60);
          let was = f.v;
          for (let i = 0; i < 60 * SECS && f.mode !== "destroyed"; i++) {
            set(f, { throttle: gas });
            f.tick(1 / 60);
            const a = scale(sub(f.v, was), 60);
            was = f.v;
            const g = B.mu / dot(f.r, f.r);
            const bear = W.list.filter(
              (w) => f.contact.wheels.get(w.part)?.on,
            ).length;
            const v = len(sub(f.v, surfaceVelocity(f.body, f.r)));
            const p = f.contact.pressed();
            sum.n++;
            sum.all += bear === W.list.length;
            sum.none += bear === 0;
            sum.full += W.list.some(
              (w) => (p[w.part] ?? 0) >= w.tire.travel * 0.95,
            );
            sum.v += v;
            sum.top = Math.max(sum.top, v);
            sum.a2 += dot(a, norm(f.r)) ** 2 / g ** 2;
            sum.tip = Math.max(sum.tip, f.wheels.driving.tip);
            if (up0() < 0.3) {
              sum.over++;
              break;
            }
          }
          sum.flat += f.wheels.driving.flat.size;
          sum.lost += [...f.lost].length;
          sum.dead += f.mode === "destroyed";
        }
        const pc = (x) => `${Math.round((100 * x) / sum.n)}%`;
        console.log(
          `${ex.name.padEnd(12)} ${B.name.padEnd(8)} g${(B.mu / B.radius ** 2).toFixed(1)} slope ${at.map((x) => x.s.toFixed(0)).join("/")} gas ${gas}: mean ${(sum.v / sum.n).toFixed(1)} top ${sum.top.toFixed(1)} m/s | all wheels down ${pc(sum.all)}, in the air ${pc(sum.none)}, springs bottomed ${pc(sum.full)} | shake ${Math.sqrt(sum.a2 / sum.n).toFixed(2)} g there | tip ${sum.tip.toFixed(2)} | of ${at.length}: rolled ${sum.over}, destroyed ${sum.dead}, flat ${sum.flat}, lost ${sum.lost}`,
        );
      }
    }
  }
}
