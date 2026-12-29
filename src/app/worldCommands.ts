/**
 * worldCommands.ts: the game's commands about the world rather than the ship, for mods and AI agents: alarms (the
 * Reminders list), the ground at a place, and the season. They work in the hangar too.
 */
import type { Command } from "../plugins/api";
import { addAlarm, listAlarms, removeAlarm } from "../plugins/alarms";
import { BODIES, planetOf, type Body } from "../sim/bodies";
import { atBody, sinLat } from "../sim/axis";
import { season } from "../sim/season";
import { len, scale, sub, type Vec3 } from "../sim/vec";
import { groundHeight } from "../terrain/height";
import { SEEN } from "../render/wreck";
import type { ShowBlast } from "../gate/show";
import { hasGround } from "../world/sites";
import { appMode, browsing, live, menu, snap } from "./ctx";
import { bodyNamed } from "./mapCommands";
import { deleteAsked } from "./shipCommands";
import { goUp, shipBurnt } from "./solid";
import type { Caller } from "../gate/door";
import { groundAt } from "./worldViews";

const DEG = Math.PI / 180;
const now = () => snap?.t ?? live.world.t;
const round = (x: number, digits = 0) => Number(x.toFixed(digits));
/** The body named, or the one the ship is at, or the home planet. */
const bodyOr = (name: unknown): Body =>
  typeof name === "string"
    ? bodyNamed(name)
    : BODIES[snap?.body ?? planetOf(BODIES[0]).id];
/** Planet-fixed, unit length: as latLon() in world/sites.ts reads it back. */
const placeAt = (latitude: number, longitude: number): Vec3 => [
  Math.cos(latitude * DEG) * Math.cos(longitude * DEG),
  Math.sin(latitude * DEG),
  -Math.cos(latitude * DEG) * Math.sin(longitude * DEG),
];

/** ms after a ship went up in which the fire is its own. */
const ITS_OWN = 20_000;
/** A mod's blast (`blast` in gate/show.ts): goUp has all of how it looks, and as "show" it harms nothing. */
export function modBlast({ body, latitude, longitude, up = 0, kg }: ShowBlast) {
  if (appMode !== "flight" || browsing || !snap)
    throw new Error("No ship is being flown: nobody would see it");
  if (menu.open || snap.effWarp === 0) throw new Error("The game is paused");
  const b = bodyOr(body);
  if (b.id !== snap.body)
    throw new Error(`The ship isn't at ${b.name}: nobody would see it`);
  if (!hasGround(b.id)) throw new Error(`${b.name} has no ground`);
  if (performance.now() - shipBurnt < ITS_OWN)
    throw new Error("A ship has just gone up near by");
  const d = placeAt(latitude, longitude);
  const at = scale(d, b.radius + groundHeight(b.id, d, b.radius) + up);
  // (farther off nobody sees it, and it would take the place of smoke and felled trees that are real)
  if (len(sub(at, atBody(b, snap.t, snap.r))) > SEEN)
    throw new Error(`Over ${SEEN / 1000} km from the ship`);
  goUp({ body: b.id, at, kg, h: up, whose: "show" });
}

const BODY = {
  type: "string",
  optional: true,
  description:
    "The planet or moon, by name. Left out: the one the ship is at, or the home planet",
} as const;

/** Our Reminders list: what it makes is the player's own, as is what has no maker. */
const REMINDERS = "reminders";
const PER_MOD = 50;
/** The mod that sees and deletes only its own alarms, or null. */
const ownOnly = (who?: Caller) =>
  who?.who === "mod" && who.id !== REMINDERS ? who.id : null;

export const worldCommands = (): Command[] => [
  {
    name: "add_alarm",
    group: "own",
    description:
      'Set an alarm in the Reminders list. When it is due, time warp stops, the player is told, and your next answer says so; wait_until can wait for "alarm". Answers with its id.',
    anywhere: true,
    rate: { perMinute: 30 },
    input: {
      text: {
        type: "string",
        description: 'What it is for, such as "Burn for Selene"',
      },
      in_seconds: {
        type: "number",
        optional: true,
        min: 0,
        description: "Seconds of game time from now. Give this or at_time",
      },
      at_time: {
        type: "number",
        optional: true,
        min: 0,
        description:
          "The world's clock, s, as list_alarms gives it. Give this or in_seconds",
      },
      warn_seconds: {
        type: "number",
        optional: true,
        min: 0,
        description: "Go off this long before the moment. Left out: at it",
      },
    },
    run: ({ text, in_seconds, at_time, warn_seconds }, who) => {
      if ((in_seconds === undefined) === (at_time === undefined))
        throw new Error("Give either in_seconds or at_time");
      const at =
        (at_time as number | undefined) ?? now() + (in_seconds as number);
      if (at <= now()) throw new Error("That time has passed");
      const mod = ownOnly(who);
      if (mod && listAlarms().filter((a) => a.by === mod).length >= PER_MOD)
        throw new Error(`${PER_MOD} alarms at most: delete one first`);
      const id = addAlarm({
        text: text as string,
        at,
        lead: warn_seconds as number | undefined,
        // the alarm news goes to this mod only
        by: who?.who === "mod" || who?.who === "agent" ? who.id : undefined,
      });
      return `Alarm ${id} set, due in ${round(at - now())} s`;
    },
  },
  {
    name: "list_alarms",
    group: "own",
    description:
      "The alarms in the Reminders list as JSON: id, text, when it goes off (in_seconds from now, and at_time on the world's clock), warn_seconds, the ship it is about, and whether it has gone off. A mod gets only its own.",
    readOnly: true,
    anywhere: true,
    run: (_, who) => {
      const mod = ownOnly(who);
      return JSON.stringify({
        time: round(now()),
        alarms: listAlarms()
          .filter((a) => !mod || a.by === mod)
          .map((a) => ({
            id: a.id,
            text: a.text,
            in_seconds: round(a.at - now()),
            at_time: round(a.at),
            warn_seconds: a.lead,
            ship: a.ship || null,
            gone_off: a.done,
          })),
      });
    },
  },
  {
    name: "delete_alarm",
    group: "own",
    description:
      "Take an alarm out of the Reminders list, by its id. A mod may delete only its own; an agent's wish to delete the player's is put to them.",
    anywhere: true,
    input: { id: { type: "string", description: "From list_alarms" } },
    run: async (args, who) => {
      const id = args.id as string;
      const alarm = listAlarms().find((a) => a.id === id);
      const mod = ownOnly(who);
      if (!alarm || (mod && alarm.by !== mod))
        throw new Error(`There is no alarm "${id}": see list_alarms`);
      if (who?.who === "agent" && alarm.by !== who.id) {
        if (alarm.by && alarm.by !== REMINDERS)
          throw new Error("That alarm is a mod's own");
        await deleteAsked(who, `the alarm "${alarm.text}"`);
      }
      removeAlarm(id);
      return `Alarm ${id} deleted`;
    },
  },
  {
    name: "read_ground",
    description:
      "The ground at a place on a planet or moon, to choose where to land or build: its height above sea level, whether sea covers it, and how steep it is (under 5 degrees is good for landing, under 2 for building).",
    readOnly: true,
    anywhere: true,
    input: {
      body: BODY,
      latitude: {
        type: "number",
        min: -90,
        max: 90,
        description: "Degrees, north positive",
      },
      longitude: {
        type: "number",
        min: -180,
        max: 360,
        description: "Degrees, east positive",
      },
    },
    run: ({ body, latitude, longitude }) => {
      const b = bodyOr(body);
      if (!hasGround(b.id)) throw new Error(`${b.name} has no ground`);
      const g = groundAt(
        b.id,
        placeAt(latitude as number, longitude as number),
      );
      return JSON.stringify({
        body: b.name,
        height_m: round(g.height),
        sea: g.water,
        slope_deg: round(g.slope, 1),
      });
    },
  },
  {
    name: "read_season",
    description:
      "The season at a latitude of a planet or moon, and how far through it the world is (0 to 1). A moon's year is its planet's. Null: that world has no seasons.",
    readOnly: true,
    anywhere: true,
    input: {
      body: BODY,
      latitude: {
        type: "number",
        optional: true,
        min: -90,
        max: 90,
        description:
          "Degrees, north positive. Left out: where the ship is, or the equator",
      },
    },
    run: ({ body, latitude }) => {
      const b = bodyOr(body);
      const y =
        latitude !== undefined
          ? Math.sin((latitude as number) * DEG)
          : snap?.body === b.id
            ? sinLat(b, snap.r)
            : 0;
      const s = season(now(), b.name, y);
      return JSON.stringify(
        s && { body: b.name, season: s.name, through: round(s.through, 2) },
      );
    },
  },
];
