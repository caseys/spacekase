/**
 * log.ts: the last 500 things asked of the gate, and the counting per caller.
 *
 * What it is for: so a refusal or failure can be looked at afterwards (the Mods list, window.game.gate).
 * What it owns: the log. Values are counted per mod, not listed.
 */
export interface Line {
  /** performance.now(), ms. */
  at: number;
  who: string;
  /** The entry's name. */
  what: string;
  kind: "command" | "news" | "value" | "question";
  result: "done" | "refused" | "failed";
  /** Why, when it wasn't done. */
  why?: string;
  /** How long it took, ms. */
  ms: number;
}
const KEPT = 500;
const lines: Line[] = [];
const counts = new Map<string, Record<Line["result"], number>>();
/** How many values each mod has in force. */
const values = new Map<string, number>();

export function record(l: Line) {
  // A value set and done (ours say theirs several times a second) is counted only, and so is the same said again.
  const quiet =
    l.kind === "value" &&
    (l.result === "done" || l.why === "Nothing has changed");
  if (!quiet) lines.push(l);
  if (lines.length > KEPT) lines.shift();
  const c = counts.get(l.who) ?? { done: 0, refused: 0, failed: 0 };
  c[l.result]++;
  counts.set(l.who, c);
}
/** The last 500, oldest first. */
export const log = (): readonly Line[] => lines.slice();
/** The last calls of one mod, newest first. */
export const byMod = (who: string, n = 8): Line[] => {
  const out: Line[] = [];
  for (let i = lines.length - 1; i >= 0 && out.length < n; i--)
    if (lines[i].who === who) out.push(lines[i]);
  return out;
};
/** The last call of one mod, if the log still has one. */
export const lastBy = (who: string): Line | undefined => byMod(who, 1)[0];
/** What one caller has had so far. */
/** @public Not used until a later lane. */
export const countsOf = (who: string) => ({
  ...(counts.get(who) ?? { done: 0, refused: 0, failed: 0 }),
  values: values.get(who) ?? 0,
});
export const countValues = (who: string, n: number) => {
  if (n > 0) values.set(who, n);
  else values.delete(who);
};
