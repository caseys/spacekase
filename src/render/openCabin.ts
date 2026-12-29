import * as THREE from "three/webgpu";
import { onlyCasts } from "./merge";
import type { PartDef } from "../vessel/catalog";
import { CAPSULES, type Capsule } from "./capsuleSpec";
import { cabSeats } from "./duoShapes";
import { rowOf } from "./seatRoom";

/**
 * Places to fly from that are no closed cabin: an aeroplane's cockpit and the open seats. Their shell is the part itself,
 * as it is painted. In cabin axes (+Y ahead, −Z the pilot's up), whichever way the part has its seat: `turn` leads back to the part's own.
 */
export interface OpenCabin {
  /** cab: a closed cabin of ours that is no capsule, its seats and room from seatRoom.ts (or a rover's, in its model). */
  open: "jet" | "cockpit" | "seat" | "pod" | "cab";
  eye: readonly [number, number, number];
  seats: number[];
  /** How far the wall is from the axis at a height: 0 where there is none. */
  hullR: (y: number) => number;
  /** For the arms, side walls read off the part, m: half the width from the seat's middle, above the sill (−Z) and, where
   * hullR has no wall, below it too. */
  walls?: readonly [half: number, sill: number];
  turn: THREE.Matrix4;
}
export type Cabin = Capsule | OpenCabin;
export const isOpen = (c: Cabin): c is OpenCabin => "open" in c;
/** Walls and a roof that keep the sun out: a capsule, or a closed cabin of ours. A canopy or a flight deck lets it in. */
export const isShut = (c: Cabin) =>
  !isOpen(c) || c.open === "cab" || c.open === "pod";
/** The seat is out in the air: an open cockpit or a bare seat (a jet's canopy is shut). */
export const inTheAir = (c: Cabin) =>
  isOpen(c) && (c.open === "cockpit" || c.open === "seat");

/** Where the hips are in every one, cabin axes: a cockpit's own place for them. */
const HIPS = new THREE.Vector3(0, 0.65, 0.14);
/** The fuselage all cockpits' seats were made for, m; in a wider one they are further out. */
const HULL = 0.6;
/** The pilot's seat in a closed cockpit: no open seat, so its file has none. */
const deckOf = (d: PartDef): NonNullable<PartDef["crew"]>["sit"] => ({
  at: [0, 0.65, 0.14 + HULL - d.rTop],
  up: [0, 0, -1],
  face: [0, 1, 0],
});
const made = new Map<string, OpenCabin>();
/** What a part looks like from its seat, or undefined: nobody flies from it. */
export function cabinOf(d: PartDef): Cabin | undefined {
  if (CAPSULES[d.id]) return CAPSULES[d.id];
  const own = d.kind === "pod" ? d.inside?.seats : undefined; // a pod's own inside
  const deck = d.shape === "flightdeck";
  const nose = d.shape === "shuttlenose" || d.shape === "wedgenose"; // a spaceplane's flight deck: its seats in its file
  const flown = d.shape === "canopy" || deck || nose || d.shape === "cockpit";
  // Every other crew part's seats, each with its eye point: a passenger cabin, a lander, a habitat, a mod's pod.
  const row =
    own || flown || d.crew?.sit ? undefined : (cabSeats(d) ?? rowOf(d));
  const mine = own ?? row;
  const sit = mine?.[0] ?? (deck ? deckOf(d) : d.crew?.sit);
  const open = own
    ? "pod"
    : row
      ? "cab"
      : d.shape === "canopy" || deck || nose
        ? "jet"
        : d.shape === "cockpit"
          ? "cockpit"
          : d.shape === "seat" ||
              d.shape === "raft" ||
              (d.crew?.sit && !d.shape)
            ? "seat"
            : null;
  if (!sit || !open) return undefined;
  let c = made.get(d.id);
  if (!c) {
    const ahead = new THREE.Vector3(...sit.face);
    const down = new THREE.Vector3(...sit.up).negate();
    const turn = new THREE.Matrix4().makeBasis(
      new THREE.Vector3().crossVectors(ahead, down),
      ahead,
      down,
    );
    turn.setPosition(
      new THREE.Vector3(...sit.at).sub(HIPS.clone().applyMatrix4(turn)),
    );
    // In a cockpit the eye is over the edge of the fuselage, so that the nose doesn't hide the way ahead.
    const r = HULL - 0.03;
    // Those who sit beside the pilot, near enough in a row.
    const back = turn.clone().invert();
    const beside = (mine ?? []).flatMap((s) => {
      const p = new THREE.Vector3(...s.at).applyMatrix4(back).sub(HIPS);
      return Math.hypot(p.y, p.z) < 0.3 ? [p.x] : [];
    });
    // A spaceplane's: side by side, each under the windscreen, so whoever sits there sees ahead and down past the nose.
    const abreast = (nose ? (d.crew?.sit?.more ?? []) : []).map(
      (s) => new THREE.Vector3(...s.at).applyMatrix4(back).sub(HIPS).x,
    );
    c = mine
      ? { open, eye: [0, 0.8, -0.46], seats: beside, hullR: () => 0, turn }
      : nose
        ? {
            open,
            eye: [0, 0.8, -HULL - 0.16],
            seats: [0, ...abreast],
            hullR: () => 0,
            // the liner by the shoulder, from the pilot's seat (the small one's nearer); windows from about hip height
            walls: [d.shape === "wedgenose" ? 0.86 : 1.15, 0],
            turn,
          }
        : open === "seat"
          ? { open, eye: [0, 0.82, -0.46], seats: [0], hullR: () => 0, turn }
          : {
              open,
              eye: [0, 0.8, -HULL - 0.16],
              seats: [0],
              hullR: (y) => (y > 0.3 && y < 1.43 ? r : 0),
              // the rim of the hole under a canopy; a flight deck's lining where its roof stands on the hull
              walls: deck
                ? [0.41, 0.4]
                : d.shape === "canopy"
                  ? [0.4, 0.43]
                  : undefined,
              turn,
            };
    made.set(d.id, c);
  }
  return c;
}
/** What of a part is seen from its seat, in the cabin's axes. words: writing on it, which nothing leans on or throws a shadow. */
export function shellMeshes(part: THREE.Object3D, turn: THREE.Matrix4) {
  part.updateWorldMatrix(true, true);
  const back = turn
    .clone()
    .invert()
    .multiply(part.matrixWorld.clone().invert());
  const all: { own: THREE.Mesh; words: boolean }[] = [];
  part.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible || onlyCasts(m)) return;
    const own = m.clone(false);
    own.userData = { shared: true };
    own.matrixAutoUpdate = false;
    own.matrix.multiplyMatrices(back, m.matrixWorld);
    all.push({ own, words: !!m.userData.words });
  });
  return all;
}
