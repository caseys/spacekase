import type { PartDef } from "../vessel/catalog";
import type { PlaneFacts } from "../vessel/plane";

export const fmtN = (n: number) =>
  n.toLocaleString("en", { maximumFractionDigits: 0 });
export const twrText = (twr: number, low: boolean) =>
  `<span class="sl-twr${low ? " warn" : ""}"${low ? ' title="Below 1: it won\'t lift off"' : ""}>${twr.toFixed(2)}<small>TWR</small></span>`;
export const dvText = (dv: number) =>
  `<span>${fmtN(dv)}<small>m/s</small></span>`;
/** A stage's or an engine's Δv, or its thrust to weight: a tap changes them all over. low: it can't lift the ship. What has no Δv shows the other. */
export const figure = (dv: number, twr: number, low: boolean, asTwr: boolean) =>
  `<button data-act="figures" title="${asTwr ? "Show Δv" : "Show thrust to weight"}">${asTwr || !(dv > 0) ? twrText(twr, low) : dvText(dv)}</button>`;
export const fmtT = (kg: number) =>
  kg > 0 && kg < 100
    ? `${Math.round(kg)} kg`
    : `${(kg / 1000).toFixed(kg < 10_000 ? 2 : 1)} t`;
/** Does it keep its nose ahead by itself (PlaneFacts.loose)? */
export const airWords = (loose: PlaneFacts["loose"]) =>
  !loose
    ? "steady by itself"
    : `needs SAS${loose === "always" ? "" : loose === "full" ? " when full" : " when empty"}`;
/** kg it is launched with besides propellant. */
export const stockKg = (d: PartDef) =>
  Object.values(d.carries ?? {}).reduce((m, kg) => m + kg, 0);
