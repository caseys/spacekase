import type {
  CommandAnswer,
  CommandField,
  FlightState,
  BurnState,
  ModCtx,
  UiPlugin,
  Along,
  TargetMarks,
} from "../../src/plugins/api";
import { endTurns } from "../../src/plugins/commands";
import { badge } from "./badge";
import { keySettings } from "./key";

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
/** "3.2m ahead, 0.5m left, 1.0m up": along the ship's own axes. */
const along = (a: Along, unit: string, digits: number) =>
  (
    [
      [a.ahead, "ahead", "back"],
      [a.right, "right", "left"],
      [a.up, "up", "down"],
    ] as const
  )
    .map(([x, to, fro]) => {
      const size = Math.abs(x).toFixed(digits);
      return `${size}${unit} ${x < 0 && +size ? fro : to}`;
    })
    .join(", ");
/** What the ball and the docking marker show of a targeted ship. */
function marks(t: TargetMarks) {
  const lines = [
    `target direction: pitch ${n(t.pitch)} heading ${n(t.heading)}; from the ship: ${along(t.at, "m", 1)}`,
    `moving against the target: ${along(t.moving, "m/s", 2)}${t.moving_pitch === null ? "" : ` (toward pitch ${n(t.moving_pitch)} heading ${n(t.moving_heading)})`}`,
  ];
  if (t.port)
    lines.push(
      `docking port: theirs from ours ${along(t.port.at, "m", 1)}; to get onto its line go ${along(t.port.to_line, "m", 1)}; the ports are ${n(t.port.off)} degrees off square`,
    );
  return lines;
}
/** The runway as the panel tells of it, and the way from the take-off. */
function field(s: FlightState) {
  const lines: string[] = [];
  const w = s.runway;
  if (w)
    lines.push(
      `runway: ${[
        w.away > 0 ? `near end ${far(w.away)}` : "over or beside it",
        w.turn === null
          ? w.away > 0 && "turn in later"
          : Math.abs(w.turn) < 1
            ? "straight ahead"
            : `turn ${n(Math.abs(w.turn))} degrees ${w.turn < 0 ? "left" : "right"} to line up`,
        w.down !== null &&
          (w.down
            ? `come ${w.down > 0 ? "down" : "up"} ${far(Math.abs(w.down))} for the gentle way in`
            : "on the gentle way in"),
      ]
        .filter(Boolean)
        .join(", ")}`,
    );
  if (s.land)
    lines.push(
      `land at ${s.land.speed} m/s, sinking at most ${s.land.sink} m/s`,
    );
  if (s.runway_left !== null)
    lines.push(`runway left ahead ${far(s.runway_left)}`);
  if (s.from_takeoff !== null)
    lines.push(`from take-off ${far(s.from_takeoff)}`);
  return lines;
}
function summary(s: FlightState): string {
  const lines = [
    `${s.ship}, ${s.situation}, ${s.body}, ${s.level[0].toUpperCase()}${s.level.slice(1)} world, t+${n(s.time)}s${s.countdown === null ? "" : `, ignition in ${n(s.countdown, 1)}s`}${s.paused ? ", PAUSED" : ""}`,
    `altitude ${far(s.altitude)} (over the sea) ground ${far(s.ground)} (over what is below) climb ${n(s.climb)} speed ${n(s.speed)} orbit_speed ${n(s.orbit_speed)} latitude ${n(s.latitude, 4)} longitude ${n(s.longitude, 4)}`,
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
  if (s.target_marks) lines.push(...marks(s.target_marks));
  lines.push(...field(s));
  if (s.monopropellant !== null)
    lines.push(
      `monopropellant ${n(s.monopropellant)}% rcs ${s.rcs ? "on" : "off"}`,
    );
  const also = [
    s.warp > 1 && `WARP ${s.warp}x`,
    s.map && "map open",
    s.auto_burn
      ? "auto_burn on"
      : s.burns > 0 &&
        "auto_burn off: nothing flies the burn until you set it on",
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
  if (s.suit_air.length)
    lines.push(
      `suit air: ${s.suit_air.map((o) => `${o.name} ${o.left === null ? "open air" : `${n(o.left)}s`}`).join(", ")}`,
    );
  return lines.join("\n");
}
// (a card the player alone answers is worded unlike a question that waits for them: server/pilot.mjs ends a run at that)
const asks = (
  q: Omit<NonNullable<CommandAnswer["question"]>, "also">,
  paused?: boolean,
) =>
  `${q.goesOn ? `ON THE SCREEN (${paused ? "the game is paused until its Resume or Close" : "the game goes on"})` : "THE GAME ASKS"}: ${q.title}. ${q.text} [${q.buttons.join("] [")}]: ${q.player ? (q.goesOn ? "the player's to answer" : "the player has to answer it") : 'use "answer_question"'}`;
const told = (a: CommandAnswer) =>
  [
    a.ok ? a.say : `NOT DONE: ${a.say}`,
    a.events.length && `since last: ${a.events.join("; ")}`,
    a.state && summary(a.state),
    a.question && asks(a.question, a.state?.paused),
    ...(a.question?.also ?? []).map((q) => asks(q, a.state?.paused)),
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
  keySettings();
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
