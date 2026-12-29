import { MeshoptEncoder } from "meshoptimizer";
import type { Packed } from "./glb";

/** Packs a model's shape (EXT_meshopt_compression). It unpacks to plain floats, so nothing that uses it sees a difference. */
export const meshReady = MeshoptEncoder.ready;
export function squeeze(
  a: Float32Array | Uint32Array,
  n: number,
  bits: number,
): Packed {
  const count = a.length / n;
  if (a instanceof Uint32Array) {
    const raw = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    return {
      bytes: MeshoptEncoder.encodeIndexBuffer(raw, count, 4),
      how: { mode: "TRIANGLES", byteStride: 4, count },
    };
  }
  const byteStride = n * 4;
  // The last bits of a float are noise, and don't pack.
  const round = MeshoptEncoder.encodeFilterExp(a, count, byteStride, bits);
  return {
    bytes: MeshoptEncoder.encodeVertexBufferLevel(
      round,
      count,
      byteStride,
      2,
      0, // the version the extension has
    ),
    how: { mode: "ATTRIBUTES", filter: "EXPONENTIAL", byteStride, count },
  };
}
