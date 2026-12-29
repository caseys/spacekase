/** Flying another of one's own ships close by: Tab goes round them, a double-click on one takes it. */
import { canTakeOver } from "../world/live";
import type * as THREE from "three/webgpu";
import { appMode, fleet, live, mapMode, partMenu, rocket } from "./ctx";
import { showMsg } from "./simLink";

/** One of one's own ships, within 2.5 km of the one flown. */
export const isNear = (id: string) =>
  fleet.inSight().some((s) => s.near && s.i.v.id === id);
/** One's own ships beside this one (within 2.5 km) that can be flown: not debris. */
/** Taking over a ship (main.ts switchTo). */
let go: (id: string) => unknown = () => {};
export const takeOverBy = (f: typeof go) => (go = f);
const nearFlyable = () =>
  fleet
    .inSight()
    .filter((s) => s.near && canTakeOver(s.i))
    .map((s) => s.i.v.id);

export function cycleShip(dir: 1 | -1) {
  const me = live.active?.id ?? "";
  const ids = [me, ...nearFlyable()].sort();
  if (ids.length < 2) return showMsg("No other ship to fly within 2.5 km");
  go(ids[(ids.indexOf(me) + dir + ids.length) % ids.length]);
}
/** Double-clicked one of one's own ships in the flight view: fly it, if it is near and can be flown. */
export function flyClicked(id: string | undefined) {
  if (!id || appMode !== "flight" || mapMode || !nearFlyable().includes(id))
    return;
  partMenu.hide();
  go(id);
}
/** Double-clicked the flight view: the ship there, if it isn't one's own in front. */
export function flyAt(ray: THREE.Raycaster) {
  if (!mapMode && !rocket.pickAny(ray)) flyClicked(fleet.pick(ray)?.ship);
}
