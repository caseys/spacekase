import * as THREE from "three/webgpu";
import {
  float,
  length,
  max,
  mix,
  normalLocal,
  normalize,
  positionLocal,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { artOf, type PartDef } from "../vessel/catalog";
import { Instruments } from "./instruments";
import type { GlassPage } from "./glass";
import { loadFile } from "./models";

/** A way through a wall: out along `along` (unit) from a point on the room's axis, `r` wide, from `from` m out. */
export interface Gap {
  at: THREE.Vector3;
  along: THREE.Vector3;
  r: number;
  from: number;
}
/** Whether a shape's box comes near what a gap cuts away: out from `from` m along it, r wide. */
function reaches(shape: THREE.BufferGeometry, g: Gap) {
  if (!shape.boundingBox) shape.computeBoundingBox();
  const box = shape.boundingBox!;
  const far = Math.max(
    g.from,
    box.distanceToPoint(g.at) + box.getSize(new THREE.Vector3()).length(),
  );
  const cut = new THREE.Box3().setFromPoints(
    [g.from, far].map((k) => g.at.clone().addScaledVector(g.along, k)),
  );
  return cut.expandByScalar(g.r).intersectsBox(box);
}
interface Lamp {
  mul(x: unknown): unknown;
}
interface Loaded {
  meshes: THREE.Mesh[];
  live?: Instruments;
}
interface Room {
  is: Promise<Loaded>;
  /** How many are drawn from it now. */
  used: number;
}
/** Rooms nobody looks at that stay for the next time: each is some 100 MB of pictures. */
const KEPT = matchMedia("(pointer: coarse)").matches ? 0 : 2;
/** Each room as one mesh for each of its materials, in the part's own axes; the last used at the end. */
const kept = new Map<string, Room>();
function trim() {
  const idle = [...kept].filter(([, r]) => !r.used);
  for (const [key, r] of idle.slice(0, Math.max(0, idle.length - KEPT))) {
    kept.delete(key);
    r.is.then(
      ({ meshes, live }) => {
        live?.dispose();
        for (const m of meshes) {
          m.geometry.dispose();
          const mat = m.material as THREE.Material;
          for (const t of Object.values(mat))
            if (t instanceof THREE.Texture) t.dispose();
          mat.dispose();
        }
      },
      () => {},
    );
  }
}
/** Done with a room that `importedInside` gave. */
export const leaveInside = (g: THREE.Group) => g.userData.leave?.();

/** Lit by itself, as our own rooms are: lamps along the middle, worked out here, so that no light of the scene is needed. */
function material(
  was: THREE.MeshStandardMaterial,
  d: PartDef,
  gaps: readonly Gap[],
  lamp: Lamp,
  gain: number,
  live?: ReturnType<Instruments["nodes"]>,
) {
  const m = new THREE.MeshBasicNodeMaterial();
  const p = positionLocal;
  const n = normalize(live?.normal ?? normalLocal);
  if (live) m.positionNode = live.position;
  const { low, high } = d.inside!;
  const long = high - low;
  const some = Math.max(1, Math.min(4, Math.round(long / 1.2)));
  let light = vec3(0.95, 0.95, 1) as any;
  for (let i = 0; i < some; i++) {
    const to = vec3(0, low + (long * (i + 0.5)) / some, 0).sub(p);
    const far = length(to);
    light = light.add(
      vec3(1, 0.95, 0.87)
        .mul(
          max(n.dot(to.div(far)), 0)
            .mul(0.8)
            .add(0.18),
        )
        .div(far.mul(far).mul(0.6).add(0.7))
        .mul(some > 1 ? 1.5 : 2),
    );
  }
  const own = vec3(was.color.r, was.color.g, was.color.b);
  const map = was.map && texture(was.map, live?.uv);
  const ink = was.emissiveMap && texture(was.emissiveMap, live?.uv);
  const glass = was.userData.glass as GlassPage | undefined;
  const glow =
    ink &&
    (glass
      ? ink.rgb
          .mul(ink.a)
          .add(glass.feedAt(live?.uv ?? uv()).rgb.mul(ink.a.oneMinus()))
      : ink.rgb);
  const still = vec3(was.emissive.r, was.emissive.g, was.emissive.b);
  m.colorNode = (map ? map.rgb.mul(own) : own)
    .mul(light.mul(gain))
    .mul(mix(0.16, 1, lamp as any))
    .add(
      glow
        ? glow.mul(live ? mix(still, live.glow.rgb, live.glow.a) : still)
        : vec3(0),
    );
  if (was.transparent) {
    m.transparent = true;
    m.depthWrite = false;
    m.opacityNode = float(0.22); // a window: the world is behind it
  } else if (was.alphaTest > 0 && map) {
    m.opacityNode = map.a;
    m.alphaTest = was.alphaTest;
  }
  m.side = was.side;
  if (gaps.length)
    m.maskNode = gaps
      .map((g) => {
        const rel = p.sub(vec3(g.at.x, g.at.y, g.at.z));
        const along = rel.dot(vec3(g.along.x, g.along.y, g.along.z));
        const off = length(
          rel.sub(vec3(g.along.x, g.along.y, g.along.z).mul(along)),
        );
        return vec2(g.from, g.r)
          .sub(vec2(along, off))
          .x.greaterThan(0)
          .or(off.greaterThan(g.r));
      })
      .reduce((a, b) => a.and(b));
  return m;
}

/** What makes two surfaces the same to look at: each model in a cabin brings its own. */
const like = (m: THREE.MeshStandardMaterial, moves: unknown) =>
  JSON.stringify([
    m.map?.source.uuid,
    m.emissiveMap?.source.uuid,
    m.color?.getHex(),
    m.emissiveMap && m.emissive.getHex(),
    m.transparent,
    m.alphaTest,
    m.side,
    !!moves,
  ]);
async function load(d: PartDef): Promise<Loaded> {
  const { at, turn, model } = d.inside!;
  const scene = (await loadFile(artOf(d), model)).scene;
  scene.updateMatrixWorld(true);
  const stand = new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion(...turn),
    new THREE.Vector3(1, 1, 1),
  );
  const by = new Map<
    string,
    { mat: THREE.MeshStandardMaterial; all: THREE.BufferGeometry[] }
  >();
  const live =
    scene.userData.live && new Instruments(scene.userData.live, scene, stand);
  await live?.ready;
  scene.traverse((o) => {
    const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    if (!m.isMesh || !m.visible) return;
    const g = m.geometry.clone();
    for (const k of Object.keys(g.attributes))
      if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv)
      g.setAttribute(
        "uv",
        new THREE.BufferAttribute(
          new Float32Array(g.attributes.position.count * 2),
          2,
        ),
      );
    g.applyMatrix4(stand.clone().multiply(m.matrixWorld));
    let mat = m.material;
    const glass = live?.glassOn(o);
    if (glass) {
      mat = mat.clone();
      mat.emissiveMap = glass.texture;
      mat.emissive.set(0xffffff);
      mat.userData.glass = glass;
    }
    const moves = live?.dress(g, o) || !!glass;
    if (live && !moves) g.deleteAttribute("rows");
    const key = like(mat, moves);
    const same = by.get(key);
    if (same) same.all.push(g);
    else by.set(key, { mat, all: [g] });
    m.geometry.dispose();
  });
  const meshes = [...by.values()].map(({ mat, all }) => {
    const one = mergeGeometries(all);
    for (const g of all) g.dispose();
    return new THREE.Mesh(one, mat);
  });
  return { meshes, live };
}

/** The cabin's own picture is taken with more light than the world's. */
const INDOORS = 0.3;
const shells = new Map<string, THREE.Group>();
/** The same for who sits in it, all of it there; null while it is still coming. Its windows are left out: there the outside shows. */
export function insideNow(d: PartDef, lamp: Lamp): THREE.Group | null {
  let g = shells.get(d.id);
  if (!g) {
    for (const old of shells.values()) leaveInside(old);
    shells.clear();
    shells.set(d.id, (g = importedInside(d, [], lamp, INDOORS)));
  }
  for (const m of g.children as THREE.Mesh[])
    if ((m.material as THREE.Material).transparent && !m.userData.words)
      m.visible = false;
  return g.children.length ? g : null;
}
/** The inside a part's file brings, in the part's axes: empty until it has come. gaps: where open hatches go through its walls. */
export function importedInside(
  d: PartDef,
  gaps: readonly Gap[],
  lamp: Lamp,
  gain = 1,
): THREE.Group {
  const g = new THREE.Group();
  const key = JSON.stringify([artOf(d), d.inside]); // the same in every paint
  const room = kept.get(key) ?? { is: load(d), used: 0 };
  kept.delete(key);
  kept.set(key, room);
  room.used++;
  let left = false;
  g.userData.leave = () => {
    if (left) return;
    left = true;
    room.used--;
    for (const m of g.children as THREE.Mesh[])
      if (m.userData.kept) (m.material as THREE.Material).dispose();
    setTimeout(trim, 3000); // it may be wanted again at once, as when the ship is built anew
  };
  room.is.then(
    ({ meshes, live }) => {
      if (left) return;
      const nodes = live?.nodes();
      for (const m of meshes) {
        const it = new THREE.Mesh(
          m.geometry,
          material(
            m.material as THREE.MeshStandardMaterial,
            d,
            // (Only what a gap reaches is masked; what moves may come anywhere.)
            m.geometry.attributes.rows
              ? gaps
              : gaps.filter((x) => reaches(m.geometry, x)),
            lamp,
            gain,
            m.geometry.attributes.rows ? nodes : undefined,
          ),
        );
        it.frustumCulled = !m.geometry.attributes.rows;
        it.userData.kept = true; // its shape stays for the next time
        it.userData.lamp = g.userData.lamp;
        g.add(it);
      }
      if (live) {
        const it = new THREE.Mesh(live.writing.geometry, live.writing.material);
        it.renderOrder = live.writing.renderOrder;
        it.frustumCulled = false;
        it.userData.words = it.userData.kept = true;
        g.add(it);
        g.userData.live = live;
      }
    },
    (e: unknown) => {
      if (kept.get(key) === room) kept.delete(key);
      console.warn(`The inside of ${d.name} failed to load`, e);
    },
  );
  return g;
}
