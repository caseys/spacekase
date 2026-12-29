import { partDef } from "./catalog";

/**
 * Radiation plating: a command module (a crewed pod) may carry a layer of dense shielding on its inside. It is no part of its own: a
 * setting of the pod, kept as `plate` (1 light, 2 heavy; none if unset), that makes it heavier by a set mass and keeps more radiation
 * off the crew (science/shield.ts).
 */
export const PLATING = [
  { id: "none", name: "None", kg: 0 },
  { id: "light", name: "Light", kg: 300 },
  { id: "heavy", name: "Heavy", kg: 900 },
] as const;
/** The plating counts for this many times its mass of ordinary hull: it is made of the dense stuff. */
export const PLATING_WORTH = 2;
/** A command module: a crewed pod, that is not a life pod (those have a skin of their own). */
export const canPlate = (part: string) => {
  const d = partDef(part);
  return d.kind === "pod" && !!d.crew && !d.survival;
};
export const platingKg = (p: { part: string; plate?: number }) =>
  p.plate && canPlate(p.part) ? (PLATING[p.plate]?.kg ?? 0) : 0;
/** kg of a part with nothing in it. */
export const dryKg = (p: { part: string; plate?: number }) =>
  partDef(p.part).mass + platingKg(p);
