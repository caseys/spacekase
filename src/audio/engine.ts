import { assetUrl } from "../assetUrl";
import { swapSound } from "../gate/page";
import { pluginSounds } from "../plugins/files";
import { VR } from "../render/vrLog";
/**
 * Web Audio core: context + unlock, bus graph, sample loading, one-shots, crossfaded loops,
 * volume / mute / pause. Nothing here knows about the game; src/audio/world.ts maps game state onto it.
 *
 * Bus graph:  <bus>.hull ─┐
 *             <bus>.ext ─ extFilter ─ air ─┴─ <bus> ─┬─ world ─┐
 *   (bus = engines | ship | atmos | effects | ambience)        ├─ master ─ limiter ─ out
 *   engines and ship go by way of `spot`, heard from the ship ┤
 *   ui ───────────────────────────────────────────────────────┘
 * `hull` is structure-borne sound (audible in vacuum); `ext` is air-borne (scaled by `setAir`).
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
const LS_KEY = "spacerace.audio";

interface Settings {
  master: number;
  effects: number;
  ambience: number;
  ui: number;
  music: number;
  voiceVol: number;
  muted: boolean;
  voice: boolean;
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
}

/** What a source's loudness does with distance: `voice` by hand (see `voiceGain`), `aboard` (a voice in the same ship) nothing, the others as the panner's own. */
export type SourceKind = "ship" | "thing" | "voice" | "aboard";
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
/** HRTF is dear: in a headset only this many sources get it. */
const HRTF_MAX_VR = 4;

/** Something heard from `rel`, a place relative to the listener's head in the scene's axes. HRTF on the page; equal power in a headset, which has no time for it. */
export function panner(
  ctx: BaseAudioContext,
  rel: Point,
  hrtf = true,
): PannerNode {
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

/** Many and long, so whoever needs one asks for it: the planet's (nature.ts), and engines' from mods (engineVoice.ts). */
const LATER = /^nat_|\.engine-/;
/** Big, and heard only in some places or on some ships (or only if a mod plays them): fetched at the start, but decoded when asked for (`want`). A mod's own have a dot in their name. */
const WANTED =
  /^(plane_|splash_|space_radio|amb_(pad|space|hangar)|reentry_|eng_(kerolox|hydrolox|hypergolic|solid)_|air_(maxq|sonic|vapor)|wheel_|light_buzz|fire_crackle|title_|ui_menu_|ui_warn_fuel|ed_save)[a-z_]*$/;
/** s: a sound that had to be decoded first is still played if it is no later than this. */
const LATE = 0.25;
/** HRTF is for what is long enough (s) and near enough (m) for its place to be made out. */
const HRTF_LONG = 1.5;
const HRTF_NEAR = 6;
/** m: a panner is moved only by more than this. */
const MOVED = 0.01;
/** A panner, and where it was last put. */
interface Placed {
  pan: PannerNode;
  put?: Point;
}
/** Every write to a panner costs the sound's own thread: none for what stands still. */
function put(s: Placed, p: Point) {
  const was = s.put;
  if (was && Math.hypot(p.x - was.x, p.y - was.y, p.z - was.z) < MOVED) return;
  s.put = p;
  s.pan.positionX.value = p.x;
  s.pan.positionY.value = p.y;
  s.pan.positionZ.value = p.z;
}
/** A source as it is kept: `g` is the loudness last set. */
interface Sounding extends Placed {
  kind: SourceKind;
  at: Point;
  gain: GainNode;
  g?: number;
}
class Bus {
  readonly input: GainNode; // the bus gain
  readonly hull: GainNode;
  readonly ext: GainNode; // feeds extFilter → air → input
  readonly extFilter: BiquadFilterNode;
  readonly air: GainNode;
  constructor(ctx: AudioContext, dest: AudioNode) {
    this.input = ctx.createGain();
    this.hull = ctx.createGain();
    this.ext = ctx.createGain();
    this.extFilter = ctx.createBiquadFilter();
    this.extFilter.type = "lowpass";
    this.extFilter.frequency.value = 14000;
    this.extFilter.Q.value = 0.5;
    this.air = ctx.createGain();
    this.hull.connect(this.input);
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
  };
  private master!: GainNode;
  private world!: GainNode;
  /** Music bus (src/music): straight into master, so it ignores the pause fade and warp duck. */
  musicBus!: GainNode;
  /** Mission Control voice (src/audio/voice.ts): straight into master, own slider, ignores the pause fade. */
  voiceBus!: GainNode;
  private buses = new Map<BusName, Bus>();
  /** Where the ship's sounds come from, relative to the listener. */
  private spot!: Placed;
  /** Outside the ship as last set; null: not set yet. */
  private spotAway: boolean | null = null;
  private spotPanned!: GainNode;
  private spotBoth!: GainNode;
  /** A headset session is on (given to `listen`). */
  private headset = false;
  private sources = new Set<Sounding>();
  private ranked = 0;
  private index: Record<string, Entry> = {};
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<void>>();
  /** Files of the WANTED ones as they came, not decoded: a tenth of the size or less. */
  private packed = new Map<string, Promise<ArrayBuffer>>();
  private wanted = new Set<string>();
  private paused = false;
  private ticks = new Set<() => void>();
  private ticker = 0;
  private indexP: Promise<void> | null = null;
  private pending = new Set<string>(); // prefixes asked for before the context existed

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
      if (document.hidden) void this.ctx.suspend();
      else if (this.unlocked) void this.ctx.resume();
    });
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
      this.pending.forEach((p) => void this.preload(p));
      this.pending.clear();
      for (const id of pluginSounds.keys())
        if (!LATER.test(id)) void this.preload(id);
      this.unlockFns.forEach((f) => f());
      this.unlockFns = [];
    }
  }

  private build() {
    // A headset is busy enough to leave a short buffer unfilled, which crackles: it gets a longer one, 80 ms.
    const ctx = (this.ctx = new AudioContext({
      latencyHint: VR ? 0.08 : "interactive",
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
    this.world = ctx.createGain();
    this.world.connect(this.master);
    // One panner for all of the ship. Stereo in, so that straight ahead it sounds as it would without one.
    const spot = new PannerNode(ctx, {
      panningModel: "equalpower",
      rolloffFactor: 0, // direction only: how loud for the distance is world.ts's
      channelCount: 2,
      channelCountMode: "explicit",
    });
    this.spot = { pan: spot };
    const panned = ctx.createGain();
    panned.gain.value = PANNED;
    this.spotPanned = panned;
    spot.connect(panned).connect(this.world);
    const both = ctx.createGain();
    this.spotBoth = both;
    both.gain.value = 1 - PANNED;
    both.connect(this.world);
    const ship = ctx.createGain();
    ship.connect(spot);
    ship.connect(both);
    for (const n of WORLD_BUSES) {
      const to = n === "engines" || n === "ship" ? ship : this.world;
      this.buses.set(n, new Bus(ctx, to));
    }
    this.buses.set("ui", new Bus(ctx, this.master));
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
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
    const bus = (n: BusName, v: number) =>
      this.buses.get(n)!.input.gain.setTargetAtTime(v ** 2, t, 0.05);
    bus("engines", s.effects);
    bus("atmos", s.effects);
    bus("effects", s.effects);
    bus("ship", s.effects);
    bus("ambience", s.ambience);
    bus("ui", s.ui);
    this.musicBus.gain.setTargetAtTime(s.music ** 2, t, 0.05);
    this.voiceBus.gain.setTargetAtTime(s.voiceVol ** 2, t, 0.05);
    this.onLevels();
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
    return this.duck * this.talking * this.air;
  }
  private relevel(seconds: number) {
    if (this.ctx && !this.paused)
      this.world.gain.setTargetAtTime(
        this.level,
        this.ctx.currentTime,
        seconds,
      );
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
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const a = Math.max(0, Math.min(1, air));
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

  // ── places ──────────────────────────────────────────────────────────────────
  private ear: Point = { x: 0, y: 0, z: 0 };
  private struck: Point | undefined;
  private shipAt: Point | null = null;
  private eye: ArrayLike<number> = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  /** Where the ship is in the scene; null: heard from nowhere in particular (the map). */
  ship(at: Point | null) {
    this.shipAt = at;
  }
  /** Call each frame with the camera's world matrix; `headset`: a headset session is on. */
  listen(m: ArrayLike<number>, headset = false) {
    if (!this.ctx) return;
    this.headset = headset;
    this.ear = { x: m[12], y: m[13], z: m[14] };
    this.eye = m;
    face(this.ctx, m);
    const t = this.ctx.currentTime;
    const at = this.shipAt ? this.near(this.shipAt) : { x: 0, y: 0, z: 0 };
    const away = !!this.shipAt && Math.hypot(at.x, at.y, at.z) > 5;
    // Outside the ship: heard from where it is, all of it panned. From in or next to it: a couple of metres ahead,
    // so it is heard in the middle, not from a point.
    put(
      this.spot,
      away
        ? at
        : { x: at.x - 2 * m[8], y: at.y - 2 * m[9], z: at.z - 2 * m[10] },
    );
    const model = away && !headset ? "HRTF" : "equalpower";
    const { pan } = this.spot;
    if (pan.panningModel !== model) pan.panningModel = model;
    if (away !== this.spotAway) {
      this.spotAway = away;
      this.spotPanned.gain.setTargetAtTime(away ? 1 : PANNED, t, 0.05);
      this.spotBoth.gain.setTargetAtTime(away ? 0 : 1 - PANNED, t, 0.05);
    }
    for (const s of this.sources) this.place(s);
    if (headset && t - this.ranked > 0.5) {
      this.ranked = t;
      const live = [...this.sources].sort(
        (a, b) => this.dist(a.at) - this.dist(b.at),
      );
      live.forEach((s, i) => {
        s.pan.panningModel = i < HRTF_MAX_VR ? "HRTF" : "equalpower";
      });
    }
  }
  private dist(at: Point): number {
    const d = this.near(at);
    return Math.hypot(d.x, d.y, d.z);
  }
  /** Loudness for the distance, then direction; nothing is touched for what is silent. */
  private place(s: Sounding) {
    const d = this.dist(s.at);
    const ref = s.kind === "ship" ? 10 : 2;
    const g =
      s.kind === "aboard"
        ? 1
        : s.kind === "voice"
          ? voiceGain(d)
          : ref / Math.max(ref, d);
    if (g !== s.g) {
      s.g = g;
      s.gain.gain.setTargetAtTime(g, this.ctx!.currentTime, 0.02);
    }
    if (g === 0) return;
    put(s, this.near(s.at));
  }
  /** A sound with a place of its own that moves (a voice, another ship): HRTF, loudness by `kind`. Connect to `input`. */
  source(at: Point, kind: SourceKind, bus: BusName = "effects"): Source {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    const pan = new PannerNode(ctx, {
      panningModel: this.headset ? "equalpower" : "HRTF",
      distanceModel: "inverse",
      rolloffFactor: 0, // direction only: the gain has the distance
    });
    gain
      .connect(pan)
      .connect(kind === "aboard" ? this.voiceBus : this.input(bus));
    const s: Sounding = { kind, at, gain, pan };
    this.sources.add(s);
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
  near(at: Point): Point {
    return { x: at.x - this.ear.x, y: at.y - this.ear.y, z: at.z - this.ear.z };
  }
  /** What to connect a new sound into: the bus, through a panner if it has a place. Disconnect that when done. long: how long it sounds, s. */
  dest(
    bus: BusName,
    route: Route,
    at: Point | undefined = this.struck,
    long = Infinity,
  ): AudioNode {
    if (!at) return this.input(bus, route);
    const hrtf =
      !this.headset && long >= HRTF_LONG && this.dist(at) <= HRTF_NEAR;
    const p = panner(this.ctx!, this.near(at), hrtf);
    p.connect(this.input(bus, route));
    return p;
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
      .then(async () => {
        for (const [id, url] of pluginSounds) {
          await url().then(
            (u) => {
              this.index[id] = {
                files: [u],
                loop: false,
                duration: 0,
                gain: 1,
              };
            },
            () => {
              /* unreachable: stay silent */
            },
          );
        }
      }));
  }
  /** Sounds of a mod added while the game runs (plugins/live.ts). */
  async addSounds(ids: string[]) {
    if (!this.indexP) return; // read with the rest when it is
    await this.indexP;
    for (const id of ids)
      await pluginSounds
        .get(id)?.()
        .then(
          (u) => {
            this.index[id] = { files: [u], loop: false, duration: 0, gain: 1 };
          },
          () => {
            /* unreachable: stay silent */
          },
        );
  }
  /** Fetch + decode every sample whose id starts with `prefix` (default: all but those in LATER and WANTED). Resolves when decoded. */
  async preload(prefix = ""): Promise<void> {
    if (!this.ctx) {
      this.pending.add(prefix);
      return;
    }
    await this.loadIndex();
    const jobs: Promise<void>[] = [];
    for (const [id, e] of Object.entries(this.index)) {
      const asked = prefix.includes(".engine-")
        ? id === prefix
        : prefix
          ? id.startsWith(prefix)
          : !LATER.test(id) && !WANTED.test(id);
      if (asked) {
        for (const f of e.files) jobs.push(this.fetchBuf(f, !e.loop));
      }
    }
    await Promise.all(jobs);
    if (!prefix) this.pack();
  }
  /** The sounds whose ids start so may be heard soon. May be said every frame. */
  want(prefix: string) {
    if (this.wanted.has(prefix)) return;
    this.wanted.add(prefix);
    void this.preload(prefix);
  }
  /** Fetches the WANTED ones nobody has asked for yet, so that only decoding is left to wait for. */
  private pack() {
    for (const [id, e] of Object.entries(this.index)) {
      if (!WANTED.test(id)) continue;
      for (const f of e.files) {
        if (this.loading.has(f) || this.packed.has(f)) continue;
        const p = this.fetchRaw(f);
        this.packed.set(f, p);
        p.catch(() => this.packed.delete(f)); // it is fetched again when asked for
      }
    }
  }
  /** Let go of a sample's decoded audio; `preload` brings it back. */
  unload(id: string) {
    for (const f of this.index[id]?.files ?? []) {
      this.buffers.delete(f);
      this.loading.delete(f);
    }
  }
  private fetchRaw(file: string): Promise<ArrayBuffer> {
    return fetch(
      /^(\/|data:|blob:|https?:)/.test(file) ? file : assetUrl(`/sfx/${file}`), // a plugin's is a whole URL
    ).then((r) => r.arrayBuffer());
  }
  private fetchBuf(file: string, mono: boolean): Promise<void> {
    if (this.buffers.has(file)) return Promise.resolve();
    let p = this.loading.get(file);
    if (!p) {
      const raw = this.packed.get(file) ?? this.fetchRaw(file);
      this.packed.delete(file); // (decoding takes it)
      p = raw
        .then((b) => this.ctx!.decodeAudioData(b))
        .then((buf) => {
          if (this.loading.get(file) === p)
            this.buffers.set(file, mono ? this.toMono(buf) : buf);
        })
        .catch(() => {
          /* missing sample: stay silent */
        });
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
  /** One of the decoded variants of `id`, at random, or null if not loaded yet. */
  buffer(id: string): { buf: AudioBuffer; gain: number } | null {
    const e = this.index[id];
    if (!e) return null;
    const f = e.files[Math.floor(Math.random() * e.files.length)];
    const buf = this.buffers.get(f);
    return buf ? { buf, gain: e.gain } : null;
  }
  has(id: string) {
    return !!this.index[id];
  }

  /** Fire-and-forget one-shot. Returns its gain node (for fades) or null if not playable now. */
  play(id: string, o: PlayOpts = {}): GainNode | null {
    if (!this.ready || (this.paused && (o.bus ?? "effects") !== "ui"))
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
  /** A WANTED one that nobody asked for (a mod's choice, or a surprise): decoded now, and played if that was quick. */
  private playLate(id: string, o: PlayOpts) {
    if (!this.index[id] || !WANTED.test(id)) return;
    const at = o.at ?? this.struck;
    const asked = performance.now();
    void this.preload(id).then(() => {
      const wait = (o.delay ?? 0) - (performance.now() - asked) / 1000;
      const b = this.buffer(id);
      if (!b || wait < -LATE) return;
      if (this.paused && (o.bus ?? "effects") !== "ui") return;
      this.strike(b, { ...o, at, delay: Math.max(0, wait) });
    });
  }
  private strike(b: { buf: AudioBuffer; gain: number }, o: PlayOpts): GainNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = b.buf;
    src.playbackRate.value =
      (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (o.jitter ?? 0.03));
    const g = ctx.createGain();
    g.gain.value = b.gain * (o.gain ?? 1);
    const to =
      o.out ??
      this.dest(
        o.bus ?? "effects",
        o.route ?? "hull",
        o.at,
        b.buf.duration / src.playbackRate.value,
      );
    src.connect(g).connect(to);
    src.start(ctx.currentTime + (o.delay ?? 0));
    src.onended = () => {
      g.disconnect();
      if (to instanceof PannerNode) to.disconnect();
    };
    return g;
  }

  /** Shared ~10 Hz scheduler for loop crossfades. */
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

/** Seamless crossfading loop. `gain` is the control point (ramp it); `rate` is its playbackRate (AudioParam-like). */
export class Loop {
  readonly gain: GainNode;
  private rate = 1;
  private cur: { src: AudioBufferSourceNode; g: GainNode; end: number } | null =
    null;
  private prev: AudioBufferSourceNode | null = null;
  private running = false;
  private over = false;
  private tick = () => this.schedule();
  private stopTimer = 0;

  constructor(
    private a: AudioEngine,
    private id: string,
    bus: BusName,
    route: Route,
    private xfade: number,
  ) {
    const ctx = a.ctx!;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(a.input(bus, route));
  }
  get playing() {
    return this.running;
  }
  start(fade = 0.3, level = 1) {
    const ctx = this.a.ctx!;
    if (!this.running) {
      this.running = true;
      clearTimeout(this.stopTimer);
      this.spawn(ctx.currentTime);
      this.a.addTick(this.tick);
    }
    this.gain.gain.cancelScheduledValues(ctx.currentTime);
    this.gain.gain.setTargetAtTime(level, ctx.currentTime, fade / 3);
  }
  set(level: number, tc = 0.08) {
    this.gain.gain.setTargetAtTime(level, this.a.ctx!.currentTime, tc);
  }
  setRate(r: number) {
    this.rate = r;
    // (the next copy may be waiting already, and the one before it still sounds)
    for (const src of [this.prev, this.cur?.src])
      src?.playbackRate.setTargetAtTime(r, this.a.ctx!.currentTime, 0.05);
  }
  /** Stopped for good: nothing of it stays connected. */
  end(fade = 0.4) {
    this.over = true;
    if (this.running) this.stop(fade);
    else this.gain.disconnect();
  }
  stop(fade = 0.4) {
    if (!this.running) return;
    const ctx = this.a.ctx!;
    this.gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
    this.stopTimer = window.setTimeout(() => this.halt(), fade * 1000 + 200);
  }
  private halt() {
    this.running = false;
    this.a.removeTick(this.tick);
    for (const src of [this.prev, this.cur?.src]) {
      try {
        src?.stop();
      } catch {
        /* already stopped */
      }
    }
    this.cur = this.prev = null;
    if (this.over) this.gain.disconnect();
  }
  private spawn(at: number) {
    const b = this.a.buffer(this.id);
    if (!b) {
      // Not decoded yet: retry on the next tick. (One that nobody asked for, a mod's choice, is asked for here.)
      if (WANTED.test(this.id)) this.a.want(this.id);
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
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(b.gain, at + x); // linear in, linear out: ~constant power for overlapped copies of the same material
    g.gain.setValueAtTime(b.gain, at + dur - x);
    g.gain.linearRampToValueAtTime(0, at + dur);
    src.start(at);
    src.stop(at + dur);
    this.prev = this.cur?.src ?? null;
    this.cur = { src, g, end: at + dur - x };
    src.onended = () => g.disconnect();
  }
  private schedule() {
    const ctx = this.a.ctx!;
    if (!this.cur) {
      this.spawn(ctx.currentTime);
      return;
    }
    // Start the next copy so it begins fading in exactly as the current one starts fading out.
    // (well ahead: a frame that takes long must not leave a gap)
    if (ctx.currentTime > this.cur.end - 0.8) this.spawn(this.cur.end);
  }
}

export const audio = new AudioEngine();
if (import.meta.env.DEV) Object.assign(window, { audio });
