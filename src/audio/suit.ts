/** What someone in a suit hears: their boots, their own breath, the suit's fan and the radio. Made from noise and tones; no samples. */
import { audio, whileCalled } from "./engine";

let noise: AudioBuffer | null = null;
export function hiss() {
  if (!noise) {
    const ctx = audio.ctx!;
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noise;
}
/** Noise through a filter, swelling and dying: what most small sounds here are made of. */
export function burst(o: {
  type: BiquadFilterType;
  freq: number;
  to?: number;
  q?: number;
  gain: number;
  attack: number;
  len: number;
  delay?: number;
  out: AudioNode;
  done?: () => void;
}) {
  const ctx = audio.ctx!;
  const s = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  const t = ctx.currentTime + (o.delay ?? 0);
  s.buffer = hiss();
  s.loop = true;
  f.type = o.type;
  f.frequency.setValueAtTime(o.freq, t);
  f.Q.value = o.q ?? 0.7;
  if (o.to) f.frequency.linearRampToValueAtTime(o.to, t + o.len);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(o.gain, t + o.attack);
  g.gain.exponentialRampToValueAtTime(0.0004, t + o.len);
  s.connect(f).connect(g).connect(o.out);
  s.start(t, Math.random());
  s.stop(t + o.len + 0.02);
  s.onended = () => {
    g.disconnect();
    o.done?.();
  };
}

/** A boot coming down. Felt through the suit anywhere; its crunch needs air. */
export function footstep(on: "soft" | "hard" | "hull", hard: number) {
  if (!audio.ready || audio.isPaused) return;
  const k = 0.5 + 0.5 * hard;
  const r = 0.9 + Math.random() * 0.2;
  const body = audio.input("effects", "hull");
  const air = audio.input("effects", "ext");
  if (on === "hull") {
    audio.play("hull_tick", {
      bus: "effects",
      route: "hull",
      gain: 0.35 * k,
      rate: 0.7 * r,
      jitter: 0.08,
    });
    return;
  }
  burst({
    type: "lowpass",
    freq: (on === "hard" ? 260 : 170) * r,
    gain: 0.22 * k,
    attack: 0.006,
    len: 0.13,
    out: body,
  });
  if (on === "soft") {
    for (const d of [0, 0.045]) {
      burst({
        type: "bandpass",
        freq: 1900 * r,
        to: 1100,
        q: 0.8,
        gain: 0.07 * k,
        attack: 0.012,
        len: 0.12,
        delay: d,
        out: air,
      });
    }
  } else
    burst({
      type: "bandpass",
      freq: 2600 * r,
      q: 1.2,
      gain: 0.08 * k,
      attack: 0.002,
      len: 0.05,
      out: air,
    });
}

/** What a suit's hands and gear do, heard through it: a glove taking hold and letting go, the jetpack's grips, a wrist key. */
export function suitSound(kind: "grip" | "release" | "pack" | "press") {
  if (!audio.ready || audio.isPaused) return;
  const out = audio.input("effects", "hull");
  const clip = (id: string, gain: number, rate: number) =>
    void audio.play(id, {
      bus: "effects",
      route: "hull",
      gain,
      rate,
      jitter: 0.06,
    });
  if (kind === "grip") {
    // (from the hand, where `audio.from` says where that is)
    const palm = audio.dest("effects", "hull", undefined, 0.14);
    burst({
      type: "lowpass",
      freq: 230,
      gain: 0.14,
      attack: 0.008,
      len: 0.14,
      out: palm,
      done: () => audio.done(palm),
    });
    clip("hull_tick", 0.25, 0.75);
  } else if (kind === "release")
    burst({
      type: "bandpass",
      freq: 520,
      to: 340,
      gain: 0.04,
      attack: 0.02,
      len: 0.1,
      out,
    });
  else if (kind === "pack") {
    // The arms swinging on their little motors, and the catch.
    burst({
      type: "bandpass",
      freq: 850,
      to: 1400,
      q: 6,
      gain: 0.05,
      attack: 0.08,
      len: 0.32,
      out,
    });
    clip("ck_lever", 0.25, 0.8);
  } else clip("ck_key", 0.14, 1.2);
}

let close = 0;
let closeTill = 0;
/** Breath closer than usual, 0..1, for as long as this goes on being said: in a cave. */
export function closeBreath(k: number) {
  close = k;
  closeTill = performance.now() + 500;
}

let fan: GainNode | null = null;
let fanOff = () => {};
const fanning = whileCalled(() => fanOff());
/** The suit's own fan and pump, barely there. Call every frame; it dies away when the calls stop. */
function suitFan() {
  const ctx = audio.ctx!;
  const t = ctx.currentTime;
  if (!fan) {
    fan = ctx.createGain();
    fan.gain.value = 0;
    const air = ctx.createBufferSource();
    const soft = ctx.createBiquadFilter();
    air.buffer = hiss();
    air.loop = true;
    soft.type = "lowpass";
    soft.frequency.value = 380;
    air.connect(soft).connect(fan);
    const motor = ctx.createOscillator();
    const low = ctx.createGain();
    motor.frequency.value = 172;
    low.gain.value = 0.12;
    motor.connect(low).connect(fan);
    air.start();
    motor.start();
    fan.connect(audio.input("ambience", "hull"));
    const was = fan;
    fanOff = () => {
      air.stop();
      motor.stop();
      was.disconnect();
      fan = null;
    };
  }
  fanning();
  fan.gain.cancelScheduledValues(t);
  fan.gain.setTargetAtTime(0.012, t, 0.8);
  fan.gain.setTargetAtTime(0, t + 0.4, 0.15);
}

/** A clean radio beep. */
function beep(hz: number, delay: number, len: number) {
  const ctx = audio.ctx!;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.value = hz;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.018, t + 0.008);
  g.gain.setValueAtTime(0.018, t + len - 0.02);
  g.gain.linearRampToValueAtTime(0, t + len);
  o.connect(g).connect(audio.input("effects", "hull"));
  o.start(t);
  o.stop(t + len + 0.02);
  o.onended = () => g.disconnect();
}

/** The radio: a channel opening and closing with a beep and a little static, or two short chirps. */
function radioCall() {
  if (Math.random() < 0.3) {
    beep(1760, 0, 0.07);
    beep(1760, 0.13, 0.07);
    return;
  }
  const open = 0.5 + Math.random();
  beep(2525, 0, 0.22);
  burst({
    type: "bandpass",
    freq: 1500,
    q: 0.9,
    gain: 0.014,
    attack: 0.03,
    len: open,
    delay: 0.22,
    out: audio.input("effects", "hull"),
  });
  beep(2475, 0.22 + open, 0.22);
}

/** Something goes up not far off: the radio crackles for a moment. k: 0..1. */
export function radioStatic(k: number) {
  if (!audio.ready || audio.isPaused) return;
  const out = audio.input("effects", "hull");
  for (let i = 0; i < 5; i++)
    burst({
      type: "bandpass",
      freq: 1200 + Math.random() * 1800,
      q: 0.7,
      gain: 0.05 * k * (1 - i * 0.16),
      attack: 0.004,
      len: 0.08 + Math.random() * 0.3,
      delay: i * 0.19 + Math.random() * 0.1,
      out,
    });
}

let phase = 0;
let effort = 0;
// Calm breathing comes and goes: a stretch that's heard, then a longer one where it falls back.
let heard = true;
let stretch = 16;
let radio = 2; // s to the next call: the first soon after stepping out
/** Everything heard inside the helmet of whoever is being played, their breath first. work 0..1: how hard they're at it. */
export function breathe(dt: number, on: boolean, work: number) {
  effort += (work - effort) * (1 - Math.exp(-dt / (work > effort ? 5 : 12)));
  if (!on || !audio.ready || audio.isPaused) {
    phase = 0.5;
    if (!on) {
      heard = true;
      stretch = 16;
      radio = 2;
    }
    return;
  }
  suitFan();
  radio -= dt;
  if (radio <= 0) {
    radio = 25 + Math.random() * 40;
    radioCall();
  }
  stretch -= dt;
  if (stretch <= 0) {
    heard = !heard;
    stretch = heard ? 14 + Math.random() * 10 : 18 + Math.random() * 22;
  }
  const near = performance.now() < closeTill ? close : 0;
  const was = phase;
  const period = 4.4 - 2.6 * effort;
  const loud =
    (0.055 + 0.07 * effort) *
    (heard || effort > 0.35 || near > 0 ? 1 : 0.25) *
    (1 + 1.4 * near);
  const out = audio.input("ambience", "hull");
  phase += dt / period;
  if (was < 0.55 && phase >= 0.55) {
    const exhale = { attack: period * 0.08, len: period * 0.38, out };
    burst({
      type: "bandpass",
      freq: 620,
      to: 420,
      q: 1.1,
      gain: loud * 1.15,
      ...exhale,
    });
    burst({ type: "bandpass", freq: 270, q: 5, gain: loud * 0.9, ...exhale }); // the helmet around it
  }
  if (phase >= 1) {
    phase -= 1;
    const inhale = { attack: period * 0.2, len: period * 0.36, out };
    burst({
      type: "bandpass",
      freq: 900,
      to: 1250,
      q: 1.3,
      gain: loud,
      ...inhale,
    });
    burst({
      type: "bandpass",
      freq: 2500,
      q: 2.5,
      gain: loud * 0.25,
      ...inhale,
    });
  }
}
