import { pngFile, readDds, readTga, smaller, type Image } from "../image.ts";
import { writeWebp } from "../webp.ts";
import type { Paint } from "./look.ts";
import { kspPicture } from "../../plugins/measure.ts";

/** The gray of a point: what the red mask picks out (that is the gray, where there is also alpha), in 8 bits. */
function grayOf(v: number, mask: number, shift: number, step: number) {
  if (!mask) return step === 2 ? (v >> 8) & 255 : v & 255;
  const width = 32 - Math.clz32(mask / 2 ** shift);
  const x = Math.floor(v / 2 ** shift) % 2 ** width;
  return width > 8
    ? x >> (width - 8)
    : Math.round((x * 255) / (2 ** width - 1));
}

/** A DDS with its pixels laid out plain: 8 bits of gray or alpha, 16 of gray, or 24 and 32 of color, by the masks it gives. */
function plain(b: Uint8Array): Image {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const h = d.getUint32(12, true);
  const w = d.getUint32(16, true);
  const bits = d.getUint32(88, true);
  const flags = d.getUint32(80, true);
  const masks = [92, 96, 100, 104].map((o) => d.getUint32(o, true));
  const step = bits / 8;
  if (![1, 2, 3, 4].includes(step) || !w || !h || w > 8192 || h > 8192)
    throw new Error(`a .dds of ${bits} bits can't be read`);
  if (128 + w * h * step > b.length) throw new Error("the .dds is damaged");
  const px = new Uint8Array(w * h * 4);
  const gray = (flags & 0x20000) !== 0 || (flags & 2) !== 0 || !masks[0];
  const shifts = masks.map((m) => (m ? Math.clz32(m & -m) ^ 31 : 0));
  for (let i = 0; i < w * h; i++) {
    let v = 0;
    for (let k = 0; k < step; k++) v += b[128 + i * step + k] * 2 ** (8 * k);
    const o = i * 4;
    if (gray) {
      px.fill(grayOf(v, masks[0], shifts[0], step), o, o + 3);
      px[o + 3] = 255;
      continue;
    }
    for (let c = 0; c < 3; c++) px[o + c] = (v / 2 ** shifts[c]) & 255;
    px[o + 3] = masks[3] ? (v / 2 ** shifts[3]) & 255 : 255;
  }
  return { w, h, px };
}

/** Any picture a pack has: .dds, .tga, .png, .jpg. Its rows run from the bottom up, as KSP's do. */
export async function decode(b: Uint8Array, name: string): Promise<Image> {
  if (b[0] === 0x44 && b[1] === 0x44 && b[2] === 0x53 && b[3] === 0x20) {
    const code = String.fromCharCode(...b.subarray(84, 88));
    return code === "DXT1" || code === "DXT5" ? readDds(b) : plain(b);
  }
  if (/\.tga$/i.test(name)) return readTga(b);
  kspPicture(b);
  const bmp = await createImageBitmap(
    new Blob([b as Uint8Array<ArrayBuffer>]),
    {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
      imageOrientation: "flipY",
    },
  );
  const { width: w, height: h } = bmp;
  const g = new OffscreenCanvas(w, h).getContext("2d", {
    willReadFrequently: true,
  })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return { w, h, px: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer) };
}

/** The height from the red of each point, north up, as many across as wide, twice as many across as high. Each is the middle of the square of the picture's points it covers. */
export function heights(im: Image, wide: number): Uint16Array {
  const high = wide / 2;
  const out = new Uint16Array(wide * high);
  const kx = im.w / wide;
  const ky = im.h / high;
  for (let y = 0; y < high; y++) {
    const y0 = Math.floor(y * ky);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * ky));
    for (let x = 0; x < wide; x++) {
      const x0 = Math.floor(x * kx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * kx));
      let sum = 0;
      for (let j = y0; j < y1; j++)
        for (let i = x0; i < x1; i++) sum += im.px[(j * im.w + i) * 4];
      // (rows come bottom first)
      out[(high - 1 - y) * wide + x] = Math.round(
        (sum / ((x1 - x0) * (y1 - y0)) / 255) * 65535,
      );
    }
  }
  return out;
}
/** How wide: the most of 64, 128 … that the picture has points for, and the game takes. */
export const wideFor = (im: Image, most: number) => {
  let w = 64;
  while (w * 2 <= Math.min(im.w, most)) w *= 2;
  return im.w < 64 ? 0 : w;
};

/** A 16-bit gray .png of rows from the north. */
export function grayPng(data: Uint16Array, wide: number): Promise<Uint8Array> {
  const high = data.length / wide;
  const row = wide * 2;
  const raw = new Uint8Array(high * (row + 1));
  for (let y = 0; y < high; y++) {
    const o = y * (row + 1);
    // each byte as the change from the one two before it (the same half of the point before)
    raw[o] = 1;
    for (let x = 0; x < wide; x++) {
      const v = data[y * wide + x];
      const u = x ? data[y * wide + x - 1] : 0;
      raw[o + 1 + x * 2] = (v >> 8) - (u >> 8);
      raw[o + 2 + x * 2] = (v & 255) - (u & 255);
    }
  }
  return pngFile(wide, high, 0, 16, raw);
}

/** The color picture for the world, packed, and the ground colors it gives: pale, dark, and rock between. */
export async function colorPicture(im: Image) {
  const small = smaller(im);
  const flipped = new Uint8Array(small.px.length);
  const row = small.w * 4;
  for (let y = 0; y < small.h; y++)
    flipped.set(
      small.px.subarray(y * row, (y + 1) * row),
      (small.h - 1 - y) * row,
    );
  const north = { w: small.w, h: small.h, px: flipped };
  return { file: await writeWebp(north, "color"), paint: paintOf(north) };
}
function paintOf(im: Image): Paint {
  const stride = Math.max(1, Math.floor((im.w * im.h) / 20000));
  const all: number[][] = [];
  for (let i = 0; i < im.w * im.h; i += stride) {
    const o = i * 4;
    all.push([im.px[o], im.px[o + 1], im.px[o + 2]]);
  }
  const lum = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  all.sort((a, b) => lum(a) - lum(b));
  const mean = (l: number[][]) =>
    [0, 1, 2].map((k) => l.reduce((s, c) => s + c[k], 0) / l.length);
  const hex = (c: number[]) =>
    `#${c.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;
  const n = all.length;
  const dark = mean(all.slice(0, n >> 1));
  const deep = mean(all.slice(0, Math.max(1, n >> 2)));
  const g = lum(deep);
  return {
    light: hex(mean(all.slice(n >> 1))),
    dark: hex(dark),
    // rock: the darkest ground, with some of the color taken out
    rock: hex(deep.map((x) => (x + g) / 2)),
  };
}
