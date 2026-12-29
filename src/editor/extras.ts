import type { LoosePart } from "../vessel/craft";

/** What a part carries with it when it is picked up, copied and put down. */
export const extras = (p: {
  limit?: number;
  least?: number;
  mode?: string;
  color?: string;
  paint?: string;
  mod?: LoosePart["mod"];
  inv?: LoosePart["inv"];
  act?: LoosePart["act"];
  feeds?: boolean;
  valve?: true;
  hot?: boolean;
}) => ({
  ...(p.hot !== undefined ? { hot: p.hot } : {}),
  ...(p.feeds ? { feeds: true } : {}),
  ...(p.valve ? { valve: true as const } : {}),
  ...(p.act?.length ? { act: structuredClone(p.act) } : {}),
  ...(p.limit !== undefined ? { limit: p.limit } : {}),
  ...(p.least !== undefined ? { least: p.least } : {}),
  ...(p.mode ? { mode: p.mode } : {}),
  ...(p.color ? { color: p.color } : {}),
  ...(p.paint ? { paint: p.paint } : {}),
  ...(p.mod ? { mod: structuredClone(p.mod) } : {}),
  ...(p.inv ? { inv: structuredClone(p.inv) } : {}),
});
