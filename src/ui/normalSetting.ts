import { NORMAL_LEVELS, normalLevel, setNormalLevel } from "../render/bumpPic";
import { choice, type Setting } from "./quickSettings";

const NAMES = { off: "Off", low: "Low", full: "Full" };
const TIPS = {
  off: "Smooth from orbit and in packs, quickest",
  low: "Bumps, softly",
  full: "Full relief from orbit, and a pack's own bumps",
};
/** How bumpy worlds look from orbit, and how much of a mod world's own normal maps shows; live, no reload. */
export const normalSetting = (): Setting => ({
  ...choice(
    "normals",
    "Graphics",
    "Bumps",
    () => NORMAL_LEVELS.map((l) => [l, NAMES[l], TIPS[l]]),
    normalLevel,
    setNormalLevel,
  ),
});
