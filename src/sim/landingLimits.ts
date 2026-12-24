import { takes } from "./difficulty";
import { numberOr } from "./values";
import {
  MAX_TILT,
  MAX_TILT_LEGS,
  SAFE_SPEED,
  SAFE_SPEED_LEGS,
  SAFE_SPEED_TOUGH,
} from "./limits";

/** How hard it may land on rock, m/s, and how far over, degrees. podSpeed: a survival pod takes this and any tilt. */
export const landingLimits = (
  body: number,
  legs: boolean,
  tough: boolean,
  podSpeed: number | null,
) =>
  podSpeed !== null
    ? {
        speed: numberOr("landingSpeed", takes(podSpeed), "rock"),
        tilt: numberOr("landingTilt", 180, "rock"),
      }
    : {
        speed: numberOr(
          "landingSpeed",
          takes(legs ? SAFE_SPEED_LEGS : tough ? SAFE_SPEED_TOUGH : SAFE_SPEED),
          "rock",
        ),
        tilt: numberOr(
          "landingTilt",
          tough ? 180 : legs ? MAX_TILT_LEGS : MAX_TILT,
          "rock",
        ),
      };
