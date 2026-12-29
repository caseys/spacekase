/**
 * commands.ts: the game's own commands for mods and, through one, AI agents (src/plugins/commands.ts):
 * stage, throttle, SAS and the nose. Each does what the player's own button does.
 */
import { weldCommands } from "./welding";
import type { Command } from "../plugins/api";
import {
  addCommand,
  commandsBusy,
  thinking,
  happened,
  readingsNow,
  setCommandHost,
  tickCommands,
} from "../plugins/commands";
import { onSimEvent } from "../sim/events";
import type { Course, SasMode, SimEvent, Snapshot } from "../sim/protocol";
import type { Quat } from "../sim/vec";
import { partDef } from "../vessel/catalog";
import type { Phase } from "../vessel/craft";
import {
  appMode,
  browsing,
  control,
  craft,
  live,
  simGen,
  snap,
  throttleTarget,
} from "./ctx";
import { warnOff } from "./autoBurn";
import { pathBehind } from "./targeting";
import {
  around,
  burnsNow,
  flightCommands,
  type PlanHooks,
} from "./flightCommands";
import { attitudeFor, flightState, heightOver } from "./flightState";
import { fieldNow } from "./landed";
import { flapsNow } from "./cockpitReadouts";
import { setFlaps } from "./partMenus";
import { FLAP_STEPS } from "../sim/aero";
import { wontStage } from "../vessel/staging";
import { onlyPlayer, shipCommands, type ShipHooks } from "./shipCommands";
import { spaceCommands, spaceNow, type SpaceHooks } from "./spaceCommands";
import { mapCommands } from "./mapCommands";
import { pictureCommands } from "./pictureCommands";
import { partCommands, type PartMenuOf } from "./partCommands";
import { evaCommands } from "./evaControls";
import { baseCommands, type BaseHooks } from "./baseCommands";
import { worldCommands } from "./worldCommands";
import {
  fromTakeoff,
  recordCommands,
  recordSnapshot,
  startRecord,
} from "./flightRecord";
import { programCommands } from "./programCommands";
import { autoCommands, type AutoHooks } from "./autoCommands";
import { asked } from "../ui/worlds";
import { cardsAsking } from "../ui/cards";
import { onTheWay, recover, whyNoRecover } from "./safe";
import { GENTLE, gently } from "./docking";
import {
  asSimIs,
  cutOff,
  everyTick,
  held,
  ordered,
  ranElsewhere,
  send,
} from "./simLink";
import type { Stick } from "./controls";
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
  steerTo: (q: Quat, course?: Course) => void;
  throttleTo: (share: number) => void;
  holdStick: (s: Stick) => void;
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
  "climb",
] as const satisfies SasMode[];

const STICK = { type: "number", min: -100, max: 100, optional: true } as const;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FLAPS = ["in", "half", "full"] as const;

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
    case "autoStep":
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

/** What the k-th press does, by the name of each part it lets go of. */
function stageSays(k: number) {
  if (k >= craft.nStages) return "nothing is left to stage";
  const gone = new Map<string, number>();
  for (const p of craft.parts)
    if (craft.segments[p.seg].detach === k) {
      const { name } = partDef(p.def);
      gone.set(name, (gone.get(name) ?? 0) + 1);
    }
  const list = [...gone].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
  return `${craft.labels[k]}${list.length ? `, letting go of ${list.join(", ")}` : ""}`;
}

/** A build for trying the game out with agents, on one computer: they play in its online world too, which stands still for each as they think. */
const agentsOnline = !!import.meta.env.VITE_AGENTS_ONLINE;
let hooks: FlyingHooks;
/** A world of one's own waits behind another tab, if the player likes and nobody flies by commands or plays along; the shared one goes on for everybody. */
export function holdStill() {
  send({
    type: "freeze",
    on:
      held ||
      (thinking() && (!hooks.online() || agentsOnline) && !hooks.joined()) ||
      (document.hidden &&
        pausesHidden() &&
        !commandsBusy() &&
        !hooks.online() &&
        !hooks.joined()),
  });
}
/** main.ts calls it for every snapshot. No frames are drawn behind another tab, so a ship flown by commands, or by somebody who plays along, is steered from here. */
export function afterSnapshot() {
  recordSnapshot(snap!);
  tickCommands();
  if (commandsBusy() || hooks.joined()) everyTick();
  if (!document.hidden) return;
  if (commandsBusy() || hooks.joined()) hooks.steer();
  holdStill();
}

/**
 * A page that draws slowly reads the controls and looks at the sim seldom: an answer made by its clock alone would tell how it
 * was before the order, a throttle not yet shut, or seconds behind. run: what is held is sent on first, and the sim goes a few
 * steps with it.
 */
async function caughtUp(run: boolean) {
  if (!snap || ranElsewhere()) return;
  if (run && appMode === "flight" && !browsing) {
    const until = performance.now() + 1500;
    do {
      hooks.steer();
      await pause(20);
    } while (throttleTarget !== null && performance.now() < until);
    await asSimIs();
    await pause(50);
  }
  await asSimIs();
}
/** For the flight state: the runway as the panel tells of it, and how far the ship is from where it took off. */
function field(s: Snapshot) {
  return { ...fieldNow(heightOver(s)), from_takeoff: fromTakeoff(s) };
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
  /** The stick, or the thrusters' keys, held for so many of the game's seconds, then let go. */
  const holdFor = async (
    seconds: number,
    keys: Omit<Stick, "until" | "gen">,
  ) => {
    await asSimIs(); // (the time is counted from where the sim is, not from where the page last looked)
    const s = flown();
    const until = s.t + seconds;
    hooks.holdStick({ ...keys, until, gen: s.gen });
    const longest = performance.now() + seconds * 1000 + 3000;
    while (
      snap?.gen === s.gen &&
      snap.t < until &&
      performance.now() < longest
    ) {
      hooks.steer(); // (a page that draws slowly reads the stick too seldom)
      await pause(30);
      await asSimIs();
    }
  };
  const commands: Command[] = [
    {
      name: "flight_state",
      description:
        "How the ship is now, and what has happened since the last answer. Every other command answers with this too, so it is seldom needed. A mod's call resolves with the state itself.",
      readOnly: true,
      run: () => {},
    },
    {
      name: "stage",
      description:
        "Fire the next stage: light engines, drop what is spent, open parachutes. On the pad the first one starts a 6 s countdown, which lights the engines at full throttle. The answer says what was pressed for and what the next press does.",
      input: {
        keep: {
          type: "boolean",
          optional: true,
          description:
            "Only if nothing is lost by it for good, as Auto burn stages: one that opens a parachute or drops a tank with fuel in it is not fired, and the order fails saying which",
        },
      },
      run: async ({ keep }) => {
        flown();
        const k = snap!.stageIdx;
        const why = keep ? wontStage(craft, k, snap!.prop) : "";
        if (why) throw new Error(why);
        // (read now: what has gone is no longer on the ship afterwards)
        const [now, after] = [stageSays(k), stageSays(k + 1)];
        const w = await ordered({ type: "stage" }, "firing the stage");
        if (w.fired) return `Staged: ${now}. The next press: ${after}`;
        return w.ok
          ? `${w.why}. No stage has fired yet: ${now}`
          : `No stage has fired: ${w.why || "it can't be done now"}. The next one: ${now}`;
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
      name: "flaps",
      description:
        "The wings' flaps, all together: out, the ship flies slower, for taking off and landing. They take a few seconds. Without `to` it says how they are set; so does `flaps` in the flight state.",
      input: {
        to: {
          type: "string",
          enum: [...FLAPS],
          optional: true,
          description: "in: put away. half: a step out. full: all the way",
        },
      },
      run: ({ to }) => {
        flown();
        const none = "This ship has no flaps";
        if (to === undefined) {
          const out = flapsNow();
          if (out === null) throw new Error(none);
          return `Flaps: ${FLAPS[Math.round(out * 2)]}`;
        }
        const deg = FLAP_STEPS[FLAPS.indexOf(to as (typeof FLAPS)[number])];
        if (!setFlaps(deg)) throw new Error(none);
        return `Flaps: ${to as string}`;
      },
    },
    {
      name: "sas",
      description:
        "What the ship holds by itself. stability: the way it points now. prograde and retrograde: along or against its path, over the ground when low and round the body when high. climb: where the nose belongs on the way to orbit; the throttle, the stages and the cut stay yours.",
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
        'Turn the nose to a direction, once. It answers at once, while the ship turns: wait for "pointed". Then SAS steadies it there, if it was on; it does not follow the horizon or the path. A plane in the air flies there instead, banking and climbing as far as it can without stalling: pitch is then the way it goes, not the nose (-3 comes down at 3 degrees), and it is left in plane mode, which keeps that climb; less than 2 degrees up or down it holds its height instead.',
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
          { pitch: pitch as number, heading: heading as number },
        );
      },
    },
    {
      name: "hold_stick",
      description:
        "Hold the stick for a moment, as the player's keys do, then let go: to lift a plane's nose, to bank, to drive a rover and to brake. Answers when it is let go. A plane banks and turns with turn; its brake is for the ground. A plane in the air keeps the climb or sink it has as you let go, so a tap of a small pitch trims it. To land, come down at a few degrees, and under 15 m over the ground set the throttle to 0 and let go: it sinks about 1 m/s by itself, and nose up then is the flare. A rover steers with turn, and its gas is the throttle.",
      input: {
        seconds: {
          type: "number",
          min: 0.1,
          max: 10,
          description: "How long, in the game's seconds at its own pace",
        },
        pitch: {
          ...STICK,
          description: "100: nose up all the way, -100: down",
        },
        turn: { ...STICK, description: "100: right, -100: left" },
        roll: { ...STICK, description: "100: clockwise, seen from behind" },
        brake: {
          type: "boolean",
          optional: true,
          description: "Hold the wheel brakes, or the airbrakes",
        },
      },
      run: async ({ seconds, pitch, turn, roll, brake }) => {
        const s = flown();
        const share = (x: unknown) => ((x as number | undefined) ?? 0) / 100;
        await holdFor(seconds as number, {
          pitch: -share(pitch),
          yaw: -share(turn),
          roll: s.drive ? share(roll) : -share(roll), // (clockwise is -1 to the sim, but for a rover's lean)
          brake: !!brake,
        });
        return "Let go";
      },
    },
    {
      name: "translate",
      description:
        "Push the ship with its RCS thrusters for a moment, as the player's H, N, J, L, I and K keys do, then let go: for docking by hand and other small moves. Switches RCS on. The directions are the ship's own, as in the target lines of the flight state: forward is along the nose. It goes on drifting afterwards: push the other way to stop. Answers when it is let go.",
      input: {
        seconds: {
          type: "number",
          min: 0.1,
          max: 10,
          description: "How long, in the game's seconds at its own pace",
        },
        forward: { ...STICK, description: "100: ahead, -100: back" },
        right: { ...STICK, description: "100: right, -100: left" },
        up: { ...STICK, description: "100: up, -100: down" },
      },
      run: async ({ seconds, forward, right, up }) => {
        const s = flown();
        if (!s.rcs) throw new Error("This ship has no RCS");
        if (s.rcs.frac <= 0) throw new Error("No monopropellant left");
        const share = (x: unknown) => ((x as number | undefined) ?? 0) / 100;
        const move: [number, number, number] = [
          share(right),
          share(forward),
          share(up),
        ];
        if (!move.some(Boolean))
          throw new Error("Give forward, right or up: nothing to push");
        const on = s.rcs.on;
        if (!on) send({ type: "rcs" });
        let weak = gently;
        await holdFor(seconds as number, {
          pitch: 0,
          yaw: 0,
          roll: 0,
          brake: false,
          move,
        });
        const said = on ? "Let go" : "RCS switched on. Let go";
        weak ||= gently;
        return weak
          ? `${said}. The push was weak, at ${GENTLE.push * 100}%: "Gentle near other ships" is on and a ship is within ${GENTLE.within} m`
          : said;
      },
    },
    {
      name: "recover",
      description:
        'Recover what is down on Tellus or at a base of yours, as the Recover button does: the ship flown, or whoever is outside with no ship to recover. It ends the flight. The game may have a question: use "answer_question".',
      run: async () => {
        const coming = onTheWay();
        if (coming) return coming;
        const why = whyNoRecover();
        if (why) throw new Error(why);
        let done = false;
        void recover().finally(() => (done = true));
        // (they may take a while to come for it: an agent's call gives up after about 20 s)
        const until = performance.now() + 10_000;
        while (!done && !asked && performance.now() < until)
          await new Promise((r) => setTimeout(r, 100));
        if (!done && !asked)
          return (
            onTheWay() ??
            "The game is still at it, so ask again with flight_state"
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
    ...evaCommands(flown),
    ...weldCommands,
    ...baseCommands(h.bases),
    ...worldCommands(),
    ...recordCommands(),
    ...programCommands(),
    ...autoCommands(h.buttons),
  ])
    addCommand(c);
  setCommandHost({
    closed: () =>
      hooks.online() && !agentsOnline
        ? "Commands don't work in the online world: only in a world of your own"
        : null,
    blocked: () =>
      flying() ? null : "No ship is being flown: put one on the pad first",
    question: () => {
      if (asked)
        return {
          title: asked.title,
          text: asked.text,
          buttons: asked.buttons,
          ...(onlyPlayer(asked) && { player: true as const }),
        };
      // (cards on the screen ask too, but nothing waits for them)
      const [first, ...also] = cardsAsking().map((card) => ({
        title: card.title,
        text: card.text ?? "",
        buttons: card.buttons.map((b) => b.label),
        goesOn: true as const,
        ...(card.player && { player: true as const }),
      }));
      return first ? { ...first, ...(also.length && { also }) } : null;
    },
    flight: () => simGen,
    settled: () => h.settled() && !pathBehind(),
    wake: () => {
      if (document.hidden) holdStill();
    },
    caughtUp,
    rest: () => {
      if (snap) holdStill();
    },
    answering: () => {
      if (flying()) warnOff();
    },
    state: () =>
      flying()
        ? flightState({
            s: snap!,
            craft,
            phases: hooks.phases(),
            name: live.active?.name ?? craft.name,
            met: snap!.t - (live.since ?? snap!.t),
            flaps: flapsNow(),
            paused: hooks.paused(),
            sas: hooks.sasShown(),
            turning: control.sas === "target",
            around: around(),
            plan: burnsNow(h.plan, snap!),
            space: spaceNow(h.space, snap!),
            readings: readingsNow(),
            field: field(snap!),
          })
        : null,
  });
  startRecord();
  onSimEvent((e) => {
    const text = detail(e);
    if (text !== null) happened(e.type, text);
  });
}
