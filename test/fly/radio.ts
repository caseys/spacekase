// @ts-nocheck: a tool to measure with, not part of the game
/**
 * What Mission Control says on the way up, and when: the real Voice with the real clips' lengths, on the flight's clock.
 * SHIP: ships' names, or all. T: how long, s. PILOT: told (does as told, and nothing before), deaf (straight up), west,
 * level (flies along low down), hard (leans much too far), late (turns at 6 km), back (west, and to orbit once it is called a joyride), leak (told, and loses fuel at 20 km), cut (throttle shut at 5 km),
 * crowd (N people, 20 or so many, each doing what is said in a way of their own: too far, too little, late, slow to stage). SLOW: s it takes to stage. LATE: s more a crowd takes to light the burn at the top. FULL=1: every line said. "Sparrow*0.5/0.4" is one with the
 * first stage's engines at half thrust and the rest at 0.4. node test/fly/run.mjs radio
 */
import fs from "node:fs";
import { EXAMPLES } from "/src/vessel/stock";
import { dispatchSimEvents } from "/src/sim/events";
import { Flight } from "/src/sim/flight";
import { surfaceVelocity, TELLUS } from "/src/sim/bodies";
import { climbTilt, riseOf } from "/src/sim/climb";
import { poleOf } from "/src/sim/pole";
import { timeToPeAp } from "/src/sim/kepler";
import { compile, phases } from "/src/vessel/craft";
import { add, cross, dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { autoStage, el, lastIgn, left, set } from "./ap";

let audio, voice, orbitCall, climbStages, carriesEmpty, wayHome;

/** A page where anything can be asked for and nothing happens. */
function page() {
  const any = () =>
    new Proxy(function () {}, {
      get: (t, k) =>
        k === Symbol.toPrimitive
          ? () => ""
          : k === Symbol.iterator
            ? [][Symbol.iterator].bind([])
            : k === "contains"
              ? () => false
              : k === "then"
                ? undefined
                : k === "length"
                  ? 0
                  : any(),
      set: () => true,
      apply: () => any(),
      construct: () => any(),
    });
  globalThis.document = any();
  for (const k of [
    "HTMLElement",
    "Element",
    "Image",
    "Audio",
    "ResizeObserver",
    "MutationObserver",
  ])
    globalThis[k] ??= class {};
  globalThis.requestAnimationFrame ??= () => 0;
}

globalThis.__ASSET_HASHES__ = {};
const DT = 1 / 60;
let clock = 0;
let timers: { at: number; fn: () => void }[] = [];
let heard: { t: number; id: string }[] = [];

/** Stands in for the browser's sound: a clip lasts as long as its file, and nothing is heard. */
function deaf() {
  const node = () => ({
    gain: { value: 1 },
    connect: (x) => x,
    start() {},
    stop() {},
  });
  const ctx = {
    get currentTime() {
      return clock;
    },
    createBufferSource: node,
    createGain: node,
    decodeAudioData: async (b) => ({ duration: b.byteLength / 12_000 }),
  };
  Object.defineProperty(audio, "ready", { get: () => true });
  Object.defineProperty(audio, "singing", { get: () => false });
  audio.ctx = ctx as any;
  audio.settings.voice = true;
  audio.duckSong = () => {};
  audio.onUnlock = (fn) => fn();
  globalThis.fetch = (async (u) => {
    const b = fs.readFileSync(
      "public" + String(u).replace(/^.*?(?=\/voice\/)/, ""),
    );
    return {
      ok: true,
      json: async () => JSON.parse(b.toString()),
      arrayBuffer: async () => new Uint8Array(b).buffer,
    };
  }) as any;
  const start = voice.start.bind(voice);
  voice.start = (id) => {
    heard.push({ t: clock, id: voice.take(id).id });
    start(id);
  };
}

export async function main() {
  page();
  ({ audio } = await import("/src/audio/engine"));
  ({ voice, orbitCall } = await import("/src/audio/voice"));
  ({ wayHome } = await import("/src/audio/landing"));
  ({ carriesEmpty } = await import("/src/audio/ascent"));
  ({ climbStages } = await import("/src/sim/climb"));
  const real = globalThis.setTimeout;
  deaf();
  voice.init();
  await new Promise((r) => real(r, 1500));
  if (process.env.DEBUG)
    console.log(
      "clips",
      voice.clips.size,
      Object.keys(voice.index).length,
      voice.loaded,
      audio.ready,
    );
  globalThis.setTimeout = ((fn, ms) =>
    timers.push({ at: clock + ms / 1000, fn })) as any;
  const names = (
    process.env.SHIP ?? "Sparrow,Pathfinder I,Pathfinder II,Kestrel"
  ).split(",");
  for (const n of names[0] === "all" ? EXAMPLES.map((c) => c.name) : names) {
    const [name, limits] = n.split("*");
    const craft = EXAMPLES.find((c) => c.name === name);
    if (!craft) continue;
    const at = limits?.split("/").map(Number);
    if (process.env.PILOT !== "crowd") {
      await fly(craft, n, at);
      continue;
    }
    const many = Number(process.env.N) || 20;
    const ends = [];
    for (let i = 0; i < many; i++)
      ends.push(await fly(craft, n, at, person(i)));
    const spare = ends
      .filter((e) => e.left !== null)
      .map((e) => e.left)
      .sort((a, b) => a - b);
    console.log(
      `${n}: ${spare.length} of ${many} to orbit, left ${spare[0]?.toFixed(0)} at the least, ${spare[spare.length >> 1]?.toFixed(0)} in the middle, most side load ${(100 * Math.max(...ends.map((e) => e.load))).toFixed(0)}%`,
    );
  }
  globalThis.setTimeout = real;
}

/** Somebody who does as told, more or less: tip: how far of what was asked, until told that it is off; wait: s until it is done; stage: s until a dry stage is let go. */
function person(i) {
  const at = (k) => (Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453) % 1;
  const u = (k, a, b) => a + (b - a) * Math.abs(at(k));
  return { tip: u(1, 0.4, 2.4), wait: u(2, 0.5, 9), stage: u(3, 0.5, 10) };
}

async function fly(craft, name, limits, who = null) {
  heard = [];
  timers = [];
  const def = compile(craft);
  if (limits) {
    const first = Math.min(
      ...def.engines.map((e) => e.stage).filter((k) => k >= 0),
    );
    for (const e of def.engines)
      e.limit = (e.limit ?? 1) * (limits[e.stage === first ? 0 : 1] ?? 1);
  }
  const pilot = process.env.PILOT ?? "told";
  const f = new Flight(def);
  f.reset("pad", 0);
  const B = f.body;
  const last = lastIgn(f);
  const full = f.prop.reduce((a, b) => a + b, 0);
  const twr = phases(def, 0, f.prop).find((p) => p.F > 0)?.twrSL ?? 0;
  if (twr < 1) return;
  const t0 = clock;
  let was = null;
  let turn = 0;
  let told = null;
  let tip = 0;
  let pro = false;
  let cut = false;
  let leaked = false;
  /** SLOW: s the pilot takes to stage once the engines are dry. */
  const SLOW = who?.stage ?? (Number(process.env.SLOW) || 0);
  /** What `who` is doing: the angle held or gone to (rad from vertical), or null: SAS on prograde. */
  let held = 0;
  /** Told to lean, they go by the mark on the ball: that much of its angle. null: not yet. */
  let marked = null;
  let nose1 = 0;
  let obeyed = 0;
  let shut = false;
  let drops = false;
  let wait = 0;
  let went = false;
  let went2 = false;
  let end = "time is up";
  let load = 0;
  let round = null;
  const about = `${name} (${twr.toFixed(2)}, ${left(f).toFixed(0)} m/s)`;
  for (let i = 0; i < (Number(process.env.T) || 240) / DT; i++) {
    clock += DT;
    if (!went && clock - t0 > 16) {
      went = true;
      f.stageNext();
    }
    const since = (re) =>
      clock - (heard.findLast((h) => re.test(h.id))?.t ?? -Infinity);
    // (on rails too, at the top with a dry stage: a pilot told to stage does)
    if (went && (f.mode === "flight" || since(/^burn(out|_now)/) < 30)) {
      const k = f.stageIdx;
      const dead = !f.thrusting && f.altitude > 1000;
      wait = dead ? wait + DT : 0;
      // (somebody new carries empty side tanks along until told of them)
      const carries = who && carriesEmpty(def, f.stageIdx, f.prop) && !drops;
      if (!carries && (!SLOW || !dead || wait > SLOW)) autoStage(f, last);
      if (f.stageIdx !== k) wait = 0;
    }
    const up = norm(f.r);
    const vs = sub(f.v, surfaceVelocity(B, f.r));
    const east = norm(cross(poleOf(B), up));
    const path = Math.acos(
      Math.max(-1, Math.min(1, dot(norm(len(vs) > 1 ? vs : up), up))),
    );
    const belongs = (climbTilt(B, riseOf(B, f.r, f.v)) * Math.PI) / 180;
    const call = heard.find((h) => /^(lean_45|turn_late)/.test(h.id));
    if (call) told ??= { t: call.t, v: len(vs), h: f.altitude, id: call.id };
    if (pilot === "hard" && call) tip = Math.min(1.05, (clock - call.t) * 0.09);
    if (pilot === "late" && f.altitude > 6000)
      tip = Math.min(0.75, tip + DT * 0.05);
    if (["hard", "late"].includes(pilot) && tip > 0.2 && path > 0.85 * tip)
      pro = true;
    if (call && ["told", "leak"].includes(pilot)) {
      // A pilot who takes a moment to act on it, turns at 5 deg/s, and stays on the mark.
      if (clock - call.t > 2.5)
        tip += Math.max(-0.09 * DT, Math.min(0.09 * DT, belongs - tip));
    }
    const lean =
      since(/^turn_more/) < 15 ? 0.14 : since(/^turn_flat/) < 15 ? -0.14 : 0;
    const flying = f.altitude > 3000;
    let nose0 = pro ? path + lean : tip;
    if (pilot === "back" && since(/^joy_\d/) < 1e6) nose0 = 1;
    if (pilot === "leak" && f.altitude > 20_000 && !leaked) {
      leaked = true;
      f.prop.forEach((p, i) => (f.prop[i] = p * 0.45));
    }
    if (pro && since(/^not_yet/) > 6 && since(/^not_yet/) < 1e6)
      nose0 = Math.min(1.4, path + 0.15 * (since(/^not_yet/) - 6));
    if (
      (pilot === "west" || (pilot === "back" && since(/^joy_\d/) > 1e6)) &&
      flying
    )
      nose0 = -1.2;
    if (pilot === "level" && flying)
      nose0 = 1.4 + Math.max(-0.6, Math.min(0.5, 0.015 * dot(vs, up)));
    // At the top, as told: prograde hold and full throttle from "burn, now" until the call to cut.
    const burning =
      since(/^burn_now/) < Infinity && !(since(/^pe_ok/) < Infinity);
    if (burning) {
      const prograde = norm(sub(f.v, scale(up, dot(f.v, up))));
      nose0 = Math.atan2(dot(prograde, east), 0) - 0;
      cut = false;
    }
    if (who) {
      for (
        ;
        heard[obeyed] &&
        clock - heard[obeyed].t >
          who.wait +
            (/^burn_(now|point|late)/.test(heard[obeyed].id)
              ? Number(process.env.LATE) || 0
              : 0);
        obeyed++
      ) {
        const { id } = heard[obeyed];
        const deg = Math.PI / 180;
        if (id === "lean_45") marked = who.tip;
        else if (/^turn_(late|more|flat)/.test(id)) marked = 1;
        else if (id === "not_yet") held = 82 * deg;
        else if (id === "ap_ok") {
          shut = true;
          held = marked = null;
        } else if (id === "drop_dry") drops = true;
        else if (id === "burn_late") {
          shut = false;
          held = 70 * deg;
        } else if (id === "burn_saved") held = null;
        else if (/^burn_(now|point|plan)$/.test(id)) {
          shut = false;
          held = marked = null;
        }
      }
      const aim = held || (marked === null ? (held ?? path) : belongs * marked);
      const most = 0.09 * DT;
      nose1 += Math.max(-most, Math.min(most, aim - nose1));
      nose0 = nose1;
      cut = shut;
    }
    const dir = add(scale(up, Math.cos(nose0)), scale(east, Math.sin(nose0)));
    const open = went && !cut && !(pilot === "cut" && f.altitude > 5000);
    const E = el(f);
    set(f, { sas: "maneuver", targetDir: norm(dir), throttle: open ? 1 : 0 });
    f.tick(DT);
    load = Math.max(load, f.stress);
    const s = f.snapshot();
    dispatchSimEvents(s.events);
    for (const x of timers.filter((x) => x.at <= clock)) x.fn();
    timers = timers.filter((x) => x.at > clock);
    const nose = qRotate(f.q, [0, 1, 0]);
    const now = was ? Math.acos(Math.min(1, dot(nose, was))) / DT : 0;
    was = nose;
    turn += ((now - turn) * DT) / 0.4;
    const prop = f.prop.reduce((a, b) => a + b, 0);
    voice.update({
      ship: name,
      body: B.id,
      target: null,
      wings: null,
      new: !went,
      stall: 0,
      runway: null,
      legs: false,
      dvLeft: left(f),
      plan: [],
      enough: true,
      crewed: s.crew.aboard.length > 0,
      passSelene: null,
      ends: null,
      late: false,
      lacks: null,
      brakeIn: null,
      pod: false,
      base: true,
      control: true,
      power: true,
      loading: false,
      padSeq: s.pad ? s.pad.seq : null,
      altitude: f.altitude,
      speed: len(vs),
      q: 0.5 * s.density * dot(vs, vs),
      thrusting: s.thrust > 0,
      fuelFrac: prop / full,
      apAlt: E.apoapsis - B.radius,
      peAlt: E.periapsis - B.radius,
      tilt: Math.acos(Math.min(1, dot(nose, up))),
      turn,
      sasPrograde: who ? held === null : pro,
      sasRetro: false,
      throttle: open ? 1 : 0,
      east: dot(nose, east),
      vEast: dot(vs, east),
      climb: climbStages(def, phases(def, f.stageIdx, f.prop)),
      spent: carriesEmpty(def, f.stageIdx, f.prop),
      airTakes: f.airTakes,
      home: wayHome(def, f.stageIdx),
      moment: 0,
      map: false,
      warp: 1,
      height: f.altitude,
      vDown: -dot(vs, up),
      drift: len(sub(vs, scale(up, dot(vs, up)))),
      brake: 0,
      gear: null,
      toBurn: NaN,
      chuteStages: def.chutes.map((c) => c.stage),
      engineStages: def.engines.map((e) => e.stage),
      node: false,
      auto: false,
      chutes: s.chutes,
      toAp: E.e < 1 ? timeToPeAp(f.r, f.v, B.mu).toAp : NaN,
      ...orbitCall(B, f.r, f.v, E, phases(def, f.stageIdx, f.prop)),
      homeBody: B.id === TELLUS.id,
      atmoTop: B.atmosphere?.top ?? 0,
      landed: s.ground,
      rest: f.mode === "landed",
      dt: DT,
    });
    while (heard.length && !heard[heard.length - 1].seen) {
      const h = heard.findLast((x) => !x.seen && (x.seen = true));
      if (process.env.FULL || process.env.PILOT)
        console.log(
          `  T+${(clock - t0 - 16).toFixed(1).padStart(6)}  ${(f.altitude / 1000).toFixed(1).padStart(5)} km ${len(vs).toFixed(0).padStart(5)} m/s  nose ${((Math.acos(Math.min(1, dot(nose, up))) * 180) / Math.PI).toFixed(0).padStart(3)}  ${h.id}`,
        );
    }
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    if (since(/^pe_ok/) < Infinity) {
      round = left(f);
      end = `${end}; in orbit ${((E.periapsis - B.radius) / 1000).toFixed(0)} x ${((E.apoapsis - B.radius) / 1000).toFixed(0)} km with ${left(f).toFixed(0)} m/s left`;
      break;
    }
    if (since(/^ap_ok/) > 2 && since(/^ap_ok/) < Infinity && !went2) {
      went2 = true;
      cut = !who || shut;
      const need =
        Math.sqrt(B.mu / E.apoapsis) * (1 - Math.sqrt(Math.max(0, 1 - E.e)));
      end = `cut at ${(f.altitude / 1000).toFixed(0)} km as told, ${(left(f) - need).toFixed(0)} m/s to spare for the orbit`;
    }
    if (f.mode === "destroyed") {
      end = f.message;
      break;
    }
  }
  console.log(
    `${about}: ${told ? `${told.id} at T+${(told.t - t0 - 16).toFixed(1)}, ${told.v.toFixed(0)} m/s, ${told.h.toFixed(0)} m` : "not called"} | ${heard
      .filter((h) =>
        /^(turn|lean|joy|orbit_short|not_yet|pitch|stage_soon|ap_ok|burn_|pe_ok|coast)/.test(
          h.id,
        ),
      )
      .map((h) => `${h.id}@${(h.t - t0 - 16).toFixed(0)}`)
      .join(
        " ",
      )} | ${end}, side load ${(load * 100).toFixed(0)}%${who ? ` | ${JSON.stringify(who, (_, x) => (typeof x === "number" ? +x.toFixed(1) : x))}` : ""}`,
  );
  return { left: round, end, load };
}
