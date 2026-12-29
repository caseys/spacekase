/** The title once one is in a world already, for a headset: the page's own is only there as a page starts, and starting a page anew ends VR. */
import { titleLines } from "../ui/splash";
import { button, el } from "../ui/worlds";
import type { Vessel } from "../world/store";
import { appMode, live } from "./ctx";
import { BUILD } from "./deviceReport";
import { builderLines } from "./leaving";
import type { VrView } from "../render/vr";
import type * as THREE from "three/webgpu";
import { applied } from "./applying";
import { dropVr, vrHeld, whenGranted } from "../title/front";

/** The page's menu is open behind it, so the flight waits. */
export function vrTitle(
  vr: VrView,
  h: {
    whereIs(v: Vessel): string;
    /** The menu is open still: a headset taken off leaves the player there. */
    open(): boolean;
    close(): void;
    pad(): unknown;
    builder(): unknown;
    worlds(into: HTMLElement): unknown;
  },
) {
  const root = el("div");
  const box = el("div", "sp-btns");
  const list = el("div");
  const go = (label: string, act?: () => unknown) =>
    button(
      label,
      () => {
        h.close();
        void act?.();
      },
      act ? "sp-start sp-alt" : "sp-start",
    );
  box.append(
    go("Continue"),
    go("Launch pad", () => h.pad()),
  );
  // (in the builder, Continue is the way back to it)
  const v = appMode === "flight" ? live.active : null;
  if (appMode === "flight") box.append(go("Builder", () => h.builder()));
  // (the page's menu is open there: the flight waits for whoever takes the headset off)
  box.append(button("Exit VR", () => vr.leave("the title"), "sp-start sp-alt"));
  root.append(box, list, el("div", "sp-build", BUILD));
  titleLines(
    box,
    v ? [v.name, h.whereIs(v)] : builderLines(live.world.name, live.all.length),
  );
  void h.worlds(list);
  vr.pages.show(root, () => h.open());
}

// ---- A headset gone into from the page's own title, before the game draws ----
let looping = false;
let headset: { vr: VrView; renderer: THREE.WebGPURenderer } | null = null;
/** Some headsets carry VR over from one page to the next, as when another world is opened: the title is a board in there then, whose buttons are the page's own. */
export function wireTitleVr(vr: VrView | null, renderer: THREE.WebGPURenderer) {
  if (!vr) return;
  headset = { vr, renderer };
  whenGranted(() => {
    const root = document.getElementById("splash");
    if (!root || applied?.vr) return; // (applying.ts goes in by itself)
    const box = root.querySelector<HTMLElement>(".sp-btns")!;
    vr.pages.show(
      root.querySelector(".sp-main")!,
      () =>
        root.isConnected &&
        !root.classList.contains("gone") &&
        box.style.display !== "none",
    );
    void vr.enter();
    waitIn(vr, renderer);
  });
}
/** Into the headset before the game draws, if the player starts in there. Only in a press, or with the session one asked for (title/front.ts). */
export function goVr() {
  if (!headset?.vr.wanted) return dropVr();
  if (vrHeld()) void headset.vr.enter();
  else headset.vr.go();
  waitIn(headset.vr, headset.renderer);
}
/** The same whatever they chose on the title: from the page that says settings are taken up. */
export async function enterVr() {
  if (!headset) return;
  const { vr, renderer } = headset;
  const going = vr.enter();
  waitIn(vr, renderer);
  await going;
}
/** What is seen in there until the game draws. */
function waitIn(vr: VrView, renderer: THREE.WebGPURenderer) {
  if (looping || each) return;
  each = () => {
    if (vr.on) vr.render(null);
  };
  void renderer.setAnimationLoop(() => each!());
}
/** What is done each frame, once a headset was gone into before the game had its own loop. */
let each: (() => void) | null = null;
/**
 * The game's frame loop from now on. In a headset already it takes the loading view's place inside the loop that is
 * there: setting another on the renderer would take three.js's own out, which works out the eyes.
 */
export function startLoop(renderer: THREE.WebGPURenderer, loop: () => void) {
  looping = true;
  if (each) each = loop;
  else void renderer.setAnimationLoop(loop);
}
