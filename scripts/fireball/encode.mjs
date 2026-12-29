import { readFileSync, writeFileSync } from "node:fs";
const b = readFileSync("out/final.f32");
const a = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
const W = 2048;
for (const [lo, hi] of [
  [0.01, 0.03],
  [0.03, 0.1],
  [0.1, 0.3],
  [0.3, 1],
  [1, 3],
  [3, 10],
  [10, 30],
  [30, 60],
  [60, 120],
]) {
  let n = 0,
    g = 0,
    bl = 0,
    o = 0;
  for (let i = 0; i < W * W; i++) {
    const r = a[i * 4];
    if (r >= lo && r < hi) {
      n++;
      g += a[i * 4 + 1] / r;
      bl += a[i * 4 + 2] / r;
      o += a[i * 4 + 3];
    }
  }
  console.log(
    lo,
    hi,
    n,
    (g / n).toFixed(3),
    (bl / n).toFixed(3),
    (o / n).toFixed(2),
  );
}
const px = Buffer.alloc(W * W * 3);
let edge = 0;
for (let i = 0; i < W * W; i++) {
  const x = (i % W) % 256,
    y = ((i / W) | 0) % 256;
  const f = Math.min(1, Math.min(x, y, 255 - x, 255 - y) / 14); // each picture fades out at its own rim: no lines when filtered
  if (f === 0) edge = Math.max(edge, a[i * 4 + 3]);
  px[i * 3] = Math.min(
    255,
    (Math.log2(1 + Math.max(0, a[i * 4]) * f) / 7) * 255 + 0.5,
  );
  px[i * 3 + 1] = Math.min(255, a[i * 4 + 3] * f * 255 + 0.5);
  px[i * 3 + 2] = px[i * 3];
}
console.log("rim opacity", edge);
writeFileSync(
  "out/atlas.ppm",
  Buffer.concat([Buffer.from(`P6 ${W} ${W} 255\n`), px]),
);
