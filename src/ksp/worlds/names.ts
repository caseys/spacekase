import { squash } from "../stockParts.ts";

/**
 * KSP's own names for its worlds, and the world of ours that stands in for each: what a pack puts round Jool goes round Magnus.
 * Names only. A pack that changes one of them changes nothing of ours. A world KSP has and we haven't (Dres) has no stand-in.
 */
const STAND_IN: Record<string, string | null> = {
  sun: "Helios",
  kerbol: "Helios",
  moho: "Pyra",
  eve: "Nimbus",
  gilly: "Lumen",
  kerbin: "Tellus",
  mun: "Selene",
  minmus: "Cinder",
  duna: "Ochre",
  ike: "Pulvis",
  dres: null,
  jool: "Magnus",
  laythe: "Thalassa",
  vall: "Glacies",
  tylo: "Umbra",
  bop: "Errant",
  pol: "Pax",
  eeloo: "Rime",
};

/** What a KSP world's name means here: ours, null (KSP's, and nothing of ours stands in), or undefined (not a KSP name). */
export const standIn = (name: string): string | null | undefined =>
  Object.hasOwn(STAND_IN, name.toLowerCase())
    ? STAND_IN[name.toLowerCase()]
    : undefined;
/** What a world of a pack goes by in the server's list of what each mod has: beside the names of parts, and like none of them. */
const BODY = "kopernicusbody";
export const bodyName = (name: string) => `${BODY}${squash(name)}`;
export const isBody = (name: string) => name.startsWith(BODY);
/** KSP's own worlds, as it names them (in lower case). */
export const STOCK = Object.keys(STAND_IN);
