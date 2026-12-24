/** The sounds of jobs: play(sound), once, when it happens. Made from clips already here and from noise and tones. */
import { audio, type BusName } from "./engine";
import { burst } from "./suit";

export type JobSound = "bottle" | "scoop" | "load" | "cheer" | "done";

export const between = (a: number, b: number) => a + Math.random() * (b - a);
export const ready = () => audio.ready && !audio.isPaused;
export const clip = (id: string, gain: number, rate = 1, delay = 0) => {
  audio.play(id, {
    bus: "effects",
    route: "hull",
    gain,
    rate,
    delay,
    jitter: 0.04,
  });
};

/** A soft tone, rising to `peak` and dying away; `to`: where its pitch ends up. */
export function tone(
  hz: number,
  delay: number,
  len: number,
  peak: number,
  o: {
    type?: OscillatorType;
    attack?: number;
    to?: number;
    bus?: BusName;
    out?: AudioNode;
  } = {},
) {
  const ctx = audio.ctx!;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(hz, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + len);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + (o.attack ?? 0.02));
  g.gain.exponentialRampToValueAtTime(0.0004, t + len);
  osc.connect(g).connect(o.out ?? audio.input(o.bus ?? "effects", "hull"));
  osc.start(t);
  osc.stop(t + len + 0.02);
  osc.onended = () => g.disconnect();
}

const SOUNDS: Record<JobSound, () => void> = {
  // A hiss, the cap, a small glassy ring.
  bottle: () => {
    burst({
      type: "highpass",
      freq: 5000,
      gain: 0.05,
      attack: 0.02,
      len: 0.25,
      out: audio.input("effects", "hull"),
    });
    clip("ed_attach", 0.6, 1.7, 0.2);
    tone(2350, 0.26, 0.3, 0.025);
  },
  // Grit going into the scoop, and the lid.
  scoop: () => {
    const out = audio.input("effects", "hull");
    for (let i = 0; i < 14; i++) {
      burst({
        type: "bandpass",
        freq: between(500, 2200),
        q: 1.4,
        gain: between(0.06, 0.16),
        attack: 0.008,
        len: between(0.04, 0.12),
        delay: i * 0.035 + between(0, 0.02),
        out,
      });
    }
    clip("ed_drop", 0.5, 1.3, 0.62);
  },
  load: () => {
    clip("hull_clank", 0.7, 0.75);
    clip("ed_drop", 0.8, 0.8, 0.38);
    clip("hull_clank", 0.45, 0.6, 0.8);
    clip("ed_attach", 0.6, 0.8, 1.1);
  },
  // A Nebulin, pleased: two quick syllables going up, with a mouth's two resonances.
  cheer: () => {
    const ctx = audio.ctx!;
    const mouth = ctx.createGain();
    const p = between(0.9, 1.15);
    mouth.gain.value = 1;
    for (const [freq, q, level] of [
      [900, 4, 1],
      [2500, 6, 0.55],
    ]) {
      const f = ctx.createBiquadFilter();
      const g = ctx.createGain();
      f.type = "bandpass";
      f.frequency.value = freq;
      f.Q.value = q;
      g.gain.value = level;
      mouth.connect(f).connect(g).connect(audio.input("effects", "hull"));
    }
    tone(360 * p, 0, 0.17, 0.2, { type: "sawtooth", to: 520 * p, out: mouth });
    tone(500 * p, 0.2, 0.22, 0.24, {
      type: "sawtooth",
      to: 820 * p,
      out: mouth,
    });
    tone(820 * p, 0.41, 0.25, 0.14, {
      type: "sawtooth",
      to: 640 * p,
      out: mouth,
    });
    setTimeout(() => mouth.disconnect(), 1200);
  },
  done: () =>
    [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) =>
      tone(hz, i * 0.09, i === 3 ? 0.9 : 0.35, 0.06, {
        type: "triangle",
        bus: "ui",
      }),
    ),
};

let played = { sound: "" as JobSound | "", at: 0 };
export function play(sound: JobSound) {
  const now = performance.now();
  if (!ready() || (played.sound === sound && now - played.at < 250)) return;
  played = { sound, at: now };
  SOUNDS[sound]();
}
