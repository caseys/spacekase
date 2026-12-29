import { PART, partDef } from "../vessel/catalog";
import { CTRLS, WINGS, squash } from "./stockParts";

/** Mod parts that are on, by their KSP name squashed: converted ones first. Those made when KSP's parts were smaller here fit nothing of its ships now. */
export function modParts(): Map<string, string> {
  const m = new Map<string, string>();
  const all = [...PART.values()].filter(
    (d) => d.plugin && (d.origin?.fit || !d.plugin.startsWith("ksp-")),
  );
  for (const d of [
    ...all.filter((d) => !d.plugin!.startsWith("ksp-")),
    ...all.filter((d) => d.plugin!.startsWith("ksp-")),
  ]) {
    m.set(squash(d.id.slice(d.id.indexOf(".") + 1)), d.id);
  }
  return m;
}

/** Is it a wing or a control surface: a stock one by its name, a mod's (its id here) by what it does. */
export const flies = (key: string, mod?: string) =>
  WINGS.has(key) || CTRLS.has(key) || (!!mod && !!partDef(mod).fin);
