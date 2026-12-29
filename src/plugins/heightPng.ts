import { widest, type HeightPicture } from "../terrain/pictures";

/**
 * A height picture from a PNG. Read here, not by the browser: that one gives 8 of 16 bits, and may change them to suit the
 * screen. The first channel counts (gray, or red).
 */
const WIDEST = 4096;
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

async function unpacked(parts: Uint8Array<ArrayBuffer>[], size: number) {
  const s = new Blob(parts)
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  const out = new Uint8Array(size);
  let n = 0;
  for (;;) {
    const { done, value } = await s.read();
    if (done) break;
    if (n + value.length > size) {
      void s.cancel();
      break; // more than its size says: not our concern
    }
    out.set(value, n);
    n += value.length;
  }
  if (n < size) throw new Error("it is cut short");
  return out;
}
/** Undo what each row was made of (the PNG standard, section 9): from its neighbors to the left and above. */
function unfilter(raw: Uint8Array, row: number, h: number, step: number) {
  for (let y = 0; y < h; y++) {
    const at = y * (row + 1) + 1;
    const kind = raw[at - 1];
    if (kind > 4) throw new Error("it is damaged");
    if (!kind) continue;
    for (let i = 0; i < row; i++) {
      const a = i >= step ? raw[at + i - step] : 0;
      const b = y ? raw[at + i - row - 1] : 0;
      const c = y && i >= step ? raw[at + i - row - 1 - step] : 0;
      let add = kind === 1 ? a : kind === 2 ? b : (a + b) >> 1;
      if (kind === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      raw[at + i] += add;
    }
  }
}
/** Throws what is wrong with it, to follow "its height picture can't be used: ". */
export async function readHeights(
  bytes: ArrayBuffer,
  most: number,
): Promise<HeightPicture> {
  const v = new DataView(bytes);
  if (v.byteLength < 45 || v.getUint32(0) !== 0x89504e47)
    throw new Error("it isn't a PNG");
  let w = 0;
  let h = 0;
  let bits = 0;
  let channels = 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let at = 8; at + 12 <= v.byteLength;) {
    const n = v.getUint32(at);
    const kind = v.getUint32(at + 4);
    if (at + 12 + n > v.byteLength) throw new Error("it is cut short");
    if (kind === 0x49484452) {
      // IHDR
      w = v.getUint32(at + 8);
      h = v.getUint32(at + 12);
      bits = v.getUint8(at + 16);
      channels = CHANNELS[v.getUint8(at + 17)] ?? 0;
      if (v.getUint8(at + 20)) throw new Error("save it without interlacing");
    } else if (kind === 0x49444154)
      parts.push(new Uint8Array(bytes, at + 8, n)); // IDAT
    at += 12 + n;
  }
  if (!channels || (bits !== 8 && bits !== 16))
    throw new Error("save it as gray, with 8 or 16 bits");
  if (w !== 2 * h) throw new Error("it must be twice as wide as high");
  if (w < 64 || w > WIDEST || w & (w - 1))
    throw new Error(
      `it must be 64, 128, 256, 512, 1024, 2048 or ${WIDEST} wide`,
    );
  const step = (channels * bits) / 8;
  const row = w * step;
  const raw = await unpacked(parts, (row + 1) * h);
  unfilter(raw, row, h, step);
  // Smaller, if it has more points than the game takes: each the middle of a square of them.
  const k = Math.max(1, w / most);
  const out = { w: w / k, h: h / k, data: new Uint16Array((w * h) / k / k) };
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      let sum = 0;
      for (let j = 0; j < k; j++) {
        const from = (y * k + j) * (row + 1) + 1 + x * k * step;
        for (let i = 0; i < k; i++) {
          const o = from + i * step;
          sum += bits === 8 ? raw[o] * 257 : raw[o] * 256 + raw[o + 1];
        }
      }
      out.data[y * out.w + x] = Math.round(sum / k / k);
    }
  }
  // At a pole all of a row is nearly one place: one height, or there would be a needle.
  for (const y of [0, 1, out.h - 2, out.h - 1]) {
    const r = out.data.subarray(y * out.w, (y + 1) * out.w);
    r.fill(Math.round(r.reduce((a, b) => a + b, 0) / out.w));
  }
  return out;
}

/** What picture a world's file names, if any. The file is checked later (sim/worldFile.ts). */
export function heightsOf(file: unknown) {
  const f = file as {
    radius?: unknown;
    ground?: { picture?: unknown };
  } | null;
  const name = f?.ground?.picture;
  return typeof name === "string" && typeof f?.radius === "number"
    ? { name, widest: widest(f.radius * 1000) }
    : null;
}
