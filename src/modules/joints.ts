import type { BehaviourJson } from "../plugins/formats";
import type { PartModule } from "./types";

/** Degrees a hinge bends either way, and a turntable turns. */
export const BENDS = 90;
export const TURNS = 180;

/** What the parts of every joint say. */
interface JointSet {
  /** W while it moves. */
  watts: number;
  /** What it can push against: N·m, a piston N. */
  hold: number;
  sound: string;
}
export interface HingeSet extends JointSet {
  /** m up the part: where it turns, about the part's own X. */
  pivot: number;
}
export interface PistonSet extends JointSet {
  /** m it comes out. */
  reach: number;
}
export interface JointState {
  /** Where it is (degrees, a piston m; 0: as built), and where it is told to go. */
  at: number;
  to: number;
  /** Of the same, a second. */ speed: number;
  /** What hangs on it is too heavy to move that way (sim/bending.ts says). */ over: boolean;
}

/** Where a joint is, to read: whole, or to the cm where its steps are small. (Never "-0".) */
export const placeText = (at: number, step = 1) => {
  const n = step < 1 ? 2 : 0;
  return (Math.round(at * 10 ** n) / 10 ** n + 0).toFixed(n);
};
interface Kind<D> {
  /** What is wrong with its own settings, if anything. */
  check?(d: D): string | undefined;
  min: number;
  /** Its low end, where the part's settings give one (min is the lowest it may be). */
  low?(d: D): number;
  most(d: D): number;
  unit: string;
  step: number;
  speed: { min: number; max: number; step: number; usual: number };
  label: string;
  /** The model's clip that shows it, 0 to 1 from its least to its most. */
  clip: string;
  about(d: D): string;
}
/** A joint: it goes where it is told, at its own speed, and holds there with or without power. */
const joint = <D extends JointSet>(
  k: Kind<D>,
  settings: D,
): PartModule<D, JointState> => ({
  settings,
  check: (d) =>
    d.watts >= 0 && d.hold > 0
      ? k.check?.(d)
      : "watts must not be negative, and hold more than 0",
  state: () => ({ at: 0, to: 0, speed: k.speed.usual, over: false }),
  about: (d) => `${k.about(d)}, and takes ${d.watts} W while it moves`,
  actions: {
    to: {
      label: () => k.label,
      slider: {
        min: k.min,
        max: k.most(settings),
        most: (d) => k.most(d),
        step: k.step,
        unit: k.unit,
        value: (_, s) => s.to,
        rate: (_, s) => s.speed,
      },
      run(d, s, env, v) {
        if (s.to === v) return;
        s.to = v;
        if (d.sound) env.play(d.sound);
      },
    },
    speed: {
      label: () => "Speed",
      slider: {
        min: k.speed.min,
        max: k.speed.max,
        step: k.speed.step,
        unit: `${k.unit}/s`,
        value: (_, s) => s.speed,
      },
      run(_, s, _env, v) {
        s.speed = v;
      },
    },
  },
  readouts: (_, s) =>
    s.at === s.to
      ? []
      : [
          s.over
            ? "Too heavy for it"
            : { label: "At", value: `${placeText(s.at, k.step)}${k.unit}` },
        ],
  tick(d, s, dt, env) {
    s.to = Math.max(k.low?.(d) ?? k.min, Math.min(k.most(d), s.to));
    if (s.at === s.to) {
      s.over = false;
      return;
    }
    if (s.over || (env.flying && !(env.battery! > 0))) return;
    const { min, max } = k.speed;
    const most = Math.max(min, Math.min(max, s.speed)) * dt;
    const go = s.to - s.at;
    s.at = Math.abs(go) <= most ? s.at + go : s.at + Math.sign(go) * most;
  },
  work: (d, s) =>
    s.at !== s.to && !s.over ? { power: d.watts, rates: {} } : null,
  pose: (d, s) => {
    const low = k.low?.(d) ?? k.min;
    return { [k.clip]: (s.at - low) / (k.most(d) - low || 1) };
  },
});

const DEGREES = { min: 1, max: 30, step: 1, usual: 15 };
export const hinge = joint<HingeSet>(
  {
    min: -BENDS,
    most: () => BENDS,
    unit: "°",
    step: 1,
    speed: DEGREES,
    label: "Bend",
    clip: "bend",
    check: (d) => (d.pivot >= 0 ? undefined : "pivot must not be negative"),
    about: () => `Bends ${BENDS}° either way`,
  },
  { pivot: 0.2, watts: 300, hold: 60_000, sound: "" },
);
/** A part that swings as a whole about a line through itself: an engine that tips from forward to up. */
export interface SwivelSet extends JointSet {
  /** The line it turns about, part axes, and a point on it. */
  axis: [number, number, number];
  at: [number, number, number];
  /** Degrees it goes down to and up to from where it was built. */
  low: number;
  high: number;
  /** The points of the part that are on its moving half, by name, comma between: all that hangs on them turns, and the part itself stays. Without: the part itself turns, and all that hangs on it. */
  on: string;
}
export const swivel = joint<SwivelSet>(
  {
    min: -TURNS,
    low: (d) => d.low,
    most: (d) => Math.min(TURNS, d.high),
    unit: "°",
    step: 1,
    speed: { min: 1, max: 60, step: 1, usual: 20 },
    label: "Tilt",
    clip: "swivel",
    check: (d) =>
      d.axis.every(Number.isFinite) &&
      d.axis.some((x) => x) &&
      d.at.every(Number.isFinite) &&
      d.low <= 0 &&
      d.high >= 0 &&
      d.low < d.high
        ? undefined
        : "axis must be a line, at a point, and low below 0 and high above it",
    about: (d) => `Tilts from ${d.low}° to ${d.high}°`,
  },
  {
    axis: [1, 0, 0],
    at: [0, 0, 0],
    low: -90,
    high: 90,
    on: "",
    watts: 300,
    hold: 60_000,
    sound: "",
  },
);
export const turntable = joint<JointSet>(
  {
    min: -TURNS,
    most: () => TURNS,
    unit: "°",
    step: 1,
    speed: DEGREES,
    label: "Turn",
    clip: "turn",
    about: () => `Turns ${TURNS}° either way`,
  },
  { watts: 200, hold: 60_000, sound: "" },
);
export const piston = joint<PistonSet>(
  {
    min: 0,
    most: (d) => d.reach,
    unit: " m",
    step: 0.05,
    speed: { min: 0.05, max: 0.5, step: 0.05, usual: 0.2 },
    label: "Extend",
    clip: "extend",
    check: (d) => (d.reach > 0 ? undefined : "reach must be more than 0"),
    about: (d) => `Comes out ${d.reach} m`,
  },
  { reach: 1, watts: 300, hold: 50_000, sound: "" },
);

/** What a joint does to all that stands on its top, in the part's own axes. */
export interface Joint {
  module: string;
  hold: number;
  axis: [number, number, number];
  /** m up the part: a point the axis goes through. */ pivot: number;
  /** It moves along its axis (m), and not about it (degrees). */ slides: boolean;
  /** The line goes through this point (part axes), not up the part by `pivot`. */
  through?: [number, number, number];
  /** It is the part itself that turns, and all that hangs on it, not what hangs on its top. */
  whole?: boolean;
  /** The points of the part that carry what turns, by name (without: "top"). */
  moves?: string[];
}
/** Does the joint turn what hangs on this point of the part? */
export const carries = (j: Joint, node?: string) =>
  !!node && (j.moves ?? ["top"]).includes(node);
/** The joint a part is, by its modules. */
export function jointIn(
  modules: Record<string, object> | undefined,
): Joint | undefined {
  if (!modules) return undefined;
  const {
    hinge: h,
    turntable: t,
    piston: p,
    swivel: w,
  } = modules as {
    hinge?: HingeSet;
    turntable?: JointSet;
    piston?: PistonSet;
    swivel?: SwivelSet;
  };
  if (h)
    return {
      module: "hinge",
      hold: h.hold,
      axis: [1, 0, 0],
      pivot: h.pivot,
      slides: false,
    };
  if (w) {
    const whole = !w.on;
    return {
      module: "swivel",
      hold: w.hold,
      // (Joints turn what is on them the other way round: so the part's own turn runs against the line.)
      axis: whole ? (w.axis.map((x) => -x) as Joint["axis"]) : w.axis,
      pivot: 0,
      through: w.at,
      slides: false,
      whole,
      ...(whole ? {} : { moves: w.on.split(",").map((x) => x.trim()) }),
    };
  }
  const up = { axis: [0, 1, 0] as [number, number, number], pivot: 0 };
  if (t) return { module: "turntable", hold: t.hold, ...up, slides: false };
  if (p) return { module: "piston", hold: p.hold, ...up, slides: true };
  return undefined;
}

type V3 = [number, number, number];
/** One of the joints in a part: most have one, an arm or a crane a chain of them. */
export interface Link extends Joint {
  /** The value of the part's `behave` module that says where it is; "": the joint module's own. */
  by: string;
  /** Which of the part's joints it stands on, and moves with (-1: the part itself). */
  under: number;
  /** The model's clip that moves its piece. */
  clip?: string;
  /** The space its piece takes up, part axes, as built: what is fixed to the part's side in there goes with it. */
  box?: [V3, V3];
}
const NO_LINKS: Link[] = [];
const links = new WeakMap<object, Link[]>();
/** All the joints a part has, by its modules: each after the one it stands on. */
export function linksIn(modules: Record<string, object> | undefined): Link[] {
  if (!modules) return NO_LINKS;
  let all = links.get(modules);
  if (!all) {
    const one = jointIn(modules);
    const chain = (modules.behave as BehaviourJson | undefined)?.joints ?? [];
    all = one
      ? [{ ...one, by: "", under: -1 }]
      : chain.map((x) => ({
          module: "behave",
          hold: Infinity,
          axis: x.axis,
          pivot: 0,
          through: x.at,
          slides: !!x.slides,
          moves: x.carries ?? [],
          by: x.by,
          under: x.under ?? -1,
          ...(x.clip ? { clip: x.clip } : {}),
          ...(x.box ? { box: x.box } : {}),
        }));
    links.set(modules, all);
  }
  return all;
}
