// @ts-nocheck: a tool to measure with, not part of the game
/** Takes the sample planes off and flies them level at full throttle: how much ground they need and how fast they go. node test/fly/run.mjs speed   (ONLY=name, THR=0.7, STILL=1 for no gusts)
 *  node test/fly/run.mjs speed card: a line a plane of how it flies, in still air, holds empty (ONLY=name). About a minute. */
import { Flight } from "/src/sim/flight";
import { surfaceVelocity, soundSpeed } from "/src/sim/bodies";
import { atBody } from "/src/sim/axis";
import { compile } from "/src/vessel/craft";
import { EXAMPLES } from "/src/vessel/stock";
import { planeFacts } from "/src/vessel/plane";
import { add, dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { conj } from "/src/sim/turning";
import { density } from "/src/sim/bodies";
import { setAir } from "/src/sim/values";
import { WORLDS } from "/src/sim/bodies";
/** What holds for the air of every body (src/sim/values.ts): a number scales the game's own, a table replaces it. */
const air = (what, is) => WORLDS.forEach((b) => setAir(b.id, what, is));
import { set } from "./ap";
import { agl } from "./mis";
export function speed(craft, thr = 1, secs = 400) {
  const c = compile(craft);
  const pf = planeFacts(c);
  const f = new Flight(c);
  f.reset("pad", 5000);
  f.stageNext();
  if (process.env.ROUND)
    // a hull that minds no angle
    for (const s of f.def.side) Object.assign(s, { nose: undefined, long: 0 });
  const at = () => atBody(f.body, f.t, f.r);
  const p0 = at();
  const full = f.prop.reduce((a, b) => a + b, 0);
  const res: any = {
    name: craft.name,
    kg: Math.round(f.mass),
    stall: +pf.stall.toFixed(0),
    warn: pf.warn,
    m: f.message,
  };
  let up = false;
  let most = 0;
  for (let i = 0; i < 60 * secs && f.mode !== "destroyed"; i++) {
    const vs = sub(f.v, surfaceVelocity(f.body, f.r));
    const v = len(vs);
    const h = agl(f);
    if (!up && h > 4) {
      up = true;
      res.off = {
        m: Math.round(len(sub(at(), p0))),
        v: Math.round(v),
        s: Math.round(i / 60),
      };
    }
    if (i === 60 * 60) res.at60 = Math.round(v);
    set(f, {
      throttle: thr,
      sas: "plane",
      pitch:
        v > 1.2 * pf.stall && (!up || h < 250)
          ? -1
          : up
            ? Math.max(
                -1,
                Math.min(1, 0.05 * (dot(vs, norm(f.r)) - 0.05 * (300 - h))),
              )
            : 0,
    });
    f.tick(1 / 60);
    if (up) most = Math.max(most, v);
    if (i === 60 * secs - 1) {
      res.end = {
        v: Math.round(v),
        mach: +(v / soundSpeed(f.body)).toFixed(2),
        h: Math.round(h),
        climb: +dot(vs, norm(f.r)).toFixed(1),
      };
    }
  }
  res.most = Math.round(most);
  res.left = +(f.prop.reduce((a, b) => a + b, 0) / full).toFixed(2);
  res.mode = f.mode;
  res.said = f.message;
  return res;
}
const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
const planes = () =>
  EXAMPLES.filter(
    (c) =>
      c.parts.some((p) => p.part.startsWith("wing.")) &&
      (!process.env.ONLY || c.name.includes(process.env.ONLY)),
  );
/** A plane on the pad, or h m above it at V along its nose, level and lit, its gear folding away unless it stays down. */
function mk(craft, h, V, down = false) {
  const c = compile(craft);
  const f = new Flight(c);
  f.reset("pad", 5000);
  if (h !== undefined) {
    f.stageNext();
    const up = norm(f.r);
    const nose = qRotate(f.q, [0, 1, 0]);
    f.r = add(f.r, scale(up, h));
    f.v = add(
      surfaceVelocity(f.body, f.r),
      scale(norm(sub(nose, scale(up, dot(nose, up)))), V),
    );
    f.w = [0, 0, 0];
    f.mode = "flight";
    f.meeting.touched = null; // or it is still on the ground, and its gear stays
    if (!down) f.wheels.toggleGear();
  }
  return { f, pf: planeFacts(c) };
}
function look(f) {
  const up = norm(f.r);
  const vs = f.airflow.overAir();
  const u = qRotate(conj(f.q), up);
  return {
    v: len(vs),
    climb: dot(vs, up),
    bank: Math.atan2(u[0], -u[2]) * 57.3,
    nose: qRotate(f.q, [0, 1, 0]),
  };
}
/** Flies it in plane mode for secs: ctl(how it is, s) gives the input, each(how it is, s) sees what came of it; true from it stops. */
function run(f, secs, ctl, each?) {
  for (let i = 0; i < 60 * secs && f.mode !== "destroyed"; i++) {
    set(f, { sas: "plane", ...ctl(look(f), i / 60) });
    f.tick(1 / 60);
    if (each?.(look(f), i / 60)) break;
  }
  return look(f);
}
/** The stick that brings it to a speed and holds it there. */
function atSpeed(vT, throttle) {
  let last = null;
  return (s) => {
    const gain = last === null ? 0 : (s.v - last) * 60;
    last = s.v;
    return { throttle, pitch: clamp(0.04 * (vT - s.v) - 0.1 * gain) };
  };
}
/** The throttle that holds a speed, level. */
function cruise(vT) {
  let thr = 0.5;
  return (s) => {
    thr = clamp(thr + 0.001 * (vT - s.v), 0, 1);
    return { throttle: clamp(thr + 0.05 * (vT - s.v), 0, 1) };
  };
}
const fuel = (f) => f.prop.reduce((a, b) => a + b, 0);
function takeOff(craft) {
  const { f, pf } = mk(craft);
  const p0 = atBody(f.body, f.t, f.r);
  f.stageNext();
  let off = "-";
  run(
    f,
    60,
    (s) => ({ throttle: 1, pitch: s.v > 1.2 * pf.stall ? -1 : 0 }),
    (s) => {
      if (agl(f) <= 4) return false;
      off = `${len(sub(atBody(f.body, f.t, f.r), p0)).toFixed(0)}m@${s.v.toFixed(0)}`;
      return true;
    },
  );
  return off;
}
/** The best glide there is, as glide ratio@speed. */
function glide(craft, stall) {
  let best = [0, 0];
  for (const k of [1, 1.2, 1.35, 1.5, 1.8]) {
    const { f } = mk(craft, 2000, k * stall);
    let v = 0;
    let down = 0;
    run(f, 45, atSpeed(k * stall, 0), (s, t) => {
      if (t > 30) {
        v += s.v;
        down -= s.climb;
      }
    });
    if (v / down > best[0]) best = [v / down, v / (15 * 60)];
  }
  return `${best[0].toFixed(1)}@${best[1].toFixed(0)}`;
}
/** The best climb, m/s. */
function climb(craft, stall) {
  let best = 0;
  for (const k of [1.3, 1.6, 2, 2.6, 3.4]) {
    const { f } = mk(craft, 300, k * stall);
    let n = 0;
    let up = 0;
    run(f, 45, atSpeed(k * stall, 1), (s, t) => {
      if (t > 25) {
        n++;
        up += s.climb;
      }
    });
    if (n) best = Math.max(best, up / n);
  }
  return best.toFixed(1);
}
/** Full throttle and level: the speed and Mach it comes to. */
function flatOut(craft, stall, h, gearUp, burner = false) {
  const { f } = mk(
    craft,
    h,
    2.4 * stall * Math.sqrt(density(WORLDS[0], 0) / density(WORLDS[0], h)),
    !gearUp,
  );
  if (burner) for (const e of f.engines.engs) f.engines.setMode(e.part, 1);
  const s = run(f, 150, () => ({ throttle: 1 }));
  return { v: s.v.toFixed(0), mach: f.airflow.mach.toFixed(2) };
}
/** How far and how long its tanks or battery last, level at 1.4 times the stall (1.8 where it can't hold that). */
function range(craft, stall, h) {
  for (const k of [1.4, 1.8]) {
    const vT =
      k * stall * Math.sqrt(density(WORLDS[0], 0) / density(WORLDS[0], h));
    const { f } = mk(craft, h, vT);
    const full = fuel(f);
    const charge = f.power.charge ?? 0;
    let from = null;
    const s = run(f, 60, cruise(vT), (s, t) => {
      if (t > 40) from ??= { t: f.t, fuel: fuel(f), e: f.power.charge ?? 0 };
    });
    if (Math.abs(s.climb) > 0.5) continue;
    const dt = f.t - from.t;
    const flow = (from.fuel - fuel(f)) / dt;
    const watts = (from.e - (f.power.charge ?? 0)) / dt;
    const secs = flow > 0 ? full / flow : watts > 0 ? charge / watts : NaN;
    return `${((secs * s.v) / 1000).toFixed(0)}km/${(secs / 3600).toFixed(1)}h`;
  }
  return "-";
}
/** The slowest it flies, level and idle with the stick held right back: its speed up there, and times the builder's stall (which is at sea level) for the push of the air. */
function slowest(craft, stall) {
  const { f } = mk(craft, 2000, 1.3 * stall);
  const v = run(f, 40, () => ({ throttle: 0, pitch: -1 })).v;
  const thin = Math.sqrt(f.breathing.air() / density(WORLDS[0], 0));
  return { v, times: (v * thin) / stall };
}
/** Seconds to 45° of bank, at k times the stall. */
function bankTime(craft, stall, k, throttle) {
  const { f } = mk(craft, 1000, k * stall);
  run(f, throttle ? 8 : 2, () => ({ throttle })); // without an engine it soon slows
  let at = null;
  run(
    f,
    8,
    () => ({ throttle, yaw: 1 }),
    (s, t) => Math.abs(s.bank) >= 45 && (at = t) >= 0,
  );
  return at === null ? "-" : at.toFixed(1);
}
/** The hardest turn it holds: flat out, or at the speed given. */
function turn(craft, stall, held?) {
  const { f } = mk(craft, 600, held ?? 2 * stall);
  const power = held ? cruise(held) : () => ({ throttle: 1 });
  run(f, 30, power);
  const h0 = f.altitude;
  let last = null;
  let turned = 0;
  let n = 0;
  const s = run(
    f,
    45,
    (s, t) => ({ ...power(s), yaw: t < 4 ? 1 : 0 }),
    (s, t) => {
      if (t <= 25) return;
      if (last) {
        turned += Math.acos(Math.min(1, dot(last, s.nose)));
        n++;
      }
      last = s.nose;
    },
  );
  return `${((turned * 57.3 * 60) / n).toFixed(1)}/s ${Math.abs(s.bank).toFixed(0)}deg @${s.v.toFixed(0)} dh${(f.altitude - h0).toFixed(0)}`;
}
/** Idle on to the ground at a sink of m/s with no flare: what came of it. */
function touchdown(craft, stall, sink) {
  const { f } = mk(craft, sink * 8 + 1.5, 1.45 * stall, true);
  let hit = null;
  let was = false;
  let hop = 0;
  run(
    f,
    40,
    (s) => ({
      throttle: 0,
      brake: !!hit,
      pitch: hit ? 0 : clamp(0.25 * (s.climb + sink)),
    }),
    (s) => {
      const on = f.contact.touching;
      if (on && !was) hit ??= { sink: -s.climb };
      was = on;
      if (hit && !on) hop = Math.max(hop, agl(f));
      return hit && s.v < 1;
    },
  );
  const bad =
    f.mode === "destroyed"
      ? "destroyed"
      : f.lost.size
        ? `lost ${f.lost.size}`
        : "ok";
  return `${sink}:${hit ? hit.sink.toFixed(1) : "-"} ${bad}${hop > 0.3 ? ` hop ${hop.toFixed(1)}` : ""}`;
}
export function card() {
  air("turbulence", 0);
  for (const c of planes()) {
    const { f, pf } = mk(c);
    const stall = pf.stall;
    const engine = !c.name.includes("Finch");
    const jet = /Kestrel|Peregrine|Albatross|Swallow/.test(c.name);
    const slow = slowest(c, stall);
    const out = [
      c.name.padEnd(10),
      `${f.mass.toFixed(0)}kg`,
      `stall ${stall.toFixed(0)}`,
      `slowest ${slow.v.toFixed(0)} (${slow.times.toFixed(2)}x)`,
      `bank45 ${bankTime(c, stall, 1.45, engine ? 0.6 : 0)}/${bankTime(c, stall, 2.5, engine ? 0.6 : 0)}s`,
      `glide ${glide(c, stall)}`,
    ];
    if (engine) {
      const low = flatOut(c, stall, 300, true);
      out.push(
        `off ${takeOff(c)}`,
        `climb ${climb(c, stall)}`,
        `flat ${low.v}`,
        `gear-out ${flatOut(c, stall, 300, false).v}`,
        `turn ${turn(c, stall)}`,
        `turn<=200 ${turn(c, stall, Math.min(200, +low.v - 1))}`,
        `range ${range(c, stall, 300)}${jet ? ` ${range(c, stall, 11000)}` : ""}`,
      );
      if (jet) {
        const high = flatOut(c, stall, 11000, true);
        out.push(`11km ${high.v} M${high.mach}`);
      }
      if (c.name === "Peregrine") {
        const a = flatOut(c, stall, 300, true, true);
        const b = flatOut(c, stall, 11000, true, true);
        out.push(`burner ${a.v} M${b.mach}@11km`);
      }
    } else out.push(`turn ${turn(c, stall, 1.5 * stall)}`);
    out.push(`down ${[2, 4, 6].map((s) => touchdown(c, stall, s)).join(", ")}`);
    console.log(out.join(" | "));
  }
}
export async function main() {
  if (process.argv[3] === "card") return card();
  if (process.env.STILL) {
    air("turbulence", 0);
  }
  await facts();
  for (const c of EXAMPLES) {
    if (!c.parts.some((p) => p.part.startsWith("wing."))) continue;
    if (process.env.ONLY && !c.name.includes(process.env.ONLY)) continue;
    console.log(JSON.stringify(speed(c, +(process.env.THR ?? 1))));
  }
}
export async function facts() {
  for (const c of EXAMPLES) {
    const pf = planeFacts(compile(c));
    if (pf) {
      console.log(
        c.name,
        "full y",
        pf.full[1].toFixed(2),
        "dry y",
        pf.dry[1].toFixed(2),
        "lift y",
        pf.lift[1].toFixed(2),
        "stall",
        pf.stall.toFixed(0),
        pf.stallDry.toFixed(0),
        pf.loose,
        pf.warn,
      );
    }
  }
}
