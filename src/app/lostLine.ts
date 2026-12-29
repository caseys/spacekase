/** A line has gone quiet: blue lights and a card. Of the ship one rides in, it counts down. left: s before one beams out (null: well again). */
import { lost } from "../render/lostTint";
import { hideCard, showCard } from "../ui/cards";

let shown = "";
export function showLostLine(left: number | null, who = "") {
  show(left === null ? "" : `Lost touch with ${who}'s ship… ${left}`);
}
/** One's own line to the online world is gone, and the flight waits (online/beat.ts). */
export function showPaused(on: boolean) {
  show(on ? "Connection lost: your flight waits till it's back" : "");
}
function show(title: string) {
  lost.value = title ? 1 : 0;
  if (title === shown) return;
  shown = title;
  if (title) showCard("lost", { title, buttons: [] });
  else hideCard("lost");
}
