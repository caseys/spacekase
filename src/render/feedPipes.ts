import * as THREE from "three/webgpu";
import { partDef } from "../vessel/catalog";
import type { CPart, Compiled } from "../vessel/craft";
import { THICK, collar, hoseMaterial } from "./hoseLine";

const R = THICK;
/** Below the top of the lower of the two, m. */
const DOWN = 0.35;
/** How much higher it meets the one it gives to, m. */
const RISE = 0.8;

/**
 * Our hose from each piece that gives its propellant to another (a side decoupler that lets it through, vessel/feed.ts; a stack one gets none) to
 * that one, laid by itself: where KSP has a fuel duct, ships here have this. Between the two nearest tanks, near the top.
 */
function feedPipes(c: Compiled, into: THREE.Group[]) {
  // Tanks that stand upright: one lying or leaning gets no pipe.
  const tanks = (seg: number) =>
    c.parts.filter(
      (p) => p.seg === seg && partDef(p.def).prop > 0 && !p.pitch && !p.roll,
    );
  c.segments.forEach((s, seg) => {
    if (
      s.feeds === undefined ||
      !s.push ||
      !tanks(seg).length ||
      !tanks(s.feeds).length
    )
      return;
    // From the top tank of the one that gives, at its top, to the tank of the other at that height (or the nearest).
    const top = (x: CPart) => x.pos[1] + partDef(x.def).h;
    const a = tanks(seg).reduce((m, x) => (top(x) > top(m) ? x : m));
    const da = partDef(a.def);
    const y = top(a) - DOWN;
    const off = (x: CPart) =>
      Math.max(0, x.pos[1] - y, y - top(x)) +
      Math.hypot(x.pos[0] - a.pos[0], x.pos[2] - a.pos[2]);
    const b = tanks(s.feeds).reduce((m, x) => (off(x) < off(m) ? x : m));
    const db = partDef(b.def);
    if (
      Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) - da.rTop - db.rTop >
      6
    )
      return;
    // Along the outside, as KSP's ducts run: from the side of the one that gives, up and over onto the other.
    const toB = Math.atan2(b.pos[2] - a.pos[2], b.pos[0] - a.pos[0]);
    const side = toB + 0.9;
    const from = new THREE.Vector3(
      a.pos[0] + Math.cos(side) * (da.rTop + R * 0.5),
      y,
      a.pos[2] + Math.sin(side) * (da.rTop + R * 0.5),
    );
    const back = toB + Math.PI - 0.9;
    const to = new THREE.Vector3(
      b.pos[0] + Math.cos(back) * (db.rTop + R * 0.5),
      Math.max(b.pos[1] + 0.1, Math.min(y + RISE, top(b) - 0.1)),
      b.pos[2] + Math.sin(back) * (db.rTop + R * 0.5),
    );
    const mid = from.clone().lerp(to, 0.5);
    const away = new THREE.Vector3(
      mid.x - a.pos[0],
      0,
      mid.z - a.pos[2],
    ).setLength(0.25);
    if (from.distanceTo(to) < 0.05) return;
    // Made about where it starts, so that it tumbles about itself when the ship breaks up.
    const bend = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(),
      mid.add(away).sub(from),
      to.clone().sub(from),
    );
    const mesh = new THREE.Mesh(
      new THREE.TubeGeometry(bend, 16, R, 8),
      hoseMaterial(),
    );
    mesh.add(
      collar(bend.getPoint(0), bend.getTangent(0)),
      collar(bend.getPoint(1), bend.getTangent(1)),
    );
    mesh.position.copy(from);
    mesh.castShadow = true;
    into[seg].add(mesh);
  });
}

/** A group for each piece of a ship, with the pipes from those that feed others. */
export function pieceGroups(c: Compiled): THREE.Group[] {
  const all = c.segments.map(() => new THREE.Group());
  feedPipes(c, all);
  return all;
}
