import { val } from "../cfg.ts";
import { block, first, yes, type Planet } from "./planet.ts";

const around = (p: Planet) =>
  val(block(p.node, "Orbit"), "referenceBody")?.trim().toLowerCase();
const set = (p: Planet, of: string, key: string, v: string) => {
  const o = block(p.node, of);
  if (o) o.values = [...o.values.filter(([k]) => k !== key), [key, v]];
};

/**
 * Two worlds that swing round each other have, in KSP, something nobody sees between them that both go round. Here the
 * heavier takes its place and path, and the rest goes round that one. weigh: how hard a world pulls.
 */
export function withoutMiddles(
  all: Planet[],
  weigh: (p: Planet) => number,
): Planet[] {
  const gone = new Set<Planet>();
  for (const mid of all) {
    if (!yes(block(mid.node, "ScaledVersion"), "invisible")) continue;
    const orbit = block(mid.node, "Orbit");
    const name = mid.name.toLowerCase();
    const [big, ...rest] = all
      .filter((p) => around(p) === name)
      .sort((a, b) => weigh(b) - weigh(a));
    if (!big || !orbit) continue;
    const far = (p: Planet) => first(block(p.node, "Orbit"), "semiMajorAxis");
    const off = far(big) ?? 0;
    // Its partner is the one that swings the other way in the same time: as far from it as both are from the middle.
    const other = rest.find(
      (p) => weigh(p) * (far(p) ?? 0) > 0.2 * weigh(big) * off,
    );
    if (other) {
      const a = (far(other) ?? 0) + off;
      set(other, "Orbit", "semiMajorAxis", String(a));
      // It kept one face to the middle, so to its partner.
      if (yes(block(big.node, "Properties"), "tidallyLocked")) {
        const turn = 2 * Math.PI * Math.sqrt(a ** 3 / weigh(big));
        set(big, "Properties", "tidallyLocked", "False");
        set(big, "Properties", "rotationPeriod", String(turn));
      }
    }
    for (const p of rest) set(p, "Orbit", "referenceBody", big.name);
    const reach = first(block(mid.node, "Properties"), "sphereOfInfluence");
    if (reach) set(big, "Properties", "sphereOfInfluence", String(reach));
    const mine = block(big.node, "Orbit")!;
    const color = mine.values.filter(([k]) => k === "color");
    mine.values = [
      ...orbit.values.filter(([k]) => k !== "color" || !color.length),
      ...color,
    ];
    gone.add(mid);
  }
  return all.filter((p) => !gone.has(p));
}
