import { TELLUS } from "../sim/bodies";
import { onSimEvent } from "../sim/events";
import { hideCard, showCard } from "../ui/cards";
import { appMode, live, snap } from "./ctx";
import { recoverHere } from "./safe";

/**
 * Down on Tellus and still for a few seconds after a touchdown: a card offers to recover the ship there. Once a
 * touchdown; it waits while the clock runs fast, a cut scene plays or the menu is open.
 */
const CARD = "landed";
const WAIT = 5000;
let wait: { ship: string; water: boolean; still: number } | null = null;
let up: string | null = null;

/** The flown ship can be recovered where it is: down on Tellus after a flight, one's own. */
export const canRecover = () =>
  !!snap &&
  appMode === "flight" &&
  snap.mode === "landed" &&
  snap.body === TELLUS.id &&
  !!live?.active?.flown && // (not still on the pad)
  !live.active.guest;

export function watchLandings(busy: () => boolean) {
  onSimEvent((e) => {
    if (e.type === "touchdown" && live?.active)
      wait = { ship: live.active.id, water: e.water, still: 0 };
    else if (e.type === "liftoff" || e.type === "destroyed") {
      wait = null;
      hideCard(CARD);
    }
  });
  setInterval(() => {
    const id = live?.active?.id;
    if (up && (up !== id || !canRecover())) {
      up = null;
      hideCard(CARD);
    }
    if (!wait) return;
    if (wait.ship !== id || (snap && snap.body !== TELLUS.id)) {
      wait = null;
      return;
    }
    if (!canRecover()) {
      wait.still = 0; // still bouncing or sliding
      return;
    }
    const now = performance.now();
    wait.still ||= now;
    if (now - wait.still < WAIT || busy() || (snap?.effWarp ?? 1) > 1) return;
    const water = wait.water;
    wait = null;
    up = id!;
    showCard(CARD, {
      title: water ? "Splashed down" : "Landed",
      text: "Well done! Recover it here?",
      buttons: [
        { label: "Recover", act: () => void recoverHere() },
        { label: "Keep flying", act: () => (up = null) },
      ],
    });
  }, 250);
}
