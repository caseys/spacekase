import { Quaternion, Vector3, type Matrix4 } from "three";
import { nums, num, val, type Node } from "./cfg.ts";
import { FIT } from "./fit.ts";

const list = (s: string | undefined) =>
  (s ?? "")
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter(Boolean);

const round = (v: number, d = 3) => Number(v.toFixed(d)) || 0;

/**
 * Firespitter's VTOL engine tips about its mount: from where it was built (forward) up to deployedAngle, or the biggest of
 * availableAngles, and down to maxDownAngle. Here that is our `swivel`: the part turns as a whole about the line through its
 * `targetPartObject`, along the way it is fixed to what it hangs on (a side part's X). Which way a positive angle goes in the
 * ship is the way the part is placed in it: not known here.
 */
function vtolOf<O>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  placeOf: (o: O) => Vector3,
  p: { srf?: unknown; brace?: number; modules?: Record<string, unknown> },
  note: (s: string) => void,
): void {
  // A strut connector braces the airframe, as our struts do.
  if (modules.some((x) => val(x, "name") === "CModuleStrut")) p.brace = 0.03;
  // A trim gadget: its three modules are one of ours, for all three axes.
  if (modules.some((x) => val(x, "name") === "FStrimAdjustment"))
    p.modules = { ...p.modules, trim: {} };
  const m = modules.find((x) => val(x, "name") === "FSVTOLrotator");
  if (!m) return;
  const target = find(val(m, "targetPartObject"));
  if (!target) {
    note("Its tilting piece wasn't found: it doesn't tilt");
    return;
  }
  if (!p.srf) {
    note("It tilts about its mount, and this one doesn't hang on a side");
    return;
  }
  const at = placeOf(target);
  const angles = [
    num(m, "deployedAngle", 90),
    ...nums(val(m, "availableAngles1")),
    ...nums(val(m, "availableAngles2")),
  ];
  p.modules = {
    ...p.modules,
    swivel: {
      axis: [1, 0, 0],
      at: [round(at.x), round(at.y), round(at.z)],
      low: -Math.min(180, Math.abs(num(m, "maxDownAngle", -90))),
      high: Math.min(180, Math.max(...angles)),
      watts: 300,
      hold: 60_000,
      sound: "",
    },
  };
}

/** What of a part's modules is a tilt, a trim or a servo of ours. Returns the clips it made, for the model's lengths. */
export function tiltsOf<O extends Piece>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  placeOf: (o: O) => Vector3,
  stood: (o: O) => Matrix4,
  onto: Onto,
  p: {
    srf?: unknown;
    modules?: Record<string, unknown>;
  },
  frames: number,
  note: (s: string) => void,
) {
  vtolOf(modules, find, placeOf, p, note);
  return servosOf(modules, find, stood, onto, p, frames, note);
}

/** A piece of a model that can be moved by a clip of ours (convert.ts's Obj). */
interface Piece {
  pos: Vector3;
  rot: Quaternion;
  scale: Vector3;
  frames?: { pos: Vector3; rot: Quaternion; scale: Vector3 }[];
  clip?: string;
}
/** As many joints as a behaviour may have (and controls). */
const MOST_JOINTS = 24;
/** A name from a mod's file, fit for a menu. */
const tidy = (s: string) =>
  s
    .replace(/[^\w .,'/-]/g, "")
    .trim()
    .slice(0, 30);
const AXES: Record<string, [number, number, number]> = {
  X: [1, 0, 0],
  Y: [0, 1, 0],
  Z: [0, 0, 1],
};

/**
 * KSP's servo hinge and rotation servo (Breaking Ground's, and mods' such as Tenacity's rover joints): the model has a piece for
 * its moving half (`servoTransformName`), which turns about its `mainAxis` between two angles, and the points of the part that hang
 * on that half. Here that is our `swivel` that carries those points (and not the part itself), and a clip "swivel" that swings the
 * piece from its low angle to its high, which the swivel's angle plays.
 */
/** Our name of one of the part's points, by its name in the mod's file. */
export type Onto = (point: string) => string | undefined;
const SERVO = /^ModuleRobotic(ServoHinge|RotationServo)$/;
/** What a part's servo works, or why it can't. */
function servoOf<O>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  onto: Onto,
) {
  const m = ofKind(modules, SERVO)[0];
  if (!m) return undefined;
  const top = find(val(m, "servoTransformName"));
  if (!top) return "Its moving half wasn't found: it doesn't move";
  const on = list(val(m, "servoAttachNodes")).flatMap((n) => onto(n) ?? []);
  const [lo = -15, hi = 15] = nums(
    (val(m, "softMinMaxAngles") ?? val(m, "hardMinMaxLimits"))?.replace(
      /[()]/g,
      "",
    ),
  );
  const low = Math.min(0, lo);
  const high = Math.max(0, hi);
  if (!on.length || !(high > low))
    return "Nothing hangs on its moving half, or it has no room to move";
  return { m, top, on, low, high };
}

/** Returns the clip, for the lengths of the model's clips. */
export function servosOf<O extends Piece>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  stood: (o: O) => Matrix4,
  onto: Onto,
  p: { modules?: Record<string, unknown> },
  frames: number,
  note: (s: string) => void,
): { clip: string; seconds: number }[] {
  const servo = servoOf(modules, find, onto);
  if (!servo) return [];
  if (typeof servo === "string") {
    note(servo);
    return [];
  }
  const { m, top, on, low, high } = servo;
  // The line it turns about is the piece's own X (or Y, Z) as drawn here, where the model's X is mirrored.
  const local = new Vector3(
    ...(AXES[val(m, "mainAxis") ?? "X"] ?? AXES.X),
  ).multiply(new Vector3(-1, 1, 1));
  const at = new Vector3().setFromMatrixPosition(stood(top));
  const axis = local.clone().transformDirection(stood(top));
  const turn = (a: number) =>
    top.rot
      .clone()
      .multiply(new Quaternion().setFromAxisAngle(local, (a * Math.PI) / 180));
  top.clip = "swivel";
  top.frames = Array.from({ length: frames + 1 }, (_, i) => ({
    pos: top.pos.clone(),
    rot: turn(low + ((high - low) * i) / frames),
    scale: top.scale.clone(),
  }));
  p.modules = {
    ...p.modules,
    swivel: {
      axis: axis.toArray().map((v) => round(v)),
      at: at.toArray().map((v) => round(v)),
      low,
      high,
      on: on.join(","),
      watts: 100,
      hold: 60_000,
      sound: "",
    },
  };
  return [{ clip: "swivel", seconds: 1 }];
}

/** Modules that actuatorsOf makes something of: Kerbal Actuators', Konstruction's servos, and either's magnet. */
const TURNS_OR_SLIDES = /^(WBI(Rotation|Translation)Controller|ModuleServo)$/;
const HOVERS = /^WBIHoverController$/;
const MAGNET = /^(WBIMagnetController|ModuleMagneticNode)$/;
const told = (m: Node, k: string, otherwise: boolean) => {
  const v = val(m, k);
  return v === undefined ? otherwise : /true/i.test(v);
};
const ofKind = (modules: Node[], re: RegExp) =>
  modules.filter((m) => re.test(val(m, "name") ?? ""));
/** The pieces a magnet is: one, or a list of pads. */
const padsOf = (m: Node) =>
  list(val(m, "magnetTransformName") ?? val(m, "nodeList"));
/** A piece one of these moves, as its module says it: which way, how far each way of where it stands (degrees, or KSP's metres). */
interface Moving {
  name: string | undefined;
  turns: boolean;
  axis: number[];
  low: number;
  high: number;
  /** A second or later piece of one servo that goes against the first. */
  against?: boolean;
}
/** How far a Kerbal Actuators piece goes. An angle past half a turn is one the other way; one without an end goes half a turn. */
function wbiMove(m: Node): Moving {
  const turns = val(m, "name") === "WBIRotationController";
  const back = (a: number) => (a > 180 ? a - 360 : a);
  return {
    name: val(m, "rotationMeshName") ?? val(m, "meshTransformName"),
    turns,
    axis: nums(val(m, turns ? "rotationMeshAxis" : "movementAxis")),
    low: turns
      ? told(m, "canRotateMin", true)
        ? Math.min(0, back(num(m, "minRotateAngle", -180)))
        : 0
      : told(m, "hasMinDistance", true)
        ? -Math.abs(num(m, "minDistance", 0))
        : 0,
    high: turns
      ? told(m, "canRotateMax", true)
        ? Math.max(0, back(num(m, "maxRotateAngle", 180)))
        : 0
      : told(m, "hasMaxDistance", true)
        ? Math.abs(num(m, "maxDistance", 0))
        : 0,
  };
}
/**
 * Konstruction's servo works several pieces at once. `transformConfig` gives ten words for each: its name, then the least, the most
 * and the speed, each along x, y and z. `mode = translate` slides, else it turns. One whose speed has the other sign goes against
 * the first, over the same range.
 */
function servoMoves(m: Node): Moving[] {
  const words = list(val(m, "transformConfig"));
  const turns = val(m, "mode") !== "translate";
  const all: Moving[] = [];
  let first: { low: number; high: number; way: number } | undefined;
  for (let i = 0; i + 9 < words.length; i += 10) {
    const v = words.slice(i + 1, i + 10).map(Number);
    if (!v.every(Number.isFinite)) break;
    const span = (k: number) => Math.abs(v[k + 3] - v[k]);
    const k = [0, 1, 2].reduce((a, b) => (span(b) > span(a) ? b : a));
    const way = Math.sign(v[k + 6]) || 1;
    first ??= {
      low: Math.min(0, v[k], v[k + 3]),
      high: Math.max(0, v[k], v[k + 3]),
      way,
    };
    all.push({
      name: words[i],
      turns,
      axis: [0, 1, 2].map((x) => (x === k ? 1 : 0)),
      low: first.low,
      high: first.high,
      against: way !== first.way,
    });
  }
  return all;
}
const movesOf = (m: Node) =>
  val(m, "name") === "ModuleServo" ? servoMoves(m) : [wbiMove(m)];
/** Its hover module, if it has an engine whose throttle can be worked. */
const hoverOf = (modules: Node[]) => {
  const [engine] = ofKind(modules, /^ModuleEngines(FX)?$/);
  return engine && !told(engine, "throttleLocked", false)
    ? ofKind(modules, HOVERS)[0]
    : undefined;
};
/**
 * The modules actuatorsOf will see to, and KSP's rotation servo if servosOf will. opens: the part has something that opens, which
 * is what a magnet would be.
 */
export function actuators<O>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  opens: boolean,
  onto: Onto,
): Node[] {
  const found = ofKind(modules, TURNS_OR_SLIDES).filter((m) =>
    movesOf(m).some((x) => find(x.name)),
  );
  const moving = found;
  const hover = hoverOf(modules);
  const docks = ofKind(modules, /^Module(Docking|Grapple)Node$/).length;
  const magnet = ofKind(modules, MAGNET).filter(
    (m) =>
      !opens &&
      // (Konstruction's own magnet is the docking port of the part that has one)
      !(docks && val(m, "name") === "ModuleMagneticNode") &&
      padsOf(m).some((x) => find(x)),
  );
  const servo = servoOf(modules, find, onto);
  return [
    ...moving,
    // (their presets, and their grouping in KSP's menu)
    ...(moving.length
      ? ofKind(modules, /^(WBIServoManager|ModuleServo(Config|Group))$/)
      : []),
    ...(hover ? [hover] : []),
    ...magnet.slice(0, 1),
    ...(typeof servo === "object" ? [servo.m] : []),
  ];
}

/**
 * Kerbal Actuators' arms, cranes, tilting pods, magnets and hover engines, and Konstruction's servos and magnet, as our `behave`
 * (src/modules/behave.ts): a slider for each servo that turns or slides, whose pieces play their clips and are joints for what
 * hangs on them; a button for each of its preset poses; for an engine a hover switch with a
 * wanted climb, which works its throttle. A magnet is a grabber's (src/modules/deploy.ts). mine: the modules from `actuators`. stood: a
 * piece's place in the part; points: where all of a piece is, but for those that move by themselves. Returns the clips.
 */
export function actuatorsOf<O extends Piece & { path: string }>(
  modules: Node[],
  mine: Node[],
  find: (name: string | undefined) => O | undefined,
  stood: (o: O) => Matrix4,
  points: (o: O, but: (o: O) => boolean) => Vector3[],
  p: { rTop?: number; modules?: Record<string, unknown> },
  frames: number,
  WATTS: number,
  note: (s: string) => void,
): { clip: string; seconds: number }[] {
  const controls: Record<string, object> = {};
  const values: Record<string, object> = {};
  const poses: Record<string, string> = {};
  const about: string[] = [];
  const list3 = (v: Vector3): [number, number, number] => [
    round(v.x),
    round(v.y),
    round(v.z),
  ];
  /** Our name of a servo's slider, and what of it a preset pose needs. */
  const sliders = new Map<
    string,
    { n: number; min: number; max: number; big: number }
  >();
  // Outer pieces after those they stand on.
  const pieces: { m: Node; o: O; move: Moving }[] = [];
  for (const m of mine.filter((x) => TURNS_OR_SLIDES.test(val(x, "name")!)))
    for (const move of movesOf(m)) {
      const o = find(move.name);
      if (!o) note(`Its piece "${move.name}" wasn't found`);
      else if (o.frames || pieces.some((x) => x.o === o))
        note(`Its piece "${move.name}" moves already: that comes first`);
      else if (move.axis.length !== 3 || !move.axis.some(Boolean))
        note(`Which way "${move.name}" moves isn't said`);
      else if (!(move.high > move.low))
        note(`Its moving piece "${move.name}" has no room to move`);
      else if (pieces.length === MOST_JOINTS)
        note(`Only ${MOST_JOINTS} of its moving pieces move`);
      else pieces.push({ m, o, move });
    }
  const servos = [...new Set(pieces.map((x) => x.m))];
  for (const [i, m] of servos.entries()) {
    const { turns, low, high } = pieces.find((x) => x.m === m)!.move;
    const big = turns ? 1 : FIT;
    const said = val(m, "servoName") ?? val(m, "menuName") ?? "";
    const label = tidy(said) || (turns ? "Turn" : "Slide");
    // (Konstruction gives no speed in a unit of ours: our own)
    const rate = Math.abs(
      num(m, turns ? "rotationDegPerSec" : "velocityMetersPerSec", 0),
    );
    const n = i + 1;
    const [from, to] = [round(low * big), round(high * big)];
    controls[`to${n}`] = {
      label,
      start: 0,
      min: from,
      max: to,
      step: turns ? 1 : 0.05,
      unit: turns ? "°" : "m",
    };
    values[`at${n}`] = {
      to: `to${n}`,
      rate: round((rate || (turns ? 15 : 0.5)) * big),
    };
    sliders.set(said, { n, min: from, max: to, big });
  }
  pieces.sort((a, b) => a.o.path.length - b.o.path.length);
  const on = (o: O, of: { o: O }[] = pieces) => {
    let k = of.length - 1;
    while (k >= 0 && !o.path.startsWith(`${of[k].o.path}/`)) k--;
    return k;
  };
  const joints: {
    by: string;
    clip: string;
    axis: [number, number, number];
    at: [number, number, number];
    slides?: boolean;
    under?: number;
    carries?: string[];
    box?: [number, number, number][];
  }[] = [];
  const moves: typeof pieces = [];
  for (const { m, o, move } of pieces) {
    const { turns, axis, low, high } = move;
    const place = stood(o);
    // The model's X is mirrored here: a way along it turns round, and so does a turn about Y or Z.
    const way = new Vector3(axis[0], axis[1], axis[2])
      .normalize()
      .multiply(turns ? new Vector3(1, -1, -1) : new Vector3(-1, 1, 1))
      .multiplyScalar(move.against ? -1 : 1);
    /** Our metres in one of the model's own measure, and in one of KSP's, in which it moves. (Angles don't grow.) */
    const unit = turns
      ? 1
      : way
          .clone()
          .applyMatrix4(place)
          .distanceTo(new Vector3().setFromMatrixPosition(place)) / o.scale.y;
    const big = turns ? 1 : FIT;
    const clip = `act${joints.length + 1}`;
    const still = {
      pos: o.pos.clone(),
      rot: o.rot.clone(),
      scale: o.scale.clone(),
    };
    o.clip = clip;
    o.frames = Array.from({ length: frames + 1 }, (_, i) => {
      const at = low + ((high - low) * i) / frames;
      return {
        pos: turns
          ? still.pos.clone()
          : still.pos.clone().add(
              way
                .clone()
                .multiplyScalar((at * big) / unit)
                .applyQuaternion(still.rot),
            ),
        rot: turns
          ? still.rot
              .clone()
              .multiply(
                new Quaternion().setFromAxisAngle(way, (at * Math.PI) / 180),
              )
          : still.rot.clone(),
        scale: still.scale.clone(),
      };
    });
    const n = servos.indexOf(m) + 1;
    const [from, to] = [round(low * big), round(high * big)];
    poses[clip] = `(at${n} - ${from}) / ${round(to - from)}`;
    const under = on(o, moves);
    const all = points(o, (x) => x !== o && pieces.some((y) => y.o === x));
    joints.push({
      by: `at${n}`,
      clip,
      axis: list3(way.clone().transformDirection(place)),
      at: list3(new Vector3().setFromMatrixPosition(place)),
      ...(turns ? {} : { slides: true }),
      ...(under >= 0 ? { under } : {}),
      ...(all.length
        ? {
            box: [
              list3(all.reduce((a, b) => a.clone().min(b))),
              list3(all.reduce((a, b) => a.clone().max(b))),
            ],
          }
        : {}),
    });
    moves.push({ m, o, move });
  }
  // A preset pose of Konstruction's: a button that sets the sliders it names ("servo, where to, how fast" for each).
  for (const m of ofKind(mine, /^ModuleServoConfig$/)) {
    const words = (val(m, "nodeConfig") ?? "").split(",").map((x) => x.trim());
    const set: Record<string, number> = {};
    for (let i = 0; i + 1 < words.length; i += 3) {
      const s = sliders.get(words[i]);
      const at = Number(words[i + 1]);
      if (s && Number.isFinite(at))
        set[`to${s.n}`] = round(Math.max(s.min, Math.min(s.max, at * s.big)));
    }
    const label = tidy(val(m, "menuName") ?? "");
    const k = Object.keys(controls).length + 1;
    if (label && Object.keys(set).length && k <= MOST_JOINTS)
      controls[`pose${k}`] = { label, set };
  }
  if (joints.length)
    about.push(
      `${joints.length} ${joints.length > 1 ? "pieces move" : "piece moves"} by sliders`,
    );
  const magnet = mine.find((m) => MAGNET.test(val(m, "name")!));
  if (magnet) {
    const pads = padsOf(magnet).flatMap((x) => find(x) ?? []);
    const o = pads[0];
    const place = stood(o);
    const middle = pads
      .reduce(
        (a, x) => a.add(new Vector3().setFromMatrixPosition(stood(x))),
        new Vector3(),
      )
      .divideScalar(pads.length);
    if (val(magnet, "nodeList"))
      note("Its magnet holds a ship it touches, and doesn't pull from afar");
    const k = on(o, moves);
    if (k >= 0) joints[k].carries = ["grip"];
    p.modules = {
      ...p.modules,
      deploy: {
        label: "Magnet",
        clip: "",
        seconds: 0.5,
        closedAtLaunch: true,
        sturdy: true,
        grabs: true,
        magnet: "only",
        watts: round(num(magnet, "ecPerSec", 1) * WATTS),
        palm: {
          at: list3(middle),
          dir: list3(new Vector3(0, 0, 1).transformDirection(place)),
          r: Math.min(0.5, p.rTop || 0.5),
        },
      },
    };
  }
  const hover = mine.find((m) => HOVERS.test(val(m, "name")!));
  if (hover) {
    // It finds the throttle that holds the ship (`hold`), and adds a share of that for how far the climb is from the one asked for:
    // a share, so that strong and weak engines answer alike, and slowly enough for a jet.
    const step = Math.min(
      5,
      Math.abs(num(hover, "verticalSpeedIncrements", 1)),
    );
    controls.hover = { label: "Hover", start: false };
    controls.rise = {
      label: "Climb while hovering",
      start: 0,
      min: -10,
      max: 10,
      step: step || 1,
      unit: "m/s",
      when: "hover",
    };
    values.hold = {
      to: "if(hover, climb < rise, throttle)",
      rate: "if(hover, if(landed, 0.05, max(hold, 0.1) * abs(rise - climb) * 0.04), 10)",
    };
    about.push("Hovers: works its own throttle to keep a climb you set");
  }
  if (about.length)
    p.modules = {
      ...p.modules,
      behave: {
        about: about.join(". "),
        controls,
        values,
        ...(joints.length ? { poses, joints } : {}),
        ...(hover
          ? {
              throttle:
                "if(hover, max(0, hold + max(hold, 0.1) * (rise - climb) * 0.1), -1)",
            }
          : {}),
      },
    };
  return Object.keys(poses).map((clip) => ({ clip, seconds: 1 }));
}
