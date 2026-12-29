/**
 * Airplane sound. A running engine is synthesized, one voice for each type on the ship, so its pitch follows how far the
 * engine has spun up; starting, stopping and dying are recorded clips. Also the wheels: gear folding, the chirp of a
 * landing and the rumble of rolling. Rocket modes (and an afterburner's roar) are src/audio/world.ts's.
 */
import { fueled } from "../vessel/feed";
import { audio, Loop, type Point } from "./engine";
import { partDef } from "../vessel/catalog";
import { attachedAt, burns, type Compiled } from "../vessel/craft";
import type { Snapshot } from "../sim/protocol";

export type PlaneKind = "piston" | "electric" | "jet";
export interface PlaneEngine {
  kind: PlaneKind;
  level: number;
  /** it turns */ run: boolean;
  /** it would, but for fuel, air or power */ starved: boolean;
}
export interface PlaneFrame {
  flight: string; // a new one starts without the sounds of starting
  engines: PlaneEngine[];
  gear: boolean; // the ship has airplane landing gear
  down: boolean; // and it is out
  rolling: number; // m/s on its wheels, 0 off the ground
  /** Where its wheels are, in the scene. */
  at?: Point;
}

/** What the ship's jets and propellers are doing, for the sound of them. */
export function planeFrame(
  craft: Compiled,
  s: Snapshot,
  oxygen: boolean,
  off: (part: number) => boolean,
  speed: number,
): PlaneFrame {
  const gear = craft.parts.flatMap((p, i) =>
    p.def.startsWith("gear.") && !s.broken.includes(i) ? [i] : [],
  );
  const intake = craft.parts.some((p) => partDef(p.def).intake);
  const engines: PlaneEngine[] = [];
  craft.engines.forEach((e, i) => {
    const { air } = e; // none: it is running as a rocket
    if (!air) return;
    const kind: PlaneKind = partDef(craft.parts[e.part].def).engine!.nozzles
      .length
      ? "jet"
      : burns({ air })
        ? "piston"
        : "electric";
    const on =
      e.stage >= 0 &&
      e.stage < s.stageIdx &&
      attachedAt(craft, e.seg, s.stageIdx) &&
      !off(e.part) &&
      !s.broken.includes(e.part) &&
      s.mode !== "destroyed";
    const fed = burns({ air })
      ? fueled(craft, e, s.stageIdx, s.prop)
      : !!s.power && !s.power.dead;
    const breathes = s.density > 0 && (!air.oxygen || (oxygen && intake));
    engines.push({
      kind,
      level: s.engLevel?.[i] ?? 0,
      run: on && fed && breathes,
      starved: on && !(fed && breathes),
    });
  });
  return {
    flight: `${s.gen}:${craft.name}`,
    engines,
    gear: gear.length > 0,
    down: s.gear,
    rolling: s.ground && s.gear && gear.length ? speed : 0,
  };
}

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
/** s before the synthesized engine takes over from the clip of it starting. */
const CATCH: Record<PlaneKind, number> = { piston: 2.2, electric: 0.8, jet: 3 };

let noise: AudioBuffer | null = null;

/** One type of engine, running. Made when it starts and thrown away when it has stopped, so silence costs nothing. */
export class Voice {
  private gain: GainNode;
  private src: AudioScheduledSourceNode[] = [];
  private tune: (level: number, t: number) => void;

  constructor(
    private ctx: BaseAudioContext,
    kind: PlaneKind | "rotor",
    dest: [AudioNode, number][],
  ) {
    this.gain = this.amp(0);
    for (const [to, share] of dest) {
      const send = this.amp(share);
      this.gain.connect(send).connect(to);
    }
    this.tune = this[kind]();
  }

  set(level: number, loud: number, tc = 0.12) {
    const t = this.ctx.currentTime;
    this.tune(level, t);
    this.gain.gain.setTargetAtTime(loud, t, tc);
  }

  /** Fade out over about `fade` s, winding down, and let everything go. */
  end(fade: number) {
    const t = this.ctx.currentTime;
    for (const s of this.src)
      (s as OscillatorNode).detune.setTargetAtTime(-1500, t, fade / 3); // winding down
    this.gain.gain.setTargetAtTime(0, t, fade / 4);
    for (const s of this.src) s.stop(t + fade + 0.5);
    this.src[0].onended = () => this.gain.disconnect();
  }

  private amp(v: number) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }
  private filter(type: BiquadFilterType, freq: number, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }
  private osc(type: OscillatorType | PeriodicWave, freq: number) {
    const o = this.ctx.createOscillator();
    if (typeof type === "string") o.type = type as OscillatorType;
    else o.setPeriodicWave(type);
    o.frequency.value = freq;
    o.start();
    this.src.push(o);
    return o;
  }
  private hiss() {
    if (noise?.sampleRate !== this.ctx.sampleRate) {
      noise = this.ctx.createBuffer(
        1,
        this.ctx.sampleRate * 3,
        this.ctx.sampleRate,
      );
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = this.ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    s.start(0, Math.random() * 3);
    this.src.push(s);
    return s;
  }
  private glide(p: AudioParam, v: number, t: number) {
    p.setTargetAtTime(v, t, 0.15);
  }

  /** A flat-four: its firing (and the two blades beating) at 28–88 Hz, lumpy, with the propeller's wash over it. */
  private piston() {
    const re = new Float32Array(12);
    const im = new Float32Array(12);
    for (let n = 1; n < 12; n++) {
      const a = 1 / n ** 0.8;
      const p = n * n;
      re[n] = a * Math.cos(p);
      im[n] = a * Math.sin(p);
    }
    const fire = this.osc(this.ctx.createPeriodicWave(re, im), 28);
    const crank = this.osc("sine", 14);
    const body = this.amp(0.32);
    const low = this.filter("lowpass", 300);
    fire.connect(body);
    crank.connect(this.amp(0.35)).connect(body);
    body.connect(low).connect(this.gain);
    const rough = this.amp(1.6); // slow noise on the loudness: no two strokes alike
    this.hiss()
      .connect(this.filter("lowpass", 45))
      .connect(rough)
      .connect(body.gain);
    const wash = this.amp(0);
    const beat = this.amp(0);
    this.hiss()
      .connect(this.filter("bandpass", 620, 0.8))
      .connect(wash)
      .connect(this.gain);
    fire.connect(beat).connect(wash.gain);
    return (l: number, t: number) => {
      const f = 28 + 60 * l;
      this.glide(fire.frequency, f, t);
      this.glide(crank.frequency, f / 2, t);
      this.glide(low.frequency, 280 + 1300 * l, t);
      this.glide(wash.gain, 0.05 + 0.4 * l * l, t);
      this.glide(beat.gain, (0.05 + 0.4 * l * l) * 0.5, t);
    };
  }

  /** A helicopter: five blades slapping the air about 13 times a second, over the whine of its turbines. */
  private rotor() {
    const slap = this.osc("sawtooth", 13);
    const chop = this.amp(0.55);
    const blades = this.amp(0.35);
    slap.connect(chop).connect(blades.gain);
    this.hiss()
      .connect(this.filter("lowpass", 420))
      .connect(blades)
      .connect(this.gain);
    this.osc("sine", 13).connect(this.amp(0.4)).connect(this.gain);
    const whine = this.amp(0.025);
    const a = this.osc("sine", 1150);
    a.connect(whine);
    this.hiss()
      .connect(this.filter("bandpass", 1900, 3))
      .connect(whine)
      .connect(this.gain);
    return (l: number, t: number) => {
      this.glide(slap.frequency, 11 + 4 * l, t);
      this.glide(a.frequency, 900 + 400 * l, t);
    };
  }

  /** Two thin turbine tones climbing with the spool, under a roar that grows much faster than they do. */
  private jet() {
    const a = this.osc("sine", 900);
    const b = this.osc("sine", 1340);
    const tones = this.amp(0.08);
    a.connect(tones);
    b.connect(this.amp(0.6)).connect(tones);
    tones.connect(this.gain);
    const top = this.filter("lowpass", 500);
    const roar = this.amp(0.1);
    this.hiss().connect(top).connect(roar).connect(this.gain);
    const rumble = this.amp(0.2);
    this.hiss()
      .connect(this.filter("lowpass", 140))
      .connect(rumble)
      .connect(this.gain);
    const around = this.filter("bandpass", 900, 9);
    const air = this.amp(0.15);
    this.hiss().connect(around).connect(air).connect(this.gain);
    return (l: number, t: number) => {
      const f = 900 + 2600 * l ** 0.7;
      this.glide(a.frequency, f, t);
      this.glide(b.frequency, f * 1.49, t);
      this.glide(around.frequency, f, t);
      this.glide(top.frequency, 500 + 3200 * l * l, t);
      this.glide(roar.gain, 0.18 + 0.45 * l * l, t);
      this.glide(rumble.gain, 0.4 + 0.7 * l, t);
    };
  }

  /** A clean hum at the blades, a motor whine far above it, and the wash. */
  private electric() {
    const blade = this.osc("triangle", 35);
    const hum = this.amp(0.25);
    const whine = this.osc("sine", 500);
    const thin = this.amp(0.025);
    blade.connect(hum).connect(this.gain);
    whine.connect(thin).connect(this.gain);
    const wash = this.amp(0);
    const beat = this.amp(0);
    this.hiss()
      .connect(this.filter("bandpass", 1100, 0.6))
      .connect(wash)
      .connect(this.gain);
    blade.connect(beat).connect(wash.gain);
    return (l: number, t: number) => {
      const f = 35 + 140 * l;
      this.glide(blade.frequency, f, t);
      this.glide(whine.frequency, f * 14, t);
      this.glide(wash.gain, 0.05 + 0.5 * l * l, t);
      this.glide(beat.gain, (0.05 + 0.5 * l * l) * 0.6, t);
    };
  }
}

interface Kind {
  voice: Voice | null;
  running: number;
  wait: number;
}

class Aircraft {
  private kinds = new Map<PlaneKind, Kind>();
  private flight = "";
  private hasGear = false;
  private wheels: Point | undefined;
  private down = false;
  private rolling = 0;
  private roll: Loop | null = null;

  /** Once a frame. Returns how loud the engines are, 0 to 1, for what they drown out. */
  update(f: PlaneFrame, dt: number): number {
    const fresh = f.flight !== this.flight;
    if (fresh) {
      this.quiet(0.3);
      this.flight = f.flight;
    }
    this.hasGear = f.gear;
    this.wheels = f.at;
    this.down = f.down;
    this.rolling = f.rolling;
    if (f.gear)
      for (const s of ["gear", "touchdown", "roll"]) audio.want(`plane_${s}`);
    let loudest = 0;
    for (const kind of ["piston", "electric", "jet"] as const) {
      const mine = f.engines.filter((e) => e.kind === kind);
      const run = mine.filter((e) => e.run);
      let k = this.kinds.get(kind);
      if (!k) {
        if (!mine.length) continue;
        this.kinds.set(kind, (k = { voice: null, running: 0, wait: 0 }));
      }
      if (mine.length) audio.want(`plane_${kind}_`);
      if (!fresh && run.length !== k.running) {
        const what =
          run.length > k.running
            ? "start"
            : mine.some((e) => e.starved)
              ? "die"
              : "stop";
        this.play(`plane_${kind}_${what}`);
        if (what === "start" && !k.running) k.wait = CATCH[kind];
      }
      k.running = run.length;
      k.wait -= dt;
      if (!run.length) {
        k.voice?.end(kind === "jet" ? 3 : 1.2);
        k.voice = null;
        continue;
      }
      if (k.wait > 0) continue;
      const level = clamp(run.reduce((a, e) => a + e.level, 0) / run.length);
      const loud = (0.35 + 0.65 * level) * Math.sqrt(Math.min(run.length, 4));
      k.voice ??= new Voice(audio.ctx!, kind, [
        [audio.input("engines", "ext"), 1],
        [audio.input("engines", "hull"), 0.35],
      ]);
      k.voice.set(level, loud * 0.28, 0.3);
      loudest = Math.max(loudest, 0.3 + 0.7 * level);
    }

    const speed = f.rolling;
    const on = speed > 0.5;
    if (on && !this.roll) {
      this.roll = audio.loop("plane_roll", "ship", "hull", 1);
    }
    if (this.roll) {
      this.roll.set(on ? clamp(speed / 25) ** 0.6 * 0.8 : 0, 0.15);
      this.roll.setRate(0.75 + Math.min(speed, 60) / 90);
      if (!on) {
        this.roll.end(0.6);
        this.roll = null;
      }
    }
    return loudest;
  }

  private play(id: string) {
    audio.play(id, { bus: "engines", route: "hull", jitter: 0.02 });
  }

  /** The gear is folding or unfolding. False: it isn't an airplane's, so the legs' sound is due. */
  gear(down: boolean) {
    if (!this.hasGear) return false;
    audio.play(down ? "plane_gear_down" : "plane_gear_up", {
      bus: "ship",
      route: "hull",
      at: this.wheels,
    });
    return true;
  }

  /** Down on the runway. False: not on wheels, so the usual thump is due. */
  touchdown(speed: number) {
    if (!this.hasGear || !this.down) return false;
    audio.play("plane_touchdown", {
      bus: "ship",
      route: "hull",
      gain: clamp(0.5 + speed / 4 + this.rolling / 60, 0.5, 1.2),
    });
    if (speed > 4)
      audio.play("land_hard", {
        bus: "ship",
        route: "hull",
        gain: Math.min(1.2, speed / 8),
      });
    return true;
  }

  quiet(fade = 0.4) {
    for (const k of this.kinds.values()) k.voice?.end(fade);
    this.kinds.clear();
    this.flight = "";
    this.roll?.end(fade);
    this.roll = null;
  }
}

export const aircraft = new Aircraft();
