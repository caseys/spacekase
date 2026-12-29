/** What the insides of station modules are made with: a color each, gathered into few meshes, and shapes on a wall. */
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { counted } from "./merge";

export const TAU = Math.PI * 2;
export type V = [number, number, number];
export type Geo = THREE.BufferGeometry;
export const C = {
  wall: 0xcfccc2,
  pad: 0xe6e2d6,
  trim: 0x8c9199,
  dark: 0x343a44,
  node: 0xbcccd6,
  rail: 0x3f93c9,
  locker: 0xb4a88c,
  bag: 0x2f5d84,
  bag2: 0x8a4f3a,
  green: 0x4f8a57,
  lamp: 0xfff1d8,
  screen: 0x37c6d8,
  led: 0x6dff9a,
};

/** How much of a lamp's highlight a color gives back: glossy 1, satin half, the rest none. */
const SHINE: Record<number, number> = {
  [C.rail]: 1,
  [C.trim]: 1,
  [C.locker]: 0.5,
};

/** Geometries gathered by color, to be drawn as one; `shiny` ones also carry each color's shine. */
export class Bag {
  private readonly list: Geo[] = [];
  constructor(private readonly shiny = false) {}
  add(color: number, ...geos: Geo[]) {
    const c = new THREE.Color(color);
    for (const from of geos) {
      const g = from.index ? from.clone() : counted(from);
      const n = g.getAttribute("position").count;
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(a, 3));
      if (this.shiny) {
        const shine = new Float32Array(n).fill(SHINE[color] ?? 0);
        g.setAttribute("shine", new THREE.BufferAttribute(shine, 1));
      }
      g.deleteAttribute("uv");
      this.list.push(g);
    }
  }
  shape(): Geo {
    const g = mergeGeometries(this.list);
    for (const x of this.list) x.dispose();
    return g;
  }
  mesh(mat: THREE.Material) {
    return new THREE.Mesh(this.shape(), mat);
  }
}

/** A box standing off the wall at angle a: deep toward the axis, h up, w across, its middle at radius r. */
export const onWall = (
  r: number,
  a: number,
  y: number,
  deep: number,
  h: number,
  w: number,
) => new THREE.BoxGeometry(deep, h, w).translate(r, y, 0).rotateY(a);
export const rod = (a: V, b: V, r: number) => {
  const from = new THREE.Vector3(...a);
  const d = new THREE.Vector3(...b).sub(from);
  const g = new THREE.CylinderGeometry(r, r, d.length(), 10);
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      d.normalize(),
    ),
  );
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
};
export const polar = (r: number, a: number, y: number): V => [
  r * Math.cos(a),
  y,
  -r * Math.sin(a),
];
/** A square-edged bar from a to b, `wide` across and `deep` toward the room's axis: its faces stay flat. */
export const beam = (a: V, b: V, wide: number, deep: number) => {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const along = to.clone().sub(from);
  const mid = from.add(to).multiplyScalar(0.5);
  const up = along.clone().normalize();
  const out = new THREE.Vector3(mid.x, 0, mid.z).normalize();
  out.addScaledVector(up, -out.dot(up)).normalize();
  return new THREE.BoxGeometry(wide, along.length() + wide * 0.6, deep)
    .applyMatrix4(
      new THREE.Matrix4().makeBasis(
        new THREE.Vector3().crossVectors(up, out),
        up,
        out,
      ),
    )
    .translate(mid.x, mid.y, mid.z);
};
