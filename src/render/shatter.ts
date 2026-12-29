import * as THREE from "three/webgpu";
import { onlyCasts } from "./merge";

/** Triangles, at most: a part finer than this would take longer than a frame, and stays whole. */
const MOST = 16_000;

/**
 * A part broken into chunks: its triangles shared out among points strewn through it, each to the nearest. Every chunk has
 * an inside too (the same triangles the other way round, a little further in), so it looks like torn sheet from any side
 * without a material of its own. The chunks hang where the part did; the part itself is left as it was.
 */
export function shatter(
  part: THREE.Object3D,
  n: number,
): THREE.Object3D[] | null {
  const parent = part.parent;
  if (!parent) return null;
  part.updateWorldMatrix(true, true);
  const inv = part.matrixWorld.clone().invert();
  const meshes: { m: THREE.Mesh; to: THREE.Matrix4 }[] = [];
  /** Not to be cut (many in one, of several materials, glass): they go with one chunk as they are. */
  const whole: THREE.Mesh[] = [];
  let triangles = 0;
  const walk = (o: THREE.Object3D) => {
    if (!o.visible || onlyCasts(o)) return;
    const g = o instanceof THREE.Mesh ? o.geometry : null;
    if (o instanceof THREE.Mesh && g?.getAttribute("position")) {
      if (
        (o as THREE.InstancedMesh).isInstancedMesh ||
        (o as THREE.SkinnedMesh).isSkinnedMesh ||
        Array.isArray(o.material) ||
        o.material.transparent
      ) {
        if (!o.children.length) whole.push(o);
        if (Array.isArray(o.material)) o.castShadow = true;
      } else {
        meshes.push({ m: o, to: inv.clone().multiply(o.matrixWorld) });
        triangles += (g.index ?? g.getAttribute("position")).count / 3;
      }
    }
    o.children.forEach(walk);
  };
  walk(part);
  if (!meshes.length || triangles > MOST) return null;

  // Each triangle's middle, in the part's own axes.
  const v = new THREE.Vector3();
  const mids: Float32Array[] = [];
  const box = new THREE.Box3();
  let total = 0;
  for (const { m, to } of meshes) {
    const p = m.geometry.getAttribute("position");
    const ix = m.geometry.index;
    const count = Math.floor((ix ? ix.count : p.count) / 3);
    const mid = new Float32Array(count * 3);
    for (let t = 0; t < count; t++) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (let c = 0; c < 3; c++) {
        const i = ix ? ix.getX(t * 3 + c) : t * 3 + c;
        x += p.getX(i);
        y += p.getY(i);
        z += p.getZ(i);
      }
      v.set(x / 3, y / 3, z / 3).applyMatrix4(to);
      box.expandByPoint(v);
      mid.set([v.x, v.y, v.z], t * 3);
    }
    mids.push(mid);
    total += count;
  }
  if (total < n * 3) return null;
  // The points: middles of triangles picked at random, so that there is always something near.
  const seeds: number[] = [];
  for (let i = 0; i < n; i++) {
    const mid = mids[Math.floor(Math.random() * mids.length)];
    const t = Math.floor((Math.random() * mid.length) / 3) * 3;
    seeds.push(mid[t], mid[t + 1], mid[t + 2]);
  }
  const deep = 0.03 * box.getSize(v).length();
  const chunks = Array.from({ length: n }, () => new THREE.Group());
  meshes.forEach(({ m, to }, q) => {
    const mid = mids[q];
    const lists: number[][] = chunks.map(() => []);
    for (let t = 0; t < mid.length / 3; t++) {
      let best = 0;
      let near = Infinity;
      for (let i = 0; i < n; i++) {
        const d =
          (mid[t * 3] - seeds[i * 3]) ** 2 +
          (mid[t * 3 + 1] - seeds[i * 3 + 1]) ** 2 +
          (mid[t * 3 + 2] - seeds[i * 3 + 2]) ** 2;
        if (d < near) {
          near = d;
          best = i;
        }
      }
      lists[best].push(t);
    }
    const size = v.setFromMatrixScale(to).x || 1;
    lists.forEach((list, i) => {
      if (!list.length) return;
      const x = new THREE.Mesh(cut(m.geometry, list, deep / size), m.material);
      x.castShadow = true;
      x.receiveShadow = m.receiveShadow;
      x.layers.mask = m.layers.mask;
      to.decompose(x.position, x.quaternion, x.scale);
      chunks[i].add(x);
    });
  });
  const out = chunks.filter((c) => c.children.length);
  for (const m of whole) {
    inv
      .clone()
      .multiply(m.matrixWorld)
      .decompose(m.position, m.quaternion, m.scale);
    out[Math.floor(Math.random() * out.length)].add(m);
  }
  for (const c of out) {
    c.position.copy(part.position);
    c.quaternion.copy(part.quaternion);
    c.scale.copy(part.scale);
    parent.add(c);
  }
  return out;
}

/** Some triangles of a geometry, with every attribute it has (the shader stays the same one), and their insides. */
function cut(g: THREE.BufferGeometry, list: number[], deep: number) {
  const ix = g.index;
  const from: number[] = [];
  const at = new Map<number, number>();
  const index: number[] = [];
  for (const t of list) {
    for (let c = 0; c < 3; c++) {
      const i = ix ? ix.getX(t * 3 + c) : t * 3 + c;
      let k = at.get(i);
      if (k === undefined) {
        k = from.length;
        at.set(i, k);
        from.push(i);
      }
      index.push(k);
    }
  }
  const n = from.length;
  const outer = index.length;
  for (let i = 0; i < outer; i += 3)
    index.push(index[i] + n, index[i + 2] + n, index[i + 1] + n);
  const out = new THREE.BufferGeometry();
  const normal = g.getAttribute("normal");
  for (const [name, a] of Object.entries(g.attributes)) {
    const w = a.itemSize;
    const src = a as THREE.BufferAttribute;
    const Kind = src.array.constructor as new (n: number) => THREE.TypedArray;
    const b = new THREE.BufferAttribute(new Kind(n * 2 * w), w, src.normalized);
    for (let k = 0; k < n * 2; k++) {
      const i = from[k % n];
      const inside = k >= n;
      for (let c = 0; c < w; c++) {
        let x = src.getComponent(i, c);
        if (inside && name === "normal") x = -x;
        else if (inside && name === "position" && normal)
          x -= normal.getComponent(i, c) * deep;
        b.setComponent(k, c, x);
      }
    }
    out.setAttribute(name, b);
  }
  out.setIndex(index);
  return out;
}
