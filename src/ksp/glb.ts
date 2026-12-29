const MESHOPT = "EXT_meshopt_compression";
export interface Packed {
  bytes: Uint8Array;
  how: Record<string, string | number>;
}
/** Collects a glTF's pieces and packs them into one .glb. */
export class Glb {
  json: any = {
    asset: { version: "2.0", generator: "SpaceKase KSP converter" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    accessors: [],
    bufferViews: [],
    samplers: [
      { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 },
    ],
  };
  private bytes: Uint8Array[] = [];
  private size = 0;
  /** How much the packed pieces are when unpacked. */ private loose = 0;
  private used = new Set<string>();
  constructor(
    /** Packs the numbers of a shape, keeping this many bits of each. */ private squeeze?: (
      a: Float32Array | Uint32Array,
      n: number,
      bits: number,
    ) => Packed,
    /** What goes with the model as it is, as JSON: a cabin's instruments. */
    live?: string,
  ) {
    if (live) this.json.scenes[0].extras = { live: JSON.parse(live) };
  }
  /** A piece that the loader unpacks first. */
  private tight({ bytes, how }: Packed, byteLength: number) {
    this.used.add(MESHOPT);
    const at = this.view(bytes);
    const { byteOffset } = this.json.bufferViews[at];
    this.json.bufferViews[at] = {
      buffer: 1,
      byteOffset: this.loose,
      byteLength,
      extensions: {
        [MESHOPT]: { buffer: 0, byteOffset, byteLength: bytes.length, ...how },
      },
    };
    this.loose += byteLength;
    return at;
  }
  view(b: Uint8Array): number {
    const pad = (4 - (b.length % 4)) % 4;
    this.json.bufferViews.push({
      buffer: 0,
      byteOffset: this.size,
      byteLength: b.length,
    });
    this.bytes.push(b, new Uint8Array(pad));
    this.size += b.length + pad;
    return this.json.bufferViews.length - 1;
  }
  accessor(
    a: Float32Array | Uint32Array,
    type: "SCALAR" | "VEC2" | "VEC3" | "VEC4",
    bounds = false,
    /** Bits worth keeping, of a shape's numbers. */ bits = 0,
  ): number {
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    const acc: any = {
      bufferView:
        bits && this.squeeze
          ? this.tight(this.squeeze(a, n, bits), a.byteLength)
          : this.view(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)),
      componentType: a instanceof Uint32Array ? 5125 : 5126,
      count: a.length / n,
      type,
    };
    if (bounds) {
      acc.min = Array(n).fill(Infinity);
      acc.max = Array(n).fill(-Infinity);
      a.forEach((v, i) => {
        acc.min[i % n] = Math.min(acc.min[i % n], v);
        acc.max[i % n] = Math.max(acc.max[i % n], v);
      });
    }
    return this.json.accessors.push(acc) - 1;
  }
  /** A .png, a .webp or a .ktx2. */
  texture(b: Uint8Array): number {
    const webp = b[0] === 0x52; // "RIFF"
    const ktx = b[0] === 0xab && b[1] === 0x4b; // "«KTX"
    const by = ktx ? "KHR_texture_basisu" : webp ? "EXT_texture_webp" : "";
    const source =
      this.json.images.push({
        bufferView: this.view(b),
        mimeType: ktx ? "image/ktx2" : webp ? "image/webp" : "image/png",
      }) - 1;
    if (by) this.used.add(by);
    return (
      this.json.textures.push({
        sampler: 0,
        ...(by ? { extensions: { [by]: { source } } } : { source }),
      }) - 1
    );
  }
  pack(): Uint8Array {
    const used = [...this.used];
    const j = {
      ...this.json,
      extensionsUsed: used,
      extensionsRequired: used,
      buffers: [
        { byteLength: this.size },
        ...(this.loose
          ? [
              {
                byteLength: this.loose,
                extensions: { [MESHOPT]: { fallback: true } },
              },
            ]
          : []),
      ],
    };
    for (const k of Object.keys(j))
      if (Array.isArray(j[k]) && !j[k].length) delete j[k];
    const text = new TextEncoder().encode(JSON.stringify(j));
    const pad = (4 - (text.length % 4)) % 4;
    const out = new Uint8Array(28 + text.length + pad + this.size).fill(32);
    const d = new DataView(out.buffer);
    [0x46546c67, 2, out.length, text.length + pad, 0x4e4f534a].forEach((v, i) =>
      d.setUint32(i * 4, v, true),
    );
    out.set(text, 20);
    let at = 20 + text.length + pad;
    d.setUint32(at, this.size, true);
    d.setUint32(at + 4, 0x004e4942, true);
    at += 8;
    for (const b of this.bytes) {
      out.set(b, at);
      at += b.length;
    }
    return out;
  }
}
