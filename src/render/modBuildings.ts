import * as THREE from "three/webgpu";
import { buildingOf, isMod, type BuildingKind } from "../terrain/base";
import { ghostMat } from "./buildings";
import { loadFile } from "./models";
import { bend } from "./runway";
import { shiny } from "./shine";

/** The models of the buildings that mods bring. They are fetched when first shown, and shared by all that stand. */
const made = new Map<BuildingKind, Promise<THREE.Object3D | null>>();
const there = new Map<BuildingKind, THREE.Object3D>();
function fetched(kind: BuildingKind) {
  let m = made.get(kind);
  if (!m) {
    const { model, mod, at } = buildingOf(kind);
    m = !model
      ? Promise.resolve(null)
      : loadFile(mod, model).then(
          ({ scene }) => {
            scene.traverse((o) => {
              if (!(o instanceof THREE.Mesh)) return;
              [o.material].flat().forEach(shiny);
              o.castShadow = o.receiveShadow = true;
            });
            scene.position.set(...at!);
            const m = new THREE.Group().add(scene);
            there.set(kind, m);
            return m;
          },
          (e) => {
            console.warn(`The model of ${kind} failed to load.`, e);
            return null;
          },
        );
    made.set(kind, m);
  }
  return m;
}
/** It stands there empty until its model has come. */
export function modBuilding(kind: BuildingKind, ghost = false): THREE.Group {
  const g = new THREE.Group();
  const put = (m: THREE.Object3D) => {
    const o = m.clone();
    if (ghost)
      o.traverse((x) => {
        if (!(x instanceof THREE.Mesh)) return;
        x.material = ghostMat;
        x.castShadow = x.receiveShadow = false;
        x.layers.mask = g.layers.mask;
      });
    g.add(o);
  };
  const m = there.get(kind);
  if (m) put(m);
  else void fetched(kind).then((m) => m && put(m));
  return g;
}
/** m: a runway is cut across this often, to follow the ground. */
const PIECE = 40;
type Vertex = number[];
/** The same triangles, none of them reaching over a multiple of PIECE along x. */
function cutUp(from: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = from.index ? from.toNonIndexed() : from;
  const names = Object.keys(g.attributes);
  const sizes = names.map((n) => g.attributes[n].itemSize);
  const all = names.map((n) => g.attributes[n]);
  const first = names.indexOf("position");
  const at = sizes.slice(0, first).reduce((a, b) => a + b, 0);
  const out: number[] = [];
  /** What of a polygon is on one side of x = edge. */
  const part = (poly: Vertex[], edge: number, side: 1 | -1) =>
    poly.flatMap((p, i) => {
      const q = poly[(i + 1) % poly.length];
      const [a, b] = [(p[at] - edge) * side, (q[at] - edge) * side];
      const cut =
        a * b < 0 ? [p.map((v, k) => v + ((q[k] - v) * a) / (a - b))] : [];
      return a >= 0 ? [p, ...cut] : cut;
    });
  for (let t = 0; t < g.attributes.position.count; t += 3) {
    const tri = [0, 1, 2].map((v): Vertex =>
      all.flatMap((a, k) =>
        Array.from({ length: sizes[k] }, (_, c) => a.getComponent(t + v, c)),
      ),
    );
    const xs = tri.map((v) => v[at]);
    const end = Math.max(...xs);
    for (let x = Math.floor(Math.min(...xs) / PIECE) * PIECE; ; x += PIECE) {
      const poly = part(part(tri, x, 1), x + PIECE, -1);
      for (let i = 2; i < poly.length; i++)
        out.push(...poly[0], ...poly[i - 1], ...poly[i]);
      if (x + PIECE >= end) break;
    }
  }
  const wide = sizes.reduce((a, b) => a + b, 0);
  const n = out.length / wide;
  const cut = new THREE.BufferGeometry();
  let skip = 0;
  names.forEach((name, k) => {
    const to = new Float32Array(n * sizes[k]);
    for (let i = 0; i < n; i++)
      for (let c = 0; c < sizes[k]; c++)
        to[i * sizes[k] + c] = out[i * wide + skip + c];
    skip += sizes[k];
    cut.setAttribute(name, new THREE.BufferAttribute(to, sizes[k]));
  });
  return cut;
}
const paved = new Map<string, THREE.Mesh[]>();
/** A runway from a mod, along x, bent as the ground of a world of radius R is. Empty until its model has come. */
export function modRunway(
  kind: BuildingKind,
  R: number,
  ghost = false,
): THREE.Group {
  const g = new THREE.Group();
  const put = (m: THREE.Object3D) => {
    const key = `${kind} ${R}`;
    let made = paved.get(key);
    if (!made) {
      made = [];
      const turn = new THREE.Matrix4().makeRotationY(
        buildingOf(kind).runway?.across ? Math.PI / 2 : 0,
      );
      m.updateMatrixWorld(true);
      m.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const own = (o.geometry as THREE.BufferGeometry)
          .clone()
          .applyMatrix4(turn.clone().multiply(o.matrixWorld));
        const x = new THREE.Mesh(bend(cutUp(own), R), o.material);
        x.receiveShadow = true;
        made!.push(x);
      });
      paved.set(key, made);
    }
    for (const x of made) {
      const o = x.clone();
      if (ghost) o.material = ghostMat;
      g.add(o);
    }
  };
  const m = there.get(kind);
  if (m) put(m);
  else void fetched(kind).then((m) => m && put(m));
  return g;
}
/** For a picture of it: from then on modBuilding has its model at once. */
export const haveBuilding = async (kind: BuildingKind) => {
  if (isMod(kind)) await fetched(kind);
};
