/**
 * Mission Control for whoever flies on wings: the instructor in the other seat. Each kind has its lesson (a glider, a small
 * plane, a heavy or fast one, a spaceplane to orbit and home), every step of it said once a flight; and what goes wrong is
 * called when it does, and again if it goes on. When each line is due; how it behaves is in lines.ts, its words in
 * scripts/voice-manifest.json. The heights are landing.ts's.
 */
import { level } from "../sim/bodies";
import { difficulty } from "../sim/difficulty";
import { wheelTakes } from "../sim/landingLimits";
import type { SimEvent, Snapshot } from "../sim/protocol";
import { norm, qRotate } from "../sim/vec";
import { conj } from "../sim/turning";
import type { Compiled } from "../vessel/craft";
import { planeFacts } from "../vessel/plane";
import type { VoiceFrame } from "./voice";

/** Lines somebody says in other words just now: they are left out. */
export const hushed = new Set<string>();

/** fast: heavy or quick, so that it needs a long run and wide turns. space: it flies on air, and on without. */
type Kind = "glider" | "plane" | "fast" | "space";
/** What the coaching of a winged ship goes by, besides the rest. */
export interface WingView {
  kind: Kind;
  least: number; // m/s: the slowest it flies, full, low down at home
  bank: number; // rad it leans over, either way: π on its back
  cable: boolean; // on the winch
  steady: boolean; // Fly level is on
  rocket: boolean; // an engine runs that needs no air
  leave: boolean; // somebody aboard could bail out
}

/** m/s: what can't fly slower than this wants more runway and wider turns than a small plane. */
const FAST = 50;
const kinds = new WeakMap<Compiled, Pick<WingView, "kind" | "least"> | null>();
function kindOf(c: Compiled) {
  let k = kinds.get(c);
  if (k === undefined) {
    const facts = planeFacts(c);
    const least = facts?.stall ?? 0;
    const runs = c.engines.flatMap((e): { air?: unknown }[] =>
      e.modes?.length ? e.modes : [e],
    );
    const breathes = runs.some((e) => e.air);
    const kind = !runs.length
      ? "glider"
      : breathes && runs.some((e) => !e.air)
        ? "space"
        : least >= FAST
          ? "fast"
          : "plane";
    k = facts?.wheels ? { kind, least } : null;
    kinds.set(c, k);
  }
  return k;
}
/** The ship as its instructor sees it; null: it doesn't start on its wheels and fly on its wings. */
export function wingView(
  c: Compiled,
  s: Snapshot,
  steady: boolean,
): WingView | null {
  const is = kindOf(c);
  if (!is) return null;
  const up = qRotate(conj(s.q), norm(s.r));
  return {
    ...is,
    bank: Math.abs(Math.atan2(up[0], -up[2])),
    cable: !!s.cable && s.cable !== "ready",
    steady,
    rocket: c.engines.some(
      (e, i) =>
        (s.engLevel?.[i] ?? 0) > 0.1 &&
        !(e.modes?.[s.engMode?.[i] ?? e.mode ?? 0] ?? e).air,
    ),
    leave: s.crew.way === "bail" && s.crew.aboard.length > 0,
  };
}

const DEG = Math.PI / 180;
const HELLO: Record<Kind, string> = {
  glider: "welcome_glider",
  plane: "welcome_plane",
  fast: "welcome_fast",
  space: "welcome_space",
};
/** s between two calls of the same mistake. */
const AGAIN = 25;
/** What went wrong, in the order it matters: said whenever it does, not once a flight. */
const WRONG = [
  "wing_bail",
  "wing_over",
  "wing_dive",
  "wing_sink",
  "wing_high",
  "wing_slow",
  "wing_low",
  "wing_left",
  "wing_right",
] as const;
type Wrong = (typeof WRONG)[number];
/** There are only seconds to put these right: called at once, on a slow computer too (where few frames make up the wait). */
const QUICK = new Set<Wrong>(["wing_bail", "wing_over", "wing_dive"]);
/** Heading for rough ground: each said once in a landing or a take-off. */
const RUNS_OUT = ["wing_long", "wing_off_left", "wing_off_right"] as const;
type RunsOut = (typeof RUNS_OUT)[number];
export const repeats = (id: string) =>
  WRONG.includes(id as Wrong) || RUNS_OUT.includes(id as RunsOut);

/** The runway, if it is coming down toward it and about in line. */
function approach(f: VoiceFrame) {
  const r = f.runway;
  return r &&
    f.vDown > 0.5 &&
    r.off < 0.6 &&
    r.short > -r.half / 2 &&
    r.short < 3000 &&
    Math.abs(r.right) < 150 + 0.25 * Math.max(0, r.short)
    ? r
    : null;
}

export class Pilot {
  private t = 0;
  private idle = 0;
  private high = 0; // m, the highest this flight
  private out = false; // it has been over the air
  private home: "" | "air" | "slow" = ""; // on the way down from there: in the air again, then slow enough to fly
  /** s each mistake has gone on for, and when it was last called. */
  private wrong = new Map<Wrong, number>();
  private called = new Map<Wrong, number>();
  private steep = 0; // s a spaceplane has climbed too steeply
  private sink = 0; // m/s coming down, smoothed over a second or two
  private was = { speed: 0, down: 0 };
  private gain = { speed: 0, down: 0 }; // m/s², smoothed
  private landing = false; // it has been up, and hasn't stopped since
  private warned = new Set<"long" | "side">();
  /** Its rocket has lit: from here on it goes to orbit as any rocket does. */
  toOrbit = false;

  reset() {
    this.idle = this.high = this.steep = this.sink = 0;
    this.out = this.toOrbit = this.landing = false;
    this.warned.clear();
    this.home = "";
    this.wrong.clear();
    this.called.clear();
  }
  private ship = "";
  private wings = false;
  /** What to say of what happens to a plane; null: as of a rocket. The rest (countdown, staging, parachutes) is not for it, and no line has that name. */
  event(e: SimEvent) {
    if (!this.wings || e.type === "touchdown" || e.type === "destroyed")
      return null;
    if (e.type !== "winch") return "nothing";
    const id = e.on ? "winch_on" : "winch_off";
    return hushed.has(id) ? "nothing" : id;
  }
  /** Whether this is another plane than the last time. */
  another(f: VoiceFrame) {
    const was = this.ship;
    this.ship = f.ship;
    this.wings = !!f.wings;
    return this.wings && was !== f.ship;
  }
  /** The lines due now; each is said once a flight, but for those that `repeats`. */
  update(f: VoiceFrame): string[] {
    const w = f.wings;
    if (!w) return [];
    this.t += f.dt;
    for (const [k, now] of [
      ["speed", f.speed],
      ["down", f.vDown],
    ] as const) {
      const a = (now - this.was[k]) / Math.max(1e-3, f.dt);
      this.gain[k] += (a - this.gain[k]) * Math.min(1, f.dt / 0.5);
      this.was[k] = now;
    }
    this.sink += (f.vDown - this.sink) * Math.min(1, f.dt / 1.5);
    const off = this.runsOut(f);
    if (off) return [off];
    if (f.landed) return this.rolling(f, w);
    this.high = Math.max(this.high, f.height);
    if (level === "hard") return [];
    if (w.kind === "space") {
      const out = this.space(f, w);
      if (out) return out;
    }
    const wrong = this.mistake(f, w);
    return wrong ? [wrong] : this.lesson(f, w);
  }

  /**
   * Faster than its wheels take on rough ground, and on the way to it: off the far end of the runway it lands on, or off
   * a side. Said before it gets there.
   */
  private runsOut(f: VoiceFrame): RunsOut | null {
    // Up again, or stopped: what comes next is another landing or take-off.
    if (!f.landed && f.height > 15) {
      this.landing = true;
      this.warned.clear();
    } else if (f.landed && f.drift < 2) {
      this.landing = false;
      this.warned.clear();
    }
    const r = f.runway;
    const { rough } = difficulty();
    // (no rough, no harm: Easy. Hard is told nothing.)
    if (level === "hard" || !r || !rough) return null;
    if (f.drift <= Math.floor(wheelTakes(false) / rough)) return null;
    const over = Math.abs(r.along) <= r.half && Math.abs(r.right) <= r.wide;
    if (!over || (!f.landed && f.height > 15)) return null;
    // (under power it is taking off, or going round)
    if (
      this.landing &&
      f.throttle < 0.6 &&
      f.vDown > -1 &&
      r.off < 0.6 &&
      r.half - r.along < (f.drift * f.drift) / 10 &&
      !this.warned.has("long")
    ) {
      this.warned.add("long");
      return "wing_long";
    }
    const toEdge = r.wide - r.right * Math.sign(r.veer); // m
    if (f.landed && toEdge < 3 * Math.abs(r.veer) && !this.warned.has("side")) {
      this.warned.add("side");
      return r.veer > 0 ? "wing_off_right" : "wing_off_left";
    }
    return null;
  }

  /** On its wheels: ready to go, gathering speed, or down again. */
  private rolling(f: VoiceFrame, w: WingView): string[] {
    this.wrong.clear();
    if (f.new) {
      this.idle = f.loading ? 0 : this.idle + f.dt;
      const hello = HELLO[w.kind];
      return this.idle > 3 && !hushed.has(hello) ? [hello] : [];
    }
    if (this.high > 15) return f.drift > 8 ? ["wheels_down"] : [];
    // The winch lifts a glider by itself, unless nothing steadies it: then it runs on along the ground.
    const goes = w.kind === "glider" ? w.cable : f.throttle > 0.5;
    const enough = { glider: 1.7, plane: 1.2, fast: 1.2, space: 1.05 }[w.kind];
    return goes && f.drift > enough * w.least && f.tilt > 86 * DEG
      ? ["wing_rotate"]
      : [];
  }

  /** What is going wrong, if it has for long enough. */
  private mistake(f: VoiceFrame, w: WingView): Wrong | null {
    const on = approach(f);
    const astray = on ? on.wide + 8 + 0.03 * Math.max(0, on.short) : 0;
    const nose = Math.PI / 2 - f.tilt;
    const left = f.vDown > 0 ? f.height / f.vDown : Infinity; // s to the ground
    const falls = f.vDown > 15 && nose < -15 * DEG;
    const is: Record<Wrong, boolean> = {
      // Told what to do, and it falls as before: while there is time for the count and a parachute.
      wing_bail:
        w.leave &&
        f.vDown > 20 &&
        left > 6 &&
        left < 20 &&
        this.gain.down > -2 &&
        (this.lately("wing_over", 3.5) || this.lately("wing_dive", 3.5)),
      wing_over:
        !w.steady &&
        ((w.bank > 60 * DEG && Math.abs(nose) < 70 * DEG) ||
          (f.vDown > 4 && w.bank > 45 * DEG && nose < -5 * DEG)),
      wing_dive: falls && left < 14 && this.gain.down > -2,
      // The winch pulls a glider up at 42° as it should.
      wing_high:
        nose > (w.cable ? 50 : 25) * DEG &&
        f.speed < 1.4 * w.least &&
        this.gain.speed < -1,
      wing_sink: f.vDown > 6 && f.height < 50 && this.gain.down > -2,
      wing_slow: !w.steady && f.stall > 0.9, // (Fly level sees to that itself)
      // Where the path it is on meets the ground, this far short of the runway.
      wing_low:
        !!on &&
        f.height > 30 &&
        this.sink > 1 &&
        on.short - (f.height / this.sink) * f.drift > 100,
      wing_left: !!on && f.height < 150 && on.right < -astray,
      wing_right: !!on && f.height < 150 && on.right > astray,
    };
    let due: Wrong | null = null;
    for (const id of WRONG) {
      const s = is[id] && f.height > 15 ? (this.wrong.get(id) ?? 0) + f.dt : 0;
      this.wrong.set(id, s);
      if (due || s < (QUICK.has(id) ? 0.3 : 0.6)) continue;
      if (this.t - (this.called.get(id) ?? -Infinity) < AGAIN) continue;
      this.called.set(id, this.t);
      due = id;
    }
    return due;
  }
  /** It was called, at least this long ago, and not in another trouble than this one. */
  private lately(id: Wrong, s: number) {
    const ago = this.t - (this.called.get(id) ?? -Infinity);
    return ago > s && ago < AGAIN;
  }

  /** From the ground up, round, and down again. */
  private lesson(f: VoiceFrame, w: WingView): string[] {
    const out: string[] = [];
    const down = f.vDown > 0.5 && this.high > 60;
    const eased = f.throttle < 0.6;
    if (w.kind === "glider") {
      if (!w.cable && this.high > 150 && f.height < 0.5 * this.high)
        out.push("wing_home");
    } else {
      if (f.vDown < 0 && f.gear && f.height > 25) out.push("wing_gear");
      if (w.kind !== "space" && f.vDown < -2 && f.throttle > 0.9) {
        if (w.kind === "fast" && f.height > 120) out.push("wing_wide");
        if (f.height > 300) out.push("wing_cruise");
      }
      const home = this.home === "slow" && f.height > 1000;
      if ((f.fuelFrac < 0.001 || home) && !f.thrusting) out.push("wing_glide");
      else if (f.fuelFrac < 0.12 && f.height > 60) out.push("wing_fuel");
      if (
        down &&
        eased &&
        this.high > 200 &&
        f.height < 200 &&
        (!f.runway || approach(f)) // (not on the turns of the circuit)
      )
        out.push("wing_land");
      if (down && eased && f.height < 40 && f.drift > 1.9 * w.least)
        out.push("wing_fast");
    }
    if (down && f.height < 60) out.push("wing_line_up");
    if (down && f.height < 8) out.push("wing_flare");
    return out;
  }

  /** A spaceplane on its way to orbit, or home from it; null: it flies as any plane does. */
  private space(f: VoiceFrame, w: WingView): string[] | null {
    if (f.altitude > f.atmoTop) this.out = true;
    if (w.rocket && f.altitude > 15_000) {
      this.toOrbit = true;
      this.home = "";
    }
    if (this.out && f.vDown > 0 && f.altitude < 0.9 * f.atmoTop) {
      this.toOrbit = false;
      this.home ||= "air";
    }
    if (this.home && !this.toOrbit) {
      if (f.speed < 600) this.home = "slow";
      // (offered until it is said: somebody else may have the word just then)
      if (this.home === "slow")
        return f.altitude < 15_000 ? null : ["wing_glide"];
      if (f.speed < 1500) return [];
      // Its wings carry it back up out of the thick air, again and again, for an hour if it is let.
      return [f.vDown < -3 ? "space_skip" : "space_entry"];
    }
    if (this.toOrbit) return this.out ? [] : ["space_rocket"];
    if (this.out || f.altitude > 12_000) return this.climbs(f);
    if (f.vDown >= 0 || f.throttle < 0.9 || f.height < 400) return null;
    return [...this.lesson(f, w), "space_east", ...this.climbs(f)];
  }
  /** Too steep for an engine that needs the speed first. */
  private climbs(f: VoiceFrame): string[] {
    const over = f.vDown < 0 && f.height > 1500 && f.tilt < 76 * DEG;
    this.steep = over && f.throttle > 0.9 ? this.steep + f.dt : 0;
    return this.steep > 2 ? ["space_steep"] : [];
  }
}
