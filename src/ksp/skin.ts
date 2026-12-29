import { Matrix4, Vector3 } from "three";
import type { MuMesh } from "./mu.ts";

// Meshes that bend with bones, which models here don't do: cut up and held by them.

/** A bending mesh with its corners moved to where its bones hold them, in the axes of the piece it belongs to. The same one back if it can't be told. */
export function bent(
  m: MuMesh,
  world: Matrix4,
  bones: (Matrix4 | undefined)[],
): MuMesh {
  if (!m.weights || !m.binds || Math.abs(world.determinant()) < 1e-12) return m;
  const back = world.clone().invert();
  const mirror = new Matrix4().makeScale(-1, 1, 1); // bones are in our axes, the mesh in Unity's
  const by = m.binds.map(
    (b, i) =>
      bones[i] &&
      mirror
        .clone()
        .multiply(back)
        .multiply(bones[i])
        .multiply(mirror)
        .multiply(new Matrix4().set(...(b as Parameters<Matrix4["set"]>))),
  );
  const { bone, w } = m.weights;
  const verts = m.verts.slice();
  const normals = m.normals?.slice();
  const v = new Vector3();
  const sum = new Vector3();
  for (let i = 0; i < verts.length / 3; i++) {
    const put = (from: Float32Array, to: Float32Array, dir: boolean) => {
      let all = 0;
      sum.set(0, 0, 0);
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const b = by[bone[k]];
        if (!b || !(w[k] > 0)) continue;
        v.fromArray(from, i * 3);
        sum.addScaledVector(
          dir ? v.transformDirection(b) : v.applyMatrix4(b),
          w[k],
        );
        all += w[k];
      }
      if (all > 0)
        (dir ? sum.normalize() : sum.divideScalar(all)).toArray(to, i * 3);
    };
    put(m.verts, verts, false);
    if (normals) put(m.normals!, normals, true);
  }
  return { ...m, verts, normals };
}

/** A mesh moved by this, given in our axes. */
export function moved3(m: MuMesh, by: Matrix4): MuMesh {
  const each = (a: Float32Array, f: (v: Vector3) => Vector3) => {
    const out = new Float32Array(a.length);
    const v = new Vector3();
    for (let i = 0; i < a.length; i += 3) {
      f(v.set(-a[i], a[i + 1], a[i + 2]));
      out[i] = -v.x;
      out[i + 1] = v.y;
      out[i + 2] = v.z;
    }
    return out;
  };
  return {
    ...m,
    verts: each(m.verts, (v) => v.applyMatrix4(by)),
    ...(m.normals
      ? { normals: each(m.normals, (v) => v.transformDirection(by)) }
      : {}),
  };
}

/** A bending mesh in stiff pieces, by the bone that holds each most; -1 is what no usable bone holds. */
export function held(
  m: MuMesh,
  usable: (bone: number) => boolean,
): Map<number, MuMesh> {
  const out = new Map<number, MuMesh>();
  if (!m.weights) return out.set(-1, m);
  const { bone, w } = m.weights;
  const corners = new Map<number, Map<number, number>>();
  const tris = new Map<number, number[][]>();
  m.tris.forEach((t, sub) => {
    for (let k = 0; k + 2 < t.length; k += 3) {
      const sums = new Map<number, number>();
      for (let c = k; c < k + 3; c++) {
        for (let j = t[c] * 4; j < t[c] * 4 + 4; j++) {
          if (w[j] > 0 && usable(bone[j]))
            sums.set(bone[j], (sums.get(bone[j]) ?? 0) + w[j]);
        }
      }
      let b = -1;
      let most = 0;
      for (const [x, v] of sums) {
        if (v > most) {
          b = x;
          most = v;
        }
      }
      if (!tris.has(b)) {
        tris.set(
          b,
          m.tris.map(() => []),
        );
        corners.set(b, new Map());
      }
      const at = corners.get(b)!;
      for (let c = k; c < k + 3; c++) {
        if (!at.has(t[c])) at.set(t[c], at.size);
        tris.get(b)![sub].push(at.get(t[c])!);
      }
    }
  });
  for (const [b, ts] of tris) {
    const from = [...corners.get(b)!.keys()];
    const pick = (a: Float32Array, n: number) =>
      Float32Array.from(
        { length: from.length * n },
        (_, i) => a[from[Math.floor(i / n)] * n + (i % n)],
      );
    out.set(b, {
      verts: pick(m.verts, 3),
      ...(m.normals ? { normals: pick(m.normals, 3) } : {}),
      ...(m.uv ? { uv: pick(m.uv, 2) } : {}),
      tris: ts.map((t) => Uint32Array.from(t)),
    });
  }
  return out;
}
