// @ts-nocheck: a tool to measure with, not part of the game
/** Suborbital flights planned over several distances on Selene. node test/fly/run.mjs sub */
import { BODIES } from "/src/sim/bodies";
import { suborbital } from "/src/sim/suborbital";
import { groundUnder } from "/src/terrain/height";
import { add, len, norm, scale, sub } from "/src/sim/vec";
export function main() {
  const B = BODIES[+(process.env.BODY ?? 1)];
  const R = B.radius;
  const place = (lon, lat = 0.05) => {
    const d = norm([
      Math.cos(lon) * Math.cos(lat),
      Math.sin(lat),
      -Math.sin(lon) * Math.cos(lat),
    ]);
    return scale(d, R + groundUnder(B.id, d) + 2);
  };
  for (const km of [
    0.3,
    1,
    5,
    20,
    100,
    300,
    (R * 2) / 1000,
    (R * 3.05) / 1000,
  ]) {
    for (const twr of [1.6, 3, 8]) {
      const a = place(1);
      const b = place(1 + (km * 1000) / R, 0.07);
      const g = B.mu / R / R;
      const m0 = 8000;
      const F = m0 * g * twr;
      const w = performance.now();
      const f = suborbital(B, a, b, 1e5, { F, mdot: F / 3000, m0 }, (p) =>
        groundUnder(B.id, p),
      );
      const ms = performance.now() - w;
      if (typeof f === "string") {
        console.log(km.toFixed(1), twr, f, ms.toFixed(0));
        continue;
      }
      let gap = 0;
      let jerk = 0; // does it obey: v against r, and a (push and pull) against v
      for (let i = 1; i < f.at.length; i++) {
        const p = f.at[i - 1];
        const q = f.at[i];
        const dt = q.t - p.t;
        gap = Math.max(
          gap,
          len(sub(q.r, add(p.r, scale(add(p.v, q.v), dt / 2)))) / (dt * dt),
        );
        const pull = (r) => scale(r, -B.mu / len(r) ** 3);
        const acc = (o) => add(pull(o.r), scale(o.nose, o.a));
        if (p.a > 0 === q.a > 0) {
          jerk = Math.max(
            jerk,
            len(sub(sub(q.v, p.v), scale(add(acc(p), acc(q)), dt / 2))) / dt,
          );
        }
      }
      console.log(
        `${km.toFixed(1)} km twr ${twr}: leave ${f.leave.dv.toFixed(0)} in ${(f.leave.t1 - f.leave.t0).toFixed(0)} s, land ${f.land.dv.toFixed(0)} in ${(f.land.t1 - f.land.t0).toFixed(0)} s, all ${f.dv.toFixed(0)} m/s ${(f.arrive - 1e5).toFixed(0)} s, top ${(f.top / 1000).toFixed(2)} km | off ${gap.toFixed(3)} ${jerk.toFixed(3)} m/s2, ${f.at.length} samples, ${ms.toFixed(0)} ms`,
      );
    }
  }
}
