/** The widths joints come in. It imports nothing: the server prices designs with it. */
import { unscaled } from "./scaleName";

/** The choice of how wide a joint is, which the game's own hinges, turntables and pistons get. */
export const SIZE = "size";
/** m across. The ids made of them are for good: designs name them. */
export const WIDTHS = [
  0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 3, 3.7,
  4.85, 6,
];
export const SIZED = /^(hinge|turntable|piston)\.(XS|XM|S)$/;
/** How what it weighs goes up with its width: as between the three in the list. */
export const MASS = 2.4;
/** The width a part's name asks for, m, if it is a joint that comes in it. */
export function widthAsked(id: string): number | undefined {
  const [base, picks = ""] = unscaled(id).split("@", 2);
  if (!SIZED.test(base)) return undefined;
  const w = Number(/(?:^|,)size=w([\d.]+)(?:,|$)/.exec(picks)?.[1]);
  return WIDTHS.includes(w) ? w : undefined;
}
/** How many times as much one of this width costs and weighs as the part it is made from. */
export const bulkOf = (width: number, own: number) => (width / own) ** MASS;
