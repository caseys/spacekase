import type { Body } from "./bodies";
import { skinAfter, T_AMBIENT } from "./limits";
import { around } from "./temperature";
import type { Vec3 } from "./vec";

/** The skin of a ship: its two ends' temperatures, which end meets the air, and how much hotter than a cold day the air is. */
export interface Skin {
  tTop: number;
  tBot: number;
  heatLead: number;
  hot: number;
  /** Where it is, for how warm it is there. */
  body: Body;
  r: Vec3;
  t: number;
}

/** Lumped skin of both ends over dt: flux q on the leading end (scaled by how square it meets the flow). */
export function heatSkin(
  f: Skin,
  dt: number,
  q: number,
  align: number,
  spill: number,
  mach: number,
) {
  // (air that does harm by its heat, hazard.ts, is at least that hot)
  const K = Math.max(around(f.body, f.r, f.t).K, f.hot ? T_AMBIENT + f.hot : 0);
  if (dt > 30 && q === 0 && !f.hot) {
    // long coasts (time warp): fully cooled
    f.tTop = f.tBot = K;
    return;
  }
  const lead = q * (0.15 + 0.85 * align);
  const side = q * 0.05;
  const qTop = Math.max(f.heatLead > 0 ? lead : side, q * spill);
  const qBot = f.heatLead > 0 ? side : lead;
  f.tTop = skinAfter(f.tTop, qTop, mach, dt, K);
  f.tBot = skinAfter(f.tBot, qBot, mach, dt, K);
}
