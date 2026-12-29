import type { PartsPlugin } from "../../src/plugins/api";

/** What every capsule and probe core has built in. */
const BUILT_IN = 16_000_000;
const far = (m: number) =>
  m >= 1e12
    ? `${m / 1e12} billion km`
    : m >= 1e9
      ? `${m / 1e9} million km`
      : `${(m / 1000).toLocaleString("en")} km`;

export default (p: PartsPlugin) => {
  // Works while its part is open, or always if it doesn't fold (links.ts).
  p.module("antenna", {
    // gate: the module of the part that opens it (deploy, or a move1 ...); the part's range counts only while that is open.
    settings: { range: BUILT_IN, gate: "deploy" },
    check: (d) => (d.range > 0 ? undefined : "range must be more than 0"),
    state: () => ({}),
    about: (d) => `Reaches ${far(d.range)}`,
    readouts: (d) => [`Reaches ${far(d.range)}`],
  });
};
