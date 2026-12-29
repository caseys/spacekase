import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { nodeOf, partDef, type PartDef } from "./catalog";
import { isGrip, orient, type Compiled, type CPart } from "./craft";

/**
 * The inside of a ship as a graph: modules (parts with a room of their own), the hatches in each and where they
 * lead. Worked out from the design: parts say where they have hatches (PartDef.hatches, flanks) and whether they
 * are open right through, so a docked ship is joined like anything else.
 */
export interface Hatchway {
  /** The attach point it is at ('top', 'bottom', a node's name, 'surface'), or 'flank0'... */
  at: string;
  /** m across: the narrowest on the way through. */
  size: number;
  /** open: there is a module beyond. blocked: something solid is fixed there. space: nothing is. */
  state: "open" | "blocked" | "space";
  /** The module beyond (part index), its hatch there, and the parts passed through on the way. */
  to?: number;
  far?: string;
  via: number[];
  /** Blocked: the part in the way. */
  by?: number;
}
export interface Interior {
  /** Modules by part index. */
  modules: Map<number, Hatchway[]>;
  /** Modules with a way to the outside of their own: an outside hatch with a ladder, or an open seat. */
  exits: Set<number>;
}

/** A part's hatches by attach point. A mod's cabin that says nothing has them where it can be stacked. */
export const hatchesOf = (d: PartDef): Record<string, number> =>
  d.hatches ??
  (d.plugin && d.crew && !d.crew.sit ? { top: 0.6, bottom: 0.6 } : {});
/** Has it a room of its own, to be in? */
export const isModule = (d: PartDef) =>
  !d.through &&
  !d.crew?.sit &&
  (!!d.crew ||
    !!d.airlock ||
    !!d.flanks ||
    Object.keys(hatchesOf(d)).length > 0);

/** Where on its parent's flank a part fixed there by its side touches, in the parent's own axes. */
export function contact(host: CPart, p: CPart): Vec3 {
  const d = partDef(p.def);
  const face = add(
    add(p.pos, orient(p, [0, d.srfY ?? d.h / 2, 0])),
    scale(orient(p, [1, 0, 0]), -d.srfR),
  );
  const rel = sub(face, host.pos);
  return [
    dot(rel, orient(host, [1, 0, 0])),
    dot(rel, orient(host, [0, 1, 0])),
    dot(rel, orient(host, [0, 0, 1])),
  ];
}
/** Which of the host's flank hatches that is over, or -1. */
function flankAt(d: PartDef, at: Vec3): number {
  return (d.flanks ?? []).findIndex(
    (f) =>
      Math.abs(at[1] - f.at[1]) < 0.6 &&
      dot(norm([at[0], 0, at[2]]), norm([f.at[0], 0, f.at[2]])) >
        Math.cos(0.55) &&
      len([at[0], 0, at[2]]) > 0.1,
  );
}

interface Link {
  to: number;
  mine: string;
  theirs: string;
}

export function interior(
  c: Compiled,
  fitted: (i: number) => boolean = () => true,
): Interior {
  const links = c.parts.map(() => [] as Link[]);
  const join = (a: number, ka: string, b: number, kb: string) => {
    links[a].push({ to: b, mine: ka, theirs: kb });
    links[b].push({ to: a, mine: kb, theirs: ka });
  };
  c.parts.forEach((p, i) => {
    const j = p.on;
    if (j === undefined || !p.via || !fitted(i) || !fitted(j)) return;
    const [theirs, mine] = p.via;
    if (isGrip(mine)) return; // nobody goes through a grabber
    if (p.docked || (mine !== "surface" && theirs !== "surface"))
      return join(i, mine, j, theirs);
    // Fixed by a side: one of the two sits on the other's flank (whichever way round the tree has them).
    for (const [host, guest] of [
      [j, i],
      [i, j],
    ]) {
      // Only what one could pass into takes a hatch face: a lamp or a radiator beside it doesn't.
      const g = partDef(c.parts[guest].def);
      if (!g.through && !Object.keys(hatchesOf(g)).length) continue;
      const f = flankAt(
        partDef(c.parts[host].def),
        contact(c.parts[host], c.parts[guest]),
      );
      if (f >= 0 && !links[host].some((l) => l.mine === `flank${f}`))
        return join(host, `flank${f}`, guest, "surface");
    }
    join(i, mine, j, theirs);
  });

  const out: Interior = { modules: new Map(), exits: new Set() };
  c.parts.forEach((p, i) => {
    const d = partDef(p.def);
    if (!fitted(i)) return;
    if (d.crew?.sit || ((d.crew || d.airlock) && d.ladder)) out.exits.add(i);
    if (!isModule(d)) return;
    const own = hatchesOf(d);
    const keys = [
      ...Object.entries(own).filter(([k]) => k === "surface" || nodeOf(d, k)),
      ...(d.flanks ?? []).map((f, n) => [`flank${n}`, f.size] as const),
    ];
    out.modules.set(
      i,
      keys.map(([at, size]): Hatchway => {
        const first = links[i].find((l) => l.mine === at);
        if (!first) return { at, size, state: "space", via: [] };
        // On through whatever is open from end to end, until a room or something solid.
        const via: number[] = [];
        const seen = new Set([i]);
        let l: Link | undefined = first;
        let narrow = size;
        while (l) {
          const x: number = l.to;
          const xd = partDef(c.parts[x].def);
          const w: number | undefined = l.theirs.startsWith("flank")
            ? xd.flanks?.[+l.theirs.slice(5)]?.size
            : hatchesOf(xd)[l.theirs];
          if (w === undefined || seen.has(x))
            return { at, size, state: "blocked", via, by: x };
          narrow = Math.min(narrow, w);
          if (isModule(xd))
            return {
              at,
              size: narrow,
              state: "open",
              to: x,
              far: l.theirs,
              via,
            };
          if (!xd.through) return { at, size, state: "blocked", via, by: x };
          seen.add(x);
          via.push(x);
          const from: number = via.length > 1 ? via[via.length - 2] : i;
          const onward: Link[] = links[x].filter(
            (n) => n.to !== from && hatchesOf(xd)[n.mine] !== undefined,
          );
          l = onward[0];
          if (!l)
            return {
              at,
              size,
              state: links[x].some((n) => n.to !== from) ? "blocked" : "space",
              via,
              by: x,
            };
          narrow = Math.min(narrow, hatchesOf(xd)[l.mine]);
        }
        return { at, size, state: "space", via };
      }),
    );
  });
  return out;
}

/** Every module that can be got to from one, itself included. */
export function reach(g: Interior, from: number): Set<number> {
  const seen = new Set([from]);
  for (const m of seen)
    for (const h of g.modules.get(m) ?? [])
      if (h.to !== undefined) seen.add(h.to);
  return seen;
}

/**
 * Why someone can't get from one module to another; '' if they can. Nobody is ever shut in: from a part with no
 * way out, however it came to be so, they may move to one that has.
 */
export function noWay(
  c: Compiled,
  g: Interior,
  from: number,
  to: number,
): string {
  if (from === to) return "";
  const near = reach(g, from);
  if (near.has(to)) return "";
  if (
    ![...near].some((m) => g.exits.has(m)) &&
    [...reach(g, to)].some((m) => g.exits.has(m))
  )
    return "";
  const name = (i: number) => partDef(c.parts[i].def).name.toLowerCase();
  for (const m of [...near, ...reach(g, to)]) {
    for (const h of g.modules.get(m) ?? []) {
      if (h.state === "blocked")
        return `No way through: the hatch in the ${name(m)} is blocked by the ${name(h.by!)}`;
    }
  }
  return `No way through from the ${name(from)} to the ${name(to)}`;
}
