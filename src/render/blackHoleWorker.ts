/// <reference lib="webworker" />
// Paints the gas round the black hole once: how thick it is, by angle (across) and radius (down), one byte each.

const fract = (x: number) => x - Math.floor(x);
function hash(x: number, y: number, z: number) {
  let a = fract(x * 0.1031);
  let b = fract(y * 0.103);
  let c = fract(z * 0.0973);
  const d = a * (b + 33.33) + b * (a + 33.33) + c * (c + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
}
function noise(x: number, y: number, z: number) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const ease = (f: number) => f * f * (3 - 2 * f);
  const u = ease(x - i);
  const v = ease(y - j);
  const w = ease(z - k);
  const row = (b: number, c: number) => {
    const p = hash(i, j + b, k + c);
    return p + (hash(i + 1, j + b, k + c) - p) * u;
  };
  const side = (c: number) => {
    const p = row(0, c);
    return p + (row(1, c) - p) * v;
  };
  const p = side(0);
  return p + (side(1) - p) * w;
}
function fbm(x: number, y: number, z: number) {
  let sum = 0;
  let amp = 0.5;
  for (let o = 0; o < 5; o++) {
    sum += amp * noise(x, y, z);
    x = x * 2.03 + 7.1;
    y = y * 2.03 + 7.1;
    z = z * 2.03 + 7.1;
    amp *= 0.5;
  }
  return sum;
}
onmessage = (
  e: MessageEvent<{ W: number; H: number; from: number; to: number }>,
) => {
  const { W, H, from, to } = e.data;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const r = from + ((to - from) * (y + 0.5)) / H;
    for (let x = 0; x < W; x++) {
      const a = ((x + 0.5) / W) * 2 * Math.PI;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const g =
        fbm(c * r * 0.55, s * r * 0.55, r * 2.6) * 0.55 +
        fbm(c * 2.2, s * 2.2, r * 7) * 0.45;
      out[y * W + x] = 255 * Math.min(1, g);
    }
  }
  postMessage(out, { transfer: [out.buffer] });
};
