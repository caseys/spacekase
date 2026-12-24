/**
 * Out of the seat and afloat in a station's modules: who gets up, and how they sit down again. The floating itself is in
 * src/ui/float.ts, and with a headset on in src/render/vrFloat.ts. main.ts hands in what it takes (wireAfloat) and calls
 * the rest from where views change.
 */
import { register } from "./presence";
import { appMode, craft, live, rocket, snap } from "./ctx";
import { floatSound } from "../audio/float";
import { uiHooks } from "../plugins/ui";
import { hasInside } from "../render/interiors";
import type { VrView } from "../render/vr";
import { FloatStance } from "../render/vrFloat";
import type { ToSim } from "../sim/protocol";
import type { Float } from "../ui/float";
import { packs, partDef } from "../vessel/catalog";
import { interior } from "../vessel/interior";
import { onFlight } from "./simLink";

export interface AfloatHooks {
  float: Float;
  vr: VrView | null;
  send(m: ToSim): void;
  showMsg(text: string): void;
  /** In the pilot's seat. */
  inside(): boolean;
  /** Who sits there. */
  pilot(): string | undefined;
  /** In again, as soon as they sit. */
  sitDown(): void;
  /** Puts away whatever else was looked at. */
  clear(): void;
  /** The picture's ordinary angle. */
  straight(): void;
}
let h: AfloatHooks;
/** The player in a headset, while somebody floats. */
export let afloat: FloatStance | null = null;
export function wireAfloat(hooks: AfloatHooks) {
  h = hooks;
  onFlight(endFloat, "here");
  register({
    name: "afloat",
    is: () => !!h.float.id,
    leave: leaveFloat,
    not: ["flightMap", "outside", "cockpit"],
  });
  h.float.tell = say;
  if (h.vr) afloat = new FloatStance(h.float, h.vr);
}
let floatFrom = 0;
let hinted = false;

const aboard = () => snap?.crew.aboard ?? [];
const defOf = (part: number) => partDef(craft.parts[part].def);
/** A word to whoever floats, wherever they are looking. */
function say(text: string) {
  if (h.vr?.on) h.vr.tell(text);
  else h.showMsg(text);
}
/** Someone who could get up and float about right now. */
export const floater = () => aboard().find((c) => hasInside(defOf(c.part)));

/** From a capsule with nothing but seats: the room its hatch leads to, whatever is docked between. */
function nextRoom(part: number) {
  const ways = interior(craft, (i) => rocket.fitted(i)).modules.get(part);
  return ways?.find((w) => w.to !== undefined && hasInside(defOf(w.to)))?.to;
}

export function startFloat(id: string, fromOutside = false) {
  const c = aboard().find((x) => x.id === id);
  if (appMode !== "flight" || !c) return;
  h.clear();
  const room = hasInside(defOf(c.part)) ? c.part : nextRoom(c.part);
  if (
    room === undefined ||
    !h.float.start(craft, rocket, id, c.name, room, c.part)
  )
    return h.showMsg("No room to float about in here");
  if (fromOutside) h.float.cameIn();
  floatFrom = c.part;
  uiHooks.emit("inside", {});
  h.send({ type: "float", id, part: room });
  if (h.vr?.on && !hinted) {
    hinted = true;
    h.vr.tell(
      "Pull yourself along the walls. Slide hatches open by hand",
      12_000,
    );
  }
}
/** Through a capsule's hatch, into a seat there. */
export function sitIn(part: number) {
  const { id } = h.float;
  if (!id) return;
  const seats = defOf(part).crew?.seats ?? 0;
  if (seats <= aboard().filter((c) => c.part === part && c.seat >= 0).length)
    return h.showMsg("No seat free in there");
  h.send({ type: "seat", id, part });
  floatSound("buckle");
  endFloat();
  h.sitDown();
}
/** Back into a seat: where they are if there is one free, else where they got up. */
export function leaveFloat() {
  const { id, part: here } = h.float;
  if (!id) return;
  const free = (i: number) =>
    (defOf(i).crew?.seats ?? 0) >
    aboard().filter((c) => c.part === i && c.seat >= 0 && c.id !== id).length;
  // Got up where there are no seats (loaded that way): any cabin with room, if there is a way to it.
  const part =
    [here, floatFrom].find(free) ??
    craft.parts.findIndex(
      (_, i) => !defOf(i).crew?.sit && !packs(defOf(i)) && free(i),
    );
  if (part >= 0) h.send({ type: "seat", id, part });
  floatSound("buckle");
  endFloat();
}
/** The view back outside, whoever it was stays where they are. */
export function endFloat() {
  if (!h.float.id) return;
  h.float.stop();
  h.straight();
}
/** Nobody floats in what is gone. */
export function stillAfloat() {
  const { id, part } = h.float;
  if (
    id &&
    (snap?.mode === "destroyed" ||
      !rocket.fitted(part) ||
      !aboard().some((c) => c.id === id))
  )
    endFloat();
}
/**
 * The way in and out in a headset, where floating has a part in it: from the pilot's seat to whoever can float, from an
 * airlock outside, from anywhere else to a view of the ship. False: it has none.
 */
export function backAfloat(): boolean {
  const { id, part } = h.float;
  if (id) {
    if (defOf(part).airlock) h.float.goOut();
    else {
      leaveFloat();
      if (!hasInside(defOf(floatFrom))) h.sitDown();
    }
    return true;
  }
  // Out of the pilot's own seat if there is a room beyond its hatch, else whoever is in one already.
  const pilot = h.inside() && aboard().find((c) => c.id === h.pilot());
  const who = pilot && nextRoom(pilot.part) !== undefined ? pilot : floater();
  if (!who) return false;
  if (h.inside()) startFloat(who.id);
  else if (rocket.cabin() || live.active?.flown) return false;
  else h.vr!.tell("Launch it from the screen at the booth");
  return true;
}
