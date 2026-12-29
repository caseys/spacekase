/** Cockpit controls, heard through the hull. Each kind of control has its own sound (`ck_*` clips). */
import {
  audio,
  whileCalled,
  type BusName,
  type Point,
  type Source,
} from "./engine";
import { burst } from "./suit";

/**
 * 'caution': a warning light has come on, or any generic warning. 'chime': a status light has, quietly.
 * 'event': something planned or automatic starts (a burn, an automatic stage, a queued maneuver).
 * 'lowPower': the battery is saving power; 'critical': it is nearly gone; 'flat': it is.
 * 'glitch': the computer is upset or in safe mode. 'alarm': the master alarm, for the worst warnings.
 */
export type CockpitSound =
  | "key"
  | "toggle"
  | "cover"
  | "screen"
  | "knob"
  | "lever"
  | "caution"
  | "chime"
  | "event"
  | "lowPower"
  | "critical"
  | "flat"
  | "glitch"
  | "alarm";

// ---- What warns you, and the hull's creaks, are heard from the panel while you sit at it -----------------------------
/** The panel's place; null while nobody sits at it. */
let panel: Point | null = null;
interface Way {
  into: GainNode;
  source: Source | null;
  keep(): void;
}
const ways = new Map<BusName, Way>();
function lead(bus: BusName, w: Way) {
  w.into.disconnect();
  w.source?.stop();
  w.source = panel && audio.source(panel, "panel", bus);
  w.into.connect(w.source?.input ?? audio.input(bus, "hull"));
}
/** What to connect into. It holds its panner only while something is heard through it. */
function fromPanel(bus: BusName = "effects"): AudioNode {
  let w = ways.get(bus);
  if (!w) {
    const made: Way = {
      into: audio.ctx!.createGain(),
      source: null,
      keep: whileCalled(() => {
        made.into.disconnect();
        made.source?.stop();
        ways.delete(bus);
      }, 6000),
    };
    ways.set(bus, (w = made));
    lead(bus, w);
  }
  w.keep();
  return w.into;
}
/** Each frame: where the panel is, or null while nobody sits at it. */
export function cabinPanel(at: Point | null) {
  panel = at && Number.isFinite(at.x + at.y + at.z) ? at : null;
  for (const [bus, w] of ways) {
    if (panel && w.source) w.source.move(panel);
    else if (!!panel !== !!w.source) lead(bus, w);
  }
}

let creakIn = 0; // s to the next
/** The hull as it heats and cools: ticks and creaks, quicker the hotter it gets. step: render/cabinHeat.ts. */
export function cabinCreaks(
  dt: number,
  step: number,
  k: number,
  cooling: boolean,
) {
  if (!step && !cooling) return void (creakIn = 0);
  if ((creakIn -= dt) > 0) return;
  // (from about one in 4 s as it warms to two a second at its limit; slower as it cools)
  creakIn =
    (cooling ? 5 : Math.max(0.5, 4 - (k - 0.7) * 12)) * (0.5 + Math.random());
  if (!audio.ready) return;
  audio.play(Math.random() < 0.6 ? "hull_tick" : "hull_creak", {
    out: fromPanel(),
    gain: cooling ? 0.25 : 0.3 + 0.3 * Math.min(1, (k - 0.7) / 0.3),
    jitter: 0.1,
  });
}

export function cockpitSound(kind: CockpitSound, gain = 1) {
  if (!audio.ready) return;
  // (a control's own sound is where it was pressed; the rest is the panel's)
  const out = ["key", "toggle", "cover", "screen", "knob", "lever"].includes(
    kind,
  )
    ? undefined
    : fromPanel();
  if (kind === "caution") {
    note(880, 0, 0.22, 0.16 * gain, "effects", "sine", out);
    note(660, 0.2, 0.35, 0.16 * gain, "effects", "sine", out);
    return;
  }
  if (kind === "chime") {
    note(1320, 0, 0.5, 0.045 * gain, "effects", "sine", out);
    return;
  }
  if (kind === "event") {
    // a tick, then a rising pair: it is going ahead as planned, nothing is wrong
    burst({
      type: "highpass",
      freq: 2500,
      gain: 0.05 * gain,
      attack: 0.001,
      len: 0.03,
      out: out!,
    });
    note(784, 0.02, 0.3, 0.05 * gain, "effects", "sine", out);
    note(1175, 0.14, 0.45, 0.05 * gain, "effects", "sine", out);
    return;
  }
  if (kind === "lowPower") {
    glide(620, 330, 0, 0.7, 0.08 * gain, out); // sagging
    return;
  }
  if (kind === "critical") {
    for (let i = 0; i < 4; i++)
      note(1000, i * 0.14, 0.1, 0.11 * gain, "effects", "triangle", out);
    return;
  }
  if (kind === "flat") {
    glide(95, 38, 0, 0.35, 0.22 * gain, out); // the thunk
    audio.play("power_down", {
      bus: "effects",
      out,
      gain: 0.8 * gain,
      delay: 0.05,
    });
    return;
  }
  if (kind === "glitch") {
    // short buzzes at jumping pitches over a crackle: the computer losing its place
    for (let k = 0; k < 6; k++)
      buzz(
        70 + Math.random() * 260,
        k * 0.07 + Math.random() * 0.04,
        0.03 + Math.random() * 0.05,
        0.07 * gain,
        out,
      );
    burst({
      type: "bandpass",
      freq: 2600,
      q: 1.2,
      gain: 0.06 * gain,
      attack: 0.004,
      len: 0.45,
      out: out!,
    });
    return;
  }
  if (kind === "alarm") {
    for (let i = 0; i < 3; i++) {
      note(1047, i * 0.34, 0.16, 0.17 * gain, "effects", "triangle", out);
      note(784, i * 0.34 + 0.16, 0.16, 0.17 * gain, "effects", "triangle", out);
    }
    return;
  }
  audio.play(`ck_${kind}`, {
    bus: "effects",
    route: "hull",
    gain,
    jitter: 0.03,
  });
}

/** The sound of pressing whatever does `act`. */
export function cockpitAct(act: string) {
  if (act === "stage") audio.play("ui_stage", { bus: "ui", route: "hull" });
  else {
    cockpitSound(
      act === "cover"
        ? "cover"
        : act === "page"
          ? "screen"
          : act.startsWith("engine:")
            ? "toggle"
            : "key",
    );
  }
}

let notch = -1;
/** The throttle lever being moved: a tick at each tenth. */
export function cockpitLever(throttle: number) {
  const n = Math.round(throttle * 10);
  if (n === notch) return;
  if (notch >= 0) cockpitSound("lever", n === 0 || n === 10 ? 1.6 : 1); // the stops are harder
  notch = n;
}

/** A tone whose pitch slides from `from` to `to` Hz, swelling in and dying away. */
function glide(
  from: number,
  to: number,
  at: number,
  long: number,
  peak: number,
  out?: AudioNode,
) {
  if (!audio.ready) return;
  const ctx = audio.ctx!;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + long);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.03);
  g.gain.exponentialRampToValueAtTime(0.001, t + long);
  const to2 = out ?? audio.dest("effects", "hull");
  o.connect(g).connect(to2);
  o.start(t);
  o.stop(t + long + 0.02);
  o.onended = () => {
    g.disconnect();
    audio.done(to2);
  };
}

/** A harsh buzz that switches on and off sharply. */
function buzz(
  hz: number,
  at: number,
  long: number,
  peak: number,
  out?: AudioNode,
) {
  const ctx = audio.ctx!;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sawtooth";
  o.frequency.value = hz;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.003);
  g.gain.setValueAtTime(peak, t + long);
  g.gain.linearRampToValueAtTime(0, t + long + 0.004);
  const to = out ?? audio.dest("effects", "hull");
  o.connect(g).connect(to);
  o.start(t);
  o.stop(t + long + 0.01);
  o.onended = () => {
    g.disconnect();
    audio.done(to);
  };
}

/** A struck note, `at` seconds from now. */
export function note(
  hz: number,
  at: number,
  long: number,
  peak: number,
  bus: BusName = "effects",
  wave: OscillatorType = "sine",
  out?: AudioNode,
) {
  if (!audio.ready) return;
  const ctx = audio.ctx!;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = wave;
  o.frequency.value = hz;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + long);
  const to = out ?? audio.dest(bus, "hull");
  o.connect(g).connect(to);
  o.start(t);
  o.stop(t + long);
  o.onended = () => {
    g.disconnect();
    audio.done(to);
  };
}

/** The maneuver panel has a burn to offer: two soft notes, rising. */
export function offerSound() {
  if (!audio.ready) return;
  const out = fromPanel("ui");
  note(587, 0, 0.5, 0.05, "ui", "sine", out);
  note(880, 0.14, 0.9, 0.05, "ui", "sine", out);
}

/** Thrown off a shield: a rubbery boing. */
export function boing() {
  if (!audio.ready) return;
  const ctx = audio.ctx!;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const wobble = ctx.createOscillator();
  const depth = ctx.createGain();
  o.frequency.setValueAtTime(90, t);
  o.frequency.exponentialRampToValueAtTime(420, t + 0.45);
  wobble.frequency.value = 17;
  depth.gain.setValueAtTime(70, t);
  depth.gain.linearRampToValueAtTime(0, t + 0.6);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.25, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
  wobble.connect(depth).connect(o.frequency);
  const to = audio.dest("effects", "hull");
  o.connect(g).connect(to);
  o.start(t);
  wobble.start(t);
  o.stop(t + 0.7);
  wobble.stop(t + 0.7);
  o.onended = () => {
    g.disconnect();
    audio.done(to);
  };
}

export type CockpitAlarm = "stall" | "sink" | "dock" | "lift";

const VOICES: Record<
  CockpitAlarm,
  {
    wave: OscillatorType;
    hz: number;
    cut: number;
    vol: number;
    /** pulses a second at urgency 0 and 1 */ rate: [number, number];
    /** Hz either side: two tones instead of pulses */ swing?: number;
    /** Hz higher at urgency 1 */ up?: number;
  }
> = {
  stall: { wave: "square", hz: 420, cut: 1800, vol: 0.11, rate: [4, 13] },
  sink: {
    wave: "sawtooth",
    hz: 620,
    cut: 1800,
    vol: 0.13,
    rate: [1.6, 3],
    swing: 110,
  },
  dock: { wave: "sine", hz: 880, cut: 4000, vol: 0.07, rate: [1.5, 9] },
  // A glider's variometer: higher and quicker, the faster the air takes it up.
  lift: {
    wave: "triangle",
    hz: 520,
    cut: 3000,
    vol: 0.05,
    rate: [1.8, 8],
    up: 520,
  },
};

/** One alarm's voice: heard while it is kept up, and silent a moment after the calls stop. */
export class Alarm {
  private osc: OscillatorNode;
  private lfo: OscillatorNode;
  private gate: GainNode;
  private depth: GainNode;
  private out: GainNode;
  constructor(
    private ctx: BaseAudioContext,
    private kind: CockpitAlarm,
    dest: AudioNode,
  ) {
    const v = VOICES[kind];
    const cut = ctx.createBiquadFilter();
    const soft = ctx.createBiquadFilter();
    this.osc = ctx.createOscillator();
    this.osc.type = v.wave;
    this.osc.frequency.value = v.hz;
    this.lfo = ctx.createOscillator();
    this.lfo.type = "square";
    cut.type = "lowpass";
    cut.frequency.value = v.cut;
    soft.type = "lowpass";
    soft.frequency.value = 60; // no click at each edge
    this.gate = ctx.createGain();
    this.depth = ctx.createGain();
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.lfo.connect(soft).connect(this.depth);
    this.depth.connect(v.swing ? this.osc.frequency : this.gate.gain);
    this.gate.gain.value = v.swing ? 1 : 0.5;
    this.depth.gain.value = v.swing ?? 0.5;
    this.osc.connect(cut).connect(this.gate).connect(this.out).connect(dest);
    this.osc.start();
    this.lfo.start();
  }
  end() {
    this.osc.stop();
    this.lfo.stop();
    this.out.disconnect();
  }
  /** `level`: 0 silent, above that on, more urgent up to 1. The docking tone turns steady at 1. */
  set(level: number) {
    const t = this.ctx.currentTime;
    const v = VOICES[this.kind];
    const u = Math.max(0, Math.min(1, level));
    const g = this.out.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(u > 0 ? v.vol : 0, t, 0.02);
    if (!(u > 0)) return;
    g.setTargetAtTime(0, t + 0.3, 0.03); // unless it is called again
    if (v.up) this.osc.frequency.setTargetAtTime(v.hz + v.up * u, t, 0.08);
    this.lfo.frequency.setTargetAtTime(
      v.rate[0] + (v.rate[1] - v.rate[0]) * u,
      t,
      0.05,
    );
    if (this.kind === "dock") {
      const steady = u >= 0.98;
      this.gate.gain.setTargetAtTime(steady ? 1 : 0.5, t, 0.03);
      this.depth.gain.setTargetAtTime(steady ? 0 : 0.5, t, 0.03);
    }
  }
}

const alarms = new Map<CockpitAlarm, { voice: Alarm; on: () => void }>();
/** Call every frame while it applies; see Alarm.set. */
export function cockpitAlarm(kind: CockpitAlarm, level: number) {
  if (!audio.ready) return;
  let a = alarms.get(kind);
  if (!a) {
    if (!(level > 0)) return;
    const voice = new Alarm(audio.ctx!, kind, fromPanel());
    const on = whileCalled(() => {
      voice.end();
      alarms.delete(kind);
    });
    alarms.set(kind, (a = { voice, on }));
  }
  if (level > 0) {
    a.on();
    fromPanel(); // (held while it sounds)
  }
  a.voice.set(level);
}
