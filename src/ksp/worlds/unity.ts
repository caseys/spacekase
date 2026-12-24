import type { Image } from "../image.ts";
import { readDds } from "../image.ts";

/**
 * Pictures inside a Unity asset bundle (UnityFS, as KSP's texture loader reads them): packs such as OPM keep all theirs in one.
 * Only what is needed is unpacked: the table of blocks, then the blocks a picture lies in. Blocks packed with LZ4 or not at all
 * (not LZMA). Pictures are the `Texture2D` objects, their pixels bottom row first.
 */
/** An LZ4 block: its length is known. */
function lz4(src: Uint8Array, out: Uint8Array) {
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const t = src[i++];
    let n = t >> 4;
    if (n === 15) for (let s = 255; s === 255; n += s) s = src[i++];
    out.set(src.subarray(i, i + n), o);
    i += n;
    o += n;
    if (i >= src.length) break;
    const back = src[i] | (src[i + 1] << 8);
    i += 2;
    let m = t & 15;
    if (m === 15) for (let s = 255; s === 255; m += s) s = src[i++];
    m += 4;
    if (!back || back > o) throw new Error("the bundle is damaged");
    for (let k = 0; k < m; k++, o++) out[o] = out[o - back];
  }
}

interface Block {
  from: number; // where it starts when unpacked
  to: number; // where it starts in the file
  raw: number;
  packed: number;
  how: number;
}
export interface Texture {
  /** Without the hash Unity puts at the end, in lower case. */ name: string;
  w: number;
  h: number;
  format: number;
  mips: number;
  /** Where its pixels are in the unpacked bundle. */ at: number;
  size: number;
}
/** What a picture of each kind takes at its full size, bytes. */
const FULL: Record<number, (w: number, h: number) => number> = {
  1: (w, h) => w * h,
  3: (w, h) => w * h * 3,
  4: (w, h) => w * h * 4,
  5: (w, h) => w * h * 4,
  10: (w, h) => Math.ceil(w / 4) * Math.ceil(h / 4) * 8,
  12: (w, h) => Math.ceil(w / 4) * Math.ceil(h / 4) * 16,
  63: (w, h) => w * h,
};
const WIDEST = 8192;
const MOST_BLOCK = 64 * 1024 * 1024;
const MOST_INFO = 64 * 1024 * 1024;
const MOST_BLOCKS = 200_000;
const MOST_THINGS = 100_000;
const BAD = "the bundle is damaged";

const text = (b: Uint8Array, at: number) => {
  let e = at;
  while (e < b.length && b[e]) e++;
  if (e >= b.length) throw new Error(BAD);
  return [new TextDecoder().decode(b.subarray(at, e)), e + 1] as const;
};
const unpack = (src: Uint8Array, raw: number, how: number) => {
  if (how === 0) return src;
  if (how !== 2 && how !== 3)
    throw new Error("the bundle is packed in a way that can't be read here");
  if (raw > MOST_BLOCK) throw new Error(BAD);
  const out = new Uint8Array(raw);
  lz4(src, out);
  return out;
};

export class Bundle {
  private blocks: Block[] = [];
  private last = -1;
  private lastRaw: Uint8Array = new Uint8Array();
  private base = 0; // where the objects' data starts in the serialized file
  private total = 0;
  private nodes: { at: number; size: number; path: string }[] = [];
  textures: Texture[] = [];
  private file: Uint8Array;
  constructor(private b: Uint8Array) {
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const [sign, a] = text(b, 0);
    if (sign !== "UnityFS") throw new Error("it isn't a Unity bundle");
    let p = a + 4;
    p = text(b, text(b, p)[1])[1];
    if (p + 20 > b.length) throw new Error(BAD);
    const packed = d.getUint32(p + 8);
    const raw = d.getUint32(p + 12);
    const flags = d.getUint32(p + 16);
    p = (p + 20 + 15) & ~15;
    const at = flags & 0x80 ? b.length - packed : p;
    if (
      packed > b.length ||
      at < 0 ||
      at + packed > b.length ||
      raw > MOST_INFO
    )
      throw new Error(BAD);
    const info = unpack(b.subarray(at, at + packed), raw, flags & 63);
    let data = flags & 0x80 ? p : at + packed;
    if (flags & 0x200) data = (data + 15) & ~15;
    const v = new DataView(info.buffer, info.byteOffset, info.byteLength);
    let q = 16;
    const n = v.getInt32(q);
    q += 4;
    if (n < 0 || n > MOST_BLOCKS || q + n * 10 + 4 > info.length)
      throw new Error(BAD);
    for (let i = 0, from = 0; i < n; i++, q += 10) {
      const raw = v.getUint32(q);
      const packed = v.getUint32(q + 4);
      if (raw > MOST_BLOCK || data + packed > b.length) throw new Error(BAD);
      this.blocks.push({
        from,
        to: data,
        raw,
        packed,
        how: v.getUint16(q + 8) & 63,
      });
      from += raw;
      data += packed;
    }
    this.total = this.blocks.length
      ? this.blocks[this.blocks.length - 1].from +
        this.blocks[this.blocks.length - 1].raw
      : 0;
    const files = v.getInt32(q);
    q += 4;
    if (files < 0 || files > 1000) throw new Error(BAD);
    for (let i = 0; i < files; i++) {
      if (q + 20 > info.length) throw new Error(BAD);
      const [path, end] = text(info, q + 20);
      this.nodes.push({
        at: Number(v.getBigInt64(q)),
        size: Number(v.getBigInt64(q + 8)),
        path,
      });
      q = end;
    }
    // the first file in it holds the objects
    this.file = this.read(0, Math.min(8192, this.total));
    this.objects();
  }
  /** Bytes of the unpacked bundle, from there. */
  read(from: number, length: number) {
    if (from < 0 || length < 0 || from + length > this.total)
      throw new Error(BAD);
    const out = new Uint8Array(length);
    for (let i = 0; i < this.blocks.length; i++) {
      const k = this.blocks[i];
      if (k.from + k.raw <= from || k.from >= from + length) continue;
      if (this.last !== i) {
        this.lastRaw = unpack(
          this.b.subarray(k.to, k.to + k.packed),
          k.raw,
          k.how,
        );
        this.last = i;
      }
      const s = Math.max(from, k.from);
      const e = Math.min(from + length, k.from + k.raw);
      out.set(this.lastRaw.subarray(s - k.from, e - k.from), s - from);
    }
    return out;
  }
  private objects() {
    if (this.file.length < 20) throw new Error(BAD);
    const v = new DataView(this.file.buffer);
    const version = v.getUint32(8);
    if (version < 19 || version > 21)
      throw new Error("this Unity version's files can't be read here");
    const size = v.getUint32(0) + 64;
    if (size > MOST_INFO) throw new Error(BAD);
    const meta = this.read(0, Math.min(size, this.total));
    this.base = v.getUint32(12);
    const m = new DataView(meta.buffer);
    const [, afterVersion] = text(meta, 20);
    const tree = meta[afterVersion + 4];
    let q = afterVersion + 5;
    const kinds: number[] = [];
    const types = m.getInt32(q, true);
    if (types < 0 || types > 10_000) throw new Error(BAD);
    let at = q + 4;
    for (let j = 0; j < types; j++) {
      if (at + 40 > meta.length) throw new Error(BAD);
      const kind = m.getInt32(at, true);
      kinds.push(kind);
      at += 7 + (kind === 114 ? 16 : 0) + 16;
      if (tree) at += 8 + m.getInt32(at, true) * 32 + m.getInt32(at + 4, true);
      if (version >= 21) at += 4 + m.getInt32(at, true) * 4;
    }
    q = at;
    const count = m.getInt32(q, true);
    q += 4;
    if (count < 0 || count > MOST_THINGS) throw new Error(BAD);
    let before = -1;
    for (let i = 0; i < count; i++) {
      q = (q + 3) & ~3;
      if (q + 20 > meta.length) throw new Error(BAD);
      const start = m.getUint32(q + 8, true);
      const size = m.getUint32(q + 12, true);
      q += 20;
      // the objects lie one after another
      if (start < before) throw new Error(BAD);
      before = start;
      if (
        kinds[m.getInt32(q - 4, true)] === 28 &&
        this.textures.length < 10_000
      )
        this.texture(start, size);
    }
  }
  /** A Texture2D: its name, size and kind, then the pixels with all their smaller copies, here or in a file of the bundle's. */
  private texture(start: number, size: number) {
    const at = this.base + start;
    if (at < 0 || at + Math.min(size, 256) > this.total) return;
    const d = this.read(at, Math.min(size, 256));
    const v = new DataView(d.buffer);
    const n = v.getUint32(0, true);
    if (n > 120) return;
    const name = new TextDecoder().decode(d.subarray(4, 4 + n));
    const p = ((4 + n + 3) & ~3) + 8; // after a fallback format and two flags
    if (p + 76 > d.length) return;
    const w = v.getInt32(p, true);
    const h = v.getInt32(p + 4, true);
    const bytes = v.getInt32(p + 8, true);
    const format = v.getInt32(p + 12, true);
    // The settings between (a fixed size here) end with the size of the image, or 0 where it is kept apart: a check of the layout.
    const inline = v.getInt32(p + 68, true);
    if (inline !== bytes && inline !== 0) return;
    if (!(w >= 1 && w <= WIDEST && h >= 1 && h <= WIDEST) || !FULL[format])
      return;
    const least = FULL[format](w, h);
    let from = at + p + 72;
    if (!inline) {
      const o = this.streamed(at + p + 72 + 0);
      if (o === undefined) return;
      from = o;
    }
    if (bytes < least || from < 0 || from + least > this.total) return;
    this.textures.push({
      name: name.replace(/-[0-9a-f]{32}$/, "").toLowerCase(),
      w,
      h,
      format,
      mips: v.getInt32(p + 16, true),
      at: from,
      size: Math.min(bytes, this.total - from),
    });
  }
  /** Where a picture kept in a file of its own is: its place in the bundle, by the name of that file. */
  private streamed(at: number): number | undefined {
    if (at + 24 > this.total) return undefined;
    const d = this.read(at, 24 + 256 > this.total - at ? this.total - at : 280);
    const v = new DataView(d.buffer);
    for (const wide of [false, true]) {
      const k = wide ? 8 : 4;
      const len = v.getUint32(k + 4, true);
      if (len > 200 || k + 8 + len > d.length) continue;
      const path = new TextDecoder().decode(d.subarray(k + 8, k + 8 + len));
      const offset = wide
        ? Number(v.getBigUint64(0, true))
        : v.getUint32(0, true);
      const node = this.nodes.find((x) =>
        path.endsWith(x.path.split("/").pop()!),
      );
      if (node && path.startsWith("archive:")) return node.at + offset;
    }
    return undefined;
  }

  /** A picture as pixels, bottom row first. */
  picture(t: Texture): Image {
    const least = FULL[t.format]?.(t.w, t.h);
    if (!least || t.w > WIDEST || t.h > WIDEST || t.size < least)
      throw new Error("the picture is damaged");
    const raw = this.read(t.at, t.size);
    if (t.format === 10 || t.format === 12) return dds(t, raw);
    const step = { 1: 1, 63: 1, 3: 3, 4: 4, 5: 4 }[t.format]!;
    const px = new Uint8Array(t.w * t.h * 4);
    for (let i = 0; i < t.w * t.h; i++) {
      const s = i * step;
      const c =
        step === 1
          ? [raw[s], raw[s], raw[s], 255]
          : step === 3
            ? [raw[s], raw[s + 1], raw[s + 2], 255]
            : t.format === 4
              ? [raw[s], raw[s + 1], raw[s + 2], raw[s + 3]]
              : [raw[s + 1], raw[s + 2], raw[s + 3], raw[s]];
      px.set(c, i * 4);
    }
    return { w: t.w, h: t.h, px };
  }
}

/** DXT as a .dds, which the part converter's reader takes. */
function dds(t: Texture, raw: Uint8Array): Image {
  const head = new Uint8Array(128);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x20534444, true);
  v.setUint32(12, t.h, true);
  v.setUint32(16, t.w, true);
  v.setUint32(28, Math.max(1, t.mips), true);
  head.set(new TextEncoder().encode(t.format === 10 ? "DXT1" : "DXT5"), 84);
  const all = new Uint8Array(128 + raw.length);
  all.set(head);
  all.set(raw, 128);
  return readDds(all);
}
