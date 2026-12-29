/**
 * How the ship flown is set, as the sim says (sim/switches.ts). Nothing here or elsewhere on the page changes any of it: a
 * control sends an order, and shows what the next snapshot says. What a snapshot doesn't spell out, the ship as it is
 * compiled here (`craft`) and as it is saved (`flown`), is brought up to what it says in one place: follow.
 */
import { partDef, switches as changing } from "../vessel/catalog";
import { compile, heldTo, inMode, setLimit } from "../vessel/craft";
import { setFeedsAt } from "../vessel/feed";
import { restageInto, stageItems } from "../vessel/staging";
import type { Snapshot, Switches } from "../sim/protocol";
import { fuelAs, otherStages } from "../sim/switches";
import { craft, flown, setFlownItems, snap } from "./ctx";
import { setPhCache } from "./targeting";
import { send } from "./simLink";

/** Is this engine on, and which share of its thrust is it held to? */
export const engineNow = (part: number) => {
  const x = snap?.switches[part];
  return { on: !x?.off, limit: x?.limit ?? 1, least: x?.least ?? 0 };
};
/** Are its lights on: cabin, beacons and floodlights? (Strobes always flash.) */
export const lightsNow = () => snap?.lights ?? true;
export const flipLights = () => send({ type: "lights", on: !lightsNow() });

/** Each engine in the mode it runs in: the stages' figures, its flame and its sound go by that. True: the design has another. */
function followModes(as: Switches) {
  let other = false;
  craft.engines.forEach((e, at) => {
    const { mode = 0, auto } = as[e.part] ?? {};
    if (!e.modes?.[mode] || ((e.mode ?? 0) === mode && !!e.auto === !!auto))
      return;
    craft.engines[at] = { ...inMode(e, mode), auto };
    setPhCache(null);
    const p = flown.parts[e.part];
    const was = p.mode;
    // (one that changes by itself is built in none)
    if (!auto && (mode || changing(partDef(p.part).engine)))
      p.mode = e.modes[mode].id;
    else delete p.mode;
    other ||= p.mode !== was;
  });
  return other;
}
/** What lets fuel through, and how the tanks are drawn on. */
function followFuel(as: Switches) {
  const other = fuelAs(craft, as);
  const ps = flown.parts;
  for (const i of other) {
    const p = ps[i];
    const { pri, lock, docked, on } = craft.parts[i];
    if (pri) p.pri = pri;
    else delete p.pri;
    if (lock) p.lock = lock;
    else delete p.lock;
    const feeds = as[i]?.feeds;
    if (feeds) p.feeds = true;
    else if (feeds === false && docked && on !== undefined) {
      delete p.feeds;
      delete ps[on].feeds; // (a docked joint lets fuel through if either port does: off is off for both)
    } else if (feeds === false) setFeedsAt(p, false, ps);
  }
  return other.length > 0;
}
/** At which stage each part goes. */
function followStages(as: Switches) {
  if (!otherStages(craft, (i) => as[i]?.stage)) return false;
  flown.parts.forEach((p, i) => (p.stage = as[i]?.stage ?? -1));
  restageInto(craft, compile(flown));
  setFlownItems(stageItems(flown));
  return true;
}
/** What was last followed, by which ship: the same report comes with every snapshot until something changes. */
let done: { switches: Switches; craft: object } | null = null;
/** A new state has come. True: the design is another by it, to be kept. */
export function follow(s: Snapshot) {
  const other = brought(s);
  // (mods read it there: plugins/api.ts)
  if (craft.engines.some((e) => e.modes))
    s.engMode = craft.engines.map((e) => e.mode ?? 0);
  return other;
}
function brought({ switches, unflown }: Snapshot) {
  if (done?.switches === switches && done.craft === craft) return false;
  done = { switches, craft };
  // (each of them, whatever the one before says)
  const all = [followModes, followFuel, followStages].map((f) => f(switches));
  let other = all.includes(true);
  if (other) setPhCache(null);
  // (what a solid motor is set to before launch is what it is made with: later it only says what flies)
  for (const e of craft.engines) {
    const limit = heldTo(e, switches[e.part]?.limit ?? 1);
    if (e.throttleable || (e.limit ?? 1) === limit) continue;
    e.limit = limit;
    setPhCache(null);
    if (!unflown) continue;
    setLimit(flown.parts[e.part], limit);
    other = true;
  }
  return other;
}
