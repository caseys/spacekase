import { Matrix4, Quaternion, Vector3 } from "three";
import { HOME_AIR, type Curve } from "../vessel/curve.ts";
import { intakeAir } from "../vessel/engineAir.ts";
import { kids, num, val, type Node } from "./cfg.ts";
import { unitKg } from "./works.ts";

// What a KSP part needs to be part of a plane: an engine that breathes, and a wing.

const round = (v: number, d = 4) => Number(v.toFixed(d)) || 0;

/** What an engine takes from the air round it. */
export const AIR = /^Intake(Air|Atm)$/i;

/** How engine q does in air, as ours say it (engine.air). breathes: the air it takes; names: all it burns. */
export function airOf(
  q: Node,
  breathes: string,
  names: string[],
  curveOf: (c: Node | undefined, most?: number) => Curve | undefined,
) {
  const yes = (k: string) => /true/i.test(val(q, k) ?? "");
  const flat: Curve = [
    [0, 1],
    [1, 1],
  ];
  const quick = num(q, "engineAccelerationSpeed", 0);
  const cap = num(q, "flowMultCap", 0);
  return {
    ...(/^IntakeAir$/i.test(breathes) ? { oxygen: true } : {}),
    ...(names.some((n) => n !== "ElectricCharge" && !AIR.test(n))
      ? {}
      : { fuel: false }),
    mach: (yes("useVelCurve") && curveOf(kids(q, "velCurve")[0], 100)) || flat,
    density: !yes("atmChangeFlow")
      ? flat
      : (yes("useAtmCurve") && curveOf(kids(q, "atmCurve")[0], 100)) || [
          [0, 0],
          [1, 1],
        ],
    ...(cap > 0 && cap <= 100 ? { most: cap } : {}),
    // KSP closes this share of what is missing each second: half way there after as long as this.
    ...(yes("useEngineResponseTime") && quick > 0
      ? { spool: round(Math.max(0.2, Math.min(20, 1.4 / quick)), 1) }
      : {}),
  };
}

/** N our own jets push with for each kg/s of air they breathe. */
const PUSH = 600;
/**
 * m² of ours for one of KSP's units of area, before the part is made bigger (fit.ts grown): with it the intakes a pack puts on
 * a stack take in about what our own nose intake of that width does.
 */
const MOUTH = 40;
/** kg/s an intake of 1 m² takes in standing still at home. */
const BREATH = intakeAir(1, HOME_AIR, 0, 0);

/**
 * kg/s of air a jet needs at full push, by its own file: what it burns, times how much air goes with that. No more than ours
 * of that push does. thrust: N; isp: of its fuel alone; air: kg of air for each of fuel (mixOf).
 */
export const airNeed = (thrust: number, isp: number, air: number) => {
  const need = Math.min((thrust / (isp * 9.80665)) * air, thrust / PUSH);
  return need > 0 && need < 1e5 ? { flow: Number(need.toPrecision(4)) } : {};
};

/**
 * What a part's intakes take in. `true`, enough for every jet, where the file gives no size, or where a mouth doesn't look up
 * the part's axis, the one way the flight knows. undefined: it has none.
 */
export function intakeOf(
  modules: Node[],
  find: (name: string) => { world: Matrix4 } | undefined,
  turn: Matrix4,
): true | { area: number } | undefined {
  const all = modules.filter(
    (m) =>
      val(m, "name") === "ModuleResourceIntake" &&
      AIR.test(val(m, "resourceName") ?? ""),
  );
  if (!all.length) return undefined;
  const ahead = all.every((m) => {
    const o = find(val(m, "intakeTransformName") ?? "Intake");
    const way = o && new Vector3(0, 0, 1).transformDirection(o.world);
    return way && way.transformDirection(turn).y > 0.9;
  });
  const area = all.reduce((a, m) => a + num(m, "area", 0), 0) * MOUTH;
  return ahead && area > 0
    ? { area: Number(Math.min(1000, area).toPrecision(4)) }
    : true;
}

/** An engine with an intake of its own never wants for air by itself; one whose need isn't known, a propeller, leaves enough for all, as ours do. */
export function selfFed(p: Record<string, any>) {
  const airs = [p.engine, ...(p.engine?.modes ?? [])].flatMap((e) =>
    e?.air ? [e.air] : [],
  );
  if (!airs.length || !p.intake?.area) return;
  const flow = Math.max(...airs.map((a) => a.flow ?? Infinity));
  p.intake =
    flow === Infinity
      ? true
      : { area: Math.max(p.intake.area, Number((flow / BREATH).toFixed(4))) };
}

/** Nozzles on one spot are one, and those side by side reach no further than half way to the next. h: how long the engine is. */
export function apart(
  nozzles: { x: number; z: number; r: number; len: number }[],
  h: number,
) {
  for (let i = nozzles.length - 1; i >= 0; i--) {
    const gap = (n: { x: number; z: number }) =>
      Math.hypot(n.x - nozzles[i].x, n.z - nozzles[i].z);
    if (nozzles.slice(0, i).some((n) => gap(n) < 0.01)) nozzles.splice(i, 1);
  }
  const gaps = nozzles.map((a) =>
    Math.min(
      ...nozzles
        .filter((b) => b !== a)
        .map((b) => Math.hypot(a.x - b.x, a.z - b.z) / 2),
    ),
  );
  nozzles.forEach((n, i) => {
    if (n.r <= gaps[i] || gaps[i] < n.r * 0.15) return; // (so close: several points in one bell)
    n.r = round(gaps[i]);
    n.len = round(Math.min(h * 0.9, n.r * 2.5));
  });
}

/** The wing made by these modules: flaps are those of them that turn. pts: its shape, in our axes, as high as h and out to x1. */
export function finOf(
  airfoils: Node[],
  flaps: Node[],
  pts: Vector3[],
  h: number,
  x1: number,
) {
  // What one unit of lift is, m².
  const area = (of: Node[], share = (_: Node) => 1) =>
    of.reduce(
      (a, m) => a + num(m, "deflectionLiftCoeff", 0.1) * 3.52 * share(m),
      0,
    );
  const all = area(airfoils);
  const turned = area(flaps, (m) =>
    Math.max(0, Math.min(1, num(m, "ctrlSurfaceArea", 0.5))),
  );
  const reach = Math.max(0.02, x1);
  const tips = pts.filter((v) => v.x > x1 - reach * 0.06);
  const tip0 = tips.reduce((a, v) => Math.min(a, v.y), Infinity);
  const tip1 = tips.reduce((a, v) => Math.max(a, v.y), -Infinity);
  return {
    shape: "plate",
    span: round(reach),
    tip: round(tip1 - tip0),
    sweep: round(h - tip1),
    area: round(Math.max(0.01, all), 3),
    ...(turned > 0
      ? {
          flap: round(Math.min(1, turned / all), 3),
          turn: round(
            Math.min(
              45,
              Math.max(...flaps.map((m) => num(m, "ctrlSurfaceRange", 15))),
            ),
            1,
          ),
        }
      : {}),
  };
}

/** W it needs at full thrust, N, with this Isp; undefined: it can't be told. weight: of the rest of its mix (mixOf). each: W for one of KSP's units a second. */
export function wattsOf(
  q: Node,
  thrust: number,
  isp: number,
  weight: number,
  each: number,
): number | undefined {
  const p = kids(q, "PROPELLANT").find(
    (x) => val(x, "name") === "ElectricCharge",
  );
  const said = num(p, "perSecond", 0);
  if (said) return round(said * each, 0);
  const ec = p ? num(p, "ratio", 1) : 0;
  if (!(ec > 0)) return 0;
  if (!(weight > 0)) return undefined;
  return Math.max(
    1,
    round(((ec * thrust) / 1000 / (isp * 9.80665) / weight) * each, 0),
  );
}

/**
 * What engine q's mix weighs, t for the amounts its file gives. lean: KSP's Isp counts the air of some, and ours is of the fuel
 * alone: how much longer that lasts. air: kg of it for each kg of fuel, however the Isp counts it (0: it burns none, or it can't be told).
 */
export function mixOf(q: Node, densities?: Map<string, number>) {
  const props = kids(q, "PROPELLANT")
    .map((x) => ({
      name: val(x, "name") ?? "",
      ratio: num(x, "ratio", 1),
      counts: !/true/i.test(val(x, "ignoreForIsp") ?? ""),
    }))
    .filter((x) => x.name !== "ElectricCharge");
  const weigh = (of: typeof props) =>
    of.reduce((w, { name, ratio }) => {
      const kg =
        unitKg(name, densities) ??
        (AIR.test(name) ? unitKg("IntakeAir") : undefined);
      return w + (ratio * (kg ?? NaN)) / 1000;
    }, 0);
  const counted = props.filter((x) => x.counts);
  const all = weigh(counted);
  const fuel = weigh(counted.filter((x) => !AIR.test(x.name)));
  const burnt = weigh(props.filter((x) => !AIR.test(x.name)));
  return {
    weight: all === 0 ? weigh(props) : all,
    lean: fuel > 0 && all > fuel ? all / fuel : 1,
    air: burnt > 0 ? weigh(props) / burnt - 1 : 0,
  };
}

/** Is a part that lifts a wing or fin here? Not the hull of something else (hull). side: it only goes on a side. One that stacks is a hull that lifts, unless it steers. */
export const isWing = (airfoils: Node[], side: boolean, hull: boolean) =>
  !hull &&
  airfoils.some((m) => side || val(m, "name") === "ModuleControlSurface");

/** Which way a part that lifts pushes. turn: how it stands so far. */
function normalOf(m: Node, turn: Matrix4) {
  const dir = (val(m, "transformDir") ?? "Z").toUpperCase();
  return new Vector3(
    dir === "X" ? 1 : 0,
    dir === "Y" ? 1 : 0,
    dir === "Z" ? 1 : 0,
  ).transformDirection(turn);
}
/** The roll that lays a wing in the plane wings lie in here: its lift goes square to it, and that is Z. turn: how it stands so far. */
export function flat(m: Node, turn: Matrix4) {
  const n = normalOf(m, turn);
  return new Matrix4().makeRotationX(
    Math.abs(n.z) < 0.7 && Math.abs(n.x) < 0.7 ? Math.atan2(n.y, n.z) : 0,
  );
}

/** How a fin's flaps steer, as KSP has it: how fast they turn, degrees a second, and which of pitch, roll and yaw they leave alone (out only where every flap says so). */
export function steersOf(flaps: Node[]): {
  speed?: number;
  axes?: number[];
} {
  const quick = Math.max(0, ...flaps.map((m) => num(m, "actuatorSpeed", 0)));
  const off = (k: string) =>
    flaps.length > 0 && flaps.every((m) => /true/i.test(val(m, k) ?? ""));
  const out = [off("ignorePitch"), off("ignoreRoll"), off("ignoreYaw")];
  return {
    ...(quick > 0
      ? { speed: round(Math.min(1000, Math.max(1, quick)), 0) }
      : {}),
    ...(out.some(Boolean) && !out.every(Boolean)
      ? { axes: out.map((x) => (x ? 0 : 1)) }
      : {}),
  };
}

/** What an engine's own generator gives at full thrust, as the engine block says it. each: W for one of KSP's units a second. */
export function alternator(
  modules: Node[],
  ec: (m: Node | undefined, block: string) => number,
  each: number,
): { makes?: number } {
  const all = modules.reduce((sum, m) => {
    const kind = val(m, "name");
    if (kind === "ModuleAlternator") return sum + ec(m, "RESOURCE");
    // Firespitter counts by the step, 50 to a second.
    return kind === "FSalternator" ? sum + num(m, "chargeRate", 0) * 50 : sum;
  }, 0);
  return all > 0 ? { makes: round(all * each, 0) } : {};
}

/** What an engine's flame looks like. clear: it burns hydrogen, or runs on electricity. */
export const flameOf = (
  solid: boolean,
  breathes: boolean,
  clear: boolean,
  part: Node,
) =>
  solid
    ? "solid"
    : breathes
      ? "jet"
      : clear
        ? "hydrolox"
        : /hypergolic/i.test(JSON.stringify(part))
          ? "hypergolic"
          : "kerolox";
/** A flat hull that lifts. A capsule's lift is along its axis: that of its blunt end, which has its own here (aero.ts, Side.round). */
export function liftOf(airfoils: Node[], turn: Matrix4) {
  const ways = airfoils
    .map((m) => ({
      n: normalOf(m, turn),
      area: num(m, "deflectionLiftCoeff", 0.1) * 3.52,
    }))
    .filter((w) => Math.abs(w.n.y) < 0.7 && w.area > 0);
  if (!ways.length) return {};
  const { x, z } = ways[0].n;
  const area = ways.reduce((a, w) => a + w.area, 0);
  const a = (Math.atan2(x, z) * 180) / Math.PI;
  return { lift: { area: round(area, 3), turn: round(a, 1) } };
}
/** An airbrake: its panels, m², and how far they swing. was: the panels of this part so far. */
export const brakeOf = (m: Node, was?: { area: number }) => ({
  area: round(
    Math.max(0.01, num(m, "deflectionLiftCoeff", 0.38) * 3.52) +
      (was?.area ?? 0),
    3,
  ),
  turn: Math.max(1, Math.min(90, num(m, "ctrlSurfaceRange", 70))),
});
interface Piece {
  pos: Vector3;
  rot: Quaternion;
  scale: Vector3;
  world: Matrix4;
  kids: Piece[];
  o: { mesh?: { verts: ArrayLike<number> } };
}
/** The middle of all that is drawn of a piece, in its part. */
function middle(top: Piece, turn: Matrix4): Vector3 {
  const sum = new Vector3();
  let n = 0;
  const add = (o: Piece) => {
    const m = turn.clone().multiply(o.world);
    const v = o.o.mesh?.verts ?? [];
    for (let i = 0; i < v.length; i += 3, n++)
      sum.add(new Vector3(-v[i], v[i + 1], v[i + 2]).applyMatrix4(m));
    o.kids.forEach(add);
  };
  add(top);
  return sum.divideScalar(n || 1);
}
/** Which way the hinge of a flap points, or of an airbrake's panel. turn: from the model to the part. */
function hingeWay(o: Piece, turn: Matrix4, at: Vector3, brake: boolean) {
  const all = turn.clone().multiply(o.world);
  const x = new Vector3(1, 0, 0);
  if (!brake) {
    // It turns about its own X, which leans with the wing's back edge; out from the hull, so that all turn the same way.
    x.transformDirection(all);
    if (x.x < 0) x.negate();
    return x.x < 0.3 ? x.set(1, 0, 0) : x;
  }
  // KSP turns a panel about the X of what it hangs on.
  const own = new Matrix4().compose(o.pos, o.rot, o.scale);
  x.transformDirection(all.multiply(own.invert()));
  // Its free end swings out from the hull, and one at the side of a fin away from the fin.
  const to = middle(o, turn).sub(at).cross(x);
  const side = Math.abs(at.z) > 0.02 ? Math.sign(at.z) : 0;
  return to.x + to.z * side < 0 ? x.negate() : x;
}
/** Where a flap or panel hangs: the frame its hinge is the X of, and its piece in that. */
export function hung(o: Piece, turn: Matrix4, brake: boolean) {
  const all = turn.clone().multiply(o.world);
  const at = new Vector3().setFromMatrixPosition(all);
  const lean = new Quaternion().setFromUnitVectors(
    new Vector3(1, 0, 0),
    hingeWay(o, turn, at, brake),
  );
  return {
    frame: {
      name: "hinge",
      translation: at.toArray(),
      rotation: lean.toArray(),
    },
    matrix: new Matrix4()
      .makeRotationFromQuaternion(lean.clone().invert())
      .multiply(new Matrix4().makeTranslation(-at.x, -at.y, -at.z))
      .multiply(all)
      .toArray(),
  };
}
