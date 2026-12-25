/**
 * flightCommands.ts: the game's commands for what goes on around the flying itself: the map and the camera,
 * lights, time warp, and the burns planned ahead (src/app/commands.ts has the ship's own controls).
 */
import type { BurnState, Command, CommandArgs } from "../plugins/api";
import { WARP_LEVELS } from "../config";
import { BODIES, WORLDS } from "../sim/bodies";
import type { Patch } from "../sim/predict";
import type { Snapshot } from "../sim/protocol";
import { len, type Vec3 } from "../sim/vec";
import {
  autoExec,
  caCur,
  mapMode,
  patches,
  queue,
  setLightsOn,
  setPickedId,
  snap,
  type ManeuverNode,
} from "./ctx";

export const CAMERAS = [
  "auto",
  "surface",
  "orbit",
  "chase",
  "locked",
  "inertial",
] as const;
export type Camera = (typeof CAMERAS)[number];
export const CAM_NAMES = {
  auto: "Auto",
  surface: "Surface",
  orbit: "Orbit",
  chase: "Chase",
  locked: "Locked to ship",
  inertial: "Inertial",
};

/** What this needs of main.ts: what the player's own buttons call. */
export interface PlanHooks {
  toggleMap: () => void;
  focusBody: (id: number) => void;
  focusShip: () => void;
  camera: (c: Camera) => void;
  setWarp: (level: number) => void;
  warpToBurn: () => void;
  warpToApsis: (high: boolean) => void;
  preset: (name: "circ-ap" | "circ-pe") => void;
  addNode: (t: number) => void;
  editNode: (f: (n: ManeuverNode) => void) => void;
  removeNode: (n: ManeuverNode) => void;
  toggleAutoBurn: () => void;
  burnTime: (dv: number) => number;
  burnName: (n: ManeuverNode) => string;
  warpTo: (t: number) => void;
  /** What comes along a path, in words. */
  events: (ps: Patch[]) => string[];
  /** Δv still to burn of the first one, m/s. */
  remaining: () => Vec3 | null;
}

/** The burns planned, first one first. */
export function burnsNow(h: PlanHooks, s: Snapshot): BurnState[] {
  return queue.map((n, i) => {
    const whole = len(n.D);
    const left = i === 0 && n.begun ? h.remaining() : null;
    const after = n.post && {
      body: BODIES[n.post.body],
      el: n.post.el,
    };
    return {
      name: h.burnName(n),
      starts_in: n.t - h.burnTime(whole) / 2 - s.t,
      delta_v: left ? len(left) : whole,
      seconds: h.burnTime(whole),
      prograde: n.pg,
      normal: n.nm,
      radial: n.rd,
      body: after ? after.body.name : null,
      apoapsis: after ? after.el.apoapsis - after.body.radius : null,
      periapsis: after ? after.el.periapsis - after.body.radius : null,
      path: h.events(n.path),
      problem: n.err,
    };
  });
}

const DIRECTIONS = {
  prograde: {
    type: "number",
    optional: true,
    description: "m/s along the path; negative: against it",
  },
  normal: {
    type: "number",
    optional: true,
    description: "m/s at right angles to the orbit's plane, toward its north",
  },
  radial: {
    type: "number",
    optional: true,
    description: "m/s away from the body",
  },
} as const;
const IN = {
  type: "number",
  min: 1,
  description: "Seconds from now to the middle of the burn",
} as const;
const WHICH = {
  type: "number",
  min: 1,
  optional: true,
  description: "Which burn, 1 for the first (the usual)",
} as const;

/** What is given of a burn, put into it; the rest stays. */
function shape(n: ManeuverNode, a: CommandArgs, now: number) {
  if (a.in_seconds !== undefined) n.t = now + (a.in_seconds as number);
  n.pg = (a.prograde as number | undefined) ?? n.pg;
  n.nm = (a.normal as number | undefined) ?? n.nm;
  n.rd = (a.radial as number | undefined) ?? n.rd;
}
function burnOf(a: CommandArgs): ManeuverNode {
  const n = queue.at(((a.burn as number | undefined) ?? 1) - 1);
  if (!n) throw new Error("There is no such burn");
  return n;
}
function bodyOf(name: string) {
  const b = WORLDS.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!b)
    throw new Error(
      `No such place. There are: ship, ${WORLDS.map((x) => x.name).join(", ")}`,
    );
  return b.id;
}

/** flown: throws why the ship can't be given orders, if it can't. settled: no burn is being worked out. */
export function flightCommands(
  h: PlanHooks,
  flown: () => Snapshot,
  settled: () => boolean,
): Command[] {
  const viewing: Command[] = [
    {
      name: "show_map",
      was: "map",
      description: "Open or close the map of orbits, for the player to see.",
      input: {
        open: { type: "boolean", description: "true: the map" },
        focus: {
          type: "string",
          optional: true,
          description: 'What it is centered on: "ship", or a body\'s name',
        },
      },
      run: ({ open, focus }) => {
        const id =
          typeof focus === "string" && focus !== "ship" ? bodyOf(focus) : null;
        if (open !== mapMode) h.toggleMap();
        if (!open || focus === undefined) return;
        if (id === null) h.focusShip();
        else h.focusBody(id);
      },
    },
    {
      name: "set_camera",
      was: "camera",
      description:
        "How the player's view is held: level with the ground (surface), with the orbit (orbit), behind it the way it is going (chase), to the ship (locked) or to the stars (inertial). auto picks surface or orbit.",
      input: {
        view: { type: "string", enum: [...CAMERAS], description: "The view" },
      },
      run: ({ view }) => h.camera(view as Camera),
    },
    {
      name: "lights",
      description: "The ship's lights.",
      input: { on: { type: "boolean", description: "On or off" } },
      run: ({ on }) => {
        flown();
        setLightsOn(on as boolean);
      },
    },
  ];
  const time: Command[] = [
    {
      name: "warp",
      description:
        "Make time go faster. It goes at most 4 times as fast in air or under thrust. Waits see less often what happens, so set it back to 1 in good time, or use warp_to.",
      input: {
        rate: {
          type: "number",
          min: 1,
          max: WARP_LEVELS[WARP_LEVELS.length - 1],
          description: `One of ${WARP_LEVELS.join(", ")}`,
        },
      },
      run: ({ rate }) => {
        flown();
        const level = WARP_LEVELS.indexOf(rate as number);
        if (level < 0)
          throw new Error(`"rate" must be one of ${WARP_LEVELS.join(", ")}`);
        h.setWarp(level);
      },
    },
    {
      name: "warp_to",
      description:
        'Make time go as fast as it can until shortly before something, then at its own pace again. Answers at once: wait for "warp <= 1".',
      input: {
        what: {
          type: "string",
          enum: [
            "burn",
            "apoapsis",
            "periapsis",
            "next_body",
            "closest",
            "time",
          ],
          description:
            "burn: 12 s before the next planned burn starts. next_body: just into the pull of the body the path reaches next. closest: a minute before the path is nearest to the target. time: in_seconds from now, on the ground too",
        },
        in_seconds: {
          type: "number",
          optional: true,
          min: 1,
          description: "For time: how long from now, s",
        },
      },
      run: ({ what, in_seconds }) => {
        const s = flown();
        if (what === "time") {
          if (in_seconds === undefined)
            throw new Error('"time" needs in_seconds');
          return h.warpTo(s.t + (in_seconds as number));
        }
        if (what === "next_body") {
          const p = patches.at(0);
          if (p?.end !== "soi")
            throw new Error("The path doesn't come to another body");
          return h.warpTo(p.t1 + 1);
        }
        if (what === "closest") {
          if (!caCur) throw new Error("The path doesn't come near a target");
          return h.warpTo(caCur.t - 60);
        }
        if (what !== "burn") return h.warpToApsis(what === "apoapsis");
        if (!queue.length) throw new Error("No burn is planned");
        h.warpToBurn();
      },
    },
  ];
  const planning: Command[] = [
    {
      name: "plan_circularize",
      rate: "alone",
      description:
        "Plan the burn that makes the orbit round at its highest or lowest point. Worked out for you, and kept right as the path changes.",
      input: {
        at: {
          type: "string",
          enum: ["apoapsis", "periapsis"],
          description: "Where",
        },
      },
      run: ({ at }) => {
        flown();
        h.preset(at === "apoapsis" ? "circ-ap" : "circ-pe");
        if (settled())
          throw new Error(
            `Nothing to plan: the path has no ${at as string} ahead, or is round there already`,
          );
      },
    },
    {
      name: "plan_burn",
      description:
        "Plan a burn by hand, after those already planned. The answer says what orbit it leads to.",
      input: { in_seconds: IN, ...DIRECTIONS },
      run: (a) => {
        const s = flown();
        const had = queue.length;
        h.addNode(s.t + (a.in_seconds as number));
        if (queue.length === had) throw new Error("No more burns fit");
        h.editNode((n) => shape(n, a, s.t));
      },
    },
    {
      name: "change_burn",
      description: "Change a planned burn. What isn't given stays.",
      input: {
        burn: WHICH,
        in_seconds: { ...IN, optional: true },
        ...DIRECTIONS,
      },
      run: (a) => {
        const s = flown();
        setPickedId(burnOf(a).id);
        h.editNode((n) => shape(n, a, s.t));
      },
    },
    {
      name: "delete_burn",
      description: "Delete a planned burn.",
      input: { burn: WHICH },
      run: (a) => {
        flown();
        h.removeNode(burnOf(a));
      },
    },
    {
      name: "auto_burn",
      description:
        'Whether the ship flies planned burns by itself: it turns, ends time warp, lights the engine and cuts it on time. Wait for "burnDone". It fires the next stage by itself when one is spent, but never one that opens a parachute or drops fuel: then it stops, with the burn still planned.',
      input: { on: { type: "boolean", description: "On or off" } },
      run: ({ on }) => {
        flown();
        if (on !== autoExec) h.toggleAutoBurn();
      },
    },
  ];
  return [...viewing, ...time, ...planning];
}

/** How the view and the clock are, for the flight state. */
export const around = () => ({
  warp: snap?.effWarp ?? 0,
  map: mapMode,
  auto_burn: autoExec,
});
