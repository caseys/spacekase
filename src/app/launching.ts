/**
 * launching.ts: the launch pad before a launch: who stands on it, and whether it is day there. main.ts asks it
 * on the way to the pad (rollOut), and lists of ships and sites use it too.
 */
import { BODIES, sunAt } from "../sim/bodies";
import { dot, len, norm, scale, sub } from "../sim/vec";
import {
  HOME,
  padsOf,
  placed,
  siteById,
  sites,
  type Placed,
} from "../terrain/sites";
import { fmtTime } from "../ui/hud";
import { ask } from "../ui/worlds";
import type { Vessel } from "../world/store";
import { live } from "./ctx";
import { showMsg } from "./simLink";
import { atWorld } from "../sim/axis";

/** A ship standing where the next one goes. */
export const standsAt = (v: Vessel, s: Placed, within: number) =>
  v.state.mode === "landed" &&
  v.state.body === s.body &&
  len(sub(v.state.pf!, scale(s.up, BODIES[s.body].radius + s.deck))) < within;
/** The same on any pad of a site. */
export const standsBy = (v: Vessel, s: Placed, within: number) =>
  padsOf(s).some((at) => standsAt(v, at, within));
export const onPad = (s: Placed) =>
  [...live.idle.values()].find((i) => standsAt(i.v, s, 60));

/** The one on any of a site's pads. */
export const onAnyPad = (s: Placed) =>
  padsOf(s).flatMap((p) => onPad(p) ?? [])[0];

/** The site on whose pad a ship stands. */
export const padOf = (v: Vessel) => sites().find((s) => standsBy(v, s, 60));
/** The ship that stands at the site chosen. */
export const padShip = () =>
  live.all.find((v) => standsBy(v, siteById(live.world.site), 60));

/** How high the sun is at the pad: 1 overhead, below 0 under the horizon. */
export const sunAtPad = (s: Placed, t: number) =>
  dot(
    norm(sunAt(BODIES[s.body], [0, 0, 0], t).to),
    atWorld(BODIES[s.body], t, s.up),
  );
/** The next time it is like that there; t itself if it never is. */
function nextTime(
  s: Placed,
  t: number,
  like: (now: number, soon: number) => boolean,
) {
  // A day can be much longer than a turn of the planet, where it turns slowly.
  const P = BODIES[s.body].rotationPeriod;
  const step = P / 720;
  for (let d = 0; d < P * 2.5; d += step) {
    if (like(sunAtPad(s, t + d), sunAtPad(s, t + d + step))) return t + d;
  }
  return t;
}
/** The next time the morning sun is well up at the pad. */
const morning = (s: Placed, t: number) =>
  nextTime(s, t, (now, soon) => now > 0.25 && soon > now);
/** The next morning where one is shown the globe for the first time: nobody can choose a place in the dark. */
export const firstDay = (t: number) => morning(placed(HOME), t);
const DARK = -0.05;
const evening = (s: Placed, t: number) => nextTime(s, t, (now) => now < -0.25);

/** When to launch: now, or once it is day or night there. */
export const WHEN = ["now", "day", "night"] as const;
export type When = (typeof WHEN)[number];

/**
 * The world's time to launch at; null: called off. when: chosen already; else the player is asked if it is night.
 */
export async function launchTime(
  site: Placed,
  when?: When,
): Promise<number | null> {
  const { t } = live.world;
  if (when === "now") return t;
  const dark = sunAtPad(site, t) < DARK;
  if (when ? dark === (when === "night") : !dark) return t;
  const then = when === "night" ? evening(site, t) : morning(site, t);
  if (then <= t) return t;
  const quiet = live.quietUntil(then);
  if (when) {
    if (quiet) return then;
    showMsg("Waiting isn't possible: another ship needs you before then");
    return null;
  }
  const n = await ask(
    "It is night at the pad",
    quiet
      ? `The sun is up in ${fmtTime(then - t)}.`
      : "Waiting for the sun isn't possible: another ship needs you before then.",
    quiet ? ["Wait for daylight", "Launch at night"] : ["Launch at night"],
    { anyone: true },
  );
  if (n < 0) return null;
  return quiet && n === 0 ? then : t;
}
