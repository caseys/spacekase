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
/** How fast to run the ship's own time to be where the meeting is. jump: go there at once (exact, if it is coasting or on the ground). */
export function steer(
  have: number,
  want: number,
  free: boolean,
): { rate: number; jump: number | null } {
  const e = want - have;
  if (Math.abs(e) < 0.02) return { rate: 1, jump: null };
  if (e > 1 && free) return { rate: 1, jump: want };
  return {
    rate: Math.max(0.5, Math.min(e > 1 ? 2 : 1.15, 1 + e * 0.5)),
    jump: null,
  };
}
