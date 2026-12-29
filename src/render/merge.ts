import * as THREE from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshoptSimplifier } from "meshoptimizer";
import { coatLook, coatOf, type Worn } from "./endCaps";
import { freeObjects } from "./free";

/** A mesh that is nobody's business on its own: not named, so that nothing looks it up to move it. */
const still = (
  o: THREE.Object3D,
  named: boolean,
  /** others may hang under it, which stay where they are */ under = false,
): o is THREE.Mesh => {
  const m = o as THREE.Mesh;
  return (
    m.isMesh &&
    !(m as unknown as THREE.InstancedMesh).isInstancedMesh &&
    !(m as unknown as THREE.SkinnedMesh).isSkinnedMesh &&
    (under || !m.children.length) &&
    !Object.keys(m.geometry.morphAttributes).length &&
    (named || (!m.name && m.visible))
  );
};
/** And of one material. */
const plain = (
  o: THREE.Object3D,
  named: boolean,
  under = false,
): o is THREE.Mesh<THREE.BufferGeometry, THREE.Material> =>
  still(o, named, under) && !Array.isArray(o.material);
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
/** Each of its points is told what it wears, and has nothing else but its place on an end (endCaps.ts coatLook). */
function dressed(g: THREE.BufferGeometry, { paint, finish }: Worn) {
  const n = g.attributes.position.count;
  for (const k of Object.keys(g.attributes))
    if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv)
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  const colors = new Float32Array(n * 3);
  const rest = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    colors.set(paint, i * 3);
    rest.set(finish, i * 4);
  }
  g.setAttribute("paint", new THREE.BufferAttribute(colors, 3));
  g.setAttribute("finish", new THREE.BufferAttribute(rest, 4, true));
}
/** Say that all of a shape is paint, or a thin thing over paint: far off it is drawn a little nearer the eye (oneCoat.ts). */
export function painted<G extends THREE.BufferGeometry>(g: G) {
  g.userData.paint = [0, g.attributes.position.count];
  return g;
}
/** A shape without its index (which three.js makes with no marks), the paint marks carried over. */
export function unshared(g: THREE.BufferGeometry) {
  const out = g.toNonIndexed();
  const marks = (g.userData.paint as number[]) ?? [];
  const at: number[] = [];
  g.index!.array.forEach((k, i) => {
    if (!marks.some((from, j) => !(j % 2) && k >= from && k < marks[j + 1]))
      return;
    if (at.at(-1) === i) at[at.length - 1]++;
    else at.push(i, i + 1);
  });
  if (at.length) out.userData.paint = at;
  return out;
}
/** Which points are paint (from and to, in pairs) in the one made of several shapes end to end. */
export function paintOf(
  all: THREE.BufferGeometry[],
  made: THREE.BufferGeometry,
) {
  let first = 0;
  const at: number[] = [];
  for (const g of all) {
    for (const x of (g.userData.paint as number[]) ?? []) at.push(first + x);
    first += g.attributes.position.count;
  }
  if (at.length) made.userData.paint = at;
}
/** Meshes of one material as one, in `to`'s axes; null if their shapes don't go together. worn: of several, each told what it wears. */
function joined(
  list: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[],
  matrix: (m: THREE.Mesh) => THREE.Matrix4,
  worn?: Worn[],
) {
  const mixed = list.some((m) => m.geometry.index);
  const keep = worn
    ? ["position", "normal", "uv", "paint", "finish"]
    : Object.keys(list[0].geometry.attributes).filter((k) =>
        list.every((m) => m.geometry.attributes[k]),
      );
  const all = list.map((m, i) => {
    const g = m.geometry.clone();
    if (mixed) counted(g);
    if (worn) dressed(g, worn[i]);
    for (const k of Object.keys(g.attributes))
      if (!keep.includes(k)) g.deleteAttribute(k);
    g.clearGroups();
    return g.applyMatrix4(matrix(m));
  });
  const made = mergeGeometries(all);
  if (made) paintOf(all, made);
  for (const g of all) g.dispose();
  if (!made) return null;
  const out = new THREE.Mesh(made, worn ? coatLook() : list[0].material);
  out.castShadow = list[0].castShadow;
  out.receiveShadow = list[0].receiveShadow;
  out.layers.mask = list[0].layers.mask;
  out.renderOrder = list[0].renderOrder;
  return out;
}
const like = (
  m: THREE.Mesh<THREE.BufferGeometry, THREE.Material>,
  look = m.material.uuid,
) => [look, m.castShadow, m.receiveShadow, m.layers.mask, m.renderOrder].join();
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
/** These of its points' numbers (its places and normals) are plain ones, which can be moved to another place: a model file may keep them packed. */
const loose = (g: THREE.BufferGeometry, of = ["position", "normal"]) =>
  of
    .map((k) => g.attributes[k] as THREE.BufferAttribute | undefined)
    .every(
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
  /** What its points were told of its look. */
  worn?: Worn;
}
/** Would its points be told the same now? */
const wears = ({ paint, finish }: Worn, m: THREE.MeshStandardMaterial) =>
  m.color.r === paint[0] &&
  m.color.g === paint[1] &&
  m.color.b === paint[2] &&
  Math.round(255 * m.roughness) === finish[0] &&
  Math.round(255 * m.metalness) === finish[1];
/** What `drawAsOne` made of a thing, of what, and who it left alone. */
const asOne = new WeakMap<
  THREE.Object3D,
  {
    made: THREE.Mesh[];
    of: Map<One, Taken>;
    alone: (o: THREE.Object3D) => boolean;
    named: boolean;
  }
>();
const unseen = new Map<THREE.Side, THREE.Material>();
/** A material nothing is drawn with, which a ray still meets from the same sides. */
export function unseenFor(side: THREE.Side) {
  let m = unseen.get(side);
  if (!m) {
    m = new THREE.MeshBasicNodeMaterial({ side });
    m.visible = false;
    unseen.set(side, m);
  }
  return m;
}
/** Is it several of a thing's pieces, drawn as one (`drawAsOne`)? */
export const isJoined = (o: THREE.Object3D) => !!o.userData.joined;
/** What a mesh of a thing looks like, if `drawAsOne` took its drawing over. */
export const lookOf = (root: THREE.Object3D, m: THREE.Mesh) =>
  asOne.get(root)?.of.get(m as One)?.look;
/** Something in it does its work as it is drawn (a raft rocks, a leg feels for the ground): not drawn, it would stop. */
export function atWork(o: THREE.Object3D) {
  let found = false;
  o.traverse((x) => (found ||= Object.hasOwn(x, "onBeforeRender")));
  return found;
}
/**
 * Draw as one, for each material, and all plain paints together, all of a ship that lies still: every part costs a draw for each of its materials and
 * one for its shadow, and a ship has hundreds. The meshes stay where they are, for a ray or a look-up to find, with a
 * material that is not drawn. Left as it is: what has a name or hangs under something named (it may move), what
 * `alone` says is moved by itself, what is hidden, seen through or mirrored, and any group with a piece that does work
 * as it is drawn. `apart` undoes it, and whoever copies a piece calls that first; `keptAsOne` puts right what was
 * hidden, moved or dressed anew since. Returns how many meshes are drawn as one now.
 */
export function drawAsOne(
  root: THREE.Object3D,
  alone: (o: THREE.Object3D) => boolean = () => false,
  /** What has a name goes with the rest: whoever moves it takes all of it apart first. */
  named = false,
) {
  apart(root);
  root.updateMatrixWorld(true);
  const back = root.matrixWorld.clone().invert();
  const all: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[] = [];
  const walk = (o: THREE.Object3D) => {
    for (const c of o.children) {
      const piece = named || ofPiece(c);
      if (!c.visible || (c.name && !piece) || alone(c) || atWork(c)) continue;
      if (
        plain(c, piece, true) &&
        c.material.visible &&
        !c.material.transparent &&
        c.material.blending === THREE.NormalBlending &&
        c.geometry.drawRange.start === 0 &&
        c.geometry.drawRange.count === Infinity &&
        loose(c.geometry) &&
        c.matrixWorld.determinant() > 0
      )
        all.push(c);
      walk(c);
    }
  };
  walk(root);
  // Only shapes that say the same of every point go together: `joined` drops what one of them lacks (its colours, say).
  // Plain paints do, whatever the color: each point is told its own.
  const worn = new Map<THREE.Material, Worn | null>();
  const by = new Map<string, typeof all>();
  for (const m of all) {
    if (!worn.has(m.material)) worn.set(m.material, coatOf(m.material));
    const told =
      worn.get(m.material) &&
      m.geometry.attributes.normal &&
      loose(m.geometry, ["uv"]);
    const k = told ? like(m, "plain") : `${like(m)} ${shapeKind(m.geometry)}`;
    by.set(k, [...(by.get(k) ?? []), m]);
  }
  const made: THREE.Mesh[] = [];
  const of = new Map<One, Taken>();
  for (const some of by.values()) {
    // The largest first: far off, a shape is drawn only as far down as its pieces can be seen (`plainFrom`).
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
    // (of one paint and kind, they have no need to be told)
    const kind = shapeKind(l[0].geometry);
    const same = l.every(
      (m) => m.material === l[0].material && shapeKind(m.geometry) === kind,
    );
    const told = same ? undefined : l.map((m) => worn.get(m.material)!);
    const one =
      l.length > 1 ? joined(l, (m) => at[l.indexOf(m as One)], told) : null;
    if (!one) continue;
    if (l[0].userData.casts) one.userData.casts = true;
    else {
      let end = 0;
      const pieces: Pieces = {
        r: sized.map((x) => x.r),
        end: [],
        n: l.length,
        from: sized.map(({ m, to }) => ({
          shape: m.geometry,
          scale: to.getMaxScaleOnAxis(),
          mid: m.geometry.boundingSphere!.center.clone().applyMatrix4(to),
          level: 0,
        })),
      };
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
    one.userData.joined = true;
    root.add(one);
    made.push(one);
    l.forEach((m, i) => {
      of.set(m, {
        look: m.material,
        shape: m.geometry,
        points: written(m.geometry),
        at: at[i],
        worn: told?.[i],
      });
      m.material = unseenFor(m.material.side);
    });
  }
  if (made.length) asOne.set(root, { made, of, alone, named });
  return of.size;
}
/** Of a shape put together: how big each piece is (m, the ball round it; the largest first), where each ends in the shape, and how many are drawn (the rest are too small to see). */
export interface Pieces {
  r: number[];
  end: number[];
  n: number;
  /** What each was made of, where its middle is, and how plainly it is drawn (plainFrom). */
  from: {
    shape: THREE.BufferGeometry;
    scale: number;
    mid: THREE.Vector3;
    level: number;
  }[];
  /** All its triangles, once some of them are not drawn. */
  all?: Uint32Array;
}
/** How plainly something m metres off is drawn, which was drawn at level `was` (not to and fro at the edge). from: where each level begins. */
export const levelAt = (m: number, was: number, from: number[]) =>
  from.filter((f, i) => m > f * (was > i ? 0.9 : 1)).length;
/** From how far off a piece is drawn plainer, m on the screen GIVEN is for (detail.ts): of the ship flown, and of wreckage. */
export const OFF_FROM = [25, 90, 90, 300, 400]; // (90 twice on purpose: both steps are passed at once, out at 90 m and back at 81, so these go from 3 mm straight to 8)
/** The same of ships nobody flies, which take the first step sooner. */
export const OFF_FROM_OTHERS = [12, 45, 90, 300, 400];
/** By how much its shape may be off from each of those on, m. 3 and 5 mm are under the 6 mm most paint stands out from its hull, so it doesn't show through (not all paint does: a plane's side line, `sideLine`, stands 4 mm); the far steps are more than paint mostly stands out, from where that is a fraction of a dot: so past 300 m the paint of shapes put together is drawn nearer (oneCoat.ts). */
const OFF = [0.003, 0.005, 0.008, 0.03, 0.045];
/** The same for what throws a shadow, at any distance, m. */
const SHADOW_OFF = 0.012;
const fewer = new WeakMap<THREE.BufferGeometry, Map<number, Uint32Array>>();
let ready = false;
void MeshoptSimplifier.ready.then(() => (ready = true));
/** The simplifier has loaded. */
export const simplifies = () => ready;
/** A shape's triangles with some left out, on the same points, so that it is nowhere further off than so much (in its own measure). */
function simpler(g: THREE.BufferGeometry, off: number) {
  let by = fewer.get(g);
  if (!by) fewer.set(g, (by = new Map()));
  let l = by.get(off);
  if (!l) {
    const { position } = g.attributes;
    const all = g.index
      ? Uint32Array.from(g.index.array)
      : Uint32Array.from({ length: position.count }, (_, i) => i);
    const at = position.array as Float32Array;
    // (both sides there, as oneCoat.ts makes a shell: one is made plainer and turned over, or nothing holds its open edges)
    const both = !!g.userData.both;
    const one = both ? all.subarray(0, all.length / 2) : all;
    [l] = MeshoptSimplifier.simplify(one, at, 3, 0, off, ["ErrorAbsolute"]);
    if (both) l = Uint32Array.from([...l, ...l.slice().reverse()]);
    by.set(off, l);
  }
  return l;
}
/**
 * Draw each piece of a shape put together as plainly as its own distance allows: the far end of a long plane, or the top
 * of a tall rocket, while what one stands at is whole. It stays one draw. eye: in the shape's own axes; k: metres count
 * for so many; until: when to leave the rest for the next time (performance.now()).
 */
export function plainFrom(
  one: THREE.Mesh,
  eye: THREE.Vector3,
  k: number,
  until: number,
  /** Radii under which a piece isn't drawn and over which it is again, m (between them it stays as it was). */
  [out, back] = [0, 0],
  from = OFF_FROM,
) {
  const p = one.userData.pieces as Pieces | undefined;
  if (!p || !ready) return;
  const larger = (r: number) => {
    let n = 0;
    while (n < p.r.length && p.r[n] >= r) n++;
    return n;
  };
  const many = Math.max(larger(back), Math.min(larger(out), p.n));
  let anew = many !== p.n;
  p.n = many;
  one.visible = many > 0;
  p.from.forEach((x, i) => {
    const m = Math.max(0, eye.distanceTo(x.mid) - p.r[i]) * k;
    const level = levelAt(m, x.level, from);
    if (level === x.level) return;
    if (level) {
      if (performance.now() > until) return;
      simpler(x.shape, OFF[level - 1] / x.scale);
    }
    x.level = level;
    anew = true;
  });
  if (!anew) return;
  const g = one.geometry;
  p.all ??= Uint32Array.from(counted(g).index!.array);
  const to = g.index!.array;
  let n = 0;
  let first = 0; // of its points in the shape put together
  p.from.slice(0, many).forEach((x, i) => {
    if (!x.level) {
      const l = p.all!.subarray(i ? p.end[i - 1] : 0, p.end[i]);
      to.set(l, n);
      n += l.length;
    } else
      for (const at of simpler(x.shape, OFF[x.level - 1] / x.scale))
        to[n++] = first + at;
    first += x.shape.attributes.position.count;
  });
  g.index!.needsUpdate = true;
  g.setDrawRange(0, n);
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
/** Triangles of a thing as it is drawn now: what shows, without what only throws a shadow. */
export function trisOf(o: THREE.Object3D): number {
  if (!o.visible) return 0;
  let n = 0;
  const m = o as THREE.Mesh;
  if (
    m.isMesh &&
    !m.userData.casts &&
    (m.material as THREE.Material).visible !== false
  ) {
    const g = m.geometry;
    const all = (g.index ?? g.attributes.position)?.count ?? 0;
    const many = (m as THREE.InstancedMesh).isInstancedMesh
      ? (m as THREE.InstancedMesh).count
      : 1;
    n = (Math.min(g.drawRange.count, all) / 3) * many;
  }
  for (const child of o.children) n += trisOf(child);
  return n;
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
      e.every((x, i) => Math.abs(x - t.at.elements[i]) < 1e-5) &&
      (!t.worn || wears(t.worn, t.look as THREE.MeshStandardMaterial))
    )
      continue;
    drawAsOne(root, was.alone, was.named);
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
        // (its edge is soft: nobody sees that the shape it is thrown by is plainer)
        if (ready) {
          const g = m.geometry;
          const scale = m.matrix.getMaxScaleOnAxis();
          if (loose(g))
            bare.setIndex(
              new THREE.BufferAttribute(simpler(g, SHADOW_OFF / scale), 1),
            );
        }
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
