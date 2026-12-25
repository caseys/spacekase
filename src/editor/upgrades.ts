/** upgrades.ts: what the Infra tab shows of how far a base is upgraded, and the buttons to go further. */
import { BASES, SHOPS, type Work, type Works } from "../progress/steps";

/** How far the buildings of a base are upgraded, and what the next upgrade of one takes (null: it goes no further). */
export interface Upgrades {
  works: Works;
  next(work: Work): {
    to: number;
    name: string;
    money: number;
    why: string | null;
    /** What one is working towards takes it. */
    need?: boolean;
  } | null;
}
export const WORKS: Work[] = ["assembly", "hangar", "garage"];
export const limit = (b: { wide: number; mass: number }) =>
  `${b.wide === Infinity ? "any width" : `${Math.floor(b.wide * 10) / 10} m wide`}, ${b.mass === Infinity ? "any weight" : `${(b.mass / 1000).toLocaleString("en")}\u00a0t`}`;

/** What the base is, and a button for the next upgrade of each building. */
export function upgradesHtml(at: Upgrades): string {
  const base = BASES[at.works.assembly];
  const buttons = WORKS.map((work) => {
    const next = at.next(work);
    if (!next) return "";
    const verb =
      work === "assembly"
        ? "Raise to"
        : at.works[work]
          ? "Upgrade to"
          : "Build";
    return `<button class="in-raise${next.need ? " need" : ""}" data-in="raise" data-work="${work}"${next.why ? " disabled" : ""}><b>${verb} ${next.name.toLowerCase()}</b><span>${next.money.toLocaleString("en")} credits</span></button>${next.why ? `<div class="in-why">${next.why}</div>` : ""}`;
  });
  return `<div class="cr-hd in-base"><b>${base.name}</b><span>Ships up to ${limit(base)}</span></div>${buttons.join("")}`;
}
/** What the next upgrades give, for the "i" (none: there are none). */
export const upgradesSay = (at: Upgrades): string[] =>
  WORKS.flatMap((work) => {
    const next = at.next(work);
    if (!next) return [];
    return work === "assembly"
      ? `A ${next.name.toLowerCase()} launches ships up to ${limit(BASES[next.to])}. ${BASES[next.to].gives} The pad and the strip are replaced. What there is no room for then can be put up again, and a ship on the pad stays.`
      : `${next.name}: ${SHOPS[work][next.to - 1].gives}`;
  });
