/**
 * Mission Control for whoever flies on wings: the instructor in the other seat. Each kind has its lesson (a glider, a small
 * plane, a heavy or fast one, a spaceplane to orbit and home), every step of it said once a flight; and what goes wrong is
 * called when it does, and again if it goes on. When each line is due; how it behaves is in lines.ts, its words in
 * scripts/voice-manifest.json. The heights are landing.ts's.
 */
import { BODIES, level } from "../sim/bodies";
import { FLAP_STEPS } from "../sim/aero";
import { rollsTo } from "../sim/landingLimits";
import { asBuilt, lumpsOf } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import type { SimEvent, Snapshot } from "../sim/protocol";
import { dot, norm, qRotate } from "../sim/vec";
import { conj } from "../sim/turning";
import { partDef } from "../vessel/catalog";
import { compile, type Compiled } from "../vessel/craft";
import {
  flapsOf,
  planeFacts,
  ROTATE,
  withFlaps,
  type PlaneFacts,
} from "../vessel/plane";
import { STOCK } from "../vessel/stock";
import type { VoiceFrame } from "./voice";
import { highAir, thickAir } from "./lines";

/** Lines somebody says in other words just now: they are left out. */
export const hushed = new Set<string>();

/** fast: heavy or quick, so that it needs a long run and wide turns. space: it flies on air, and on without. */
type Kind = "glider" | "plane" | "fast" | "space";
/** What the coaching of a winged ship goes by, besides the rest. */
export interface WingView {
  kind: Kind;
  least: number; // m/s: the slowest it flies, full, low down at home
  slow: number; // m/s: the slowest it flies as it is now, its flaps as they stand (on the ground: least)
  clean: number; // m/s: the slowest it flies where it is, as heavy as it is now, its flaps in
  lifts: number; // m/s: where its nose is lifted to take off, there and as heavy, its flaps as they are set
  tires: { radius: number; strength?: number }[]; // its wheels, as their parts say
  flapsIn: boolean; // it has flaps to land with, and none is out
  flapsOut: boolean; // one is, a step or more
  bank: number; // rad it leans over, either way: π on its back
  cable: boolean; // on the winch
  touches: boolean; // its wheels are on the ground now (`landed` lasts on for two seconds after lift-off)
  steady: boolean; // Fly level is on
  rocket: boolean; // an engine runs that needs no air
  leave: boolean; // somebody aboard could bail out
}

/** m/s: what can't fly slower than this wants more runway and wider turns than a small plane. */
const FAST = 50;
/**
 * What takes off is lifted at ROTATE over the slowest it flies. One of the game's planes has a speed measured in the sim
 * (`lifts`, stock.ts), which is somewhat more where the wheels or the engine have a say in it: how many times the rule's it
 * is, by what it weighs, kg, between tanks full and hold full too. So it is right for other flaps, fuel and air as well.
 */
function timesRule(c: Compiled): (mass: number) => number {
  const ship = STOCK.find((s) => s.craft.name === c.name);
  const own = () => 1;
  if (!ship?.lifts) return own;
  const as = withFlaps(compile(ship.craft), FLAP_STEPS[ship.flapsUp ?? 0]);
  // (one's own design may go by the same name)
  if (as.parts.map((p) => p.def).join() !== c.parts.map((p) => p.def).join())
    return own;
  const [starts, laden = starts] = ship.lifts;
  const { m } = massProps(lumpsOf(as, asBuilt(as)));
  const hold = as.parts.reduce(
    (a, p) => a + (partDef(p.def).holds?.material ?? 0),
    0,
  );
  const rule = ROTATE * planeFacts(as)!.stall;
  const light = starts / rule;
  if (!hold) return () => light;
  const heavy = laden / (rule * Math.sqrt(1 + hold / m));
  return (mass) =>
    light + (heavy - light) * Math.max(0, Math.min(1, (mass - m) / hold));
}
const kinds = new WeakMap<
  Compiled,
  | (Pick<WingView, "kind" | "least" | "tires"> & {
      flaps: number[];
      times: ReturnType<typeof timesRule>;
    })
  | null
>();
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
    const tires = c.parts.flatMap((p) => {
      const { tire } = partDef(p.def);
      return tire ? [tire] : [];
    });
    k = facts?.wheels
      ? { kind, least, tires, flaps: flapsOf(c), times: timesRule(c) }
      : null;
    kinds.set(c, k);
  }
  return k;
}
const settings = new WeakMap<Compiled, Map<number, PlaneFacts | null>>();
/** The plane with its flaps out by so many degrees, each setting worked out once. */
function setTo(c: Compiled, out: number) {
  let known = settings.get(c);
  if (!known) settings.set(c, (known = new Map()));
  let is = known.get(out);
  if (is === undefined) known.set(out, (is = planeFacts(withFlaps(c, out))));
  return is;
}
/** m/s: the slowest it flies where it is and as heavy as it is now, its flaps out by so many degrees (Infinity: no air, or nothing it can hold). */
function slowestAt(c: Compiled, s: Snapshot, out: number) {
  const [full, dry] = setTo(c, out)?.holds ?? [0, 0];
  const cap = c.pools.reduce((a, p) => a + p.cap, 0);
  const left = cap ? s.prop.reduce((a, b) => a + b, 0) / cap : 1;
  const weight = (s.mass * BODIES[s.body].mu) / dot(s.r, s.r);
  const up = 0.5 * s.density * (dry + (full - dry) * left);
  return up > 0 ? Math.sqrt(weight / up) : Infinity;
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
  const { flaps, times, ...kind } = is;
  // Degrees, as they are set: they get there in a few seconds.
  const out = Math.max(
    0,
    ...flaps.map((i) => {
      const flap = s.mods?.[i]?.flap;
      return flap?.out ? Math.round(flap.angle) || 0 : 0;
    }),
  );
  return {
    ...kind,
    slow: s.plane?.land ? s.plane.land.speed / 1.3 : is.least,
    clean: slowestAt(c, s, 0),
    lifts: times(s.mass) * ROTATE * slowestAt(c, s, out),
    flapsIn: flaps.length > 0 && !out,
    flapsOut: out > 0,
    bank: Math.abs(Math.atan2(up[0], -up[2])),
    cable: !!s.cable && s.cable !== "ready",
    touches: s.ground && !s.plane?.land, // (what to land at is told from the moment they are off)
    steady,
    rocket: c.engines.some((e, i) => (s.engLevel?.[i] ?? 0) > 0.1 && !e.air),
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
  private stepped = false; // it took off with its flaps out, and they haven't been in since, nor has it come down to land
  private warned = new Set<"long" | "side">();
  /** Its rocket burns above the high air, or has taken the top of its path over the air: from here on it goes to orbit as any rocket does. */
  toOrbit = false;

  reset() {
    this.idle = this.high = this.steep = this.sink = 0;
    this.out = this.toOrbit = this.landing = this.stepped = false;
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
    const off = this.runsOut(f, w);
    if (off) return [off];
    // (a bounce on landing is still the landing)
    if (f.landed && (w.touches || this.landing)) return this.rolling(f, w);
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
  private runsOut(f: VoiceFrame, w: WingView): RunsOut | null {
    // Up again, or stopped: what comes next is another landing or take-off.
    if (!f.landed && f.height > 15) {
      this.landing = true;
      this.warned.clear();
    } else if (f.landed && f.drift < 2) {
      this.landing = false;
      this.warned.clear();
    }
    const r = f.runway;
    // (no rough, no harm: Easy. Hard is told nothing.)
    if (level === "hard" || !r) return null;
    // (the first of its wheels to burst)
    const rolls = Math.min(
      ...w.tires.map((x) => rollsTo(x.radius, x.strength)),
    );
    if (f.drift <= rolls) return null;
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
    if (
      w.touches &&
      toEdge < 3 * Math.abs(r.veer) &&
      !this.warned.has("side")
    ) {
      this.warned.add("side");
      return r.veer > 0 ? "wing_off_right" : "wing_off_left";
    }
    return null;
  }

  /** On its wheels: ready to go, gathering speed, or down again. */
  private rolling(f: VoiceFrame, w: WingView): string[] {
    this.wrong.clear();
    this.stepped = w.flapsOut;
    if (f.new) {
      this.idle = f.loading ? 0 : this.idle + f.dt;
      const hello = HELLO[w.kind];
      return this.idle > 3 && !hushed.has(hello) ? [hello] : [];
    }
    if (this.high > 15) return f.drift > 8 ? ["wheels_down"] : [];
    // The winch lifts a glider by itself, unless nothing steadies it: then it runs on along the ground.
    const goes = w.kind === "glider" ? w.cable : f.throttle > 0.5;
    const enough = w.kind === "glider" ? 1.7 * w.least : w.lifts;
    return goes && f.drift > enough && f.tilt > 86 * DEG ? ["wing_rotate"] : [];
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

  /**
   * The step of flaps it took off with is still out, and it climbs without needing it: clear of the ground, and as far over
   * the slowest it flies with them in as it comes in to land over its slowest then (approachSpeed). Once they have been in, or
   * it comes down low with the throttle back, flaps that are out are for landing, and that is not said of them.
   */
  private flapsDue(f: VoiceFrame, w: WingView) {
    const lands = f.vDown > 0.5 && f.throttle < 0.6 && f.height < 200;
    if (!w.flapsOut || (lands && this.high > 60)) this.stepped = false;
    return (
      this.stepped && f.vDown < -0.5 && f.height > 60 && f.speed > 1.3 * w.clean
    );
  }

  /** From the ground up, round, and down again. */
  private lesson(f: VoiceFrame, w: WingView): string[] {
    const out: string[] = [];
    const down = f.vDown > 0.5 && this.high > 60;
    const eased = f.throttle < 0.6;
    const nears =
      down &&
      eased &&
      this.high > 200 &&
      f.height < 200 &&
      (!f.runway || approach(f)); // (not on the turns of the circuit)
    if (w.kind === "glider") {
      if (!w.cable && this.high > 150 && f.height < 0.5 * this.high)
        out.push("wing_home");
    } else {
      if (f.vDown < 0 && f.gear && f.height > 25) out.push("wing_gear");
      if (this.flapsDue(f, w)) out.push("school_flaps_up");
      if (w.kind !== "space" && f.vDown < -2 && f.throttle > 0.9) {
        if (w.kind === "fast" && f.height > 120) out.push("wing_wide");
        if (f.height > 300) out.push("wing_cruise");
      }
      const home = this.home === "slow" && f.height > 1000;
      if ((f.fuelFrac < 0.001 || home) && !f.thrusting) out.push("wing_glide");
      else if (f.fuelFrac < 0.12 && f.height > 60) out.push("wing_fuel");
      if (nears) out.push("wing_land");
      if (down && eased && f.height < 40 && f.drift > 1.9 * w.slow)
        out.push("wing_fast");
    }
    if (nears && w.flapsIn) out.push("wing_flaps");
    if (down && f.height < 60) out.push("wing_line_up");
    if (down && f.height < 8) out.push("wing_flare");
    return out;
  }

  /** A spaceplane on its way to orbit, or home from it; null: it flies as any plane does. */
  private space(f: VoiceFrame, w: WingView): string[] | null {
    if (f.altitude > f.atmoTop) this.out = true;
    const high = highAir(f.body);
    if (w.rocket && ((high > 0 && f.altitude > high) || f.apAlt > f.atmoTop)) {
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
        return f.altitude < (highAir(f.body) || Infinity)
          ? null
          : ["wing_glide"];
      if (f.speed < 1500) return [];
      // Its wings carry it back up out of the thick air, again and again, for an hour if it is let.
      return [f.vDown < -3 ? "space_skip" : "space_entry"];
    }
    if (this.toOrbit) return this.out ? [] : ["space_rocket"];
    if (this.out || f.altitude > (thickAir(f.body) || Infinity))
      return this.climbs(f);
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
