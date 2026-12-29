/** What the counter's clicks follow: the crew's, else what a counter aboard finds outside. */
export const ticking = (
  now:
    | { each: ReadonlyMap<string, number>; counter: boolean; open: number }
    | null
    | undefined,
) => cabinRate(now) ?? (now?.counter ? now.open : 0);
/** What the crew get now, % a day, after the ship has kept some off: the most of those aboard or out; null: nobody. */
export const cabinRate = (
  now: { each: ReadonlyMap<string, number> } | null | undefined,
): number | null => (now?.each.size ? Math.max(...now.each.values()) : null);
