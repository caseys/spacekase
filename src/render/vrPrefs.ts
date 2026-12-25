import { VR, failedTries, lastTry, vrStep } from "./vrLog";

const FIRST = "spacerace.vrFirst";

/** The last try never drew: this one leaves out what may be too much for the headset (smooth edges, shadows, full sharpness). */
export const VR_SAFE = VR && (!!lastTry || failedTries > 1);
export type VrLook = "low" | "medium" | "high";

/**
 * A Quest 3 or newer (3, 3S, ...): the only headsets that start above the lowest quality. The browser's user agent names the model
 * ("Quest 2", "Quest 3", "Quest Pro"); one that doesn't (an older Quest browser) is judged by its memory: 8 GB or more. Quest 1, 2,
 * Pro and anything unknown start on the lowest. Outside a headset nothing changes.
 */
export const QUEST_STRONG = (() => {
  if (!VR) return true;
  const m = /\bQuest\s*(Pro|\d+)/i.exec(navigator.userAgent);
  if (m) return /^\d+$/.test(m[1]) && Number(m[1]) >= 3;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 0;
  return mem >= 8 && !/\bQuest\b/i.test(navigator.userAgent);
})();
/** Saved values count only for what the player chose here; the rest follow the headset's own default, so they can change. */
const CHOSEN = "spacerace.vrChosen";
const chosenKeys = (() => {
  try {
    return new Set<string>(
      JSON.parse(localStorage.getItem(CHOSEN) ?? "[]") as string[],
    );
  } catch {
    return new Set<string>();
  }
})();
/** The player's own choices for VR, kept in this browser. sharp: how many of the headset's pixels are drawn, each way (vrSharp.ts). */
export const vrPrefs = {
  sharp: 0,
  shadows: !VR_SAFE && QUEST_STRONG,
  swap: false,
  /** How far one push of the stick turns, degrees; 0: as long as it is pushed. */
  turn: 30,
  /** Dark edges while moving. */
  edges: true,
  /** Played from a chair: on foot they are as tall as if they stood. */
  sitting: false,
  rumble: true,
  /** How often a part was taken or its settings opened with the trigger in the builder, up to when nothing need be said about holding on to take it. */
  tapped: 0,
  /** How far the map leans toward them, degrees. */
  mapLean: 0,
  /** Both eyes drawn at once (multiview.ts), a trial. From the next time the page is loaded. */
  multiview: false,
  /** Draw VR with WebGPU: an experiment, broken on a Quest 3. From the next time the page is loaded. */
  webgpuTrial: false,
  /** How much there is to see: without air and clouds, with them, and with more plants and shadows. */
  look: (QUEST_STRONG ? "medium" : "low") as VrLook,
  /** How often the headset shows a new picture, Hz. 0: as it likes. */
  hz: 0,
  ...(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("spacerace.vrPrefs") ?? "{}",
      ) as Record<string, unknown>;
      // (Earlier versions saved the defaults, too: those three follow the headset unless they were chosen.)
      for (const k of ["look", "shadows", "sharp"])
        if (!chosenKeys.has(k)) delete saved[k];
      return saved;
    } catch {
      return {};
    }
  })(),
};
export function keepVr(p: Partial<typeof vrPrefs>) {
  Object.assign(vrPrefs, p);
  try {
    for (const k of Object.keys(p)) chosenKeys.add(k);
    localStorage.setItem(CHOSEN, JSON.stringify([...chosenKeys]));
    localStorage.setItem("spacerace.vrPrefs", JSON.stringify(vrPrefs));
  } catch {
    /* private mode */
  }
}

/** The look in use now. */
export const vrLook = (): VrLook => (VR_SAFE ? "low" : vrPrefs.look);

/** Whether the title's buttons go into the headset, or leave that to the button in flight. */
export const vrFirst = () => {
  try {
    return VR && localStorage.getItem(FIRST) !== "off";
  } catch {
    return VR;
  }
};
export function chooseVr(on: boolean) {
  vrStep("box", on ? "ticked" : "unticked");
  try {
    localStorage.setItem(FIRST, on ? "on" : "off");
  } catch {
    /* private mode */
  }
}
