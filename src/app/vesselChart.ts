/**
 * vesselChart.ts: what the cockpit's SHIP page draws: each part of the ship being flown with its place, size and state,
 * and the menu of one part as a few lines to press.
 */
import type { Snapshot } from "../sim/protocol";
import { attachedAt, orient } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import type { VesselNow, VesselPart } from "../render/shipPage";
import { apart, lineOf, step, type PartMenuOf } from "./partCommands";
import { craft } from "./ctx";
import { engineNow } from "./switched";
import { onShip } from "./partMenus";

const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Every part still on the ship, nose first, with where it is (side on: x across, y along the ship) and how it stands. */
export function vesselNow(menu: PartMenuOf, s: Snapshot): VesselNow {
  const k = s.stageIdx;
  const lit = new Set(
    s.thrust > 0
      ? craft.engines
          .filter(
            (e) =>
              e.stage >= 0 &&
              e.stage < k &&
              attachedAt(craft, e.seg, k) &&
              engineNow(e.part).on,
          )
          .map((e) => e.part)
      : [],
  );
  const hot = (at: number) => {
    const h = s.heat;
    const top = clamp((h.top - 260) / (h.topLimit - 260));
    const bot = clamp((h.bot - 260) / (h.botLimit - 260));
    return top * at ** 3 + bot * (1 - at) ** 3;
  };
  const found = craft.parts.flatMap((p, i): VesselPart[] => {
    if (!onShip(i)) return [];
    const d = partDef(p.def);
    const h = Math.max(0.15, d.h);
    const up = orient(p, [0, h, 0]);
    const pool = craft.pools[p.pool];
    return [
      {
        i,
        name: d.name,
        a: [p.pos[0], p.pos[1]],
        b: [p.pos[0] + up[0], p.pos[1] + up[1]],
        ra: Math.max(0.08, d.rBot),
        rb: Math.max(0.08, d.rTop),
        fuel:
          d.kind === "tank" && pool?.cap > 0
            ? clamp((s.prop[p.pool] ?? 0) / pool.cap)
            : null,
        lit: lit.has(i),
        heat: 0,
        broken: !!s.broken?.includes(i),
      },
    ];
  });
  const lo = Math.min(...found.map((q) => Math.min(q.a[1], q.b[1])));
  const hi = Math.max(...found.map((q) => Math.max(q.a[1], q.b[1])));
  for (const q of found)
    q.heat = hot(hi > lo ? ((q.a[1] + q.b[1]) / 2 - lo) / (hi - lo) : 0.5);
  found.sort((p, q) => q.a[1] + q.b[1] - (p.a[1] + p.b[1]) || p.a[0] - q.a[0]);
  return {
    parts: found,
    menu: (i) => {
      if (!craft.parts[i] || !onShip(i)) return { title: "", lines: [] };
      const { title, rows } = menu(i);
      return {
        title,
        lines: apart(rows).map((r) => ({
          ...lineOf(r),
          head: r.kind === "heading",
          use: ["button", "toggle", "check", "slider", "choice"].includes(
            r.kind,
          )
            ? () => step(r)
            : undefined,
        })),
      };
    },
  };
}
