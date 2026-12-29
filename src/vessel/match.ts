import { partDef } from "./catalog";
import { fedBy } from "./feed";
import { compile, type Craft, type CraftPart } from "./craft";
import { HOLDS, baseId, picksOf, versionId } from "./versions";
import { PROPELLANTS, fuelsOf, takes, tankFuel } from "./propellants";

/**
 * Fills the tanks of a design with what the engines that draw on them burn, so that nobody has to think about it. A tank stays
 * if some engine of its stage burns all of it (a rocket on Kerolox for a Kerolox tank, so that a jet-and-rocket stage with one
 * tank keeps it). One that nothing there burns whole takes the first kind wanted that no other tank has. A stage with an engine
 * kind and no tank of it gives one of two or more tanks to it. Drop tanks and boosters follow what they feed; tanks that are
 * copies of each other get one answer; a tank with Holds picked by hand (CraftPart.held) is left, and counts for what it holds.
 * Gives the same when run again. Returns whether anything changed.
 */
export function matchTanks(c: Craft): boolean {
  const made = compile({ ...c, told: true, ships: undefined });
  const burns = new Map<number, string[]>(); // by stage piece: what its engines burn
  const homes = new Map<number, { seg: number; far: number }>(); // by stage piece: whose engines its tanks serve
  for (const e of made.engines) {
    const d = partDef(made.parts[e.part].def);
    if (!d.engine || d.kind === "solid") continue;
    const all = burns.get(e.seg) ?? [];
    for (const f of fuelsOf(d.engine))
      if (!all.includes(f) && PROPELLANTS[f]?.flow !== "ship") all.push(f);
    if (!all.length) continue;
    burns.set(e.seg, all);
    // (by the routes that fuel flows: its own piece's, else the nearest it gets to)
    for (const [seg, far] of fedBy(made, e))
      if (far < (homes.get(seg)?.far ?? Infinity))
        homes.set(seg, { seg: e.seg, far });
  }
  const home = (seg: number) => homes.get(seg)?.seg ?? -1;
  // Every tank, by what it holds now; the ones that can be set, in groups of copies.
  const now = new Map<number, string>();
  const groups: number[][] = [];
  const byGroup = new Map<number, number[]>();
  c.parts.forEach((p, i) => {
    const d = partDef(p.part);
    if (!(d.prop > 0) || d.kind === "solid" || home(made.parts[i].seg) < 0)
      return;
    now.set(i, tankFuel(d));
    if (d.kind !== "tank" || !d.versions?.[HOLDS] || p.held) return;
    const g = p.sym > 0 ? byGroup.get(p.sym) : undefined;
    if (g) g.push(i);
    else {
      const x = [i];
      groups.push(x);
      if (p.sym > 0) byGroup.set(p.sym, x);
    }
  });
  const homeOf = (i: number) => home(made.parts[i].seg);
  const has = (h: number, f: string, but: number[] = []) =>
    [...now].some(
      ([i, x]) => !but.includes(i) && homeOf(i) === h && takes(x, f) === 1,
    );
  const set = (g: number[], f: string) => {
    const d = partDef(c.parts[g[0]].part);
    if (!d.versions![HOLDS].options[f]) return false;
    for (const i of g) {
      const p = c.parts[i];
      p.part = versionId(baseId(p.part), partDef(p.part).versions, {
        ...picksOf(p.part),
        [HOLDS]: f,
      });
      now.set(i, f);
    }
    return true;
  };
  let changed = false;
  // A tank that nothing in its stage burns whole takes the first kind wanted that no other tank has.
  for (const g of groups) {
    const h = homeOf(g[0]);
    const want = burns.get(h)!;
    if (want.some((w) => takes(now.get(g[0])!, w) === 1)) continue;
    const to = want.find((w) => !has(h, w, g)) ?? want[0];
    if (set(g, to)) changed = true;
  }
  // An engine kind with no tank of its kind: one of two or more tanks (and its copies) is given over to it.
  for (const [h, want] of burns) {
    for (const w of want) {
      const here = groups.filter((g) => homeOf(g[0]) === h);
      if (has(h, w) || here.length < 2) continue;
      const give = [...here]
        .reverse()
        .find((g) => want.every((x) => x === w || !has(h, x) || has(h, x, g)));
      if (give && set(give, w)) changed = true;
    }
  }
  return changed;
}

/** Would matching tanks give these parts (by id) what they have, if they were not by hand? */
export function settles(c: Craft, ids: number[]): boolean {
  const t = structuredClone(c);
  for (const p of t.parts) if (ids.includes(p.id)) delete p.held;
  matchTanks(t);
  return ids.every(
    (id) =>
      t.parts.find((p) => p.id === id)?.part ===
      c.parts.find((p) => p.id === id)?.part,
  );
}
/** Holds was picked by hand: matching tanks to engines leaves it, unless it would have chosen that anyway. */
export function holdByHand(c: Craft, parts: CraftPart[]) {
  for (const p of parts) p.held = true;
  if (
    settles(
      c,
      parts.map((p) => p.id),
    )
  )
    for (const p of parts) delete p.held;
}
