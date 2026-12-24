import { partDef } from "../vessel/catalog";
import { squash } from "./stockParts";

/** How many KSP's crewed parts seat, those for which ours seats another number. */
const SEATS: Record<string, number> = {
  mk2pod: 2,
  kv2pod: 2,
  kv3pod: 3,
  mk2cockpitstandard: 2,
  mk2cockpitinline: 2,
  mk3cockpitshuttle: 4,
  mk3crewcabin: 16,
  mk2crewcabin: 4,
  largecrewedlab: 2,
};
/** A line for the player when the parts that stand in seat fewer. */
export function seatLines(
  parts: { name: string; id: string | undefined }[],
): string[] {
  const lost = parts.reduce((n, { name, id }) => {
    const had = id ? SEATS[squash(name)] : undefined;
    return had ? n + Math.max(0, had - (partDef(id!).crew?.seats ?? 0)) : n;
  }, 0);
  return lost
    ? [
        `This ship seats ${lost} fewer here: the nearest cabins are smaller. Add one if you need the places`,
      ]
    : [];
}
