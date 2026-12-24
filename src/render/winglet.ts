import * as THREE from "three/webgpu";
import { END_CANT, type PartDef } from "../vessel/catalog";

// What a wing's tip turns up into, in a short bend: a blended winglet (PartDef fin.winglet), as airliners have, narrower and swept
// back as it goes up, or the bend that a tailplane's upright fin stands on (fin.ends).

/** Degrees a winglet leans out from upright. */
const CANT = 15;
/** Points round its airfoil, and along it. */
const ROUND = 12;
const ALONG = 16;
/** How round a tailplane's bend up into its fin is, as a share of the fin's height. */
const END_BEND = 0.22;

/** One section of it: where its middle line is (x out, z), the way across it, its leading edge (y), chord and how thick for that. */
interface Section {
  x: number;
  z: number;
  nx: number;
  nz: number;
  lead: number;
  chord: number;
  thick: number;
}
/** Skin over its sections, shut at the last. */
function skin(sections: Section[], up: number) {
  const half = (u: number) =>
    0.4 *
    (0.2969 * Math.sqrt(u) -
      0.126 * u -
      0.3516 * u * u +
      0.2843 * u ** 3 -
      0.1015 * u ** 4);
  const pos: number[] = [];
  const uv: number[] = []; // plates as big as on the wing (partmesh.ts foil)
  let out = sections[0].x;
  const idx: number[] = [];
  const ring = 2 * ROUND;
  for (const [i, s] of sections.entries()) {
    const was = sections[Math.max(0, i - 1)];
    out += Math.hypot(s.x - was.x, s.z - was.z);
    for (let j = 0; j < ring; j++) {
      const top = j < ROUND;
      const k = top ? j : ring - 1 - j;
      const u = (1 - Math.cos((Math.PI * k) / (ROUND - 1))) / 2;
      const w = (top ? 1 : -1) * half(u) * s.chord * s.thick;
      pos.push(s.x + w * s.nx, s.lead - u * s.chord, up * (s.z + w * s.nz));
      uv.push((s.lead - u * s.chord) / 3.8, out / 2);
    }
  }
  // (toward +Z it is the mirror image, its faces the other way round)
  const tri = (a: number, b: number, c: number) =>
    up > 0 ? idx.push(a, b, c) : idx.push(a, c, b);
  const last = (sections.length - 1) * ring;
  for (let a0 = 0; a0 < last; a0 += ring)
    for (let j = 0; j < ring; j++) {
      const a = a0 + j;
      const b = a0 + ((j + 1) % ring);
      tri(a, a + ring, b);
      tri(b, a + ring, b + ring);
    }
  const c = pos.length / 3;
  const mid = [0, 0, 0];
  for (let j = 0; j < ring; j++)
    for (let k = 0; k < 3; k++) mid[k] += pos[(last + j) * 3 + k] / ring;
  pos.push(...mid);
  uv.push(mid[1] / 3.8, out / 2);
  for (let j = 0; j < ring; j++) tri(last + j, c, last + ((j + 1) % ring));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
/** Along a bend of radius r from the tip (x0), by `turn` rad in all, then straight on: where it is l from the tip. */
const along = (x0: number, r: number, turn: number, l: number) => {
  const a = Math.min(turn, l / r);
  const k = Math.max(0, l - r * turn);
  return {
    x: x0 + r * Math.sin(a) + k * Math.cos(turn),
    z: -r * (1 - Math.cos(a)) - k * Math.sin(turn),
    nx: Math.sin(a),
    nz: Math.cos(a),
  };
};
const meshOf = (geo: THREE.BufferGeometry, mat: THREE.Material, d: PartDef) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.x = -d.srfR;
  m.castShadow = m.receiveShadow = true;
  return m;
};

/** up: 1 toward the wing's -Z, -1 toward its +Z (upOf). */
export function addWinglet(
  g: THREE.Object3D,
  d: PartDef,
  mat: THREE.Material,
  up: number,
) {
  const f = d.fin;
  if (!f?.winglet || f.shape !== "plate") return;
  const H = f.winglet * f.span;
  const r = 0.45 * H;
  const turn = ((90 - CANT) * Math.PI) / 180;
  const whole =
    r * turn + Math.max(0, (H - r * (1 - Math.cos(turn))) / Math.sin(turn));
  const out: Section[] = [];
  for (let i = 0; i <= ALONG; i++) {
    // closer together toward its end, which is round
    const s = Math.sin(((i / ALONG) * Math.PI) / 2);
    const p = along(f.span, r, turn, s * whole);
    const v = Math.min(1, -p.z / H);
    const t = Math.max(0, (s - 0.86) / 0.14);
    const round = 1 - Math.sqrt(Math.max(0, 1 - t * t));
    const lead = d.h - f.sweep - f.tip * (0.78 * v + 0.22 * round);
    const back = d.h - f.sweep - f.tip * (1 + 0.16 * v - 0.02 * round);
    out.push({
      ...p,
      lead,
      chord: lead - back,
      thick: (1 - 0.2 * Math.min(1, 3 * v)) * Math.max(0.12, 1 - round),
    });
  }
  g.add(meshOf(skin(out, up), mat, d));
}
/** The bend from a tailplane's tip up into its fin; and where that fin's root is: its trailing edge, and how it is turned to have its span along +X. */
export function addBend(
  g: THREE.Object3D,
  d: PartDef,
  mat: THREE.Material,
  up: number,
) {
  const f = d.fin!;
  const e = f.ends!;
  const r = END_BEND * e.reach;
  const turn = ((90 - END_CANT) * Math.PI) / 180;
  const long = r * turn;
  const slope = e.sweep / e.reach;
  const lead = (l: number) => d.h - f.sweep - (slope * l * l) / (2 * long); // (it comes to the fin's sweep little by little)
  const out: Section[] = [];
  for (let i = 0; i <= 10; i++) {
    const l = (i / 10) * long;
    out.push({
      ...along(f.span, r, turn, l),
      lead: lead(l),
      chord: f.tip,
      thick: 1,
    });
  }
  g.add(meshOf(skin(out, up), mat, d));
  const p = along(f.span, r, turn, long);
  return {
    at: [p.x - d.srfR, lead(long) - f.tip, up * p.z] as const,
    turn: up * turn,
  };
}

/** Which of a wing's sides is up where it was put: 1 its -Z, -1 its +Z (a wing's -Z is its top only on one side of the ship). */
export function upOf(way?: { rot: number; pitch?: number; roll?: number }) {
  if (!way) return 1;
  // (a ship that lies, as planes are built here: its belly is +Z)
  const top = new THREE.Vector3(0, 0, -1).applyEuler(
    new THREE.Euler(way.pitch ?? 0, way.rot, way.roll ?? 0, "YXZ"),
  );
  return top.z <= 1e-6 ? 1 : -1;
}
