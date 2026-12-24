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
  | "plane";
