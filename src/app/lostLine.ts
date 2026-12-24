/** The ship one rides in has gone quiet: blue lights and a card counting down. left: s before one beams out (null: well again). */
import { lost } from "../render/lostTint";
import { hideCard, showCard } from "../ui/cards";

let shown = "";
export function showLostLine(left: number | null, who = "") {
  lost.value = left === null ? 0 : 1;
  const title = left === null ? "" : `Lost touch with ${who}'s ship… ${left}`;
  if (title === shown) return;
  shown = title;
  if (title) showCard("lost", { title, buttons: [] });
  else hideCard("lost");
}
