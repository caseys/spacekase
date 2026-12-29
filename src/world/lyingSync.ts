import { dispatchSimEvents, onSimEvent } from "../sim/events";
import { BODIES } from "../sim/bodies";
import type { SimEvent, Snapshot } from "../sim/protocol";
import { craft, evaId, live, mapMode, snap } from "../app/ctx";
import { online } from "../app/online";
import { send, showMsg } from "../app/simLink";
import { unpackWith, welds } from "../app/weldPack";
import { crewMember } from "../crew/roster";
import { actionOf } from "../ui/bindings";
import { inventory } from "../ui/inventory";
import type { InvCtx } from "../ui/invData";
import {
  destroyNear,
  lyingNear,
  pickUp,
  putDown,
  roomOnGround,
  type Lying,
} from "./lying";
import { atBody } from "../sim/axis";

/** How far a hand reaches for what lies on the ground, m. */
const ARM = 3;
/** How far an exploding ship destroys what lies on the ground, m. */
const BLAST = 30;
/** What the flight says about things on the ground becomes the world's record of them; and an explosion takes what lies near. */
export function syncLying(flush: () => Promise<unknown>) {
  // The key of the inventory, for whoever is outside.
  window.addEventListener("keydown", (e: KeyboardEvent) => {
    const typing =
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement;
    if (
      actionOf(e, "out") === "inventory" &&
      evaId &&
      !typing &&
      !e.repeat &&
      !(e.metaKey || e.ctrlKey || e.altKey)
    )
      inventory.toggle(evaId);
  });
  const told = (e: SimEvent) => dispatchSimEvents([e]);
  onSimEvent((e) => {
    const now = snap;
    if (
      e.type === "putDown" &&
      e.where === "ground" &&
      e.at &&
      e.body !== undefined
    ) {
      if (online?.playing())
        // Nothing lies on the ground in a shared world: what was let go of is gone.
        told({
          type: "thingLost",
          who: e.who,
          thing: e.thing,
          n: e.n,
          how: "let go of",
        });
      else
        putDown(
          {
            body: e.body,
            at: e.at,
            bare: e.bare,
            thing: e.thing,
            n: e.n,
            kept: e.kept,
          },
          e.t ?? now?.t ?? 0,
          live.active?.id,
        );
      void flush(); // ship and ground go out in one save
    } else if (e.type === "pickedUp" && e.ref) {
      pickUp(e.ref, e.t ?? now?.t ?? 0, live.active?.id);
      void flush();
    } else if (e.type === "destroyed" && now) {
      const B = BODIES[now.body];
      for (const x of destroyNear(
        now.body,
        atBody(B, now.t, now.r),
        BLAST,
        now.t,
      ))
        told({
          type: "thingLost",
          who: "",
          thing: x.thing,
          n: x.n,
          how: "destroyed in the explosion",
        });
    }
  });
}
/** What lies within reach of somebody outside. */
export function groundBy(snap: Snapshot, id: string): Lying[] {
  const o = snap.crew.out.find((x) => x.id === id);
  if (!o) return [];
  return lyingNear(o.body, atBody(BODIES[o.body], snap.t, o.r), ARM);
}

/** Each frame: the inventory panel, only if it is open, with the flight and the world's ground (none in a world shared with others). */
export function tickInventory() {
  if (!inventory.on && !inventory.headset?.on) return;
  // No flight to show, or the builder: the panel goes.
  if (!snap || document.body.classList.contains("editing"))
    return inventory.close();
  if (!inventory.due(mapMode ? "map" : evaId)) return;
  inventory.tick(invCtx(snap));
}

/** What moving things needs of the flight, as it is now. */
export function invCtx(now: Snapshot): InvCtx {
  const shared = !!online?.playing();
  return {
    snap: now,
    craft,
    send: (m) => send(m.type === "carry" ? { ...m, ship: live.active?.id } : m),
    view: mapMode ? "map" : evaId,
    nameOf: (id) => crewMember(id)?.name ?? id,
    ground: (id) => (shared ? [] : groundBy(snap!, id)),
    putOk: () => shared || roomOnGround(),
    shared,
    welds,
    weld: (id, from, part) => {
      const why = unpackWith(id, from, part);
      if (why) showMsg(why);
      else inventory.close();
      return why;
    },
  };
}
