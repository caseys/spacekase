/**
 * The meeting's time is a formula of the server's clock: T = T0 + rate × (S − S0), all in s. Everyone holds the same
 * formula and keeps it going alone, so there is no master to lose. Only a change of it has an author.
 */
export interface Beat {
  n: number;
  by: string;
  S0: number;
  T0: number;
  rate: number;
}
export const timeAt = (b: Beat, S: number) => b.T0 + b.rate * (S - b.S0);

/** This computer's steady clock, s: the same in every thread. */
export const local = () => (performance.timeOrigin + performance.now()) / 1000;
/** s a meeting may ever put a ship's own time off from where it would be by itself. More than that only its player can say yes to. */
export const LEAP = 15;
/**
 * How to get the ship's own time to where the meeting is, by whole ticks, none longer or shorter. by: 1, a tick more for
 * the one owed; -1, that one left out; 0, as it comes. jump: go there at once (exact, if it is coasting or on the ground).
 */
export function steer(
  have: number,
  want: number,
  free: boolean,
): { by: -1 | 0 | 1; jump: number | null } {
  const e = want - have;
  // (the band is wider than a tick: one put right can't come out on the other side)
  if (Math.abs(e) < 0.02) return { by: 0, jump: null };
  if (e > 1 && free) return { by: 0, jump: want };
  return { by: e > 0 ? 1 : -1, jump: null };
}
