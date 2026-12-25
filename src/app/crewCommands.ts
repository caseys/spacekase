/**
 * crewCommands.ts: the game's commands for who flies and from where: the crew, a new recruit, and the launch
 * sites. go_to_pad (shipCommands.ts) takes both by name.
 */
import type { Command } from "../plugins/api";
import {
  ROLES,
  awayOn,
  crewLevel,
  hire,
  resting,
  restFor,
  roster,
  seating,
  setSeats,
  type CrewMember,
} from "../crew/roster";
import { BODIES } from "../sim/bodies";
import { siteById } from "../terrain/sites";
import type { Craft } from "../vessel/craft";
import { before } from "../gate/before";
import { live } from "./ctx";
import { onPad, standsAt, sunAtPad } from "./launching";

/** Why they can't fly now, or null. */
function busy(c: CrewMember): string | null {
  const ship = awayOn(c.id);
  // A ship that never left makes way for the next one, and who sits in it is free for that.
  const now = live.active;
  const waits = !!now && !now.flown && now.name === ship;
  if (ship && !waits) return `away on ${ship}`;
  const days = restFor(c.id);
  return resting(c.id)
    ? `resting for ${days} more day${days === 1 ? "" : "s"}, after too much radiation`
    : null;
}
const alike = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Puts these people in a ship's seats, in order, and leaves the others empty; throws if one can't fly. */
export function seat(c: Craft, names: string[]) {
  const pods = seating(c);
  const people =
    names.length === 1 && alike(names[0], "nobody")
      ? []
      : names.map((name) => {
          const who = roster().find((x) => alike(x.name, name));
          if (!who)
            throw new Error(`Nobody is called "${name}": see list_crew`);
          const why = busy(who);
          if (why) throw new Error(`${who.name} is ${why}`);
          return who.id;
        });
  if (new Set(people).size < people.length)
    throw new Error("Somebody is named twice");
  const room = pods.reduce((n, p) => n + p.seats.length, 0);
  if (people.length > room)
    throw new Error(
      `${c.name} has ${room} seat${room === 1 ? "" : "s"}, for ${people.length}`,
    );
  for (const p of pods) p.seats = p.seats.map(() => people.shift() ?? null);
  setSeats(c, pods);
}

/** A launch site's id; throws if there is none of that name. */
export function siteNamed(name: string): string {
  const s = live.world.sites.find((x) => alike(x.name, name));
  if (!s)
    throw new Error(
      `There is no launch site "${name}". There are: ${live.world.sites.map((x) => x.name).join(", ")}`,
    );
  return s.id;
}

/** Hires a recruit; throws the reason if a mod refuses. */
export async function hired(): Promise<CrewMember> {
  const r = await before("before_hire_crew", { crew: roster().length });
  if (!r.ok) throw new Error(r.say || "One is being hired already");
  return hire();
}

const crewLine = (c: CrewMember) =>
  `${c.name}: ${c.role}, level ${crewLevel(c.id)}, ${busy(c) ?? "free"}`;
function siteLine(id: string): string {
  const s = siteById(id);
  const now = live.active;
  const there =
    onPad(s)?.v ?? (now && !now.flown && standsAt(now, s, 60) ? now : null);
  return [
    `${s.name}, on ${BODIES[s.body].name}`,
    `latitude ${((Math.asin(s.up[1]) * 180) / Math.PI).toFixed(1)}`,
    sunAtPad(s, live.world.t) < 0 ? "night" : "day",
    there && `${there.name} is on the pad`,
    id === live.world.site && "chosen now",
  ]
    .filter(Boolean)
    .join(", ");
}

export const crewCommands: Command[] = [
  {
    name: "list_crew",
    description:
      "Everybody who can fly: what they do, and whether they are free.",
    readOnly: true,
    run: () =>
      [
        ...roster().map(crewLine),
        ...Object.entries(ROLES).map(([id, r]) => `(${id}: ${r.can})`),
      ].join("\n"),
  },
  {
    name: "hire_crew",
    group: "build",
    description:
      "Hire a recruit, who stays with the player's crew. Who comes is chance. Seldom needed: seats nobody is chosen for are filled.",
    run: async () => `Hired ${crewLine(await hired())}`,
  },
  {
    name: "list_sites",
    description:
      "The launch sites: where they are, day or night there, and what stands on the pad.",
    readOnly: true,
    run: () => live.world.sites.map((s) => siteLine(s.id)).join("\n"),
  },
];
