/** Where a ship starts from at its base: the last one chosen there for ships of its kind (planes and the rest), else what suits it. Kept on this device. */
import { compile, type Craft } from "../vessel/craft";
import { planeFacts } from "../vessel/plane";
import {
  PAD,
  siteById,
  spotsOf,
  standAt,
  type Placed,
  type Spot,
} from "../terrain/sites";
import { suits, type SpotsNow } from "../ui/spots";
import { live } from "./ctx";
import { padReady } from "./padRepair";
import { inStory, toShack } from "./safe";
import { clearFor } from "./wrecks";

/** It stands on its wheels with its nose ahead, as the builder lays it down. */
export const lies = (c: Craft) => !!planeFacts(compile(c))?.wheels;
const key = (s: Placed, c: Craft) =>
  `spacecase.spot.${live.world.id}.${s.id}.${lies(c) ? "plane" : "ship"}`;
/** The one chosen, if it is still there. */
export function chosenSpot(s: Placed, c: Craft): Spot | undefined {
  const p = localStorage.getItem(key(s, c));
  return p !== null && spotsOf(s).includes(p) ? p : undefined;
}
/** The one it goes to. */
export const spotOf = (s: Placed, c: Craft): Spot =>
  chosenSpot(s, c) ?? suits(s, lies(c));
export function chooseSpot(s: Placed, c: Craft, p: Spot) {
  localStorage.setItem(key(s, c), p);
}
/** For the ship chooser: the pads and runways of the launch site (null: just the one). */
export function spotsFor(c: Craft): SpotsNow | null {
  const s = siteById(live.world.site);
  // In the story one can also just go and stand at one's radio, the club's glider outside.
  const first =
    inStory() && s.strips.length
      ? { label: "Radio Shack", go: () => void toShack() }
      : undefined;
  return spotsOf(s).length < 2 && !first
    ? null
    : {
        site: s,
        on: spotOf(s, c),
        taken: [],
        first,
        go: (p) => chooseSpot(s, c, p),
      };
}
/** Ready to launch from where it goes: a pad there repaired and clear. */
export async function readyAt(
  s: Placed,
  c: Craft,
  engineer: boolean,
  say: (text: string) => void,
): Promise<boolean> {
  const [to, by] = standAt(s.id, spotOf(s, c));
  return (
    by !== PAD ||
    ((await padReady(c, to, engineer, say)) && (await clearFor(c, to, say)))
  );
}
