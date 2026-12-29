/**
 * The open world at a glance: its time, its launch sites, and who flies first.
 */
import { saveWaiting, snap, craft, earning, live } from "./ctx";
import { send, simDead } from "./simLink";
import { online } from "./online";
import { crewMember, roster } from "../crew/roster";
import { siteById, HOME } from "../terrain/sites";
import { type FlightSave } from "../sim/protocol";

/** Who has the first seat, or would have. */
export function firstCrew() {
  return crewMember(craft.crew?.[0]?.id ?? "") ?? roster()[0];
}
let saveId = 0;

/** The flight as it is now (null: destroyed). Rejects where the sim can't say. leaving: see ToSim "save". */
export function saveOf(leaving?: true) {
  return new Promise<FlightSave | null>((ok, no) => {
    const cant = (why: string) =>
      no(new Error(`The flight can't be saved: ${why}`));
    if (simDead) return cant(simDead);
    saveWaiting.set(++saveId, (s, failed) => (failed ? cant(failed) : ok(s)));
    send({ type: "save", id: saveId, ...(leaving && { leaving }) });
  });
}
export function worldTime() {
  return snap?.t ?? live.world.t;
}

/** Online, the island everyone's world starts with is nobody's: the first thing to do is to choose a place of one's own. */
export function ownSites() {
  return online?.playing()
    ? live.world.sites.filter((s) => s.id !== HOME.id)
    : live.world.sites;
}
export function needSite() {
  return !ownSites().length;
}

/**
 * Is there any choosing of a launch site? Online, where things are earned, there is one to begin with and no second
 * before Selene (the online world refuses it).
 */
export const siteChoice = () =>
  !online?.playing() ||
  !earning.on ||
  ownSites().length > 1 ||
  earning.program.now.done.has("selene");

/** Online, the first site is on the home planet: till it is there, the map shows no way to another world. */
export function homeOnly() {
  return !!online?.playing() && needSite();
}

/** null: there is none to go to yet. */
export function siteName() {
  return needSite() ? null : siteById(live.world.site).name;
}

/** The one launched from has to be one's own. */
export function keepSite() {
  const w = live.world;
  const own = ownSites();
  if (!own.some((s) => s.id === w.site)) w.site = (own[0] ?? w.sites[0]).id;
}
