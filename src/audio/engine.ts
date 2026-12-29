import { assetUrl } from "../assetUrl";
import { swapSound } from "../gate/page";
import { pluginSounds } from "../plugins/files";
import { LIGHT } from "../quality";
import { VR } from "../render/vrLog";
import { comes } from "../waiting";
/**
 * Web Audio core: context + unlock, bus graph, sample loading, one-shots, crossfaded loops,
 * volume / mute / pause. Nothing here knows about the game; src/audio/world.ts maps game state onto it.
 *
 * Bus graph:  <bus>.hull ─┐
 *             <bus>.ext ─ extFilter ─ air ─┴─ <bus> ─┬─ world ─┐
 *   (bus = engines | ship | atmos | effects | ambience)        ├─ master ─ limiter ─ out
 *   engines and ship each by a panner of its own, from the ship ┤ (what has a place of its own skips it)
 *   ui ───────────────────────────────────────────────────────┘
 * `hull` is structure-borne sound (audible in vacuum); `ext` is air-borne (scaled by `setAir`).
 * The ship's and engines' `hull` passes a filter and a gain of its own on the way (`frame`).
 */
/** `ship`: the ship's own noises; `effects`: what is at your ears. Both follow the effects volume. */
export type BusName =
  "engines" | "ship" | "atmos" | "effects" | "ambience" | "ui";
export type Route = "hull" | "ext";
const WORLD_BUSES: BusName[] = [
  "engines",
  "ship",
  "atmos",
  "effects",
  "ambience",
];
/** Of what comes from the ship: the share that is panned. The rest reaches both ears, so neither goes dead. */
const PANNED = 0.75;
/** And of the engines in a headset, heard from their own place while in or next to them. */
const BEHIND_SEAT = 0.5;
/** m: the ship's two panners are moved only by more than this. */
const SHIP_MOVED = 0.05;
/** The ship's buses have a twin past the spot, for what has a place of its own: placed once, not twice. */
type BusKey = BusName | "ship+" | "engines+";
const LS_KEY = "spacerace.audio";
/** Safari's kind of sound for the page (only Safari has this): none until there is sound here. */
let session: { type: string } | undefined;
let talking = false;
/** Everything with a slider is off: other apps' sound then plays on, and the ringer switch counts. */
let silent = false;
function sessionKind() {
  if (session)
    session.type = talking
      ? "play-and-record"
      : silent
        ? "ambient"
        : "playback";
}
/** A microphone is wanted or on (which needs a kind of its own), or no longer. */
export function micSession(on: boolean) {
  talking = on;
  sessionKind();
}

interface Settings {
  master: number;
  effects: number;
  ambience: number;
  ui: number;
  music: number;
  voiceVol: number;
  muted: boolean;
  voice: boolean;
  /** The watch speaks what it is told (watchVoice.ts). */
  watchSpeaks: boolean;
}
interface Entry {
  files: string[];
  loop: boolean;
  duration: number;
  gain: number;
}
/** A place in the scene. */
export interface Point {
  x: number;
  y: number;
  z: number;
}
export interface PlayOpts {
  bus?: BusName;
  route?: Route;
  gain?: number;
  rate?: number;
  jitter?: number;
  delay?: number;
  out?: AudioNode;
  /** where it comes from (see `listen`) */ at?: Point;
  /** Something that happens there: muffled when it is behind, where HRTF does not say that. */
  event?: boolean;
}

export interface BurstOpts {
  /** as `blastGrade` says: how hard, which is how fast the parts fly */ grade?:
    0 | 1 | 2;
  /** there is air to carry it: its clips are air-borne, else through the structure */ air?: boolean;
  bus?: BusName;
  /** it is the ship one is aboard */ aboard?: boolean;
}
/** A blast: the clips of one explosion, sharing their panners. */
export interface Burst {
  /** From where it went off. */
  play(id: string, o?: PlayOpts): GainNode | null;
  /** From a part flying off, each in turn: a later blast, debris, fire. */
  fling(id: string, o?: PlayOpts): GainNode | null;
}
/** A sound that goes into something other than its bus: asked when it starts, for where and for what to call when it is over. */
interface Struck extends PlayOpts {
  into?: (long: number, delay: number) => [to: AudioNode, done: () => void];
}
/** Of a blast: flying parts at most (2 in a headset and at the lowest level), and blasts that have any at once. */
const PARTS = 3;
const PARTS_VR = 2;
const FLYING_MAX = 2;
/** A blast within this far (m), or aboard, is all round from the start; further off it widens to that over WIDEN s. */
const NEAR_BLAST = 30;
const WIDE = 0.6;
const WIDEN = 1.5;
/** A flying part: its panner, and the way it goes. */
interface Part extends Placed {
  way: Point;
  speed: number;
  from: number;
  live: number;
}
/**
 * What a source's loudness does with distance: `voice` by hand (see `voiceGain`), `aboard` (a voice in the same ship)
 * nothing, the others as the panner's own. `worn`: a voice on one's own body (the watch): nothing either, never HRTF,
 * and in both ears as well as panned. `panel`: as loud as a thing, but never HRTF: the voices keep those.
 */
export type SourceKind =
  "ship" | "thing" | "voice" | "aboard" | "worn" | "panel";
/** A sound with a place that moves: connect to `input`, call `move` as it goes, `stop` when done. */
export interface Source {
  input: AudioNode;
  move(at: Point): void;
  stop(): void;
}
/** Of a voice: loud close up, 1 at 3 m, quiet by 15 m, gone by 30 m. */
function voiceGain(d: number): number {
  if (d < 1) return 1.6;
  if (d < 3) return 1.6 - 0.3 * (d - 1);
  if (d < 15) return 1 - (0.85 * (d - 3)) / 12;
  if (d < 30) return 0.15 * (1 - (d - 15) / 15);
  return 0;
}
/** Of a `worn` source: the share that is panned. */
const WORN_PANNED = 0.6;
/** HRTF is dear: where it is (`cheap`), only this many sources get it. */
const HRTF_MAX_VR = 4;
/** And this many of a blast's panners, until what it costs there has been measured. */
const HRTF_EVENTS_VR = 0;
/** The cabin's room: how long it rings (s), and how much of what is at one's ears goes into it. */
const ROOM_LONG = 0.3;
const ROOM_SHARE = 0.2;

/** Something heard from `rel`, a place relative to the listener's head in the scene's axes. HRTF, or equal power where there is no time for it. */
function panner(ctx: BaseAudioContext, rel: Point, hrtf = true): PannerNode {
  return new PannerNode(ctx, {
    panningModel: hrtf ? "HRTF" : "equalpower",
    distanceModel: "inverse",
    refDistance: 1,
    rolloffFactor: 0.5,
    positionX: rel.x,
    positionY: rel.y,
    positionZ: rel.z,
  });
}

/** Turn the listener as a camera is turned (its world matrix). It stays at the origin: places are given relative to it. */
export function face(ctx: BaseAudioContext, m: ArrayLike<number>) {
  const l = ctx.listener;
  if (!l.forwardX) {
    l.setOrientation(-m[8], -m[9], -m[10], m[4], m[5], m[6]);
    return;
  }
  l.forwardX.value = -m[8];
  l.forwardY.value = -m[9];
  l.forwardZ.value = -m[10];
  l.upX.value = m[4]!;
  l.upY.value = m[5]!;
  l.upZ.value = m[6]!;
}

/** s: a sound that had to be loaded first is still played if it is no later than this. */
const LATE = 0.33;
/** What goes on and on starts when it is to be louder than this, and stops once it has been quieter than GONE for REST s. */
const FAINT = 0.01;
const GONE = 0.005;
const REST = 1.5;
/** Decoded sounds of more bytes than this are let go when nobody has needed them for KEEP ms. The small ones stay. */
const BIG = 400_000;
/** On a phone, decoded sound is kept to about this many bytes. */
const MOST = 100_000_000;
const KEEP = 180_000;
/** ms between looks at what can be let go. */
const TIDY = 10_000;
/** HRTF is for what is long enough (s) and near enough (m) for its place to be made out. */
const HRTF_LONG = 1.5;
const HRTF_NEAR = 6;
/** At once, at most: panners of what is soon over, and of events the filters for being behind. Past that: none, nothing waits. */
const SHORT_MAX = 12;
const BEHIND_MAX = 6;
/** Hz: the top of what is heard from the side, and from dead astern, where it is also this many dB quieter. */
const SIDE_HZ = 16_000;
const ASTERN_HZ = 1800;
const ASTERN_DB = 3;
/** An event's filter for being behind: `rel` is where the event is from the head, `hz` what was last set. */
interface Behind {
  rel: Point;
  filter: BiquadFilterNode;
  level: GainNode;
  hz: number;
}
/** m: a panner is moved only by more than this. */
const MOVED = 0.01;
/** A panner, and where it was last put. */
interface Placed {
  pan: PannerNode;
  put?: Point;
}
/** Every write to a panner costs the sound's own thread: none for what stands still. */
function put(s: Placed, p: Point, past = MOVED) {
  const was = s.put;
  if (was && Math.hypot(p.x - was.x, p.y - was.y, p.z - was.z) < past) return;
  // (a copy: the caller's point may be a scratch one)
  if (was) {
    was.x = p.x;
    was.y = p.y;
    was.z = p.z;
  } else s.put = { x: p.x, y: p.y, z: p.z };
  s.pan.positionX.value = p.x;
  s.pan.positionY.value = p.y;
  s.pan.positionZ.value = p.z;
}
function setModel(pan: PannerNode, hrtf: boolean) {
  const to = hrtf ? "HRTF" : "equalpower";
  if (pan.panningModel !== to) pan.panningModel = to;
}
/** A source as it is kept: `g` is the loudness last set. */
interface Sounding extends Placed {
  kind: SourceKind;
  at: Point;
  gain: GainNode;
  g?: number;
}
/** One of the ship's two panners, with the share that is panned and the share that reaches both ears. */
interface Aboard extends Placed {
  into: GainNode;
  panned: GainNode;
  both: GainNode;
  share?: number;
}
function aboard(ctx: AudioContext, dest: AudioNode): Aboard {
  // Stereo in, so that straight ahead it sounds as it would without one.
  const pan = new PannerNode(ctx, {
    panningModel: "equalpower",
    rolloffFactor: 0, // direction only: how loud for the distance is world.ts's
    channelCount: 2,
    channelCountMode: "explicit",
  });
  const panned = ctx.createGain();
  panned.gain.value = PANNED;
  pan.connect(panned).connect(dest);
  const both = ctx.createGain();
  both.gain.value = 1 - PANNED;
  both.connect(dest);
  const into = ctx.createGain();
  into.connect(pan);
  into.connect(both);
  return { into, pan, panned, both };
}
class Bus {
  readonly input: GainNode; // the bus gain
  readonly hull: GainNode;
  readonly ext: GainNode; // feeds extFilter → air → input
  readonly extFilter: BiquadFilterNode;
  readonly air: GainNode;
  /** What `hull` passes on a bus of the ship's own noises: see `AudioEngine.frame`. */
  readonly frame?: { filter: BiquadFilterNode; gain: GainNode };
  constructor(ctx: AudioContext, dest: AudioNode, framed = false) {
    this.input = ctx.createGain();
    this.hull = ctx.createGain();
    this.ext = ctx.createGain();
    this.extFilter = ctx.createBiquadFilter();
    this.extFilter.type = "lowpass";
    this.extFilter.frequency.value = 14000;
    this.extFilter.Q.value = 0.5;
    this.air = ctx.createGain();
    if (framed) {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = ctx.sampleRate / 2; // (all of it passes)
      filter.Q.value = 0.5;
      const gain = ctx.createGain();
      this.hull.connect(filter).connect(gain).connect(this.input);
      this.frame = { filter, gain };
    } else this.hull.connect(this.input);
    this.ext.connect(this.extFilter).connect(this.air).connect(this.input);
    this.input.connect(dest);
  }
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  settings: Settings = {
    master: 0.8,
    effects: 1,
    ambience: 0.8,
    ui: 0.8,
    music: 0.8,
    voiceVol: 1,
    muted: false,
    voice: false,
    watchSpeaks: false,
  };
  private master!: GainNode;
  private world!: GainNode;
  /** All of the game's own sound, the voices aside: shut while the page is hidden. */
  private game!: GainNode;
  /** Music bus (src/music): past the world's level, so it ignores the pause fade and warp duck. */
  musicBus!: GainNode;
  /** Mission Control voice (src/audio/voice.ts): straight into master, own slider, ignores the pause fade. */
  voiceBus!: GainNode;
  private buses = new Map<BusKey, Bus>();
  /** Where the ship's own noises come from, relative to the listener, and its engines'. */
  private spot!: Aboard;
  private drive!: Aboard;
  /** A headset session is on (given to `listen`). */
  private headset = false;
  private sources = new Set<Sounding>();
  /** When the sources were last ranked for HRTF; -Infinity: at the next look; Infinity: they are not ranked. */
  private ranked = Infinity;
  private index: Record<string, Entry> = {};
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<void>>();
  /** Files to be loaded, in this order, one after another; true: to be kept in mono. */
  private queue = new Map<string, boolean>();
  private busy = false;
  /** A mod's sounds as they came, not decoded: any of them may be asked for at any moment. */
  private packed = new Map<string, Promise<ArrayBuffer>>();
  /** The sounds needed now or soon, by how their ids start: when that was last said (ms). Infinity: by `keep`, until it says otherwise. */
  private wants = new Map<string, number>();
  /** When a file was last needed or heard, ms. */
  private used = new Map<string, number>();
  /** When one of these was last played late, ms (see `playLate`). */
  private lateAt = new Map<string, number>();
  /** Ids that have been played late, each said once in the console. */
  private unready = new Set<string>();
  private paused = false;
  private ticks = new Set<() => void>();
  private ticker = 0;
  private indexP: Promise<void> | null = null;

  constructor() {
    try {
      Object.assign(
        this.settings,
        JSON.parse(localStorage.getItem(LS_KEY) ?? "{}"),
      );
    } catch {
      /* ignore */
    }
    // Unlock on the first gesture if the splash was skipped.
    const first = () => {
      this.unlock();
      removeEventListener("pointerdown", first, true);
      removeEventListener("keydown", first, true);
    };
    addEventListener("pointerdown", first, true);
    addEventListener("keydown", first, true);
    // After a long spell in the background the browser can leave the context suspended (iOS: 'interrupted')
    // and refuse to resume without a gesture, so every tap or key press wakes it.
    const wake = () => {
      if (this.unlocked && this.ctx && this.ctx.state !== "running")
        void this.ctx.resume();
    };
    for (const ev of ["pointerdown", "pointerup", "keydown"])
      addEventListener(ev, wake, true);
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      this.game.gain.value = document.hidden ? 0 : 1;
      if (document.hidden) {
        if (!this.holders.size) void this.ctx.suspend();
      } else if (this.unlocked) void this.ctx.resume();
    });
  }

  private holders = new Set<string>();
  /** A player's voice is heard through the context: while somebody holds it for one, a hidden page isn't suspended. */
  onCall(on: boolean, who = "call") {
    if (on) this.holders.add(who);
    else this.holders.delete(who);
    if (!this.ctx || !this.unlocked || !document.hidden) return;
    void (this.holders.size ? this.ctx.resume() : this.ctx.suspend());
  }

  private unlocked = false;
  private unlockFns: (() => void)[] = [];
  /** Run `fn` once audio is unlocked (immediately if it already is). */
  onUnlock(fn: () => void) {
    if (this.unlocked) fn();
    else this.unlockFns.push(fn);
  }
  get ready() {
    return !!this.ctx && this.unlocked;
  }

  /** How the sound is doing, for the headset's reports: its buffer, and the dropouts where the browser counts them. */
  get health() {
    const c = this.ctx;
    if (!c) return "off";
    // (not in every browser, nor in TypeScript's idea of one)
    const counted: {
      playbackStats?: { underrunEvents?: number };
      playoutStats?: { fallbackFramesEvents?: number };
    } = c as object;
    const lost =
      counted.playbackStats?.underrunEvents ??
      counted.playoutStats?.fallbackFramesEvents;
    const ms = (s: number) => Math.round((s || 0) * 1000);
    return `${c.state} ${ms(c.baseLatency)}+${ms(c.outputLatency)} ms, ${lost ?? "?"} dropouts`;
  }
  /** Call from a user gesture (the splash Start button). Safe to call repeatedly. */
  unlock() {
    if (!this.ctx) this.build();
    const ctx = this.ctx!;
    void ctx.resume();
    if (!this.unlocked) {
      // Safari: a silent buffer started inside the gesture fully unlocks output.
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, 22050);
      s.connect(ctx.destination);
      s.start();
      this.unlocked = true;
      void this.loadIndex();
      window.setInterval(() => this.tidy(), TIDY);
      this.unlockFns.forEach((f) => f());
      this.unlockFns = [];
    }
  }

  private build() {
    // An iPhone's ringer switch silences a page unless it says its sound is for playing. (Only Safari has this.)
    session = (navigator as { audioSession?: { type: string } }).audioSession;
    // A headset is busy enough to leave a short buffer unfilled, which crackles: it gets a longer one, 80 ms. Elsewhere it is worked
    // out in bigger pieces than it has to be: about 16 ms later, for a third less work in all while music plays (a phone's heat).
    const ctx = (this.ctx = new AudioContext({
      latencyHint: VR ? 0.08 : "playback",
    }));
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(limiter);
    this.game = ctx.createGain();
    this.game.gain.value = document.hidden ? 0 : 1;
    this.game.connect(this.master);
    this.world = ctx.createGain();
    this.world.gain.value = this.level;
    this.world.connect(this.game);
    this.spot = aboard(ctx, this.world);
    this.drive = aboard(ctx, this.world);
    for (const n of WORLD_BUSES) {
      const to =
        n === "ship"
          ? this.spot.into
          : n === "engines"
            ? this.drive.into
            : this.world;
      this.buses.set(n, new Bus(ctx, to, n === "ship" || n === "engines"));
    }
    this.buses.set("ship+", new Bus(ctx, this.world, true));
    this.buses.set("engines+", new Bus(ctx, this.world, true));
    this.buses.set("ui", new Bus(ctx, this.game));
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.game);
    this.voiceBus = ctx.createGain();
    this.voiceBus.connect(this.master);
    this.applySettings();
  }

  // ── settings ────────────────────────────────────────────────────────────────
  setVolume(
    k: "master" | "effects" | "ambience" | "ui" | "music" | "voiceVol",
    v: number,
  ) {
    this.settings[k] = Math.max(0, Math.min(1, v));
    this.applySettings();
    this.save();
  }
  setVoice(on: boolean) {
    this.settings.voice = on; // (the world keeps it: src/app/flightHelp.ts)
  }
  setWatchSpeaks(on: boolean) {
    this.settings.watchSpeaks = on;
    this.save();
  }
  setMuted(m: boolean) {
    this.settings.muted = m;
    this.applySettings();
    this.save();
  }
  private save() {
    try {
      const { voice: _voice, ...rest } = this.settings;
      localStorage.setItem(LS_KEY, JSON.stringify(rest));
    } catch {
      /* ignore */
    }
  }
  private applySettings() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = this.settings;
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.master ** 2, t, 0.05); // squared: perceptual taper
    const bus = (n: BusKey, v: number) =>
      this.buses.get(n)!.input.gain.setTargetAtTime(v ** 2, t, 0.05);
    bus("engines", s.effects);
    bus("atmos", s.effects);
    bus("effects", s.effects);
    bus("ship", s.effects);
    bus("engines+", s.effects);
    bus("ship+", s.effects);
    bus("ambience", s.ambience);
    bus("ui", s.ui);
    this.musicBus.gain.setTargetAtTime(s.music ** 2, t, 0.05);
    this.voiceBus.gain.setTargetAtTime(s.voiceVol ** 2, t, 0.05);
    // (the interface's own sounds and warnings don't count: they have no slider)
    silent = this.off || !(s.effects || s.ambience || s.music || s.voiceVol);
    sessionKind();
    this.pump(); // (it waits while the sound is off)
    this.onLevels();
  }
  /** Muted, or turned down to nothing. */
  private get off() {
    return this.settings.muted || !this.settings.master;
  }
  /** Is nothing on this bus heard just now? What goes on and on needn't run then. */
  deaf(bus: BusName) {
    const s = this.settings;
    if (this.off) return true;
    if (bus === "ui") return !s.ui;
    if (this.paused || this.covered) return true;
    return !(bus === "ambience" ? s.ambience : s.effects);
  }
  /** Told when a volume or the mute has changed. */
  onLevels: () => void = () => {};
  /** The Escape menu: world sound fades out and back, UI keeps working. */
  pause(on: boolean) {
    this.paused = on;
    if (this.ctx)
      this.world.gain.setTargetAtTime(
        on ? 0 : this.level,
        this.ctx.currentTime,
        0.06,
      );
  }
  get isPaused() {
    return this.paused;
  }
  private duck = 1;
  private talking = 1;
  private air = 1;
  private get level() {
    return this.covered ? 0 : this.duck * this.talking * this.air;
  }
  private relevel(seconds: number) {
    if (this.ctx && !this.paused)
      this.world.gain.setTargetAtTime(
        this.level,
        this.ctx.currentTime,
        seconds,
      );
  }
  /** There is no picture yet, or it has only just come: the world is silent, and lines and songs wait (app/inOut.ts). */
  covered = false;
  private waiting: (() => void)[] = [];
  cover(on: boolean) {
    if (on === this.covered) return;
    this.covered = on;
    this.relevel(on ? 0.02 : 0.5);
    if (!on) for (const f of this.waiting.splice(0)) f();
  }
  /** At once, or as soon as the picture is there. */
  whenSeen(f: () => void) {
    if (this.covered) this.waiting.push(f);
    else f();
  }
  /** Where the air is pumped out, all the world's sound goes quiet with it: 1 = not at all. */
  thin(k: number) {
    if (k === this.air) return;
    this.air = k;
    this.relevel(0.1);
  }
  /** Everything in the world is quieter during a call, or an engine would drown it out. */
  setTalking(on: boolean) {
    this.talking = on ? 0.3 : 1;
    this.relevel(0.2);
  }
  /** For a voice that doesn't come through here, 0 to 1. */
  get callVolume() {
    const s = this.settings;
    return s.muted ? 0 : (s.master * s.voiceVol) ** 2;
  }
  /** Time-warp ducking of the world bus (1 = none). Ignored while paused. */
  setWarpDuck(d: number) {
    if (!this.ctx || d === this.duck) return;
    this.duck = d;
    this.relevel(0.2);
  }

  /** 0 = vacuum … 1 = sea level. Thins and muffles every air-borne (`ext`) route; `hull` is untouched. inside: heard through the cabin wall. */
  setAir(air: number, inside = false) {
    // (a number that isn't one throws in the audio, and stops the picture with it: what was heard stays)
    if (!this.ctx || !Number.isFinite(air)) return;
    const a = Math.max(0, Math.min(1, air));
    this.inside = inside;
    this.furnish();
    // (asked at every mix: nothing is written for what has not changed)
    if (inside === this.aired.inside && Math.abs(a - this.aired.air) < 0.001)
      return;
    this.aired.air = a;
    this.aired.inside = inside;
    const t = this.ctx.currentTime;
    for (const b of this.buses.values()) {
      b.air.gain.setTargetAtTime(inside ? a * 0.6 : a, t, 0.15);
      b.extFilter.frequency.setTargetAtTime(
        inside ? 420 : 1800 + 12000 * a * a,
        t,
        0.15,
      );
    }
  }

  // ── songs: recorded music with a beginning and an end (a plugin's), in place of the score while it plays ──────
  private song: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private songAsked = 0;
  /** Told when a song starts and when the last one ends. */
  onSong: (playing: boolean) => void = () => {};
  get singing() {
    return !!this.song;
  }
  /** Set by the score while it takes a break; space ambience comes up to fill it. */
  musicResting = false;
  /** Play a file once at the music volume; one already playing fades out for it. */
  async playSong(url: Promise<string>) {
    const ctx = this.ctx;
    const ask = ++this.songAsked;
    if (!ctx || !this.ready) return;
    let buf: AudioBuffer;
    try {
      buf = await ctx.decodeAudioData(
        await (await fetch(await url)).arrayBuffer(),
      );
    } catch (e) {
      console.warn("A song could not be played.", e);
      return;
    }
    await new Promise<void>((ok) => this.whenSeen(ok));
    if (ask !== this.songAsked) return; // another was asked for meanwhile
    this.stopSong();
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    const song = (this.song = { src, gain });
    src.buffer = buf;
    src.connect(gain).connect(this.musicBus);
    src.onended = () => {
      gain.disconnect();
      if (this.song === song) {
        this.song = null;
        this.onSong(false);
      }
    };
    src.start(ctx.currentTime + 0.05);
    this.onSong(true);
  }
  /** Fades it out. */
  stopSong() {
    if (this.covered) this.songAsked++; // (one that still waits)
    if (!this.song) return;
    const { src, gain } = this.song;
    const t = this.ctx!.currentTime;
    gain.gain.setTargetAtTime(0, t, 0.25);
    src.stop(t + 1.2);
  }
  /** Lower the song for this long, so Mission Control can be heard over it. */
  duckSong(seconds: number) {
    if (!this.song) return;
    const g = this.song.gain.gain;
    const t = this.ctx!.currentTime;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.3, t, 0.12);
    g.setTargetAtTime(1, t + seconds, 0.4);
  }

  input(bus: BusName, route: Route = "hull"): AudioNode {
    return this.buses.get(bus)![route];
  }

  /** What comes through the ship's frame (the ship's and engines' `hull`): its top, Hz (not said: all), and how loud. */
  frame(hz = this.ctx!.sampleRate / 2, gain = 1) {
    const t = this.ctx!.currentTime;
    for (const { frame } of this.buses.values()) {
      frame?.filter.frequency.setTargetAtTime(hz, t, 0.05);
      frame?.gain.gain.setTargetAtTime(gain, t, 0.05);
    }
  }

  // ── how rich ────────────────────────────────────────────────────────────────
  private richness: 0 | 1 | 2 = 0;
  /** Heard from inside the cabin, as `setAir` was last told. */
  private inside = false;
  /** What `setAir` last wrote to the buses. */
  private aired = { air: NaN, inside: false };
  private room: { send: GainNode; on: boolean } | null = null;
  /** How much is made of the sound: 0 the least; 1 a cabin's room and HRTF for a blast; 2 for its flying parts too. */
  rich(n: 0 | 1 | 2 = 0) {
    this.richness = n;
    this.furnish();
  }
  /** The cabin's room is there from level 1, inside, and never in a headset. */
  private furnish() {
    const ctx = this.ctx;
    const on = this.richness >= 1 && this.inside && !this.headset;
    if (!ctx || on === !!this.room?.on) return;
    const from = this.buses.get("effects")!;
    if (!this.room) {
      // a small hard room, as noise that dies away: each ear its own
      const rate = ctx.sampleRate;
      const ring = ctx.createBuffer(2, Math.round(ROOM_LONG * rate), rate);
      for (let c = 0; c < 2; c++) {
        const d = ring.getChannelData(c);
        for (let i = Math.round(0.006 * rate); i < d.length; i++)
          d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (0.05 * rate));
      }
      const send = ctx.createGain();
      send.gain.value = ROOM_SHARE;
      const convolver = new ConvolverNode(ctx, { buffer: ring });
      send.connect(convolver).connect(from.input);
      this.room = { send, on: false };
    }
    this.room.on = on;
    if (on) from.hull.connect(this.room.send);
    else from.hull.disconnect(this.room.send);
  }
  /** Where HRTF is dear: a headset, and a phone at the lower levels. */
  private get cheap() {
    return this.headset || (LIGHT && this.richness === 0);
  }
  private eventsVr = new Set<PannerNode>();
  /** A panner of a blast: HRTF if `flat` says so, or where it is dear while one is left. */
  private eventPanner(rel: Point, flat: boolean): PannerNode {
    const hrtf = this.cheap ? this.eventsVr.size < HRTF_EVENTS_VR : flat;
    const p = panner(this.ctx!, rel, hrtf);
    p.rolloffFactor = 0; // direction only
    if (hrtf && this.cheap) this.eventsVr.add(p);
    return p;
  }

  // ── places ──────────────────────────────────────────────────────────────────
  /** Where a sound with a place goes into `bus`. */
  private placedBus(bus: BusName): Bus {
    return this.buses.get(
      bus === "ship" || bus === "engines" ? `${bus}+` : bus,
    )!;
  }
  private ear: Point = { x: 0, y: 0, z: 0 };
  /** Scratch, for the places put each frame. */
  private rel: Point = { x: 0, y: 0, z: 0 };
  private struck: Point | undefined;
  private shipAt: Point | null = null;
  private enginesAt: Point | null = null;
  private eye: ArrayLike<number> = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  /**
   * Where the ship is in the scene; null: heard from nowhere in particular (the map). engines: where those that burn are,
   * if that is known: else they are heard from where the ship is.
   */
  ship(at: Point | null, engines: Point | null = null) {
    this.shipAt = at;
    // (a centre of nothing, 0/0, would throw in the panner every frame)
    this.enginesAt =
      engines && Number.isFinite(engines.x + engines.y + engines.z)
        ? engines
        : null;
  }
  /** Call each frame with the camera's world matrix; `headset`: a headset session is on. */
  listen(m: ArrayLike<number>, headset = false) {
    if (
      !this.ctx ||
      !(
        Number.isFinite(m[12]) &&
        Number.isFinite(m[13]) &&
        Number.isFinite(m[14])
      )
    )
      return;
    if (headset !== this.headset) {
      this.headset = headset;
      this.furnish();
    }
    this.ear.x = m[12];
    this.ear.y = m[13];
    this.ear.z = m[14];
    this.eye = m;
    face(this.ctx, m);
    const t = this.ctx.currentTime;
    const engines = this.shipAt && this.enginesAt;
    this.hear("ship", this.spot, this.shipAt, false);
    this.hear("engines", this.drive, engines ?? this.shipAt, !!engines);
    for (const s of this.sources) this.place(s);
    // Where HRTF is dear, the nearest that are heard get it. Where it no longer is, all have it back.
    const cheap = this.cheap;
    if (
      cheap
        ? this.ranked === Infinity || t - this.ranked > 0.5
        : this.ranked !== Infinity
    ) {
      this.ranked = cheap ? t : Infinity;
      const far = (s: Sounding) => {
        const d = this.dist(s.at);
        return s.g !== 0 && Number.isFinite(d) ? d : Infinity;
      };
      [...this.sources]
        .filter((s) => s.kind !== "worn" && s.kind !== "panel")
        .sort((a, b) => far(a) - far(b))
        .forEach((s, i) =>
          setModel(s.pan, !cheap || (i < HRTF_MAX_VR && far(s) < Infinity)),
        );
    }
  }
  /**
   * Put one of the ship's panners. Outside the ship: heard from where it is, all of it panned. From in or next to it: a
   * couple of metres ahead, so it is heard in the middle, not from a point. In a headset what has a place of its own
   * (`own`) keeps it even then, half panned: it stays behind the seat as the head turns.
   */
  private hear(bus: BusName, s: Aboard, where: Point | null, own: boolean) {
    if (this.deaf(bus)) return;
    const m = this.eye;
    const at = this.near(where ?? this.ear, this.rel); // (nowhere: at the head)
    const away = !!where && Math.hypot(at.x, at.y, at.z) > 5;
    const kept = own && this.headset;
    if (!away && !kept) {
      at.x -= 2 * m[8];
      at.y -= 2 * m[9];
      at.z -= 2 * m[10];
    }
    put(s, at, SHIP_MOVED);
    // (the engines' own HRTF only when rich: with the ship's that would be two while burning)
    const model =
      away && !this.cheap && (bus !== "engines" || this.richness >= 1)
        ? "HRTF"
        : "equalpower";
    if (s.pan.panningModel !== model) s.pan.panningModel = model;
    const share = away ? 1 : kept ? BEHIND_SEAT : PANNED;
    if (share !== s.share) {
      s.share = share;
      const t = this.ctx!.currentTime;
      s.panned.gain.setTargetAtTime(share, t, 0.05);
      s.both.gain.setTargetAtTime(1 - share, t, 0.05);
    }
  }
  private dist(at: Point): number {
    const { x, y, z } = this.ear;
    return Math.hypot(at.x - x, at.y - y, at.z - z);
  }
  /** Loudness for the distance, then direction; nothing is touched for what is silent. */
  private place(s: Sounding) {
    if (!Number.isFinite(s.at.x + s.at.y + s.at.z)) return;
    const d = this.dist(s.at);
    const ref = s.kind === "ship" ? 10 : 2;
    const g =
      s.kind === "aboard" || s.kind === "worn"
        ? 1
        : s.kind === "voice"
          ? voiceGain(d)
          : ref / Math.max(ref, d);
    // (by 2% or more, and to or from nothing: the head's every move is not worth a write)
    if (s.g === undefined || Math.abs(g - s.g) > 0.02 * s.g) {
      s.g = g;
      s.gain.gain.setTargetAtTime(g, this.ctx!.currentTime, 0.02);
    }
    if (g === 0) return;
    put(s, this.near(s.at, this.rel));
  }
  /** A sound with a place of its own that moves (a voice, another ship): HRTF, loudness by `kind`. Connect to `input`. */
  source(
    at: Point,
    kind: SourceKind,
    bus: BusName = "effects",
    route: Route = "hull",
  ): Source {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    const pan = new PannerNode(ctx, {
      panningModel:
        this.cheap || kind === "worn" || kind === "panel"
          ? "equalpower"
          : "HRTF",
      distanceModel: "inverse",
      rolloffFactor: 0, // direction only: the gain has the distance
    });
    const out =
      kind === "aboard" || kind === "worn"
        ? this.voiceBus
        : this.placedBus(bus)[route];
    const shares: GainNode[] = [];
    if (kind === "worn") {
      const panned = ctx.createGain();
      panned.gain.value = WORN_PANNED;
      const both = ctx.createGain();
      both.gain.value = 1 - WORN_PANNED;
      gain.connect(pan).connect(panned).connect(out);
      gain.connect(both).connect(out);
      shares.push(panned, both);
    } else gain.connect(pan).connect(out);
    const s: Sounding = { kind, at, gain, pan };
    this.sources.add(s);
    this.ranked = -Infinity;
    this.place(s);
    return {
      input: gain,
      move: (to) => {
        s.at = to;
        this.place(s);
      },
      stop: () => {
        this.sources.delete(s);
        gain.disconnect();
        pan.disconnect();
        for (const n of shares) n.disconnect();
      },
    };
  }
  /** A place a metre from the ear towards `at`: for what is far off, whose loudness for the distance is set already. */
  toward(at: Point): Point {
    const d = this.near(at);
    const l = Math.hypot(d.x, d.y, d.z) || 1;
    const { x, y, z } = this.ear;
    return { x: x + d.x / l, y: y + d.y / l, z: z + d.z / l };
  }
  /** A place a metre from the ear, that way (scene axes, length 1). */
  heading(way: Point): Point {
    const { x, y, z } = this.ear;
    return { x: x + way.x, y: y + way.y, z: z + way.z };
  }
  /** Somewhere round about, level with the head as it is held. */
  around(): Point {
    const a = Math.random() * 2 * Math.PI;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const m = this.eye;
    const { x, y, z } = this.ear;
    return {
      x: x + c * m[0] - s * m[8],
      y: y + c * m[1] - s * m[9],
      z: z + c * m[2] - s * m[10],
    };
  }
  /** Everything struck inside `run` comes from `at`: for a press, whose sound is chosen further down. */
  from(at: Point, run: () => void) {
    const was = this.struck;
    this.struck = at;
    try {
      run();
    } finally {
      this.struck = was;
    }
  }
  /** A place as the listener has it now. */
  near(at: Point, into: Point = { x: 0, y: 0, z: 0 }): Point {
    into.x = at.x - this.ear.x;
    into.y = at.y - this.ear.y;
    into.z = at.z - this.ear.z;
    return into;
  }
  /**
   * What to connect a new sound into: the bus, through a panner if it has a place and one is free. Give it back with
   * `done`. long: how long it sounds, s. event: see `PlayOpts`.
   */
  dest(
    bus: BusName,
    route: Route,
    at: Point | undefined = this.struck,
    long = Infinity,
    event = false,
  ): AudioNode {
    if (!at || this.short >= SHORT_MAX || !Number.isFinite(at.x + at.y + at.z))
      return this.input(bus, route);
    const hrtf = !this.cheap && long >= HRTF_LONG && this.dist(at) <= HRTF_NEAR;
    const rel = this.near(at);
    const p = panner(this.ctx!, rel, hrtf);
    p.connect(this.placedBus(bus)[route]);
    const b = event && !hrtf ? this.behind(rel, long) : null;
    b?.level.connect(p);
    const node = b?.filter ?? p;
    this.short++;
    this.made.set(node, () => {
      this.short--;
      p.disconnect();
      if (b) this.unfilter(b);
    });
    return node;
  }
  /** The sound that went into what `dest` gave is over. */
  done(node: AudioNode) {
    this.made.get(node)?.();
    this.made.delete(node);
  }
  private made = new Map<AudioNode, () => void>();
  private short = 0;

  // ── blasts ──────────────────────────────────────────────────────────────────
  private flying = 0;
  /**
   * An explosion at `at`: a core there, and parts that fly out of it in made-up directions, each a panner that the
   * clips share. It takes nothing until a clip of it is heard, and gives it all back as they end. Loudness for the
   * distance is the caller's. A clip on another route than the blast's has no place.
   */
  burst(at: Point, o: BurstOpts = {}): Burst {
    const { grade = 1, air = true, bus = "effects", aboard = false } = o;
    const route: Route = air ? "ext" : "hull";
    if (!Number.isFinite(at.x + at.y + at.z)) {
      const plain = (id: string, p: PlayOpts = {}) =>
        this.play(id, { ...p, bus, out: this.input(bus, p.route ?? route) });
      return { play: plain, fling: plain };
    }
    const rel = this.near(at);
    const far = Math.hypot(rel.x, rel.y, rel.z);
    const all = aboard || far < NEAR_BLAST;
    // two ways square to the line of sight, to send the parts to all sides of it
    const d = far
      ? { x: rel.x / far, y: rel.y / far, z: rel.z / far }
      : { x: 0, y: 0, z: -1 };
    const flat = Math.hypot(d.x, d.z);
    const u = flat
      ? { x: -d.z / flat, y: 0, z: d.x / flat }
      : { x: 1, y: 0, z: 0 };
    const v = {
      x: u.y * d.z - u.z * d.y,
      y: u.z * d.x - u.x * d.z,
      z: u.x * d.y - u.y * d.x,
    };
    const turned = Math.random() * 2 * Math.PI;

    /** When its first clip is heard, by the context's clock. */
    let t0 = Infinity;
    let sum: { into: GainNode; behind: Behind | null } | null = null;
    let core: {
      into: GainNode;
      pan: PannerNode;
      nodes: AudioNode[];
      live: number;
    } | null = null;
    const parts: (Part | null)[] = [];
    let flung = 0;
    let turn = 0;

    const whole = () => {
      if (sum) return sum.into;
      const into = this.ctx!.createGain();
      // (followed as the head turns, however short the first clip: more come after it)
      const behind = all ? null : this.behind(rel, Infinity);
      const to = this.placedBus(bus)[route];
      if (behind) {
        into.connect(behind.filter);
        behind.level.connect(to);
      } else into.connect(to);
      sum = { into, behind };
      return into;
    };
    const spent = () => {
      if (core && !core.live && !flung) {
        for (const n of core.nodes) n.disconnect();
        this.eventsVr.delete(core.pan);
        core = null;
        this.short--;
      }
      if (sum && !core && !flung) {
        sum.into.disconnect();
        if (sum.behind) this.unfilter(sum.behind);
        sum = null;
      }
    };
    const makeCore = () => {
      if (this.short >= SHORT_MAX) return null;
      this.short++;
      const ctx = this.ctx!;
      const out = whole();
      const into = ctx.createGain();
      const pan = this.eventPanner(rel, this.richness >= 1 || far <= HRTF_NEAR);
      // first the crack from where it is, then wider and wider
      const panned = ctx.createGain();
      const both = ctx.createGain();
      if (all) {
        panned.gain.value = 1 - WIDE;
        both.gain.value = WIDE;
      } else {
        panned.gain.value = 1;
        both.gain.value = 0;
        panned.gain.setValueAtTime(1, t0);
        panned.gain.linearRampToValueAtTime(1 - WIDE, t0 + WIDEN);
        both.gain.setValueAtTime(0, t0);
        both.gain.linearRampToValueAtTime(WIDE, t0 + WIDEN);
      }
      into.connect(pan).connect(panned).connect(out);
      into.connect(both).connect(out);
      return { into, pan, nodes: [into, pan, panned, both], live: 0 };
    };
    const where = (p: Part, t: number): Point => {
      const gone = p.from + p.speed * Math.max(0, t - t0);
      return {
        x: rel.x + p.way.x * gone,
        y: rel.y + p.way.y * gone,
        z: rel.z + p.way.z * gone,
      };
    };
    const step = () => {
      const t = this.ctx!.currentTime;
      for (const p of parts) if (p) put(p, where(p, t), SHIP_MOVED);
    };
    const makePart = (i: number): Part | null => {
      if (this.short >= SHORT_MAX || (!flung && this.flying >= FLYING_MAX))
        return null;
      const a = turned + (i * 2 * Math.PI) / 3 + Math.random() - 0.5;
      const [c, n] = [Math.cos(a), Math.sin(a)];
      const out = Math.random() - 0.3; // mostly across the view, some towards one
      const way = {
        x: c * u.x + n * v.x + out * d.x,
        y: c * u.y + n * v.y + out * d.y,
        z: c * u.z + n * v.z + out * d.z,
      };
      const l = Math.hypot(way.x, way.y, way.z);
      way.x /= l;
      way.y /= l;
      way.z /= l;
      const part: Part = {
        pan: this.eventPanner(rel, this.richness >= 2),
        way,
        speed: 10 + 10 * grade + 10 * Math.random(),
        from: 4 * (i + 1),
        live: 0,
      };
      put(part, where(part, this.ctx!.currentTime));
      part.pan.connect(whole());
      this.short++;
      if (!flung++) {
        this.flying++;
        this.addTick(step);
      }
      return part;
    };
    const endPart = (i: number, p: Part) => {
      if (--p.live) return;
      p.pan.disconnect();
      this.eventsVr.delete(p.pan);
      parts[i] = null;
      this.short--;
      if (!--flung) {
        this.flying--;
        this.removeTick(step);
      }
      spent();
    };
    const into =
      (away: boolean) =>
      (_long: number, delay: number): [AudioNode, () => void] => {
        t0 = Math.min(t0, this.ctx!.currentTime + delay);
        if (away) {
          const i =
            turn++ % (this.headset || !this.richness ? PARTS_VR : PARTS);
          const p = (parts[i] ??= makePart(i));
          if (p) {
            p.live++;
            return [p.pan, () => endPart(i, p)];
          }
        }
        const c = (core ??= makeCore());
        if (!c) return [this.input(bus, route), () => {}];
        c.live++;
        return [
          c.into,
          () => {
            c.live--;
            spent();
          },
        ];
      };
    const clip =
      (away: boolean) =>
      (id: string, p: PlayOpts = {}) => {
        const its = p.route ?? route;
        const struck: Struck = { ...p, bus, route: its };
        if (its === route) struck.into = into(away);
        else struck.out = this.input(bus, its);
        return this.play(id, struck);
      };
    return { play: clip(false), fling: clip(true) };
  }

  // ── behind ──────────────────────────────────────────────────────────────────
  private behinds = 0;
  private turning = new Set<Behind>();
  private retune = () => {
    for (const b of this.turning) this.tune(b, false);
  };
  /** 0: from the side or ahead … 1: dead astern. */
  private astern(rel: Point): number {
    const m = this.eye;
    const d = Math.hypot(rel.x, rel.y, rel.z) || 1;
    return Math.max(0, (rel.x * m[8] + rel.y * m[9] + rel.z * m[10]) / d);
  }
  /** A filter for an event heard from `rel`, if one is called for and free. What sounds long is followed as the head turns. */
  private behind(rel: Point, long: number): Behind | null {
    if (this.behinds >= BEHIND_MAX || (long <= 1 && !this.astern(rel)))
      return null;
    const ctx = this.ctx!;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0; // (in dB, for a low-pass: flat)
    const level = ctx.createGain();
    filter.connect(level);
    const b: Behind = { rel, filter, level, hz: 0 };
    this.behinds++;
    this.tune(b, true);
    if (long > 1) {
      this.turning.add(b);
      this.addTick(this.retune);
    }
    return b;
  }
  private tune(b: Behind, first: boolean) {
    const k = this.astern(b.rel);
    const hz = SIDE_HZ * (ASTERN_HZ / SIDE_HZ) ** k;
    if (Math.abs(hz - b.hz) < b.hz * 0.1) return;
    b.hz = hz;
    const gain = 10 ** ((-ASTERN_DB * k) / 20);
    if (first) {
      b.filter.frequency.value = hz;
      b.level.gain.value = gain;
      return;
    }
    const t = this.ctx!.currentTime;
    b.filter.frequency.setTargetAtTime(hz, t, 0.05);
    b.level.gain.setTargetAtTime(gain, t, 0.05);
  }
  private unfilter(b: Behind) {
    this.behinds--;
    b.filter.disconnect();
    b.level.disconnect();
    if (this.turning.delete(b) && !this.turning.size)
      this.removeTick(this.retune);
  }

  // ── samples ─────────────────────────────────────────────────────────────────
  private loadIndex() {
    return (this.indexP ??= fetch(assetUrl("/sfx/index.json"))
      .then((r) => r.json())
      .then((j) => {
        this.index = j;
      })
      .catch(() => {
        this.index = {};
      })
      .then(() => {
        for (const p of this.wants.keys()) this.ask(p);
        void this.takeMods([...pluginSounds.keys()]);
      }));
  }
  /** Sounds of a mod added while the game runs (plugins/live.ts). */
  async addSounds(ids: string[]) {
    if (!this.indexP) return; // read with the rest when it is
    await this.indexP;
    await this.takeMods(ids);
  }
  /** Mods' sounds, one after another. The game's don't wait for them; what a mod has put in the place of one is loaded when it is here. */
  private async takeMods(ids: string[]) {
    const all: string[] = [];
    for (const id of ids) {
      const file = await pluginSounds
        .get(id)?.()
        .catch(() => undefined); // unreachable: stay silent
      if (!file) continue;
      this.index[id] = { files: [file], loop: false, duration: 0, gain: 1 };
      if (!id.includes(".engine-")) all.push(file); // (an engine's are many and long: engineVoice.ts asks for them)
    }
    for (const p of this.wants.keys()) this.ask(p);
    for (const file of all) {
      if (this.loading.has(file) || this.packed.has(file)) continue;
      const raw = this.fetchRaw(file);
      this.packed.set(file, raw);
      await raw.catch(() => this.packed.delete(file)); // it is fetched again when asked for
    }
  }
  /** The files of the sounds whose ids start so (a mod's has a dot in it, and is meant alone), or of what a mod has put in their place. */
  private files(prefix: string): [file: string, mono: boolean][] {
    const ids = prefix.includes(".")
      ? [prefix]
      : Object.keys(this.index).filter(
          (id) => id.startsWith(prefix) && !id.includes("."),
        );
    return ids.flatMap((id) => {
      const is = this.index[id]?.loop ? id : swapSound(id); // (only `play` swaps)
      const e = is === null ? undefined : this.index[is];
      return (e?.files ?? []).map((f): [string, boolean] => [f, !e!.loop]);
    });
  }
  /** The sounds whose ids start so may be heard soon: loaded in their turn, and kept for a while. May be said every frame. */
  want(prefix: string) {
    const known = this.wants.has(prefix);
    if (this.wants.get(prefix) !== Infinity)
      this.wants.set(prefix, performance.now());
    if (!known) this.ask(prefix);
  }
  private kept = "";
  /** What may be heard where one is, the most urgent first (as in `want`): kept until this is said again without it. */
  keep(prefixes: string[]) {
    const said = prefixes.join();
    if (said === this.kept) return;
    this.kept = said;
    const now = performance.now();
    for (const [p, at] of this.wants)
      if (at === Infinity && !prefixes.includes(p)) this.wants.set(p, now);
    for (const p of prefixes) {
      const known = this.wants.has(p);
      this.wants.set(p, Infinity);
      if (!known) this.ask(p);
    }
  }
  private ask(prefix: string) {
    for (const [f, mono] of this.files(prefix))
      if (!this.loading.has(f)) this.queue.set(f, mono);
    this.pump();
  }
  /** This one is to be heard already: before all that waits. */
  hurry(id: string) {
    const first = this.files(id).filter(([f]) => !this.loading.has(f));
    this.queue = new Map([...first, ...this.queue]);
    this.pump();
  }
  private pump() {
    const [next] = this.queue;
    if (this.busy || !next || !this.ctx || this.off) return;
    this.busy = true;
    void this.load(...next).then(() => {
      this.busy = false;
      this.pump();
    });
  }
  /** Lets go of what is big and has not been needed for some minutes. */
  private tidy() {
    if (this.paused) return;
    const now = performance.now();
    for (const [p, at] of this.wants) {
      if (now - at > KEEP) {
        this.wants.delete(p);
        continue;
      }
      this.ask(p); // (a mod may have put another in its place, or it could not be fetched)
      const last = Math.min(at, now);
      for (const [f] of this.files(p))
        this.used.set(f, Math.max(last, this.used.get(f) ?? 0));
    }
    for (const [f, b] of this.buffers)
      if (
        b.length * b.numberOfChannels * 4 > BIG &&
        now - (this.used.get(f) ?? 0) > KEEP
      )
        this.drop(f);
    if (LIGHT) this.trim(now);
  }
  /** Over `MOST`: what was longest unsaid goes, and its want with it, or it would be fetched again at the next look. */
  private trim(now: number) {
    const size = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;
    let held = 0;
    for (const b of this.buffers.values()) held += size(b);
    for (const [p, at] of [...this.wants].sort((a, b) => a[1] - b[1])) {
      if (held <= MOST || now - at <= TIDY) break;
      this.wants.delete(p);
      for (const [f] of this.files(p)) {
        const b = this.buffers.get(f);
        if (!b || size(b) <= BIG || now - (this.used.get(f) ?? 0) <= TIDY)
          continue;
        held -= size(b);
        this.drop(f);
      }
    }
  }
  private drop(file: string) {
    this.buffers.delete(file);
    this.loading.delete(file);
    this.queue.delete(file);
  }
  /** Let go of a sample's decoded audio; `want` brings it back. */
  unload(id: string) {
    this.wants.delete(id);
    for (const f of this.index[id]?.files ?? []) this.drop(f);
  }
  private fetchRaw(file: string): Promise<ArrayBuffer> {
    // One of which nothing comes any more is given up, so that the others come, and asked for again.
    return comes(
      /^(\/|data:|blob:|https?:)/.test(file) ? file : assetUrl(`/sfx/${file}`), // a plugin's is a whole URL
      { refusedToo: true },
    ).then((r) => r.body.arrayBuffer());
  }
  /** Fetched and decoded now, whatever waits. */
  private load(file: string, mono: boolean): Promise<void> {
    this.queue.delete(file);
    let p = this.loading.get(file);
    if (!p) {
      const raw = this.packed.get(file) ?? this.fetchRaw(file);
      this.packed.delete(file); // (decoding takes it)
      p = raw.then(
        (b) =>
          this.ctx!.decodeAudioData(b).then(
            (buf) => {
              if (this.loading.get(file) !== p) return; // let go of meanwhile
              this.buffers.set(file, mono ? this.toMono(buf) : buf);
              this.used.set(file, performance.now());
            },
            () => {
              /* missing sample: stay silent */
            },
          ),
        () => void this.loading.delete(file), // no connection: asked for again
      );
      this.loading.set(file, p);
    }
    return p;
  }
  /** One-shots are kept in mono: the files are near-mono already, and decoded audio is big. */
  private toMono(buf: AudioBuffer): AudioBuffer {
    if (buf.numberOfChannels < 2) return buf;
    const out = this.ctx!.createBuffer(1, buf.length, buf.sampleRate);
    const d = out.getChannelData(0);
    const l = buf.getChannelData(0);
    const r = buf.getChannelData(1);
    for (let i = 0; i < d.length; i++) d[i] = (l[i] + r[i]) / 2;
    return out;
  }
  /** One of the variants of `id` that are decoded, at random, or null if none is. */
  buffer(id: string): { buf: AudioBuffer; gain: number } | null {
    const e = this.index[id];
    const all = e?.files.filter((f) => this.buffers.has(f)) ?? [];
    if (!all.length) return null;
    const f = all[Math.floor(Math.random() * all.length)];
    this.used.set(f, performance.now());
    return { buf: this.buffers.get(f)!, gain: e.gain };
  }
  has(id: string) {
    return !!this.index[id];
  }

  /** Fire-and-forget one-shot. Returns its gain node (for fades) or null if not playable now. */
  play(id: string, o: PlayOpts = {}): GainNode | null {
    if (
      !this.ready ||
      this.off ||
      (this.paused && (o.bus ?? "effects") !== "ui")
    )
      return null;
    const swapped = swapSound(id);
    if (swapped === null) return null;
    id = swapped;
    const b = this.buffer(id);
    if (!b) {
      this.playLate(id, o);
      return null;
    }
    return this.strike(b, o);
  }
  /** One that nobody said would be needed: loaded now, and played if that was quick. */
  private playLate(id: string, o: Struck) {
    const e = this.index[id];
    if (!e) return;
    if (!this.unready.has(id)) {
      this.unready.add(id);
      console.info(`audio: "${id}" was not loaded when it was played`);
    }
    const at = o.at ?? this.struck;
    const asked = performance.now();
    // One of them to play now, the others in their turn.
    const first = e.files[Math.floor(Math.random() * e.files.length)];
    for (const f of e.files)
      if (f !== first && !this.loading.has(f)) this.queue.set(f, !e.loop);
    void this.load(first, !e.loop).then(() => {
      this.pump();
      const now = performance.now();
      const wait = (o.delay ?? 0) - (now - asked) / 1000;
      const b = this.buffer(id);
      if (!b || wait < -LATE) return;
      if (this.paused && (o.bus ?? "effects") !== "ui") return;
      if (wait < 0) {
        // Asked for over and over while it was on its way: once is enough.
        const key = `${id} ${o.route}`;
        if (now - (this.lateAt.get(key) ?? -Infinity) < LATE * 1000) return;
        this.lateAt.set(key, now);
      }
      this.strike(b, { ...o, at, delay: Math.max(0, wait) });
    });
  }
  private strike(b: { buf: AudioBuffer; gain: number }, o: Struck): GainNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = b.buf;
    src.playbackRate.value =
      (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (o.jitter ?? 0.03));
    const g = ctx.createGain();
    g.gain.value = b.gain * (o.gain ?? 1);
    const long = b.buf.duration / src.playbackRate.value;
    const bus = o.bus ?? "effects";
    const [to, over] = o.into?.(long, o.delay ?? 0) ?? [
      o.out ?? this.dest(bus, o.route ?? "hull", o.at, long, o.event),
    ];
    src.connect(g).connect(to);
    src.start(ctx.currentTime + (o.delay ?? 0));
    src.onended = () => {
      g.disconnect();
      if (over) over();
      else this.done(to);
    };
    return g;
  }

  /** Shared ~10 Hz scheduler for what goes on and on. */
  addTick(fn: () => void) {
    this.ticks.add(fn);
    if (!this.ticker)
      this.ticker = window.setInterval(
        () => this.ticks.forEach((f) => f()),
        100,
      );
  }
  removeTick(fn: () => void) {
    this.ticks.delete(fn);
    if (!this.ticks.size) {
      clearInterval(this.ticker);
      this.ticker = 0;
    }
  }

  /** A seamless loop of `id`: overlapped, equal-power crossfaded restarts hide any MP3 padding or seam. */
  loop(id: string, bus: BusName, route: Route = "hull", xfade = 0.6): Loop {
    return new Loop(this, id, bus, route, xfade);
  }
}

/**
 * Something that goes on and on, as loud as `set` says. It runs only while it can be heard: started as it gets louder than
 * FAINT, stopped a little after it has gone quiet, or while nothing of its bus is heard.
 */
export abstract class Steady {
  protected readonly gain: GainNode;
  protected awake = false;
  /** Those that have to stay in step: they start and stop together. */
  mates: Steady[] = [this];
  private level = 0;
  private tc = 0.08;
  private over = false;
  private until = 0;
  private tick = () => this.look();

  constructor(
    protected a: AudioEngine,
    private bus: BusName,
    route: Route,
  ) {
    this.gain = a.ctx!.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(a.input(bus, route));
    a.addTick(this.tick);
  }
  /** Start its sources at t, into `gain`. */
  protected abstract begin(t: number): void;
  /** Stop them at t. */
  protected abstract cease(t: number): void;
  /** Now and then while it runs. */
  protected go(_t: number) {}

  set(level: number, tc = 0.08) {
    if (this.over || level === this.level) return;
    this.level = level;
    this.tc = tc;
    if (this.awake) this.ramp(level, tc);
    else if (level > FAINT) this.look();
  }
  /** Stopped for good: nothing of it stays connected. */
  end(fade = 0.4) {
    if (this.over) return;
    this.over = true;
    this.a.removeTick(this.tick);
    if (this.awake) this.ramp(0, fade / 3);
    window.setTimeout(
      () => {
        if (this.awake) this.cease(this.a.ctx!.currentTime);
        this.awake = false;
        this.gain.disconnect();
      },
      this.awake ? fade * 1000 + 200 : 0,
    );
  }
  private ramp(level: number, tc: number) {
    this.gain.gain.setTargetAtTime(level, this.a.ctx!.currentTime, tc);
  }
  private look() {
    const t = this.a.ctx!.currentTime;
    const least = this.awake ? GONE : FAINT;
    if (!this.a.deaf(this.bus) && this.mates.some((m) => m.level > least)) {
      this.until = t + REST + 6 * this.tc; // (it is still fading for a while after it is set to nothing)
      if (!this.awake) for (const m of this.mates) m.wake(t);
    } else if (this.awake && t > this.until)
      for (const m of this.mates) m.sleep(t);
    if (this.awake) this.go(t);
  }
  private wake(t: number) {
    if (this.awake || this.over) return;
    this.awake = true;
    this.until = t + REST;
    this.ramp(this.level, this.tc);
    this.begin(t);
  }
  private sleep(t: number) {
    if (!this.awake || this.over) return;
    this.awake = false;
    this.ramp(0, 0.02);
    this.cease(t + 0.15);
  }
}

/** Seamless crossfading loop. It loads its sound when it is first to be heard, if nobody has said before that it would be. */
export class Loop extends Steady {
  private rate = 1;
  private cur: { src: AudioBufferSourceNode; end: number } | null = null;
  private prev: AudioBufferSourceNode | null = null;
  /** Its sound was not there yet when it began. */
  private late = false;

  constructor(
    a: AudioEngine,
    private id: string,
    bus: BusName,
    route: Route,
    private xfade: number,
  ) {
    super(a, bus, route);
  }
  setRate(r: number) {
    if (r === this.rate) return;
    this.rate = r;
    // (the next copy may be waiting already, and the one before it still sounds)
    for (const src of [this.prev, this.cur?.src])
      src?.playbackRate.setTargetAtTime(r, this.a.ctx!.currentTime, 0.05);
  }
  protected begin(t: number) {
    this.late = false;
    this.go(t);
  }
  protected cease(t: number) {
    for (const src of [this.prev, this.cur?.src]) src?.stop(t);
    this.cur = this.prev = null;
  }
  protected go(t: number) {
    this.a.want(this.id);
    // Start the next copy so it begins fading in exactly as the current one starts fading out.
    // (well ahead: a frame that takes long must not leave a gap)
    if (!this.cur) this.spawn(t);
    else if (t > this.cur.end - 0.8) this.spawn(this.cur.end);
  }
  private spawn(at: number) {
    const b = this.a.buffer(this.id);
    if (!b) {
      if (!this.late) this.a.hurry(this.id);
      this.late = true; // not decoded yet: tried again on the next tick
      return;
    }
    const ctx = this.a.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = b.buf;
    src.playbackRate.value = this.rate;
    src.loop = true; // played faster than it was as it began, it would end before the next copy is there
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(g).connect(this.gain);
    const dur = b.buf.duration / this.rate;
    const x = Math.min(this.xfade, dur / 3);
    // (the first copy has `gain` to bring it in, unless that is up already)
    const rise = this.cur || this.late ? x : 0.05;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(b.gain, at + rise); // linear in, linear out: ~constant power for overlapped copies of the same material
    g.gain.setValueAtTime(b.gain, at + dur - x);
    g.gain.linearRampToValueAtTime(0, at + dur);
    src.start(at);
    src.stop(at + dur);
    this.prev = this.cur?.src ?? null;
    this.cur = { src, end: at + dur - x };
    src.onended = () => g.disconnect();
  }
}

/**
 * For a sound made of sources that is called for again and again while it is heard, and fades by itself when the calls stop:
 * call what this gives each time, and `end` runs when there has been no call for a while.
 */
export function whileCalled(end: () => void, idle = 2500): () => void {
  let at = 0;
  let timer = 0;
  const look = () => {
    const left = at + idle - performance.now();
    timer = left > 0 ? window.setTimeout(look, left) : 0;
    if (!timer) end();
  };
  return () => {
    at = performance.now();
    timer ||= window.setTimeout(look, idle);
  };
}

export const audio = new AudioEngine();
if (import.meta.env.DEV) Object.assign(window, { audio });
