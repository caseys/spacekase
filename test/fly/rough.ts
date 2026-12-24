// @ts-nocheck: a tool to measure with, not part of the game
/** How rough air feels: the gusts by height, and what they do to each sample plane held level at 300 m (and what that costs to work out). node test/fly/run.mjs rough   (HARD=m/s for the same everywhere) */
import { EXAMPLES } from "/src/vessel/stock";
import { compile } from "/src/vessel/craft";
import { Flight } from "/src/sim/flight";
import { BODIES } from "/src/sim/bodies";
import { gustAt, roughness } from "/src/sim/gusts";
import { setAir } from "/src/sim/values";
import { WORLDS } from "/src/sim/bodies";
/** What holds for the air of every body (src/sim/values.ts): a number scales the game's own, a table replaces it. */
const air = (what, is) => WORLDS.forEach((b) => setAir(b.id, what, is));
const always = (v) => [
  [-1e9, v],
  [1e9, v],
];
import { norm, qRotate, dot, scale } from "/src/sim/vec";
import { set } from "./ap";
const sd = (a) => {
  const m = a.reduce((s, x) => s + x, 0) / a.length;
  return Math.hypot(...a.map((x) => x - m)) / Math.sqrt(a.length);
};
export function main() {
  const B = BODIES[0];
  const R = B.radius;
  for (const h of [5, 50, 300, 1000, 3000, 8000, 10500, 14000, 25000]) {
    const hard = [];
    const up = [];
    const side = [];
    for (let i = 0; i < 4000; i++) {
      const o = i * 1.7;
      const p = [(R + h) * Math.cos(o), 0, (R + h) * Math.sin(o)];
      hard.push(roughness(B, p, h, h, i * 997));
      const g = gustAt(p, h, 1, i);
      up.push(dot(g, norm(p)));
      side.push(g[1]);
    }
    hard.sort((a, b) => a - b);
    console.log(
      `${h} m: m/s, calm / usual / rough day ${[400, 2000, 3600].map((k) => hard[k].toFixed(2)).join(" / ")}; of 1: up ${sd(up).toFixed(2)} mean ${(up.reduce((a, b) => a + b, 0) / 4000).toFixed(2)}, across ${sd(side).toFixed(2)}`,
    );
  }
  const strengths = process.env.HARD ? [+process.env.HARD] : [0, 0.6, 1.5, 3];
  for (const name of ["Gull", "Swift", "Heron", "Kestrel"])
    for (const hard of strengths) {
      let force = hard;
      air("turbulence", always(force));
      const f = new Flight(compile(EXAMPLES.find((x) => x.name === name)));
      f.stageNext();
      const g = [];
      const roll = [];
      const alt = [];
      let last = null;
      let spent = 0;
      let begun = 0;
      let i = 0;
      for (
        ;
        i < 60 * 400 &&
        (!begun || i < begun + 60 * 60) &&
        f.mode !== "destroyed";
        i++
      ) {
        // The air is still till it is well up: this is about how it flies, not how it takes off.
        const high = f.altitude > 1200;
        force = high || begun ? hard : 0;
        air("turbulence", always(force));
        if (high && !begun) begun = i;
        set(f, {
          throttle: high ? 0.7 : 1,
          sas: "plane",
          pitch: begun || i < 60 * 12 ? 0 : -0.25,
        });
        const t0 = performance.now();
        f.tick(1 / 60);
        spent += performance.now() - t0;
        if (begun && i > begun + 60 * 15) {
          if (last)
            g.push(
              dot(
                scale(
                  [0, 1, 2].map((k) => f.v[k] - last[k]),
                  60,
                ),
                norm(f.r),
              ) / 9.8,
            );
          last = [...f.v];
          roll.push(Math.asin(dot(qRotate(f.q, [1, 0, 0]), norm(f.r))) * 57.3);
          alt.push(f.altitude);
        }
      }
      if (!g.length) {
        console.log(name, hard, f.mode, f.message);
        continue;
      }
      console.log(
        `${name} gusts ${hard}: g ±${sd(g).toFixed(2)} (most ${Math.max(...g.map(Math.abs)).toFixed(2)}), roll ±${sd(roll).toFixed(1)}° (most ${Math.max(...roll.map(Math.abs)).toFixed(0)}), height ±${sd(alt).toFixed(0)} m, ${f.mode}, ${((spent / i) * 1000).toFixed(0)} µs a tick`,
      );
    }
}
