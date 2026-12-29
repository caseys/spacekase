/**
 * The crash prompt: after the vessel is destroyed, a box that offers the pad, a return point or the builder.
 * startCrashPrompt() builds it and listens for `destroyed`; hideCrash() closes it.
 */
import { onSimEvent } from "../sim/events";
import { menuAsks } from "../ui/cards";
import { button, dialogOpen } from "../ui/worlds";
import { marksOf } from "../world/store";
import { lockedWhy } from "../gate/page";
import { appMode, editor, live, menu, snap } from "./ctx";
import { onceDown, whyLost } from "./aloft";
import { retryLabel, retryMark } from "./landed";
import { inStory, restartLabel, safeShip, safeWays, toShack } from "./safe";
import { school } from "./school";
import { story } from "./story";
import { goBack } from "./switching";
import { toggleMenu } from "./gameMenu";

/** What it takes of main.ts. */
let main: { goHangar: () => Promise<void> };
export function wireCrashPrompt(hooks: typeof main) {
  main = hooks;
}

export let crashBox!: HTMLDivElement;
let crashOff = () => {};
export function hideCrash() {
  crashOff();
  crashBox.classList.remove("open");
}
export const startOver = () =>
  live.world.revert ? void goBack("launch") : editor.launchNow();
/** The box's rows, as last offered. */
let ways: { label: string; act(): void; primary: boolean }[] = [];
const way = (label: string, fn: () => void, primary = false, back = false) => ({
  label,
  primary,
  act() {
    if (!(back && lockedWhy("no_revert"))) hideCrash(); // (locked: fn says why, and the box stays)
    fn();
  },
});

export function startCrashPrompt() {
  crashBox = document.createElement("div");
  crashBox.id = "crash";
  crashBox.innerHTML =
    '<div class="crash-box"><button class="crash-x" title="Close (Esc)" aria-label="Close">✕</button><div class="crash-title">Vessel destroyed</div><div class="crash-why"></div><div class="crash-btns"></div></div>';
  document.body.appendChild(crashBox);
  crashBox.querySelector<HTMLElement>(".crash-x")!.onclick = () => hideCrash();
  menuAsks(() =>
    dialogOpen() || !crashBox.classList.contains("open")
      ? null
      : {
          title: crashBox.querySelector(".crash-title")!.textContent!,
          text: crashBox.querySelector(".crash-why")!.textContent!,
          buttons: [...ways, { label: "Close", act: hideCrash }],
        },
  );
  onSimEvent((e) => {
    if (e.type !== "destroyed") return;
    hideCrash();
    crashBox.querySelector<HTMLElement>(".crash-why")!.textContent = whyLost(
      e.reason,
    );
    // Let the explosion play out first, and whoever is out there come down.
    crashOff = onceDown(2500, () => {
      if (appMode !== "flight" || snap?.mode !== "destroyed") return;
      if (story?.home.wakes()) return; // on the way there by itself
      if (school?.flying()) return; // it says what comes next
      const btns = crashBox.querySelector(".crash-btns")!;
      const marks = marksOf(live.world.revert);
      // The try just made comes first: going again is what it is most likely wanted for.
      const again = safeShip() ? null : retryMark();
      // In the story there is one way on: back to the radio.
      ways = inStory()
        ? [way("Recover, back to the Radio Shack", () => void toShack(), true)]
        : [
            ...safeWays(way),
            ...(again
              ? [
                  way(
                    retryLabel(again.label),
                    () => void goBack(again),
                    true,
                    true,
                  ),
                ]
              : []),
            way(
              restartLabel(),
              startOver,
              !safeShip() && !again,
              !!live.world.revert,
            ),
            ...marks
              .filter((m) => m !== again)
              .slice(-2)
              .reverse()
              .map((m) =>
                way(`Return to: ${m.label}`, () => void goBack(m), false, true),
              ),
            way("Builder", () => void main.goHangar()),
          ];
      btns.replaceChildren(
        ...ways.map((w) => button(w.label, w.act, w.primary ? "primary" : "")),
      );
      if (menu.open) toggleMenu(false);
      crashBox.classList.add("open");
    });
  });
}
