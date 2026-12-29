import { along } from "../vessel/curve";
import { partDef, type Tire } from "../vessel/catalog";
import { orient, type CPart } from "../vessel/craft";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";

/**
 * Wheels (a part's "tire"), as the solver and the view need them. A part's own axes: its suspension goes along +Y
 * (or its tire's `up`), it rolls along Z, and X is its axle. Craft space here.
 */
export interface Wheel {
  part: number;
  tire: Tire;
  /** The middle of the wheel with its suspension all the way out. */
  hub: Vec3;
  up: Vec3;
  /** That in the part's own axes, if it hangs upright from its leg's knee: how the view stands it. */
  stand?: Vec3;
  /** Which way it rolls, steered straight: the ship's forward, as near as the wheel can. */
  fwd: Vec3;
  /** m ahead of the line the ship turns about, and to the right of its middle. */
  ahead: number;
  right: number;
}
/** up: away from the ground; fwd: the way the gas takes it; right: of the driver. */
export interface Wheels {
  list: Wheel[];
  up: Vec3;
  fwd: Vec3;
  right: Vec3;
  motor: boolean;
  steers: boolean;
}

const upOf = (t: Tire): Vec3 => t.up ?? [0, 1, 0];
const flat = (v: Vec3, n: Vec3) => sub(v, scale(n, dot(v, n)));
/** Which way is up for a wheel on a leg with a knee, in craft space: straight up from the belly (or the back) of a ship that lies down. Its leg's own way if that lies too flat, or the ship stands on its tail. */
function standOf(leg: Vec3): Vec3 {
  if (Math.abs(leg[1]) > 0.7) return leg;
  const up = norm(flat([0, 0, Math.sign(leg[2])], norm(flat([0, 1, 0], leg))));
  return dot(up, leg) > 0.5 ? up : leg;
}
/** A folding wheel's middle (part axes), open this far (0..1, eased): out from the hull first, then down. */
export function foldHub(t: Tire, open: number): Vec3 {
  if (!t.fold || open >= 1) return t.hub;
  const a = (open * Math.PI) / 2;
  const mix = (from: number, to: number, k: number) => from + (to - from) * k;
  return [
    mix(t.fold[0], t.hub[0], Math.sin(a)),
    mix(t.fold[1], t.hub[1], 1 - Math.cos(a)),
    mix(t.fold[2], t.hub[2], open),
  ];
}
/** Folded in the builder. */
export const stowed = (p: CPart) =>
  !!partDef(p.def).tire?.fold && p.mod?.deploy?.open === false;
/** The wheels. open: how far each folding one is open (0..1, as its module has it), for where its middle is. */
export function wheelsOf(
  parts: CPart[],
  open?: (part: number) => number,
): Wheels | null {
  const own = parts.flatMap((p, part) => {
    const tire = partDef(p.def).tire;
    if (!tire) return [];
    const hub = add(
      p.pos,
      orient(
        p,
        tire.fold && open
          ? foldHub(tire, open(part) ** 2 * (3 - 2 * open(part)))
          : tire.hub,
      ),
    );
    const leg = orient(p, upOf(tire));
    const w = { part, tire, hub, up: leg, fwd: orient(p, [0, 0, 1]) };
    if (!tire.knee) return [w];
    const up = standOf(leg);
    const stand: Vec3 = [
      dot(orient(p, [1, 0, 0]), up),
      dot(orient(p, [0, 1, 0]), up),
      dot(orient(p, [0, 0, 1]), up),
    ];
    return [{ ...w, up, stand, hub: add(hub, scale(sub(leg, up), tire.knee)) }];
  });
  if (!own.length) return null;
  const sum = own.reduce<Vec3>((s, w) => add(s, w.up), [0, 0, 0]);
  const up = len(sum) > 0.1 ? norm(sum) : own[0].up;
  // Forward is the belly's side (+Z), or the nose if the ship lies on its wheels; wheels that can't turn to it decide which way exactly.
  const way: Vec3 = Math.abs(up[1]) > 0.7 ? [0, 0, 1] : [0, 1, 0];
  let line: Vec3 = [0, 0, 0];
  for (const w of own) {
    if (!w.tire.align) {
      line = add(
        line,
        scale(
          w.fwd,
          dot(w.fwd, way) < -1e-3 ||
            (Math.abs(dot(w.fwd, way)) <= 1e-3 && dot(w.fwd, [1, 0, 0]) < 0)
            ? -1
            : 1,
        ),
      );
    }
  }
  const fwd = norm(flat(len(line) > 0.1 ? line : way, up));
  const right = cross(fwd, up);
  const mid = scale(
    own.reduce<Vec3>((s, w) => add(s, w.hub), [0, 0, 0]),
    1 / own.length,
  );
  // It turns about the wheels that don't steer, or about the middle of them all.
  const fixed = own.filter((w) => !w.tire.steer);
  const about =
    fixed.length && fixed.length < own.length
      ? fixed.reduce((s, w) => s + dot(w.hub, fwd), 0) / fixed.length
      : dot(mid, fwd);
  const list = own.map((w) => ({
    ...w,
    fwd: w.tire.align
      ? norm(flat(fwd, w.up))
      : scale(w.fwd, dot(w.fwd, fwd) < 0 ? -1 : 1),
    ahead: dot(w.hub, fwd) - about,
    right: dot(sub(w.hub, mid), right),
  }));
  return {
    list,
    up,
    fwd,
    right,
    motor: own.some((w) => w.tire.motor > 0),
    steers: list.some((w) => w.tire.steer > 0 && Math.abs(w.ahead) > 0.05),
  };
}
/** It is built to stand on these with its nose ahead: three or more under its belly, and nothing still on it reaches lower. */
export function standsOn(
  W: Wheels | null,
  parts: CPart[],
  there: (i: number) => boolean,
): boolean {
  if (!W || W.list.length < 3 || Math.abs(W.up[1]) >= 0.5) return false;
  const own = new Set(W.list.map((w) => w.part));
  const low = Math.min(...W.list.map((w) => dot(w.hub, W.up) - w.tire.radius));
  return parts.every((p, i) => {
    const d = partDef(p.def);
    if (own.has(i) || d.fin || !there(i)) return true;
    const c = Math.min(1, Math.abs(dot(orient(p, [0, 1, 0]), W.up)));
    const r = Math.max(d.rTop, d.rBot);
    return (
      dot(add(p.pos, orient(p, [0, d.h / 2, 0])), W.up) -
        (c * d.h) / 2 -
        r * Math.sqrt(1 - c * c) >
      low
    );
  });
}
/** How far it can be steered at this speed, degrees. */
const lock = (w: Wheel, speed: number) =>
  w.tire.steer * (w.tire.turns ? along(w.tire.turns, Math.abs(speed)) : 1);
/** rad, to the right: how a wheel stands for the ship to turn by `bend` (1/m, to the right). */
export function steered(w: Wheel, bend: number, speed = 0) {
  const most = (lock(w, speed) * Math.PI) / 180;
  return most
    ? Math.max(
        -most,
        Math.min(
          most,
          Math.atan2(bend * w.ahead, Math.max(0.1, 1 - bend * w.right)),
        ),
      )
    : 0;
}
/** The tightest bend its wheels can steer, 1/m. */
export function tightest(w: Wheels, speed = 0) {
  return w.list.reduce(
    (b, x) =>
      x.tire.steer > 0 && Math.abs(x.ahead) > 0.05
        ? Math.min(
            b,
            Math.tan((lock(x, speed) * Math.PI) / 180) / Math.abs(x.ahead),
          )
        : b,
    0.5,
  );
}
/**
 * How far the view turns a wheel about its suspension (the part's +Y, or its tire's `up`), so that it lies along the way it rolls here (rad; steer: as `steered`),
 * and which way round it then rolls going forward, 1 or -1: never turned by more than a quarter, so it stays the same side out.
 */
export function turnOf(
  p: CPart,
  w: Wheel,
  steer: number,
): { turn: number; way: number } {
  const x = dot(orient(p, cross(upOf(w.tire), [0, 0, 1])), w.fwd);
  const z = dot(orient(p, [0, 0, 1]), w.fwd);
  const way = z < -1e-6 ? -1 : 1;
  return {
    turn: (w.tire.align ? Math.atan2(x * way, z * way) : 0) - steer,
    way,
  };
}
