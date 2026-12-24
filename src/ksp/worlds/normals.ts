import { smaller, type Image } from "../image.ts";
import { writeWebp } from "../webp.ts";

const spread = (im: Image, c: number) => {
  let sum = 0;
  let sq = 0;
  const n = im.w * im.h;
  for (let i = 0; i < n; i++) {
    const v = im.px[i * 4 + c];
    sum += v;
    sq += v * v;
  }
  return sq / n - (sum / n) ** 2;
};

/** A normal map as plain red and green (x east, y north) and blue for up, north at the top, small enough to carry. KSP's keep x in alpha, which is told by red hardly changing there. */
export async function normalPicture(im: Image): Promise<Uint8Array> {
  const alpha = spread(im, 3) > spread(im, 0);
  const row = im.w * 4;
  const out = new Uint8Array(im.px.length);
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++) {
      const i = y * row + x * 4;
      const o = (im.h - 1 - y) * row + x * 4;
      const nx = (alpha ? im.px[i + 3] : im.px[i]) / 127.5 - 1;
      const ny = im.px[i + 1] / 127.5 - 1;
      out[o] = (nx + 1) * 127.5;
      out[o + 1] = (ny + 1) * 127.5;
      out[o + 2] = (Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) + 1) * 127.5;
      out[o + 3] = 255;
    }
  return writeWebp(smaller({ w: im.w, h: im.h, px: out }), "exact");
}
