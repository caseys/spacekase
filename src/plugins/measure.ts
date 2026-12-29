/**
 * How big a mod's files get when they are opened, told before they are: a file of a few KB can open into gigabytes and take
 * the tab down. Pictures and models by what their headers say, a zip's files by the bytes as they are unpacked. Used as a mod
 * is added (install.ts) and by the worker that converts KSP packs.
 */
/** One file that can't be taken. A mod goes without it, if it can. */
export class LeaveOut extends Error {}

/** A picture of ours, pixels a side: twice the widest the game has a use for. */
const SIDE = 8192;
/** Pixels of all pictures in one model: 32 of 2048 by 2048, half a gigabyte once opened. */
const MODEL_PIXELS = 2 ** 27;
/** Points of a model, each time one of its shapes is shown counted again. The biggest of ours has 150,000. */
const POINTS = 2_000_000;
/** Bytes of a model's shapes and movements, unpacked: 2 million points with all they can have come to half of it. */
const OPEN = 256 * 1024 * 1024;
/** Of what a model says of itself. */
const WORDS = 16 * 1024 * 1024;
/** Pixels of a picture in a KSP pack: planet packs have them of 16,384 by 8192. */
const KSP_PIXELS = 2 ** 27;

const view = (b: Uint8Array) =>
  new DataView(b.buffer, b.byteOffset, b.byteLength);
interface Size {
  w: number;
  h: number;
}
function jpegSize(b: Uint8Array): Size | null {
  const d = view(b);
  for (let at = 2; at + 9 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const kind = b[at + 1];
    if (kind === 0xff) at++;
    // (the frame's header, whichever way it is packed: C4, C8 and CC are other things)
    else if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind))
      return { w: d.getUint16(at + 7), h: d.getUint16(at + 5) };
    else at += 2 + d.getUint16(at + 2);
  }
  return null;
}
function webpSize(b: Uint8Array): Size | null {
  const d = view(b);
  const kind = d.getUint32(12);
  if (kind === 0x56503858)
    return {
      w: (d.getUint32(24, true) & 0xffffff) + 1,
      h: (d.getUint32(26, true) >>> 8) + 1,
    };
  if (kind === 0x56503820)
    return {
      w: d.getUint16(26, true) & 0x3fff,
      h: d.getUint16(28, true) & 0x3fff,
    };
  if (kind !== 0x5650384c || b[20] !== 0x2f) return null;
  const bits = d.getUint32(21, true);
  return { w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 };
}
/** A .ktx2 is one flat picture, and its copies unpack to no more than its pixels can take. */
function ktxSize(b: Uint8Array): Size | null {
  const d = view(b);
  const [w, h, deep, layers, faces, copies] = [20, 24, 28, 32, 36, 40].map(
    (at) => d.getUint32(at, true),
  );
  if (deep || layers > 1 || faces !== 1 || copies > 16) return null;
  if (b.length < 80 + copies * 24) return null;
  for (let i = 0; i < copies; i++)
    if (Number(d.getBigUint64(80 + i * 24 + 16, true)) > (w + 4) * (h + 4) * 16)
      return null;
  return { w, h };
}
/** The size of a .png, .jpg, .webp or .ktx2, from its header. null: it is none of these. */
export function pictureSize(b: Uint8Array): Size | null {
  if (b.length < 30) return null;
  const d = view(b);
  const start = d.getUint32(0);
  const s =
    start === 0x89504e47
      ? d.getUint32(12) === 0x49484452
        ? { w: d.getUint32(16), h: d.getUint32(20) }
        : null
      : start >>> 8 === 0xffd8ff
        ? jpegSize(b)
        : start === 0x52494646 && d.getUint32(8) === 0x57454250
          ? webpSize(b)
          : start === 0xab4b5458 && b.length >= 80
            ? ktxSize(b)
            : null;
  return s?.w && s.h ? s : null;
}
function ours(b: Uint8Array, name: string): number {
  const s = pictureSize(b);
  if (!s)
    throw new LeaveOut(`${name} isn't a PNG, JPEG or WebP picture we can read`);
  if (Math.max(s.w, s.h) > SIDE)
    throw new LeaveOut(
      `${name} is ${s.w} by ${s.h} pixels, over ${SIDE} by ${SIDE}`,
    );
  return s.w * s.h;
}
/** A picture of a mod for this game. */
export const checkPicture = async (file: string, b: Blob) =>
  void ours(new Uint8Array(await b.arrayBuffer()), file);
/** One of a KSP pack's, before the browser opens it. */
export function kspPicture(b: Uint8Array): Size {
  const s = pictureSize(b);
  if (!s) throw new Error("it isn't a .png or .jpg picture");
  if (s.w * s.h > KSP_PIXELS)
    throw new Error(`the picture is too big: ${s.w} by ${s.h} pixels`);
  return s;
}

const COMPONENTS: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};
const BYTES: Record<number, number> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};
/** What a model says of itself, and its bytes. The loader takes the last of each, so there may be only one. */
function apart(b: Uint8Array) {
  const d = view(b);
  const chunk = (kind: number) => {
    let found: Uint8Array | undefined;
    for (let at = 12; at + 8 <= b.length;) {
      const n = d.getUint32(at, true);
      if (d.getUint32(at + 4, true) === kind) {
        if (found) throw new Error("more than one of a kind");
        found = b.subarray(at + 8, at + 8 + n);
      }
      at += 8 + n;
    }
    return found;
  };
  const words = chunk(0x4e4f534a)!;
  if (words.length > WORDS) return null;
  return {
    j: JSON.parse(new TextDecoder().decode(words)),
    bin: chunk(0x004e4942) ?? new Uint8Array(),
  };
}
const written = (uri: string) => {
  const m = /^data:[^,]*;base64,/.exec(uri);
  if (!m) throw new Error("not base64");
  return Uint8Array.from(atob(uri.slice(m[0].length)), (c) => c.charCodeAt(0));
};
function weigh(file: string, j: any, bin: Uint8Array) {
  const count = (n: unknown) => {
    if (!Number.isSafeInteger(n) || (n as number) < 0)
      throw new Error("not a count");
    return n as number;
  };
  let open = 0;
  for (const a of j.accessors ?? [])
    open += count(a.count) * COMPONENTS[a.type] * BYTES[a.componentType];
  // (a packed piece says how much it is unpacked)
  for (const v of j.bufferViews ?? [])
    for (const x of Object.values<any>(v.extensions ?? {}))
      if (x?.count !== undefined) open += count(x.count) * count(x.byteStride);
  if (!(open <= OPEN)) {
    if (Number.isNaN(open)) throw new Error("not a kind of number");
    throw new LeaveOut(
      `${file} opens to ${Math.round(open / 2 ** 20)} MB of shapes, over ${OPEN / 2 ** 20}`,
    );
  }
  const shapes = (j.meshes ?? []).map((m: any) =>
    m.primitives.reduce(
      (n: number, p: any) =>
        n +
        Math.max(
          j.accessors?.[p.attributes?.POSITION]?.count ?? 0,
          j.accessors?.[p.indices]?.count / 6 || 0, // (few points, drawn over and over)
        ),
      0,
    ),
  );
  let points = 0;
  for (const n of j.nodes ?? []) {
    if (n.mesh === undefined) continue;
    const many = Object.values<any>(
      n.extensions?.EXT_mesh_gpu_instancing?.attributes ?? {},
    ).map((a) => j.accessors?.[a]?.count ?? 1);
    points += (shapes[n.mesh] ?? 0) * Math.max(1, ...many);
  }
  if (points > POINTS)
    throw new LeaveOut(
      `${file} has ${(points / 1e6).toFixed(1)} million points, over ${POINTS / 1e6} million`,
    );
  const buffers = new Map<number, Uint8Array>();
  const buffer = (i: number) => {
    const { uri } = j.buffers[i];
    if (!buffers.has(i))
      buffers.set(i, uri === undefined ? bin : written(String(uri)));
    return buffers.get(i)!;
  };
  let pixels = 0;
  for (const im of j.images ?? []) {
    const v = j.bufferViews?.[im.bufferView];
    const at = v?.byteOffset ?? 0;
    pixels += ours(
      im.uri === undefined
        ? buffer(v.buffer).subarray(at, at + v.byteLength)
        : written(String(im.uri)),
      `A picture in ${file}`,
    );
  }
  if (pixels > MODEL_PIXELS)
    throw new LeaveOut(
      `${file} has ${Math.round(pixels / 1e6)} million pixels of pictures, over ${Math.round(MODEL_PIXELS / 1e6)}`,
    );
}
/** A model must hold all it needs (one that points elsewhere would fetch from there every time the game loads), and be of a size to open. */
export async function checkModel(file: string, blob: Blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  if (b.length < 20 || view(b).getUint32(0, true) !== 0x46546c67)
    throw new Error(`${file} isn't a .glb model`);
  let glb: ReturnType<typeof apart>;
  try {
    glb = apart(b);
  } catch (e) {
    throw new Error(`${file} is damaged`, { cause: e });
  }
  if (!glb)
    throw new LeaveOut(`${file} says over ${WORDS / 2 ** 20} MB of itself`);
  const { j, bin } = glb;
  for (const x of [...(j?.buffers ?? []), ...(j?.images ?? [])])
    if (x?.uri && !String(x.uri).startsWith("data:"))
      throw new Error(
        `${file} uses a file outside itself. Export it with everything inside`,
      );
  try {
    weigh(file, j, bin);
  } catch (e) {
    if (e instanceof LeaveOut) throw e;
    throw new Error(`${file} is damaged`, { cause: e });
  }
}

/** One file out of a zip (get hands its bytes on), given up on once it is past `most`: what the zip says of its size isn't taken for it. count: told of the bytes as they come; it may throw. */
export async function unzipped(
  get: (to: WritableStream<Uint8Array>) => Promise<unknown>,
  name: string,
  most: number,
  count: (bytes: number) => void = () => {},
): Promise<Uint8Array<ArrayBuffer>[]> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let done = 0;
  let no: Error | undefined;
  const to = new WritableStream<Uint8Array>({
    write(chunk) {
      done += chunk.length;
      try {
        if (done > most) throw new Error(`${name} is too big`);
        count(chunk.length);
      } catch (e) {
        throw (no = e as Error);
      }
      chunks.push(chunk.slice());
    },
  });
  try {
    await get(to);
  } catch (e) {
    throw no ?? e;
  }
  return chunks;
}
