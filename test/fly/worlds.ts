// @ts-nocheck: a tool to measure with, not part of the game
/**
 * The ships that land on other worlds, flown all the way: from the pad to a world, down on it, and home where there is somebody.
 * JOB=<ship>,<world> node test/fly/run.mjs worlds. JOB=<ship>,<world>,down: only down (and up again), from a low orbit there.
 * SITES=8: that many places to come down at. FUEL=0.6: with so much left in what lands. LEVEL: standard.
 */
import { EXAMPLES } from "/src/vessel/stock";
import { compile, phases } from "/src/vessel/craft";
import { poleOf } from "/src/sim/pole";
import { Flight } from "/src/sim/flight";
import {
  BODIES,
  surfaceVelocity,
  useLevel,
  bodyPos,
  TELLUS,
} from "/src/sim/bodies";
import { propagate, timeToPeAp } from "/src/sim/kepler";
import { lambert, planBurn } from "/src/sim/plan";
import { lowOrbit } from "/src/sim/transfer";
import { predict } from "/src/sim/predict";
import { setSites, HOME } from "/src/terrain/sites";
import { groundAt } from "/src/sim/groundAt";
import { outline } from "/src/sim/contact";
import { MAX_HEIGHT } from "/src/terrain/height";
import { add, cross, dot, len, norm, scale, sub } from "/src/sim/vec";
import { autoStage, bestAscent, left, el, set, say, lastIgn } from "./ap";
import {
  planet,
  burn,
  trim,
  coast,
  aimAgain,
  toSoi,
  peBurn,
  home,
  raise,
  nodeDv,
  msg,
} from "./mis";

const DEG = 180 / Math.PI;
const over = (f) => len(f.r) - groundAt(f.body, norm(f.breathing.fixedOf())).R;
/** m from the middle of the ship's mass down to its feet. */
const under = (f) =>
  f.massProps().com[1] -
  Math.min(
    ...outline(f.def, f.stageIdx, true, (i) => f.fitted(i)).map((t) => t.c[1]),
  );
/** What the engines lit now (or by stage k) would push wide open in the air there is, N. */
const push = (f, k = f.stageIdx) =>
  f.def.engines.reduce(
    (m, e) =>
      m +
      (e.stage >= 0 &&
      e.stage < k &&
      f.prop[e.pool] > 0 &&
      !(f.def.segments[e.seg].detach >= 0 && f.def.segments[e.seg].detach < k)
        ? f.breathing.engineThrust(e, 1) * (e.limit ?? 1)
        : 0),
    0,
  );
const circ = (f) => (r) => Math.sqrt(f.body.mu / r);
const lean = (f) => Math.acos(Math.min(1, dot(f.nose, norm(f.r)))) * DEG;

/** Somebody is aboard: the parachute on the nose is for home. */
const crewed = (c) => c.parts.some((p) => p.def.startsWith("pod.capsule"));

/** The next event opens parachutes. */
const opens = (f) =>
  f.stageIdx >= lastIgn(f) && f.def.chutes.some((c) => c.stage === f.stageIdx);

/** Down on the ground, from a low orbit or straight in from far (entry). Through air: tail first, parachutes, then the engine. */
export function land(f, entry = false) {
  const B = f.body;
  const air = B.atmosphere;
  // A shield that is dropped before the engine can be lit (not one under a capsule, for the way home).
  const bare = lastIgn(f);
  const l0 = left(f);
  if (!entry) {
    // The low point: in the air, or just over the hills.
    const r = len(f.r);
    const rp =
      B.radius + (air ? air.scaleHeight * 1.5 : MAX_HEIGHT[B.id] * 0.9 + 6000);
    burn(
      f,
      f.t + 120,
      scale(
        norm(propagate(f.r, f.v, 120, B.mu).v),
        Math.sqrt(2 * B.mu * (1 / r - 1 / (r + rp))) - len(f.v),
      ),
    );
  }
  if (air) {
    // What it flew in with goes; the shield, if there is one, stays under it.
    const sh = f.def.heatBot.findIndex((h, k) => k >= f.stageIdx && h.shield);
    if (sh >= 0 && sh < bare) while (f.stageIdx < sh) f.stageDirect();
    const top = B.radius + air.top;
    set(f, { sas: "retrograde" });
    for (let i = 0; i < 4e6 && len(f.r) > top + 2000; i++) {
      if (f.warpTarget === null)
        f.warpTo(
          f.t +
            Math.max(
              10,
              Math.min(20_000, (len(f.r) - top) / Math.max(100, len(f.v)) / 2),
            ),
        );
      f.tick(1 / 60);
    }
    f.warp = 1;
    f.warpTarget = null;
    say(f, "at the air");
  } else {
    while (f.stageIdx < bare) f.stageDirect();
    // Braking level takes about v²/2a: begin half that before the low point.
    const { toPe } = timeToPeAp(f.r, f.v, B.mu);
    coast(f, f.t + toPe - (len(f.v) * f.mass) / push(f) / 2 - 20, {
      sas: "retrograde",
    });
  }
  const seen = { heat: 0, G: 0, open: 0 };
  let lit = false;
  let brakes = !air;
  let fast = 0;
  for (let i = 0; i < 60 * 9000; i++) {
    if (f.mode === "destroyed" || f.mode === "landed") break;
    const up = norm(f.r);
    const vs = sub(f.v, surfaceVelocity(B, f.r));
    const vr = dot(vs, up);
    const flat = sub(vs, scale(up, vr));
    const s = len(flat);
    const v = len(vs);
    const h = over(f) - under(f);
    const sn = f.snapshot();
    seen.heat = Math.max(
      seen.heat,
      sn.heat.bot / sn.heat.botLimit,
      sn.heat.top / sn.heat.topLimit,
    );
    const q = 0.5 * sn.density * v * v;
    if (
      air &&
      !seen.open &&
      (!crewed(f.def) || opens(f)) &&
      h < (sn.density > 0.1 ? 3000 : 25_000) &&
      q < 1400
    ) {
      if (crewed(f.def)) f.stageDirect();
      else f.def.chutes.forEach((c) => f.chutes.deployChute(c.part));
      seen.open = h;
      say(f, `parachutes ${h.toFixed(0)} m up at ${v.toFixed(0)} m/s`);
    }
    if (h < 3000 && !f.gear && f.stageIdx >= bare) f.wheels.toggleGear();
    const g = B.mu / dot(f.r, f.r);
    // Time to brake: what the air leaves of its speed is more than the engine gets rid of in the height there is.
    if (air && !brakes && (air.seaLevelDensity < 0.1 || v < 300)) {
      const k = Math.max(bare, f.stageIdx);
      const T = (v * phases(f.def, k, f.prop)[0].m0) / push(f, k);
      brakes = h < Math.max(0, -vr) * T * 0.6 + 0.12 * g * T * T + 1500;
      if (brakes) {
        while (f.stageIdx < bare) f.stageDirect();
        say(f, `the engine from ${h.toFixed(0)} m up, ${v.toFixed(0)} m/s`);
      }
    }
    const a = Math.max(0.01, push(f) / f.mass);
    if (f.stageIdx >= bare && brakes) {
      // The ways down it can hold: it can stop in the room there is, and the last metres go at a walk.
      const room = Math.max(0, h - 4 - 2 * g);
      const most = Math.sqrt(2 * Math.max(0.05, 0.7 * a - g) * room);
      const want = Math.max(1.2, Math.min(air ? 250 : 60, most, 1.2 + h / 3));
      if (brakes && s > (air ? 60 : 5) && h > 15) {
        // Level braking, holding a gentle way down.
        const need =
          g - (s * s) / len(f.r) + (-Math.min(want, h / 40) - vr) * 0.15;
        const thr = Math.min(1, Math.max(0.1, (s * 1.5) / a, (1.3 * need) / a));
        const sp = Math.max(-0.2, Math.min(0.95, need / a / thr));
        const aim = norm(
          add(scale(up, sp), scale(flat, -Math.sqrt(1 - sp * sp) / s)),
        );
        set(f, {
          sas: "maneuver",
          targetDir: aim,
          throttle: dot(f.nose, aim) > 0.95 ? thr : 0,
        });
      } else {
        // (in air as thick as Nimbus's it hardly pushes, and nothing needs it to)
        if (-vr > want * 0.95 && a > 1.2 * g) lit = true;
        // Engines can't burn as low as a small world wants: then they go on and off.
        if (-vr < want * 0.5) lit = false;
        const rise = Math.max(0, g + (-want * 0.8 - vr) * 0.9);
        const side = Math.min(s * 0.5, 0.25 * Math.max(rise, g) + 0.1);
        const acc = add(
          scale(up, Math.max(rise, 0.5 * g)),
          s > 0.05 && h > 3 ? scale(flat, -side / s) : [0, 0, 0],
        );
        set(f, {
          sas: v > 60 && !lit ? "retrograde" : "maneuver",
          targetDir: norm(acc),
          throttle: lit ? Math.min(1, len(acc) / a) : 0,
        });
      }
    } else set(f, { sas: "retrograde" });
    if (process.env.LOG && i % (h < 100 ? 30 : +process.env.LOG) === 0)
      console.log(
        `     ${h.toFixed(1)} m, ${vr.toFixed(1)} down ${s.toFixed(1)} along, leans ${lean(f).toFixed(0)}, a ${a.toFixed(1)}, F ${(f.thrustNow() / 1000).toFixed(0)}, q ${q.toFixed(0)}, ${f.mode} ${msg(f)}`,
      );
    f.warp = h > (v < 100 ? 400 : 3000) && s < 40 ? 4 : 1;
    const v1 = f.v;
    const w = f.warp;
    if (!f.grounded) fast = v;
    f.tick(1 / 60);
    if (h > 0) seen.G = Math.max(seen.G, len(sub(f.v, v1)) / (w / 60) / 9.81);
    if (f.grounded || h < 0.15) break;
    if (f.stageIdx >= bare && left(f) < 1 && lit && h > 30)
      throw new Error(`dry ${h.toFixed(0)} m up at ${v.toFixed(0)} m/s`);
  }
  f.warp = 1;
  const down = norm(f.r);
  set(f, { sas: "maneuver", targetDir: down });
  for (let i = 0; i < 60 * 30 && f.mode === "flight"; i++) f.tick(1 / 60);
  const torn = [...f.lost, ...f.broken]
    .filter((i) => f.attached(f.def.parts[i].seg))
    .map((i) => f.def.parts[i].def)
    .join(", ");
  const at = norm(f.breathing.fixedOf());
  const slope = Math.acos(Math.min(1, dot(groundAt(B, at).n, at))) * DEG;
  const ok = f.mode === "landed" && lean(f) < 35 && !torn;
  say(
    f,
    `${ok ? "DOWN" : "LOST"} on ${B.name}: ${f.mode}, "${msg(f)}", came in at ${fast.toFixed(1)} m/s, leans ${lean(f).toFixed(0)} on a slope of ${slope.toFixed(0)}, heat ${(seen.heat * 100).toFixed(0)}%, ${seen.G.toFixed(1)} g${torn && ", torn: " + torn}, took ${(l0 - left(f)).toFixed(0)}, left ${left(f).toFixed(0)}`,
  );
  return ok && f;
}
/** Off the ground into a low orbit, eastward. */
function liftOff(f) {
  const B = f.body;
  const l0 = left(f);
  const over0 = B.atmosphere ? B.atmosphere.top : 0;
  const tgt = B.radius + over0 + 15_000;
  if (f.gear) f.wheels.toggleGear();
  if (opens(f)) f.stageDirect();
  f.stageDirect(); // the parachutes it came down on
  for (let i = 0; i < 60 * 1500; i++) {
    const up = norm(f.r);
    const east = norm(cross(poleOf(B), up));
    if (el(f).apoapsis >= tgt) break;
    const h = over(f);
    const lean0 =
      h < 200 ? 0 : Math.min(1.5, 1.7 * ((h - 200) / (tgt - B.radius)) ** 0.4);
    set(f, {
      sas: "maneuver",
      targetDir: add(scale(up, Math.cos(lean0)), scale(east, Math.sin(lean0))),
      throttle: 1,
    });
    f.tick(1 / 60);
    autoStage(f, lastIgn(f)); // side tanks that are empty
    if (left(f) < 1 || f.mode === "destroyed")
      throw new Error(`did not get off ${B.name}: ${msg(f)}`);
  }
  set(f, {});
  while (f.altitude < over0) {
    f.warp = 4;
    f.tick(1 / 60);
  }
  f.warp = 1;
  const { toAp } = timeToPeAp(f.r, f.v, B.mu);
  const s = propagate(f.r, f.v, toAp, B.mu);
  burn(f, f.t + toAp, scale(norm(s.v), circ(f)(len(s.r)) - len(s.v)));
  raise(f, lowOrbit(B) - B.radius);
  say(f, `back round ${B.name}: ${(l0 - left(f)).toFixed(0)}`);
}

const orbitAt = (B, h, a = 0) => {
  const r = B.radius + h;
  const v = Math.sqrt(B.mu / r);
  return {
    body: B.id,
    r: [r * Math.cos(a), 0, -r * Math.sin(a)],
    v: [-v * Math.sin(a), 0, -v * Math.cos(a)],
  };
};
/** Only the way down, at places all round the world. */
function downOnly(craft, B) {
  const n = +(process.env.SITES ?? 8);
  let good = 0;
  for (let i = 0; i < n; i++) {
    const f = new Flight(compile(craft));
    f.reset(orbitAt(B, lowOrbit(B) - B.radius, (i / n) * 2 * Math.PI), 1e6);
    // (with its shield, as it would arrive)
    const sh = f.def.heatBot.findIndex((h, k) => h.shield && k > 0);
    // What brought it here has a little left, for the way out of its orbit.
    if (sh > 0 && sh < lastIgn(f)) {
      f.stageTo(sh - 1);
      for (const e of f.def.engines)
        if (e.stage < sh - 1) f.prop[e.pool] *= 0.15;
    } else if (process.env.FUEL)
      f.prop = f.prop.map((p) => p * +process.env.FUEL);
    try {
      if (land(f)) {
        good++;
        if (process.env.UP) liftOff(f);
      }
    } catch (e) {
      console.log("   ", e.message);
    }
  }
  console.log(craft.name, B.name, `${good} of ${n} down whole`);
}
/** From a low orbit round a planet to a low orbit round its moon. */
function toMoon(f, m) {
  const M = BODIES[m];
  const p = planBurn({
    kind: "intercept",
    body: f.body.id,
    r: f.r,
    v: f.v,
    t: f.t,
    target: m,
    tMax: Infinity,
  });
  if ("error" in p) throw new Error(p.error);
  const dv0 = nodeDv(f, p.node);
  const s0 = propagate(f.r, f.v, p.node.t - f.t, f.body.mu);
  const p1 = predict(f.body.id, s0.r, add(s0.v, dv0), p.node.t, 2)[1];
  const ta = p1.t0 + timeToPeAp(p1.r0, p1.v0, M.mu).toPe;
  burn(f, p.node.t, dv0);
  aimAgain(f, m, ta, 120);
  trim(f, m, lowOrbit(M), 600);
  if (!toSoi(f, m)) throw new Error("missed " + M.name);
  trim(f, m, lowOrbit(M), 60);
  peBurn(f, circ(f));
  // (a small world holds it so lightly that what the burn missed by has to be put right)
  const s = propagate(f.r, f.v, 60, M.mu);
  const n = norm(cross(cross(s.r, s.v), s.r));
  burn(f, f.t + 60, sub(scale(n, Math.sqrt(M.mu / len(s.r))), s.v));
  say(f, `orbit round ${M.name}`);
}
/**
 * On the way to a planet: the burn a day from now that ends at its moon, for the time of arrival, within a week or so, that
 * asks for the least of it and meets the moon the slowest. The moon goes the ship's way then, and the air can take it.
 */
let meets = 0;
const toMoonOf = (P, M) => (f, ta) => {
  const t = f.t + 86400;
  const s = propagate(f.r, f.v, 86400, f.body.mu);
  const at = (tm) => sub(bodyPos(M, tm), bodyPos(P, tm));
  /** Where it is off the moon at tm, and how fast it meets it. */
  const miss = (v, tm) => {
    const p = predict(f.body.id, s.r, v, t, 2)[1];
    if (p?.body !== P.id) return null;
    const e = propagate(p.r0, p.v0, tm - p.t0, P.mu);
    const w = scale(sub(at(tm + 1), at(tm - 1)), 0.5);
    return { d: sub(e.r, at(tm)), v: len(sub(e.v, w)) };
  };
  let best = null;
  for (let k = -24; k <= 24; k++) {
    const tm = ta + (k / 24) * M.orbit.period;
    const l = lambert(
      s.r,
      sub(add(bodyPos(P, tm), at(tm)), bodyPos(f.body, tm)),
      tm - t,
      f.body.mu,
      norm(cross(s.r, s.v)),
    );
    if (!l) continue;
    let v = l.v1;
    let m = miss(v, tm);
    for (let n = 0; n < 12 && m && len(m.d) > 1e4; n++) {
      const J = [0, 1, 2].map((i) => {
        const u = [...v];
        u[i] += 0.01;
        const q = miss(u, tm);
        return q ? scale(sub(q.d, m.d), 100) : [0, 0, 0];
      });
      const D = dot(J[0], cross(J[1], J[2]));
      const c = scale(m.d, -1);
      const step = [
        dot(c, cross(J[1], J[2])) / D,
        dot(J[0], cross(c, J[2])) / D,
        dot(J[0], cross(J[1], c)) / D,
      ];
      const size = Math.min(1, 40 / len(step));
      v = add(v, scale(step, size));
      m = miss(v, tm);
    }
    if (!m || len(m.d) > 1e6) continue;
    const dv = len(sub(v, s.v));
    if (process.env.LOG)
      console.log(
        `     day ${((tm - ta) / 86400).toFixed(1)}: ${dv.toFixed(0)}, meets it at ${m.v.toFixed(0)}`,
      );
    const cost = dv + Math.max(0, m.v - 4500);
    if (!best || cost < best.cost) best = { cost, dv, v, tm, meet: m.v };
  }
  if (!best) throw new Error("no way to " + M.name);
  burn(f, t, sub(best.v, s.v));
  say(
    f,
    `aimed at ${M.name}: ${best.dv.toFixed(0)}, to meet it at ${best.meet.toFixed(0)} m/s`,
  );
  meets = best.tm;
};
export function main() {
  useLevel(process.env.LEVEL ?? "standard");
  setSites([HOME]);
  const [name, world, only] = process.env.JOB.split(",");
  const craft = EXAMPLES.find((x) => x.name === name);
  const B = Object.values(BODIES).find((b) => b.name === world);
  if (only === "down") return downOnly(craft, B);
  const b = bestAscent(craft);
  if (!b.a) throw new Error("no orbit: " + b.why);
  const f = b.r.f;
  f.warp = 1;
  say(f, "in orbit");
  // Long burns begin where the map has a low orbit: lower down they dip into the air.
  raise(f, lowOrbit(TELLUS) - TELLUS.radius);
  const P = BODIES[B.parent].id === TELLUS.parent ? B : BODIES[B.parent];
  const l0 = left(f);
  const entry = P !== B && !!B.atmosphere;
  planet(f, P.id, "low", entry ? toMoonOf(P, B) : undefined);
  say(f, `at ${P.name}: used ${(l0 - left(f)).toFixed(0)}`);
  if (entry) {
    const pe = B.radius + +(process.env.PE ?? B.atmosphere.top * 0.35);
    aimAgain(f, B.id, meets, 600);
    trim(f, B.id, pe, 600);
    if (!toSoi(f, B.id)) throw new Error("missed " + B.name);
    trim(f, B.id, pe, 30);
  } else if (P !== B) toMoon(f, B.id);
  if (!land(f, entry)) throw new Error("not down");
  if (!crewed(f.def)) return;
  liftOff(f);
  planet(f, TELLUS.id, "none");
  say(f, "back at Tellus");
  if (!home(f)) throw new Error("lost on the way down");
  say(f, "HOME");
}
