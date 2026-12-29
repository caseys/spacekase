/**
 * targets.ts: the worlds the map's menu lists. One star's system at a time, so that another's planets never stand among
 * ours; the other stars come after it, each with how far off it is. To pick one of those is to go on to its system.
 */
import {
  BODIES,
  BODY_ORDER,
  SUN,
  WORLDS,
  bodyPos,
  planetOf,
  systemOf,
  type Body,
} from "../sim/bodies";
import { len, sub } from "../sim/vec";
import { showMsg } from "./simLink";
import type { MapInfoData } from "../ui/mapInfo";
import { inAu } from "../ui/starArrows";

type Options = MapInfoData["options"];
const STARS = WORLDS.filter((b) => b.parent === null);
const deep = (b: Body): number =>
  b.parent === null ? -1 : 1 + deep(BODIES[b.parent]);

export const sameSystem = (a: number, b: number) =>
  systemOf(BODIES[a]) === systemOf(BODIES[b]);

/** Online, another star is not to be aimed at yet: said here. */
export function tooFar(i: number, from: number, online: boolean): boolean {
  const no = online && !sameSystem(i, from) && systemOf(BODIES[i]) !== SUN;
  if (no) showMsg(`${BODIES[i].name} is too far to go to for now`);
  return no;
}

/** The other stars, as places to go on to. */
const others = (here: Body): Options =>
  STARS.filter((b) => b !== here).map((b) => ({
    i: `body${b.id}`,
    name: `${b.name} · ${inAu(len(sub(bodyPos(b, 0), bodyPos(here, 0))))}`,
    group: "Other stars",
  }));

/** To look at, before a flight: the system of the world looked at. fits: whether a world is one to pick. */
export function worldsToSee(at: Body, fits: (b: Body) => boolean): Options {
  const here = systemOf(at);
  return [
    ...BODY_ORDER.filter(
      (b) => systemOf(b) === here && (fits(b) || b === at),
    ).map((b) => ({ i: `body${b.id}`, name: b.name, deep: deep(b) })),
    ...others(here),
  ];
}
/** To aim at in flight: the system of what is aimed at, else the ship's own. Online every agency has its own to get to know first. */
export function worldsToAimAt(
  from: Body,
  target: number | null,
  online: boolean,
): Options {
  const here = systemOf(target === null ? from : BODIES[target]);
  const mine = here === systemOf(from);
  const list = here === SUN ? WORLDS : BODY_ORDER;
  return [
    ...list
      .filter((b) => systemOf(b) === here && b !== from)
      .map((b) => ({
        i: `body${b.id}`,
        name: b.name,
        ...(!mine && { group: `At ${here.name}` }),
        ...(here !== SUN && { deep: deep(b) }),
      })),
    ...others(here).filter((o) => !online || o.i === `body${SUN.id}`),
  ];
}
/** The worlds the map goes through one after the other from this one: its system. moons: only a planet and what goes round it (of a star, all its system). */
export function worldsFrom(from: Body, moons: boolean): Body[] {
  const group = moons && !planetOf(from).star ? planetOf : systemOf;
  return BODY_ORDER.filter((b) => group(b) === group(from));
}
/** What it is, in a word or two. */
export function kindOf(b: Body): string {
  if (b.star) return b.hole ? "Black hole" : "Star";
  const up = b.parent === null ? null : BODIES[b.parent];
  return up && !up.star ? `Moon of ${up.name}` : "Planet";
}
