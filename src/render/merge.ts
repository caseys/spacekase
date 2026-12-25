import * as THREE from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { freeObjects } from "./free";

/** A mesh that is nobody's business on its own: not named, so that nothing looks it up to move it. */
const still = (o: THREE.Object3D, named: boolean): o is THREE.Mesh => {
  const m = o as THREE.Mesh;
  return (
    m.isMesh &&
    !(m as unknown as THREE.InstancedMesh).isInstancedMesh &&
    !(m as unknown as THREE.SkinnedMesh).isSkinnedMesh &&
    !m.children.length &&
    !Object.keys(m.geometry.morphAttributes).length &&
    (named || (!m.name && m.visible))
  );
};
/** And of one material. */
const plain = (
  o: THREE.Object3D,
  named: boolean,
): o is THREE.Mesh<THREE.BufferGeometry, THREE.Material> =>
  still(o, named) && !Array.isArray(o.material);
/** With an index, if it has none, so that it goes with those that have one: those keep the points their triangles share. */
export function counted(g: THREE.BufferGeometry) {
  if (!g.index)
    g.setIndex(
      Array.from({ length: g.attributes.position.count }, (_, i) => i),
    );
  return g;
}
/** three.js's box with rounded edges, its triangles sharing their points again: it has over three times as many. */
export function roundBox(
  w: number,
  h: number,
  d: number,
  segments: number,
  radius: number,
) {
  const n = 2 * segments + 1;
  const from = new RoundedBoxGeometry(w, h, d, segments, radius);
  const g = new THREE.BoxGeometry(1, 1, 1, n, n, n); // (the one it makes its own from)
  g.index!.array.forEach((to, i) => {
    for (const k of ["position", "normal", "uv"]) {
      const { array, itemSize } = g.attributes[k];
      const a = from.attributes[k].array;
      for (let c = 0; c < itemSize; c++)
        array[to * itemSize + c] = a[i * itemSize + c];
    }
  });
  g.clearGroups();
  return g;
}
/** Where a mesh is in its group. */
const placeOf = (m: THREE.Object3D) => {
  if (m.matrixAutoUpdate) m.updateMatrix();
  return m.matrix;
};
/** One of several materials of a piece in a model file: the loader names it, and it lies just where the piece does. */
const ofPiece = (o: THREE.Object3D) =>
  /^mesh_\d+(_\d+)?$/.test(o.name) && placeOf(o).equals(HERE);
const HERE = new THREE.Matrix4();
/** Meshes of one material as one, in `to`'s axes; null if their shapes don't go together. */
function joined(
  list: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[],
  matrix: (m: THREE.Mesh) => THREE.Matrix4,
) {
  const mixed = list.some((m) => m.geometry.index);
  const keep = Object.keys(list[0].geometry.attributes).filter((k) =>
    list.every((m) => m.geometry.attributes[k]),
  );
  const all = list.map((m) => {
    const g = m.geometry.clone();
    if (mixed) counted(g);
    for (const k of Object.keys(g.attributes))
      if (!keep.includes(k)) g.deleteAttribute(k);
    g.clearGroups();
    return g.applyMatrix4(matrix(m));
  });
  const made = mergeGeometries(all);
  for (const g of all) g.dispose();
  if (!made) return null;
  const out = new THREE.Mesh(made, list[0].material);
  out.castShadow = list[0].castShadow;
  out.receiveShadow = list[0].receiveShadow;
  out.layers.mask = list[0].layers.mask;
  out.renderOrder = list[0].renderOrder;
  return out;
}
const like = (m: THREE.Mesh<THREE.BufferGeometry, THREE.Material>) =>
  [
    m.material.uuid,
    m.castShadow,
    m.receiveShadow,
    m.layers.mask,
    m.renderOrder,
  ].join();
function sorted(all: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
  const by = new Map<string, typeof all>();
  for (const m of all) {
    const k = like(m);
    by.set(k, [...(by.get(k) ?? []), m]);
  }
  return [...by.values()].filter((l) => l.length > 1);
}
/** Put together what lies side by side in each group; whatever moves as a group still does. */
export function mergeStill(root: THREE.Object3D) {
  const groups: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.children.length > 2) groups.push(o);
  });
  for (const g of groups) {
    for (const l of sorted(g.children.filter((o) => plain(o, false)))) {
      if (l.length < 3) continue;
      const one = joined(l, placeOf);
      if (one) {
        g.remove(...l);
        g.add(one);
      }
    }
  }
}
/** Draw those of these that stand side by side in a thing as one for each material. What was put together, and is no longer in it. */
export function mergeSome(root: THREE.Object3D, some: THREE.Object3D[]) {
  const gone: THREE.Object3D[] = [];
  for (const l of sorted(
    some.filter((o) => o.parent === root).filter((o) => plain(o, true)),
  )) {
    const one = joined(l, placeOf);
    if (!one) continue;
    root.remove(...l);
    root.add(one);
    gone.push(...l);
  }
  return gone;
}
/** All of a thing that will only ever stand there, hidden pieces left out. */
export function mergeAll(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const back = root.matrixWorld.clone().invert();
  const all: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[] = [];
  root.traverseVisible((o) => {
    if (plain(o, true)) all.push(o);
  });
  for (const l of sorted(all)) {
    const one = joined(l, (m) => back.clone().multiply(m.matrixWorld));
    if (one) {
      for (const m of l) m.removeFromParent();
      root.add(one);
    }
  }
}

/** What a shape keeps for each of its points, and how. */
const shapeKind = (g: THREE.BufferGeometry) =>
  Object.keys(g.attributes)
    .sort()
    .map((k) => {
      const a = g.attributes[k];
      return `${k}:${a.itemSize}:${a.normalized}:${a.array.constructor.name}`;
    })
    .join();
/** Its points and normals are plain numbers, which can be moved to another place: a model file may keep them packed. */
const loose = (g: THREE.BufferGeometry) =>
  [g.attributes.position, g.attributes.normal].every(
    (a) =>
      !a ||
      (a.array instanceof Float32Array &&
        !a.normalized &&
        !(a as unknown as THREE.InterleavedBufferAttribute)
          .isInterleavedBufferAttribute),
  );
type One = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
/** How often a shape's points have been written: another number, other points. */
const written = (g: THREE.BufferGeometry) =>
  (g.attributes.position as THREE.BufferAttribute).version;
/** A mesh whose drawing `drawAsOne` took over: its own look, and what it was when it was put in. */
interface Taken {
  look: THREE.Material;
  shape: THREE.BufferGeometry;
  points: number;
  at: THREE.Matrix4;
}
/** What `drawAsOne` made of a thing, of what, and who it left alone. */
const asOne = new WeakMap<
  THREE.Object3D,
  {
    made: THREE.Mesh[];
    of: Map<One, Taken>;
    alone: (o: THREE.Object3D) => boolean;
  }
>();
const unseen = new Map<THREE.Side, THREE.Material>();
/** A material nothing is drawn with, which a ray still meets from the same sides. */
function unseenFor(side: THREE.Side) {
  let m = unseen.get(side);
  if (!m) {
    m = new THREE.MeshBasicNodeMaterial({ side });
    m.visible = false;
    unseen.set(side, m);
  }
  return m;
}
/** Something in it does its work as it is drawn (a raft rocks, a leg feels for the ground): not drawn, it would stop. */
function atWork(o: THREE.Object3D) {
  let found = false;
  o.traverse((x) => (found ||= Object.hasOwn(x, "onBeforeRender")));
  return found;
}
/**
 * Draw as one, for each material, all of a ship that lies still: every part costs a draw for each of its materials and
 * one for its shadow, and a ship has hundreds. The meshes stay where they are, for a ray or a look-up to find, with a
 * material that is not drawn. Left as it is: what has a name or hangs under something named (it may move), what
 * `alone` says is moved by itself, what is hidden, seen through or mirrored, and any group with a piece that does work
 * as it is drawn. `apart` undoes it, and whoever copies a piece calls that first; `keptAsOne` puts right what was
 * hidden, moved or dressed anew since. Returns how many meshes are drawn as one now.
 */
export function drawAsOne(
  root: THREE.Object3D,
  alone: (o: THREE.Object3D) => boolean = () => false,
) {
  apart(root);
  root.updateMatrixWorld(true);
  const back = root.matrixWorld.clone().invert();
  const all: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[] = [];
  const walk = (o: THREE.Object3D) => {
    for (const c of o.children) {
      const piece = ofPiece(c);
      if (!c.visible || (c.name && !piece) || alone(c) || atWork(c)) continue;
      if (
        plain(c, piece) &&
        c.material.visible &&
        !c.material.transparent &&
        c.material.blending === THREE.NormalBlending &&
        c.geometry.drawRange.start === 0 &&
        c.geometry.drawRange.count === Infinity &&
        loose(c.geometry) &&
        c.matrixWorld.determinant() > 0
      )
        all.push(c);
      else walk(c);
    }
  };
  walk(root);
  // Only shapes that say the same of every point go together: `joined` drops what one of them lacks (its colours, say).
  const by = new Map<string, typeof all>();
  for (const m of all) {
    const k = `${like(m)} ${shapeKind(m.geometry)}`;
    by.set(k, [...(by.get(k) ?? []), m]);
  }
  const made: THREE.Mesh[] = [];
  const of = new Map<One, Taken>();
  for (const some of by.values()) {
    // The largest first: far off, a shape is drawn only as far down as its pieces can be seen (`drawnDownTo`).
    const sized = some
      .map((m) => {
        const to = back.clone().multiply(m.matrixWorld);
        if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
        const r = m.geometry.boundingSphere!.radius * to.getMaxScaleOnAxis();
        return { m, to, r };
      })
      .sort((a, b) => b.r - a.r);
    const l = sized.map((x) => x.m);
    const at = sized.map((x) => x.to);
    const one = l.length > 1 ? joined(l, (m) => at[l.indexOf(m as One)]) : null;
    if (!one) continue;
    if (l[0].userData.casts) one.userData.casts = true;
    else {
      let end = 0;
      const pieces: Pieces = { r: sized.map((x) => x.r), end: [], n: l.length };
      for (const m of l)
        pieces.end.push(
          (end += (
            one.geometry.index
              ? (m.geometry.index ?? m.geometry.attributes.position)
              : m.geometry.attributes.position
          ).count),
        );
      one.userData.pieces = pieces;
    }
    one.raycast = () => {}; // (a ray meets the pieces themselves, which say what part they are of)
    root.add(one);
    made.push(one);
    l.forEach((m, i) => {
      of.set(m, {
        look: m.material,
        shape: m.geometry,
        points: written(m.geometry),
        at: at[i],
      });
      m.material = unseenFor(m.material.side);
    });
  }
  if (made.length) asOne.set(root, { made, of, alone });
  return of.size;
}
/** Of a shape put together: how big each piece is (m, the ball round it; the largest first), where each ends in the shape, and how many are drawn. */
interface Pieces {
  r: number[];
  end: number[];
  n: number;
}
/**
 * Draw of a shape put together only its larger pieces: none smaller than `out` m, all larger than `back`, and those
 * between as they were (so that one on the line does not come and go). 0, 0: all of it.
 */
export function drawnDownTo(one: THREE.Mesh, out: number, back: number) {
  const p = one.userData.pieces as Pieces | undefined;
  if (!p) return;
  const larger = (r: number) => {
    let n = 0;
    while (n < p.r.length && p.r[n] >= r) n++;
    return n;
  };
  const n = Math.max(larger(back), Math.min(larger(out), p.n));
  if (n === p.n) return;
  p.n = n;
  one.visible = n > 0;
  one.geometry.setDrawRange(0, n === p.r.length ? Infinity : p.end[n - 1] || 0);
}
/** A shape that is not seen and throws a shadow. */
export function caster(g: THREE.BufferGeometry, side: THREE.Side) {
  let mat = casters.get(side);
  if (!mat) {
    mat = new THREE.MeshBasicNodeMaterial({ shadowSide: side });
    casters.set(side, mat);
  }
  const one = new THREE.Mesh(g, mat);
  one.castShadow = true;
  one.userData.casts = true;
  one.layers.set(CAST_LAYER);
  return one;
}
/** Every piece of it is drawn by itself again. */
export function apart(root: THREE.Object3D) {
  const was = asOne.get(root);
  if (!was) return;
  asOne.delete(root);
  for (const one of was.made) {
    one.removeFromParent();
    one.geometry.dispose();
  }
  freeObjects(...was.made); // (the parts' materials live on, and would hold on to them)
  // (one that was given another look since keeps that)
  for (const [m, { look }] of was.of)
    if (!m.material.visible && unseen.get(m.material.side) === m.material)
      m.material = look;
}
const _now = new THREE.Matrix4();
/**
 * Is what was drawn as one still what the pieces are? Something may have hidden one, moved it, given it another look
 * or shape since: then it is all put together anew, and true is the answer. Cheap enough to ask every few frames.
 */
export function keptAsOne(root: THREE.Object3D) {
  const was = asOne.get(root);
  if (!was) return false;
  const back = _now.copy(root.matrixWorld).invert();
  const m4 = new THREE.Matrix4();
  for (const [m, t] of was.of) {
    // (shown, and still part of it: decorations are taken off and put on anew)
    let shown = m.visible;
    let o = m.parent;
    for (; shown && o && o !== root; o = o.parent) shown = o.visible;
    shown &&= o === root;
    const e = m4.multiplyMatrices(back, m.matrixWorld).elements;
    if (
      shown &&
      unseen.get(m.material.side) === m.material &&
      m.geometry === t.shape &&
      written(m.geometry) === t.points &&
      e.every((x, i) => Math.abs(x - t.at.elements[i]) < 1e-5)
    )
      continue;
    drawAsOne(root, was.alone);
    return true;
  }
  return false;
}

/** What only the lights see (seesCasts). */
export const CAST_LAYER = 28;
/** Is it only there for its shadow (castAsOne)? Nothing to be seen, touched or broken. */
export const onlyCasts = (o: THREE.Object3D) => !!o.userData.casts;
/** Have a light throw the shadows of castAsOne: its camera sees what stands there, and those. */
export const seesCasts = (l: THREE.DirectionalLight | THREE.SpotLight) =>
  l.shadow.camera.layers.enable(CAST_LAYER);
/** The side of a material that shadows are drawn from, as three.js has it. */
const castSide = (m: THREE.Material) =>
  m.shadowSide ?? [THREE.BackSide, THREE.FrontSide, THREE.DoubleSide][m.side];
/** The same of a mesh; null if a material has a say in the shadow's shape. */
function sideOf(m: THREE.Mesh): THREE.Side | null {
  const mats = [m.material].flat() as THREE.NodeMaterial[];
  const side = castSide(mats[0]);
  const whole = mats.every(
    (x) =>
      castSide(x) === side &&
      !x.transparent &&
      !x.alphaTest &&
      !x.maskNode &&
      !x.positionNode,
  );
  return whole ? side : null;
}
const casters = new Map<THREE.Side, THREE.Material>();
/**
 * One shape throws the shadow of all that lies side by side in a group: a shadow has no materials, but was drawn once
 * for each. Whatever moves, or is named, throws its own.
 */
export function castTogether(g: THREE.Object3D) {
  const by = new Map<THREE.Side, THREE.Mesh[]>();
  for (const o of g.children) {
    const m = o as THREE.Mesh;
    if (!m.castShadow || !m.visible || !still(m, ofPiece(m))) continue;
    const side = sideOf(m);
    if (side === null || placeOf(m).determinant() < 0) continue;
    by.set(side, [...(by.get(side) ?? []), m]);
  }
  for (const [side, l] of by) {
    if (l.length < 2) continue;
    const made = mergeGeometries(
      l.map((m) => {
        // (Read point by point: a model file may keep them packed.)
        const { position: from } = m.geometry.attributes;
        const at = new Float32Array(from.count * 3);
        for (let i = 0; i < from.count; i++)
          at.set([from.getX(i), from.getY(i), from.getZ(i)], i * 3);
        const bare = new THREE.BufferGeometry();
        bare.setAttribute("position", new THREE.BufferAttribute(at, 3));
        bare.setIndex(m.geometry.index?.clone() ?? null);
        return counted(bare).applyMatrix4(placeOf(m));
      }),
    );
    if (!made) continue;
    const one = caster(made, side);
    for (const m of l) m.castShadow = false;
    g.add(one);
  }
}
/** The same in each group of a thing. */
export function castAsOne(root: THREE.Object3D) {
  const groups: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.children.length > 1) groups.push(o);
  });
  groups.forEach(castTogether);
}
