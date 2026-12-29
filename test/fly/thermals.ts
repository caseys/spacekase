// @ts-nocheck: a tool to measure with, not part of the game
/** The rising air about home through a day; then the club's glider in it, circling by a simple pilot. node test/fly/run.mjs thermals */
import { risingBy, liftOf, still } from "/src/sim/thermals";
import { TELLUS, DAY, sunAt, surfaceVelocity } from "/src/sim/bodies";
import { HOME, setSites, siteById } from "/src/terrain/sites";
import { atBody, atWorld } from "/src/sim/axis";
import { skies } from "/src/sim/weather";
import { Flight } from "/src/sim/flight";
import { compile } from "/src/vessel/craft";
import { clubGlider } from "/src/vessel/stock";
import { add, cross, dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { set } from "./ap";
export function main() {
  setSites([
    {
      ...HOME,
      built: [{ id: "strip", kind: "runway", n: 0, e: -600, turn: 0 }],
    },
  ]);
  const b = TELLUS,
    s = siteById(undefined),
    R = b.radius;
  const q0 = s.strips[0];
  const strip = norm(
    add(scale(s.up, R), add(scale(s.north, q0.y), scale(s.z, q0.z))),
  );
  const row = (t) => {
    const a = risingBy(b, s.up, t, 14_000),
      l = a.map((x) => x.lift).sort((x, y) => y - x);
    const up = atWorld(b, t, s.up);
    return {
      t: (t / DAY).toFixed(2),
      sun: Math.round(
        Math.asin(dot(norm(sunAt(b, scale(up, R), t).to), up)) * 57.3,
      ),
      front: skies(t, b, s.up, 0).front.toFixed(2),
      all: a.length,
      strong: l.filter((x) => x > 2).length,
      best: l[0]?.toFixed(1),
      middle: l[l.length >> 1]?.toFixed(1),
      house: risingBy(b, strip, t, 1_200)
        .map((x) => x.lift.toFixed(1))
        .join(),
    };
  };
  console.table(Array.from({ length: 13 }, (_, i) => row((i / 12) * DAY)));
  console.table(
    Array.from({ length: 12 }, (_, i) =>
      row((i * 1.7 + 0.2) * DAY + DAY * 0.05),
    ),
  );
  let t0 = performance.now();
  for (let i = 0; i < 50; i++) risingBy(b, s.up, 5000 + i, 14_000);
  console.log("14 km, ms each", ((performance.now() - t0) / 50).toFixed(2));
  t0 = performance.now();
  for (let i = 0; i < 50; i++) risingBy(b, s.up, 5000 + i, 2_500);
  console.log("2.5 km, ms each", ((performance.now() - t0) / 50).toFixed(3));
  // How fast it sinks in still air, by bank
  // Circling: put in at 500 m by the best one near, bank held.
  for (const bank of [28, 36])
    for (const by of [0.4, 0.75]) {
      still.on = false;
      const t = +process.env.T || 0.02 * DAY;
      const a = risingBy(b, s.up, t, 14_000)
        .filter((x) => x.life <= 1)
        .sort((x, y) => y.lift - x.lift)
        .at(+(process.env.N ?? 0));
      if (!a) return console.log("none");
      const f = new Flight(compile(clubGlider()));
      f.reset?.("pad", t);
      const e = norm(cross([0, 1, 0], a.d)),
        n = cross(a.d, e);
      const p = scale(
        norm(add(a.d, scale(e, (by * a.wide + 60) / R))),
        R + a.from + 500,
      );
      const r = atWorld(b, t, p),
        v = add(
          add(
            scale(norm(r), liftOf(a, p, R) - 1.4),
            scale(atWorld(b, t, n), 25),
          ),
          surfaceVelocity(b, r),
        );
      f.reset({ body: b.id, r, v, flies: true }, t);
      const g = () => {
        const up = norm(f.r),
          x = qRotate(f.q, [1, 0, 0]);
        return {
          h: len(f.r) - R,
          roll: Math.asin(Math.max(-1, Math.min(1, dot(x, up)))) * 57.3,
          v: len(sub(f.v, surfaceVelocity(b, f.r))),
          off: Math.acos(Math.min(1, dot(norm(atBody(b, f.t, f.r)), a.d))) * R,
        };
      };
      still.on = !!process.env.STILL;
      const h0 = g().h;
      const out = [];
      let got = 0;
      for (let i = 0; i < 180 * 60; i++) {
        const q = g();
        set(f, {
          sas: "plane",
          yaw: Math.abs(bank + q.roll) > 3 ? Math.sign(bank + q.roll) : 0,
          roll: 0,
        });
        f.tick(1 / 60);
        got += liftOf(a, atBody(b, f.t, f.r), R) / 1800;
        if (i % 1800 == 1799) {
          out.push(
            `${(g().h - h0).toFixed(0)}@${g().off.toFixed(0)}/${g().v.toFixed(0)}m/s/up ${got.toFixed(1)}`,
          );
          got = 0;
        }
      }
      console.log(
        `bank ${bank}, begun ${by} wide off, lift ${a.lift.toFixed(1)} wide ${a.wide.toFixed(0)}: ${out.join("  ")}`,
      );
    }
  // Hands off, from a height, in still air: how it comes down.
  still.on = true;
  for (const [high, fast] of [
    [60, 25],
    [110, 27],
    [110, 36],
  ]) {
    const f = new Flight(compile(clubGlider()));
    const t = 0.02 * DAY;
    const r = atWorld(b, t, scale(strip, R + s.ground + high));
    const v = add(
      add(scale(atWorld(b, t, s.north), fast), scale(norm(r), -1.4)),
      surfaceVelocity(b, r),
    );
    f.reset({ body: b.id, r, v, flies: true }, t);
    let sink = 0;
    let i = 0;
    for (; i < 300 * 60 && !f.snapshot().ground; i++) {
      set(f, { sas: "plane" });
      sink = dot(sub(f.v, surfaceVelocity(b, f.r)), norm(f.r));
      f.tick(1 / 60);
    }
    console.log(
      `hands off from ${high} m at ${fast} m/s: down after ${(i / 60).toFixed(0)} s, at ${(-sink).toFixed(1)} m/s, ${len(sub(f.v, surfaceVelocity(b, f.r))).toFixed(0)} m/s along, ${f.mode}`,
    );
  }
}
