/** Getting out of the ship: what it is called as things are now, and what a player in a headset is told and holds on to once they are out. */
import { buttonFor, stickFor } from "../render/vrButtons";
import type * as THREE from "three/webgpu";
import { live, rocket, snap } from "./ctx";
import { isGuest } from "../crew/roster";
import type { EvaAct, EvaSnap } from "../sim/protocol";
import type { Vec3 } from "../sim/vec";
import { atSeat } from "./vrSeat";
import type { WayOut } from "../sim/wayOut";
import { handAtShip, LeanIn } from "../render/hatchWay";
import { calledBail } from "./bailCount";

const WORDS: Record<WayOut, string> = {
  exit: "Exit craft",
  bail: "Bail out",
  walk: "Spacewalk",
};
export const wayNow = (): WayOut => snap?.crew.way ?? "exit";
export const outWord = () => WORDS[wayNow()];

/** Is it the captain: of our own aboard, whoever sits first at the controls? */
function captain(id: string) {
  const own = (snap?.crew.aboard ?? []).filter((c) => !isGuest(c.id));
  const at = own.filter((c) => c.part === rocket.cabinPart() && c.seat >= 0);
  const first = at.sort((a, b) => a.seat - b.seat)[0] ?? own[0];
  return first?.id === id;
}
/**
 * What the way out is, for them. A bail out is counted down, and can be called off till it ends (bailCount.ts). When
 * the captain calls it, everybody jumps.
 */
export function surely(id: string): EvaAct {
  if (wayNow() !== "bail") return "out";
  calledBail(id);
  const all =
    !live.active?.guest && snap!.crew.aboard.length > 1 && captain(id);
  return all ? "everyone" : "out";
}

export const outHint = (o: EvaSnap) =>
  o.mode === "ground"
    ? `${stickFor("throttle")}: walk. To climb back in, reach in at the hatch`
    : o.mode === "ladder"
      ? "Hold on with your hands. Let go of both and you drop"
      : wayNow() === "bail"
        ? `${buttonFor("action") || "Wrist"}: parachute`
        : `You float free. Hold the ship with your hands. ${buttonFor("jetpack") || "Wrist"}: jetpack`;

const lean = new LeanIn();
/** Rungs held now, and when the last was let go of (null: none has been held). */
let rungs = 0;
let loose: number | null = null;
export function outAgain() {
  rungs = 0;
  loose = null;
}
/** Before the ladder and the hull: a hand at a hatch. undefined: it is not at one. */
export function reachIn(
  hand: THREE.Matrix4,
  o: EvaSnap,
  board: () => void,
): ReturnType<typeof handAtShip> {
  return o.hatch ? handAtShip(rocket.group, hand, board) : undefined;
}
/** A rung held, on a ladder: only their hands keep them there. */
export function onRung<H extends { drop(): void }>(hold: H, o: EvaSnap): H {
  if (o.mode !== "ladder") return hold;
  const drop = hold.drop.bind(hold);
  rungs++;
  loose = null;
  let held = true;
  hold.drop = () => {
    drop();
    if (!held) return;
    held = false;
    rungs = Math.max(0, rungs - 1);
    if (!rungs) loose = performance.now();
  };
  return hold;
}
/** Each frame out there. o: who they are, unless they are on foot at the pad. */
export function outFrame(
  o: EvaSnap | null,
  eyes: THREE.Vector3,
  up: Vec3,
  climbs: boolean,
  enter: () => void,
  act: (a: EvaAct) => void,
) {
  const h =
    !o || o.hatch || o.mode === "ground"
      ? lean.through(rocket.group, eyes)
      : null;
  if (h) delete h.userData.hand;
  // Or up the side of it by hand, and in.
  if (h || (climbs && atSeat(rocket, eyes, up))) enter();
  if (o?.mode !== "ladder") return outAgain();
  // In space nothing keeps them at the ladder; where they weigh something, they have let go of it.
  const lets = loose !== null && performance.now() - loose > 400 && rungs === 0;
  if (!lets && wayNow() !== "walk") return;
  outAgain();
  act("grab");
}
export const inAgain = () => lean.reset();
