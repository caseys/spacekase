/**
 * Into the cockpit and out again, the picture that hides what isn't loaded yet, and the one held while a ship is taken
 * in place.
 */
import {
  snap,
  float,
  rocket,
  cockpit,
  appMode,
  homeGround,
  partMenu,
  loadScreen,
  setIntro,
  mapMode,
  intro,
  setZoomIn,
  canvas,
  cutScenes,
  vr,
} from "./ctx";
import { audio } from "../audio/engine";
import { evaLeave } from "./evaControls";
import { toggleMap } from "./keyboard";
import { leaveFloat, startFloat, floater } from "./afloat";
import { showMsg, releaseMsg } from "./simLink";
import { uiHooks } from "../plugins/ui";
import { leaveCockpit } from "./cabin";
import { toBooth } from "./vrSeat";
import { loadingHeld, loadingTaken, sayUnder } from "../title/front";

/** s that the picture has been there, before the first sound: as the camera comes in to the pad, and elsewhere. */
const HEARD = { pad: 2.5, else: 1.2 };
let loadingUp = false;
let seenFor = 0;
/** Each frame: nothing is heard of the world until it is seen. seen: it is drawn, in a headset too. */
export function hearOnceSeen(seen: boolean, dt: number) {
  if (loadingUp || !seen) {
    seenFor = 0;
    return audio.cover(true);
  }
  seenFor += dt;
  if (seenFor > (intro ? HEARD.pad : HEARD.else)) audio.cover(false);
}

/** On at once; off with a fade. */
export function showLoading(on: boolean) {
  loadingUp = on;
  if (on) loadingTaken(); // (put up already by a press on the title before the game was there)
  if (on || appMode === "editor") audio.cover(on); // (in flight it is heard once it is drawn)
  if (on || !loadingHeld()) {
    loadScreen.style.transition = on
      ? "none"
      : "opacity .6s ease, visibility 0s linear .6s";
    loadScreen.style.opacity = on ? "1" : "0";
    loadScreen.style.pointerEvents = on ? "" : "none"; // a press while it fades is for what is under it
    loadScreen.style.visibility = on ? "visible" : "hidden";
    if (!on) sayUnder("");
  }
  homeGround.applyPerFrame = on ? 12 : 2;
}
/**
 * A ship taken in place (app/switching.ts): the last picture stays over the canvas until the new flight has been drawn,
 * so that what happens meanwhile (the sim starting it, shaders being built) is never seen. In a headset nothing can be
 * laid over it: it is dark while there is no flight, and clears from dark. gen: the flight waited for, once begun.
 */
let held: {
  still: HTMLCanvasElement | null;
  gen: number | null;
  late: number;
} | null = null;
export const pictureHeld = () => !!held;
/** draw: draws the picture as it stands, to be copied at once (a WebGPU canvas can't be read any later). */
export function holdPicture(draw: () => void) {
  if (held) return;
  let still: HTMLCanvasElement | null = null;
  if (!vr?.on) {
    draw();
    still = document.createElement("canvas");
    still.width = canvas.width;
    still.height = canvas.height;
    still.getContext("2d")!.drawImage(canvas, 0, 0);
    still.style.cssText =
      "position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none";
    canvas.after(still); // (under all that is shown over the canvas)
  }
  held = { still, gen: null, late: window.setTimeout(releasePicture, 15_000) };
}
export function awaitFlight(gen: number) {
  if (held) held.gen = gen;
}
/** A frame of the flight has been drawn, with its shaders. */
export function flightDrawn() {
  if (held && held.gen !== null && (snap?.gen ?? -1) >= held.gen)
    releasePicture();
}
export function releasePicture() {
  if (!held) return;
  clearTimeout(held.late);
  held.still?.remove();
  held = null;
  if (vr?.on) cutScenes.dark();
}
export function toggleInside() {
  if (appMode !== "flight" || !snap) return;
  if (float.id) return leaveFloat();
  if (!mapMode && !cockpit.on && !rocket.cabin() && floater())
    return startFloat(floater()!.id);
  if (mapMode) toggleMap();
  else if (cockpit.on) {
    leaveCockpit();
    return;
  }
  if (snap.mode === "destroyed") return;
  if (!rocket.cabin()) {
    showMsg("Nowhere to sit and fly it from");
    return;
  }
  evaLeave();
  setIntro(null);
  setZoomIn(null);
  releaseMsg();
  showLoading(false);
  partMenu.hide();
  cockpit.use(rocket.cabinDef(), rocket.cabin());
  cockpit.look.reset();
  cockpit.on = true;
  toBooth(false);
  uiHooks.emit("inside", {});
}
