import { attachedAt } from "../vessel/craft";
import { rcsCap } from "../vessel/dock";
import type { Hold } from "../vessel/cargo";
import type { Snapshot } from "../sim/protocol";
import { craft, live } from "./ctx";

/** What the ship being flown has in it now, for handing over. */
export const holdOfSnap = (s: Snapshot): Hold => ({
  stageIdx: s.stageIdx,
  lost: live.active?.state.lost ?? [],
  prop: [...s.prop],
  rcsProp: s.rcs
    ? s.rcs.frac *
      rcsCap(craft, (i) => attachedAt(craft, craft.parts[i].seg, s.stageIdx))
    : 0,
  stores: { ...s.stores?.kg },
  charge: s.power?.charge ?? null,
  inv: structuredClone(s.inv),
});
