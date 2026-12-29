/** What one sees and hears of the cabin being pumped out (src/sim/cabinAir.ts). */
import { airlockSound } from "../audio/airlock";
import { showBail } from "./bailCount";

let said = -1;
let red: HTMLElement | null = null;
/** The airlock's red and yellow, over the cabin on the screen. */
function flash(on: boolean) {
  if (on === !!red?.isConnected) return;
  if (!on) return red?.remove();
  red = document.createElement("div");
  red.style.cssText =
    "position:fixed;inset:0;pointer-events:none;mix-blend-mode:multiply";
  red.animate([{ background: "#ff4638" }, { background: "#ffd94d" }], {
    duration: 570,
    iterations: Infinity,
    direction: "alternate",
  });
  document.body.appendChild(red);
}
export function showCabinAir(
  crew: {
    helmets?: boolean;
    pumping?: number;
    filling?: number;
    brace?: number;
  },
  cockpit: { helmets: boolean; on: boolean },
  say: (text: string) => void,
) {
  cockpit.helmets = !!crew.helmets;
  const { pumping, filling, brace } = crew;
  showBail(brace, cockpit.on);
  flash(cockpit.on && (pumping !== undefined || brace !== undefined));
  const tens = pumping === undefined ? -1 : Math.ceil(pumping / 10);
  // Out of 7 s of pumping; the last of it gone as the count ends. Before a bail out up high only part of it goes, fast:
  // then the hatch is thrown open and does the rest. After the last one is in, it comes back in a few seconds.
  if (pumping !== undefined) airlockSound(Math.min(1, pumping / 7), 0);
  else if (brace !== undefined && crew.helmets)
    airlockSound(0.55 + 0.45 * (brace / 4), 0);
  else if (filling !== undefined) airlockSound(1 - filling / 4, 1);
  else if (said === 1) airlockSound(0, 0);
  if (tens === said) return;
  if (said !== -1 && tens > 0) say(`Pumping out the cabin: ${tens * 10} s`);
  said = tens;
}
