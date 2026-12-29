import { WARP_LEVELS } from "../config";

/**
 * The warp level (an index) an Auto burn may run at, with `dv` m/s still to burn at `acc` m/s²: never more than a
 * quarter of the burn's time left per real second, so the last few real seconds run at 1× and the cutoff is as exact as ever.
 */
export function burnWarpIdx(dv: number, acc: number) {
  const most = acc > 0 ? dv / acc / 4 : 1;
  let i = 0;
  while (i + 1 < WARP_LEVELS.length && WARP_LEVELS[i + 1] <= most) i++;
  return i;
}
/** Brings the warp down to that. */
export const capBurnWarp = (
  dv: number,
  acc: number,
  at: number,
  set: (i: number) => void,
) => {
  const i = burnWarpIdx(dv, acc);
  if (at > i) set(i);
};
