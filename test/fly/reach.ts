// @ts-nocheck: a tool to measure with, not part of the game
/**
 * What every world costs and how long it takes, from the worlds as they are: m/s from a low orbit round home, the trip, the
 * wait for a window, down and up again; and how heavy a rocket for that is on the pad. LEVEL=standard node test/fly/run.mjs reach
 */
import { BODIES, OURS, HOLE, TELLUS, useLevel } from "/src/sim/bodies";
import { lowOrbit, transferWindows } from "/src/sim/transfer";
import { arrivalAt } from "/src/sim/starTrip";
import { G0 } from "/src/config";

const REAL = 86400;
const circ = (b, r = lowOrbit(b)) => Math.sqrt(b.mu / r);
/** From far, at vi, into a circle at r; or out of it. */
const caught = (b, vi, r = lowOrbit(b)) =>
  Math.sqrt(vi * vi + (2 * b.mu) / r) - circ(b, r);
/** Down to an airless ground or up from it: the speed there, and what falling costs on the way at 2 to 1 thrust. */
const ground = (b) =>
  Math.sqrt(b.mu / b.radius) * 1.12 +
  Math.max(0, lowOrbit(b) - b.radius) * (b.mu / b.radius ** 2 / circ(b));
/** Launch mass, t, for `load` t with `dv` m/s: the best split over up to 7 stages of `isp`, a tenth of each stage dry. */
const pad = (load, dv, isp) => {
  let best = Infinity;
  for (let n = 1; n <= 7; n++) {
    const k = Math.exp(dv / n / (isp * G0));
    const grow = (k * 0.9) / (1 - 0.1 * k);
    if (grow > 0) best = Math.min(best, load * grow ** n);
  }
  return best;
};
const n0 = (x) => (isFinite(x) ? Math.round(x).toLocaleString("en") : "–");
export function main() {
  const level = process.env.LEVEL ?? "standard";
  useLevel(level);
  const isp = { easy: 1.15, standard: 1.05, hard: 1 }[level];
  const low = lowOrbit(TELLUS);
  console.log(
    level,
    "low orbit",
    n0(low - TELLUS.radius),
    "m",
    n0(circ(TELLUS)),
    "m/s, round in",
    n0((2 * Math.PI * low) / circ(TELLUS) / 60),
    "min",
  );
  const UP = 4400;
  const rows = [];
  for (const m of OURS) {
    const home = TELLUS;
    if (m.parent !== home.id) continue;
    const a = m.orbit.a;
    const at = (low + a) / 2;
    const tilt = m.orbit.i ?? 0;
    const out = Math.sqrt(home.mu * (2 / low - 1 / at)) - circ(home);
    const slow = Math.sqrt(home.mu * (2 / a - 1 / at));
    const vi = Math.sqrt(home.mu / a) - slow;
    const c = caught(m, Math.abs(vi));
    rows.push({
      m,
      tilt,
      out,
      in: c,
      back: c,
      trip: Math.PI * Math.sqrt(at ** 3 / home.mu),
      wait: 0,
      tripBack: Math.PI * Math.sqrt(at ** 3 / home.mu),
    });
  }
  const star = BODIES[TELLUS.parent];
  for (const p of OURS) {
    if (p.parent !== star.id || p === TELLUS || p.star) continue;
    const pick = (from, to) => {
      const got = [];
      for (let k = 0; k < 4; k++)
        got.push(
          ...transferWindows({ from, to, t: k * 2 * syn, r: null, v: null })
            .best,
        );
      got.sort((x, y) => x.out + x.in - y.out - y.in);
      return { best: got[0], mid: got[got.length >> 1], worst: got.at(-1) };
    };
    const syn = 1 / Math.abs(1 / p.orbit.period - 1 / TELLUS.orbit.period);
    const go = pick(TELLUS.id, p.id);
    const ret = pick(p.id, TELLUS.id);
    const g = go.mid;
    const viOut = Math.sqrt(
      Math.max(0, (g.in + circ(p)) ** 2 - (2 * p.mu) / lowOrbit(p)),
    );
    rows.push({
      m: p,
      tilt: p.orbit.i ?? 0,
      out: g.out,
      in: g.in,
      back: ret.mid.out,
      trip: g.tof,
      tripBack: ret.mid.tof,
      wait: syn,
      best: go.best.out + go.best.in,
      worst: go.worst.out + go.worst.in,
    });
    for (const s of OURS) {
      if (s.parent !== p.id) continue;
      const a = s.orbit.a;
      const vi = Math.abs(
        Math.sqrt(viOut ** 2 + (2 * p.mu) / a) - Math.sqrt(p.mu / a),
      );
      const viB = Math.sqrt(
        Math.max(0, (ret.mid.out + circ(p)) ** 2 - (2 * p.mu) / lowOrbit(p)),
      );
      const vb = Math.abs(
        Math.sqrt(viB ** 2 + (2 * p.mu) / a) - Math.sqrt(p.mu / a),
      );
      rows.push({
        m: s,
        of: p.name,
        tilt: s.orbit.i ?? 0,
        out: g.out,
        in: caught(s, vi),
        back: caught(s, vb),
        trip: g.tof,
        tripBack: ret.mid.tof,
        wait: syn,
      });
    }
  }
  console.log(
    "world | g | radius km | air | tilt | out | in | down/up airless | back | trip d | wait between windows d | orbit there and back from low orbit | land and home | best..worst out+in",
  );
  for (const r of rows) {
    const b = r.m;
    const air = !!b.atmosphere;
    const dn = air ? 300 : ground(b);
    const upAir = air
      ? circ(b) * 1.1 + (b.atmosphere.top / 1000) * 12
      : ground(b);
    r.loop = r.out + (air ? 0 : 0) + r.in + r.back;
    r.one = r.out + (air ? 200 : r.in) + dn; // air brakes for nothing
    r.home = r.one + upAir + r.back;
    console.log(
      [
        (r.of ? "  " + r.of + "/" : "") + b.name,
        (b.mu / b.radius ** 2 / G0).toFixed(2),
        n0(b.radius / 1000),
        air
          ? b.atmosphere.top / 1000 + "km " + b.atmosphere.seaLevelDensity
          : "-",
        ((r.tilt * 180) / Math.PI).toFixed(0),
        n0(r.out),
        n0(r.in),
        n0(dn) + "/" + n0(upAir),
        n0(r.back),
        (r.trip / REAL).toFixed(1),
        (r.wait / REAL).toFixed(0),
        n0(r.loop),
        n0(r.one) + " / " + n0(r.home),
        r.best ? n0(r.best) + ".." + n0(r.worst) : "",
      ].join(" | "),
    );
  }
  console.log(
    "\nTo the black hole, stopping round it, from low orbit; then right in, without stopping",
  );
  for (const w of transferWindows({
    from: TELLUS.id,
    to: HOLE.id,
    t: 0,
    r: null,
    v: null,
  }).best)
    console.log(
      w.name,
      "out",
      n0(w.out),
      "stop",
      n0(w.in),
      "trip",
      n0(w.tof / REAL),
      "days, at 1,000,000x",
      n0(w.tof / 1e6),
      "s, at 10,000,000x",
      n0(w.tof / 1e7),
      "s; ends at",
      (arrivalAt(HOLE) / HOLE.radius).toFixed(1),
      "of its radii; nuclear, 1.5 t probe on the pad:",
      n0(pad(pad(1.5, w.out, 900 * isp), UP, 320 * isp)),
      "t past it,",
      n0(pad(pad(1.5, w.out + w.in, 900 * isp), UP, 320 * isp)),
      "t to stop",
    );
  console.log(
    "\nLaunch mass, t (1.5 t probe one way; 4 t crew there, down and home), all from the pad with",
    UP,
    "up. chem 340 s, hydrogen 450 s, nuclear 900 s above the first 4400",
  );
  for (const r of rows) {
    const two = (load, dv, i2) => pad(pad(load, dv, i2 * isp), UP, 320 * isp);
    console.log(
      [
        r.m.name,
        ...[340, 450, 900].map(
          (i) =>
            n0(two(1.5, r.out + r.in, i)) +
            " orbit, " +
            n0(two(1.5, r.one, i)) +
            " down, " +
            n0(two(4, r.home, i)) +
            " crew down+home",
        ),
      ].join(" | "),
    );
  }
}
