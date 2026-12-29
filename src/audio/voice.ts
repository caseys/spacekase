import { assetUrl } from "../assetUrl";
/**
 * Mission Control: radio callouts (files in public/voice, made by scripts/gen-voice.mjs).
 * Triggers come from sim events (onSimEvent) and a per-frame state check (`voice.update`).
 * When each line starts is decided here; everything about a single line (priority, when it goes stale, its wording,
 * what it flashes) is in lines.ts. One line plays at a time and is cut off only by priority 4 and what its rule lets cut in (`over`).
 * Everything else queues, and chatter waits if it would still be talking when a timed call is due. Pitch coaching also keeps a
 * 10 s gap between lines.
 */
import { audio } from "./engine";
import { hushWatch, watchTalking } from "./watchVoice";
import { radioStatic } from "./suit";
import { onSimEvent } from "../sim/events";
import { happened } from "../plugins/commands";
import { caption } from "../ui/messages";
import { clearHints, HINTED, showHints } from "../ui/voiceHints";
import {
  GAP_S,
  QMAX,
  SWITCH_S,
  burnSoonS,
  homeLow,
  lessonLine,
  rule,
  said,
  UNRECORDED,
} from "./lines";
import { Ascent } from "./ascent";
import type { climbStages } from "../sim/climb";
import { Landing, type WayHome } from "./landing";
import { Mission, sizeUp, type TripNote } from "./mission";
import { Pilot, repeats, type WingView } from "./pilot";
import { burnTimes, type ManeuverView } from "../sim/queue";
import { level, type Body } from "../sim/bodies";
import { CHUTE_LEAST } from "../sim/limits";
import type { Elements } from "../sim/kepler";
import { dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import type { Phase } from "../vessel/craft";
import type { StripView } from "../terrain/sites";

/** m/s: with more than this left, fuel isn't getting low. */
const LITTLE = 600;
/** What is read where it is spelled for the ear. */
const SHOWN: Record<string, string> = {
  meco: "MECO! Main engine cut off.",
  seco: "SECO! Second engine cut off.",
};

/** What asks for the next stage. */
const STAGE_NOW = /^(stage_soon|burnout|drop_dry)/;

/** What is said on the way to orbit, and of the way home from there. */
const WAY_UP =
  /^(turn|lean|pitch|alt|joy|burn|home|auto)_|^(stage_soon|drop_dry|ap_ok|not_yet|coast|node_set|pe_ok|orbit_|meco|seco|fuel_)/;

export interface VoiceFrame {
  loading: boolean; // the loading screen is up
  padSeq: number | null; // snap.pad?.seq, null off the pad
  altitude: number; // m
  speed: number; // surface-relative, m/s
  q: number; // Pa
  thrusting: boolean;
  fuelFrac: number; // 0..1 of total at launch
  apAlt: number; // apoapsis altitude, m (Infinity if unbound)
  peAlt: number; // periapsis altitude, m
  toAp: number; // s to apoapsis (NaN if none)
  sideways: number; // m/s round the body, the ground's turning included
  orbitSpeed: number; // m/s round it in an orbit just above the air
  circBurn: number; // s the burn at the top of the path takes to make it round
  homeBody: boolean; // in the home body's SOI
  noLink: boolean; // no link to the ground (the comms add-on's blackout)
  atmoTop: number; // m
  landed: boolean; // on the ground, at rest or not
  rest: boolean; // and standing still
  dt: number;
  tilt: number; // nose angle from vertical, rad (0 = straight up)
  east: number; // how far the nose points east: 1 all the way, -1 west
  vEast: number; // m/s, how fast it goes that way over the ground
  climb: ReturnType<typeof climbStages>; // what the stages left can do, the burning one first
  spent: "side" | "line" | null; // what the next stage lets go of is empty, and the rest burns on: where that is
  airTakes: number; // the air's side load the ship takes, Pa
  home: WayHome | null; // what comes down whole under its parachute
  moment: number; // another one: another ship, or gone back in time
  turn: number; // nose turn rate, rad/s
  sasPrograde: boolean;
  sasClimb?: boolean;
  node: boolean; // a maneuver node is planned
  auto: boolean; // auto burn is flying it
  chutes: number[]; // per parachute: 0 packed, >0 open (under CHUTE_LEAST: loose, no air fills it), -1 lost, -2 cut loose once down, -3 tangled
  chuteStages: number[]; // the stage that opens each parachute
  engineStages: number[]; // the stage that lights each engine
  throttle: number; // 0..1
  sasRetro: boolean;
  map: boolean; // the map view is up
  warp: number; // game seconds per real second
  toBurn: number; // s until the planned burn should start (NaN without one)
  height: number; // m from the bottom of the stack to the ground or sea
  vDown: number; // m/s, positive coming down
  drift: number; // m/s across the ground
  brake: number; // m/s² full thrust can take off the descent
  gear: boolean | null; // landing legs down; null if there are none
  ship: string; // the craft flown: its id, not its name
  body: number; // whose pull we're in
  target: number | null; // the body aimed at
  legs: boolean; // the craft has landing legs, on any stage
  crewed: boolean; // somebody is aboard
  dvLeft: number; // m/s aboard, all stages
  plan: ManeuverView[]; // the burns queued, next first
  enough: boolean; // and the fuel for all of them
  passSelene: number | null; // low point of a coming pass at Selene, m (null: the path doesn't go)
  ends: "landing" | "tight" | "impact" | null; // how the path comes down, as judged (src/sim/landing.ts); null: it doesn't, or nobody can tell
  late: boolean; // braking has to begin now
  lacks: string | null; // what that judgement found missing or tight (src/sim/landing.ts)
  /** Only by braking at once with the nose above retrograde (src/sim/landing.ts). */ noseUp?: boolean;
  brakeIn: number | null; // s until braking has to begin; null: it needn't, or has
  pod: boolean; // a sealed survival pod: no engine, no parachute, and it bounces
  base: boolean; // there is a base or a launch site on this body
  control: boolean; // the ship takes orders
  power: boolean; // and has the electricity to
  wings: WingView | null; // it starts on its wheels and flies on its wings
  new: boolean; // it hasn't left yet
  stall: number; // as near to stalling as 1
  /** Against the nearest runway; null: none. */ runway: StripView | null;
  /** What this landing has broken (off: parts have come off); null: nothing. */ hurt?: {
    off: boolean;
  } | null;
}

/** What the calls on the way to orbit go by. */
export function orbitCall(
  B: Body,
  r: Vec3,
  v: Vec3,
  el: Elements | null,
  stages: Phase[],
) {
  const up = norm(r);
  // What the speed at the top lacks of a round orbit's there.
  const lacks =
    el && el.e < 1
      ? Math.sqrt(B.mu / el.apoapsis) * (1 - Math.sqrt(1 - el.e))
      : 0;
  return {
    sideways: len(sub(v, scale(up, dot(v, up)))),
    orbitSpeed: Math.sqrt(B.mu / (B.radius + (B.atmosphere?.top ?? 0))),
    circBurn: burnTimes(stages, [lacks])[0],
  };
}

/** Off the runway, though near enough that it was meant for it. past, over: m past its ends and sides that still count as on. */
const beside = (r: StripView | null | undefined, past = 0, over = 0) =>
  !!r &&
  (Math.abs(r.right) > r.wide + over || Math.abs(r.along) > r.half + past) &&
  Math.hypot(r.right, r.along) < 3000;

/** A clip's length from its size: the radio takes are 96 kbps MP3. */
const BYTES_PER_S = 12_000;

class Voice {
  /** bytes: how large its first file is, which says how long it takes before that is here. */
  private index: Record<
    string,
    { files: string[]; text: string; bytes?: number }
  > = {};
  /** Still compressed (6 MB in all, 100 MB decoded): each line is decoded when it is said. */
  private clips = new Map<string, ArrayBuffer>();
  private coming = new Map<string, Promise<ArrayBuffer | undefined>>();
  private all = false;
  private loaded = false;
  /** The line being said (or decoded): the narrator waits while it plays. */
  cur: {
    src: AudioBufferSourceNode | null;
    end: number;
    id: string;
  } | null = null;
  /** The story's narrator is talking until then (src/app/narrator.ts): one voice at a time. */
  gives: { until: number; src: AudioBufferSourceNode } | null = null;
  private ascent = new Ascent();
  private landing = new Landing();
  private mission = new Mission();
  private pilot = new Pilot();
  private waiting = false; // on the pad, before the countdown
  private burnId = 0; // the next burn, for the call back from the map
  private queue: { id: string; at: number }[] = [];
  /** Somebody else says what this flight is about: only these lines are said, and those with flight help off too. Null: all of them. */
  only: ReadonlySet<string> | null = null;
  private f: VoiceFrame | null = null;
  private done = new Set<string>();
  private idleT = 0;
  private qPeak = 0;
  private liftT = Infinity;
  private t = 0;
  private pitchSaid = -99;
  private dead = false;
  private torn = false;
  private burnT = 0;
  private down: string | null = null; // what to say of the landing, once it stands
  private touched: StripView | null = null; // and where it first touched
  private lit = false; // the engine has been burning in flight and hasn't been called off yet
  private ascending = false; // this flight has been seen on its way up under thrust
  private upper = false; // a later engine stage has lit: the next cutoff is SECO
  private dry = false; // a burnout still to be talked about
  private offT = 0;
  private onT = 0;
  private padSeq: number | null = null; // the pad's clock as last heard
  private orbitT = -1;
  private homeT = -1; // s until the way home is told
  private slowed = false; // time warp was ended for the burn that comes
  private at: { ship: string; moment: number } | null = null;
  private gapUntil = 0;
  private explainOrbit = false;
  private orbitShown = false;
  /** Called once, when the map is up while the circularize burn is being explained: show the whole orbit. */
  onShowOrbit: () => void = () => {};
  /** The burn at the top of the climb is near, and time runs fast. */
  onBurnNear: () => void = () => {};

  init() {
    onSimEvent((e) => {
      // Of what happens to a rocket, a plane's pilot needs to hear little.
      const own = this.pilot.event(e);
      if (own) return void this.say(own);
      switch (e.type) {
        case "deluge":
          this.say("cd3"); // "two" and "one" go by the pad's clock (update)
          break;
        case "ignition":
          if (e.stage === 0) this.once("ignition");
          else if (this.t - this.liftT < Infinity && this.t > this.liftT)
            this.upper = true;
          break;
        case "clampRelease":
          this.once("clamps");
          break;
        case "liftoff":
          this.liftT = this.t;
          this.once("climb");
          break; // 'clamps' already said "and liftoff!" at the release
        case "stage": {
          if (this.t - this.liftT < 3) break;
          // Done: a call for it that is still being said, or waits, would have the next stage let go too.
          this.ascent.staged();
          this.queue = this.queue.filter((q) => !STAGE_NOW.test(q.id));
          if (this.cur && STAGE_NOW.test(this.cur.id)) this.stop();
          if (e.detaches && this.dry && this.lit) {
            this.cutoff();
            this.dry = false;
          } // staged before the cutoff was called
          if (this.f?.chuteStages.includes(e.stage)) {
            if (this.f.atmoTop > this.f.altitude) this.say("chute_stage");
          } else if (/fairing/i.test(e.label)) this.say("fairing");
          else if (e.detaches) this.say("stage_sep");
          else if (this.f?.engineStages.includes(e.stage))
            this.say("stage_light");
          break;
        }
        case "burnout":
          if (this.t - this.liftT > 5 && !this.done.has("pe_ok"))
            this.dry = true;
          break; // said after the cutoff call
        case "chuteTorn":
          this.torn = true;
          this.once("chute_torn");
          break;
        case "overheat":
          this.once("overheat_hint");
          break;
        case "touchdown":
          if (this.landing.airT > 5) {
            this.touched = this.f?.runway ?? null;
            this.down = this.f?.pod
              ? "pod_down"
              : e.speed >= (e.water ? 10 : 8)
                ? "touchdown_hard"
                : e.water
                  ? "splashdown"
                  : this.f?.homeBody
                    ? "touchdown_ok"
                    : "touchdown_away"; // once it has come to rest: it may fall over yet
          }
          break;
        case "destroyed": // everything scheduled or queued stops; only the crash line follows
          this.dead = true;
          this.down = null;
          this.queue = [];
          try {
            this.cur?.src?.stop();
          } catch {
            /* stopped */
          }
          this.cur = null;
          clearHints();
          this.say(this.crashLine(e.reason));
          break;
      }
    });
    audio.onUnlock(() => void this.load());
  }

  /** What went wrong, so the crash call can teach it. */
  private crashLine(reason: string) {
    const f: Partial<VoiceFrame> = this.f ?? {};
    const chutes = f.chutes ?? [];
    let id = "crash";
    if (reason === "burnup" || reason === "aero" || reason === "debris")
      id = `crash_${reason}`;
    else if (reason.startsWith("tipped")) id = "crash_tipped";
    else if (reason.startsWith("impact")) {
      id = f.wings
        ? "crash_impact"
        : f.pod
          ? "crash_pod"
          : f.atmoTop === 0
            ? "crash_vacuum"
            : !chutes.length
              ? f.crewed === false
                ? "crash" // (it was one way)
                : "crash_nochute"
              : chutes.every((c) => c < 0)
                ? "crash_chutelost"
                : chutes.every((c) => c === 0)
                  ? "crash_packed"
                  : "crash_impact";
    }
    return this.index[id] ? id : "crash";
  }

  private async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      this.index = await (await fetch(assetUrl("/voice/index.json"))).json();
    } catch {
      /* no voice files: stay silent */
    }
  }
  private clip(f: string): Promise<ArrayBuffer | undefined> {
    let c = this.coming.get(f);
    if (!c) {
      c = fetch(assetUrl(`/voice/${f}`))
        .then((r) => (r.ok ? r.arrayBuffer() : undefined))
        .catch(() => undefined);
      this.coming.set(f, c);
      void c.then((data) => {
        if (data) this.clips.set(f, data);
        else this.coming.delete(f); // asked for again the next time
      });
    }
    return c;
  }
  private fetch(which: (id: string) => boolean) {
    for (const [id, e] of Object.entries(this.index))
      if (which(id)) for (const f of e.files) void this.clip(f);
  }
  /** He will be talking (flight help is on): all he may say, 15 MB, is fetched now. Without that a line is fetched as it is said. May be said every frame. */
  expect() {
    if (this.all || !Object.keys(this.index).length) return;
    this.all = true;
    this.fetch(() => true);
  }

  /** Say a line once per flight. */
  private once(id: string) {
    if (!this.done.has(id) && this.say(id)) this.done.add(id);
  }

  private cutoff() {
    this.lit = false;
    this.once(this.upper ? "seco" : "meco");
  }

  /** A flight message with something to say about a survival pod. */
  heard(message: string) {
    const id = message.startsWith("The pod is sealed and away")
      ? "pod_away"
      : message.startsWith("The pod has 5 days")
        ? "pod_air_5d"
        : message.startsWith("The pod has a day")
          ? "pod_air_1d"
          : message.startsWith("The pod has an hour")
            ? "pod_air_1h"
            : /pod (ran |is )?out of air/.test(message)
              ? "pod_lost"
              : null;
    if (id) this.say(id);
  }

  private reset() {
    this.lit = this.upper = this.dry = this.ascending = false;
    this.offT = this.onT = 0;
    this.dead = false;
    this.torn = false;
    this.burnT = 0;
    this.done.clear();
    this.queue = [];
    this.qPeak = 0;
    this.liftT = Infinity;
    this.pitchSaid = -99;
    this.orbitT = this.homeT = -1;
    this.slowed = false;
    this.idleT = 0;
    this.explainOrbit = false;
    this.orbitShown = false;
    this.landing.reset();
    this.ascent.reset();
    this.mission.reset();
    this.pilot.reset();
    this.burnId = 0;
    clearHints();
  }

  /** Still worth saying? Not if a later call has been made, or its own rule in lines.ts says the moment has gone. */
  private relevant(id: string) {
    const r = rule(id);
    const f = this.f;
    if (r.after?.some((l) => this.done.has(l))) return false;
    return (
      !f ||
      !r.stale?.(f, {
        done: this.done,
        qPeak: this.qPeak,
        length: this.length(id),
      })
    );
  }

  /** The take that fits the controls (`_t` on touch screens, which names on-screen controls, not keys). */
  private take(base: string) {
    const f = this.f;
    const v = f && rule(base).wording?.(f);
    const line = v && (this.index[v] || UNRECORDED[v]) ? v : base;
    const id =
      document.body.classList.contains("touch") && this.index[line + "_t"]
        ? line + "_t"
        : line;
    return { line, id };
  }

  private length(base: string) {
    return (this.index[this.take(base).id]?.bytes ?? 0) / BYTES_PER_S;
  }

  /**
   * Seconds of clear air before the next call tied to the clock (the burn, a height). Chatter only starts if it
   * will be over by then, so a timed call never has to wait behind a tip.
   */
  private freeAir() {
    const f = this.f;
    if (!f) return Infinity;
    const warp = Math.max(1, f.warp);
    return Math.min(
      this.burnSlot(f, warp),
      this.landing.next(f) / warp,
      this.ascent.next(f) / warp,
    );
  }

  private burnSlot(f: VoiceFrame, warp: number) {
    if (
      f.landed ||
      f.thrusting ||
      !(f.apAlt > f.atmoTop && f.peAlt < f.atmoTop)
    )
      return Infinity;
    if (f.node && f.toBurn > 0) {
      return (
        f.toBurn / warp -
        (f.map && !this.done.has("burn_coming")
          ? this.length("burn_coming") + SWITCH_S
          : 0)
      );
    }
    if (!f.auto && f.toAp > 0 && !this.done.has("burn_soon"))
      return (f.toAp - burnSoonS(f)) / warp;
    return Infinity;
  }

  private fits(id: string) {
    return rule(id).urgent || this.length(id) + GAP_S <= this.freeAir();
  }

  private may(id: string) {
    return this.only ? this.only.has(id) : said(id, audio.settings.voice);
  }

  /** Returns true if the line was played or queued (so `once` can mark it done); false if dropped. */
  say(id: string): boolean {
    if (!audio.ready || !this.may(id)) return true; // nothing to say: don't retry
    if (!this.index[id] && !UNRECORDED[id]) return true;
    if (this.dead && !id.startsWith("crash")) return true;
    if (this.deaf) {
      this.hiss();
      return true;
    }
    if (!this.relevant(id) || this.ascent.hushes(id)) return true;
    if (id.startsWith("pitch") && this.t - this.pitchSaid < 10) return false; // space the coaching out; retried later
    if (audio.covered) {
      if (!this.queue.some((q) => q.id === id))
        this.queue.push({ id, at: audio.ctx!.currentTime });
      return true;
    }
    const r = rule(id);
    const now = this.now;
    const playing = this.cur && this.cur.end > now ? rule(this.cur.id) : null;
    const sung = this.others() && r.pri < 3; // tips wait for a song to finish; what matters now goes over it
    if (playing || sung || now < this.gapUntil || !this.fits(id)) {
      const over = r.over ?? (r.pri >= 4 ? 4 : 0);
      if (
        over &&
        (!playing || (playing.pri <= over && !(r.call && playing.call)))
      ) {
        try {
          this.cur?.src?.stop();
        } catch {
          /* stopped */
        }
        this.cur = null;
      } else {
        if (r.call) this.queue = this.queue.filter((q) => !rule(q.id).call); // only the newest height is worth hearing
        if (!this.queue.some((q) => q.id === id))
          this.queue.push({ id, at: now });
        return true;
      }
    }
    this.start(id);
    return true;
  }

  /** It waits its turn to be said. */
  waits(id: string) {
    return this.queue.some((q) => q.id === id);
  }

  /**
   * A lesson's line (app/lessons.ts): at once, over whatever is being said, never queued, and after a crash too (the
   * rooms it is heard in are no flight). shows: the controls it is about there, in place of its own. Gives back how long it
   * takes, s (0: there is nothing to hear).
   */
  teach(id: string, shows?: () => string[]): number {
    if (!audio.ready || !said(id, audio.settings.voice) || !this.index[id])
      return 0;
    this.stop();
    const room = id.split("_")[0] + "_";
    this.fetch((x) => x.startsWith(room)); // the others of the same lesson come next
    const turn = ++this.taught;
    audio.whenSeen(() => {
      if (turn === this.taught) this.start(id, shows);
    });
    return this.length(id);
  }
  /** Counts them: one that waits for the picture is not said once another is, or the room is left. */
  private taught = 0;
  /** What is being said just now is a lesson's. */
  get teaching() {
    const { cur } = this;
    return !!cur && cur.end > this.now && lessonLine(cur.id);
  }
  /** The room is left: a lesson's line stops. */
  hush() {
    this.taught++;
    if (this.cur && lessonLine(this.cur.id)) this.stop();
  }
  private stop() {
    try {
      this.cur?.src?.stop();
    } catch {
      /* stopped */
    }
    this.cur = null;
    this.gapUntil = 0;
  }

  private lag = 0; // s the sound's clock has stood still
  private heardAt = { sound: -1, page: 0, still: 0 };
  /**
   * The sound's clock, s. It stands still when the computer's sound does (headphones gone, a device that hangs): a line would
   * then never end, and Mission Control say no more, in writing neither. So for as long as it hangs, the page's clock goes on.
   */
  get now() {
    return audio.ctx!.currentTime + this.lag;
  }
  private listen() {
    const { heardAt: was } = this;
    const sound = audio.ctx!.currentTime;
    const page = performance.now() / 1000;
    const dt = Math.min(0.5, page - was.page);
    was.still =
      sound === was.sound && audio.ctx!.state === "running"
        ? was.still + dt
        : 0;
    if (was.still > 1) this.lag += dt;
    was.sound = sound;
    was.page = page;
  }

  /** What was started while the sound hung is over by the page's clock: it isn't all heard at once when the sound comes back. */
  private runOut() {
    for (const x of [this.cur, this.gives]) {
      const end = x && ("end" in x ? x.end : x.until);
      if (!x?.src || end! > this.now) continue;
      try {
        x.src.stop();
      } catch {
        /* stopped */
      }
      if ("end" in x) x.src = null;
      else this.gives = null;
    }
  }
  /** Another ship is flown, or this one from an earlier moment: what was said and counted on the way to orbit was of the other. */
  private elsewhere(f: VoiceFrame, ship: boolean) {
    this.orbitT = this.homeT = -1;
    this.padSeq = null; // another pad's clock, or an earlier time on this one
    this.slowed = false;
    this.dead = false;
    this.ascending &&= !ship && f.peAlt < f.atmoTop;
    // (in orbit, the way up is behind it: only the way home is told anew)
    const anew = f.peAlt > f.atmoTop ? /^home_/ : WAY_UP;
    for (const id of this.done) if (anew.test(id)) this.done.delete(id);
    this.queue = this.queue.filter((q) => !WAY_UP.test(q.id));
    if (ship) this.ascent.reset();
    else this.ascent.rewind();
  }

  /** Somebody else has the word: a song, the narrator or the watch. */
  private others() {
    return (
      audio.singing || this.now < (this.gives?.until ?? 0) || watchTalking()
    );
  }

  private start(base: string, shows?: () => string[]) {
    if (this.gives) {
      // What matters now doesn't wait for the narrator, and nobody talks over him either.
      try {
        this.gives.src.stop();
      } catch {
        /* stopped */
      }
      this.gives = null;
    }
    hushWatch();
    this.ascent.heard(base);
    this.done.add(base);
    const { line, id } = this.take(base);
    const touch = document.body.classList.contains("touch");
    if (/^(pitch|turn)/.test(base)) this.pitchSaid = this.t;
    if (base === "coast") this.explainOrbit = true;
    const words = UNRECORDED[line];
    const says = typeof words === "function" ? words(this.f!) : words;
    if (!this.index[id] || (says && says !== this.index[id].text)) {
      // Words only: they hold the channel as long as they are up, as a take would.
      const end = this.now + 5;
      this.cur = { src: null, end, id: base };
      this.gapUntil = end;
      const { flash, hold } = rule(base);
      if (flash)
        showHints(() => (this.f ? flash(this.f, touch) : []), hold ?? 8);
      else clearHints();
      caption(says, "Mission Control", 5);
      return;
    }
    const { files } = this.index[id];
    const here = files.filter((f) => this.clips.has(f));
    const from = here.length ? here : files;
    const clip = this.clip(from[Math.floor(Math.random() * from.length)]);
    const ctx = audio.ctx!;
    // Holds the channel while it comes and decodes (a few ms, if it was here); a line that cuts in meanwhile replaces `cur`, and this one never starts.
    const cur: NonNullable<Voice["cur"]> = {
      src: null,
      end: this.now + 2,
      id: base,
    };
    this.cur = cur;
    this.gapUntil = cur.end;
    const hint = rule(line).flash ?? rule(base).flash;
    const hold = rule(base).hold;
    clip
      .then((data) => ctx.decodeAudioData(data!.slice(0))) // (it couldn't be had: caught below)
      .then((buf) => {
        if (this.cur !== cur) return;
        this.play(cur, buf);
        const says = SHOWN[id] ?? this.index[id].text;
        caption(says, "Mission Control", buf.duration + 1);
        happened("message", `Mission Control: ${says}`); // (an agent reads it)
        if (shows) showHints(shows, HINTED);
        else if (hint)
          showHints(
            () => (this.f ? hint(this.f, touch) : []),
            hold ?? buf.duration + 3,
          );
        else clearHints();
      })
      .catch(() => {
        if (this.cur === cur) {
          this.cur = null;
          this.gapUntil = 0;
        }
      });
  }

  private play(cur: NonNullable<Voice["cur"]>, buf: AudioBuffer) {
    const ctx = audio.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 2.2; // the radio clips are mastered quiet (about -26 LUFS); the master limiter catches peaks
    src.connect(g).connect(audio.voiceBus);
    src.start();
    audio.duckSong(buf.duration);
    cur.src = src;
    cur.end = this.now + buf.duration;
    this.gapUntil = this.now + buf.duration + (rule(cur.id).gap ?? GAP_S);
  }

  /** What the trip to Selene calls for. A line that isn't heard (the voice is off, its moment is wrong) can come again. */
  private coach(f: VoiceFrame) {
    for (const id of this.mission.update(f)) {
      this.say(id);
      if (this.cur?.id !== id && !this.queue.some((q) => q.id === id))
        this.mission.unsay(id);
    }
  }
  /** How far the coaching has got with this ship, to be kept with the world. */
  tripOf(ship: string) {
    return this.mission.note(ship);
  }
  /** Another ship is taken up, or this one again. */
  resume(ship: string, trip?: TripNote | null) {
    this.dead = false;
    this.mission.recall(ship, trip);
  }

  /** With a crew aboard and no link, nothing is heard from the ground but static. */
  private deaf = false;
  private hissed = -Infinity;
  private hiss() {
    if (this.t - this.hissed < 8) return;
    this.hissed = this.t;
    radioStatic(0.6);
  }

  /** The deluge starts at 3 on the pad's clock and ignition is at 6. A step past both numbers says only the later. */
  private countDown(seq: number | null) {
    const was = this.padSeq;
    this.padSeq = seq;
    if (was === null || was < 0 || seq === null || seq >= 6) return;
    if (was < 5 && seq >= 5) this.say("cd1");
    else if (was < 4 && seq >= 4) this.say("cd2");
  }

  update(f: VoiceFrame) {
    if (!audio.ready || !this.loaded) return;
    this.listen();
    this.t += f.dt;
    this.f = f;
    const deaf = f.noLink && f.crewed;
    // (cut off in the middle of a line, and nothing that was waiting gets through)
    if (deaf && !this.deaf && this.cur) {
      this.stop();
      this.queue = [];
      this.hiss();
    }
    this.deaf = deaf;
    if (this.at && (this.at.ship !== f.ship || this.at.moment !== f.moment))
      this.elsewhere(f, this.at.ship !== f.ship);
    this.at = { ship: f.ship, moment: f.moment };
    this.countDown(f.padSeq);
    this.runOut();
    if (this.down && f.rest) {
      // Down somewhere near a runway but not on it is nothing to call smooth.
      // (15 m and 2 m: where it touched is from a moment before)
      const missed =
        !!f.wings && (beside(this.touched, 15, 2) || beside(f.runway));
      // And nothing that broke something was smooth. With parts off there is no line that is true.
      const smooth =
        this.down === "touchdown_ok" || this.down === "touchdown_away";
      if (!(f.hurt?.off && (smooth || this.down === "touchdown_hard")))
        this.say(
          smooth && f.hurt
            ? "touchdown_hard"
            : missed && this.down === "touchdown_ok"
              ? "touchdown_off"
              : this.down,
        );
      this.down = null;
    } else if (!f.landed) this.down = null;
    const now = this.now;
    if (this.pilot.another(f)) this.reset();
    for (const id of this.landing.update(f)) this.say(id); // first: a height due now goes ahead of anything waiting
    if (this.explainOrbit && !this.orbitShown && f.map && !f.node) {
      this.orbitShown = true;
      this.onShowOrbit();
    }
    // Drain the queue when the channel frees (drop stale entries).
    if (audio.covered) for (const q of this.queue) q.at = now;
    const held =
      audio.covered ||
      (this.others() && !this.queue.some((q) => rule(q.id).pri >= 3));
    if (held) for (const q of this.queue) if (q.id === "welcome") q.at = now; // still welcome afterwards
    if (!held && this.queue.length && !(this.cur && this.cur.end > now)) {
      // Drop what is old or overtaken, then the highest priority (oldest first) that has room to be said.
      this.queue = this.queue.filter((q) => {
        const due = this.relevant(q.id) && !this.ascent.hushes(q.id);
        const keep = due && now - q.at < (rule(q.id).ttl ?? 15);
        if (!keep) this.mission.unsay(q.id);
        if (due && !keep) this.done.delete(q.id); // still true, and nobody has heard it
        return keep;
      });
      this.queue.sort((a, b) => rule(b.id).pri - rule(a.id).pri || a.at - b.at);
      const i = this.queue.findIndex(
        (q) => (now >= this.gapUntil || rule(q.id).call) && this.fits(q.id),
      );
      if (i >= 0) this.start(this.queue.splice(i, 1)[0].id);
    }
    if (f.wings) {
      for (const id of this.pilot.update(f)) {
        if (repeats(id)) this.say(id);
        else this.once(id);
      }
      if (!this.pilot.toOrbit) return;
    }
    const came = !this.waiting;
    this.waiting = f.padSeq !== null && f.padSeq < 0;
    if (this.waiting) {
      if (came && (this.done.size || this.dead)) this.reset();
      this.idleT = f.loading ? 0 : this.idleT + f.dt; // the welcome waits until the pad is on screen
      if (this.idleT > 3) this.once("welcome");
      if (this.done.has("welcome")) this.coach(f);
      return;
    }
    this.coach(f);
    if (!this.mission.homebound)
      for (const id of this.ascent.update(f)) {
        this.say(id);
        // Once for each burn: whoever warps on after that means to.
        if (!id.startsWith("burn_") || id === "burn_ahead" || this.slowed)
          continue;
        this.slowed = true;
        if (f.warp > 1 && this.may(id) && !this.deaf) this.onBurnNear();
      }
    if (f.thrusting) this.slowed = false;
    // Still in the map: call them back so the line ends a few seconds before the engine lights. Once a burn.
    if (f.plan[0] && f.plan[0].id !== this.burnId) {
      this.burnId = f.plan[0].id;
      this.done.delete("burn_coming");
      this.slowed = false;
    }
    if (
      f.map &&
      !f.landed &&
      !f.thrusting &&
      f.toBurn > 0 &&
      f.toBurn / Math.max(1, f.warp) < this.length("burn_coming") + SWITCH_S
    ) {
      this.once("burn_coming");
    }
    if (!f.homeBody) return;
    const up = f.vDown < 0;
    const air = !f.landed && f.altitude < f.atmoTop;
    if (f.thrusting && up && air) this.ascending = true;
    // How the nose is handled. (Where it belongs: ascent.ts.)
    const orbit = !this.ascent.noOrbit;
    if (
      orbit &&
      !f.wings &&
      f.padSeq === null &&
      !f.landed &&
      f.altitude > 150
    ) {
      const deg = (f.tilt * 180) / Math.PI;
      if (f.altitude < 15000 && f.q > 3000 && (f.turn * 180) / Math.PI > 5)
        this.once("pitch_fast");
      if (f.altitude > 0.5 * f.atmoTop && deg > 75) this.once("pitch_horizon");
    }
    if (f.padSeq === null && !f.landed && up) {
      if (!f.wings) {
        if (f.altitude > 120) this.once("tower");
        if (orbit && f.altitude > 3000) this.once("speed_fact");
        if (f.altitude > f.atmoTop / 6) this.once("alt_20");
      }
      if (f.altitude > f.atmoTop / 3) this.once("alt_40");
      if (f.altitude > f.atmoTop) this.once("alt_70");
    }
    // Engine cutoff. The short wait rides over the gap between one stage and the next.
    if (f.thrusting) {
      this.offT = 0;
      this.onT += f.dt;
      if (f.padSeq === null && !f.landed) this.lit = true;
      if (this.onT > 0.5) this.dry = false; // a booster ran out but we're still burning
    } else {
      this.onT = 0;
      this.offT += f.dt;
      if (this.offT > 0.5 && !f.landed) {
        if (this.lit) this.cutoff();
        if (this.dry) {
          this.dry = false;
          this.once("burnout");
        }
      }
    }
    // Max-Q: warn on the way up, call the peak once pressure is falling.
    this.qPeak = Math.max(this.qPeak, f.q);
    if (air && !f.wings && f.q > 0.6 * QMAX && f.q >= this.qPeak * 0.98)
      this.once("maxq_approach");
    if (air && !f.wings && this.qPeak > 8000 && f.q < this.qPeak * 0.9)
      this.once("maxq");
    // (a small stage still full on top of a big one that is spent is a long way yet)
    if (
      f.thrusting &&
      f.fuelFrac < 0.12 &&
      f.dvLeft < LITTLE &&
      f.altitude > 500
    )
      this.once("fuel_low");
    // In orbit. (The way there, up to the last burn: ascent.ts.)
    if (orbit && !f.landed && f.altitude > 1000 && !this.mission.homebound) {
      if (
        f.peAlt > f.atmoTop &&
        f.apAlt < 5e7 &&
        this.ascending &&
        !this.done.has("pe_ok") &&
        !this.done.has("pe_ok_auto")
      ) {
        this.once(this.done.has("auto_on") ? "pe_ok_auto" : "pe_ok");
        this.orbitT = 8;
      }
    }
    // A planned burn: from here the program flies, so explain rather than instruct.
    if (
      f.node &&
      !f.landed &&
      f.altitude > f.atmoTop / 3 &&
      f.peAlt < f.atmoTop &&
      !this.mission.homebound
    ) {
      if (!f.auto && !f.thrusting) this.once("node_set");
      if (f.auto)
        this.once(
          f.thrusting && this.done.has("auto_on") ? "auto_lit" : "auto_on",
        );
    }
    // Descent and parachute. The canopy tears if opened too fast, so hold it until low and slow.
    const hasAir = f.atmoTop > 0; // no air, no talk of parachutes (and low ground there is below altitude 0)
    if (
      hasAir &&
      !f.landed &&
      !up &&
      !f.thrusting &&
      f.altitude < f.atmoTop &&
      this.t - this.liftT > 20
    ) {
      const packed = f.chutes.length > 0 && f.chutes.every((c) => c === 0);
      if (f.altitude < f.atmoTop * 0.85 && f.speed > 1000 && !f.pod)
        this.once("reentry"); // (nothing to point or pack in a pod)
      if (packed && f.altitude < 20000 && f.altitude > 5000 && f.speed > 250)
        this.once("chute_wait");
      if (packed && f.altitude < 5000 && f.speed < 250) this.once("chute_now");
    }
    if (!f.landed && f.chutes.some((c) => c >= CHUTE_LEAST))
      this.once("chute_open");
    // A lost canopy with no tear event burned away (the short wait lets the event arrive first).
    this.burnT =
      !f.landed && f.chutes.some((c) => c === -1) ? this.burnT + f.dt : 0;
    if (this.burnT > 0.5 && !this.torn) this.once("chute_burned");
    // Running dry, and coming down with nothing to slow us. (On wings it glides.)
    if (
      !f.wings &&
      !f.landed &&
      f.fuelFrac <= 0.001 &&
      f.altitude > 500 &&
      !this.done.has("pe_ok") &&
      !this.done.has("pe_ok_auto") &&
      (hasAir
        ? f.chutes.length || f.ends === "impact" || f.ends === null
        : f.ends === "impact")
    ) {
      this.once(
        !hasAir
          ? "fuel_out_vacuum"
          : f.chutes.length
            ? "fuel_out"
            : "fuel_out_nochute",
      );
    }
    if (
      hasAir &&
      !f.chutes.length &&
      (f.ends === "impact" || f.ends === null) &&
      !f.landed &&
      !up &&
      !f.thrusting &&
      f.altitude < 8000 &&
      f.speed > 50 &&
      this.t - this.liftT > 20 &&
      !this.done.has("fuel_out_nochute")
    ) {
      this.once(f.pod ? "pod_falling" : "no_chute");
    }
    if (this.orbitT > 0) {
      this.orbitT -= f.dt;
      if (this.orbitT <= 0) {
        this.once("orbit_fact");
        this.homeT = 14;
      }
    }
    // The way home, for a ship that is made for no more than this orbit and comes down whole: brake, and let go of the rest.
    const homeward =
      level !== "hard" &&
      f.home &&
      f.target === null &&
      !f.legs &&
      f.altitude > f.atmoTop &&
      !f.thrusting &&
      !f.node;
    if (!homeward) return;
    if (this.homeT > 0) this.homeT -= f.dt;
    else if (this.homeT > -1) {
      this.homeT = -1;
      const stays = sizeUp(f.dvLeft, f.legs, true, f.crewed) === "small";
      if (stays && f.climb.length && f.peAlt > f.atmoTop && homeLow(f.body) > 0)
        this.once("home_how");
    }
    if (this.done.has("home_how") && f.peAlt < 2 * homeLow(f.body))
      this.once("home_drop");
  }
}

export const voice = new Voice();
