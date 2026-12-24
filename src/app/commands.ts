/**
 * commands.ts: the game's own commands for mods and, through one, AI agents (src/plugins/commands.ts):
 * stage, throttle, SAS and the nose. Each does what the player's own button does.
 */
import type { Command } from "../plugins/api";
import {
  addCommand,
  commandsBusy,
  happened,
  readingsNow,
  setCommandHost,
  tickCommands,
} from "../plugins/commands";
import { onSimEvent } from "../sim/events";
import type { SasMode, SimEvent } from "../sim/protocol";
import type { Quat } from "../sim/vec";
import type { Phase } from "../vessel/craft";
import { appMode, browsing, control, craft, live, simGen, snap } from "./ctx";
import {
  around,
  burnsNow,
  flightCommands,
  type PlanHooks,
} from "./flightCommands";
import { attitudeFor, flightState } from "./flightState";
import { shipCommands, type ShipHooks } from "./shipCommands";
import { spaceCommands, spaceNow, type SpaceHooks } from "./spaceCommands";
import { mapCommands } from "./mapCommands";
import { pictureCommands } from "./pictureCommands";
import { partCommands, type PartMenuOf } from "./partCommands";
import { baseCommands, type BaseHooks } from "./baseCommands";
import { worldCommands } from "./worldCommands";
import { autoCommands, type AutoHooks } from "./autoCommands";
import { asked } from "../ui/worlds";
import { cutOff, held, send } from "./simLink";
import { pausesHidden } from "../ui/background";

/** What this needs of main.ts. */
export interface FlyingHooks {
  online: () => boolean;
  /** Somebody else plays along in the ship. */
  joined: () => boolean;
  paused: () => boolean;
  phases: () => Phase[];
  sasShown: () => SasMode;
  pickSas: (m: SasMode) => void;
  steerTo: (q: Quat) => void;
  throttleTo: (share: number) => void;
  /** Reads the controls and keeps the path ahead current, as every frame does. */
  steer: () => void;
  /** The burns planned are worked out. */
  settled: () => boolean;
  plan: PlanHooks;
  ships: ShipHooks;
  buttons: AutoHooks;
  partMenu: PartMenuOf;
  bases: BaseHooks;
  space: SpaceHooks;
  /** What the scene is drawn on. */
  canvas: HTMLCanvasElement;
}

const SAS = [
  "off",
  "stability",
  "prograde",
  "retrograde",
  "radialout",
  "radialin",
  "normal",
  "antinormal",
] as const satisfies SasMode[];

/** What the log says of an event besides its name; null: it isn't worth telling. */
function detail(e: SimEvent): string | null {
  switch (e.type) {
    case "stage":
      return e.label;
    case "touchdown":
      return `${e.speed.toFixed(1)} m/s${e.water ? ", on water" : ""}`;
    case "destroyed":
      return e.reason;
    case "dock":
    case "undock":
      return e.with?.name ?? "";
    case "checkpoint":
    case "plugin":
    case "pluginError":
    case "partSound":
    case "acted":
    case "limit":
    case "eva":
    case "ventStop":
    case "deluge":
    case "umbilical":
    case "sunrise":
    case "sunset":
      return null;
    default:
      return "";
  }
}

let hooks: FlyingHooks;
/** A world of one's own waits behind another tab, if the player likes and nobody flies by commands or plays along; the shared one goes on for everybody. */
export function holdStill() {
  send({
    type: "freeze",
    on:
      held ||
      (document.hidden &&
        pausesHidden() &&
        !commandsBusy() &&
        !hooks.online() &&
        !hooks.joined()),
  });
}
/** main.ts calls it for every snapshot. No frames are drawn behind another tab, so a ship flown by commands, or by somebody who plays along, is steered from here. */
export function afterSnapshot() {
  tickCommands();
  if (!document.hidden) return;
  if (commandsBusy() || hooks.joined()) hooks.steer();
  holdStill();
}

export function wireCommands(h: FlyingHooks) {
  hooks = h;
  const flown = () => {
    if (!snap) throw new Error("No ship is being flown");
    if (snap.mode === "destroyed") throw new Error("The ship is destroyed");
    if (cutOff !== null) throw new Error(cutOff);
    return snap;
  };
  const flying = () => appMode === "flight" && !browsing && !!snap;
  const commands: Command[] = [
    {
      name: "flight_state",
      description:
        "How the ship is now, and what has happened since the last answer. Every other command answers with this too, so it is seldom needed.",
      readOnly: true,
      run: () => {},
    },
    {
      name: "stage",
      description:
        "Fire the next stage: light engines, drop what is spent, open parachutes. On the pad the first one starts a 6 s countdown, which lights the engines at full throttle.",
      run: () => {
        flown();
        send({ type: "stage" });
      },
    },
    {
      name: "throttle",
      description: "Set the throttle.",
      input: {
        percent: { type: "number", min: 0, max: 100, description: "0 is off" },
      },
      run: ({ percent }) => {
        flown();
        hooks.throttleTo((percent as number) / 100);
      },
    },
    {
      name: "sas",
      description:
        "What the ship holds by itself. stability: the way it points now. prograde and retrograde: along or against its path, over the ground when low and round the body when high.",
      input: {
        mode: { type: "string", enum: [...SAS], description: "What to hold" },
      },
      run: ({ mode }) => {
        flown();
        hooks.pickSas(mode as SasMode);
      },
    },
    {
      name: "point_nose",
      was: "point",
      description:
        'Turn the nose to a direction, once. It answers at once, while the ship turns: wait for "pointed". Then SAS steadies it there, if it was on; it does not follow the horizon or the path.',
      input: {
        pitch: {
          type: "number",
          min: -90,
          max: 90,
          description: "Degrees above the horizon: 90 is straight up",
        },
        heading: {
          type: "number",
          min: 0,
          max: 360,
          description: "Compass degrees: 0 north, 90 east",
        },
      },
      run: ({ pitch, heading }) => {
        const s = flown();
        if (!s.computer) throw new Error("No computer works, so it can't turn");
        hooks.steerTo(
          attitudeFor(s.q, s.r, pitch as number, heading as number),
        );
      },
    },
  ];
  for (const c of [
    ...commands,
    ...flightCommands(h.plan, flown, h.settled),
    ...spaceCommands(h.space, flown, h.settled),
    ...mapCommands(h.space),
    ...pictureCommands(h.canvas),
    ...shipCommands(h.ships),
    ...partCommands(h.partMenu, flown),
    ...baseCommands(h.bases),
    ...worldCommands(),
    ...autoCommands(h.buttons),
  ])
    addCommand(c);
  setCommandHost({
    closed: () =>
      hooks.online()
        ? "Commands don't work in the online world: only in a world of your own"
        : null,
    blocked: () =>
      flying() ? null : "No ship is being flown: put one on the pad first",
    question: () =>
      asked && {
        title: asked.title,
        text: asked.text,
        buttons: asked.buttons,
      },
    flight: () => simGen,
    settled: h.settled,
    wake: () => {
      if (document.hidden) holdStill();
    },
    state: () =>
      flying()
        ? flightState({
            s: snap!,
            craft,
            phases: hooks.phases(),
            name: live.active?.name ?? craft.name,
            met: snap!.t - (live.since ?? snap!.t),
            paused: hooks.paused(),
            sas: hooks.sasShown(),
            turning: control.sas === "target",
            around: around(),
            plan: burnsNow(h.plan, snap!),
            space: spaceNow(h.space, snap!),
            readings: readingsNow(),
          })
        : null,
  });
  onSimEvent((e) => {
    const text = detail(e);
    if (text !== null) happened(e.type, text);
  });
}
