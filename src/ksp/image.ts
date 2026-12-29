/** Pixels, 4 bytes each. The first row is the bottom of the picture (v = 0), as KSP's .dds files have it. */
export interface Image {
  w: number;
  h: number;
  px: Uint8Array;
  /** A normal map with x in red, as everywhere but in KSP's .dds. */ plain?: boolean;
}

/** The widest a texture may be here, pixels. */
export const MOST = 2048;
/** Halved until it is no bigger than the game has use for (`most`). */
export function smaller(im: Image, most = MOST): Image {
  while (Math.max(im.w, im.h) > most && im.w > 1 && im.h > 1) {
    const w = im.w >> 1;
    const h = im.h >> 1;
    const px = new Uint8Array(w * h * 4);
    const from = im.px;
    const row = im.w * 4;
    for (let y = 0, o = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0, i = y * 2 * row + x * 8; c < 4; c++, i++) {
          px[o++] =
            (from[i] + from[i + 4] + from[i + row] + from[i + row + 4]) >> 2;
        }
      }
    }
    im = { w, h, px };
  }
  return im;
}

/** A .dds texture, DXT1 or DXT5: the two KSP loads. The full-size picture, or of a huge one the first smaller copy in the file that will do. */
export function readDds(b: Uint8Array): Image {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 128 || d.getUint32(0, true) !== 0x20534444)
    throw new Error("it isn't a .dds texture");
  let h = d.getUint32(12, true);
  let w = d.getUint32(16, true);
  let start = 128;
  const code = String.fromCharCode(...b.subarray(84, 88));
  if (code !== "DXT1" && code !== "DXT5") {
    throw new Error(
      `.dds kind ${JSON.stringify(code)} can't be read, only DXT1 and DXT5`,
    );
  }
  const five = code === "DXT5";
  const size = five ? 16 : 8;
  const copies = d.getUint32(28, true);
  for (let i = 1; i < copies && Math.max(w, h) > MOST; i++) {
    start += Math.ceil(w / 4) * Math.ceil(h / 4) * size;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  if (!w || !h || w > 8192 || h > 8192 || start + bw * bh * size > b.length) {
    throw new Error("the .dds texture is damaged");
  }
  const px = new Uint8Array(w * h * 4);
  const c = new Uint8Array(16);
  const a = new Uint8Array(8);
  for (let by = 0, at = start; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++, at += size) {
      const k = at + size - 8;
      const c0 = d.getUint16(k, true);
      const c1 = d.getUint16(k + 2, true);
      const bits = d.getUint32(k + 4, true);
      [c0, c1].forEach((v, i) => {
        c[i * 4] = (((v >> 11) * 255) / 31) | 0;
        c[i * 4 + 1] = ((((v >> 5) & 63) * 255) / 63) | 0;
        c[i * 4 + 2] = (((v & 31) * 255) / 31) | 0;
        c[i * 4 + 3] = 255;
      });
      const four = five || c0 > c1;
      for (let i = 0; i < 3; i++) {
        c[8 + i] = four ? (2 * c[i] + c[4 + i]) / 3 : (c[i] + c[4 + i]) / 2;
        c[12 + i] = four ? (c[i] + 2 * c[4 + i]) / 3 : 0;
      }
      c[11] = 255;
      c[15] = four ? 255 : 0;
      if (five) {
        a[0] = b[at];
        a[1] = b[at + 1];
        if (a[0] > a[1])
          for (let i = 1; i < 7; i++)
            a[i + 1] = ((7 - i) * a[0] + i * a[1]) / 7;
        else {
          for (let i = 1; i < 5; i++)
            a[i + 1] = ((5 - i) * a[0] + i * a[1]) / 5;
          a[6] = 0;
          a[7] = 255;
        }
      }
      for (let i = 0; i < 16; i++) {
        const x = bx * 4 + (i & 3);
        const y = by * 4 + (i >> 2);
        if (x >= w || y >= h) continue;
        const o = (y * w + x) * 4;
        const j = ((bits >>> (i * 2)) & 3) * 4;
        px[o] = c[j];
        px[o + 1] = c[j + 1];
        px[o + 2] = c[j + 2];
        px[o + 3] = c[j + 3];
        if (five) {
          const bit = i * 3;
          const byte = at + 2 + (bit >> 3);
          px[o + 3] = a[((b[byte] | (b[byte + 1] << 8)) >> (bit & 7)) & 7];
        }
      }
    }
  }
  return { w, h, px };
}

/** A .tga picture, plain or run-length packed, 24 or 32 bits. Rows from the bottom, as it mostly has them. */
export function readTga(b: Uint8Array): Image {
  const kind = b[2];
  const w = b[12] | (b[13] << 8);
  const h = b[14] | (b[15] << 8);
  const n = b[16] / 8;
  const down = (b[17] & 32) !== 0;
  if (
    (kind !== 2 && kind !== 10) ||
    (n !== 3 && n !== 4) ||
    !w ||
    !h ||
    w > 8192 ||
    h > 8192
  ) {
    throw new Error("this kind of .tga can't be read");
  }
  const px = new Uint8Array(w * h * 4);
  let at = 18 + b[0] + (b[1] ? (b[5] | (b[6] << 8)) * Math.ceil(b[7] / 8) : 0);
  const put = (i: number, from: number) => {
    const y = (i / w) | 0;
    const o = ((down ? h - 1 - y : y) * w + (i % w)) * 4;
    px[o] = b[from + 2];
    px[o + 1] = b[from + 1];
    px[o + 2] = b[from];
    px[o + 3] = n === 4 ? b[from + 3] : 255;
  };
  for (let i = 0; i < w * h;) {
    let run = w * h;
    let same = false;
    if (kind === 10) {
      const c = b[at++];
      run = (c & 127) + 1;
      same = c > 127;
    }
    if (at + (same ? n : Math.min(run, w * h - i) * n) > b.length)
      throw new Error("the .tga picture is damaged");
    for (let k = 0; k < run && i < w * h; k++, i++) {
      put(i, at);
      if (!same) at += n;
    }
    if (same) at += n;
  }
  return { w, h, px };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
/** A .png of these rows, each with its filter byte in front. type: 0 gray, 2 color, 6 color with alpha. */
export async function pngFile(
  w: number,
  h: number,
  type: number,
  depth: number,
  raw: Uint8Array,
): Promise<Uint8Array> {
  const packed = new Uint8Array(
    await new Response(
      new Blob([raw as Uint8Array<ArrayBuffer>])
        .stream()
        .pipeThrough(new CompressionStream("deflate")),
    ).arrayBuffer(),
  );
  const chunk = (kind: string, body: Uint8Array) => {
    const out = new Uint8Array(body.length + 12);
    const d = new DataView(out.buffer);
    d.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i);
    out.set(body, 8);
    let c = ~0;
    for (let i = 4; i < body.length + 8; i++)
      c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
    d.setUint32(body.length + 8, ~c >>> 0);
    return out;
  };
  const head = new Uint8Array(13);
  const d = new DataView(head.buffer);
  d.setUint32(0, w);
  d.setUint32(4, h);
  head[8] = depth;
  head[9] = type;
  const parts = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk("IHDR", head),
    chunk("IDAT", packed),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
/** A .png. alpha: keep it, or leave it out. */
export async function writePng(
  { w, h, px }: Image,
  alpha: boolean,
): Promise<Uint8Array> {
  const n = alpha ? 4 : 3;
  const raw = new Uint8Array(h * (w * n + 1));
  for (let y = 0, o = 0; y < h; y++) {
    // each pixel as the change from the one before it: packs much smaller
    raw[o++] = 1;
    for (let x = 0; x < w; x++) {
      for (let i = 0; i < n; i++) {
        const p = (y * w + x) * 4 + i;
        raw[o++] = px[p] - (x ? px[p - 4] : 0);
      }
    }
  }
  return pngFile(w, h, alpha ? 6 : 2, 8, raw);
}
