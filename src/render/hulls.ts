import * as THREE from "three/webgpu";
import { modulePose, moduleStates } from "../modules";
import type { FlightSave } from "../sim/protocol";
import type { Hull } from "../sim/hull";
import type { Vec3 } from "../sim/vec";
import { partDef } from "../vessel/catalog";
import { jointsOf, linksOf } from "../vessel/pose";
import { orient, type CPart, type Compiled } from "../vessel/craft";
import { freeObjects } from "./free";
import {
  clipOfPiece,
  foldWheel,
  onModels,
  poseModel,
  restWheel,
} from "./models";
import { buildFairing, buildPart, buildShroud } from "./partmesh";

/**
 * What of a ship is solid: the meshes it is drawn with, as posed, each separate piece as
 * the convex hull of its outermost points.
 */
export type Look = Pick<FlightSave, "stageIdx" | "mods" | "flats" | "broken">;

/** Directions in which the outermost points are kept: round in twelve at three heights, and straight up and down. */
const DIRS: Vec3[] = [
  [0, 1, 0],
  [0, -1, 0],
];
for (const e of [-35, 0, 35]) {
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 2 * Math.PI;
    const b = (e * Math.PI) / 180;
    DIRS.push([
      Math.cos(b) * Math.cos(a),
      Math.sin(b),
      Math.cos(b) * Math.sin(a),
    ]);
  }
}
/** m: a piece no bigger than this is too small to matter; and pieces one part may have. */
const SMALL = 0.15;
const MOST = 8;
/** And one with a chain of joints, whose pieces move apart. */
const MOST_LINKED = 24;
/** A piece, and the joint in its part that it goes with. */
interface Piece {
  pts: Vec3[];
  link?: number;
}

function outermost(pts: Vec3[]): Vec3[] {
  const keep = new Set<Vec3>();
  for (const d of DIRS) {
    let best = pts[0];
    let far = -Infinity;
    for (const p of pts) {
      const x = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
      if (x > far + 1e-4) {
        far = x;
        best = p;
      }
    }
    keep.add(best);
  }
  return [...keep];
}
const reaches = (pts: Vec3[]) =>
  DIRS.map((d) =>
    pts.reduce(
      (m, p) => Math.max(m, p[0] * d[0] + p[1] * d[1] + p[2] * d[2]),
      -Infinity,
    ),
  );

/** The separate pieces of one mesh: points joined by triangles, or at the same place. */
function pieces(mesh: THREE.Mesh, to: THREE.Matrix4): Vec3[][] {
  const at = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex();
  if (!at) return [];
  const root: number[] = [];
  const same = new Map<string, number>();
  const v = new THREE.Vector3();
  const pts: Vec3[] = [];
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const join = (a: number, b: number) => {
    root[find(a)] = find(b);
  };
  for (let i = 0; i < at.count; i++) {
    v.fromBufferAttribute(at, i).applyMatrix4(to);
    pts.push([v.x, v.y, v.z]);
    root.push(i);
    const key = `${Math.round(v.x * 200)} ${Math.round(v.y * 200)} ${Math.round(v.z * 200)}`;
    const was = same.get(key);
    if (was === undefined) same.set(key, i);
    else join(i, was);
  }
  const n = index ? index.count : at.count;
  const tri = (k: number) => (index ? index.getX(k) : k);
  for (let k = 0; k + 2 < n; k += 3) {
    join(tri(k), tri(k + 1));
    join(tri(k), tri(k + 2));
  }
  const by = new Map<number, Vec3[]>();
  pts.forEach((p, i) => {
    const r = find(i);
    const l = by.get(r);
    if (l) l.push(p);
    else by.set(r, [p]);
  });
  return [...by.values()];
}

/** The pieces of a built object, in its own axes: the biggest, and none that another holds. */
function hullsIn(
  g: THREE.Object3D,
  /** The joint in the part that moves the piece of this name. */
  linkOf?: (name: string) => number | undefined,
): Piece[] {
  g.updateMatrixWorld(true);
  const all: (Piece & { size: number })[] = [];
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !o.visible) return;
    for (let p: THREE.Object3D | null = o; p && p !== g; p = p.parent)
      if (!p.visible || p.userData.soft) return; // soft: what gives way (a grabber's open fingers)
    if ([m.material].flat().some((x) => x.blending === THREE.AdditiveBlending))
      return; // a glow
    let link: number | undefined;
    if (linkOf)
      for (let p: THREE.Object3D | null = o; p && p !== g; p = p.parent)
        if ((link = linkOf(p.name)) !== undefined) break;
    for (const pts of pieces(m, m.matrixWorld)) {
      const box = new THREE.Box3();
      const v = new THREE.Vector3();
      for (const p of pts) box.expandByPoint(v.set(...p));
      box.getSize(v);
      if (pts.length >= 3 && Math.max(v.x, v.y, v.z) > SMALL)
        all.push({ pts: outermost(pts), link, size: v.length() });
    }
  });
  all.sort((a, b) => b.size - a.size);
  const out: Piece[] = [];
  const held: { r: number[]; link?: number }[] = [];
  for (const { pts, link } of all) {
    if (out.length >= (linkOf ? MOST_LINKED : MOST)) break;
    const r = reaches(pts);
    if (
      held.some((h) => h.link === link && r.every((x, i) => x <= h.r[i] + 0.03))
    )
      continue;
    out.push(link === undefined ? { pts } : { pts, link });
    held.push({ r, link });
  }
  return out;
}
/** Of a whole ship's pieces, those that show: one wholly inside another can't be touched first. */
function shown(all: Hull[]): Hull[] {
  const sized = all
    .map((h) => ({ h, r: reaches(h.pts) }))
    .sort((a, b) => volume(b.r) - volume(a.r));
  const out: typeof sized = [];
  for (const x of sized)
    if (!out.some((o) => x.r.every((v, i) => v <= o.r[i] + 0.03))) out.push(x);
  return out.map((x) => x.h);
}
const volume = (r: number[]) => r.reduce((a, b) => a + b, 0);

const cache = new Map<string, Piece[]>();
onModels(() => cache.clear()); // a model has come: what stood in for it is gone
/** How often the pieces have had to be made anew. */
export let shapesMade = 0;
onModels(() => {
  shapesMade++;
});

function partHulls(p: CPart, i: number, s: Look): Piece[] {
  const d = partDef(p.def);
  // (With a chain of joints in it, as it was built: its pieces are moved after them.)
  const links = linksOf(p).filter((l) => l.clip);
  const was = s.mods?.[i];
  const mods =
    was && links.length ? moduleStates(d, { ...was, behave: {} }) : was;
  const pose = mods ? modulePose(d, mods) : null;
  const flat = !!s.flats?.includes(i);
  const folded = !!d.tire && !!s.broken?.includes(i);
  const key = `${p.def} ${
    pose
      ? Object.entries(pose)
          .map(([k, v]) => `${k}${v.toFixed(1)}`)
          .join()
      : ""
  } ${d.tire ? `${p.rot.toFixed(2)} ${p.pitch.toFixed(2)} ${p.roll.toFixed(2)} ${flat} ${folded && p.pos[0] < 0} ${folded}` : ""}`;
  let hulls = cache.get(key);
  if (!hulls) {
    const g = buildPart(d);
    if (pose) poseModel(g, pose);
    restWheel(g, p, 0, flat);
    if (folded) foldWheel(g, p);
    const by = links.length ? clipOfPiece(d.id) : null;
    cache.set(
      key,
      (hulls = hullsIn(
        g,
        by
          ? (name) => {
              const k = linksOf(p).findIndex(
                (l) => l.clip && l.clip === by.get(name),
              );
              return k < 0 ? undefined : k;
            }
          : undefined,
      )),
    );
    freeObjects(g);
  }
  return hulls;
}
/** The solid pieces of a ship as it was built, whatever its joints have done since (pose.ts, poseHulls), craft space. Parts gone with a stage or torn off are left to whoever asks (by part). */
export function hullsOf(c: Compiled, s: Look): Hull[] {
  const out: Hull[] = [];
  c.parts.forEach((now, i) => {
    const p = { ...now, ...c.rest?.parts[i] };
    for (const { pts, link } of partHulls(p, i, s)) {
      out.push({
        part: i,
        ...(link === undefined ? {} : { link }),
        pts: pts.map((q): Vec3 => {
          const w = orient(p, q);
          return [p.pos[0] + w[0], p.pos[1] + w[1], p.pos[2] + w[2]];
        }),
      });
    }
  });
  for (const f of [
    ...c.fairings.map((f) => ({ seg: f.seg, build: () => buildFairing(f) })),
    ...c.shrouds.map((f) => ({ seg: f.seg, build: () => buildShroud(f) })),
  ]) {
    const away = c.segments[f.seg].detach;
    if (away >= 0 && away < s.stageIdx) continue;
    const g = f.build();
    for (const { pts } of hullsIn(g)) out.push({ part: -1, pts });
    freeObjects(g);
  }
  return jointsOf(c).length ? out : shown(out); // (what a joint has folded away comes out)
}
