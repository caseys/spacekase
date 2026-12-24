import { val, type Node } from "./cfg";

/**
 * KSP's electric charge has no size in real units, and its batteries are far smaller next to its generators than ours.
 * So two rates, each from parts both games have. Storage: its batteries hold 20 units a kg, ours 100 Wh. Power: its
 * isotope generators make 0.5 to 0.8 a second and ours 300 W; its small folding panel 1.6, ours 800 W.
 */
export const WH = 5;
export const WATTS = 500;

/**
 * Other mods' energy, by name, in real units: J a unit. It is our electricity, as KSP's charge is: what holds it is a battery,
 * what makes or takes it does so in W. Interstellar's Megajoules are one, so its reactors power what ours do.
 */
const POWER: Record<string, number> = {
  Megajoules: 1e6,
  KilowattHour: 3.6e6,
};
/** Their heat and their reactors' output: held and passed on by their own code, which stays behind. Our heat is a part's (Work.heat). */
const INNER = /^(WasteHeat|ThermalPower|ChargedParticles|ChargedPower)$/;
const BLOCKS = /^(RESOURCE|INPUT_RESOURCE|OUTPUT_RESOURCE|PROPELLANT)$/;
const HELD = /^(maxAmount|amount)$/;
const RATE = /^(Ratio|rate|perSecond|ratio)$/;

const nameOf = (n: Node) => val(n, "ResourceName") ?? val(n, "name") ?? "";

/** The part with other mods' energy made KSP's charge, at what it is worth here, and their inner heat taken out. */
export function asCharge(n: Node): Node {
  const nodes: Node[] = [];
  for (const k of n.nodes) {
    if (!BLOCKS.test(k.name)) {
      nodes.push(k.nodes.length ? asCharge(k) : k);
      continue;
    }
    const what = nameOf(k);
    if (INNER.test(what)) continue;
    const j = POWER[what];
    if (!j) {
      nodes.push(k);
      continue;
    }
    const by = (key: string) =>
      HELD.test(key) ? j / 3600 / WH : RATE.test(key) ? j / WATTS : 0;
    nodes.push({
      ...k,
      values: k.values.map(([key, v]): [string, string] =>
        /^(name|ResourceName)$/.test(key)
          ? [key, "ElectricCharge"]
          : by(key) && isFinite(+v)
            ? [key, String(+v * by(key))]
            : [key, v],
      ),
    });
  }
  return { ...n, nodes };
}
