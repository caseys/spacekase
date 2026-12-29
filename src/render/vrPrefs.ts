import { type Preset, headsetLevelFrom } from "../quality";
import { VR, down, gpuTry, vrStep, warpTry } from "./vrLog";

const FIRST = "spacerace.vrFirst";

/**
 * Multipass failed: this load, and only this one, also leaves out what may be too much for the headset (its layers,
 * smooth edges, shadows, full sharpness).
 */
export const VR_SAFE = VR && down === "safe";
/**
 * How much there is to see in a headset, and which of the phones' and headsets' levels it is (quality.ts). Standard is
 * the lowest with air and clouds; the upper ones are for a headset on a strong computer.
 */
export const VR_LOOKS = {
  low: "low",
  standard: "low",
  medium: "medium",
  high: "high",
  ultra: "ultra",
} as const satisfies Record<string, Preset>;
export type VrLook = keyof typeof VR_LOOKS;

/**
 * A Quest 3 or newer (3, 3S, ...): the only headsets that start with shadows. The browser's user agent names the model
 * ("Quest 2", "Quest 3", "Quest Pro"); one that doesn't (an older Quest browser) is judged by its memory: 8 GB or more. Quest 1, 2,
 * Pro and anything unknown start without. Outside a headset nothing changes.
 */
export const QUEST_STRONG = (() => {
  if (!VR) return true;
  const m = /\bQuest\s*(Pro|\d+)/i.exec(navigator.userAgent);
  if (m) return /^\d+$/.test(m[1]) && Number(m[1]) >= 3;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 0;
  return mem >= 8 && !/\bQuest\b/i.test(navigator.userAgent);
})();
/** The level every headset begins with. */
export const FIRST_LEVEL: VrLook = "standard";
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
/** What draws VR: each eye by itself, both at once, that with Space Warp, or WebGPU. */
const DRAWINGS = ["multi", "single", "warp", "webgpu"] as const;
export type Drawing = (typeof DRAWINGS)[number];

/** The player's own choices for VR, kept in this browser. sharp: how many of the headset's pixels are drawn, each way (vrSharp.ts). */
export const vrPrefs = {
  sharp: 0,
  /** A little less sharp for a moment when frames run late (vrSharp.ts). */
  ease: false,
  /** What draws VR. Space Warp counts from the next time VR is entered, the rest from the next time the page is loaded. */
  drawing: "single" as Drawing,
  /** Space Warp was on when last chosen between: what a failed try of WebGPU goes back to. */
  warp: false,
  /** Saved with the choices made since Space Warp was turned off for everybody: without it, a saved "on" doesn't count. */
  warpOffOnce: true,
  /** Counts only where chosen (vrShadows). */
  shadows: !VR_SAFE && QUEST_STRONG,
  swap: false,
  /** How far one push of the stick turns, degrees; 0: as long as it is pushed. */
  turn: 30,
  /** Dark edges while moving. */
  edges: true,
  /** No foveation at any level, to compare by. */
  foveationOff: false,
  /** Played from a chair: on foot they are as tall as if they stood. */
  sitting: false,
  rumble: true,
  /** How often a part was taken or its settings opened with the trigger in the builder, up to when nothing need be said about holding on to take it. */
  tapped: 0,
  /** How far the map leans toward them, degrees. */
  mapLean: 0,
  level: FIRST_LEVEL as VrLook,
  /** How often the headset shows a new picture, Hz. 0, Auto: as the level has it (LEVEL_HAS). */
  hz: 0,
  /** The rates it offered when last entered, for the page's menu. */
  rates: [] as number[],
  ...(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("spacerace.vrPrefs") ?? "{}",
      ) as Record<string, unknown>;
      // (Earlier versions saved the defaults, too: these follow the headset unless they were chosen.)
      for (const k of ["level", "shadows", "sharp", "ease"])
        if (!chosenKeys.has(k)) delete saved[k];
      // (It stopped VR from starting: off once, also where it was on. Turned on again, it stays on.)
      if (!saved.warpOffOnce) delete saved.warp;
      // (saved before this was one choice: two switches)
      if (!DRAWINGS.includes(saved.drawing as Drawing))
        saved.drawing = saved.webgpuTrial
          ? "webgpu"
          : saved.warp
            ? "warp"
            : "single";
      delete saved.webgpuTrial;
      // (not picked: it goes by the level, vrDrawing)
      if (!chosenKeys.has("drawing")) delete saved.drawing;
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
/** The player has chosen this one for themselves: it no longer follows the level or the headset. */
export const chose = (key: keyof typeof vrPrefs) => chosenKeys.has(key);
/** Handed back: it follows the level again. */
export function followLevel(key: keyof typeof vrPrefs) {
  chosenKeys.delete(key);
  try {
    localStorage.setItem(CHOSEN, JSON.stringify([...chosenKeys]));
  } catch {
    /* private mode */
  }
}

/** This load draws each eye by itself, without the headset's layers: chosen, or after a start that failed. */
/** Set while drawing straight into the headset's picture isn't proven: found at the next load, the page died in it. */
const STRAIGHT_TRY = "spacerace.vrStraightTry";
/** Why it is not tried here: SWITCHED_OFF, or a failure, which counts only for the build it was in. */
const STRAIGHT_OFF = "spacerace.vrStraightOff";
const SWITCHED_OFF = "switched off";
declare const __BUILD__: string;
const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "";
const failedHere = (why: string) => `${BUILD}|${why}`;
const isOff = () => {
  const v = localStorage.getItem(STRAIGHT_OFF);
  return v === SWITCHED_OFF || !!v?.startsWith(`${BUILD}|`);
};
export const straightDied = (() => {
  try {
    if (!localStorage.getItem(STRAIGHT_TRY)) return false;
    localStorage.setItem(STRAIGHT_OFF, failedHere("the page was gone in it"));
    localStorage.removeItem(STRAIGHT_TRY);
    return true;
  } catch {
    return false;
  }
})();
/** Each eye by itself and no layers: as chosen, or for this one load because both at once failed. */
export const MULTIPASS =
  VR_SAFE ||
  // (a page that died drawing straight says nothing about both eyes at once)
  (VR && down === "multi" && !straightDied) ||
  vrPrefs.drawing === "multi";

/**
 * WebGL draws the world straight into the headset's picture, with no buffer of three.js's in between and no copy
 * (vrBackend.ts): on a Quest, with both eyes drawn at once. ?straight=0 in the page's address leaves it out, ?straight
 * tries it on any headset.
 */
const asked = new URLSearchParams(location.search).get("straight");
/** Set when it was switched on by hand: then it is tried on any headset. */
const STRAIGHT_ON = "spacerace.vrStraightOn";
/** As switched, and as a fallback left it. */
export function straightPicked() {
  if (asked === "0") return false;
  try {
    return (
      !isOff() &&
      (asked !== null ||
        !!localStorage.getItem(STRAIGHT_ON) ||
        /OculusBrowser|\bQuest\b/i.test(navigator.userAgent))
    );
  } catch {
    return false;
  }
}
const picked = () => VR && !MULTIPASS && straightPicked();
let mayStraight = picked();
/** This page can't, whatever is picked. */
let cannot = false;
/** By the settings' switch, for the next session. On again, what a fallback stored is forgotten. */
export function pickStraight(on: boolean) {
  try {
    if (on) {
      localStorage.removeItem(STRAIGHT_OFF);
      localStorage.setItem(STRAIGHT_ON, "1");
    } else {
      localStorage.setItem(STRAIGHT_OFF, SWITCHED_OFF);
      localStorage.removeItem(STRAIGHT_ON);
    }
  } catch {
    /* private mode */
  }
  mayStraight = !cannot && picked();
}
/** For the next session. (Not with Space Warp: the two together are untried.) */
export const wantsStraight = () => mayStraight && !wantsWarp();
/** The session on, or last had, draws that way. */
export let straight = false;
export function setStraight(on: boolean) {
  straight = on;
}
/** Not on this page. */
export function noStraightHere() {
  cannot = true;
  mayStraight = straight = false;
}
export function straightTry(on: boolean) {
  try {
    if (on) localStorage.setItem(STRAIGHT_TRY, "1");
    else localStorage.removeItem(STRAIGHT_TRY);
  } catch {
    /* private mode */
  }
}
/** It failed: not again. false: that could not be saved, so a new page would only try it again. */
export function straightOff(why: string) {
  mayStraight = false;
  straightTry(false);
  try {
    // (switched off meanwhile: that stays, whatever the build)
    if (localStorage.getItem(STRAIGHT_OFF) !== SWITCHED_OFF)
      localStorage.setItem(STRAIGHT_OFF, failedHere(why));
    return true;
  } catch {
    return false;
  }
}

/** What draws VR at that level: as picked, else as the level has it. */
export const vrDrawing = (look = vrLook()): Drawing =>
  chosenKeys.has("drawing") ? vrPrefs.drawing : LEVEL_HAS[look].drawing;
export const wantsWarp = () => vrDrawing() === "warp";

/** WebGPU failed: back to both eyes at once, with Space Warp if it was on. */
export function leaveWebgpu() {
  if (vrPrefs.drawing === "webgpu")
    keepVr({ drawing: vrPrefs.warp ? "warp" : "single" });
}
// (the page died while WebGPU was starting)
if (gpuTry) leaveWebgpu();
/** The look in use now. */
export const vrLook = (): VrLook => {
  if (VR_SAFE || !Object.hasOwn(VR_LOOKS, vrPrefs.level)) return "low";
  return vrPrefs.level;
};
headsetLevelFrom(() => VR_LOOKS[vrLook()]);

/**
 * What else a level comes with, till the player chooses it for themselves; a choice stays theirs at every level.
 * hz: where the headset offers that rate; 0: as it likes. drawing: Space Warp where the level is more than a Quest draws
 * in time. coarse: how much coarser the edges of each eye's picture are drawn (foveation), 0 not at all to 1 the most.
 */
const SHADED = !VR_SAFE && QUEST_STRONG;
export const LEVEL_HAS: Record<
  VrLook,
  { shadows: boolean; hz: number; drawing: "single" | "warp"; coarse: number }
> = {
  low: { shadows: false, hz: 0, drawing: "single", coarse: 1 },
  standard: { shadows: SHADED, hz: 0, drawing: "single", coarse: 2 / 3 },
  medium: { shadows: SHADED, hz: 72, drawing: "warp", coarse: 2 / 3 },
  high: { shadows: SHADED, hz: 0, drawing: "single", coarse: 1 / 3 },
  ultra: { shadows: SHADED, hz: 0, drawing: "single", coarse: 0 },
};
// (the page died while Space Warp was starting: here, as it takes the level's)
if (warpTry && wantsWarp()) keepVr({ drawing: "single", warp: false });
/** Whether there are shadows in the headset at that level. */
export const vrShadows = (look = vrLook()) =>
  chosenKeys.has("shadows") ? vrPrefs.shadows : LEVEL_HAS[look].shadows;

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
