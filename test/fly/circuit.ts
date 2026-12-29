// @ts-nocheck: a tool to measure with, not part of the game
/**
 * Every ready-made plane once round and down again on the strip at home, on Standard, through the real sim, flown by the pilot of
 * pilot.mjs with keys as a person has them. node test/fly/run.mjs circuit   (ONLY=Gull,Swift STYLE=careful,late FIELD=m beside the
 * strip KIND=gravel|airstrip|runway N=1 V=1: a line a second)
 */
import { Flight } from "/src/sim/flight";
import { surfaceVelocity, useLevel } from "/src/sim/bodies";
import { atBody } from "/src/sim/axis";
import { compile } from "/src/vessel/craft";
import { aboutStock, stockFor } from "/src/vessel/stock";
import { planeFacts } from "/src/vessel/plane";
import { HOME, setSites, fromStrip, wayIn } from "/src/terrain/sites";
import { dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { Pilot as Voice, wingView } from "/src/audio/pilot";
import { northHere } from "/src/sim/north";
import { cross } from "/src/sim/vec";
import { set } from "./ap";
import { agl } from "./mis";
import { BEAT, Pilot, STYLES } from "./pilot.mjs";

/** Those of one's own world, and those of the club where progress is earned. */
export const ALL = [
  ...stockFor(false),
  ...stockFor(true).filter((s) => s.only === "earned"),
];
/** What eyes see of a ship at r, q: its place by the strip, m past its near end and right of its middle, whether that is on it, and its bank, deg. */
export function eyes(B, t, r, q) {
  const up = norm(r);
  const north = norm(northHere(up));
  const strip = fromStrip(
    B.id,
    norm(atBody(B, t, r)),
    B.radius,
    atBody(B, t, north),
  );
  return {
    along: strip ? strip.along + strip.half : NaN,
    right: strip?.right ?? NaN,
    half: strip?.half ?? NaN,
    on:
      !!strip &&
      Math.abs(strip.along) <= strip.half &&
      Math.abs(strip.right) <= strip.wide,
    bank:
      Math.atan2(
        dot(qRotate(q, [1, 0, 0]), up),
        -dot(qRotate(q, [0, 0, 1]), up),
      ) /
      (Math.PI / 180),
  };
}
/** Flown from the club's grass strip. */
export const club = (name) =>
  ALL.find((s) => s.craft.name === name).only === "earned";
/** Where it is against the strip, the way it goes (app/landed.ts, runwayNow). */
function byStrip(f) {
  const B = f.body;
  const up = norm(f.r);
  const over = sub(f.v, surfaceVelocity(B, f.r));
  return fromStrip(
    B.id,
    norm(atBody(B, f.t, f.r)),
    B.radius,
    atBody(B, f.t, sub(over, scale(up, dot(over, up)))),
  );
}
/** The panel's "Runway", rounded as it is there (app/landed.ts, wayHome). */
export function wayNow(f) {
  if (f.contact.touching) return null;
  const B = f.body;
  const over = sub(f.v, surfaceVelocity(B, f.r));
  const v = byStrip(f);
  const w = wayIn(v, len(f.r) - B.radius - v.ground, len(over));
  return { ...w, turn: w.turn === null ? null : Math.round(w.turn) };
}
/** What it says of itself: how fast to lift the nose, and to come in. */
export function figures(about) {
  const n = (re) => +(re.exec(about)?.[1] ?? NaN);
  return {
    lift: n(/nose at about (\d+) m\/s/),
    land: n(/Come in at about (\d+) m\/s/),
    gentle: /turn gently/.test(about),
    glides: /winch/.test(about),
  };
}
export function circuit(name, style, opt = {}) {
  const { kind = "runway", field = 0, log = false } = opt;
  setSites([
    { ...HOME, built: [{ id: "strip0", kind, n: 0, e: -160, turn: 0 }] },
  ]);
  const s0 = ALL.find((x) => x.craft.name === name);
  const c = compile(s0.craft);
  const plane = figures(aboutStock(s0));
  plane.brakes = s0.craft.parts.some((q) => q.part === "airbrake");
  const f = new Flight(c);
  f.reset("pad", opt.t ?? 0, HOME.id, undefined, +(process.env.FILL ?? 1)); // (FILL: how full its tanks are)
  const p = new Pilot(plane, STYLES[style], {
    field,
    long: { grass: 400, gravel: 600, airstrip: 1200, runway: 2000 }[kind],
    ...opt.pilot,
  });
  const c0 = { throttle: 0, sas: "stability" };
  const crew = f.crew.aboard.length;
  const said = [];
  let last = "";
  let touch = null;
  let stress = 0; // of what the airframe takes, the most there was
  let gearDown = f.gearParts.length ? f.gear : null;
  let stands = 0; // m: the screen counts from its wheels
  let ahead = 0; // the heading it stood at, as the strip lies
  // The instructor's own ears and words for "You're long" (audio/pilot.ts): heard for as long as the hands' pilot minds it.
  const voice = new Voice();
  const wings = wingView(c, f.snapshot(), true);
  let long = -99;
  const hears = () => {
    const up = norm(f.r);
    const over = sub(f.v, surfaceVelocity(f.body, f.r));
    const down = -dot(over, up);
    const says = voice.runsOut(
      {
        landed: f.grounded,
        height: agl(f),
        drift: len(sub(over, scale(up, -down))),
        vDown: down,
        throttle: c0.throttle,
        runway: byStrip(f),
        wings,
      },
      wings,
    );
    if (says === "wing_long") long = f.t;
    return f.t - long < 4;
  };
  /** The panel's "Land at" (ui/navCluster.ts, landingAsks). */
  const landAt = (v, vs, up) => {
    const land = f.snapshot().plane?.land;
    return land && up < 300 && vs < 2 && v < 2 * land.speed
      ? land.speed
      : undefined;
  };
  const at = () => {
    const B = f.body;
    const up = norm(f.r);
    const over = sub(f.v, surfaceVelocity(B, f.r));
    const vs = dot(over, up);
    const nose = qRotate(f.q, [0, 1, 0]);
    const north = norm(northHere(up));
    const east = cross(north, up);
    const { along, right, on, bank } = eyes(B, f.t, f.r, f.q);
    return {
      t: f.t,
      v: len(over),
      vs,
      up: agl(f) - stands,
      hdg:
        ((Math.atan2(dot(nose, east), dot(nose, north)) / (Math.PI / 180) -
          ahead +
          540) %
          360) -
        180,
      bank,
      pit: Math.asin(dot(nose, up)) / (Math.PI / 180),
      land: landAt(len(over), vs, agl(f) - stands),
      rolls: f.contact.touching,
      gear: gearDown,
      thr: c0.throttle,
      way: wayNow(f),
      along,
      right,
      on,
    };
  };
  ahead = at().hdg;
  stands = at().up;
  let told = -9;
  for (let i = 0; i < 4 * 60 * 25; i++) {
    const o = { ...at(), long: hears() };
    const { hold, press } = p.look(o);
    if (log && o.t - told >= 1) {
      told = o.t;
      console.log(
        `${p.phase.padEnd(7)} t${o.t.toFixed(0).padStart(4)} v${o.v.toFixed(1)} vs${o.vs.toFixed(1)} up${o.up.toFixed(1)} hdg${o.hdg.toFixed(0)} pit${o.pit.toFixed(0)} bank${p.bank.toFixed(0)} thr${o.thr.toFixed(2)} along${o.along.toFixed(0)} right${o.right.toFixed(0)} ${o.rolls ? "ROLLS" : ""} ${JSON.stringify(o.way)} ${JSON.stringify(hold)} ${press.join()}`,
      );
    }
    for (const k of press) {
      if (k === "Space") f.stageNext();
      if (k === "KeyZ") c0.throttle = 1;
      if (k === "KeyX") c0.throttle = 0;
      if (k === "KeyG") {
        f.wheels.toggleGear();
        gearDown = f.gear;
      }
    }
    if (o.rolls && f.wheels.rolling && c0.sas === "stability") c0.sas = "plane";
    const n = Math.round(BEAT * 60);
    for (let k = 0; k < n; k++) {
      const h = (x) => ((hold[x] ?? 0) * 60 > k ? 1 : 0);
      c0.throttle = Math.max(
        0,
        Math.min(
          1,
          c0.throttle + ((h("ShiftLeft") - h("ControlLeft")) * 0.8) / 60,
        ),
      );
      const air = !f.contact.touching;
      set(f, {
        ...c0,
        pitch: h("KeyW") - h("KeyS"),
        yaw: h("KeyA") - h("KeyD"),
        brake: !!h("KeyB"),
      });
      const v0 = air ? at() : null;
      f.tick(1 / 60);
      stress = Math.max(stress, f.stress);
      if (
        air &&
        f.contact.touching &&
        p.phase !== "lift" &&
        p.phase !== "roll" &&
        p.phase !== "cable" &&
        p.phase !== "start"
      ) {
        touch ??= {
          v: v0.v,
          sink: -v0.vs,
          along: v0.along,
          right: v0.right - field,
          on: v0.on,
        };
        touch.sink = Math.max(touch.sink, -v0.vs);
      }
      if (f.message && f.message !== last)
        said.push(`${o.t.toFixed(0)}: ${(last = f.message)}`);
    }
    if (
      p.phase === "stopped" ||
      f.mode === "destroyed" ||
      (f.mode === "landed" && touch)
    )
      break;
  }
  const o = at();
  const whole =
    f.lost.size + f.broken.size === 0 &&
    !f.wheels.driving.flat.size &&
    f.strength === 1;
  const alive = f.mode !== "destroyed" && f.crew.aboard.length === crew;
  // Down and at rest on the strip; or, meant for a field, beside it.
  const there = !!touch && touch.on === !field && o.on === !field;
  return {
    name,
    style,
    ok: p.phase === "stopped" && there && whole && alive && o.v < 1,
    phase: p.phase,
    rounds: p.rounds,
    stress,
    t: o.t,
    touch,
    stop: { along: o.along, right: o.right - field, on: o.on },
    strength: f.strength,
    lost: f.lost.size,
    broken: f.broken.size,
    flat: f.wheels.driving.flat.size,
    log: p.log,
    said,
  };
}
export function main() {
  useLevel(process.env.LEVEL ?? "standard");
  const planes = ALL.filter((s) => planeFacts(compile(s.craft))?.wheels).map(
    (s) => s.craft.name,
  );
  const only = process.env.ONLY?.split(",") ?? planes;
  const styles = process.env.STYLE?.split(",") ?? Object.keys(STYLES);
  for (const name of only)
    for (const style of styles) {
      const r = circuit(name, style, {
        log: !!process.env.V,
        kind: process.env.KIND ?? (club(name) ? "grass" : "runway"),
        field: +(process.env.FIELD ?? 0),
        t: +(process.env.T ?? 0),
      });
      const n = (x) => x?.toFixed(1);
      console.log(
        `${r.ok ? "OK  " : "FAIL"} ${name.padEnd(10)} ${style.padEnd(10)} ${r.phase.padEnd(7)} t${r.t.toFixed(0)} touch v${n(r.touch?.v)} sink${n(r.touch?.sink)} along${n(r.touch?.along)} right${n(r.touch?.right)} stop ${n(r.stop.along)}/${n(r.stop.right)} lost${r.lost} broken${r.broken} flat${r.flat} hull${Math.round(100 * r.strength)}%${r.touch?.on ? "" : " touched off the strip"}${r.stop.on ? "" : " stopped off the strip"} stress${Math.round(100 * r.stress)}%${r.rounds ? ` round again ${r.rounds}` : ""} ${r.ok ? "" : r.said.slice(-3).join(" | ")}`,
      );
    }
}
