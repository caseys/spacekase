import type { LoosePart } from "../vessel/craft";

/** What a part carries with it when it is picked up, copied and put down. */
export const extras = (p: {
  limit?: number;
  mode?: string;
  color?: string;
  paint?: string;
  mod?: LoosePart["mod"];
  inv?: LoosePart["inv"];
  act?: LoosePart["act"];
  feeds?: boolean;
}) => ({
  ...(p.feeds ? { feeds: true } : {}),
  ...(p.act?.length ? { act: structuredClone(p.act) } : {}),
  ...(p.limit !== undefined ? { limit: p.limit } : {}),
  ...(p.mode ? { mode: p.mode } : {}),
  ...(p.color ? { color: p.color } : {}),
  ...(p.paint ? { paint: p.paint } : {}),
  ...(p.mod ? { mod: structuredClone(p.mod) } : {}),
  ...(p.inv ? { inv: structuredClone(p.inv) } : {}),
});
