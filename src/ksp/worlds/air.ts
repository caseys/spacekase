import { nums, val, vals, type Node } from "../cfg.ts";
import { packColor } from "./color.ts";
import { block, first, no, yes } from "./planet.ts";
import type { Ground } from "./ground.ts";

const GAS = 8.314; // J/(mol K)
/** The points of a curve, [height m, value]. */
const curve = (n: Node | undefined) =>
  vals(n, "key")
    .map((k) => nums(k))
    .filter((k) => k.length >= 2 && k.every(Number.isFinite))
    .map((k): [number, number] => [k[0], k[1]]);
const sig = (x: number) => Number(x.toPrecision(4));

/** How far up the pressure is 1/e of what it is at the ground, m: where the curve crosses it. */
function thinsAt(points: [number, number][]) {
  const [, p0] = points[0] ?? [0, 0];
  if (!(p0 > 0)) return undefined;
  for (let i = 1; i < points.length; i++) {
    const [h0, a] = points[i - 1];
    const [h1, b] = points[i];
    if (b <= p0 / Math.E && a > b)
      return h0 + ((h1 - h0) * (a - p0 / Math.E)) / (a - b);
  }
  return undefined;
}

/** The most its air scatters of a color, straight up through all of it: about as home's, so that the ground shows from above. */
const DEEP = 0.4;
/**
 * The colors of a sky. The pack's light color is the length of the waves of red, green and blue, so the least of them scatters most,
 * by the fourth power. Clouds are other mods' there: none here either.
 */
function skyOf(a: Node, density: number, thins: number, afg?: Node) {
  const bare = { cover: -1 };
  const c = nums(val(a, "lightColor") ?? val(afg, "waveLength")).slice(0, 3);
  const least = Math.min(...c);
  if (c.length < 3 || !(least > 0)) return bare;
  const most = Math.min(33.1e-6, DEEP / (density * thins * 1000));
  return { rayleigh: c.map((x) => sig((least / x) ** 4 * most)), ...bare };
}

/** Hot enough, K at the ground, for air to hurt whoever is out in it. Kerbin is 288; Venus is 735. */
const HOT = 380;
/** Air that scalds: harm 1 at 700 K, up to 3. Colder worlds are left as they are. */
const hotOf = (t0: number) =>
  t0 > HOT
    ? { kind: "hot", harm: Math.min(3, Math.max(0.2, sig((t0 - 300) / 400))) }
    : undefined;

/** The colour its air fills shadows with, as the pack gives it (its ambient light). */
function ambientOf(a: Node) {
  const raw = val(a, "ambientColor");
  const c = (raw && packColor(raw)?.slice(0, 3)) || [];
  return c.length === 3 && c.every((x) => x >= 0 && x <= 4)
    ? { ambient: c.map(sig) }
    : undefined;
}

/** The air of the KSP world it is a template of, where the pack says nothing. */
const given = (from?: Ground) =>
  from?.air && { density: from.air[0], thins: from.air[1], top: from.air[2] };

/**
 * Its air, in our units. From pressure, temperature and the mass of a mole at the ground: the density of a gas.
 * Falls back to the air of the KSP world it is a template of, if the pack says nothing.
 */
export function airOf(p: Node, from?: Ground) {
  const a = block(p, "Atmosphere");
  if (!a) return given(from);
  if (no(a, "enabled")) return undefined;
  const pressure = curve(block(a, "pressureCurve"));
  const heat = curve(block(a, "temperatureCurve"));
  const afg =
    block(a, "AtmosphereFromGround") ??
    block(block(p, "ScaledVersion"), "AtmosphereFromGround");
  const top = (first(a, "altitude") ?? (pressure.at(-1)?.[0] || 0)) / 1000;
  // kPa. A curve that is "normalized" gives shares of it, not pressures.
  const p0 =
    first(a, "staticPressureASL") ??
    (yes(a, "pressureCurveIsNormalized") ? undefined : pressure[0]?.[1]);
  const t0 =
    first(a, "temperatureSeaLevel") ??
    (yes(a, "temperatureCurveIsNormalized") ? undefined : heat[0]?.[1]) ??
    250;
  const mole = first(a, "atmosphereMolarMass") ?? 0.0289644;
  if (!(top > 0) || !p0 || !(p0 > 0)) return given(from);
  const density = (p0 * 1000 * mole) / (GAS * t0);
  const thins = (thinsAt(pressure) ?? (top * 1000) / 8) / 1000;
  const hazard = hotOf(t0);
  const dense = sig(Math.min(500, Math.max(1e-4, density)));
  const deep = sig(Math.min(200, Math.max(0.5, thins)));
  return {
    density: dense,
    thins: deep,
    top: Math.min(2000, Math.max(1, Math.round(top * 100) / 100)),
    ...(yes(a, "oxygen") && { oxygen: true }),
    ...(hazard && { hazard }),
    sky: { ...skyOf(a, dense, deep, afg), ...ambientOf(a) },
  };
}
