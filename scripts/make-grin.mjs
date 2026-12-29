// Writes plugins/farther/worlds/grin-height.png and grin-color.png: a moon with a face, as an example of a world from pictures.
// Run: node scripts/make-grin.mjs
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

/** rows: the bytes of each row. kind: 0 gray, 2 red, green and blue. */
function png(file, w, h, bits, kind, rows) {
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, "latin1");
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([bits, kind, 0, 0, 0], 8);
  // Each row as what it differs by from the one above (filter 2): smaller.
  const raw = rows.map((r, y) =>
    Buffer.from([2, ...r.map((v, i) => (v - (y ? rows[y - 1][i] : 0)) & 255)]),
  );
  writeFileSync(
    new URL(`../plugins/farther/worlds/${file}`, import.meta.url),
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
      chunk("IHDR", head),
      chunk("IDAT", deflateSync(Buffer.concat(raw), { level: 9 })),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Slow waves, so it isn't a billiard ball. */
const waves = ([x, y, z]) =>
  (Math.sin(3.1 * x + 1.3 * Math.sin(4.2 * z) + 0.4) +
    Math.sin(4.3 * y + 1.1 * Math.sin(3.7 * x) + 2.1) +
    Math.sin(3.7 * z + 1.2 * Math.sin(4.9 * y) + 4.0)) /
  3;

/** What is there: how deep in an eye or the mouth, how much of a cheek or the nose. It looks at its planet: toward -X, which is longitude 180, where the picture's two ends meet. */
function face(d) {
  const [x, y, z] = d;
  if (x > 0) return { eye: 0, rim: 0, mouth: 0, cheek: 0, nose: 0 };
  // Angles across and up from the middle of the face.
  const u = Math.atan2(z, -x);
  const v = Math.asin(y);
  const eyeAt = Math.hypot((Math.abs(u) - 0.34) / 0.13, (v - 0.27) / 0.2);
  const r = Math.hypot(u, v - 0.12);
  const low = Math.atan2(-(v - 0.12), Math.abs(u)); // from level with the middle to straight down
  const line = Math.abs(r - 0.6);
  const ends = smooth(0.3, 0.42, low);
  return {
    eye: 1 - smooth(0.75, 1, eyeAt),
    rim: smooth(0.85, 1.05, eyeAt) * (1 - smooth(1.1, 1.5, eyeAt)),
    mouth: (1 - smooth(0.035, 0.075, line)) * ends,
    cheek: 1 - smooth(0, 0.17, Math.hypot(Math.abs(u) - 0.66, v + 0.06)),
    nose: 1 - smooth(0, 0.11, Math.hypot(u, v - 0.06)),
  };
}
/** The direction of a point of a picture w wide: longitude 0 in the middle, north up. */
function towards(x, y, w, h) {
  const lon = ((x + 0.5) / w - 0.5) * 2 * Math.PI;
  const lat = (0.5 - (y + 0.5) / h) * Math.PI;
  return [
    Math.cos(lat) * Math.cos(lon),
    Math.sin(lat),
    -Math.cos(lat) * Math.sin(lon),
  ];
}
const rows = (w, h, f) =>
  Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => f(towards(x, y, w, h))).flat(),
  );

png(
  "grin-height.png",
  512,
  256,
  16,
  0,
  rows(512, 256, (d) => {
    const f = face(d);
    const v =
      0.55 +
      0.1 * waves(d) -
      0.42 * f.eye +
      0.12 * f.rim -
      0.4 * f.mouth +
      0.2 * f.cheek +
      0.25 * f.nose;
    const n = Math.round(Math.min(1, Math.max(0, v)) * 65535);
    return [n >> 8, n & 255];
  }),
);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
png(
  "grin-color.png",
  1024,
  512,
  8,
  2,
  rows(1024, 512, (d) => {
    const f = face(d);
    let c = mix([238, 196, 92], [214, 158, 66], 0.5 + 0.5 * waves(d));
    c = mix(c, [233, 128, 112], f.cheek * 0.8);
    c = mix(c, [250, 220, 140], Math.max(f.nose, f.rim) * 0.6);
    c = mix(c, [62, 40, 44], Math.max(f.eye, f.mouth));
    return c.map(Math.round);
  }),
);
