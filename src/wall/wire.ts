/**
 * What the game page (the host) and the walled page (frame.ts, with the mod's worker in it) say to each other.
 * Plain data only. One batch a frame each way per mod; none when there is nothing to say (plan 2.2).
 */

/** Into the walled page. */
export type ToFrame =
  /** Start the mod: `code` is its script as text (never evaluated: it goes into the worker's address). `can` are the groups it was allowed. */
  | { type: "load"; id: string; code: string; can: string[] }
  | { type: "batch"; items: HostItem[] }
  | { type: "ping"; n: number }
  /** The mod is about to be stopped: tell it, and send what it has to say now. The host stops it a moment later. */
  | { type: "end" };

/** Out of the walled page. */
export type FromFrame =
  /** The page is up and waits for `load`. */
  | { type: "ready" }
  | { type: "batch"; items: ModItem[] }
  /** The answer to ping `n`. A worker that doesn't send it in time is stopped by the host. */
  | { type: "pong"; n: number }
  /** The mod sent far more than it may: the walled page has ended its worker, and the game page never got it. */
  | { type: "flood"; why: string }
  /**
   * The mod's code threw: `why`, `line` (in ui.js, if known) and `doing` (what it was handling) are for its maker. `never`: it
   * threw before it had run to its end once, so it never started.
   */
  | {
      type: "fail";
      why: string;
      line?: number;
      doing?: string;
      never?: boolean;
    };

/** From the mod to the game. */
export type ModItem =
  /** Run a command. The answer comes back as an `answer` with the same `id`. */
  | { kind: "ask"; id: number; command: string; args?: unknown }
  /** Hold a value (`is: null` takes it back). */
  | { kind: "set"; value: string; is: unknown }
  /** Hear news of this name (`on: false` stops). */
  | { kind: "listen"; news: string; on: boolean }
  /** A command of the mod's own, called "<id>.<name>" by everyone (the agent's tool list too). `input` is a shape of fields. */
  | {
      kind: "define";
      name: string;
      description?: string;
      input?: unknown;
      readOnly?: boolean;
    }
  /** Take a command of its own back. */
  | { kind: "undefine"; name: string }
  /** The answer to a `call`. */
  | { kind: "reply"; id: number; ok: boolean; say?: string }
  /** Be asked before this action (`name` is the gate's, `before_launch`); `on: false` stops. */
  | { kind: "before"; name: string; on: boolean }
  /** The answer to an `asked`: nothing is go; `refuse` is the reason; `change` the fields it changes. */
  | { kind: "verdict"; id: number; refuse?: string; change?: unknown };

/** From the game to the mod. */
export type HostItem =
  /** The answer to an `ask`; a refusal is `ok: false` with `say` the reason. */
  | { kind: "answer"; id: number; ok: boolean; say?: string; data?: unknown }
  /** News the mod listened for. */
  | { kind: "news"; news: string; info?: unknown }
  /** Somebody called the mod's command `name`: answer with a `reply` of the same `id`. */
  | { kind: "call"; id: number; name: string; args: unknown }
  /** The game asks before an action the mod registered for: answer with a `verdict` of the same `id`; the game waits for it. */
  | { kind: "asked"; id: number; name: string; args: unknown }
  /** The last figures: becomes `ctx.instruments`. */
  | { kind: "figures"; is: unknown };
