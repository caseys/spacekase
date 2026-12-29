import { linksIn } from "../modules/joints";
import { add, dot, len, qRotate, sub, type Vec3 } from "../sim/vec";
import { nodesOf, partDef } from "./catalog";
import {
  byOf,
  type AttachNode,
  type Compiled,
  type Craft,
  type CraftPart,
} from "./craft";
import { partQ } from "./dock";

/**
 * A part joined to a second parent: two free points that meet, within 2 cm and looking at each other (a coupler on two stacks,
 * a ring of tanks). Nothing of it is saved: it is worked out from where the parts are, whenever it is asked for, so whatever
 * renumbers or copies parts can't lose one. a, b: the parts, by id; an, bn: their points.
 */
export interface Join {
  a: number;
  an: AttachNode;
  b: number;
  bn: AttachNode;
}
const NEAR = 0.02;
const FACING = -0.95;

/** The joins of a ship. None across a robotic joint (its far side moves), nor between two ships docked together. */
export function joinsOf(c: Pick<Craft, "parts">): Join[] {
  const by = new Map(c.parts.map((p) => [p.id, p]));
  const used = new Set<string>();
  for (const p of c.parts)
    if (p.parent >= 0) {
      used.add(`${p.parent}:${p.node}`);
      used.add(`${p.id}:${byOf(p)}`);
    }
  // What a part is past: the robotic joints between it and the first part. Parts past different ones can move apart.
  const past = new Map<number, string>();
  const pastOf = (p: CraftPart): string => {
    let s = past.get(p.id);
    if (s !== undefined) return s;
    past.set(p.id, ""); // (a broken tree would never end)
    const up = by.get(p.parent);
    s = !up
      ? ""
      : `${pastOf(up)}${linksIn(partDef(up.part).modules).length ? `${up.id},` : ""}`;
    past.set(p.id, s);
    return s;
  };
  interface Free {
    p: CraftPart;
    n: AttachNode;
    at: Vec3;
    dir: Vec3;
  }
  const grid = new Map<string, Free[]>();
  const cell = (v: Vec3, d = [0, 0, 0]) =>
    v.map((x, k) => Math.floor(x / NEAR) + d[k]).join(",");
  const free: Free[] = [];
  for (const p of c.parts) {
    const d = partDef(p.part);
    if (linksIn(d.modules).length) continue;
    const q = partQ(p);
    for (const [n, x] of nodesOf(d)) {
      if (used.has(`${p.id}:${n}`)) continue;
      const f = {
        p,
        n,
        at: add(p.pos, qRotate(q, x.at)),
        dir: qRotate(q, x.dir),
      };
      free.push(f);
      const k = cell(f.at);
      grid.set(k, [...(grid.get(k) ?? []), f]);
    }
  }
  const taken = new Set<Free>();
  const out: Join[] = [];
  for (const f of free) {
    if (taken.has(f)) continue;
    let best: Free | null = null;
    let near = NEAR;
    for (let i = 0; i < 27; i++) {
      const d = [
        (i % 3) - 1,
        (Math.floor(i / 3) % 3) - 1,
        Math.floor(i / 9) - 1,
      ];
      for (const g of grid.get(cell(f.at, d)) ?? []) {
        const r = len(sub(g.at, f.at));
        if (
          g.p === f.p ||
          taken.has(g) ||
          r >= near ||
          dot(g.dir, f.dir) > FACING ||
          (g.p.ship ?? 0) !== (f.p.ship ?? 0) ||
          pastOf(g.p) !== pastOf(f.p)
        )
          continue;
        best = g;
        near = r;
      }
    }
    if (!best) continue;
    taken.add(f).add(best);
    out.push({ a: f.p.id, an: f.n, b: best.p.id, bn: best.n });
  }
  return out;
}

let last: { key: string; joins: Join[] } | null = null;
/** The same, for a ship that is being built and asked about often: worked out again only when a part has moved. */
export function joinsNow(c: Pick<Craft, "parts">): Join[] {
  const key = c.parts
    .map(
      (p) =>
        `${p.id} ${p.part} ${p.parent} ${p.node} ${p.by} ${p.pos.join(" ")} ${p.rot} ${p.pitch} ${p.roll}`,
    )
    .join(";");
  if (last?.key !== key) last = { key, joins: joinsOf(c) };
  return last.joins;
}
/** Point n of part p is joined to another part's. */
export const joinedAt = (
  c: Pick<Craft, "parts">,
  p: CraftPart,
  n: AttachNode,
) =>
  joinsNow(c).some(
    (j) => (j.a === p.id && j.an === n) || (j.b === p.id && j.bn === n),
  );

const isDecoupler = (def: string) =>
  ["decoupler", "radial"].includes(partDef(def).kind);
/**
 * A join between pieces that come apart at staging, with no decoupler at it: what drops first would take some of the rest
 * along. Which of two stacks is a part's parent hangs on which was put on first, so this is said, not guessed at.
 */
export function holdsOn(
  c: Pick<Compiled, "parts" | "ties" | "segments">,
): string {
  const t = c.ties?.find(
    ([a, b]) =>
      c.parts[a].seg !== c.parts[b].seg &&
      !isDecoupler(c.parts[a].def) &&
      !isDecoupler(c.parts[b].def),
  );
  if (!t) return "";
  const when = (k: number) => {
    const d = c.segments[c.parts[k].seg]?.detach ?? -1;
    return d < 0 ? Infinity : d;
  };
  const [x, y] = when(t[0]) <= when(t[1]) ? t : [t[1], t[0]];
  const name = (k: number) => partDef(c.parts[k].def).name;
  return `${name(x)} holds on to ${name(y)} after staging: put a decoupler at the join`;
}
