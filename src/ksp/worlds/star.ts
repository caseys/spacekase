import { AU_M } from "../../sim/bodies.ts";
import { MOST_REACH, MOST_SPREAD } from "../../sim/galaxy.ts";
import { rotY, type Vec3 } from "../../sim/vec.ts";
import { val } from "../cfg.ts";
import { hex, packColor } from "./color.ts";
import { orbitOf, reachOf } from "./orbit.ts";
import { standIn } from "./names.ts";
import { block, first, no, type Planet } from "./planet.ts";
import { sizeOf } from "./size.ts";
import { standFor, templateOf } from "./templates.ts";

const RAD = Math.PI / 180;
const sig = (x: number, n = 6) => Number(x.toPrecision(n));
/** What KSP's sun gives at its home, W/m²: ours counts as that. */
const OURS = 1360;

const lightOf = (p: Planet) => block(block(p.node, "ScaledVersion"), "Light");
/** A star: it gives light, or is made from the sun. */
export const isStar = (p: Planet) =>
  !!lightOf(p) || templateOf(p)?.toLowerCase() === "sun";
export const aroundIn = (p: Planet) =>
  val(block(p.node, "Orbit"), "referenceBody")?.trim() ?? "";

/** Where a pack's own stars stand from the middle of them all, and how far each may reach, AU. By name in lower case. */
export type Group = ReadonlyMap<string, { off?: Vec3; reach: number }>;

/** The way it lies from what it goes round, in m: near enough, for a star that will stand still. */
function wayTo(p: Planet): Vec3 {
  try {
    const o = orbitOf(p, false);
    const lean = (o.lean ?? 0) * RAD;
    const u = ((o.start ?? 0) + (o.low ?? 0)) * RAD;
    const at: Vec3 = [
      Math.cos(u),
      Math.sin(u) * Math.sin(lean),
      -Math.sin(u) * Math.cos(lean),
    ];
    return rotY(at.map((x) => x * o.size * 1000) as Vec3, (o.node ?? 0) * RAD);
  } catch {
    return [0, 0, 0];
  }
}
/** AU: as far as what goes round it needs, where the pack doesn't say. */
function roomFor(p: Planet, all: readonly Planet[]) {
  const far = all
    .filter((q) => aroundIn(q).toLowerCase() === p.name.toLowerCase())
    .map((q) => {
      const o = block(q.node, "Orbit");
      return (
        (first(o, "semiMajorAxis") ?? 0) * (1 + (first(o, "eccentricity") ?? 0))
      );
    });
  return Math.max(20, (Math.max(0, ...far) * 1.5) / AU_M);
}
/**
 * The pack's stars that go round our sun: here they go round nothing, and stand together. How far off the pack puts them is
 * dropped, but not how they lie to each other: they are spread as far as a system may be, and none reaches into another.
 */
export function groupOf(all: readonly Planet[]): Group {
  const roots = all.filter(
    (p) => isStar(p) && standIn(aroundIn(p)) === "Helios",
  );
  const at = roots.map(wayTo);
  const n = roots.length;
  const mid = [0, 1, 2].map((k) => at.reduce((s, a) => s + a[k], 0) / (n || 1));
  const from = at.map((a) => a.map((x, k) => x - mid[k]) as Vec3);
  const most = Math.max(...from.map((a) => Math.hypot(...a)), 0);
  const off = from.map((a, i): Vec3 => {
    const k = most > 1 ? MOST_SPREAD / most : 0;
    const turn = (2 * Math.PI * i) / n;
    return k
      ? (a.map((x) => Math.round(x * k * 10) / 10) as Vec3)
      : [MOST_SPREAD * Math.cos(turn), 0, MOST_SPREAD * Math.sin(turn)];
  });
  return new Map(
    roots.map((p, i) => {
      const near = Math.min(
        ...off
          .filter((_, j) => j !== i)
          .map((b) => Math.hypot(...b.map((x, k) => x - off[i][k]))),
      );
      const said = ((reachOf(p) ?? 0) * 1000) / AU_M || roomFor(p, all);
      const reach = sig(Math.min(said, MOST_REACH, near * 0.45));
      return [p.name.toLowerCase(), n > 1 ? { off: off[i], reach } : { reach }];
    }),
  );
}

/** What a star's file says of itself, but for its name and where it is. */
export function starOf(p: Planet) {
  const size = sizeOf(p, standFor(templateOf(p)));
  const l = lightOf(p);
  const said = val(l, "sunlightColor");
  const rgb = said ? packColor(said) : undefined;
  const glow = val(l, "sunLensFlareColor");
  const flare = glow ? packColor(glow) : undefined;
  const lum = first(l, "luminosity");
  const strong = first(l, "sunlightIntensity");
  const power = no(l, "givesOffLight")
    ? 0
    : lum !== undefined
      ? lum / OURS
      : (strong ?? 0.9) / 0.9;
  return {
    star: true,
    radius: size.km,
    gravity: size.gravity,
    day: "day" in size.spin ? size.spin.day : 600,
    light: {
      power: sig(Math.min(1000, Math.max(0, power)), 4),
      ...(rgb && { color: hex(rgb) }),
      ...(flare && { glow: hex(flare) }),
    },
  };
}
