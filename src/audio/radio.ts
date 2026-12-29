/**
 * The ship's radio: Mission Control comes through it (voice.ts), and so does whatever else is on the air.
 *
 *   VOLUME   the voice's own setting, in four steps.
 *   SQUELCH  0 open: the hiss of an empty channel, and the weakest signal with it; up to 3, only the strongest.
 *   SIGNAL   a needle: how strong what is heard is, with a kick at each pulse.
 *
 * Something on the air is told with `hear(level, every, hz)`, again and again while it is (it goes quiet a few seconds
 * after the last). It pulses every `every` ms, as loud as it is strong, if it is stronger than the squelch lets by.
 */
import { BODIES, TELLUS, bodyPos } from "../sim/bodies";
import { hiss as noise } from "./suit";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { audio, whileCalled, type Point, type Source } from "./engine";

/** How strong a signal has to be to open each squelch setting. */
const OPENS = [0, 0.15, 0.35, 0.6];
const VOLUMES = [0.25, 0.5, 0.75, 1];
const KEY = "spacecase.radio";
/** ms a signal is still heard after it was last told of. */
const STALE = 3000;

let squelch = 1;
try {
  const v = Number(localStorage.getItem(KEY));
  if (localStorage.getItem(KEY) !== null && v >= 0 && v <= 3) squelch = v;
} catch {
  /* (no storage: the usual setting) */
}
let level = 0;
let every = 2000;
let hz = 1000;
let toldAt = -1e9;
let pulseAt = 0;
/** 0..1, down again in a moment: the needle's jump at a pulse. */
let kick = 0;
/** When the cabin's boards last read it: the empty channel hisses only there. */
let readAt = -1e9;

const heard = () =>
  performance.now() - toldAt < STALE && level > OPENS[squelch];
/** (whether Mission Control helps is another matter: a pilot who wants no help still hears what is on the air) */
const on = () => audio.ready && !audio.isPaused;

/** Something on the air: level 0..1, a pulse every `every` ms at `hz`. */
export function hear(at: number, everyMs: number, pitch: number) {
  level = Math.max(0, Math.min(1, at));
  every = everyMs;
  hz = pitch;
  toldAt = performance.now();
}

/** A knob turned (cockpit acts "volume" and "squelch"): true if it was one of the radio's. */
export function turnRadio(act: string): boolean {
  if (act === "volume") {
    const i = VOLUMES.findIndex((v) => v >= audio.settings.voiceVol - 0.01);
    audio.setVolume("voiceVol", VOLUMES[(i + 1) % VOLUMES.length]);
    return true;
  }
  if (act !== "squelch") return false;
  squelch = (squelch + 1) % OPENS.length;
  try {
    localStorage.setItem(KEY, `${squelch}`);
  } catch {
    /* (kept for this visit only) */
  }
  return true;
}

/** For the cabin's boards: the needle and the knobs, 0..1, and the lamp that lights while something is heard. */
export function radioReadings() {
  readAt = performance.now();
  const strong = heard() ? level : 0;
  return {
    num: {
      signal: on() ? Math.min(1, strong * 0.8 + kick * 0.35) : 0,
      volume: audio.settings.voiceVol,
      squelch: squelch / 3,
    },
    lit: { heard: on() && heard() },
  };
}

/** Is home (Tellus) in sight from r round that body at time t: no world in between? Only the body itself can be. */
export function homeInSight(body: number, r: Vec3, t: number): boolean {
  if (body === TELLUS.id || BODIES[body].star) return true;
  const B = BODIES[body];
  const way = norm(sub(bodyPos(TELLUS, t), bodyPos(B, t)));
  const k = -dot(r, way);
  return k < 0 || len(add(r, scale(way, k))) > B.radius;
}

/** Where its speaker is, in the scene, each frame while it is in sight (the cabin's boards); else it is heard from nowhere in particular. */
export function radioAt(p: Point) {
  placed?.move(p);
  placedAt = performance.now();
}

// ---- The sound: a hiss, and pulses through it, from the speaker while it is near, else as the voice is heard ----
let hiss: GainNode | null = null;
let band: BiquadFilterNode | null = null;
let placed: Source | null = null;
let placedAt = -1e9;
let flat: GainNode | null = null;
let there: GainNode | null = null;
let off = () => {};
const running = whileCalled(() => off());
function chain(ctx: AudioContext) {
  band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 1600;
  band.Q.value = 0.8;
  flat = ctx.createGain();
  there = ctx.createGain();
  there.gain.value = 0;
  placed = audio.source({ x: 0, y: 0, z: 0 }, "aboard");
  band.connect(flat).connect(audio.voiceBus);
  band.connect(there).connect(placed.input);
  const src = ctx.createBufferSource();
  src.buffer = noise();
  src.loop = true;
  hiss = ctx.createGain();
  hiss.gain.value = 0;
  src.connect(hiss).connect(band);
  src.start();
  const last = band;
  off = () => {
    src.stop();
    placed?.stop();
    last.disconnect();
    hiss = band = placed = flat = there = null;
  };
}
function pulse(ctx: AudioContext, loud: number) {
  const t = ctx.currentTime + 0.02;
  const o = ctx.createOscillator();
  o.type = "square";
  o.frequency.value = hz;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.16 * loud, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
  o.connect(g).connect(band!);
  o.start(t);
  o.stop(t + 0.12);
  // A swell of the hiss under it, as the signal comes through.
  hiss!.gain.setTargetAtTime(0.03 + 0.03 * loud, t, 0.01);
  hiss!.gain.setTargetAtTime(quiet(), t + 0.08, 0.15);
}
/** The hiss between pulses: the empty channel with the squelch open in the cabin, or a little under a signal. */
const quiet = () =>
  !on()
    ? 0
    : heard()
      ? 0.012
      : squelch === 0 && performance.now() - readAt < 500
        ? 0.01
        : 0;

setInterval(() => {
  kick *= 0.6;
  const ctx = audio.ctx;
  if (!ctx || !audio.ready) return;
  // (it is put together for as long as there is something to hear)
  if (on() && (heard() || quiet())) {
    if (!band) chain(ctx);
    running();
  }
  if (!band) return;
  hiss!.gain.setTargetAtTime(quiet(), ctx.currentTime, 0.1);
  const near = performance.now() - placedAt < 300 ? 1 : 0;
  there!.gain.setTargetAtTime(near, ctx.currentTime, 0.05);
  flat!.gain.setTargetAtTime(1 - near, ctx.currentTime, 0.05);
  const now = performance.now();
  if (!heard() || !on() || now - pulseAt < every) return;
  pulseAt = now;
  kick = 1;
  pulse(ctx, level);
}, 50);
