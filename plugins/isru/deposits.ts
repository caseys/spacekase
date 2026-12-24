/** What is in the ground at a place: the part of it that is ore (0..1), and how much of that makes fuel; the rest makes oxidizer. */
export interface Deposit {
  rich: number;
  fuel: number;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Each world's usual ground: ices make more fuel, bare rock is nearly all oxygen. Others get something of their own. */
const WORLDS: Record<string, Deposit> = {
  Tellus: { rich: 0.35, fuel: 0.3 },
  Selene: { rich: 0.4, fuel: 0.2 },
  Cinder: { rich: 0.55, fuel: 0.25 },
  Pyra: { rich: 0.6, fuel: 0.12 },
  Nimbus: { rich: 0.4, fuel: 0.3 },
  Ochre: { rich: 0.5, fuel: 0.28 },
  Rime: { rich: 0.7, fuel: 0.4 },
  Ignis: { rich: 0.6, fuel: 0.12 },
  Glacies: { rich: 0.75, fuel: 0.45 },
  Thalassa: { rich: 0.4, fuel: 0.35 },
};
/** Nothing to stand on. */
const NONE = new Set(["Helios", "Magnus"]);

const rnd = (x: number, y: number, z: number, s: number) => {
  const k = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 53.3) * 43758.5453;
  return k - Math.floor(k);
};
/** Smooth noise, 0..1. */
function noise(x: number, y: number, z: number, s: number): number {
  const X = Math.floor(x);
  const Y = Math.floor(y);
  const Z = Math.floor(z);
  const f = (t: number) => t * t * (3 - 2 * t);
  const u = f(x - X);
  const v = f(y - Y);
  const w = f(z - Z);
  let out = 0;
  for (let i = 0; i < 8; i++) {
    const a = i & 1;
    const b = (i >> 1) & 1;
    const c = i >> 2;
    out +=
      rnd(X + a, Y + b, Z + c, s) *
      (a ? u : 1 - u) *
      (b ? v : 1 - v) *
      (c ? w : 1 - w);
  }
  return out;
}

/** d: planet-fixed, unit length. radius, m: local patches are about the same size on every world. wide: without them, as it looks from orbit. */
export function depositAt(
  body: { id: number; name: string },
  d: readonly number[],
  radius: number,
  wide = false,
): Deposit {
  if (NONE.has(body.name)) return { rich: 0, fuel: 0 };
  const s = body.id * 17 + 3;
  const at = (k: number, seed: number) =>
    noise(d[0] * k, d[1] * k, d[2] * k, s + seed);
  const base = WORLDS[body.name] ?? {
    rich: 0.25 + 0.5 * rnd(s, 1, 2, 0),
    fuel: 0.1 + 0.35 * rnd(s, 3, 4, 0),
  };
  const local = radius / 4000;
  // Wide provinces, districts inside them, and patches a few km across; a few of those are very good.
  const field =
    0.45 * at(5, 0) + 0.3 * at(23, 1) + 0.25 * (wide ? 0.5 : at(local, 2));
  const vein = wide ? 0 : Math.max(0, at(local * 0.6, 3) - 0.78) * 2.5;
  const rich = Math.min(
    1,
    Math.max(0.02, base.rich * Math.max(0, (field - 0.22) * 2.6) + vein),
  );
  const fuel = Math.min(
    0.85,
    Math.max(
      0.02,
      base.fuel +
        (0.6 * at(7, 4) + 0.4 * (wide ? 0.5 : at(local * 0.8, 5)) - 0.5) * 0.7,
    ),
  );
  return { rich, fuel };
}
