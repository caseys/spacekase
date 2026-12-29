/**
 * What a blast does to a launch pad and its tower, and what it takes to repair them. The game works out the damage; the
 * online server checks the same sums (progress/ledger.ts), so nothing here knows about the page.
 */

/** 0 whole, 1 cracked and scorched, 2 broken, 3 wrecked. t: when, on its owner's clock, s. kind: which pad (PAD_KINDS). */
export interface Hurt {
  pad: number;
  tower: number;
  kind: number;
  t: number;
}
export const WORST = 3;
/** By the tower's level of damage: the share of its height that still stands, drawn and solid. */
export const STUMP = [Infinity, 0.86, 0.52, 0.2];
/** Credits and kg of material for all of it new, by the kind of pad. */
const PRICE = [300, 900, 3000, 12_000, 12_000];
const WEIGHT = [300, 1000, 4000, 12_000, 12_000];

/** What so much fuel (kg) going up does, d m from the middle of the pad (null: nothing). A small ship only leaves soot. */
export function hurtBy(
  fuel: number,
  d: number,
): { pad: number; tower: number } | null {
  const big = Math.cbrt(Math.max(0, fuel));
  const x = (big / 58) * (1 - Math.min(1, d / (10 + 3.2 * big)));
  const level = (x: number) => (x < 0.12 ? 0 : x < 0.3 ? 1 : x < 0.65 ? 2 : 3);
  const h = { pad: level(x), tower: level(x * 1.3) };
  return h.pad || h.tower ? h : null;
}
/** The same with what was broken before: null when it makes it no worse. */
export function worse(
  was: Hurt | undefined,
  by: { pad: number; tower: number },
  kind: number,
  t: number,
): Hurt | null {
  const pad = Math.max(was?.pad ?? 0, by.pad);
  const tower = Math.max(was?.tower ?? 0, by.tower);
  return pad === was?.pad && tower === was.tower
    ? null
    : { pad, tower, kind, t };
}
const share = (h: Hurt) => (h.pad + h.tower) / (2 * WORST);
export const mendMoney = (h: Hurt) =>
  Math.round(((PRICE[h.kind] ?? 0) * share(h)) / 10) * 10;
export const mendKg = (h: Hurt) =>
  Math.round(((WEIGHT[h.kind] ?? 0) * share(h)) / 10) * 10;
export const HOW = ["", "damaged", "broken", "wrecked"];
/** "The pad is broken and the tower wrecked" */
export const saysHurt = (h: Hurt) =>
  h.pad === h.tower
    ? `The pad and its tower are ${HOW[h.pad]}`
    : !h.pad
      ? `The launch tower is ${HOW[h.tower]}`
      : !h.tower
        ? `The pad is ${HOW[h.pad]}`
        : `The pad is ${HOW[h.pad]} and its tower ${HOW[h.tower]}`;
