import { Plasma } from "./plasma";
import { Plume } from "./plume";
import { VaporCollar } from "./vapor";
import type { Exhaust } from "../vessel/catalog";

/**
 * Effect objects (and their materials) are reused across launches: building new plume, plasma
 * and vapor materials for every launch cost a hitch. Pooled objects keep their geometry (the
 * vessel's dispose must detach them first) and are reset on release.
 */
const plumes: Record<Exhaust, Plume[]> = {
  kerolox: [],
  methalox: [],
  hydrolox: [],
  hypergolic: [],
  solid: [],
  jet: [],
};
const vapors: VaporCollar[] = [];
const plasmas: Plasma[] = [];

/** seen: false for one whose place other flames take (flames.ts). */
export function takePlume(kind: Exhaust, seen = true) {
  const p = plumes[kind].pop() ?? new Plume(kind);
  p.show(seen);
  return p;
}
export const takeVapor = () => vapors.pop() ?? new VaporCollar();
export const takePlasma = () => plasmas.pop() ?? new Plasma();
export function releasePlume(p: Plume) {
  p.mesh.removeFromParent();
  p.mesh.visible = false;
  plumes[p.kind].push(p);
}
export function releaseVapor(v: VaporCollar) {
  v.mesh.removeFromParent();
  v.mesh.visible = false;
  vapors.push(v);
}
export function releasePlasma(p: Plasma) {
  p.reset();
  p.group.removeFromParent();
  plasmas.push(p);
}
