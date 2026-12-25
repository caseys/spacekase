// @ts-nocheck: a tool to measure with, not part of the game
/**
 * What Mission Control says on the way up, and when: the real Voice with the real clips' lengths, on the flight's clock.
 * SHIP: ships' names, or all. T: how long, s. PILOT: told (does as told, and nothing before), deaf (straight up), west,
 * level (flies along low down), back (west, and to orbit once it is called a joyride), leak (told, and loses fuel at 20 km), cut (throttle shut at 5 km). FULL=1: every line said. "Sparrow*0.5/0.4" is one with the
 * first stage's engines at half thrust and the rest at 0.4. node test/fly/run.mjs radio
 */
import fs from "node:fs";
import { EXAMPLES } from "/src/vessel/stock";
import { dispatchSimEvents } from "/src/sim/events";
import { Flight } from "/src/sim/flight";
import { surfaceVelocity, TELLUS } from "/src/sim/bodies";
import { poleOf } from "/src/sim/pole";
import { timeToPeAp } from "/src/sim/kepler";
import { compile, phases } from "/src/vessel/craft";
import { add, cross, dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { autoStage, el, lastIgn, left, set } from "./ap";

let audio, voice, orbitCall, climbStages;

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
  ({ climbStages } = await import("/src/audio/ascent"));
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
    if (craft) await fly(craft, n, limits?.split("/").map(Number));
  }
  globalThis.setTimeout = real;
}

async function fly(craft, name, limits) {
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
  let went = false;
  let end = "time is up";
  const about = `${name} (${twr.toFixed(2)}, ${left(f).toFixed(0)} m/s)`;
  for (let i = 0; i < (Number(process.env.T) || 240) / DT; i++) {
    clock += DT;
    if (!went && clock - t0 > 16) {
      went = true;
      f.stageNext();
    }
    if (went && f.mode === "flight") autoStage(f, last);
    const up = norm(f.r);
    const vs = sub(f.v, surfaceVelocity(B, f.r));
    const east = norm(cross(poleOf(B), up));
    const since = (re) =>
      clock - (heard.findLast((h) => re.test(h.id))?.t ?? -Infinity);
    const path = Math.acos(
      Math.max(-1, Math.min(1, dot(norm(len(vs) > 1 ? vs : up), up))),
    );
    const call = heard.find((h) => /^turn_(\d|late)/.test(h.id));
    if (call) told ??= { t: call.t, v: len(vs), h: f.altitude, id: call.id };
    if (call && ["told", "leak"].includes(pilot)) {
      // A pilot who takes a second to act on it, tips at 5 deg/s, and lets the path follow.
      const want = ((Number(call.id.split("_")[1]) || 20) * Math.PI) / 180;
      tip = Math.min(want, Math.max(0, clock - call.t - 2.5) * 0.09);
      if (tip >= want && path > 0.85 * want) pro = true;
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
    const dir = add(scale(up, Math.cos(nose0)), scale(east, Math.sin(nose0)));
    const open = went && !cut && !(pilot === "cut" && f.altitude > 5000);
    const E = el(f);
    set(f, { sas: "maneuver", targetDir: norm(dir), throttle: open ? 1 : 0 });
    f.tick(DT);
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
      sasPrograde: pro,
      sasRetro: false,
      throttle: open ? 1 : 0,
      east: dot(nose, east),
      vEast: dot(vs, east),
      climb: climbStages(def, phases(def, f.stageIdx, f.prop)),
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
    if (since(/^ap_ok/) > 2 && since(/^ap_ok/) < Infinity && !cut) {
      cut = true;
      const need =
        Math.sqrt(B.mu / E.apoapsis) * (1 - Math.sqrt(Math.max(0, 1 - E.e)));
      end = `cut at ${(f.altitude / 1000).toFixed(0)} km as told, ${(left(f) - need).toFixed(0)} m/s to spare for the orbit`;
      if (!process.env.FULL) break;
    }
    if (f.mode === "destroyed") {
      end = f.message;
      break;
    }
  }
  console.log(
    `${about}: ${told ? `${told.id} at T+${(told.t - t0 - 16).toFixed(1)}, ${told.v.toFixed(0)} m/s, ${told.h.toFixed(0)} m` : "not called"} | ${heard
      .filter((h) =>
        /^(turn|joy|orbit_short|not_yet|pitch|stage_soon)/.test(h.id),
      )
      .map((h) => `${h.id}@${(h.t - t0 - 16).toFixed(0)}`)
      .join(" ")} | ${end}`,
  );
}
