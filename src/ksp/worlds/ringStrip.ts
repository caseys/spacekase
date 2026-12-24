import type { Image } from "../image.ts";

/** How many points a ring's strip has from its inside to its outside. */
const ACROSS = 256;

/**
 * A ring's picture as a strip, 256 across: the longer side of the picture is from the inside out (a square one: its width),
 * and each point is the mean of what lies across it, its colors weighted by how thick it is there. A picture with no
 * clearness in it (all of it opaque) gives its brightness as thickness.
 */
export function stripOf(im: Image): Image {
  const along = im.w >= im.h ? im.w : im.h;
  const across = im.w >= im.h ? im.h : im.w;
  const at = (i: number, j: number) =>
    (im.w >= im.h ? j * im.w + i : i * im.w + j) * 4;
  let clear = false;
  for (let k = 3; k < im.px.length && !clear; k += 4) clear = im.px[k] < 250;
  const px = new Uint8Array(ACROSS * 2 * 4);
  for (let x = 0; x < ACROSS; x++) {
    const i0 = Math.floor((x * along) / ACROSS);
    const i1 = Math.max(i0 + 1, Math.floor(((x + 1) * along) / ACROSS));
    const sum = [0, 0, 0];
    let weight = 0;
    let thick = 0;
    let n = 0;
    for (let i = i0; i < i1; i++)
      for (let j = 0; j < across; j++) {
        const o = at(i, j);
        const t = clear
          ? im.px[o + 3] / 255
          : (0.3 * im.px[o] + 0.59 * im.px[o + 1] + 0.11 * im.px[o + 2]) / 255;
        for (let c = 0; c < 3; c++) sum[c] += im.px[o + c] * t;
        weight += t;
        thick += t;
        n++;
      }
    for (const row of [0, 1]) {
      const o = (row * ACROSS + x) * 4;
      for (let c = 0; c < 3; c++)
        px[o + c] = weight > 0 ? Math.round(sum[c] / weight) : 0;
      px[o + 3] = Math.round((thick / n) * 255);
    }
  }
  return { w: ACROSS, h: 2, px };
}
