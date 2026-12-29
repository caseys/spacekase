import { createEncoder } from "wasm-media-encoders/esnext";
import wasm from "wasm-media-encoders/wasm/mp3?url";

/** A .wav as a .mp3 with one channel, a tenth of its size. (What an MP3 adds at its ends doesn't matter: the game fades a loop into itself.) */
interface Wave {
  rate: number;
  samples: Float32Array;
}
export function readWav(b: Uint8Array): Wave | undefined {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 44 || d.getUint32(0) !== 0x52494646) return undefined;
  let kind = 0;
  let channels = 1;
  let rate = 0;
  let bits = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = d.getUint32(at);
    const size = d.getUint32(at + 4, true);
    const from = at + 8;
    if (id === 0x666d7420 && size >= 16 && from + size <= b.length) {
      kind = d.getUint16(from, true);
      channels = d.getUint16(from + 2, true);
      rate = d.getUint32(from + 4, true);
      bits = d.getUint16(from + 14, true);
      if (kind === 0xfffe && size >= 26) kind = d.getUint16(from + 24, true);
    } else if (id === 0x64617461) {
      const step = bits / 8;
      const read: Record<string, (p: number) => number> = {
        "1/8": (p) => d.getUint8(p) / 128 - 1,
        "1/16": (p) => d.getInt16(p, true) / 32768,
        "1/24": (p) => (d.getInt16(p + 1, true) * 256 + b[p]) / 8388608,
        "1/32": (p) => d.getInt32(p, true) / 2147483648,
        "3/32": (p) => d.getFloat32(p, true),
      };
      const one = read[`${kind}/${bits}`];
      if (!one || !channels || channels > 8) return undefined;
      const n = Math.floor(Math.min(size, b.length - from) / (step * channels));
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++)
          sum += one(from + (i * channels + c) * step);
        samples[i] = sum / channels;
      }
      return { rate, samples };
    }
    at = from + size + (size & 1);
  }
  return undefined;
}
let encoder: ReturnType<typeof createEncoder<"audio/mpeg">> | null = null;
/** undefined: it is of a kind that can't be read. */
export async function writeMp3(b: Uint8Array): Promise<Uint8Array | undefined> {
  const wav = readWav(b);
  if (!wav?.samples.length || !(wav.rate >= 8000 && wav.rate <= 192000))
    return undefined;
  const e = await (encoder ??= createEncoder("audio/mpeg", wasm));
  e.configure({ channels: 1, sampleRate: wav.rate, bitrate: 96 });
  const parts: Uint8Array[] = [];
  const CHUNK = 1 << 16;
  for (let i = 0; i < wav.samples.length; i += CHUNK)
    parts.push(e.encode([wav.samples.subarray(i, i + CHUNK)]).slice());
  parts.push(e.finalize().slice());
  return new Uint8Array(
    await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer(),
  );
}
