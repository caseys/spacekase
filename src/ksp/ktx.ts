import { assetUrl } from "../assetUrl.ts";
import type { Image } from "./image.ts";
import type { How } from "./pictures.ts";

/**
 * Pictures packed for the graphics chip (.ktx2, Basis Universal): a quarter of a plain picture's size there, or less, with
 * its smaller copies inside. The encoder is the Basis project's own build for the web,
 * public/basis/basis_encoder.* (github.com/BinomialLLC/basis_universal, webgl/encoder/build at b0a173c8), 3.4 MB: fetched
 * only when something is packed. The game's unpacker beside it (three.js's) reads what this writes. Both .js files are changed at one
 * place, said at their top: a new version of either needs the same, or the page's rule stops it.
 */
/** As much of the encoder as is used here. */
export interface Basis {
  initializeBasis(): void;
  BasisEncoder: new () => Encoder;
  cPackUASTCLevelFastest: number;
  ldr_image_type: { cRGBA32: unknown };
}
interface Encoder {
  setCreateKTX2File(on: boolean): void;
  setKTX2AndBasisSRGBTransferFunc(on: boolean): void;
  setKTX2UASTCSupercompression(on: boolean): void;
  setPerceptual(on: boolean): void;
  setMipGen(on: boolean): void;
  setMipSRGB(on: boolean): void;
  setUASTC(on: boolean): void;
  setPackUASTCFlags(flags: number): void;
  setQualityLevel(q: number): void;
  setETC1SCompressionLevel(level: number): void;
  setSliceSourceImage(
    slice: number,
    px: Uint8Array,
    w: number,
    h: number,
    type: unknown,
  ): boolean;
  encode(into: Uint8Array): number;
  delete(): void;
}

/**
 * A picture as a .ktx2. color: the small way (ETC1S), marked as a color. cut: the fine way (UASTC), with its
 * transparency. exact: the fine way, marked as numbers, for bumps and finish. About 5 s for one 2048 wide on a desktop,
 * 1 s for 1024. Throws where it can't be packed (a side that isn't a multiple of 4: the chip takes no such blocks).
 */
export function writeKtx(b: Basis, { w, h, px }: Image, how: How): Uint8Array {
  if (w % 4 || h % 4) throw new Error("its sides aren't multiples of 4");
  const data = px.slice();
  if (how !== "cut") for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const color = how !== "exact";
  const e = new b.BasisEncoder();
  try {
    e.setCreateKTX2File(true);
    e.setKTX2AndBasisSRGBTransferFunc(color);
    e.setPerceptual(color);
    e.setMipGen(true);
    e.setMipSRGB(color);
    if (how === "color") {
      e.setUASTC(false);
      e.setQualityLevel(128);
      e.setETC1SCompressionLevel(1);
    } else {
      e.setUASTC(true);
      e.setPackUASTCFlags(b.cPackUASTCLevelFastest);
      e.setKTX2UASTCSupercompression(true);
    }
    e.setSliceSourceImage(0, data, w, h, b.ldr_image_type.cRGBA32);
    const out = new Uint8Array(w * h * 2 + 65536); // (the fine way is a byte a pixel, and a third more for the smaller copies)
    const n = e.encode(out);
    if (!n) throw new Error("the encoder gave nothing");
    return out.slice(0, n);
  } finally {
    e.delete();
  }
}
let here: Promise<Basis> | null = null;
/** The encoder, in a page or a worker: fetched when first asked for. (Node loads its file itself and hands it to `basisOf`.) */
export const basisHere = () =>
  (here ??= (async () => {
    const at = (f: string) => self.location.origin + assetUrl(`/basis/${f}`);
    const r = await fetch(at("basis_encoder.js"));
    if (!r.ok) throw new Error(`the encoder: ${r.status}`);
    // Its file is a script that leaves `BASIS` behind: as a module it hands that over.
    const url = URL.createObjectURL(
      new Blob([await r.text(), "\nexport default BASIS;"], {
        type: "text/javascript",
      }),
    );
    try {
      const make = ((await import(/* @vite-ignore */ url)) as { default: Make })
        .default;
      return await basisOf(make, at("basis_encoder.wasm"));
    } finally {
      URL.revokeObjectURL(url);
    }
  })());
type Make = (how?: { locateFile: () => string }) => Promise<Basis>;
/** The encoder made ready. wasm: where its other file is, where it isn't beside the first. */
export async function basisOf(make: Make, wasm?: string) {
  const b = await make(wasm ? { locateFile: () => wasm } : undefined);
  b.initializeBasis();
  return b;
}

/** Can it be packed, and is it worth it? Not one whose sides aren't multiples of 4, nor a tiny one. */
export const canKtx = ({ w, h }: Image) => !(w % 4 || h % 4) && w * h >= 4096;

/** A model's file (.glb) taken apart: what it says, and its bytes. */
function apart(glb: Uint8Array) {
  const d = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (glb.length < 28 || d.getUint32(0, true) !== 0x46546c67)
    throw new Error("it isn't a .glb model");
  const n = d.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n)));
  const bin = glb.subarray(28 + n, 28 + n + d.getUint32(20 + n, true));
  return { json, bin };
}
/** Which way each of a model's plain pictures is packed, by what its materials use it for. Left out: one no material uses in a way known here. */
function slots(json: any): Map<number, How> {
  const out = new Map<number, How>();
  const picture = (t?: { index?: number }) => {
    const def = json.textures?.[t?.index ?? -1];
    const i: number | undefined =
      def?.extensions?.EXT_texture_webp?.source ?? def?.source;
    return i !== undefined && json.images?.[i]?.bufferView !== undefined
      ? i
      : -1;
  };
  const best: How[] = ["exact", "color", "cut"];
  const set = (i: number, how: How) => {
    if (i < 0 || !/png|webp/.test(json.images[i].mimeType ?? "")) return;
    if (best.indexOf(how) > best.indexOf(out.get(i) ?? "exact"))
      out.set(i, how);
    else if (!out.has(i)) out.set(i, how);
  };
  for (const m of json.materials ?? []) {
    const p = m.pbrMetallicRoughness ?? {};
    const cut = m.alphaMode && m.alphaMode !== "OPAQUE";
    set(picture(p.baseColorTexture), cut ? "cut" : "color");
    set(picture(m.emissiveTexture), "color");
    for (const t of [
      m.normalTexture,
      m.occlusionTexture,
      p.metallicRoughnessTexture,
    ])
      set(picture(t), "exact");
  }
  return out;
}
/**
 * A stored model with its plain pictures (.png, .webp) packed, each by what it is used for; everything else as it was.
 * read: a picture's pixels, top row first. made: what was packed before, by `mark`, so a picture many models carry is
 * packed once. null: nothing in it could be packed (no pictures, or sides that aren't multiples of 4, or tiny ones).
 */
export async function repack(
  b: Basis,
  glb: Uint8Array,
  read: (file: Uint8Array, type: string) => Promise<Image>,
  made?: {
    mark(file: Uint8Array, how: How): Promise<string>;
    of: Map<string, Uint8Array>;
  },
): Promise<Uint8Array | null> {
  const { json, bin } = apart(glb);
  const part = (v: { byteOffset?: number; byteLength: number }) =>
    bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  const fresh = new Map<number, Uint8Array>(); // by bufferView
  for (const [i, how] of slots(json)) {
    const image = json.images[i];
    const file = part(json.bufferViews[image.bufferView]);
    const key = await made?.mark(file, how);
    let ktx = key === undefined ? undefined : made!.of.get(key);
    if (!ktx) {
      const im = await read(file, image.mimeType);
      if (!canKtx(im)) continue;
      ktx = writeKtx(b, im, how);
      if (key !== undefined) made!.of.set(key, ktx);
    }
    fresh.set(image.bufferView, ktx);
    image.mimeType = "image/ktx2";
    for (const t of json.textures) {
      if ((t.extensions?.EXT_texture_webp?.source ?? t.source) !== i) continue;
      delete t.source;
      delete t.extensions?.EXT_texture_webp;
      t.extensions = { ...t.extensions, KHR_texture_basisu: { source: i } };
    }
  }
  if (!fresh.size) return null;
  const webp = json.textures.some((t: any) => t.extensions?.EXT_texture_webp);
  for (const k of ["extensionsUsed", "extensionsRequired"]) {
    if (k === "extensionsRequired" && !json[k]) continue;
    json[k] = [...new Set([...(json[k] ?? []), "KHR_texture_basisu"])].filter(
      (x) => webp || x !== "EXT_texture_webp",
    );
  }
  // The bytes anew, each piece where it now fits. (A squeezed shape's bytes are named inside its view: glb.ts.)
  const pieces: Uint8Array[] = [];
  let size = 0;
  json.bufferViews.forEach((v: any, i: number) => {
    const squeezed = v.extensions?.EXT_meshopt_compression;
    const at = squeezed && !squeezed.buffer ? squeezed : !v.buffer ? v : null;
    if (!at) return;
    const bytes = fresh.get(i) ?? part(at);
    at.byteOffset = size;
    at.byteLength = bytes.length;
    pieces.push(bytes, new Uint8Array((4 - (bytes.length % 4)) % 4));
    size += bytes.length + ((4 - (bytes.length % 4)) % 4);
  });
  json.buffers[0].byteLength = size;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (text.length % 4)) % 4;
  const out = new Uint8Array(28 + text.length + pad + size).fill(32);
  const d = new DataView(out.buffer);
  [0x46546c67, 2, out.length, text.length + pad, 0x4e4f534a].forEach((v, i) =>
    d.setUint32(i * 4, v, true),
  );
  out.set(text, 20);
  let at = 20 + text.length + pad;
  d.setUint32(at, size, true);
  d.setUint32(at + 4, 0x004e4942, true);
  at += 8;
  for (const p of pieces) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
