/** Where a ship starts from at its base: the last one chosen there for ships of its kind (planes and the rest), else what suits it. Kept on this device. */
import { partDef } from "../vessel/catalog";
import { compile, type Craft } from "../vessel/craft";
import { planeFacts } from "../vessel/plane";
import {
  PAD,
  siteById,
  spotsOf,
  startsAt,
  standAt,
  type Placed,
  type Spot,
} from "../terrain/sites";
import { BODIES } from "../sim/bodies";
import { heights, orbitOf, wheres } from "../ui/place";
import { labelOf, suits, type SpotsNow, type StartNow } from "../ui/spots";
import { live } from "./ctx";
import type { When } from "./launching";
import { chooseSite, newSite } from "./ownShips";
import { padReady } from "./padRepair";
import { canPlace } from "./place";
import { inStory, toShack } from "./safe";
import { ownSites, siteChoice } from "./worldNow";
import { clearFor } from "./wrecks";

/** It stands on its wheels with its nose ahead, as the builder lays it down. */
export const lies = (c: Craft) => !!planeFacts(compile(c))?.wheels;
/** It has no engine that breathes air: the winch is how it gets up (sim/winch.ts). */
export const towed = (c: Craft) =>
  lies(c) && !compile(c).parts.some((p) => partDef(p.def).engine?.air);
const key = (s: Placed, c: Craft) =>
  `spacecase.spot.${live.world.id}.${s.id}.${lies(c) ? "plane" : "ship"}`;
/** The one chosen, if it is still there. */
export function chosenSpot(s: Placed, c: Craft): Spot | undefined {
  const p = localStorage.getItem(key(s, c));
  return p !== null && spotsOf(s, towed(c)).includes(p) ? p : undefined;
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
        towed: towed(c),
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

// ---- The builder's Start from pane: where from, and when -----------------------------
let when: When = "now";
/** Put straight into orbit there, so many km up (km 0: as is usual there). */
let orbit: { world: string; km: number } | null = null;
/** What the Start from pane has chosen for this ship. now: a player who comes to a pad at night is asked, as ever. */
export function chosenStart(
  c: Craft,
): { body: number; km: number } | { when: When | undefined } {
  const { inOrbit, orbit: o } = startNow(c);
  return inOrbit && o
    ? { body: Number(o.world), km: o.km }
    : { when: when === "now" ? undefined : when };
}
export function startNow(c: Craft): StartNow {
  const s = siteById(live.world.site);
  const all = spotsFor(c);
  const best = suits(s, lies(c));
  const on = spotOf(s, c);
  const worlds = canPlace()
    ? (wheres(c, { near: [], bases: [] }).find(([, of]) =>
        of.some(([v]) => orbitOf(v)),
      )?.[1] ?? [])
    : [];
  const world =
    worlds.find(([v]) => v === orbit?.world)?.[0] ??
    worlds.find(([v]) => v === String(s.body))?.[0] ??
    worlds.at(0)?.[0];
  const range = world && heights(BODIES[+world]);
  const within =
    range && orbit && orbit.km >= range.low && orbit.km <= range.high;
  return {
    base: s,
    bases: ownSites(),
    pickBase: chooseSite,
    newBase: siteChoice() ? () => void newSite() : null,
    spots: spotsOf(s, towed(c)).map((id) => ({
      id,
      name: labelOf(s, id),
      suits: id === best,
    })),
    on,
    spotName: labelOf(s, on),
    onPad: !s.strips.some((q) => q.id === startsAt(s, on)?.id),
    go: (p) => {
      orbit = null;
      chooseSpot(s, c, p);
    },
    first: all?.first,
    inOrbit: !!orbit && !!range,
    orbit: range
      ? {
          name: BODIES[+world].name,
          world,
          worlds: worlds.map(([v]) => [v, BODIES[+v].name]),
          km: within ? orbit!.km : range.usual,
          low: range.low,
          high: range.high,
          set: (w, km) => (orbit = { world: w, km }),
        }
      : null,
    when,
    whens: [
      ["now", "Now"],
      ["day", "By day"],
      ["night", "By night"],
    ],
    setWhen: (w) => (when = w as When),
  };
}
