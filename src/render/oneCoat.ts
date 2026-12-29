/**
 * Many pieces of many materials as one draw: what each looks like (its color, how rough, how metallic) is kept in its
 * points, and its pictures are left out for the color they have on the whole. For what is too far off for the
 * difference to be seen (a ship nobody flies), and for wreckage, which is burnt anyway. Pieces that move by themselves
 * are the bones of one skeleton, so that a ship flying apart in ninety pieces is one draw too, and one for its shadow.
 */
import * as THREE from "three/webgpu";
import { attribute, float, min, step, uniform } from "three/tsl";
import {
  apart,
  atWork,
  drawAsOne,
  lookOf,
  OFF_FROM,
  onlyCasts,
  painted,
  unseenFor,
} from "./merge";
import type { Pieces } from "./merge";
import { coatAnew, coatLook } from "./endCaps";
import { glossy } from "./shine";
import { isStrong, strongly } from "./vivid";

/** Bones in each skeleton, used or not: their number is part of the shader. */
const BONES = 128;
const kept: Record<string, THREE.MeshStandardNodeMaterial> = {};
/** How much nearer the eye paint is drawn: this share of its distance, and no more than so many metres. */
const NEARER = 0.0006;
const NEARER_MOST = 0.03;
type View = (b: THREE.NodeBuilder) => THREE.Node<"vec3">;
const plainView = (m: THREE.Material, b: THREE.NodeBuilder) =>
  (
    THREE.NodeMaterial.prototype as unknown as { setupPositionView: View }
  ).setupPositionView.call(m, b);
/** Points so marked (1) are drawn that little nearer the eye. */
function nearer(at: THREE.Node<"vec3">, mark: THREE.Node<"float">) {
  const share = min(float(NEARER), float(NEARER_MOST).div(at.length()));
  return at.mul(mark.mul(share).oneMinus());
}
/**
 * Points marked as paint (finish.w) are moved along their own lines of sight (each eye's own, in a headset): the same
 * place on the screen, only less deep, so that a hull made plainer doesn't come through. What is fitted to a wall (rings,
 * boxes, shells over them) is marked too and moves together with the paint, so that their order is kept.
 * The shadows' pass doesn't move them.
 */
class Coat extends THREE.MeshStandardNodeMaterial {
  setupPositionView(builder: THREE.NodeBuilder) {
    const at = plainView(this, builder);
    return nearer(at, attribute<"vec4">("finish", "vec4").w);
  }
  customProgramCacheKey() {
    return `${super.customProgramCacheKey()} paint`;
  }
}
/** From how far off the ship flown has its paint drawn nearer, m: where its hull is first drawn 30 mm off (merge.ts). */
const flownFrom = uniform(1e9); // (until flownSeen says)
export function flownSeen(k: number) {
  flownFrom.value = (0.9 * OFF_FROM[3]) / k;
}
let flown: THREE.MeshStandardMaterial | null = null;
/** The plain paints put together (endCaps.ts coatLook) as the ship flown wears them where some are marked. */
function flownLook() {
  if (flown) return flown;
  const m = (flown = coatAnew());
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()} paint`;
  (m as unknown as { setupPositionView: View }).setupPositionView = (b) => {
    const at = plainView(m, b);
    const far = step(flownFrom, at.length());
    return nearer(at, attribute<"float">("nearer", "float").mul(far));
  };
  return m;
}
/**
 * The same push for the ship flown, which is put together by merge.ts drawAsOne: the shapes there with paint in them are
 * told which points are paint, and get a material of their own that moves those, far off. Paint that wears a picture
 * keeps its own material and isn't moved.
 */
export function markPaint(root: THREE.Object3D) {
  for (const o of root.children as THREE.Mesh[]) {
    if (!o.userData.joined || o.material !== coatLook()) continue;
    const g = o.geometry;
    const marks = g.userData.paint as number[] | undefined;
    if (!marks) continue;
    const at = new Float32Array(g.attributes.position.count);
    for (let j = 0; j < marks.length; j += 2)
      at.fill(1, marks[j], marks[j + 1]);
    g.setAttribute("nearer", new THREE.BufferAttribute(at, 1));
    o.material = flownLook();
  }
}
/** (One for what stands still and one for bones: a material is compiled anew for the other.) */
function lookFor(moving: boolean) {
  const key = String(moving);
  let m = kept[key];
  if (!m) {
    m = kept[key] = new Coat();
    m.colorNode = attribute("paint", "vec3");
    // (finish.z: was its own material shown strong?)
    strongly(m, attribute<"vec4">("finish", "vec4").z);
    m.roughnessNode = attribute<"vec4">("finish", "vec4").x;
    m.metalnessNode = attribute<"vec4">("finish", "vec4").y;
    glossy(m as unknown as THREE.MeshStandardMaterial, 0.5, 0.3, false); // (it mirrors the sky, as the hulls do)
  }
  return m;
}

const pictures = new WeakMap<
  THREE.Texture,
  { c: THREE.Color; version: number }
>();
let small: CanvasRenderingContext2D | null = null;
/** The color of a picture on the whole. */
function colorOf(map: THREE.Texture) {
  const kept = pictures.get(map);
  if (kept?.version === map.version) return kept.c; // (else drawn anew since: the agency's colors)
  const c = new THREE.Color(1, 1, 1);
  const n = 16;
  if (!small) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = n;
    small = canvas.getContext("2d", { willReadFrequently: true });
  }
  try {
    small!.clearRect(0, 0, n, n);
    small!.drawImage(map.image as CanvasImageSource, 0, 0, n, n);
    const px = small!.getImageData(0, 0, n, n).data;
    const one = new THREE.Color();
    c.setRGB(0, 0, 0);
    for (let i = 0; i < px.length; i += 4)
      c.add(
        one.setRGB(
          px[i] / 255,
          px[i + 1] / 255,
          px[i + 2] / 255,
          map.colorSpace,
        ),
      );
    c.multiplyScalar(1 / (n * n));
  } catch {
    return c; // (not there yet, or packed for the graphics card: asked again the next time)
  }
  pictures.set(map, { c, version: map.version });
  return c;
}

/** Works those out for all of it ahead: reading them back takes a moment, and a crash has none to spare. */
export function colorsOf(root: THREE.Object3D) {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh)
      for (const m of [o.material].flat() as THREE.MeshStandardMaterial[])
        if (m.map?.image) colorOf(m.map);
  });
}

interface Bit {
  m: THREE.Mesh;
  mats: THREE.Material[];
  shape: THREE.BufferGeometry;
  to: THREE.Matrix4;
  bone: number;
  mid: THREE.Vector3;
  r: number;
}
/** Its points as plain numbers, which a model file may keep packed. */
function unpacked(g: THREE.BufferGeometry) {
  const out = new THREE.BufferGeometry();
  for (const k of ["position", "normal"]) {
    const from = g.attributes[k];
    if (!from) continue;
    const at = new Float32Array(from.count * 3);
    for (let i = 0; i < from.count; i++)
      at.set([from.getX(i), from.getY(i), from.getZ(i)], i * 3);
    out.setAttribute(k, new THREE.BufferAttribute(at, 3));
  }
  out.setIndex(g.index);
  return out;
}
const packed = (g: THREE.BufferGeometry) =>
  [g.attributes.position, g.attributes.normal].some(
    (a) =>
      !a ||
      !(a.array instanceof Float32Array) ||
      (a as unknown as THREE.InterleavedBufferAttribute)
        .isInterleavedBufferAttribute,
  );
/** The same, its triangles the other way round (for a mirrored piece), or both ways (for one that is seen from inside too). */
function turned(g: THREE.BufferGeometry, both = false) {
  const out = new THREE.BufferGeometry();
  out.attributes = g.attributes;
  const l = g.index
    ? Uint32Array.from(g.index.array)
    : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
  const back = l.slice();
  for (let i = 0; i + 2 < l.length; i += 3)
    [back[i + 1], back[i + 2]] = [back[i + 2], back[i + 1]];
  out.userData.both = both; // (the second half is the first turned over: see merge.ts)
  return out.setIndex(
    new THREE.BufferAttribute(
      both ? Uint32Array.from([...l, ...back]) : back,
      1,
    ),
  );
}

export class OneCoat {
  /** (No more than one skeleton's worth of moving pieces each.) */
  readonly meshes: THREE.Mesh[] = [];
  private readonly was: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  private readonly bones = new Map<THREE.Object3D, THREE.Bone[]>();
  /** What no piece moves: drawn as nothing. */
  private static readonly gone = new THREE.Bone();
  static {
    this.gone.matrixWorld.makeScale(0, 0, 0);
  }

  /**
   * root: what it hangs under; moving: the pieces that move by themselves, straight under it (none: all of it stands
   * still in root). The pieces stay, unseen, for a ray to find. Left as they are: what is seen through, what does work as it
   * is drawn, many of a kind, and what `alone` says.
   */
  constructor(
    root: THREE.Object3D,
    moving: THREE.Object3D[] | null,
    alone: (o: THREE.Object3D) => boolean = () => false,
  ) {
    root.updateMatrixWorld(true);
    const bits: Bit[] = [];
    const walk = (o: THREE.Object3D, back: THREE.Matrix4, bone: number) => {
      if (!o.visible || alone(o) || atWork(o)) return;
      const m = o as THREE.Mesh<THREE.BufferGeometry>;
      if (
        m.isMesh &&
        !(m as unknown as THREE.InstancedMesh).isInstancedMesh &&
        !(m as unknown as THREE.SkinnedMesh).isSkinnedMesh &&
        !m.userData.pieces
      ) {
        if (onlyCasts(m)) {
          if (moving) this.hide(m);
          return;
        }
        const mats = [lookOf(root, m) ?? m.material].flat();
        if (
          m.geometry.attributes.position?.count &&
          mats.every((x) => x.visible && !x.transparent) &&
          m.geometry.drawRange.count === Infinity
        )
          bits.push(this.bit(m, mats, back, bone));
      }
      for (const c of o.children) walk(c, back, bone);
    };
    if (moving)
      moving.forEach((o, i) => {
        apart(o);
        walk(o, o.matrixWorld.clone().invert(), i);
      });
    else
      for (const c of root.children)
        walk(c, root.matrixWorld.clone().invert(), 0);
    for (let from = 0; from < (moving?.length ?? 1); from += BONES) {
      const some = bits
        .filter((b) => b.bone >= from && b.bone < from + BONES)
        .sort((a, b) => b.r - a.r);
      if (!some.length) continue;
      const { g, pieces } = OneCoat.shape(some, from, !!moving);
      const mesh = moving
        ? this.boned(g, moving.slice(from, from + BONES))
        : new THREE.Mesh(g, lookFor(false));
      mesh.userData.pieces = pieces;
      mesh.userData.tris = g.index!.count / 3; // (in full)
      mesh.castShadow = !!moving;
      mesh.receiveShadow = true;
      mesh.layers.mask = some[0].m.layers.mask;
      mesh.raycast = () => {};
      root.add(mesh);
      this.meshes.push(mesh);
    }
    for (const b of bits) this.hide(b.m);
  }
  private hide(m: THREE.Mesh) {
    this.was.push([m, m.material]);
    m.material = unseenFor(THREE.DoubleSide);
  }
  private bit(
    m: THREE.Mesh<THREE.BufferGeometry>,
    mats: THREE.Material[],
    back: THREE.Matrix4,
    bone: number,
  ): Bit {
    const to = back.clone().multiply(m.matrixWorld);
    let shape = m.geometry;
    if (packed(shape)) shape = unpacked(shape);
    if (to.determinant() < 0) shape = turned(shape);
    if (mats.some((x) => x.side === THREE.DoubleSide))
      shape = turned(shape, true);
    if (!shape.boundingSphere) shape.computeBoundingSphere();
    const { center, radius } = shape.boundingSphere!;
    const mid = center.clone().applyMatrix4(to);
    return {
      m,
      mats,
      shape,
      to,
      bone,
      mid,
      r: radius * to.getMaxScaleOnAxis(),
    };
  }
  /** The points of all of them, one after another, and what is to be known of each piece to draw it plainer (plainFrom). */
  private static shape(bits: Bit[], from: number, moving: boolean) {
    const n = bits.reduce((s, b) => s + b.shape.attributes.position.count, 0);
    const many = (b: Bit) =>
      b.shape.index?.count ?? b.shape.attributes.position.count;
    const at = new Float32Array(n * 3);
    const normal = new Float32Array(n * 3);
    const paint = new Float32Array(n * 3);
    const finish = new Uint8Array(n * 4);
    const bone = new Uint8Array(moving ? n * 4 : 0);
    const weight = new Uint8Array(moving ? n * 4 : 0);
    const index = new Uint32Array(bits.reduce((s, b) => s + many(b), 0));
    const pieces: Pieces = { r: [], end: [], n: bits.length, from: [] };
    const turn = new THREE.Matrix3();
    let first = 0;
    let end = 0;
    for (const b of bits) {
      const { position: p, normal: up } = b.shape.attributes;
      // (kept in the points already: a mod's colors, and the paint of the launch tower)
      const { color, paint: painted, coat } = b.m.geometry.attributes;
      const { count } = p;
      turn.getNormalMatrix(b.to);
      const looks = b.mats.map((mat) => {
        const s = mat as THREE.MeshStandardMaterial;
        const c = new THREE.Color(1, 1, 1);
        if (s.color) c.copy(s.color);
        if (s.map) c.multiply(colorOf(s.map));
        return {
          c,
          own: painted ?? (s.vertexColors ? color : undefined),
          rough: 255 * (s.roughness ?? 0.8),
          metal: 255 * (s.metalness ?? 0),
          wide: isStrong(s) ? 255 : 0,
        };
      });
      const dress = (
        { c, own, rough, metal, wide }: (typeof looks)[0],
        i: number,
      ) => {
        const k = first + i;
        paint[k * 3] = own ? c.r * own.getX(i) : c.r;
        paint[k * 3 + 1] = own ? c.g * own.getY(i) : c.g;
        paint[k * 3 + 2] = own ? c.b * own.getZ(i) : c.b;
        finish[k * 4] = coat ? 255 * coat.getX(i) : rough;
        finish[k * 4 + 1] = coat ? 255 * coat.getY(i) : metal;
        finish[k * 4 + 2] = wide;
      };
      // (By hand: a ship has fifty thousand points, and it is all done in one frame.)
      const m = b.to.elements;
      const t = turn.elements;
      const src = p.array;
      const ups = up?.array;
      for (let i = 0; i < count; i++) {
        const o = (first + i) * 3;
        const x = src[i * 3];
        const y = src[i * 3 + 1];
        const z = src[i * 3 + 2];
        at[o] = m[0] * x + m[4] * y + m[8] * z + m[12];
        at[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        at[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (ups) {
          const u = ups[i * 3];
          const v = ups[i * 3 + 1];
          const w = ups[i * 3 + 2];
          const a = t[0] * u + t[3] * v + t[6] * w;
          const b = t[1] * u + t[4] * v + t[7] * w;
          const c = t[2] * u + t[5] * v + t[8] * w;
          const long = Math.sqrt(a * a + b * b + c * c) || 1;
          normal[o] = a / long;
          normal[o + 1] = b / long;
          normal[o + 2] = c / long;
        }
        dress(looks[0], i);
        if (!moving) continue;
        bone[(first + i) * 4] = b.bone - from;
        weight[(first + i) * 4] = 255;
      }
      const marks = (b.m.geometry.userData.paint as number[]) ?? [];
      for (let j = 0; j < marks.length; j += 2)
        for (let i = marks[j]; i < marks[j + 1]; i++)
          finish[(first + i) * 4 + 3] = 255;
      const l = b.shape.index;
      const was = b.m.geometry.index;
      if (b.mats.length > 1)
        for (const { start, count: many, materialIndex } of b.m.geometry.groups)
          for (let i = start; i < start + many; i++)
            dress(looks[materialIndex ?? 0], was ? was.getX(i) : i);
      const triangles = many(b);
      const list = l?.array;
      for (let i = 0; i < triangles; i++)
        index[end + i] = first + (list ? list[i] : i);
      first += count;
      end += triangles;
      pieces.r.push(b.r);
      pieces.end.push(end);
      pieces.from.push({
        shape: b.shape,
        scale: b.to.getMaxScaleOnAxis(),
        mid: b.mid,
        level: 0,
      });
    }
    const g = new THREE.BufferGeometry();
    const put = (k: string, a: THREE.TypedArray, w: number, share = false) =>
      g.setAttribute(k, new THREE.BufferAttribute(a, w, share));
    put("position", at, 3);
    put("normal", normal, 3);
    put("paint", paint, 3);
    put("finish", finish, 4, true);
    if (moving) {
      put("skinIndex", bone, 4);
      put("skinWeight", weight, 4, true);
    }
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return { g, pieces };
  }
  private boned(g: THREE.BufferGeometry, moving: THREE.Object3D[]) {
    const mesh = new THREE.SkinnedMesh(g, lookFor(true));
    // (What is asked of a bone is only where it is, and that the piece itself knows.)
    const bones = Array.from(
      { length: BONES },
      (_, i) => (moving[i] as THREE.Bone | undefined) ?? OneCoat.gone,
    );
    for (const o of moving) this.bones.set(o, bones);
    mesh.bind(
      new THREE.Skeleton(
        bones,
        bones.map(() => new THREE.Matrix4()),
      ),
      new THREE.Matrix4(),
    );
    mesh.frustumCulled = false; // (its pieces fly anywhere)
    return mesh;
  }
  /** This piece is no more: nothing of it is drawn. */
  drop(o: THREE.Object3D) {
    const bones = this.bones.get(o);
    if (bones) bones[bones.indexOf(o as THREE.Bone)] = OneCoat.gone;
  }
  /** All of it lies still: where each piece is now, for `plainFrom` to go by, and for what is out of view to be left out. */
  settled(root: THREE.Object3D) {
    const back = root.matrixWorld.clone().invert();
    const to = new THREE.Matrix4();
    for (const mesh of this.meshes) {
      const { bones } = (mesh as THREE.SkinnedMesh).skeleton;
      const skin = mesh.geometry.attributes.skinIndex;
      const { from, r } = mesh.userData.pieces as Pieces;
      const all = new THREE.Box3();
      let first = 0;
      from.forEach((x, i) => {
        const bone = bones[skin.getX(first)];
        first += x.shape.attributes.position.count;
        if (bone === OneCoat.gone) return;
        to.multiplyMatrices(back, bone.matrixWorld);
        const own = (this.mids.get(x) ?? x.mid).clone();
        this.mids.set(x, own);
        x.mid = own.clone().applyMatrix4(to);
        all.union(
          new THREE.Box3().setFromCenterAndSize(
            x.mid,
            new THREE.Vector3().setScalar(2 * r[i]),
          ),
        );
      });
      (mesh as THREE.SkinnedMesh).boundingSphere = all.getBoundingSphere(
        new THREE.Sphere(),
      );
      mesh.frustumCulled = true;
    }
  }
  /** The middle of each in the axes of the piece it is of. */
  private readonly mids = new WeakMap<object, THREE.Vector3>();
  /** Every piece is drawn by itself again. */
  undo() {
    for (const m of this.meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      if (m instanceof THREE.SkinnedMesh) m.skeleton.dispose();
    }
    // (One that was given another look since keeps that.)
    for (const [m, look] of this.was)
      if (m.material === unseenFor(THREE.DoubleSide)) m.material = look;
    return this.meshes;
  }
}

/** A mesh in each of the two looks, and in those of plain paints put together, for the warm-up at launch: the first crash, the first ship far off and the first stage drawn as one then find their shaders built. */
export function coatWarmers(): THREE.Mesh[] {
  const [one, ofFlown] = [false, true].map((marked) => {
    const plain = new THREE.Group();
    for (let i = 0; i < 2; i++) {
      const box = new THREE.BoxGeometry(0.01, 0.01, 0.01);
      const bit = new THREE.Mesh(
        marked ? painted(box) : box,
        new THREE.MeshStandardMaterial(),
      );
      bit.receiveShadow = true;
      plain.add(bit);
    }
    drawAsOne(plain);
    markPaint(plain);
    const made = plain.children.at(-1) as THREE.Mesh;
    made.frustumCulled = false;
    return made;
  });
  const coats = [true, false].flatMap((moving) => {
    const root = new THREE.Group();
    const bit = new THREE.Mesh(
      new THREE.BoxGeometry(0.01, 0.01, 0.01),
      new THREE.MeshStandardMaterial(),
    );
    root.add(bit);
    const { meshes } = new OneCoat(root, moving ? [bit] : null);
    for (const m of meshes) m.frustumCulled = false;
    return meshes;
  });
  return [one, ofFlown, ...coats];
}
