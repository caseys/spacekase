/** How good somebody is at their job. Known to the page and to the simulation, so it needs nothing of either. */

/** Experience it takes to be at each level, 1 to 5. */
export const LEVELS = [0, 8, 25, 60, 110];
export const levelOf = (xp: number) => LEVELS.filter((x) => xp >= x).length;

/** 0 (a beginner, or not their job) to 4. A commander is half as good as a pilot, engineer or scientist. */
export function skill(
  who: { role: string; level?: number },
  job: "pilot" | "engineer" | "scientist" | "commander",
): number {
  const n = Math.max(
    0,
    Math.min(LEVELS.length, Math.floor(who.level ?? 1) || 1) - 1,
  );
  return who.role === job ? n : who.role === "commander" ? n / 2 : 0;
}
/** As they count at the controls: in the shared world every pilot counts as level 3, so nobody flies better there for having flown more. */
export const asPilot = <T extends { role: string; level?: number }>(
  who: T,
  shared: boolean,
): T => (shared ? { ...who, level: 3 } : who);
/** What a pilot adds to how a ship flies and lands, as a share: 0.12 at level 1 to 0.2 at level 5, a commander half that, anybody else nothing. */
export function pilotEdge(who: { role: string; level?: number }) {
  if (who.role !== "pilot" && who.role !== "commander") return 0;
  const n = skill({ role: "pilot", level: who.level }, "pilot");
  return (0.12 + 0.02 * n) / (who.role === "pilot" ? 1 : 2);
}
/** The most that `as` makes of anybody in a pilot's seat (0: nobody there). able: them as fit to fly as they are now, null: not at all. */
export const atControls = <T extends { seat: number }>(
  aboard: readonly T[],
  able: (c: T) => { role: string; level?: number } | null,
  as: (who: { role: string; level?: number }) => number,
) =>
  aboard.reduce((m, c) => {
    const who = c.seat === 0 ? able(c) : null;
    return who ? Math.max(m, as(who)) : m;
  }, 0);
/** Can they mend what takes an engineer, or a scientist? A commander can from level 3. */
export const canMend = (
  who: { role: string; level?: number },
  job: "engineer" | "scientist",
) => who.role === job || (who.role === "commander" && skill(who, job) >= 1);
/** How much more than anybody else an engineer lifts with the welding tool. */
export const liftOf = (who: { role: string; level?: number }) =>
  1 + 0.25 * skill(who, "engineer");

/** What teaches them something, once for each world, and how much at home. */
export const DEEDS = {
  orbit: 2,
  land: 3,
  walk: 2,
  space: 2,
  sample: 2,
  report: 1,
  flag: 1,
  mend: 2,
  weld: 2,
  belt: 2,
};
export type Deed = keyof typeof DEEDS;
export const DEED_BIT = Object.fromEntries(
  Object.keys(DEEDS).map((k, i) => [k, 1 << i]),
) as Record<Deed, number>;
