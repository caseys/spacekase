/** Every cockpit screen while a bail out is counted down: how long to go, and CANCEL for whoever called it. */
import { BACK, H, RED, W, say, type Sheet } from "./cockpitPages";

/** Set from the crew's snapshot (src/app/bailCount.ts). left: s to go, null: none counted down. */
export const bailing: { left: number | null; cancel: (() => void) | null } = {
  left: null,
  cancel: null,
};

export function bailSheet(): Sheet | null {
  const { left, cancel } = bailing;
  if (left === null) return null;
  const n = Math.max(1, Math.ceil(left));
  // On for most of each second, off for the rest of it.
  const lit = left - Math.floor(left) > 0.3;
  return {
    key: `bail${n}${lit}${!!cancel}`,
    keys: cancel ? [{ label: "CANCEL", act: "mod", run: cancel }] : [],
    paint: (g) => {
      g.fillStyle = lit ? "#3a0a08" : BACK;
      g.fillRect(0, 0, W, H);
      g.strokeStyle = RED;
      g.lineWidth = 8;
      g.strokeRect(10, 10, W - 20, 410);
      say(g, "BAIL OUT IN", W / 2, 120, 44, RED, "center", 700);
      say(g, String(n), W / 2, 330, 200, RED, "center", 800);
    },
  };
}
