/**
 * Where people live on Tellus, as it shows from orbit at night: the cities with their suburbs, the towns round them, the
 * roads between them and villages along the coasts and over the lowlands. Only the cities and the small towns
 * are really there; the rest is for far off alone (render/nightLights.ts). Pure maths, the same every time.
 */
import { WIDER } from "../config";
import { BODIES } from "../sim/bodies";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { cities, natural } from "./height";
import { alongOf, towns } from "./towns";

/** Texels round the equator, and from pole to pole. */
export const NIGHT_W = 4096;
export const NIGHT_H = NIGHT_W / 2;

const R = BODIES[0].radius;
/** m, a texel at the equator. */
export const NIGHT_TEXEL = (2 * Math.PI * R) / NIGHT_W;

/** Two towns no further apart than this have a road between them, m. */
const ROAD = 130_000;

/** Two numbers a texel: how lit it is, and how much of it is a city or a town. */
export function nightMap(): Uint8Array {
  const sum = new Float32Array(NIGHT_W * NIGHT_H);
  let s = 0x51ab3e7;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** Light of this strength at d, fading over r m. */
  const glow = (d: Vec3, r: number, strength: number) => {
    const y = (Math.asin(d[1]) / Math.PI + 0.5) * NIGHT_H - 0.5;
    const x = (Math.atan2(d[2], d[0]) / (2 * Math.PI) + 0.5) * NIGHT_W - 0.5;
    const squeeze = Math.max(0.1, Math.sqrt(1 - d[1] * d[1])); // texels are narrower away from the equator
    const px = Math.max(0.6, r / NIGHT_TEXEL);
    const ny = Math.ceil(px * 2.2);
    const nx = Math.ceil((px * 2.2) / squeeze);
    for (let j = Math.floor(y) - ny; j <= Math.floor(y) + ny + 1; j++) {
      if (j < 0 || j >= NIGHT_H) continue;
      for (let i = Math.floor(x) - nx; i <= Math.floor(x) + nx + 1; i++) {
        const q = Math.hypot((i - x) * squeeze, j - y) / px;
        sum[j * NIGHT_W + ((i + NIGHT_W) % NIGHT_W)] +=
          strength * Math.exp(-q * q);
      }
    }
  };
  /** People live here: dry, not high up, not at the poles. */
  const livable = (d: Vec3) => {
    if (Math.abs(d[1]) > 0.86) return false;
    const { h } = natural(0, d, R);
    return h > 3 && h < 900;
  };
  /** m metres from d, any way. */
  const round = (d: Vec3, m: number): Vec3 => {
    const a = rnd() * 2 * Math.PI;
    const east = norm([-d[2], 0, d[0]]);
    const north: Vec3 = [
      d[1] * east[2],
      d[2] * east[0] - d[0] * east[2],
      -d[1] * east[0],
    ];
    return norm(
      add(
        d,
        add(
          scale(east, (Math.cos(a) * m) / R),
          scale(north, (Math.sin(a) * m) / R),
        ),
      ),
    );
  };
  const town = (d: Vec3, big: number) => {
    if (livable(d)) glow(d, 500 + 1500 * big, 0.2 + 0.55 * big);
  };

  const all = cities();
  for (const c of all) {
    glow(c.dir, c.r * 0.75, 1);
    glow(c.dir, c.r * 2.4, 0.35); // suburbs
    const towns = c.major ? 260 : 90;
    const reach = c.major ? 85_000 : 45_000;
    for (let i = 0; i < towns; i++)
      town(round(c.dir, c.r + reach * rnd() ** 1.8), rnd() ** 3);
  }

  /** How settled a place is, 0 to 1: whole regions are and others are wild; more so near the cities and by the sea. */
  const settled = (d: Vec3, aux: number) => {
    const region =
      Math.sin(d[0] * 5.1 + 1.3) +
      Math.sin(d[1] * 6.3 + d[0] * 2.7 + 4) +
      Math.sin(d[2] * 5.7 - d[1] * 3.1 + 2.2) +
      0.7 * Math.sin(d[0] * 13.7 - d[2] * 11.9);
    const closest = all.reduce((m, c) => Math.max(m, dot(c.dir, d)), -1);
    const away = Math.acos(Math.min(1, closest)) * R;
    const wild = Math.min(1, Math.max(0, 0.35 + region * 0.35));
    return Math.min(
      1,
      0.75 * Math.exp(-away / 120_000) +
        wild * (0.2 + 0.6 * Math.exp(-aux / 0.04)),
    );
  };
  const anywhere = (): Vec3 => {
    const y = rnd() * 1.72 - 0.86;
    const a = rnd() * 2 * Math.PI;
    const q = Math.sqrt(1 - y * y);
    return [q * Math.cos(a), y, q * Math.sin(a)];
  };

  // The small towns, each with its own villages. Roads join them and the cities.
  const hubs: { dir: Vec3 }[] = [...all, ...towns()];
  for (const c of towns()) {
    const { dir, r } = c;
    const big = (r - 450) / 650;
    // (As long as it is, along its highway.)
    const way = scale(alongOf(c), (r * 0.5) / R);
    for (const k of [-1, 0, 1])
      glow(norm(add(dir, scale(way, k))), r * 0.5, 0.75);
    glow(dir, r * 2, 0.12);
    for (let k = 0, n = 6 + 26 * big; k < n; k++)
      town(round(dir, 2000 + 22_000 * rnd() ** 1.6), 0.5 * rnd() ** 2);
  }

  // A road winds from a to b, with a town here and there. It stops at the water.
  const road = (a: { dir: Vec3 }, b: { dir: Vec3 }) => {
    const m = len(sub(a.dir, b.dir)) * R;
    const n = Math.ceil(m / (NIGHT_TEXEL * 0.8));
    const side = norm([
      a.dir[1] * b.dir[2] - a.dir[2] * b.dir[1],
      a.dir[2] * b.dir[0] - a.dir[0] * b.dir[2],
      a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0],
    ]);
    const waves = [1, 2, 3, 5, 9].map((k) => [
      k,
      ((rnd() - 0.5) * 0.1 * m) / R / k,
    ]);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const off = waves.reduce(
        (o, [k, w]) => o + w * Math.sin(Math.PI * k * t),
        0,
      );
      const d = norm(
        add(add(scale(a.dir, 1 - t), scale(b.dir, t)), scale(side, off)),
      );
      if (!livable(d)) continue;
      glow(d, 500, 0.1);
      if (rnd() < 0.05) town(round(d, 2500 * rnd()), rnd() ** 2 * 0.8);
    }
  };
  const within = Math.cos(ROAD / R);
  hubs.forEach((a, i) => {
    hubs
      .filter((b, j) => j > i && dot(a.dir, b.dir) > within)
      .map((b) => ({ b, m: len(sub(a.dir, b.dir)) }))
      .sort((p, q) => p.m - q.m)
      .slice(0, 2)
      .forEach(({ b }) => road(a, b));
  });

  // Villages: hardly any in the wilds. As thick on the ground whatever the size of the world.
  for (let i = 0; i < 60_000 * WIDER ** 2; i++) {
    const d = anywhere();
    const want = rnd();
    const { h, aux } = natural(0, d, R);
    if (h > 3 && h < 900 && want < 0.8 * settled(d, aux) ** 1.5)
      glow(d, 350 + 600 * rnd() ** 3, 0.12 + 0.4 * rnd() ** 3);
  }

  const out = new Uint8Array(sum.length * 2);
  for (let i = 0; i < sum.length; i++)
    out[i * 2] = Math.round(255 * (1 - Math.exp(-1.4 * sum[i])));
  // Beside it, where the cities and towns themselves are.
  sum.fill(0);
  for (const c of all) glow(c.dir, c.r * 0.75, 1);
  for (const c of towns()) {
    const way = scale(alongOf(c), (c.r * 0.45) / R);
    for (const k of [-1, 0, 1])
      glow(norm(add(c.dir, scale(way, k))), c.r * 0.45, 1.1);
  }
  for (let i = 0; i < sum.length; i++)
    out[i * 2 + 1] = Math.round(255 * Math.min(1, sum[i]));
  return out;
}
