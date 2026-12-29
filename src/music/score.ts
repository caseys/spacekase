/**
 * Generative score (Tone.js on the game's own AudioContext, into audio.musicBus).
 * Seven always-running layers (drone, pad, arp, pulse, bell, noise) are mixed per music state by gain
 * and filter ramps, so every transition is a crossfade; stingers are one-shots on top.
 * Nothing here knows the game: director.ts decides the state.
 */
import { VR } from "../render/vrLog";
import { audio } from "../audio/engine";
import {
  flavorOf,
  PLAIN,
  SEASONS,
  type Flavor,
  type Place,
  type Tint,
} from "./worlds";

type Tone = typeof import("tone");
export type MusicState =
  | "title"
  | "hangar"
  | "pad"
  | "meco"
  | "countdown"
  | "ascent"
  | "orbit"
  | "coast"
  | "sky"
  | "reentry"
  | "landing"
  | "landed"
  | "silence";
/** A tune. Notes are [beat it starts on, note or chord ('D4', ['D3', 'A3']), length in beats, voice (default 'bell')]. */
export interface Song {
  name: string;
  bpm: number;
  beats: number;
  notes: [number, string | string[], number, ("bell" | "soft")?][];
}
export type Sting =
  | "maxq"
  | "meco"
  | "space"
  | "chute"
  | "liftoff"
  | "orbit"
  | "landed"
  | "crash";

type Chord = string[];
const CHORDS: Record<string, Chord[]> = {
  calm: [
    ["D3", "A3", "E4", "F4"],
    ["Bb2", "F3", "D4", "E4"],
    ["G2", "D3", "Bb3", "D4"],
    ["A2", "E3", "G3", "C#4"],
  ],
  dark: [
    ["D3", "F3", "A3", "D4"],
    ["Bb2", "F3", "Bb3", "D4"],
    ["G2", "D3", "G3", "Bb3"],
    ["A2", "E3", "A3", "C#4"],
  ],
  open: [
    ["D3", "A3", "E4", "F#4"],
    ["G2", "D3", "B3", "F#4"],
    ["B2", "F#3", "C#4", "D4"],
    ["A2", "E3", "B3", "C#4"],
  ],
  tense: [
    ["D3", "Eb3", "A3", "Bb3"],
    ["C3", "Db3", "G3", "Ab3"],
    ["Bb2", "B2", "F3", "Gb3"],
    ["A2", "Bb2", "E3", "F3"],
  ],
  home: [
    ["D3", "A3", "F#4", "A4"],
    ["G3", "D4", "F#4", "B4"],
    ["D3", "A3", "E4", "F#4"],
    ["D3", "A3", "D4", "F#4"],
  ],
};
const ARP = [0, 2, 1, 3, 2, 3, 1, 2];
/** Four bars, a chord's length, in eighths and in beats; the arp and the brass play the chord an octave up, in Hz. */
const CHORD = 32;
const CHORD_BEATS = 16;
interface Phrase {
  of: string;
  semi: number;
  chords: Chord[];
  high: number[][];
}

export interface Mix {
  drone: number;
  pad: number;
  arp: number;
  kick: number;
  bell: number;
  noise: number;
  cut: number; // pad / drone lowpass, Hz
  noiseCut: number; // noise bandpass centre, Hz
  chords: keyof typeof CHORDS;
  bellP: number;
  bpm: number;
  fade: number; // fade: crossfade seconds
  epic?: number; // brass swells and war drums (ascent and landing)
}
export const MIX: Record<MusicState, Mix> = {
  // Splash: the ascent theme (same chords, tempo and arp) with the pulse missing. Hangar: the pad alone.
  title: {
    drone: 0.6,
    pad: 0.7,
    arp: 0.5,
    kick: 0,
    bell: 0,
    noise: 0,
    cut: 2400,
    noiseCut: 300,
    chords: "dark",
    bellP: 0,
    bpm: 124,
    fade: 2,
  },
  hangar: {
    drone: 0.15,
    pad: 0.6,
    arp: 0,
    kick: 0,
    bell: 0,
    noise: 0,
    cut: 1600,
    noiseCut: 300,
    chords: "dark",
    bellP: 0,
    bpm: 124,
    fade: 4,
  },
  // Waiting on the pad: quiet and expectant. Engine cutoff: drums and arp stop dead under one held chord.
  pad: {
    drone: 0.4,
    pad: 0.45,
    arp: 0.08,
    kick: 0,
    bell: 0.2,
    noise: 0,
    cut: 900,
    noiseCut: 300,
    chords: "calm",
    bellP: 0.12,
    bpm: 72,
    fade: 3,
  },
  meco: {
    drone: 0.45,
    pad: 0.85,
    arp: 0,
    kick: 0,
    bell: 0,
    noise: 0,
    cut: 2000,
    noiseCut: 300,
    chords: "open",
    bellP: 0,
    bpm: 66,
    fade: 0.15,
  },
  countdown: {
    drone: 0.7,
    pad: 0.3,
    arp: 0.1,
    kick: 0.2,
    bell: 0,
    noise: 0.1,
    cut: 500,
    noiseCut: 200,
    chords: "dark",
    bellP: 0,
    bpm: 84,
    fade: 1.5,
  },
  ascent: {
    drone: 0.8,
    pad: 0.8,
    arp: 0.75,
    kick: 0.9,
    bell: 0,
    noise: 0.15,
    cut: 3200,
    noiseCut: 600,
    chords: "dark",
    bellP: 0,
    bpm: 124,
    fade: 0.8,
  },
  orbit: {
    drone: 0.35,
    pad: 0.9,
    arp: 0,
    kick: 0,
    bell: 0.6,
    noise: 0,
    cut: 2600,
    noiseCut: 300,
    chords: "open",
    bellP: 0.4,
    bpm: 66,
    fade: 4,
  },
  coast: {
    drone: 0.4,
    pad: 0.55,
    arp: 0,
    kick: 0,
    bell: 0.35,
    noise: 0,
    cut: 1200,
    noiseCut: 300,
    chords: "open",
    bellP: 0.15,
    bpm: 60,
    fade: 5,
  },
  sky: {
    drone: 0.5,
    pad: 0.7,
    arp: 0.15,
    kick: 0,
    bell: 0.3,
    noise: 0.08,
    cut: 1800,
    noiseCut: 500,
    chords: "calm",
    bellP: 0.2,
    bpm: 72,
    fade: 3,
  },
  reentry: {
    drone: 0.8,
    pad: 0.45,
    arp: 0.25,
    kick: 0.5,
    bell: 0,
    noise: 0.55,
    cut: 900,
    noiseCut: 1400,
    chords: "tense",
    bellP: 0,
    bpm: 96,
    fade: 1.5,
  },
  landed: {
    drone: 0.25,
    pad: 0.8,
    arp: 0,
    kick: 0,
    bell: 0.5,
    noise: 0,
    cut: 2400,
    noiseCut: 300,
    chords: "home",
    bellP: 0.3,
    bpm: 66,
    fade: 3,
  },
  landing: {
    drone: 0.85,
    pad: 0.8,
    arp: 0.6,
    kick: 0.8,
    bell: 0,
    noise: 0.2,
    cut: 2200,
    noiseCut: 700,
    chords: "dark",
    bellP: 0,
    bpm: 112,
    fade: 1.2,
  },
  silence: {
    drone: 0,
    pad: 0,
    arp: 0,
    kick: 0,
    bell: 0,
    noise: 0,
    cut: 200,
    noiseCut: 100,
    chords: "dark",
    bellP: 0,
    bpm: 60,
    fade: 1.2,
  },
};

// Which states the world colours, and which of those the season does too (the ones near the ground).
const SEASONAL = new Set<MusicState>([
  "hangar",
  "pad",
  "meco",
  "countdown",
  "ascent",
  "sky",
  "reentry",
  "landing",
  "landed",
]);
const WORLDLY = new Set<MusicState>([...SEASONAL, "orbit", "coast"]);
const DRIVEN = new Set<MusicState>(["ascent", "reentry", "landing"]); // drums follow the world's pattern
const DRONE = ["D1", "A1", "D2"];
/** s the score goes on unheard before it stops: longer than its slowest fade out (a break's 8 s). */
const UNHEARD = 10;
let last: { s: MusicState; tension: number } | null = null;

/**
 * The music's place, in eighths, and its tempo, which glides from one to the next. Tone's own transport asks 192 times
 * a beat whether there is something to play, and makes a dozen objects for each time it looks at: this one works out
 * when the next eighth falls, once for each, and again when the tempo is changed. (Tone's can also hang: a glide between
 * two tempos that are the same but for rounding puts a note ages ago, and it counts its way up from there.)
 */
class Pulse {
  private from = 76;
  private to = 76;
  private at = 0; // when the glide began, how long it takes, and the eighth it began at
  private over = 0;
  private eighth = 0;
  /** The next eighth to play, and when. */
  step = 0;
  next = 0;

  bpm(t: number) {
    if (t >= this.at + this.over) return this.to;
    return this.from * Math.pow(this.to / this.from, (t - this.at) / this.over);
  }
  /** How fast the glide grows: the tempo is from * e^(growth * s). */
  private get growth() {
    return this.over > 0 ? Math.log(this.to / this.from) / this.over : 0;
  }
  private place(t: number) {
    const s = t - this.at;
    const g = this.growth;
    const glide = Math.min(s, this.over);
    const run = g ? (this.from * Math.expm1(g * glide)) / g : this.from * glide;
    return this.eighth + (run + (s - glide) * this.to) / 30;
  }
  private when(eighth: number) {
    const run = (eighth - this.eighth) * 30;
    const g = this.growth;
    const whole = g ? (this.to - this.from) / g : this.from * this.over;
    if (run >= whole) return this.at + this.over + (run - whole) / this.to;
    return (
      this.at + (g ? Math.log1p((run * g) / this.from) / g : run / this.from)
    );
  }
  glide(bpm: number, over: number, now: number) {
    const from = this.bpm(now);
    this.eighth = this.place(now);
    this.from = from;
    this.to = bpm;
    this.at = now;
    this.over = over;
    if (this.next > now) this.next = this.when(this.step);
  }
  /** From the start of a bar. */
  restart(now: number) {
    this.glide(this.to, Math.max(0, this.at + this.over - now), now);
    this.eighth = this.step = 0;
    this.next = now;
  }
  /** Goes on to the next eighth, and gives the time of this one. */
  pass() {
    const t = this.next;
    this.next = this.when(++this.step);
    return t;
  }
}
class Score {
  private out!: import("tone").Gain;
  private T!: Tone;
  private g!: Record<
    "drone" | "pad" | "arp" | "kick" | "bell" | "noise" | "epic",
    import("tone").Gain
  >;
  private filt!: import("tone").Filter;
  private nfilt!: import("tone").Filter;
  private duck!: import("tone").Gain;
  private bg!: import("tone").Gain;
  private quiet!: import("tone").Gain;
  private rest!: import("tone").Gain;
  private resting = false;
  private hushed = false;
  private background = false;
  private asleep = false;
  private sleepTimer = 0;
  private roar!: import("tone").Noise;
  private pulse = new Pulse();
  private bells!: import("tone").PolySynth;
  private sting!: {
    hit: import("tone").MembraneSynth;
    pad: import("tone").PolySynth;
    noise: import("tone").NoiseSynth;
    gain: import("tone").Gain;
  };
  private mix: Mix = MIX.silence;
  private phrase: Phrase = { of: "", semi: 0, chords: [], high: [] };
  private chordIdx = 0;
  private bellP = 0;
  built = false;
  private pending: { s: MusicState; tension: number } | null = null;
  private warp = false;
  private songs: Song[] = [];
  private place: Place | null = null;
  private flavor: Flavor = flavorOf(null);
  private tint: Tint = PLAIN;
  private semi = 0;
  private state: MusicState = "silence";
  private pad!: import("tone").PolySynth;
  private padTone: Flavor["pad"] = "fatsawtooth";
  private arp!: import("tone").Synth;
  private kick!: import("tone").MembraneSynth;
  private brass!: import("tone").PolySynth;
  private drum!: import("tone").MembraneSynth;
  private low = { D1: 0, A1: 0 }; // the drums' notes, Hz
  private drones: import("tone").FatOscillator[] = [];
  private high!: {
    gain: import("tone").Gain;
    osc: import("tone").FatOscillator[];
  };
  private dipper!: import("tone").Gain;
  private swelling = 0;
  private tune: {
    gain: import("tone").Gain;
    bell: import("tone").PolySynth;
    soft: import("tone").PolySynth;
  } | null = null;
  private at = { song: 0, note: 0, start: 0 };

  async build() {
    const T = (this.T = await import("tone"));
    T.setContext(audio.ctx!, true); // (it makes one of its own as it loads, which would run on for nothing)
    // A headset's frames can be long: notes are handed over further ahead there.
    if (VR) T.getContext().lookAhead = 0.3;
    await T.start();
    const out = (this.out = new T.Gain(3)); // synth levels are low; this is the music's overall loudness
    this.duck = new T.Gain(1);
    // (the longer the tail, the more the sound's own thread works at it, all the time: a headset has less to spare)
    const verb = new T.Reverb({
      decay: VR ? 3 : 7,
      wet: 0.45,
      preDelay: 0.03,
    });
    await verb.ready;
    out.chain(verb, this.duck);
    this.bg = new T.Gain(this.background ? 0.5 : 1);
    this.quiet = new T.Gain(this.hushed ? 0 : 1);
    this.rest = new T.Gain(this.resting ? 0 : 1);
    this.dipper = new T.Gain(1);
    this.duck.chain(
      this.bg,
      this.rest,
      this.quiet,
      this.dipper,
      audio.musicBus,
    );
    const mk = () => new T.Gain(0).connect(out);
    this.g = {
      drone: mk(),
      pad: mk(),
      arp: mk(),
      kick: mk(),
      bell: mk(),
      noise: mk(),
      epic: mk(),
    };
    this.filt = new T.Filter(1200, "lowpass", -24);
    this.nfilt = new T.Filter(300, "bandpass");

    // drone: detuned saws on the root and fifth
    this.filt.connect(this.g.drone);
    this.drones = DRONE.map((f) =>
      new T.FatOscillator({
        frequency: f,
        type: "sawtooth",
        count: 3,
        spread: 14,
        volume: -14,
      })
        .connect(this.filt)
        .start(),
    );

    // max Q: a high open fifth that rises and falls with the air's pressure on the ship
    const hg = new T.Gain(0).connect(out);
    this.high = {
      gain: hg,
      osc: ["A4", "E5"].map((f) =>
        new T.FatOscillator({
          frequency: f,
          type: "sawtooth",
          count: 3,
          spread: 30,
          volume: -24,
        })
          .connect(hg)
          .start(),
      ),
    };

    // pad chords
    const pad = new T.PolySynth(T.Synth, {
      oscillator: { type: this.padTone, count: 3, spread: 22 },
      envelope: { attack: 2.5, decay: 1, sustain: 0.8, release: 5 },
      volume: -20,
    });
    const padF = new T.Filter(1200, "lowpass", -24);
    this.padF = padF;
    pad.chain(padF, this.g.pad);
    this.pad = pad;

    // arp + pulse
    const arp = (this.arp = new T.Synth({
      oscillator: { type: "pulse", width: 0.3 } as never,
      envelope: { attack: 0.005, decay: 0.18, sustain: 0, release: 0.1 },
      volume: -16,
    }));
    arp.chain(new T.FeedbackDelay("8n.", 0.35), this.g.arp);
    const kick = (this.kick = new T.MembraneSynth({
      pitchDecay: 0.04,
      octaves: 5,
      envelope: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.2 },
      volume: -8,
    }));
    kick.connect(this.g.kick);

    // epic: brass chord an octave up on each bar, with war drums between the pulses
    const brass = (this.brass = new T.PolySynth(T.Synth, {
      oscillator: { type: "fatsawtooth", count: 3, spread: 30 },
      envelope: { attack: 0.12, decay: 0.5, sustain: 0.6, release: 0.8 },
      volume: -20,
    }));
    brass.chain(new T.Filter(3200, "lowpass"), this.g.epic);
    this.drum = new T.MembraneSynth({
      pitchDecay: 0.05,
      octaves: 4,
      envelope: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.2 },
      volume: -10,
    }).connect(this.g.epic);

    // bells
    this.bells = new T.PolySynth(T.Synth, {
      oscillator: { type: "sine" },
      envelope: { attack: 0.01, decay: 2.5, sustain: 0, release: 3 },
      volume: -16,
    });
    this.bells.connect(this.g.bell);

    // noise: riser / re-entry roar
    this.roar = new T.Noise("pink").connect(this.nfilt).start();
    this.nfilt.Q.value = 1.2;
    this.nfilt.connect(this.g.noise);

    // stingers bypass the state gains
    const sg = new T.Gain(1).connect(out);
    const sverb = new T.Reverb({ decay: 5, wet: 0.5 });
    await sverb.ready;
    sverb.connect(sg);
    this.sting = {
      gain: sg,
      hit: new T.MembraneSynth({
        pitchDecay: 0.08,
        octaves: 6,
        envelope: { attack: 0.002, decay: 1.4, sustain: 0, release: 1 },
        volume: -2,
      }).connect(sg),
      pad: new T.PolySynth(T.Synth, {
        oscillator: { type: "triangle" },
        envelope: { attack: 0.6, decay: 1, sustain: 0.6, release: 4 },
        volume: -14,
      }).connect(sverb),
      noise: new T.NoiseSynth({
        noise: { type: "brown" },
        envelope: { attack: 0.005, decay: 1.8, sustain: 0 },
        volume: -10,
      }).connect(sg),
    };

    this.low.D1 = T.Frequency("D1").toFrequency();
    this.low.A1 = T.Frequency("A1").toFrequency();
    this.phrase = this.phraseOf("calm", 0);
    this.pulse.restart(T.now());
    T.getContext().on("tick", () => this.beat());
    this.built = true;
    if (this.songs.length) this.startSongs();
    if (this.pending) {
      this.set(this.pending.s, this.pending.tension);
      this.pending = null;
    }
    this.heed();
  }

  /** Tone's timer, some twenty times a second (once in a hidden tab): hands over the eighths that fall within its look ahead. */
  private beat() {
    if (this.asleep) return;
    const now = this.T.now();
    while (this.pulse.next < now) {
      const s = this.pulse.step;
      this.eighth(s, this.pulse.pass(), 60 / this.pulse.bpm(now));
    }
  }
  /** What falls on an eighth. `beat`: a beat's length by now, s. */
  private eighth(s: number, time: number, beat: number) {
    const { pad, arp, kick, epic = 0 } = this.mix;
    const { chords, high } = this.phrase;
    if (s % CHORD === 0 && pad >= 0.01)
      this.pad.triggerAttackRelease(
        chords[this.chordIdx++ % chords.length],
        CHORD_BEATS * beat,
        time,
        0.6,
      );
    const chord = high[(this.chordIdx + high.length - 1) % high.length];
    const k = s % 8;
    if (epic > 0.02) {
      if (k === 0) this.brass.triggerAttackRelease(chord, 2 * beat, time, 0.6);
      if (k === 3 || k >= 6)
        this.drum.triggerAttackRelease(
          this.low.A1,
          beat / 4,
          time,
          k === 7 ? 0.9 : 0.6,
        );
    }
    if (arp > 0.02)
      this.arp.triggerAttackRelease(
        chord[ARP[k] % chord.length],
        beat / 4,
        time,
        k % 4 === 0 ? 0.7 : 0.4,
      );
    if (kick > 0.02) this.thump(k, time, beat);
    if (s % 4 === 0 && this.bellP > 0 && Math.random() < this.bellP)
      this.bells.triggerAttackRelease(
        this.shift(
          this.scale()[Math.floor(Math.random() * this.scale().length)],
          this.semi + this.tint.octave,
        ),
        2 * beat,
        time,
        0.4 + Math.random() * 0.3,
      );
  }
  private thump(k: number, time: number, beat: number) {
    const { D1 } = this.low;
    if (DRIVEN.has(this.state)) {
      const hit = this.flavor.drums[k];
      if (hit) this.kick.triggerAttackRelease(D1, beat / 2, time, hit);
    } else if (k % 4 === 0)
      this.kick.triggerAttackRelease(D1, beat / 2, time, 0.9);
    else if (k % 4 === 1)
      this.kick.triggerAttackRelease(D1, beat / 4, time, 0.5); // lub-dub while tense
  }
  /** Some beats, in seconds, at the tempo of now. */
  private len(beats: number) {
    return (beats * 60) / this.pulse.bpm(this.T.now());
  }

  /** Can any of it be heard? */
  private get heard() {
    const { muted, master, music } = audio.settings;
    return !this.hushed && !this.resting && !muted && master > 0 && music > 0;
  }
  /** What decides whether it is heard has changed. Unheard for a while, it stops: its oscillators and reverbs are work all the time. */
  heed() {
    if (!this.built) return;
    if (this.heard) this.rouse();
    else if (!this.asleep && !this.sleepTimer)
      this.sleepTimer = window.setTimeout(() => this.sleep(), UNHEARD * 1000);
  }
  /** What runs all the time. The rest is played by the pulse, and a reverb without input goes idle. */
  private get always() {
    return [...this.drones, ...this.high.osc, this.roar];
  }
  private sleep() {
    this.sleepTimer = 0;
    this.asleep = true;
    const t = this.T.immediate();
    for (const s of this.always) s.stop(t);
  }
  /** Levels, keys and tempo were set all along, so it comes back as it should be by now, from the start of a bar. */
  private rouse() {
    clearTimeout(this.sleepTimer);
    this.sleepTimer = 0;
    if (!this.asleep) return;
    this.asleep = false;
    const t = this.T.immediate(); // at once, while whatever silenced it is still down: no click
    for (const s of this.always) s.start(t);
    void this.T.start();
    this.pulse.restart(this.T.now());
  }
  private padF!: import("tone").Filter;

  private shift(note: string, semi: number) {
    return semi ? this.T.Frequency(note).transpose(semi).toNote() : note;
  }
  private phraseOf(of: Mix["chords"], semi: number): Phrase {
    const chords = CHORDS[of].map((c) => c.map((n) => this.shift(n, semi)));
    const high = chords.map((c) =>
      c.map((n) => this.T.Frequency(this.shift(n, 12)).toFrequency()),
    );
    return { of, semi, chords, high };
  }
  private scale() {
    return this.tint.scale ?? this.flavor.scale;
  }

  /** The world (and season) the ship is at; null in the editor and on the splash. */
  setPlace(p: Place | null) {
    if (
      p?.world === this.place?.world &&
      p?.season === this.place?.season &&
      !p === !this.place
    )
      return;
    this.place = p;
    if (last) this.set(last.s, last.tension);
  }

  /** Crossfade to a state. `tension` (0..1): how far along the countdown is, or how hard the ascent or landing is pulling. */
  set(s: MusicState, tension = 0) {
    last = { s, tension };
    if (!this.built) {
      this.pending = { s, tension };
      return;
    }
    const m = (this.mix = { ...MIX[s] });
    if (s === "countdown") {
      // the sequence builds: heartbeat, riser, arp and brightness all follow it
      m.kick = 0.15 + 0.8 * tension;
      m.noise = 0.05 + 0.5 * tension;
      m.arp = 0.6 * tension;
      m.cut = 400 + 2600 * tension;
      m.noiseCut = 200 + 2500 * tension;
      m.bpm = 80 + 20 * tension;
      m.fade = 0.4;
    }
    if (s === "ascent" || s === "landing") {
      // the harder the acceleration, the bigger it gets
      m.epic = 0.35 + 0.9 * tension;
      m.drone += 0.3 * tension;
      m.arp += 0.35 * tension;
      m.kick += 0.5 * tension;
      m.noise += 0.15 * tension;
      m.cut += 2500 * tension;
      m.bpm += 14 * tension;
      m.fade = Math.min(m.fade, 0.8);
    }
    if (this.songs.length) {
      m.epic = m.pad = m.arp = m.bell = m.kick = m.bellP = 0;
      m.drone *= 0.35;
    } // the tune has the stage
    this.state = s;
    const here = WORLDLY.has(s) ? this.place : null;
    const fl = (this.flavor = flavorOf(here));
    const tint = (this.tint =
      here?.season && SEASONAL.has(s) ? SEASONS[here.season] : PLAIN);
    m.bpm *= fl.bpm * tint.bpm;
    m.cut *= fl.cut * tint.cut;
    m.bellP *= fl.bells * tint.bells;
    m.drone *= tint.drone;
    m.noise += tint.wind;
    const semi = fl.semi + tint.semi;
    const moved = semi !== this.semi;
    this.semi = semi;
    if (m.chords !== this.phrase.of || semi !== this.phrase.semi)
      this.phrase = this.phraseOf(m.chords, semi);
    this.bellP = m.bellP * (this.warp ? 0.3 : 1);
    if (fl.pad !== this.padTone) {
      this.padTone = fl.pad;
      this.pad.set({ oscillator: { type: fl.pad } });
    }
    if (moved) {
      // a new key: don't leave the old chord sounding under it
      this.pad.releaseAll();
      this.high.osc.forEach((o, i) =>
        o.frequency.rampTo(
          this.T.Frequency(["A4", "E5"][i]).transpose(semi).toFrequency(),
          2,
        ),
      );
      this.drones.forEach((o, i) =>
        o.frequency.rampTo(
          this.T.Frequency(DRONE[i]).transpose(semi).toFrequency(),
          2,
        ),
      );
      if (m.pad > 0 && !this.asleep)
        this.pad.triggerAttackRelease(
          this.phrase.chords[0],
          this.len(CHORD_BEATS),
          undefined,
          0.6,
        );
    }
    const f = m.fade;
    this.g.drone.gain.rampTo(m.drone, f);
    this.g.pad.gain.rampTo(m.pad, f);
    this.g.arp.gain.rampTo(m.arp, f);
    this.g.kick.gain.rampTo(m.kick, f);
    this.g.bell.gain.rampTo(m.bell, f);
    this.g.noise.gain.rampTo(m.noise, f);
    this.g.epic.gain.rampTo(m.epic ?? 0, f);
    this.filt.frequency.rampTo(m.cut * 0.6, f);
    this.padF.frequency.rampTo(m.cut, f);
    this.nfilt.frequency.rampTo(m.noiseCut, f);
    this.pulse.glide(m.bpm, Math.max(f, 1), this.T.now());
  }

  /** Play these tunes in place of the score's pads and bells; null: back to the score. The same list carries on where it is. */
  setSongs(list: Song[] | null) {
    const next = list ?? [];
    const same =
      next.map((s) => s.name).join() === this.songs.map((s) => s.name).join();
    if (same) return;
    this.songs = next;
    if (!this.built) return;
    if (next.length) this.startSongs();
    else {
      this.tune?.gain.gain.rampTo(0, 1.5);
      this.tune?.bell.releaseAll();
      this.tune?.soft.releaseAll();
    }
    if (last) this.set(last.s, last.tension);
  }
  private startSongs() {
    const T = this.T;
    if (!this.tune) {
      const gain = new T.Gain(0).connect(this.out);
      this.tune = {
        gain,
        bell: new T.PolySynth(T.FMSynth, {
          harmonicity: 3.01,
          modulationIndex: 5,
          envelope: { attack: 0.004, decay: 1.6, sustain: 0.05, release: 1.4 },
          modulationEnvelope: {
            attack: 0.002,
            decay: 0.35,
            sustain: 0,
            release: 0.4,
          },
          volume: -17,
        }).connect(gain),
        soft: new T.PolySynth(T.Synth, {
          oscillator: { type: "triangle" },
          envelope: { attack: 0.25, decay: 0.6, sustain: 0.5, release: 1.6 },
          volume: -25,
        }).connect(gain),
      };
      // Notes are handed over a little ahead of time; a hidden tab's timers run only once a second.
      setInterval(() => this.playSongs(), 250);
    }
    this.tune.gain.gain.rampTo(1, 2);
    this.at = { song: 0, note: 0, start: T.now() + 1.5 };
  }
  private playSongs() {
    if (this.hushed || this.asleep) return;
    const now = this.T.now();
    for (;;) {
      const s = this.songs[this.at.song % Math.max(1, this.songs.length)];
      if (!s) return;
      const beat = 60 / s.bpm;
      const n = s.notes[this.at.note];
      if (!n) {
        // a breath, then the next
        const next = this.at.start + s.beats * beat + 2.5;
        if (next > now + 1.5) return;
        this.at = { song: this.at.song + 1, note: 0, start: next };
        continue;
      }
      const t = this.at.start + n[0] * beat;
      if (t < now - 3) {
        this.at.start += now + 0.3 - t;
        continue;
      } // the page was asleep: carry on from here
      if (t > now + 1.5) return;
      this.at.note++;
      if (t >= now) {
        this.tune![n[3] ?? "bell"].triggerAttackRelease(
          n[1],
          n[2] * beat * 0.95,
          t,
          n[3] === "soft" ? 0.5 : 0.6,
        );
      }
    }
  }

  /** Silent while a recorded song plays. Tunes go on with the next one afterwards. */
  hush(on: boolean) {
    this.hushed = on;
    if (!this.built) return;
    this.quiet.gain.rampTo(on ? 0 : 1, on ? 0.4 : 2);
    this.heed();
    if (on) this.tune?.bell.releaseAll();
    else if (this.songs.length)
      this.at = { song: this.at.song + 1, note: 0, start: this.T.now() + 1.5 };
  }

  /** 0..1: the swell under max Q. */
  swell(x: number) {
    const q = Math.round(x * 20) / 20;
    if (!this.built || q === this.swelling) return;
    this.swelling = q;
    this.high.gain.gain.rampTo(0.8 * q, 0.4);
  }

  /** Make room for a loud effect: down a little, then back. */
  dip() {
    if (!this.built) return;
    const g = this.dipper.gain;
    const t = this.T.now();
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.55, t, 0.04);
    g.setTargetAtTime(1, t + 0.8, 0.5);
  }

  /** A break: fade the score out for a while (slowly), and back in. */
  setResting(on: boolean) {
    if (on === this.resting) return;
    this.resting = on;
    if (!this.built) return;
    this.rest.gain.rampTo(on ? 0 : 1, on ? 8 : 2);
    this.heed();
  }

  /** Tab or window not focused, or the Escape menu open: music at half level. */
  setBackground(on: boolean) {
    if (on === this.background) return;
    this.background = on;
    if (this.built) this.bg.gain.rampTo(on ? 0.5 : 1, 0.5);
  }

  /** Time warp: duck the whole score and thin the bells. */
  setWarp(on: boolean) {
    if (on === this.warp) return;
    this.warp = on;
    this.bellP = this.mix.bellP * (on ? 0.3 : 1);
    if (this.built) this.duck.gain.rampTo(on ? 0.3 : 1, 1.5);
  }

  play(s: Sting) {
    if (!this.built) return;
    if (this.asleep) {
      // (a break may end with this very moment; if it doesn't, it stops again)
      this.rouse();
      this.heed();
    }
    const { hit, pad, noise } = this.sting;
    const T = this.T;
    const t = T.now();
    switch (s) {
      case "maxq":
        noise.triggerAttackRelease(this.len(4), t, 0.5);
        hit.triggerAttackRelease("A1", this.len(2), t, 0.7);
        break;
      case "meco":
        pad.triggerAttackRelease(
          ["D3", "A3", "E4"].map((n) => this.shift(n, this.semi)),
          this.len(8),
          t,
          0.7,
        );
        break;
      case "space":
        [0, 1, 2, 3, 4, 5].forEach((k) =>
          this.bells.triggerAttackRelease(
            this.shift(this.scale()[k % this.scale().length], this.semi + 12),
            this.len(2),
            t + k * 0.16,
            0.3 + k * 0.07,
          ),
        );
        break;
      case "chute":
        pad.triggerAttackRelease(
          ["G3", "B3", "D4", "A4"].map((n) => this.shift(n, this.semi)),
          this.len(4),
          t,
          0.45,
        );
        this.bells.triggerAttackRelease(
          this.shift("D5", this.semi),
          this.len(4),
          t + 0.3,
          0.4,
        );
        break;
      case "liftoff":
        hit.triggerAttackRelease("D1", this.len(2), t, 1);
        noise.triggerAttackRelease(this.len(2), t, 0.6);
        break;
      case "orbit":
        [0, 2, 4, 6].forEach((k, i) =>
          this.bells.triggerAttackRelease(
            this.shift(this.scale()[k % this.scale().length], this.semi),
            this.len(4),
            t + i * 0.35,
            0.6,
          ),
        );
        pad.triggerAttackRelease(
          ["D3", "A3", "F#4"].map((n) => this.shift(n, this.semi)),
          this.len(8),
          t,
          0.5,
        );
        break;
      case "landed":
        pad.triggerAttackRelease(
          ["D3", "A3", "D4", "F#4", "A4"].map((n) => this.shift(n, this.semi)),
          this.len(8),
          t,
          0.6,
        );
        this.bells.triggerAttackRelease(
          this.shift("D5", this.semi),
          this.len(4),
          t + 0.5,
          0.5,
        );
        break;
      case "crash": // short dark sting, then the director drops to silence
        hit.triggerAttackRelease("A0", this.len(4), t, 1);
        noise.triggerAttackRelease(this.len(4), t, 1);
        pad.triggerAttackRelease(
          ["D2", "Eb2", "A2", "Ab2"],
          this.len(2),
          t + 0.05,
          0.9,
        );
        break;
    }
  }
}

export const score = new Score();
