// @ts-nocheck: a tool to measure with, not part of the game
/**
 * How many people get this ship to orbit? N flights from the pad through the real simulation, each by somebody else: they lean
 * over early or late, steep or flat, stage late, wander a few degrees, aim for another height and light the last burn too soon or
 * too late. Half lean by height, as Mission Control says, half tip over and hold prograde, which nobody tells them to any more. The same people fly every ship.
 * "Pathfinder I*0.6/0.5" is one with its first engines at 0.6 of their thrust and the others at 0.5, to compare designs.
 * Every third holds a key too long once in thick air, for up to 2 s, and the nose goes where that turns it: the air's side load is
 * met only so. The others keep near the way they fly there, as Mission Control says. Orbit is counted as he calls it.
 * SHIP="Pathfinder I,Sparrow" N=40 WORSE=2.5 LEVEL=hard node test/fly/run.mjs people
 * LEVEL: whose orbits, and what ships survive. Hard is what ships are judged by.
 */
import { Flight } from "/src/sim/flight";
import {
  density,
  lowHeight,
  surfaceVelocity,
  TELLUS,
  useLevel,
} from "/src/sim/bodies";
import { poleOf } from "/src/sim/pole";
import { timeToPeAp } from "/src/sim/kepler";
import { compile, phases, type Craft } from "/src/vessel/craft";
import {
  add,
  cross,
  dot,
  len,
  norm,
  scale,
  sub,
  type Vec3,
} from "/src/sim/vec";
import { STOCK } from "/src/vessel/stock";
import { alt, el, lastIgn, set } from "./ap";

const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
/** worse: how much further off than a careful player: 1, or 2.5 for a clumsy one. */
export function somebody(n: number, worse = +(process.env.WORSE ?? 1)) {
  const r = dice(n * 7919 + 1);
  const u = (a: number, b: number, least = -Infinity) => {
    const mid = (a + b) / 2;
    return Math.max(least, mid + (b - a) * worse * (r() - 0.5));
  };
  return {
    tips: n % 2 === 1, // tips over, then holds prograde
    kick: u(5, 14, 2), // degrees, and the speed it is done at
    at: u(50, 110, 25),
    from: u(1000, 3000, 200), // m: the lean begins, is 45 degrees, is level
    half: u(10_000, 25_000, 5000),
    level: u(60_000, 95_000, 45_000),
    slip: u(-5, 5), // degrees off what they meant
    late: u(0.5, 3, 0.3), // s to stage
    aim: lowHeight(TELLUS) + u(0, 30_000, -5_000),
    lit: u(0.4, 1, 0), // share of the last burn that lies before the top
    slow: u(0, 6, 0), // s
    // (drawn last: the rest of everybody is as it was before)
    slipAt: n % 3 === 0 ? u(3000, 14_000, 2000) : Infinity, // m: the key held too long, and for how many s
    press: Math.min(2, u(0.2, 1.4, 0.1)),
  };
}
const dv = (f: Flight) =>
  phases(f.def, f.stageIdx, f.prop, f.stores).reduce((a, p) => a + p.dv, 0);
export function fly(c: Craft, p: ReturnType<typeof somebody>) {
  const f = new Flight(compile(c));
  f.reset("pad", 0);
  const last = lastIgn(f);
  f.stageNext();
  let dry = 0;
  let up = false;
  let aim = p.aim;
  let burn = false;
  let slipped = 0; // s since the key went down
  const end = (ok: boolean, why = "") => ({ f, ok, why, left: dv(f) });
  for (let i = 0; i < 60 * 600; i++) {
    f.warp = 4; // a separation puts it back to 1
    const B = f.body;
    const top = norm(f.r);
    const east = norm(cross(poleOf(B), top)); // a leaning world: east is round its own axis
    const vs = sub(f.v, surfaceVelocity(B, f.r));
    const s = len(vs);
    const h = f.altitude;
    const E = el(f);
    const lit = f.def.engines.filter(
      (e) =>
        e.stage >= 0 &&
        e.stage < f.stageIdx &&
        (f.def.segments[e.seg].detach < 0 ||
          f.def.segments[e.seg].detach >= f.stageIdx),
    );
    const fair = f.def.fairings.some(
      (x) => f.def.segments[x.seg].detach === f.stageIdx,
    );
    const first = lit.filter(
      (e) => f.def.segments[e.seg].detach === f.stageIdx,
    );
    const out = (first.length ? first : lit).every((e) => f.prop[e.pool] <= 0);
    dry = out ? dry + 4 / 60 : 0;
    if (
      (f.stageIdx < last || first.length) && // boosters may be the last thing let go
      (dry > p.late || (fair && !first.length && h > 75_000)) // a fairing comes off above the air: lower, at orbit speeds, what was under it burns
    )
      f.stageDirect();
    else if (f.stageIdx >= last && out && !first.length)
      return end(false, "out of fuel");
    const lean = (deg: number) =>
      add(scale(top, Math.cos(deg / 57.3)), scale(east, Math.sin(deg / 57.3)));
    let dir: Vec3;
    let thr = 1;
    if (E.apoapsis > B.radius + aim) up = true;
    if (up && !burn && E.apoapsis < B.radius + B.atmosphere.top + 4000) {
      up = false; // the air took some of it: once more, and with some to spare, as starts are few
      aim += 8000;
    }
    if (!up) {
      if (p.tips) {
        const own = s > 1 ? norm(h > 40_000 ? f.v : vs) : top;
        dir =
          s < p.at
            ? top
            : Math.acos(Math.min(1, dot(own, top))) * 57.3 < p.kick
              ? lean(p.kick + 2)
              : own;
      } else {
        const want =
          h < p.from
            ? 0
            : h < p.half
              ? (45 * (h - p.from)) / (p.half - p.from)
              : Math.min(90, 45 + (45 * (h - p.half)) / (p.level - p.half));
        dir = lean(want + (h > p.from ? p.slip : 0));
        // Nobody holds it far from where it flies in thick air: Mission Control says so.
        const q = 0.5 * density(B, h) * s * s;
        const own = norm(vs);
        const off = Math.acos(Math.min(1, dot(own, dir)));
        if (s > 50 && q > 3000 && off > 0.15)
          dir = norm(
            add(scale(own, Math.sin(off - 0.15)), scale(dir, Math.sin(0.15))),
          );
      }
    } else {
      const vr = dot(f.v, top);
      const F = lit.reduce(
        (m, e) => m + (f.prop[e.pool] > 0 ? e.thrustVac * (e.limit ?? 1) : 0),
        0,
      );
      const vt = dot(f.v, east);
      const T = (Math.sqrt(B.mu / len(f.r)) - vt) / Math.max(0.5, F / f.mass);
      const toAp = vr > 0 ? timeToPeAp(f.r, f.v, B.mu).toAp : 0;
      if (h > 0.6 * lowHeight(TELLUS) && toAp < T * p.lit - p.slow) burn = true;
      thr = burn ? 1 : 0;
      dir = lean(90 + p.slip - (burn && vr < 0 ? Math.min(35, -vr / 2) : 0));
    }
    if (h > p.slipAt && slipped < p.press + 1.5) {
      // Pressed over to the east, let go, and a moment until they see what they did.
      set(f, {
        sas: "stability",
        throttle: thr,
        yaw: slipped < p.press ? -1 : 0,
      });
      slipped += f.warp / 60;
    } else
      set(f, { sas: "maneuver", targetDir: norm(dir), throttle: thr, yaw: 0 });
    f.tick(1 / 60);
    if (
      E.periapsis > B.radius + (B.atmosphere?.top ?? 0) &&
      E.apoapsis < B.radius + 5e7
    ) {
      set(f, { throttle: 0 });
      return end(true);
    }
    if (f.mode === "destroyed")
      return end(false, /burned/.test(f.message) ? "burned up" : "broke up");
    if ((i > 900 && h < 1000) || (up && dot(f.v, top) < 0 && h < 50_000))
      return end(false, "fell back");
  }
  return end(false, "never lifted or timed out");
}
/** One line: how many made it, what the worst quarter and the middle had left, and what went wrong. */
export function crowd(c: Craft, n = +(process.env.N ?? 40)) {
  const left: number[] = [];
  const why: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const p = somebody(i);
    const r = fly(c, p);
    if (r.ok) left.push(r.left);
    else {
      const k = `${p.tips ? "prograde" : "pitch"}: ${r.why}`;
      why[k] = (why[k] ?? 0) + 1;
      if (process.env.LOG)
        console.log(
          k,
          r.f.message,
          `Pe/Ap ${alt(el(r.f).periapsis, r.f)}/${alt(el(r.f).apoapsis, r.f)} left ${r.left.toFixed(0)} at ${(r.f.altitude / 1000).toFixed(0)} km`,
          JSON.stringify(p, (_, x) =>
            typeof x === "number" ? +x.toFixed(1) : x,
          ),
        );
    }
  }
  left.sort((a, b) => a - b);
  const at = (q: number) =>
    left[Math.floor(left.length * q)]?.toFixed(0) ?? "-";
  const all = phases(
    compile(c),
    0,
    compile(c).pools.map((s) => s.cap),
  );
  return `${c.name.padEnd(16)} ${all
    .reduce((a, p) => a + p.dv, 0)
    .toFixed(0)
    .padStart(
      5,
    )} m/s  ${left.length}/${n} to orbit, left ${at(0.25)} / ${at(0.5)} / ${at(0.99)}  ${JSON.stringify(why)}`;
}
export function main() {
  useLevel(process.env.LEVEL ?? "hard");
  const only = process.env.SHIP?.split(",");
  if (!only) {
    for (const { craft } of STOCK)
      if (compile(craft).nStages > 1) console.log(crowd(craft));
    return;
  }
  for (const n of only) {
    const [name, limits] = n.split("*");
    const craft = structuredClone(
      STOCK.find((s) => s.craft.name === name)!.craft,
    );
    craft.name = n;
    if (limits) {
      const engines = craft.parts.filter((p) => p.part.startsWith("eng."));
      const first = Math.min(...engines.map((p) => p.stage));
      const [low, high] = limits.split("/").map(Number);
      for (const p of engines) p.limit = p.stage === first ? low : high;
    }
    console.log(crowd(craft));
  }
}
