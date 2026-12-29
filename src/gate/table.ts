/**
 * table.ts: the one table of abilities, and who may use which.
 *
 * What it is for: every command, piece of news and value the game takes or gives is an entry here, so
 * one place says what exists, which permission covers it and how often it may run.
 * What it owns: the types and the rule of who may do what (the plan's 2.1 and 2.3). The door (door.ts) uses it.
 */
import type { Shape } from "./shape";

/**
 * Command: asked, answered. News: it happened, nothing comes back. Value: holds from now on. Question: the game asks the mods
 * that registered for it before an action, and waits a moment (before.ts); `in` is what they are given, `out` the fields
 * they may change.
 */
export type Kind = "command" | "news" | "value" | "question";
/** Which permission covers an entry. */
export type Group =
  | "look"
  | "own"
  | "show"
  | "fly"
  | "physics"
  | "build"
  | "delete"
  | "files"
  | "account";
/**
 * The most it may run, for each caller: once, on change of what is sent, once a frame, one at a time (a second ask
 * while the first runs is refused), or so many a minute
 * (`done`: of those that were done; one that failed doesn't count).
 */
export type Rate =
  "once" | "change" | "frame" | "alone" | { perMinute: number; done?: true };

export interface Entry {
  /** `stage`; a mod's own: `<id>.<name>`. */
  name: string;
  kind: Kind;
  group: Group;
  /** What goes in (a command's args, a value's `is`, news' `info`). */
  in?: Shape;
  /** What comes back, for the docs. */
  out?: Shape;
  /** Default: no limit (the autopilot asks many times a frame). */
  rate?: Rate;
  /** Allowed in the shared world (reading only, for a built-in mod). */
  online?: boolean;
  /** One line, for the docs and for agents. */
  about: string;
}

/** Who asks. `can`: the groups a mod said it needs, beyond look, own and show. A built-in without it is the game itself: it may all. */
export interface Caller {
  who: "builtin" | "mod" | "agent" | "sandbox";
  /** The mod's id, or "agent", or "sandbox". */
  id: string;
  can?: Group[];
  /** A mod the player added, not one of ours: it has no place in the shared world. */
  added?: true;
}
export const builtin = (id: string, can?: Group[]): Caller => ({
  who: "builtin",
  id,
  ...(can && { can }),
});
export const mod = (id: string, can: Group[] = []): Caller => ({
  who: "mod",
  id,
  can,
});
export const agent: Caller = { who: "agent", id: "agent" };
/** @public Not used until a later lane. */
export const sandbox: Caller = { who: "sandbox", id: "sandbox" };

const FREE: Group[] = ["look", "own", "show"];

/** Why this caller may not use this entry, or null if it may. */
export function refusal(c: Caller, e: Entry, online: boolean): string | null {
  const g = e.group;
  switch (c.who) {
    case "builtin":
      if (g === "account") return "Only the sandbox page may do that";
      if (online && !(e.online && g === "look"))
        return "Not allowed in the shared world";
      if (c.can && !FREE.includes(g) && !c.can.includes(g))
        return `The mod didn't ask for "${g}"`;
      return null;
    case "mod":
      if (online && c.added) return "Mods don't run in the shared world";
      // One rule for names with a dot: "<id>.<name>" is the mod `id`'s, and another's is refused. The game's own-group
      // entries (kept_world, alarms…) have none: a mod uses them for itself. "modules." is the game's (a module's work).
      if (
        e.name.includes(".") &&
        !e.name.startsWith(`${c.id}.`) &&
        !e.name.startsWith("modules.")
      )
        return "A mod may use only its own";
      if (FREE.includes(g) || c.can?.includes(g)) return null;
      return `The mod didn't ask for "${g}"`;
    case "agent":
      return online ? "Not allowed in the shared world" : null;
    case "sandbox":
      return g === "account" ? null : "The sandbox page may only do account";
  }
}
