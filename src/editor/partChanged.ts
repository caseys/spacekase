import { installed } from "../plugins/manifests";
import { changesTo } from "../plugins/parts";
import type { PartDef } from "../vessel/catalog";
import type { Changed } from "../vessel/partChanges";

/** What a field is called for players, and its unit: how many of the file's make one, and its name. */
const NAMES: Record<string, [string, number?, string?]> = {
  mass: ["mass", 1, "kg"],
  prop: ["propellant", 1, "kg"],
  mono: ["propellant", 1, "kg"],
  h: ["height", 1, "m"],
  maxTemp: ["heat limit", 1, "K"],
  maxG: ["G limit", 1, "g"],
  crash: ["crash tolerance", 1, "m/s"],
  push: ["push", 1, "N·s"],
  "tire.strength": ["wheel strength", 1, "m/s"],
  "fin.speed": ["flap speed", 1, "°/s"],
  "fin.dihedral": ["dihedral", 1, "°"],
  "fin.fast": ["top speed", 1, "m/s"],
  "fin.takes": ["lift limit", 1, "Pa"],
  shieldTemp: ["shield's heat limit", 1, "K"],
  ablator: ["ablator", 1, "kg/m²"],
  "engine.thrustVac": ["thrust", 1000, "kN"],
  "engine.ispVac": ["Isp in space", 1, "s"],
  "engine.ispSL": ["Isp at sea level", 1, "s"],
  "engine.gimbal": ["gimbal", 1, "°"],
  "engine.gimbalSpeed": ["gimbal speed", 1, "°/s"],
  "power.store": ["stores", 1, "Wh"],
  "power.make": ["makes", 1, "W"],
  "power.use": ["uses", 1, "W"],
};
function said({ field, how, was, now }: Changed): string {
  const [name, per = 1, unit = ""] = NAMES[field] ?? [field];
  const amount = (v: number) =>
    (v / per).toLocaleString("en", { maximumFractionDigits: 2 });
  const u = unit && (unit === "°" ? unit : ` ${unit}`);
  if (typeof now !== "number") return name;
  if (how?.endsWith("%")) return `${name} ${how.replace("-", "−")}`;
  if (how?.[0] === "*") return `${name} × ${how.slice(1).trim()}`;
  if (how) {
    const by = amount(+how.slice(1));
    return `${name} ${how.startsWith("-") ? "−" : "+"}${by}${u}`;
  }
  return typeof was === "number"
    ? `${name} ${amount(was)} → ${amount(now)}${u}`
    : `${name} ${amount(now)}${u}`;
}
/** Which mods changed a part, and what, a line for each mod: "Better Engines: thrust +10%". For its "?" only. */
export function changedLines(d: PartDef): string[] {
  const by = new Map<string, Set<string>>();
  for (const c of changesTo(d.base ?? d.id))
    by.set(c.mod, (by.get(c.mod) ?? new Set()).add(said(c)));
  return [...by].map(
    ([mod, what]) =>
      `Changed by ${installed.get(mod)?.name ?? mod}: ${[...what].join(", ")}.`,
  );
}
