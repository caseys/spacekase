import { BENDS, TURNS, type JointState } from "../modules/joints";
import { moduleKey } from "../modules/buttons";
import type { ModuleStates } from "../modules/types";
import {
  conj,
  qAxisAngle,
  qRotate,
  qmul,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { partDef } from "../vessel/catalog";
import { jointOfWidth } from "../vessel/jointSize";
import type { PartAct } from "../vessel/craft";
import { kids, nums, val, type Node } from "./cfg";
import { FIT, widthHere } from "./fit";
import { squash } from "./stockParts";

/**
 * The robotic parts in a .craft file (KSP's Breaking Ground, and mods made with its modules, and Infernal Robotics) as the
 * nearest of our joints, in the size it had. What a part is, is told by its module, so a part nobody has listed is known too; the
 * lists only give the size. Angles are KSP's, whose x is mirrored here: about x they stay, about y they turn round.
 */
type Kind = "hinge" | "turntable" | "piston";
/** The smallest: their joints are a few tens of centimetres apart, so ours are the 0.6 m ones. */
const TINY = new Set(["hinge.01.s", "hinge.03.s"].map(squash));
const SMALL = new Set(
  [
    "piston.02",
    "piston.04", // thin and long: its joints 1.1 m apart, ours the 1.2 m one
    "rotoServo.00",
    "rotoServo.02",
    "rotor.01",
    "rotor.01s",
    "RotorEngine.02",
    "RotorEngine.03",
  ].map(squash),
);
const LARGE = new Set(
  [
    "hinge.01",
    "hinge.03",
    "hinge.04",
    "piston.01",
    "piston.03",
    "rotoServo.03",
    "rotoServo.04",
    "rotor.02",
    "rotor.02s",
    "rotor.03",
    "rotor.03s",
  ].map(squash),
);
/** These lie on their side in KSP: their foot looks along x, and they fold about z. */
const FOLDING = new Set(["hinge.03", "hinge.03.s", "hinge.04"].map(squash));
const ON_SIDE: Quat = [0.5, 0.5, -0.5, 0.5];

const KINDS: Record<string, Kind> = {
  ModuleRoboticServoHinge: "hinge",
  ModuleRoboticServoPiston: "piston",
  ModuleRoboticRotationServo: "turntable",
  ModuleRoboticServoRotor: "turntable",
};
/** Infernal Robotics has one module for all, and says what a part is only by its name. */
const irKind = (name: string): Kind =>
  /extend|gantry|slider|piston|telescop/.test(name)
    ? "piston"
    : /rotat|servo|bearing|roll|washer|inset/.test(name)
      ? "turntable"
      : "hinge";

export interface Robotic {
  /** Ours that does its job. */
  id: string;
  /** One that is in KSP itself (or Infernal Robotics): ours even when a converted one is here, which would not move. */
  known: boolean;
  /** It should spin for good, and ours only turns. */ spins: boolean;
  mod: ModuleStates;
  /** How its foot stands, and its moving end, in the file's space (x mirrored). */
  foot: Quat;
  end: Quat;
  /** What its toggle does here. */
  act: Pick<PartAct, "k"> & { to: [number, number] };
  /** It was further out or round than ours goes. */ short: boolean;
}

const clamp = (v: number, a: number, b: number) =>
  Math.max(a, Math.min(b, Number.isFinite(v) ? v : 0));

/** The joint a PART block is, if it is one. name: as in the file; q: how it stands (x mirrored); wide: what it hangs on is wide. */
/**
 * How many times as big TweakScale made a part: currentScale over defaultScale, whether it counts in percent or in metres,
 * each taken as a width of KSP's (fit.ts): 1.25 made 2.5 is our 1.8 made 3.7. 1 when it says nothing sensible.
 */
export function tweakRatio(block: Node): number {
  const m = kids(block, "MODULE").find((x) => val(x, "name") === "TweakScale");
  const now = +(val(m, "currentScale") ?? NaN);
  const was = +(val(m, "defaultScale") ?? NaN);
  return now > 0 && was > 0 && Math.abs(now / was - 1) > 0.005
    ? widthHere(now) / widthHere(was)
    : 1;
}
export function roboticOf(
  block: Node,
  name: string,
  q: Quat,
  wide: boolean,
): Robotic | undefined {
  const m = kids(block, "MODULE").find((x) => {
    const n = val(x, "name") ?? "";
    return Object.hasOwn(KINDS, n) || n.startsWith("ModuleIRServo");
  });
  if (!m) return undefined;
  const module = val(m, "name")!;
  const key = squash(name);
  const ir = module.startsWith("ModuleIRServo");
  const kind = ir ? irKind(key) : KINDS[module];
  const spins = module === "ModuleRoboticServoRotor";
  const large =
    LARGE.has(key) || (!SMALL.has(key) && !TINY.has(key) && !ir && wide);
  // How wide it was made: Infernal Robotics keeps its own size, and is 0.625 m at its full one; TweakScale sizes any part.
  const of = (n: string) =>
    kids(block, "MODULE").find((x) => val(x, "name") === n);
  const share = (n: Node | undefined, k: string) => {
    const v = +(val(n, k) ?? NaN);
    return v > 0 ? v : 1;
  };
  const own = of("ModuleIRVariant");
  const id = jointOfWidth(
    kind,
    (own
      ? widthHere(0.625 * share(own, "currentFactor"))
      : large
        ? 1.8
        : TINY.has(key)
          ? 0.6
          : 1.2) * tweakRatio(block),
  );
  // KSP turns the other way about y, but Infernal Robotics doesn't.
  const sign =
    (kind === "turntable" && !ir ? -1 : 1) *
    (/true/i.test(val(m, "mirrorRotation") ?? "") ? -1 : 1);
  const said = spins
    ? 0
    : +(
        val(
          m,
          ir
            ? "commandedPosition"
            : kind === "piston"
              ? "targetExtension"
              : "targetAngle",
        ) ?? 0
      ) * sign;
  /** Its lengths grow with it; angles don't. */
  const long = kind === "piston" ? FIT : 1;
  const want = Number.isFinite(said) ? said * long : 0;
  const set = partDef(id).modules!.piston as { reach: number } | undefined;
  const [least, most] =
    kind === "piston"
      ? [0, set!.reach]
      : kind === "hinge"
        ? [-BENDS, BENDS]
        : [-TURNS, TURNS];
  const step = kind === "piston" ? 0.05 : 1;
  const fit = (v: number) =>
    +(Math.round(clamp(v, least, most) / step) * step).toFixed(2);
  const at = fit(want);
  const rate = Math.abs(+(val(m, "traverseVelocity") ?? NaN));
  const speeds = kind === "piston" ? [0.05, 0.5, 0.2] : [1, 30, 15];
  const state: JointState = {
    at,
    to: at,
    speed: Number.isFinite(rate)
      ? +clamp(rate, speeds[0], speeds[1]).toFixed(2)
      : speeds[2],
    over: false,
  };
  const limits = nums(
    (val(m, "softMinMaxAngles") ?? val(m, "softMinMaxExtension") ?? "").replace(
      /[()]/g,
      "",
    ),
  )
    .slice(0, 2)
    .map((v) => fit(v * sign * long));
  const to: [number, number] =
    limits.length === 2 && limits[0] !== limits[1]
      ? [limits[0], limits[1]]
      : [at, at === most ? 0 : most];
  const stands = FOLDING.has(key) ? qmul(q, ON_SIDE) : q;
  const moved: Quat =
    kind === "piston"
      ? [0, 0, 0, 1]
      : qAxisAngle(
          kind === "hinge" ? [1, 0, 0] : [0, 1, 0],
          (want * Math.PI) / 180,
        );
  // KSP's part is its foot; that of Infernal Robotics is the end that moves.
  return {
    id,
    known: ir || TINY.has(key) || SMALL.has(key) || LARGE.has(key),
    spins,
    mod: { [kind]: state },
    foot: ir ? qmul(stands, conj(moved)) : stands,
    end: ir ? stands : qmul(stands, moved),
    act: { k: moduleKey(kind, "to"), to },
    short: Math.abs(want - at) > step,
  };
}

/**
 * Where a joint stands on the side or the end of a part, by its foot, as KSP's do (ours have their side there when put on in the
 * builder). In the part's own axes; turn: how its foot stands there; o: where it is from the part's middle.
 */
export function onWall(
  d: {
    h: number;
    rBot: number;
    box?: [number, number];
    flatSide?: [number, number];
  },
  turn: Quat,
  o: Vec3,
): { p: Vec3; q: Quat } {
  const n = qRotate(turn, [0, 1, 0]);
  const flat = Math.hypot(n[0], n[2]);
  const u = [n[0] / flat, n[2] / flat];
  // How far out its wall is that way, and how far along it reaches: a flat-sided part's face, else round.
  const b = d.box;
  const wall = b
    ? Math.min(b[0] / Math.abs(u[0] || 1e-9), b[1] / Math.abs(u[1] || 1e-9))
    : d.rBot;
  const reach = b
    ? Math.abs(u[0]) > Math.abs(u[1])
      ? b[1]
      : b[0]
    : 0.9 * d.rBot;
  // Beside the middle of a flat side, it stays there; on a ±X side, where that is flat.
  const [lo, hi] = (b && Math.abs(u[0]) > Math.abs(u[1]) && d.flatSide) || [
    -reach,
    reach,
  ];
  const s = Math.sign(u[0]) || 1;
  const along = clamp(
    o[2] * u[0] - o[0] * u[1],
    Math.min(lo * s, hi * s),
    Math.max(lo * s, hi * s),
  );
  const far = Math.max(1, Math.hypot(o[0], o[2]) / (0.9 * d.rBot || 1));
  return {
    p:
      flat > 0.5
        ? [
            u[0] * wall + along * -u[1],
            Math.min(d.h, Math.max(0, d.h / 2 + o[1])),
            u[1] * wall + along * u[0],
          ]
        : [o[0] / far, n[1] > 0 ? d.h : 0, o[2] / far],
    q: turn,
  };
}
/** What to tell the player about them. */
export const jointLines = (all: (Robotic | undefined)[]): string[] => [
  ...(all.some((r) => r?.short)
    ? ["Some joints were bent or pushed out further than ours go"]
    : []),
  ...(all.some((r) => r?.spins)
    ? ["Rotors turn here, but don't spin yet"]
    : []),
];
