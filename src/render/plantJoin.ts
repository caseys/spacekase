import * as THREE from "three/webgpu";
import { referenceAttribute, uint } from "three/tsl";
import type { Vec3 } from "../sim/vec";

/**
 * The plants and rocks of the ground's tiles where no kernel culls them (WebGL, so every headset): all of a kind that the
 * player sees, over all the tiles, are one draw. Each thing drawn costs the processor, and by the tile they were 60 to 100.
 *
 * Which tiles are seen is found as for anything else (hidden.ts), tile by tile, as the picture is drawn; only those are in
 * the draw. A tile's own meshes stay where they are, for shadows and other cameras' pictures.
 */

type Node = any;
/** Each plant's two numbers: its number on its tile, and m less far a stone is drawn for where it lies (terrain.ts). */
const own: Node = referenceAttribute("instanceSeed", "vec2"); // (one node: one attribute of the few there are)
/** A plant's number on its tile: its tint and sway go by it, whichever draw it is in. */
export const plantNumber = uint(own.x.add(0.5)); // (it comes to the dots interpolated, a hair off)
export const stoneShort: Node = own.y;
let numbers = new THREE.InstancedBufferAttribute(new Float32Array(0), 2);
/** 0, 1, 2 … (none drawn less far) for at least so many, one list for all. */
function counted(n: number) {
  if (numbers.count < n)
    numbers = new THREE.InstancedBufferAttribute(
      Float32Array.from({ length: 2 * Math.max(1024, 2 * n) }, (_, i) =>
        i % 2 ? 0 : i / 2,
      ),
      2,
    );
  return numbers;
}

/** Those of one kind on one tile, at one level of detail. Placed about the tile's middle, which is planet-fixed. */
export class Plants extends THREE.InstancedMesh {
  readonly instanceSeed: THREE.InstancedBufferAttribute;
  constructor(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    places: THREE.InstancedBufferAttribute,
    readonly middle: Vec3 = [0, 0, 0],
    readonly crowd: Crowd | null = null,
    numbered?: THREE.InstancedBufferAttribute, // (stones bring their own)
  ) {
    super(geometry, material, 0);
    this.count = places.count;
    this.instanceMatrix = places;
    this.instanceSeed = numbered ?? counted(places.count);
  }
  /** It is on the ground now, in view or not. */
  get stands() {
    return this.visible && !!this.parent?.visible && !!this.parent.parent;
  }
}

/** As many as this share of those in view may be drawn out of view, before the list is written anew. */
const SPARE = 0.3;
/** m from the place they are counted from: further off they would tremble. */
const FAR = 8000;

/** All in view of one kind, at one level of detail. */
export class Crowd {
  private mesh: Plants | null = null;
  /** The tiles whose plants are in the list, and where in it. */
  private readonly at = new Map<Plants, number>();
  /** Places of the list that are taken. */
  private used = 0;
  private middle: Vec3 = [0, 0, 0];
  private wanted: { of: Plants; z: number }[] = [];

  constructor(
    private readonly geometry: THREE.BufferGeometry,
    private readonly material: THREE.Material,
  ) {}

  /** A tile's are seen in the picture being made. z: how far off, for the order things are drawn in. */
  want(of: Plants, z: number) {
    this.wanted.push({ of, z });
  }

  /** What to draw for all that were wanted, and the nearest's z. */
  gather(): { mesh: Plants; z: number } {
    const { wanted, at } = this;
    this.wanted = [];
    let need = 0;
    let more = 0;
    let far = false;
    for (const { of } of wanted) {
      need += of.count;
      if (!at.has(of)) more += of.count;
      far ||= of.middle.some((x, a) => Math.abs(x - this.middle[a]) > FAR);
    }
    const all = this.used + more;
    const room = this.mesh?.instanceMatrix.count ?? 0;
    if (far || all > room || all - need > need * SPARE) {
      wanted.sort((a, b) => a.z - b.z);
      this.anew(wanted[0].of.middle, need);
    } else this.weed(new Set(wanted.map((w) => w.of)));
    const from = this.used;
    for (const { of } of wanted) if (!at.has(of)) this.put(of);
    const mesh = this.mesh!;
    this.changed(from, this.used - from);
    mesh.count = this.used;
    const { of } = wanted[0];
    const { matrixWorld: m } = mesh;
    m.copy(of.matrixWorld);
    const d = this.middle.map((x, a) => x - of.middle[a]);
    m.setPosition(new THREE.Vector3(...d).applyMatrix4(of.matrixWorld));
    return { mesh, z: wanted.reduce((z, w) => Math.min(z, w.z), Infinity) };
  }

  /** The list starts again, with room for so many and more. */
  private anew(middle: Vec3, need: number) {
    this.middle = middle;
    this.at.clear();
    this.used = 0;
    if (this.mesh && this.mesh.instanceMatrix.count >= need) return;
    this.dispose();
    const room = Math.max(64, Math.ceil(need * 1.5));
    // (Not said to change often: three would send all of it to the graphics card each frame.)
    const list = (size: number) =>
      new THREE.InstancedBufferAttribute(new Float32Array(room * size), size);
    this.mesh = new Plants(this.geometry, this.material, list(16));
    Object.assign(this.mesh, { instanceSeed: list(2) });
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** What no longer stands (its tile gave way to others, or is drawn plainer) goes; what is only out of view may stay. */
  private weed(wanted: Set<Plants>) {
    for (const [of, from] of this.at) {
      if (wanted.has(of) || of.stands) continue;
      this.mesh!.instanceMatrix.array.fill(
        0,
        from * 16,
        (from + of.count) * 16,
      );
      this.changed(from, of.count);
      this.at.delete(of);
    }
  }

  private put(of: Plants) {
    const { instanceMatrix, instanceSeed } = this.mesh!;
    const to = instanceMatrix.array;
    const [x, y, z] = of.middle.map((v, a) => v - this.middle[a]);
    const from = this.used;
    to.set(of.instanceMatrix.array, from * 16);
    for (let i = 0; i < of.count; i++) {
      const k = (from + i) * 16 + 12;
      to[k] += x;
      to[k + 1] += y;
      to[k + 2] += z;
    }
    instanceSeed.array.set(
      of.instanceSeed.array.subarray(0, of.count * 2),
      from * 2,
    );
    this.at.set(of, from);
    this.used += of.count;
  }

  private changed(from: number, n: number) {
    if (!n) return;
    const { instanceMatrix, instanceSeed } = this.mesh!;
    for (const list of [instanceMatrix, instanceSeed]) {
      list.addUpdateRange(from * list.itemSize, n * list.itemSize);
      list.needsUpdate = true;
    }
  }

  dispose() {
    const { mesh } = this;
    this.mesh = null;
    this.at.clear();
    this.used = 0;
    // (A larger one may take its place, and is to find its shader still there.)
    if (mesh)
      setTimeout(() => {
        mesh.dispose();
        mesh.instanceSeed.dispose();
      }, 3000);
  }
}
