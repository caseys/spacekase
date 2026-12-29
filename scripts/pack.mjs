// Packs a .glb's numbers (EXT_meshopt_compression), which the game's loader unpacks to the very same ones: nothing is
// rounded (a triangle's three corners may come out in another order, still the same way round). Used by the make-*-model scripts of the parts' models, which are served as they are.
import { MeshoptEncoder } from "meshoptimizer";

const NAME = "EXT_meshopt_compression";
const BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const PARTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export async function pack(glb) {
  await MeshoptEncoder.ready;
  const src = Buffer.from(glb),
    l = src.readUInt32LE(12),
    j = JSON.parse(src.subarray(20, 20 + l)),
    base = 28 + l;
  const indices = new Set(
    j.meshes.flatMap((m) => m.primitives.map((p) => p.indices)),
  );
  const out = [];
  let size = 0,
    loose = 0;
  j.bufferViews.forEach((v, i) => {
    const raw = new Uint8Array(
      src.subarray(base + (v.byteOffset ?? 0)).subarray(0, v.byteLength),
    );
    const users = j.accessors.flatMap((a, k) =>
      a.bufferView === i ? [[a, k]] : [],
    );
    let bytes = raw,
      how = null;
    // (One accessor to a view, as GLTFExporter writes them; anything else goes as it is.)
    if (users.length === 1) {
      const [a, k] = users[0];
      const one = BYTES[a.componentType] * PARTS[a.type];
      const byteStride = v.byteStride ?? one;
      const count = a.count;
      if (indices.has(k)) {
        bytes = MeshoptEncoder.encodeIndexBuffer(raw, count, one);
        how = { mode: "TRIANGLES", byteStride: one, count };
      } else if (byteStride % 4 === 0 && count * byteStride === v.byteLength) {
        bytes = MeshoptEncoder.encodeVertexBufferLevel(
          raw,
          count,
          byteStride,
          2,
          0, // the version the extension has
        );
        how = { mode: "ATTRIBUTES", byteStride, count };
      }
    }
    const at = { buffer: 0, byteOffset: size, byteLength: bytes.length };
    if (how) {
      j.bufferViews[i] = {
        ...v,
        buffer: 1,
        byteOffset: loose,
        extensions: { [NAME]: { ...at, ...how } },
      };
      loose += Math.ceil(v.byteLength / 4) * 4;
    } else j.bufferViews[i] = { ...v, ...at };
    const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    out.push(padded);
    size += padded.length;
  });
  j.extensionsUsed = [...(j.extensionsUsed ?? []), NAME];
  j.extensionsRequired = [...(j.extensionsRequired ?? []), NAME];
  j.buffers = [
    { byteLength: size },
    { byteLength: loose, extensions: { [NAME]: { fallback: true } } },
  ];
  const json = Buffer.from(JSON.stringify(j));
  const text = Buffer.alloc(Math.ceil(json.length / 4) * 4, " ");
  json.copy(text);
  const head = Buffer.alloc(20),
    bin = Buffer.alloc(8);
  [0x46546c67, 2, 28 + text.length + size, text.length, 0x4e4f534a].forEach(
    (v, i) => head.writeUInt32LE(v, i * 4),
  );
  bin.writeUInt32LE(size, 0);
  bin.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, bin, ...out]);
}
