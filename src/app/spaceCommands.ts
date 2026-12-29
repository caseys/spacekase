/**
 * spaceCommands.ts: the game's commands for where to go: the solar system, a target, and the burns that lead to
 * it or home; and fuel between ships that have docked. What the ship's path and its target look like is added to
 * the flight state here too.
 */
import { startsSaid } from "./flightCommands";
import type { Command, FlightState } from "../plugins/api";
import {
  BODIES,
  WORLDS,
  BODY_ORDER,
  bodyPos,
  bodyVel,
  level,
  planetOf,
  type Body,
} from "../sim/bodies";
import { targetFacts } from "../sim/mapTools";
import type { Patch } from "../sim/predict";
import type { Snapshot } from "../sim/protocol";
import { lowOrbit, tripTo, type Window, type Windows } from "../sim/transfer";
import {
  add,
  dot,
  len,
  norm,
  qRotate,
  scale,
  sub,
  type Vec3,
} from "../sim/vec";
import { elements, upOf } from "../sim/kepler";
import { fmtDist, fmtTime } from "../ui/hud";
import { LEVEL_NAME } from "../ui/worlds";
import type { ClosingIn } from "./docking";
import type { LaunchMoment } from "./transferTab";
import { angles } from "./flightState";
import { flownView } from "./controls";
import { alike, onShip, pumpable } from "./partMenus";
import { send } from "./simLink";
import { roomOf } from "../vessel/tanks";
import { lostIn } from "../sim/switches";
import { hasGround } from "../world/sites";
import {
  caCur,
  caPlan,
  craft,
  live,
  patches,
  snap,
  target,
  targetShip,
} from "./ctx";

/** What this needs of main.ts. */
export interface SpaceHooks {
  /** As in the map's list: "body3", "ship<id>", "shipsite:<id>", or null for none. */
  aim: (i: string | null) => void;
  nameOfShip: (id: string) => string | null;
  /** Where a ship or a site is, about the root. */
  whereShip: (id: string, t: number) => { r: Vec3; v: Vec3 } | null;
  /** For a ship near by: from my nearest free docking port to theirs, and which way theirs faces (world axes). */
  ports: (id: string) => { d: Vec3; axis: Vec3; own: Vec3 } | null;
  /** Why the ship can't dock with that one by itself, or null; and doing it, or null to stop. */
  noDocking: (id: string) => string | null;
  dock: (id: string | null) => void;
  preset: (
    name: "planes" | "intercept" | "match" | "return",
    o?: { offset?: number; within?: number },
  ) => void;
  /** When to leave for the target planet; or why that can't be told. */
  windows: () => Promise<{ to: Body; w: Windows; why: string | null } | string>;
  transfer: (w: Window) => void;
  /** The panel's Land, waited for; step: the pass after (1) or before (-1) the one planned. */
  land: (step: number) => Promise<string>;
  /** When the panel's "Launch to target" would leave. */
  launch: () => Promise<LaunchMoment>;
  /** The arrow on the ball's way to a stop beside the targeted ship. */
  closeIn: () => ClosingIn;
  /** What comes along a path, in words. */
  events: (ps: Patch[]) => string[];
}

// ---- The flight state's part ------------------------------------------------------------------------
type Space = Pick<
  FlightState,
  | "target"
  | "target_distance"
  | "target_speed"
  | "closest_distance"
  | "closest_in"
  | "planned_closest_distance"
  | "planned_closest_in"
  | "target_inclination"
  | "target_apoapsis"
  | "target_periapsis"
  | "target_position"
  | "target_velocity"
  | "target_port"
  | "target_marks"
  | "next_body"
  | "to_next_body"
  | "path"
>;
export function spaceNow(h: SpaceHooks, s: Snapshot): Space {
  const body = target === null ? null : BODIES[target];
  const at = body
    ? { r: bodyPos(body, s.t), v: bodyVel(body, s.t) }
    : targetShip === null
      ? null
      : h.whereShip(targetShip, s.t);
  const B = BODIES[s.body];
  // Nothing to come nearest to, of the body it goes round; nor once that is past
  const ahead = (c: typeof caCur) =>
    c && target !== s.body && c.t > s.t ? c : null;
  const now = ahead(caCur);
  const planned = ahead(caPlan);
  const first = patches.at(0);
  const next = first?.end === "soi" ? patches.at(1) : undefined;
  const round = at && orbitRound(B, s, at);
  return {
    target:
      body?.name ?? (targetShip === null ? null : h.nameOfShip(targetShip)),
    target_distance: at && len(sub(at.r, add(bodyPos(B, s.t), s.r))),
    target_speed: at && len(sub(at.v, add(bodyVel(B, s.t), s.v))),
    closest_distance: now?.dist ?? null,
    closest_in: now && now.t - s.t,
    planned_closest_distance: planned?.dist ?? null,
    planned_closest_in: planned && planned.t - s.t,
    target_inclination: round?.inclination ?? null,
    target_apoapsis: round?.apoapsis ?? null,
    target_periapsis: round?.periapsis ?? null,
    ...nearBy(h, B, s, at),
    next_body: next ? BODIES[next.body].name : null,
    to_next_body: next && first ? first.t1 - s.t : null,
    path: h.events(patches),
  };
}

/** A ship targeted: where it is from this one and how it moves against it, world axes; and its docking port, when there is a pair. */
function nearBy(
  h: SpaceHooks,
  B: Body,
  s: Snapshot,
  at: { r: Vec3; v: Vec3 } | null,
): Pick<
  FlightState,
  "target_position" | "target_velocity" | "target_port" | "target_marks"
> {
  if (!at || targetShip === null)
    return {
      target_position: null,
      target_velocity: null,
      target_port: null,
      target_marks: null,
    };
  const p = h.ports(targetShip);
  const position = sub(at.r, add(bodyPos(B, s.t), s.r));
  const velocity = sub(at.v, add(bodyVel(B, s.t), s.v));
  return {
    target_position: position,
    target_velocity: velocity,
    target_port: p && { position: scale(p.d, -1), axis: p.axis },
    target_marks: marksOf(s, position, scale(velocity, -1), p),
  };
}

/** The same as the ball and the docking marker show it: d, the way to it, and v, how the ship moves against it. */
function marksOf(
  s: Snapshot,
  d: Vec3,
  v: Vec3,
  port: ReturnType<SpaceHooks["ports"]>,
): FlightState["target_marks"] {
  // (no mark on the ball further off)
  if (len(d) > 50_000) return null;
  // (the way the RCS keys push: by the port it is flown from, if by one)
  const q = flownView(s.q, s);
  const along = (w: Vec3) => {
    const [right, ahead, up] = qRotate([-q[0], -q[1], -q[2], q[3]], w);
    return { ahead, right, up };
  };
  const seen = angles(norm(d), s.r);
  const moving = len(v) > 0.03 ? angles(norm(v), s.r) : null;
  return {
    ...seen,
    at: along(d),
    moving: along(v),
    moving_pitch: moving?.pitch ?? null,
    moving_heading: moving?.heading ?? null,
    port:
      port && len(port.d) <= 150
        ? {
            at: along(scale(port.d, -1)),
            to_line: along(
              sub(scale(port.axis, dot(port.d, port.axis)), port.d),
            ),
            off:
              (Math.acos(Math.max(-1, Math.min(1, -dot(port.axis, port.own)))) *
                180) /
              Math.PI,
          }
        : null,
  };
}
/** The target's orbit, if it goes round the same body as the ship: how far its plane leans from the ship's (degrees), and its highest and lowest points above the ground. */
function orbitRound(B: Body, s: Snapshot, at: { r: Vec3; v: Vec3 }) {
  const r = sub(at.r, bodyPos(B, s.t));
  const v = sub(at.v, bodyVel(B, s.t));
  const el = elements(r, v, B.mu);
  if (!(el.e < 1) || el.apoapsis > B.soi) return null;
  const a = upOf(elements(s.r, s.v, B.mu));
  const b = upOf(el);
  return {
    inclination:
      (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI,
    apoapsis: el.apoapsis - B.radius,
    periapsis: el.periapsis - B.radius,
  };
}

// ---- Words for an agent ------------------------------------------------------------------------------
function launchText(l: LaunchMoment): string {
  return [
    l.says,
    `Orbit ${fmtDist(l.altitude)} up, leaning ${Math.round(l.inclination)}°, the target ${Math.round(l.ahead)}° ahead`,
    l.off > 0.5 ? `It comes up ${l.off.toFixed(1)}° off the plane` : "",
  ]
    .filter(Boolean)
    .join(". ");
}
/** A burn as a way to point, over the horizon, and how much of it. */
function closeText(c: ClosingIn, s: Snapshot): string {
  if (c.done) return "Beside it: nothing left to close";
  if (c.short) return "Not enough RCS propellant, and no engine is lit";
  const far = `${fmtDist(c.distance)} off`;
  const all = `. In all ${c.cost.main.toFixed(1)} m/s of the engine and ${c.cost.rcs.toFixed(1)} of RCS`;
  if (!c.burn) return `${far}: coast${all}`;
  const dv = len(c.burn as Vec3);
  const { pitch, heading } = angles(c.burn as Vec3, s.r);
  const way = `${dv.toFixed(1)} m/s toward pitch ${Math.round(pitch)}, heading ${Math.round(heading)}, with ${c.main ? "the main engine" : "RCS"}`;
  return c.wait === null
    ? `${far}: burn now, ${way}${all}`
    : `${far}: coast ${fmtTime(c.wait)}, then ${way}${all}`;
}

// ---- The solar system --------------------------------------------------------------------------------
function bodyLine(b: Body): string {
  const { t } = snap ?? live.world;
  const f = targetFacts(b, t);
  const facts = [
    b.hole
      ? `a black hole${b.spot ? `, ${fmtDist(len(b.spot))} from Helios` : ""}`
      : b.star
        ? b.spot
          ? `another star, ${fmtDist(len(b.spot))} from Helios`
          : f.parent
            ? `a star that goes round ${f.parent.name}`
            : "the star"
        : f.parent?.star
          ? "a planet"
          : `a moon of ${f.parent?.name}`,
    `radius ${fmtDist(b.radius)}`,
    `gravity ${(b.mu / b.radius ** 2).toFixed(2)} m/s²`,
    b.atmosphere ? `air up to ${fmtDist(b.atmosphere.top)}` : "no air",
    !hasGround(b.id) && "no ground to land on",
    `low orbit ${fmtDist(lowOrbit(b) - b.radius)}`,
    f.altitude !== null &&
      b.orbit &&
      `${fmtDist(f.altitude)} above ${f.parent!.name}, once round in ${fmtTime(b.orbit.period)}`,
  ];
  return `${b.name}: ${facts.filter(Boolean).join(", ")}`;
}

// ---- Targets ------------------------------------------------------------------------------------------
/** What can be aimed at, by name: worlds, the ships nobody flies, and launch sites. */
function aims(): { name: string; i: string }[] {
  return [
    ...WORLDS.filter((b) => b.id !== snap?.body).map((b) => ({
      name: b.name,
      i: `body${b.id}`,
    })),
    ...[...live.idle.values()]
      .filter((x) => x.craft)
      .map((x) => ({ name: x.v.name, i: `ship${x.v.id}` })),
    ...live.world.sites.map((s) => ({ name: s.name, i: `shipsite:${s.id}` })),
  ];
}
function aimNamed(name: string): string | null {
  const like = name.trim().toLowerCase();
  if (like === "none") return null;
  const found = aims().find((x) => x.name.toLowerCase() === like);
  if (!found)
    throw new Error(
      `There is no "${name}" to aim at. There are: none, ${aims()
        .map((x) => x.name)
        .join(", ")}`,
    );
  return found.i;
}

// ---- Fuel between joined ships ------------------------------------------------------------------------
/** As a tank's "Fill from" switch, for every tank of the ship named, from every tank of the others. */
function moveFuel(s: Snapshot, to: string, percent: number): string {
  const names = [
    ...new Set(craft.parts.flatMap((p, i) => (onShip(i) && p.ship) || [])),
  ];
  if (names.length < 2) throw new Error("No other ship is joined to this one");
  const name = names.find((n) => n.toLowerCase() === to.trim().toLowerCase());
  if (!name)
    throw new Error(
      `No ship "${to}" is joined here. There are: ${names.join(", ")}`,
    );
  // (one tank of each stage stands for all of them)
  const tanks = craft.pools.flatMap((_, pool) => {
    const k = craft.parts.findIndex((p, i) => p.pool === pool && pumpable(i));
    return k < 0 ? [] : [k];
  });
  const lost = lostIn(s.switches);
  let pumps = 0;
  for (const into of tanks) {
    const { pool, ship } = craft.parts[into];
    if (ship !== name) continue;
    const upto = (roomOf(craft, pool, (k) => lost.has(k)) * percent) / 100;
    if (s.prop[pool] >= upto - 1) continue;
    for (const from of tanks) {
      const other = craft.parts[from];
      if (other.ship === name || !alike(into, from) || s.prop[other.pool] < 1)
        continue;
      send({ type: "transfer", from, to: into, on: true, upto });
      pumps++;
    }
  }
  if (!pumps)
    throw new Error(
      `Nothing to pump: the tanks of ${name} hold that much already, or no other ship has fuel of their kind`,
    );
  return `Pumping into ${name}, until its tanks are ${percent}% full or the others are empty`;
}

// ---- Transfers ----------------------------------------------------------------------------------------
/** The windows last told of, and whither. */
let told: { to: number; best: Window[] } | null = null;
async function windowsText(h: SpaceHooks, s: Snapshot): Promise<string> {
  const got = await h.windows();
  if (typeof got === "string") throw new Error(got);
  const { to, w, why } = got;
  told = { to: to.id, best: w.best };
  if (!w.best.length) throw new Error(`No way to ${to.name} was found`);
  return [
    `To ${to.name}:`,
    ...w.best.map(
      (x, i) =>
        `${i + 1}: leave in ${fmtTime(x.td - s.t)}, ${fmtTime(x.tof)} on the way; ${x.out.toFixed(0)} m/s to leave, ${x.in.toFixed(0)} m/s to stop ${x.name ? "in an orbit round the star" : "where it comes by, above a low orbit"}`,
    ),
    why && `Can't be planned yet: ${why}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** flown: throws why the ship can't be given orders, if it can't. settled: no burn is being worked out. */
export function spaceCommands(
  h: SpaceHooks,
  flown: () => Snapshot,
  settled: () => boolean,
): Command[] {
  /** Plans by one of the game's own recipes; nothing begun: there is nothing to plan. */
  const plan = (
    name: Parameters<SpaceHooks["preset"]>[0],
    why: string,
    o?: Parameters<SpaceHooks["preset"]>[1],
  ) => {
    const s = flown();
    h.preset(name, o);
    if (settled()) throw new Error(why);
    return startsSaid(s, settled);
  };
  return [
    {
      name: "solar_system",
      description:
        "The star, planets and moons: size, gravity, air, how low one can orbit, and their own orbits. Other stars are at the end of the list; each with its own planets, if it has any, after it.",
      readOnly: true,
      anywhere: true,
      run: () =>
        [`Difficulty: ${LEVEL_NAME[level]}`, ...BODY_ORDER.map(bodyLine)].join(
          "\n",
        ),
    },
    {
      name: "set_target",
      was: "target",
      description:
        'Choose what to go to: a planet or moon, another ship, or a launch site, by name; "none" for nothing. The flight state then has its distance, its speed against the ship\'s, and how near the path comes to it.',
      input: {
        name: { type: "string", description: 'Its name, or "none"' },
      },
      run: ({ name }) => {
        flown();
        h.aim(aimNamed(name as string));
      },
    },
    {
      name: "plan_to_target",
      rate: "alone",
      description:
        "Plan the burn for the target, from a steady orbit. planes: turn the orbit into the target's plane, before the next if they differ. intercept: get there (for a ship, with the burn that stops beside it). match: take on the speed of a ship when nearest to it. For a moon of the body orbited, or a ship round the same body; for another planet, see transfer_windows. Once the path reaches a moon, plan_circularize at periapsis is the burn that stays there.",
      input: {
        what: {
          type: "string",
          enum: ["planes", "intercept", "match"],
          description: "Which burn",
        },
        offset_m: {
          type: "number",
          optional: true,
          min: 0,
          description:
            "Intercept of a ship: come this far short of it, m, behind and below it (left out: 100 m above it)",
        },
        within_orbits: {
          type: "number",
          optional: true,
          min: 0.5,
          description:
            "Intercept of a ship: be there within so many orbits, the cheapest way in that time (left out: slower and cheaper, up to several orbits)",
        },
      },
      run: ({ what, offset_m, within_orbits }) => {
        const at = BODIES[flown().body];
        if (target === null && targetShip === null)
          throw new Error("Choose a target first");
        if (
          target !== null &&
          !at.star &&
          planetOf(BODIES[target]).id !== planetOf(at).id
        )
          throw new Error(
            `${BODIES[target].name} isn't round ${planetOf(at).name}: see transfer_windows, then plan_transfer`,
          );
        return plan(
          what as "planes",
          "Nothing to plan for that from here: see what the game said",
          {
            offset: offset_m as number | undefined,
            within: within_orbits as number | undefined,
          },
        );
      },
    },
    {
      name: "dock_with_target",
      description:
        'Dock with the ship targeted, as the player\'s own "Dock" button does: turn to face its port, get in line with it and close in, on the RCS thrusters. Come within 400 m first, on the side its port faces (the answer has the port\'s distance and angle). It answers at once: wait for "dock". Any flight key of the player stops it.',
      input: {
        on: {
          type: "boolean",
          optional: true,
          description: "false: stop docking. Left out: dock",
        },
      },
      run: ({ on }) => {
        const s = flown();
        if (on === false) return h.dock(null);
        if (s.dock) throw new Error("It is docked already: undock first");
        if (targetShip === null) throw new Error("Choose a ship as the target");
        const p = h.ports(targetShip);
        if (p && len(p.d) > 400)
          throw new Error(
            `Its port is ${fmtDist(len(p.d))} away: come within 400 m first`,
          );
        const why = h.noDocking(targetShip);
        if (why !== null) throw new Error(why);
        h.dock(targetShip);
      },
    },
    {
      name: "move_fuel",
      description:
        "Pump propellant between ships that are docked or held together: into the tanks of the one named, from those of the others that hold the same kind. It answers at once, and pumping takes up to a minute of the game's time: read_parts tells what a tank holds.",
      input: {
        to: {
          type: "string",
          description: "The name of the joined ship to fill",
        },
        percent: {
          type: "number",
          min: 1,
          max: 100,
          description: "How full its tanks are to be",
        },
      },
      run: ({ to, percent }) =>
        moveFuel(flown(), to as string, percent as number),
    },
    {
      name: "plan_land",
      rate: "alone",
      description:
        'Land from orbit on the world the ship goes round, as the panel\'s Land does: at the target if it is a base or a launch site there, else where the path comes down best. Needs landing legs, or parachutes where there is air. auto_burn flies it: wait for "touchdown".',
      input: {
        pass: {
          type: "string",
          enum: ["later", "earlier"],
          optional: true,
          description: "The pass after or before the one planned",
        },
      },
      run: async ({ pass }) => {
        const s = flown();
        const said = await h.land(
          pass === "later" ? 1 : pass === "earlier" ? -1 : 0,
        );
        const starts = await startsSaid(s, settled);
        return [said, starts].filter(Boolean).join("\n") || undefined;
      },
    },
    {
      name: "launch_windows",
      readOnly: true,
      description:
        "On the ground, with a ship or a moon that goes round this world as the target: when to launch to come up in its plane, how far off that is, what it takes in all and by how much the fuel is short. To a ship, as far as standing still beside it. A mod's call resolves with the numbers.",
      run: async () => {
        flown();
        return launchText(await h.launch());
      },
      gives: () => {
        flown();
        return h.launch();
      },
    },
    {
      name: "close_in",
      readOnly: true,
      description:
        "How to close in on the targeted ship for the least fuel, within 10 km of it in orbit: what the pink arrow on the ball says to do now. A mod's call resolves with { done, burn, wait, main, throttle, distance, cost: { main, rcs } (m/s the burns still to be made take, of the main engine and of the RCS), short }, and control's `push` flies it.",
      run: () => {
        const s = flown();
        return closeText(h.closeIn(), s);
      },
      gives: () => {
        flown();
        return h.closeIn();
      },
    },
    {
      name: "plan_return",
      rate: "alone",
      description:
        "Plan the way home from a moon: the burn that leaves it, to come down into the air of its planet.",
      run: () =>
        plan("return", "Only from an orbit round a moon, or on the way to one"),
    },
    {
      name: "transfer_windows",
      rate: "alone",
      description:
        "When to leave for the target, if it is another planet (or a moon of one): the next good times, how long each trip takes, and what the burns cost. For another star, or a world there, three trips to the star, slow to fast: they take many years.",
      readOnly: true,
      run: () => windowsText(h, flown()),
    },
    {
      name: "plan_transfer",
      rate: "alone",
      description:
        "Plan the burn that leaves for the target planet, at one of the times transfer_windows told of. From a steady orbit round the planet the ship is at.",
      input: {
        window: {
          type: "number",
          min: 1,
          description: "Its number in that list",
        },
      },
      run: ({ window }) => {
        const at = BODIES[flown().body];
        const w =
          told && target !== null && told.to === tripTo(at, BODIES[target])?.id
            ? told.best.at((window as number) - 1)
            : undefined;
        if (!w) throw new Error("No such window: see transfer_windows first");
        const s = flown();
        h.transfer(w);
        if (settled())
          throw new Error("It can't be planned now: see transfer_windows");
        return startsSaid(s, settled);
      },
    },
  ];
}
