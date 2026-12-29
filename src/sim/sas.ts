/** What the stability assist holds the ship to. Alone in this file so that sim/values.ts need not pull in the whole protocol. */
export type SasMode =
  | "off"
  | "stability"
  | "prograde"
  | "retrograde"
  | "maneuver"
  | "target"
  | "body"
  | "radialout"
  | "radialin"
  | "normal"
  | "antinormal"
  | "detranslate"
  | "plane"
  | "climb";
/** The holds that point the way the pilot flies: with a port chosen as forward (ControlInput.front) they point that port. The others go by the engines, so by the nose. */
export const FRONTED: ReadonlySet<SasMode> = new Set<SasMode>([
  "prograde",
  "retrograde",
  "normal",
  "antinormal",
  "radialin",
  "radialout",
  "body",
]);
/** The holds a computer may be without (PartDef.sas): all but off and holding still. */
export const HOLDS = [
  "prograde",
  "retrograde",
  "normal",
  "antinormal",
  "radialin",
  "radialout",
  "target",
  "maneuver",
  "body",
  "detranslate",
  "plane",
  "climb",
] as const satisfies readonly SasMode[];
