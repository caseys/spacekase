import { fmtTime } from "./hud";
import { dot, len, norm, qRotate, type Quat, type Vec3 } from "../sim/vec";

/**
 * The bar in the maneuver panel: lining up and the last minute before the burn, then how much of it is done.
 * left: Δv still to burn (world, m/s); null hides the bar. starts: s until it is to be lit. Returns how full it is, 0..1.
 */
export function drawBurnBar(
  el: HTMLElement,
  left: Vec3 | null,
  { D, begun }: { D: Vec3; begun: boolean },
  ship: { q: Quat; thrust: number },
  starts: number,
): number {
  // (a burn of nothing has no way to turn to)
  const none = !left || !len(left);
  if (el.hidden !== none) el.hidden = none;
  if (!left || none) return 0;
  const nose = dot(qRotate(ship.q, [0, 1, 0]), norm(left));
  const off = (Math.acos(Math.max(-1, Math.min(1, nose))) * 180) / Math.PI;
  const late = !begun && starts <= 0;
  const level = Math.max(
    0,
    Math.min(1, 1 - (begun ? len(left) / Math.max(0.1, len(D)) : starts / 60)),
  );
  let says = off < 5 ? "Lined up" : "Turn to the mark";
  if (late) says = "Burn now";
  if (begun) says = ship.thrust > 0 ? "Burning" : "Burn paused";
  const note = begun ? `${Math.floor(level * 100)}%` : `${off.toFixed(0)}° off`;
  const [name, value, bar] = Array.from(el.children) as HTMLElement[];
  if (name.textContent !== says) name.textContent = says;
  if (value.textContent !== note) value.textContent = note;
  el.classList.toggle("lit", begun || late);
  el.classList.toggle("ok", !begun && !late && off < 5);
  (bar.firstElementChild as HTMLElement).style.width =
    `${(level * 100).toFixed(1)}%`;
  return level;
}
let drawn = -1;
/** The same on the phone's pill (mobile.css). */
export function pillBar(level: number) {
  const full = Math.round(level * 200) / 200;
  if (full === drawn) return;
  drawn = full;
  document.body.style.setProperty("--burn", `${full}`);
}
/** The panel in a few words, for the pill. to: s until the middle of the burn. */
export const burnWords = (begun: boolean, to: number, left: Vec3) =>
  `${begun ? "Burning" : `Burn T−${fmtTime(Math.max(0, to))}`} · ${len(left).toFixed(0)} m/s`;
