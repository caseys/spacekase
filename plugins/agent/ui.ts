import type {
  CommandAnswer,
  CommandField,
  FlightState,
  BurnState,
  ModCtx,
  UiPlugin,
} from "../../src/plugins/api";
import { endTurns } from "../../src/plugins/commands";
import { badge } from "./badge";

// Lets an AI agent fly. Every command of the game and of other mods is offered as a WebMCP tool, which an
// agent in the browser, or one that drives it, can call. It is told how things went in a few short lines.

/** WebMCP (Chrome, on trial): the page's own tools for an agent. */
interface ModelContext {
  registerTool(tool: {
    name: string;
    description: string;
    inputSchema: object;
    annotations?: { readOnlyHint?: boolean };
    execute(args: Record<string, unknown>): Promise<object>;
  }): unknown;
}
const agents = () =>
  (document as { modelContext?: ModelContext }).modelContext ??
  (navigator as { modelContext?: ModelContext }).modelContext;

const schema = (input: Record<string, CommandField>) => ({
  type: "object",
  properties: Object.fromEntries(
    Object.entries(input).map(([key, { optional, min, max, ...f }]) => [
      key,
      { ...f, minimum: min, maximum: max },
    ]),
  ),
  required: Object.keys(input).filter((key) => !input[key].optional),
});

const dot = (a: number[], b: number[]) =>
  a.reduce((t, x, i) => t + x * b[i], 0);

// ---- The answer, as short as it can be: an agent reads every one of them --------------------------
const far = (m: number | null) =>
  m === null
    ? "-"
    : m === Infinity
      ? "escape"
      : Math.abs(m) < 10_000
        ? `${Math.round(m)}m`
        : `${(m / 1000).toFixed(1)}km`;
const n = (x: number | null, digits = 0) =>
  x === null ? "-" : x.toFixed(digits).replace(/^-(?=[0.]+$)/, "");
const burn = (b: BurnState, i: number) =>
  `burn ${i + 1}, ${b.name}: starts in ${n(b.starts_in)}s, ${n(b.delta_v, 1)}m/s, takes ${n(b.seconds)}s, ` +
  (b.problem
    ? `PROBLEM: ${b.problem}`
    : [
        `then ${b.body ?? "?"} apoapsis ${far(b.apoapsis)} periapsis ${far(b.periapsis)}`,
        ...b.path,
      ].join(", "));
function summary(s: FlightState): string {
  const lines = [
    `${s.ship}, ${s.situation}, ${s.body}, t+${n(s.time)}s${s.countdown === null ? "" : `, ignition in ${n(s.countdown, 1)}s`}${s.paused ? ", PAUSED" : ""}`,
    `altitude ${far(s.altitude)} (over the sea) ground ${far(s.ground)} (over what is below) climb ${n(s.climb)} speed ${n(s.speed)} orbit_speed ${n(s.orbit_speed)} latitude ${n(s.latitude, 2)} longitude ${n(s.longitude, 2)}`,
    `pitch ${n(s.pitch)} heading ${n(s.heading)} path_pitch ${n(s.path_pitch)} path_heading ${n(s.path_heading)} sas ${s.sas}${s.turning ? " (turning)" : ""}`,
    `throttle ${n(s.throttle)}% thrust_to_weight ${n(s.thrust_to_weight, 2)} stage ${s.stage}/${s.stages} fuel ${n(s.fuel)}% delta_v ${n(s.delta_v)}`,
  ];
  if (s.next_stage) lines.push(`next stage: ${s.next_stage}`);
  if (s.apoapsis !== null)
    lines.push(
      `apoapsis ${far(s.apoapsis)} in ${n(s.to_apoapsis)}s periapsis ${far(s.periapsis)}`,
    );
  if (s.path.length) lines.push(`path: ${s.path.join(", ")}`);
  lines.push(...s.plan.map(burn));
  if (s.target)
    lines.push(
      `target ${s.target} distance ${far(s.target_distance)} speed ${n(s.target_speed)}` +
        (s.closest_distance === null
          ? ""
          : `, closest ${far(s.closest_distance)} in ${n(s.closest_in)}s`) +
        (s.planned_closest_distance === null
          ? ""
          : `, with the plan ${far(s.planned_closest_distance)} in ${n(s.planned_closest_in)}s`),
    );
  if (s.target_inclination !== null)
    lines.push(
      `target orbit: inclination ${n(s.target_inclination, 1)} to ours, apoapsis ${far(s.target_apoapsis)} periapsis ${far(s.target_periapsis)}`,
    );
  if (s.target_position && s.target_velocity) {
    const d = Math.hypot(...s.target_position);
    const closing = d ? -dot(s.target_position, s.target_velocity) / d : 0;
    lines.push(
      `target closing at ${n(closing, 1)} m/s, sideways ${n(Math.sqrt(Math.max(0, dot(s.target_velocity, s.target_velocity) - closing ** 2)), 1)} m/s`,
    );
  }
  if (s.target_port) {
    const { position, axis } = s.target_port;
    const d = Math.hypot(...position);
    // Their port should face us: along the way back from it.
    const off = d
      ? (Math.acos(Math.min(1, Math.max(-1, -dot(axis, position) / d))) * 180) /
        Math.PI
      : 0;
    lines.push(
      `target port ${far(d)} from ours, facing us within ${n(off)} degrees`,
    );
  }
  const also = [
    s.warp > 1 && `WARP ${s.warp}x`,
    s.map && "map open",
    s.auto_burn && "auto_burn on",
    s.pressure > 0.1 &&
      `pressure ${n(s.pressure)}kPa mach ${n(s.mach, 1)} stress ${n(s.stress)}%`,
    s.heat > 60 && `heat ${n(s.heat)}%`,
    s.chutes > 0 && `chutes ${s.chutes}`,
    s.battery !== null && s.battery < 30 && `battery ${n(s.battery)}%`,
  ].filter(Boolean);
  if (also.length) lines.push(also.join(" "));
  const measured = Object.entries(s.readings).flatMap(([name, v]) =>
    v === null ? [] : `${name} ${+v.toPrecision(4)}`,
  );
  if (measured.length) lines.push(measured.join(" "));
  return lines.join("\n");
}
const told = (a: CommandAnswer) =>
  [
    a.ok ? a.say : `NOT DONE: ${a.say}`,
    a.events.length && `since last: ${a.events.join("; ")}`,
    a.state && summary(a.state),
    a.question &&
      `THE GAME ASKS: ${a.question.title}. ${a.question.text} [${a.question.buttons.join("] [")}]: ${a.question.player ? "the player has to answer it" : 'use "answer_question"'}`,
  ]
    .filter(Boolean)
    .join("\n");

/** In the form of MCP, which agents know: a picture is a part of its own. */
function said(text: string, image?: string) {
  const [, mimeType, data] = /^data:(.*?);base64,(.*)$/.exec(image ?? "") ?? [];
  return {
    content: [
      ...(data ? [{ type: "image", data, mimeType }] : []),
      { type: "text", text },
    ],
  };
}

/** A build for trying the game out with agents: nobody else is there to take the ship back, and they press keys themselves. */
const alone = !!import.meta.env.VITE_AGENTS_ONLINE;

/** The keys that fly the ship: pressing one takes it back from the agent. */
const FLIES =
  /^(Key[WASDQEZXUFTGRHNIJKLB]|Shift(Left|Right)|Control(Left|Right)|Space)$/;

export default (p: UiPlugin) => {
  let offered = false;
  /** The player flies, until they give the ship back. */
  let mine = false;
  let calls = new AbortController();
  const sign = badge((take) => {
    mine = take;
    if (!take) return;
    endTurns(); // (the game would stand still for the player too)
    calls.abort();
    calls = new AbortController();
  });

  /** The tools there are already. */
  const listed = new Set<string>();
  function offer(ctx: ModCtx, to: ModelContext) {
    for (const c of ctx.commands.list) {
      if (listed.has(c.name)) continue;
      listed.add(c.name);
      to.registerTool({
        name: c.name.replace(".", "_"), // (tool names can't hold a dot)
        description: c.description,
        inputSchema: schema(c.input),
        annotations: { readOnlyHint: c.readOnly },
        async execute(args) {
          if (!alone) sign.show(mine);
          if (mine && !c.readOnly)
            return said(
              "NOT DONE: the player has taken the controls. Only what changes nothing works until they give the ship back.",
            );
          const a = await ctx.commands.run(c.name, args, {
            signal: calls.signal,
            asAgent: true,
          });
          return said(told(a), a.image);
        },
      });
    }
  }
  // By the time the title screen is ready (or a ship is launched) every mod on the page has added its commands. One in a wall
  // (the autopilot) adds them once its wall has started: so they are looked for again.
  const open = (_: unknown, ctx: ModCtx) => {
    if (offered) return;
    offered = true;
    const to = agents();
    if (!to) return;
    offer(ctx, to);
    setInterval(() => offer(ctx, to), 1000);
  };
  // (with the ctx of the event: the list of commands is not in the parts)
  p.on("title", open);
  p.on("launch", open);
  p.ctx.screen.on("key", ({ code }) => {
    if (sign.up && !mine && FLIES.test(code)) {
      sign.take();
    }
  });
};
