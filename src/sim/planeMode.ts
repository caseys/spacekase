import type { Compiled } from "../vessel/craft";
import { planeFacts, type PlaneFacts } from "../vessel/plane";
import { carriers, type Surface } from "./aero";
import type { ControlInput } from "./protocol";
import { level as help } from "./bodies";
import { conj } from "./turning";
import { dot, len, qRotate, scale, type Quat, type Vec3 } from "./vec";

/** What it was asked to keep. */
export interface Level {
  bank: number;
  climb: number | null;
  /** m; null: it isn't keeping one */ height: number | null;
}
/** A plane as plane mode sees it. */
interface Plane {
  input: Pick<ControlInput, "pitch" | "yaw" | "roll">;
  /** How it lies, which way is up, and its speed through still air (world). */
  q: Quat;
  up: Vec3;
  v: Vec3;
  /** N, kg, kg/m³, m² */
  weight: number;
  mass: number;
  air: number;
  wings: number;
  /** As wingsOf has them; most: g the wings take. */
  lift: number;
  span: number;
  most: number;
  /** Nothing pushes it. */ glides: boolean;
  /** rad */ stall: number;
  altitude: number;
  /** m under it */ clear: number;
  /** g its wings carry now */ carried: number;
  level: Level | null;
  /** The winch's cable: how hard it pulls, which way, and the climb for it. */
  cable: {
    pull: number;
    way: Vec3;
    climb(s: number, hung: number): number;
  } | null;
}
const facts = new WeakMap<Compiled, PlaneFacts | null>();
/**
 * Its wings as plane mode counts them: the lift of those still there per radian (m²), and tip to tip (m). The lift is what the
 * builder finds its tail can hold up, shared over the angle to the stall; full: how much of its propellant is left, 0 to 1.
 */
export function wingsOf(
  def: Compiled,
  fins: Surface[],
  there: (i: number) => boolean,
  full: number,
): { lift: number; span: number } {
  let now = 0;
  let all = 0;
  let span = 1;
  for (const f of fins) {
    if (f.body || Math.abs(f.n[2]) <= 0.7) continue;
    all += f.slope * f.area;
    if (!there(f.i)) continue;
    now += f.slope * f.area;
    span = Math.max(
      span,
      2 * (Math.abs(f.pos[0]) + 0.55 * Math.sqrt((f.aspect * f.area) / 2)),
    );
  }
  let is = facts.get(def);
  if (is === undefined) facts.set(def, (is = planeFacts(def)));
  const holds = is ? is.holds[1] + (is.holds[0] - is.holds[1]) * full : 0;
  const { stall } = carriers(fins, () => true);
  return {
    lift: holds > 0 ? (holds / (0.85 * stall)) * (now / all) : now,
    span,
  };
}
/** How hard the winch pulls, in the glider's weights: up to its own, taken up gently in the first moments (t, s), and easing off near twice the slowest speed it flies at. */
export const cablePull = (t: number, speed: number, slowest: number) =>
  Math.max(0, Math.min(1, t / 1.5, 0.12 * (2 * slowest - speed)));
/**
 * On the winch's cable, how steeply plane mode climbs, rad: more as it gets away from the ground (clear, m under it) and has
 * the speed for what its wings carry (fast: times the slowest that does), and level as the cable comes near its steepest (left, rad).
 */
export function cableClimb(clear: number, fast: number, left: number): number {
  const part = (x: number) => Math.max(0, Math.min(1, x));
  const high = clear < 1e6 ? part((clear - 2) / 40) : 1;
  return (0.08 + 0.58 * high) * part((fast - 1) / 0.25) * part(left / 0.3);
}
/**
 * Plane mode: the turning rate that banks, climbs and turns it as asked, without slipping sideways and without stalling. Own axes:
 * the belly is +Z and the right wing -X, so its nose goes up about -X, to the right about +Z, and it banks right about +Y.
 */
export function flyLevel(o: Plane, h: number): [Vec3, Level] {
  const { pitch, yaw, roll } = o.input;
  const back: Quat = conj(o.q);
  const { up, v: vw } = o;
  const v = qRotate(back, vw);
  const s = Math.max(1, len(v));
  const u = qRotate(back, up);
  const g = o.weight / o.mass;
  const bank = Math.atan2(u[0], -u[2]);
  const climb = Math.asin(Math.max(-1, Math.min(1, dot(vw, up) / s)));
  const angle = Math.atan2(v[2], Math.max(0.1, v[1]));
  const slip = Math.atan2(v[0], Math.max(0.1, v[1]));
  const on = o.level ?? {
    bank: Math.abs(bank) < 1 ? bank : 0,
    climb: Math.max(-0.15, Math.min(0.4, climb)),
    height: null,
  }; // out of a tumble or a steep dive, it levels off
  const q = 0.5 * o.air * s * s;
  const nAvail = (q * o.lift * 0.85 * o.stall) / o.weight; // g its wings can carry now
  // Banking: A and D roll it, as far as its wings can hold the height; let go near level, it levels.
  const aside = -yaw;
  const up1 = -pitch;
  // Sinking under the height it keeps, its engine can't pay for so steep a turn: it banks less, down to about 50°. Gliding, it
  // can't keep its height anyway: it banks as asked and noses down for the speed the turn takes.
  const sunk = (on.height ?? o.altitude) - o.altitude;
  const sinks = o.glides || !!o.cable;
  const MOST = sinks
    ? 0.9
    : Math.max(
        0.35,
        Math.min(
          Math.max(0.85, 1.32 - 0.02 * sunk),
          Math.acos(1 / Math.max(1, Math.min(0.8 * nAvail, o.most))),
        ),
      );
  const quick = o.cable
    ? 0.6
    : Math.max(0.4, Math.min(2.5, (0.12 * s) / o.span)); // rad/s
  const was = on.bank;
  if (aside) on.bank += aside * quick * h;
  else if (o.cable || Math.abs(on.bank) < 0.09) on.bank = 0;
  on.bank = Math.max(-MOST, Math.min(MOST, on.bank));
  const turns = aside && !o.cable ? (on.bank - was) / h : 0;
  const quickest = Math.max(1.2, quick);
  const rolls = Math.max(
    -quickest,
    Math.min(quickest, turns + 2.2 * (on.bank - bank)),
  );
  // Climbing: the stick asks for more or less than its weight; let go, it keeps the climb, or near level the height.
  const c = Math.max(0.24, Math.cos(bank));
  const cc = Math.cos(climb);
  // Too slow for it, it goes down instead: a glide at a fifth over the speed that just carries it.
  const least = s / Math.sqrt(Math.max(1e-3, sinks ? nAvail * c : nAvail)); // under power the bank gives way instead
  const most = -0.1 + (1.2 * (s - 1.18 * least)) / least;
  const toward = (want: number, up = 0.8) =>
    (cc + Math.max(-0.8, Math.min(up, (0.9 * s * (want - climb)) / g))) / c; // g that bring it to that climb
  const line = o.cable;
  const hung = line?.pull
    ? Math.max(0, qRotate(back, scale(line.way, line.pull / o.weight))[2])
    : 0; // g the cable pulls it down with, for its wings to carry too
  let load: number;
  const top = Math.min(nAvail, o.most);
  if (up1) {
    if (line)
      load = toward(line.climb(s, hung)) + up1 * (up1 > 0 ? 1.6 : 1); // on the cable it goes on climbing, more or less steeply
    else if (up1 < 0)
      load = (cc / c) * (1 + up1); // down to none
    else if (o.clear < 15)
      load = cc / c + 1.6 * up1; // near the ground it is a flare
    else {
      const more = Math.max(0, top - cc / c);
      load = cc / c + up1 * more;
      // no steeper than it has the speed for
      load = Math.min(
        load,
        Math.max(cc / c - 0.8, toward(most, Math.max(0.8, more))),
      );
    }
    on.climb = climb;
    on.height = null;
  } else {
    on.climb ??= climb;
    if (on.height === null && Math.abs(on.climb) < 0.035)
      on.height = o.altitude;
    load = line
      ? toward(line.climb(s, hung))
      : toward(
          Math.min(
            most,
            on.height !== null
              ? Math.max(
                  -0.12,
                  Math.min(0.12, (0.25 * (on.height - o.altitude)) / s),
                )
              : on.climb,
          ),
        );
  }
  // On Easy it comes down gently whatever is asked: no faster than about 1 m/s as the wheels meet the ground.
  // (no higher up: eased off early, a fast plane floats past the end of the runway)
  if (help === "easy" && !line && o.clear > 0.3 && o.clear < 6) {
    const sink = 1 + 0.6 * o.clear;
    load = Math.max(load, toward(-Math.asin(Math.min(0.5, sink / s)), 1.2));
  }
  const per = Math.max(0.5, (q * o.wings * 4) / o.weight);
  const feels = o.carried; // g for each radian it meets the air at
  let lift =
    (g / s) * (load - cc * Math.cos(bank)) +
    (1.8 * (load + hung - feels)) / per;
  const room = 0.85 * o.stall - angle; // no nearer to the stall than this
  // In a hard turn its path comes round under it, and the nose has to keep up with that to stay at its angle.
  const round =
    line || o.clear < 15
      ? 0
      : Math.max(0, (g / s) * (feels - cc * Math.cos(bank)));
  lift = Math.max(-0.7, Math.min(0.7, Math.min(lift, 2.5 * room + round)));
  const right = (g / s) * Math.sin(bank) * cc - 1.5 * slip - roll * 0.15;
  return [[-lift, rolls, Math.max(-0.6, Math.min(0.6, right))], on];
}
