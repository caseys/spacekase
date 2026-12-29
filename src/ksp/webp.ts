import encode, { init } from "@jsquash/webp/encode";
import plain from "@jsquash/webp/codec/enc/webp_enc.wasm?url";
import simd from "@jsquash/webp/codec/enc/webp_enc_simd.wasm?url";
import type { Image } from "./image";
import type { How } from "./pictures";

/**
 * A picture as a .webp, a tenth of a .png's size or less. Not by the browser's own encoder: that isn't in every browser, and
 * loses the color of what is transparent.
 */
let ready: Promise<unknown> | null = null;
export async function writeWebp(
  { w, h, px }: Image,
  how: How,
): Promise<Uint8Array> {
  // It is told where its code is: it would look beside itself, and isn't there once the game is built.
  await (ready ??= init({
    locateFile: (f: string) => (f.includes("simd") ? simd : plain),
  }));
  const data = new Uint8ClampedArray(px);
  if (how !== "cut") for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return new Uint8Array(
    await encode(new ImageData(data, w, h), {
      ...(how === "exact"
        ? { quality: 80, use_sharp_yuv: 1 }
        : { quality: 82 }),
      ...(how === "cut" ? { exact: 1, alpha_quality: 85 } : {}),
      method: 3,
    }),
  );
}
