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
  p: {
    srf?: unknown;
    nodes?: Record<string, unknown>;
    modules?: Record<string, unknown>;
  },
  frames: number,
  note: (s: string) => void,
) {
  vtolOf(modules, find, placeOf, p, note);
  return servosOf(modules, find, stood, p, frames, note);
}

/** A piece of a model that can be moved by a clip of ours (convert.ts's Obj). */
interface Piece {
  pos: Vector3;
  rot: Quaternion;
  scale: Vector3;
  frames?: { pos: Vector3; rot: Quaternion; scale: Vector3 }[];
  clip?: string;
}
const AXES: Record<string, [number, number, number]> = {
  X: [1, 0, 0],
  Y: [0, 1, 0],
  Z: [0, 0, 1],
};

/**
 * KSP's servo hinge (Breaking Ground's, and mods' such as Tenacity's rover joints): the model has a piece for its moving half
 * (`servoTransformName`), which turns about its `mainAxis` between two angles, and the points of the part that hang on that half.
 * Here that is our `swivel` that carries those points (and not the part itself), and a clip "swivel" that swings the piece from its
 * low angle to its high, which the swivel's angle plays. Returns the clip, for the lengths of the model's clips.
 */
export function servosOf<O extends Piece>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  stood: (o: O) => Matrix4,
  p: { nodes?: Record<string, unknown>; modules?: Record<string, unknown> },
  frames: number,
  note: (s: string) => void,
): { clip: string; seconds: number }[] {
  const m = modules.find((x) => val(x, "name") === "ModuleRoboticServoHinge");
  if (!m) return [];
  const top = find(val(m, "servoTransformName"));
  if (!top) {
    note("Its moving half wasn't found: it doesn't move");
    return [];
  }
  const on = list(val(m, "servoAttachNodes")).filter((n) => p.nodes?.[n]);
  const [lo = -15, hi = 15] = nums(
    (val(m, "softMinMaxAngles") ?? val(m, "hardMinMaxLimits"))?.replace(
      /[()]/g,
      "",
    ),
  );
  const low = Math.min(0, lo);
  const high = Math.max(0, hi);
  if (!on.length || !(high > low)) {
    note("Nothing hangs on its moving half, or it has no room to move");
    return [];
  }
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

/** Kerbal Actuators' modules that actuatorsOf makes something of. */
const TURNS_OR_SLIDES = /^WBI(Rotation|Translation)Controller$/;
const HOVERS = /^WBIHoverController$/;
const MAGNET = /^WBIMagnetController$/;
const told = (m: Node, k: string, otherwise: boolean) => {
  const v = val(m, k);
  return v === undefined ? otherwise : /true/i.test(v);
};
const ofKind = (modules: Node[], re: RegExp) =>
  modules.filter((m) => re.test(val(m, "name") ?? ""));
const pieceOf = (m: Node) =>
  val(m, "rotationMeshName") ?? val(m, "meshTransformName");
/** Its hover module, if it has an engine whose throttle can be worked. */
const hoverOf = (modules: Node[]) => {
  const [engine] = ofKind(modules, /^ModuleEngines(FX)?$/);
  return engine && !told(engine, "throttleLocked", false)
    ? ofKind(modules, HOVERS)[0]
    : undefined;
};
/** The modules actuatorsOf will see to. opens: the part has something that opens, which is what a magnet would be. */
export function actuators<O>(
  modules: Node[],
  find: (name: string | undefined) => O | undefined,
  opens: boolean,
): Node[] {
  const moving = ofKind(modules, TURNS_OR_SLIDES).filter((m) =>
    find(pieceOf(m)),
  );
  const hover = hoverOf(modules);
  const magnet = ofKind(modules, MAGNET).filter(
    (m) => !opens && find(val(m, "magnetTransformName")),
  );
  return [
    ...moving,
    ...(moving.length ? ofKind(modules, /^WBIServoManager$/) : []),
    ...(hover ? [hover] : []),
    ...magnet.slice(0, 1),
  ];
}

/**
 * Kerbal Actuators' arms, cranes, tilting pods, magnets and hover engines, as our `behave` (src/modules/behave.ts): a slider for each
 * piece that turns or slides, which plays its clip and is a joint for what hangs on it; for an engine a hover switch with a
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
  // Outer pieces after those they stand on.
  const pieces: { m: Node; o: O }[] = [];
  for (const m of mine.filter((x) => TURNS_OR_SLIDES.test(val(x, "name")!))) {
    const o = find(pieceOf(m))!;
    if (o.frames || pieces.some((x) => x.o === o))
      note(`Its piece "${pieceOf(m)}" moves already: that comes first`);
    else pieces.push({ m, o });
  }
  pieces.sort((a, b) => a.o.path.length - b.o.path.length);
  const on = (o: O, of = pieces) => {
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
  for (const { m, o } of pieces) {
    const turns = val(m, "name") === "WBIRotationController";
    const axis = nums(val(m, turns ? "rotationMeshAxis" : "movementAxis"));
    if (axis.length !== 3 || !axis.some(Boolean)) {
      note(`Which way "${pieceOf(m)}" moves isn't said`);
      continue;
    }
    const place = stood(o);
    // The model's X is mirrored here: a way along it turns round, and so does a turn about Y or Z.
    const way = new Vector3(axis[0], axis[1], axis[2])
      .normalize()
      .multiply(turns ? new Vector3(1, -1, -1) : new Vector3(-1, 1, 1));
    /** Our metres in one of the model's own measure, and in one of KSP's, in which it moves. (Angles don't grow.) */
    const unit = turns
      ? 1
      : way
          .clone()
          .applyMatrix4(place)
          .distanceTo(new Vector3().setFromMatrixPosition(place)) / o.scale.y;
    const big = turns ? 1 : FIT;
    // How far it goes each way. An angle past half a turn is one the other way; one without an end goes half a turn.
    const back = (a: number) => (a > 180 ? a - 360 : a);
    const low = turns
      ? told(m, "canRotateMin", true)
        ? Math.min(0, back(num(m, "minRotateAngle", -180)))
        : 0
      : told(m, "hasMinDistance", true)
        ? -Math.abs(num(m, "minDistance", 0))
        : 0;
    const high = turns
      ? told(m, "canRotateMax", true)
        ? Math.max(0, back(num(m, "maxRotateAngle", 180)))
        : 0
      : told(m, "hasMaxDistance", true)
        ? Math.abs(num(m, "maxDistance", 0))
        : 0;
    if (!(high > low)) {
      note(`Its moving piece "${pieceOf(m)}" has no room to move`);
      continue;
    }
    const clip = `act${joints.length + 1}`;
    const rate = Math.abs(
      num(m, turns ? "rotationDegPerSec" : "velocityMetersPerSec", 0),
    );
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
    const label =
      (val(m, "servoName") ?? "")
        .replace(/[^\w .,'/-]/g, "")
        .trim()
        .slice(0, 30) || (turns ? "Turn" : "Slide");
    const n = joints.length + 1;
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
    moves.push({ m, o });
  }
  if (joints.length)
    about.push(
      `${joints.length} ${joints.length > 1 ? "pieces move" : "piece moves"} by sliders`,
    );
  const magnet = mine.find((m) => MAGNET.test(val(m, "name")!));
  if (magnet) {
    const o = find(val(magnet, "magnetTransformName"))!;
    const place = stood(o);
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
          at: list3(new Vector3().setFromMatrixPosition(place)),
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
