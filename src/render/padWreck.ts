import * as THREE from "three/webgpu";
import {
  abs,
  atan,
  length,
  max,
  positionLocal,
  sin,
  smoothstep,
  step,
  uniform,
} from "three/tsl";
import { floorOf, type PadKind } from "../terrain/ground";
import { onlyCasts } from "./merge";

/** What a damaged pad looks like: soot on its deck, slabs of it broken up and rubble. One draw for the soot and one for the rest. */
const N = [0, 14, 34, 64];
export class PadWreck {
  readonly group = new THREE.Group();
  private made = "";
  private readonly slabs = new THREE.InstancedMesh(
    chunk(),
    new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
    N[3],
  );
  private readonly soot: THREE.Mesh;
  /** Half the trench and half the deck, as shares of the soot's size. */
  private readonly trench = uniform(0);
  private readonly edge = uniform(1);

  constructor() {
    const mat = new THREE.MeshBasicNodeMaterial({
      color: 0x14110e,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    // Black in the middle, thin and in streaks towards the rim; none over the trench or past the edge of the deck.
    const at = positionLocal.xz;
    const a = atan(at.y, at.x);
    const rim = sin(a.mul(9))
      .mul(sin(a.mul(4).add(1)))
      .mul(0.16)
      .add(sin(a.mul(23)).mul(0.07))
      .add(0.75);
    const side = max(abs(at.x), abs(at.y));
    mat.opacityNode = smoothstep(rim, 0.1, length(at))
      .mul(0.85)
      .mul(step(this.trench, abs(at.y)))
      .mul(step(side, this.edge));
    this.soot = new THREE.Mesh(
      new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
      mat,
    );
    this.slabs.castShadow = this.slabs.receiveShadow = true;
    this.slabs.frustumCulled = false;
    this.group.add(this.soot, this.slabs);
    this.group.visible = false;
  }

  /** level: how badly (0: nothing to see). */
  set(level: number, pad: PadKind) {
    const key = `${level}:${pad.level}`;
    if (key === this.made) return;
    this.made = key;
    this.group.visible = level > 0;
    if (!level) return;
    const out = pad.half - 2;
    const wide = out * (pad.heavy ? 0.9 : 0.65 + 0.25 * level);
    this.soot.scale.setScalar(wide);
    this.trench.value = pad.heavy ? 0 : pad.trench / wide;
    this.edge.value = pad.half / wide;
    // (at a camp it all lies on the slab, below the stand, and is as small as the slab is)
    const floor = floorOf(pad);
    const small = pad.slab ? 0.35 : 1;
    this.soot.position.y = floor + 0.09;
    // The same each time it is made: everybody comes back to the pad they left.
    let s = 7 + pad.level;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    let n = 0;
    for (let i = 0; i < N[level] * 3 && n < N[level]; i++) {
      const a = rnd() * 6.283;
      const r = 2.5 + rnd() ** 0.7 * (out - 3) * (0.45 + 0.18 * level);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (!pad.heavy && Math.abs(z) < pad.trench + 1) continue; // the trench
      const big = rnd() < 0.35;
      const w = (big ? 1.4 + rnd() * 1.8 : 0.25 + rnd() * 0.6) * small;
      q.setFromEuler(
        new THREE.Euler(
          (rnd() - 0.5) * (big ? 0.55 : 3),
          rnd() * 6.283,
          (rnd() - 0.5) * (big ? 0.55 : 3),
        ),
      );
      m.compose(
        new THREE.Vector3(
          x,
          floor + (big ? (0.08 + rnd() * 0.25) * small : w * 0.2),
          z,
        ),
        q,
        new THREE.Vector3(
          w,
          big ? 0.35 * small : w * 0.6,
          w * (0.6 + rnd() * 0.5),
        ),
      );
      this.slabs.setMatrixAt(n, m);
      this.slabs.setColorAt(n++, c.setScalar(0.12 + rnd() * 0.3));
    }
    this.slabs.count = n;
    this.slabs.instanceMatrix.needsUpdate = true;
    if (this.slabs.instanceColor) this.slabs.instanceColor.needsUpdate = true;
  }
}

/** A broken lump about 1 across: a squat prism of uneven sides, so that no piece reads as a box. */
function chunk() {
  const g = new THREE.CylinderGeometry(0.5, 0.62, 1, 7, 1).toNonIndexed();
  const at = g.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    // (the same for every corner at one place, so that it stays closed)
    const k = 1 + 0.45 * Math.sin(x * 19 + y * 7 + z * 31);
    const up = y + 0.3 * Math.sin(x * 11 - z * 13) * Math.sign(y);
    at.setXYZ(i, x * k, up, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * What of o (in the axes of `root`) is higher than y goes: triangles above it are left out, and what crosses it is bent down
 * to a ragged edge. Returns what was left out, for whoever throws it about, with the same material.
 */
export function breakOff(
  o: THREE.Object3D,
  root: THREE.Object3D,
  y: number,
): THREE.Mesh[] {
  const gone: THREE.Mesh[] = [];
  root.updateWorldMatrix(true, false);
  o.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const v = new THREE.Vector3();
  o.traverse((m) => {
    if (!(m instanceof THREE.Mesh) || Array.isArray(m.material)) return;
    if ((m as unknown as THREE.InstancedMesh).isInstancedMesh) return;
    const g = m.geometry as THREE.BufferGeometry;
    const at = g.getAttribute("position");
    const to = inv.clone().multiply(m.matrixWorld);
    const back = to.clone().invert();
    const cut = new Float32Array(at.count);
    const high = new Uint8Array(at.count);
    let any = false;
    for (let i = 0; i < at.count; i++) {
      v.fromBufferAttribute(at, i).applyMatrix4(to);
      const edge = y + Math.sin(v.x * 3.1 + v.z * 2.3) * 0.9;
      cut[i] = edge;
      if (v.y > edge) {
        high[i] = 1;
        any = true;
      }
    }
    if (!any) return;
    const ix = g.index;
    const n = ix ? ix.count : at.count;
    const keep: number[] = [];
    const lost: number[] = [];
    for (let t = 0; t + 2 < n; t += 3) {
      const c = [0, 1, 2].map((k) => (ix ? ix.getX(t + k) : t + k));
      (c.every((i) => high[i]) ? lost : keep).push(...c);
    }
    const rest = g.clone();
    rest.setIndex(keep);
    if (lost.length && !onlyCasts(m)) {
      const off = g.clone();
      off.setIndex(lost);
      const piece = new THREE.Mesh(off, m.material);
      piece.applyMatrix4(m.matrixWorld);
      gone.push(piece);
    }
    const p = rest.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      if (!high[i]) continue;
      v.fromBufferAttribute(p, i).applyMatrix4(to);
      v.y = cut[i];
      v.applyMatrix4(back);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.dispose();
    m.geometry = rest;
  });
  return gone;
}
