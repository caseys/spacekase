/**
 * Pumping a lock or a cabin out and in: a warning as it starts, the air rushing out or filling up, and the all
 * clear. Made from noise and tones, on the helmet's own channel, so the thinning air doesn't take it away.
 */
import { audio, whileCalled } from "./engine";
import { burst, hiss } from "./suit";

let was: { air: number; want: 0 | 1; at: number; moving: boolean } | null =
  null;
let warned = -10; // audio time of the last warning
let rush: {
  src: AudioBufferSourceNode;
  tone: BiquadFilterNode;
  out: GainNode;
} | null = null;
const rushing = whileCalled(() => {
  rush?.src.stop();
  rush?.out.disconnect();
  rush = null;
});

function tone(hz: number, delay: number, len: number, peak: number, to = hz) {
  const ctx = audio.ctx!;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "triangle";
  o.frequency.setValueAtTime(hz, t);
  o.frequency.linearRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0004, t + len);
  o.connect(g).connect(audio.input("ui", "hull"));
  o.start(t);
  o.stop(t + len + 0.02);
  o.onended = () => g.disconnect();
}

/** Three rising whoops. */
function warn() {
  warned = audio.ctx!.currentTime;
  for (let i = 0; i < 3; i++) tone(560, i * 0.42, 0.36, 0.11, 840);
}

/** Two bells, going up. */
function allClear() {
  tone(659.25, 0.15, 0.5, 0.09);
  tone(987.77, 0.37, 1.1, 0.09);
}

/** The air moving, for as long as this goes on being called. air: what is left, 0..1; want: where it is headed. */
function flow(air: number, want: 0 | 1) {
  const ctx = audio.ctx!;
  const t = ctx.currentTime;
  if (!rush) {
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const out = ctx.createGain();
    src.buffer = hiss();
    src.loop = true;
    f.type = "bandpass";
    f.Q.value = 0.6;
    out.gain.value = 0;
    src.connect(f).connect(out).connect(audio.input("ui", "hull"));
    src.start();
    rush = { src, tone: f, out };
  }
  rushing();
  // Going out it thins and sinks with what is left; coming in it starts as a roar and eases off.
  const level = want ? 0.16 * (1 - 0.75 * air) : 0.03 + 0.13 * air;
  rush.tone.frequency.setTargetAtTime(700 + 2800 * air, t, 0.08);
  rush.out.gain.cancelScheduledValues(t);
  // The warning is heard first: the air holds back under it.
  const held = Math.max(0.2, Math.min(1, (t - warned - 0.9) / 0.5));
  rush.out.gain.setTargetAtTime(level * held, t, 0.08);
  rush.out.gain.setTargetAtTime(0, t + 0.25, 0.08);
}

/** Call every frame while there is a lock to hear. */
export function airlockSound(air: number, want: 0 | 1) {
  if (!audio.ready || audio.isPaused) return;
  const now = performance.now();
  // (heard for the first time in mid-cycle: it has only just started)
  if (!was || now - was.at > 1000)
    was = {
      air,
      want: air === want ? want : want ? 0 : 1,
      at: now,
      moving: false,
    };
  const moving = air !== was.air;
  if (want !== was.want && air !== want) warn();
  if (moving && !was.moving)
    void audio.play("hull_clank", {
      bus: "ui",
      route: "hull",
      gain: 0.3,
      rate: 0.8,
    }); // the valve
  if (moving) flow(air, want);
  if (moving && air === want) {
    allClear();
    burst({
      type: "lowpass",
      freq: 260,
      gain: 0.2,
      attack: 0.008,
      len: 0.2,
      out: audio.input("ui", "hull"),
    });
  }
  was = { air, want, at: now, moving };
}
