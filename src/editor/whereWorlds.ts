import { BODIES, BODY_ORDER, SUN, systemOf, type Body } from "../sim/bodies";

/** The worlds the ship can be weighed for, as rows of the menu: another star's under its name, after ours. */
export function worldRows(row: (b: Body, moon: boolean) => string): string[] {
  let star = SUN;
  return BODY_ORDER.filter((b) => !b.star).flatMap((b) => {
    const its = systemOf(b);
    const heading =
      its === star ? [] : [`<div class="lbl">AT ${its.name}</div>`];
    star = its;
    return [...heading, row(b, b.parent !== null && !BODIES[b.parent].star)];
  });
}
