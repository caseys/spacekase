// @ts-nocheck: a tool to measure with, not part of the game
/** Burns, transfers and corrections for a ship in flight. */
import { phases, type Craft } from "/src/vessel/craft";
import { BODIES, TELLUS, surfaceVelocity, bodyPos } from "/src/sim/bodies";
import { transferWindows, planTransfer, lowOrbit } from "/src/sim/transfer";
import { Flight } from "/src/sim/flight";
import { propagate, timeToPeAp, elements } from "/src/sim/kepler";
import { homeHeight } from "/src/sim/goHome";
import { predict } from "/src/sim/predict";
import { poleOf } from "/src/sim/pole";
import { atBody } from "/src/sim/axis";
import { lambert, planBurn, type PlanNode } from "/src/sim/plan";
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
import {
  bestAscent,
  total,
  left,
  el,
  say,
  set,
  autoStage,
  lastIgn,
  G0,
} from "./ap";
export const msg = (f: Flight) => (f as any).message as string;
export const tickN = (f: Flight, n: number) => {
  for (let i = 0; i < n; i++) f.tick(1 / 60);
};
export function coast(f: Flight, t: number, o: any = { sas: "stability" }) {
  set(f, o);
  for (let i = 0; i < 4e6 && f.t < t - 1e-3 && f.mode !== "destroyed"; i++) {
    if (f.warpTarget === null) f.warpTo(t);
    f.tick(1 / 60);
  }
  f.warp = 1;
  f.warpTarget = null;
}
export const SLOP = { size: () => 0, turn: () => 0 };
export function burn(f: Flight, t: number, dv: Vec3) {
  {
    const e = SLOP.size();
    const a = SLOP.turn();
    const b = SLOP.turn();
    const x = norm(cross(dv, f.r));
    const y = norm(cross(dv, x));
    const m = len(dv);
    dv = scale(
      norm(add(dv, add(scale(x, m * a), scale(y, m * b)))),
      m * (1 + e),
    );
  }
  const last = lastIgn(f);
  const before = left(f);
  autoStage(f, last);
  // How long it burns, stage after stage, as the map has it (targeting.ts, burnTime).
  let tb = 0;
  let todo = len(dv);
  for (const p of phases(f.def, f.stageIdx, f.prop)) {
    if (!(p.dv > 0) || todo <= 0) continue;
    const some = Math.min(todo, p.dv);
    const ve = p.F / p.mdot;
    tb += ((p.m0 * ve) / p.F) * (1 - Math.exp(-some / ve));
    todo -= some;
  }
  const aim = norm(dv);
  // A long burn follows the orbit it is to end in, as the map's does (targeting.ts, remaining): what gravity and a slow
  // engine cost is put right on the way. It begins no more than a twelfth of an orbit early.
  const mu = f.body.mu;
  const at = propagate(f.r, f.v, t - f.t, mu);
  const now = elements(at.r, at.v, mu);
  const post = len(dv) > 300 ? elements(at.r, add(at.v, dv), mu) : null;
  const vPost = len(add(at.v, dv)) ** 2 / 2 - mu / len(at.r);
  const early = Math.min(tb / 2, post ? (now.period || Infinity) / 12 : tb / 2);
  const togo = () => {
    if (!post) return null;
    const nu = Math.atan2(dot(f.r, post.Q), dot(f.r, post.P));
    const k = Math.sqrt(mu / post.p);
    const dir = norm(
      add(
        scale(post.P, -k * Math.sin(nu)),
        scale(post.Q, k * (post.e + Math.cos(nu))),
      ),
    );
    const v = Math.sqrt(Math.max(0, 2 * (vPost + mu / len(f.r))));
    return sub(scale(dir, v), f.v);
  };
  coast(f, t - early - 240);
  set(f, { sas: "maneuver", targetDir: aim });
  f.warp = 1;
  while (f.t < t - early) f.tick(1 / 60);
  for (let i = 0; i < 60 * 600 && dot(f.nose, aim) < 0.995; i++) f.tick(1 / 60);
  const got: Vec3 = [...f.thrustDv] as Vec3;
  const from = got;
  for (let i = 0; i < 60 * 4000; i++) {
    const loop = togo();
    const rem = loop ?? sub(dv, sub(f.thrustDv, from));
    const r = loop
      ? dot(loop, len(loop) > 20 ? norm(loop) : f.nose)
      : dot(rem, aim);
    if (r < 0.05) break;
    if (process.env.BURNLOG && i % 300 === 0)
      console.log(
        `     burn: ${r.toFixed(0)} to go, off by ${(Math.acos(Math.min(1, dot(f.nose, norm(rem)))) * 57.3).toFixed(1)}°, t ${(f.t - t).toFixed(0)} of ${tb.toFixed(0)}, k ${f.stageIdx}, ${(f.thrustNow() / 1000).toFixed(0)} kN, ${(f.mass / 1000).toFixed(1)} t, ${msg(f)}`,
      );
    autoStage(f, last);
    if (f.stageIdx >= last && left(f) < 0.5) {
      say(f, "OUT OF PROPELLANT");
      throw new Error("dry");
    }
    const full =
      f.def.engines.reduce(
        (m, e) =>
          m +
          (e.stage < f.stageIdx && f.prop[e.pool] > 0 && f.attached(e.seg)
            ? e.thrustVac * (e.limit ?? 1)
            : 0),
        1,
      ) / f.mass;
    set(f, {
      sas: "maneuver",
      targetDir: r > (loop ? 20 : 3) ? norm(rem) : loop ? f.nose : aim,
      throttle: Math.max(0.01, Math.min(1, r / full / 0.3)),
    });
    f.warp = r > full * 5 ? 4 : 1;
    f.tick(1 / 60);
    if (f.mode === "destroyed") throw new Error(msg(f));
  }
  set(f, {});
  f.warp = 1;
  tickN(f, 3);
  return before - left(f);
}
export const nodeDv = (f: Flight, n: PlanNode) => {
  const s = propagate(f.r, f.v, n.t - f.t, f.body.mu);
  const P = norm(s.v);
  const N = norm(cross(s.r, s.v));
  return add(add(scale(P, n.pg), scale(N, n.nm)), scale(cross(P, N), n.rd));
};
/** Small burn now that brings the pass by body `to` to radius rp. */
export function trim(f: Flight, to: number, rp: number, wait = 120) {
  const t = f.t + wait;
  const s = propagate(f.r, f.v, wait, f.body.mu);
  const P = norm(s.v);
  const N = norm(cross(s.r, s.v));
  const R = cross(P, N);
  const pe = (d: Vec3) => {
    if (f.body.id === to)
      return elements(s.r, add(s.v, d), f.body.mu).periapsis;
    const p =
      predict(f.body.id, s.r, add(s.v, d), t, 2).find(
        (x, i) => i > 0 && x.body === to,
      ) ??
      (f.body.id === to
        ? ({
            el: elements(s.r, add(s.v, d), f.body.mu),
            r0: s.r,
            v0: add(s.v, d),
          } as any)
        : null);
    return p ? p.el.periapsis : NaN;
  };
  let best: { d: Vec3; m: number } | null = null;
  for (const ax of [P, R, scale(P, -1), scale(R, -1), N, scale(N, -1)]) {
    // First crossing along each axis, coarse then fine.
    let prev = pe([0, 0, 0]);
    let x0 = 0;
    for (let x = 0.05; x < 400; x *= 1.25) {
      const y = pe(scale(ax, x));
      if ((prev - rp) * (y - rp) <= 0) {
        let a = x0;
        let b = x;
        const sg = Math.sign(prev - rp);
        for (let k = 0; k < 40; k++) {
          const m = (a + b) / 2;
          if ((pe(scale(ax, m)) - rp) * sg > 0) a = m;
          else b = m;
        }
        if (!best || b < best.m) best = { d: scale(ax, b), m: b };
        break;
      }
      prev = y;
      x0 = x;
    }
  }
  if (!best) {
    say(f, `no trim found (pass ${(pe([0, 0, 0]) / 1000).toFixed(0)} km)`);
    return 0;
  }
  const u = burn(f, t, best.d);
  say(f, `trim ${best.m.toFixed(1)} m/s`);
  return u;
}
/** Put right what a long burn missed by: aim again for where `to` will be at ta. */
export function aimAgain(f: Flight, to: number, ta: number, wait: number) {
  const t = f.t + wait;
  const s = propagate(f.r, f.v, wait, f.body.mu);
  const T = BODIES[to];
  const tp = sub(bodyPos(T, ta), bodyPos(f.body, ta));
  const l = lambert(s.r, tp, ta - t, f.body.mu, norm(cross(s.r, s.v)));
  if (!l) throw new Error("no correction");
  const d = sub(l.v1, s.v);
  const u = burn(f, t, d);
  say(f, `correction ${len(d).toFixed(0)}`);
  return u;
}
export function toSoi(f: Flight, body: number) {
  for (
    let i = 0;
    i < 4e6 && f.body.id !== body && f.mode !== "destroyed";
    i++
  ) {
    if (f.warpTarget === null) {
      const p = predict(f.body.id, f.r, f.v, f.t, 1)[0];
      f.warpTo(p.end === "none" ? f.t + 86400 : p.t1 + 1);
    }
    f.tick(1 / 60);
  }
  f.warp = 1;
  f.warpTarget = null;
  return f.body.id === body;
}
export const peBurn = (f: Flight, vWant: (r: number) => number) => {
  const { toPe } = timeToPeAp(f.r, f.v, f.body.mu);
  const s = propagate(f.r, f.v, toPe, f.body.mu);
  return burn(f, f.t + toPe, scale(norm(s.v), vWant(len(s.r)) - len(s.v)));
};
const circ = (f: Flight) => (r: number) => Math.sqrt(f.body.mu / r);
/** Down from here: capsule only, shield first, parachute when it can take it. */
export function home(f: Flight) {
  console.log(
    "   path in: " +
      predict(f.body.id, f.r, f.v, f.t, 5)
        .map(
          (p) =>
            `${BODIES[p.body].name} Pe ${((p.el.periapsis - BODIES[p.body].radius) / 1000).toFixed(0)} km (${p.end})`,
        )
        .join(" > "),
  );
  // A moon on the way bends the path: correct again once past it, as the map would show a player.
  for (let n = 0; n < 4; n++) {
    const ps = predict(f.body.id, f.r, f.v, f.t, 5);
    if (
      ps.length < 2 ||
      ps[0].end !== "soi" ||
      f.body.id !== 0 ||
      ps[1].body === 3
    )
      break;
    const m = ps[1].body;
    toSoi(f, m);
    toSoi(f, 0);
    say(f, `past ${BODIES[m].name}`);
    trim(f, 0, TELLUS.radius + 34_000, 60);
  }
  const { toPe } = timeToPeAp(f.r, f.v, f.body.mu);
  const air = f.body.atmosphere.top + 5000;
  if (f.altitude > air) {
    // up to 5 min before the air
    let t = 0;
    while (
      t < toPe &&
      len(propagate(f.r, f.v, t, f.body.mu).r) > f.body.radius + air
    )
      t += 5;
    coast(f, f.t + t);
  }
  const want = f.def.chutes.length ? f.def.chutes[0].stage : 99;
  while (f.stageIdx < want) f.stageDirect();
  say(f, `capsule alone, ${(f.mass / 1000).toFixed(1)} t`);
  let T = 0;
  let G = 0;
  const v0 = len(f.v);
  let open = false;
  let vT = 0;
  let okAt = 0;
  set(f, { sas: "retrograde" });
  f.warp = 1;
  for (
    let i = 0;
    i < 60 * 7200 && f.mode !== "destroyed" && f.mode !== "landed";
    i++
  ) {
    const vs = len(sub(f.v, surfaceVelocity(f.body, f.r)));
    const sn = f.snapshot();
    f.warp = 4;
    T = Math.max(T, sn.heat.bot / sn.heat.botLimit);
    const q = 0.5 * sn.density * vs * vs;
    if (q < 22000 && f.altitude < 20000 && !okAt && f.altitude > 0)
      okAt = f.altitude;
    if (!open && f.altitude < 5000 && q < 22000) {
      f.stageDirect();
      open = true;
    }
    const v1 = f.v;
    f.tick(1 / 60);
    const dt = 4 / 60;
    G = Math.max(G, len(sub(f.v, v1)) / dt / G0);
    if (f.mode === "flight") vT = vs;
    if (f.altitude > 200_000 && i > 6000) break;
  }
  const bad = f.mode !== "landed" || msg(f).includes("torn");
  console.log(
    `   HOME ${bad ? "LOST" : "ok"}: ${msg(f)} | entered at ${v0.toFixed(0)} m/s, shield ${(T * 100).toFixed(0)}% of its limit, peak ${G.toFixed(0)} g, touched at ${vT.toFixed(1)} m/s, mode ${f.mode}, parachute could open from ${okAt.toFixed(0)} m`,
  );
  return !bad;
}
export function deorbit(f: Flight, pe = 25_000) {
  const r = len(f.r);
  const rp = f.body.radius + pe;
  burn(
    f,
    f.t + 120,
    scale(
      norm(propagate(f.r, f.v, 120, f.body.mu).v),
      Math.sqrt(2 * f.body.mu * (1 / r - 1 / (r + rp))) - len(f.v),
    ),
  );
  say(f, "deorbit burn done");
}
export function toOrbit(c: Craft) {
  const b: any = bestAscent(c);
  if (!b.a) throw new Error("no orbit: " + b.why);
  const f = b.r.f as Flight;
  f.warp = 1;
  say(
    f,
    `in orbit, used ${(total(f.def) - left(f)).toFixed(0)} of ${total(f.def).toFixed(0)}`,
  );
  return f;
}
export const toSelene = (f: Flight) => toMoon(f, 1, 20_000);
/** To a moon of the world it is at, into a round orbit h m up. */
export function toMoon(f: Flight, to: number, h: number) {
  const M = BODIES[to];
  const p = planBurn({
    kind: "intercept",
    body: f.body.id,
    r: f.r,
    v: f.v,
    t: f.t,
    target: to,
    tMax: Infinity,
  });
  if ("error" in p) throw new Error(p.error);
  const dv0 = nodeDv(f, p.node);
  const s0 = propagate(f.r, f.v, p.node.t - f.t, f.body.mu);
  const p1 = predict(f.body.id, s0.r, add(s0.v, dv0), p.node.t, 2)[1];
  const ta = p1.t0 + timeToPeAp(p1.r0, p1.v0, M.mu).toPe;
  const u = burn(f, p.node.t, dv0);
  say(f, `to ${M.name}: ${u.toFixed(0)} (${p.note})`);
  let u2 = aimAgain(f, to, ta, 120);
  coast(f, f.t + 3600);
  u2 += trim(f, to, M.radius + h * 1.25);
  if (!toSoi(f, to)) throw new Error("missed");
  u2 += trim(f, to, M.radius + h);
  const u3 = peBurn(f, circ(f));
  say(f, `${M.name} orbit: ${u3.toFixed(0)}`);
  return u + u2 + u3;
}
export function fromSelene(f: Flight, peAlt = 32_000) {
  const T = el(f).period;
  let best: any = null;
  for (let i = 0; i < 90; i++) {
    const dt = 120 + (T * i) / 90;
    const s = propagate(f.r, f.v, dt, f.body.mu);
    for (let dv = 200; dv < 800; dv += 4) {
      const p = predict(1, s.r, add(s.v, scale(norm(s.v), dv)), f.t + dt, 2)[1];
      if (p?.body === 0 && p.el.periapsis < TELLUS.radius + 400_000) {
        if (!best || dv < best.dv) best = { dv, dt, d: scale(norm(s.v), dv) };
        break;
      }
    }
  }
  if (!best) throw new Error("no way home");
  const u = burn(f, f.t + best.dt, best.d);
  say(f, `leaving Selene: ${u.toFixed(0)}`);
  if (!toSoi(f, 0)) throw new Error("did not leave");
  const w = trim(f, 0, TELLUS.radius + peAlt);
  return u + w;
}
/** Down to Selene from a low orbit, and back up. */
export function landSelene(f: Flight) {
  const l0 = left(f);
  const B = f.body;
  const r = len(f.r);
  const rp = B.radius + 9_000;
  burn(
    f,
    f.t + 120,
    scale(
      norm(propagate(f.r, f.v, 120, B.mu).v),
      Math.sqrt(2 * B.mu * (1 / r - 1 / (r + rp))) - len(f.v),
    ),
  );
  const { toPe } = timeToPeAp(f.r, f.v, B.mu);
  coast(f, f.t + toPe - 45 - 40);
  while (f.stageIdx < lastIgn(f)) f.stageDirect();
  if (!f.gear) f.wheels.toggleGear();
  let phase = 0;
  for (
    let i = 0;
    i < 60 * 1500 && f.mode !== "landed" && f.mode !== "destroyed";
    i++
  ) {
    const up = norm(f.r);
    const vs = sub(f.v, surfaceVelocity(B, f.r));
    const vr = dot(vs, up);
    const side = sub(vs, scale(up, vr));
    const s = len(side);
    const hh = agl(f);
    const a = 43700 / f.mass;
    const gg = B.mu / dot(f.r, f.r);
    if (phase === 0) {
      const g = gg - (s * s) / len(f.r);
      const need = g + ((-hh / 250) * 0.6 - vr) * 0.1;
      const sp = Math.max(0, Math.min(0.9, need / a));
      set(f, {
        sas: "maneuver",
        targetDir: norm(
          add(scale(up, sp), scale(side, -Math.sqrt(1 - sp * sp) / s)),
        ),
        throttle: 1,
      });
      if (s < 25) phase = 1;
    } else {
      const room = Math.max(0, hh - 15);
      const rate = -Math.max(
        1.5,
        Math.min(60, 0.75 * Math.sqrt(2 * (a - gg) * room * 0.7)),
      );
      set(f, { sas: "detranslate", hold: rate });
    }
    f.warp = 1;
    f.tick(1 / 60);
    if (f.grounded2 || (phase && hh < 3 && len(vs) < 0.3)) {
      set(f, {});
      tickN(f, 600);
      break;
    }
  }
  set(f, {});
  tickN(f, 300);
  say(
    f,
    `on Selene (${f.mode}, ${msg(f)}): landing ${(l0 - left(f)).toFixed(0)}`,
  );
  if (f.mode === "destroyed") throw new Error(msg(f));
  lift(f);
}
/** Off an airless world and into a low orbit. */
export function lift(f: Flight) {
  const B = f.body;
  const l1 = left(f);
  const e3f = () => {
    const up = norm(f.r);
    return norm(cross(poleOf(f.body), up));
  };
  const tgt = B.radius + Math.max(20_000, B.railsFloor + 4000);
  f.wheels.toggleGear();
  for (let i = 0; i < 60 * 1500; i++) {
    const up = norm(f.r);
    const vr = dot(f.v, up);
    const e3 = e3f();
    const vt = dot(f.v, e3);
    const E = el(f);
    const a = 43700 / f.mass;
    const g = B.mu / dot(f.r, f.r) - (vt * vt) / len(f.r);
    const hh = agl(f);
    if (E.apoapsis >= tgt && vt > 100) break;
    const sp =
      hh < 300
        ? 1
        : Math.min(0.95, (g + Math.max(0, 60 - vr) * 0.05) / a + 0.08);
    set(f, {
      sas: "maneuver",
      targetDir: norm(add(scale(up, sp), scale(e3, Math.sqrt(1 - sp * sp)))),
      throttle: 1,
    });
    f.tick(1 / 60);
    if (left(f) < 1 || f.mode === "destroyed")
      throw new Error("did not get off Selene: " + msg(f));
  }
  set(f, {});
  tickN(f, 5);
  const { toAp } = timeToPeAp(f.r, f.v, B.mu);
  const s = propagate(f.r, f.v, toAp, B.mu);
  burn(f, f.t + toAp, scale(norm(s.v), Math.sqrt(B.mu / len(s.r)) - len(s.v)));
  say(f, `back in Selene orbit: ${(l1 - left(f)).toFixed(0)}`);
}
import { groundHeight } from "/src/terrain/height";
export const agl = (f: Flight) =>
  f.altitude -
  groundHeight(f.body.id, norm(atBody(f.body, f.t, f.r)), f.body.radius);
/** aim: how to put it right a day out, and nothing more after that but to arrive (to a moon there: worlds.ts). */
export function planet(
  f: Flight,
  to: number,
  orbit: "loop" | "low" | "none" | "air",
  aim?: (f: Flight, ta: number) => void,
) {
  const a0 = left(f);
  const w = transferWindows({ from: f.body.id, to, t: f.t, r: f.r, v: f.v });
  let done = false;
  let err = "";
  let ta = 0;
  console.log(
    "   windows " +
      w.best
        .slice(0, 8)
        .map(
          (b) =>
            `day ${((b.td - f.t) / 86400).toFixed(0)} out ${b.out.toFixed(0)} in ${b.in.toFixed(0)}`,
        )
        .join("; "),
  );
  // The cheapest of the windows offered, as planned from this orbit: the list's figures are only estimates.
  const size = (p) => Math.hypot(p.node.pg, p.node.nm, p.node.rd);
  const plans = w.best
    .map((b) => ({
      b,
      p: planTransfer(
        { from: f.body.id, to, t: f.t, r: f.r, v: f.v },
        b.td,
        b.tof,
      ),
    }))
    .filter((x) => !("error" in x.p))
    .sort((x, y) => size(x.p) - size(y.p));
  for (const { b } of plans) {
    const t0 = b.td - 86400;
    if (t0 > f.t) coast(f, t0);
    // (which way its orbit leans by then can make the burn far larger: the best of the next few times round)
    let p = null;
    for (let n = 0; n < 12; n++) {
      const st = propagate(f.r, f.v, n * 600, f.body.mu);
      const q = planTransfer(
        { from: f.body.id, to, t: f.t + n * 600, r: st.r, v: st.v },
        b.td,
        b.tof,
      );
      if (!p || (!("error" in q) && ("error" in p || size(q) < size(p)))) p = q;
    }
    if ("error" in p) {
      err = p.error;
      continue;
    }
    console.log(
      `   planned burn ${size(p).toFixed(0)} (prograde ${p.node.pg.toFixed(0)}, normal ${p.node.nm.toFixed(0)}, out ${p.node.rd.toFixed(0)}), has ${left(f).toFixed(0)}`,
    );
    const day = f.t / 86400;
    const u = burn(f, p.node.t, nodeDv(f, p.node));
    say(
      f,
      `off to ${BODIES[to].name} on day ${day.toFixed(0)}: ${u.toFixed(0)} (plan ${size(p).toFixed(0)})`,
    );
    done = true;
    ta = b.td + b.tof;
    break;
  }
  if (!done) throw new Error("no way: " + err);
  if (!toSoi(f, 3)) throw new Error("did not escape");
  const rp =
    to === 0 || orbit === "air"
      ? homeHeight(BODIES[to]).rp
      : lowOrbit(BODIES[to]);
  if (aim) {
    aim(f, ta);
    if (!toSoi(f, to)) throw new Error("missed " + BODIES[to].name);
    say(f, "arrived");
    return a0 - left(f);
  }
  aimAgain(f, to, ta, 86400);
  coast(f, f.t + 5 * 86400);
  trim(f, to, rp, 600);
  if (!toSoi(f, to)) throw new Error("missed " + BODIES[to].name);
  say(f, "arrived");
  trim(f, to, rp, 600);
  if (Math.abs(el(f).periapsis - rp) > 1500) trim(f, to, rp, 600);
  if (orbit === "loop") {
    const apo = Math.min(f.body.soi * 0.5, rp * 25);
    const u = peBurn(f, (r) =>
      Math.sqrt(2 * f.body.mu * (1 / r - 1 / (r + apo))),
    );
    say(f, `in a looping orbit: ${u.toFixed(0)}`);
  }
  if (orbit === "low") {
    const u = peBurn(f, circ(f));
    say(f, `in low orbit: ${u.toFixed(0)}`);
  }
  return a0 - left(f);
}

export function raise(f: Flight, h: number) {
  const r2 = f.body.radius + h;
  const mu = f.body.mu;
  const s = propagate(f.r, f.v, 120, mu);
  const r1 = len(s.r);
  let u = burn(
    f,
    f.t + 120,
    scale(norm(s.v), Math.sqrt(2 * mu * (1 / r1 - 1 / (r1 + r2))) - len(s.v)),
  );
  const { toAp } = timeToPeAp(f.r, f.v, mu);
  const a = propagate(f.r, f.v, toAp, mu);
  u += burn(
    f,
    f.t + toAp,
    scale(norm(a.v), Math.sqrt(mu / len(a.r)) - len(a.v)),
  );
  say(f, `up to ${h / 1000} km: ${u.toFixed(0)}`);
  return u;
}

export function openAll(f: Flight) {
  f.def.parts.forEach((p, i) => {
    if (p.def.startsWith("solar")) f.moduleAct(i, "deploy", "open", true);
  });
}
