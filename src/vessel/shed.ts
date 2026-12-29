import { G0 } from "../config";
import { lumpsOf, partsAboard, shells } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import {
  add,
  conj,
  cross,
  dot,
  len,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
} from "../sim/vec";
import type { Vec3 } from "../sim/vec";
import { partDef } from "./catalog";
import { attachedAt, orient, type Craft, type CraftPart } from "./craft";
import { baseOf, massOf, originOf, partQ, restaged, type Side } from "./dock";
import { movedTo, movesNow, ownPose, poseShip } from "./pose";
import { hanging, stillOn } from "../sim/knock";
import { settle } from "./tanks";
import { carry, compileKept, keepCrew, newCraft, stay } from "./weld";

/**
 * What comes off a ship, as ships of their own: a list of parts (cut), or what a stage drops (dropped).
 *
 * What carry() does not bring along: what every part keeps by its number comes too. Of the ship as a whole, `w`, `pad`,
 * `throttle`, `sas` and `runs` start again; `tTop` and `tBot` are those of the ship left, also for a newly bared end.
 * Nothing of what the stage itself sets off is in the save from before it, so dropped sets it off on the pieces (setOff).
 * A part's hurt is not kept in a save at all.
 */

/** Spring push at separation, m/s: along the axis for a stage, outward for what is at the side. */
const PUSH_AXIAL = 1;
const PUSH_RADIAL = 1.5;
/** m/s apart at the most, however hard a part says its decoupler shoves. */
const PUSH_MOST = 20;
/** kg: what is lighter is for show only. */
const LEAST_KG = 5;

/** The room a segment takes, craft space, and the segments that go as one with it. */
interface Unit {
  segs: number[];
  lo: number[];
  hi: number[];
}

function room(x: Side, seg: number): Unit {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of x.c.parts) {
    if (p.seg !== seg) continue;
    const d = partDef(p.def);
    const r = Math.max(d.rTop, d.rBot, 0.1);
    const up = qRotate(partQ(p), [0, 1, 0]);
    for (let i = 0; i < 3; i++) {
      const side = r * Math.sqrt(Math.max(0, 1 - up[i] * up[i]));
      const a = p.pos[i];
      const b = a + up[i] * d.h;
      lo[i] = Math.min(lo[i], Math.min(a, b) - side);
      hi[i] = Math.max(hi[i], Math.max(a, b) + side);
    }
  }
  return { segs: [seg], lo, hi };
}

/** Segments merged where they touch. Arms off different sideways points only meet at what they leave: each goes its own way. */
function units(x: Side, k: number): Unit[] {
  const { c } = x;
  const out = c.segments.flatMap((s, i) =>
    s.detach === k && c.parts.some((p) => p.seg === i) ? [room(x, i)] : [],
  );
  const ways = (u: Unit) => u.segs.map((s) => c.segments[s].push);
  const apart = (a: Unit, b: Unit) => {
    const o = ways(b);
    return ways(a).every((p) => p && o.every((q) => q && dot(p, q) < 0.99));
  };
  const touch = (a: Unit, b: Unit) =>
    a.lo.every((v, i) => v - 0.05 <= b.hi[i] && b.lo[i] <= a.hi[i] + 0.05);
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length && !merged; j++) {
        const a = out[i];
        const b = out[j];
        if (apart(a, b) || !touch(a, b)) continue;
        a.segs.push(...b.segs);
        a.lo = a.lo.map((v, n) => Math.min(v, b.lo[n]));
        a.hi = a.hi.map((v, n) => Math.max(v, b.hi[n]));
        out.splice(j, 1);
        merged = true;
      }
    }
  }
  return out;
}

const weight = (p: CraftPart) => partDef(p.part).mass + partDef(p.part).prop;

/** One part heads them: the ship's first where it is among them. Where the tree doesn't join them all (they only touch, or a tie holds them), the other heads hang on that one. */
function headed(parts: CraftPart[]) {
  const ids = new Set(parts.map((p) => p.id));
  const heads = parts.filter((p) => !ids.has(p.parent));
  const head = heads.find((p) => p.parent === -1) ?? heads[0];
  for (const p of heads) {
    if (p.parent === -1) continue;
    delete p.by;
    delete p.docked;
    delete p.grab;
    p.parent = p === head ? -1 : head.id;
    p.node = p === head ? "top" : "surface";
  }
  return head;
}
/** These parts of x as a ship, where they were and as fast as the ship's own v. k: the stages before it have fired. */
function piece(
  x: Side,
  here: number[],
  k: number,
  goes?: Parameters<typeof compileKept>[2],
): Side {
  const parts = here.map((i) => structuredClone(x.craft.parts[i]));
  const head = headed(parts);
  // The heaviest part stands on the piece's own axis.
  const big = parts.reduce((m, p) => (weight(p) > weight(m) ? p : m));
  const off: Vec3 = [big.pos[0], 0, big.pos[2]];
  for (const p of parts) {
    p.pos = sub(p.pos, off);
    delete p.ship;
    delete p.docked;
    // One that has just fired inside the piece holds on: it must not let go a second time.
    const kind = partDef(p.part).kind;
    if (p.stage === k - 1 && (kind === "decoupler" || kind === "radial"))
      p.stage = -1;
  }
  const stage = restaged([{ parts, k }]);
  const name = partDef(big.part).name;
  const craft: Craft = {
    name,
    parts,
    ...(x.craft.told ? { told: true as const } : {}),
  };
  const c = compileKept(x, craft, goes);
  const to = new Map(here.map((i, n) => [i, n]));
  const s = carry(c, stage, [{ x, to }], x);
  Object.assign(s, {
    mode: x.s.mode === "rails" ? "rails" : "flight",
    throttle: 0,
    sas: "stability",
    pad: null,
    rcsOn: false,
    plugins: {},
  });
  delete s.pf;
  delete s.qpf;
  delete s.gh;
  delete s.staging;
  delete s.parcels;
  delete s.dock;
  // Only those whose seat went with it. Whoever is out stays with the ship.
  const aboard = (x.s.crew?.aboard ?? []).flatMap((p) =>
    to.has(p.part) ? [{ ...structuredClone(p), part: to.get(p.part)! }] : [],
  );
  if (aboard.length) s.crew = { aboard, out: [] };
  else delete s.crew;
  // As the joint that carries its head has it just now.
  const bent = movesNow(x.c, x.s.mods)[
    x.craft.parts.findIndex((p) => p.id === head.id)
  ];
  s.q = qNorm(qmul(x.s.q, bent.q));
  s.r = add(
    add(originOf(x), qRotate(x.s.q, movedTo(bent, off))),
    qRotate(s.q, [0, baseOf(c, s), 0]),
  );
  s.w = qRotate(conj(bent.q), x.s.w);
  return { name, craft, c, s };
}

/**
 * What x stays as without the parts `gone`: its own name, turn and settings, whoever is outside, and the moorings of the
 * ports it still has. Parts dropped long ago are left out.
 */
function remainder(x: Side, gone: Set<number>): Side {
  const here = x.c.parts.flatMap((p, i) =>
    attachedAt(x.c, p.seg, x.s.stageIdx) && !gone.has(i) ? [i] : [],
  );
  const parts = here.map((i) => structuredClone(x.craft.parts[i]));
  headed(parts);
  const k = restaged([{ parts, k: x.s.stageIdx }]);
  const craft = newCraft(x, parts);
  const ids = new Set(parts.map((p) => p.id));
  const bundle = x.craft.bundle?.filter((id) => ids.has(id));
  if (bundle?.length) craft.bundle = bundle;
  const ships = Object.entries(x.craft.ships ?? {}).filter(([n]) =>
    parts.some((p) => p.ship === Number(n)),
  );
  if (ships.length) craft.ships = Object.fromEntries(ships);
  else delete craft.ships;
  const c = compileKept(x, craft);
  const to = new Map(here.map((i, n) => [i, n]));
  const s = carry(c, k, [{ x, to }], x);
  keepCrew(x, s, to);
  stay(x, c, s);
  // The point of the orbit it shares stays where it was, though its own may not (stay).
  const ties = x.s.dock?.to.flatMap((t) =>
    to.has(t.part) && !x.s.lost.includes(t.part)
      ? [{ ...t, part: to.get(t.part)! }]
      : [],
  );
  if (ties?.length)
    s.dock = { off: add(x.s.dock!.off, sub(s.r, x.s.r)), to: ties };
  else delete s.dock;
  return { name: x.name, craft, c, s };
}

/** Each tank goes with what is in it, not with its share of the pool by size. */
function tanked(x: Side, y: Side) {
  const level = settle(x.c, x.s.prop, x.s.tank, (i) => x.s.lost.includes(i));
  const at = new Map(x.craft.parts.map((p, i) => [p.id, i]));
  const prop = y.c.pools.map(() => 0);
  y.c.parts.forEach((p, n) => {
    if (!(partDef(p.def).prop > 0) || y.s.lost.includes(n)) return;
    const kg = level[at.get(y.craft.parts[n].id)!] ?? 0;
    y.s.tank![n] = kg;
    prop[p.pool] += kg;
  });
  y.s.prop = prop;
}

/** Its mass, and where its middle is in the world, joints as they are now. */
function weighs({ c, s }: Side) {
  const posed = ownPose(c);
  poseShip(posed, s.mods);
  const { m, com } = massProps(lumpsOf(posed, s, s.stageIdx, s.lost));
  return { m, at: add(originOf({ c, s }), qRotate(s.q, com)) };
}

/** How fast the point of x at `at` goes, x turning as one about `middle`, which goes at its v. */
const speedAt = (x: Side, at: Vec3, middle: Vec3) =>
  add(x.s.v, cross(qRotate(x.s.q, x.s.w), sub(at, middle)));

/** The parts of `from` in groups that the tree or a tie joins. */
function joined(x: Side, from: Set<number>): number[][] {
  const links: number[][] = x.c.parts.map(() => []);
  const link = (a: number, b: number) => {
    links[a].push(b);
    links[b].push(a);
  };
  x.c.parts.forEach((p, i) => (p.on ?? -1) >= 0 && link(i, p.on!));
  for (const [a, b] of x.c.ties ?? []) link(a, b);
  const seen = new Set<number>();
  return [...from].flatMap((i) => {
    if (seen.has(i)) return [];
    seen.add(i);
    const group = [i];
    for (const j of group)
      for (const k of links[j])
        if (from.has(k) && !seen.has(k)) {
          seen.add(k);
          group.push(k);
        }
    return [group.sort((a, b) => a - b)];
  });
}

/**
 * These parts (numbers in x.c.parts) off x. A list is widened to what can't stay: all that hangs on each (knock.ts
 * hanging: what a tie also holds to the rest stays) and all that no longer reaches the ship's first part once they are
 * out. That first part is never cut: its side is `rest`, which stays the ship, with its name, what was handed over and
 * the moorings of its own ports. Each lot that the tree or a tie joins is one piece, with no moorings, as in a split.
 * gone: the parts that really left, by their numbers in x.c.parts.
 *
 * Null: the list names every part, or it would leave some of those seated on each side of a break, which no split does
 * (knock.ts divides). Those outside stay with the rest.
 *
 * Each has its own parts' mass, the ship's turn and the velocity of its own middle in it. A tank keeps what is in it.
 * Nothing pushes them apart, and nothing is left out for being small.
 */
export function cut(
  x: Side,
  parts: readonly number[],
): { rest: Side; pieces: Side[]; gone: number[] } | null {
  const fitted = (i: number) =>
    attachedAt(x.c, x.c.parts[i].seg, x.s.stageIdx) && !x.s.lost.includes(i);
  const all = new Set(x.c.parts.flatMap((_, i) => (fitted(i) ? [i] : [])));
  const named = new Set(parts);
  if (all.size && [...all].every((i) => named.has(i))) return null;
  const off = new Set<number>();
  for (const i of named)
    if (all.has(i)) for (const k of hanging(x.c, i)) off.add(k);
  // The part the ship is known by: its first, or with that one gone, the first there is.
  const keel = [...all].find((i) => (x.c.parts[i].on ?? -1) < 0) ?? [...all][0];
  off.delete(keel);
  const reached = (from: Set<number>) =>
    new Set(joined(x, from).find((g) => g.includes(keel)));
  const was = reached(all);
  const still = reached(new Set([...all].filter((i) => !off.has(i))));
  for (const i of was) if (!still.has(i)) off.add(i);
  const gone = [...off].filter(fitted).sort((a, b) => a - b);
  if (!gone.length) return { rest: x, pieces: [], gone };
  const groups = joined(x, new Set(gone));
  // Whoever is seated, all on one side. (under decision: seated crew on two sides gets null)
  const sides = new Set(
    (x.s.crew?.aboard ?? []).map((p) =>
      groups.findIndex((g) => g.includes(p.part)),
    ),
  );
  if (sides.size > 1) return null;
  const rest = remainder(x, off);
  const pieces = groups.map((g) => piece(x, g, x.s.stageIdx));
  const made = [rest, ...pieces];
  for (const y of made) tanked(x, y);
  // The ship turns as one: each goes on at the speed its middle had.
  const its = made.map(weighs);
  const total = its.reduce((m, y) => m + y.m, 0);
  const middle = its.reduce<Vec3>(
    (a, y) => add(a, scale(y.at, y.m / total)),
    [0, 0, 0],
  );
  made.forEach((y, n) => {
    y.s.v = speedAt(x, its[n].at, middle);
  });
  return { rest, pieces, gone };
}

/** A piece a stage has dropped, and what that gave the ship left: J N·s, at `arm` from the middle it had (world axes). */
export type Shed = Side & { kick: { J: Vec3; arm: Vec3 } };
/** One unit that stage k drops: its segments, and the ship it makes, which is compiled only when asked for. */
export interface Dropped {
  segs: number[];
  make(): Shed;
}

/**
 * What stage k sets off on a piece, x being the ship before it: its chutes open (on the pad they lie in a heap), and
 * the motors that fire as it drops (EngineSpec.onDrop) give all their push at once and are empty from then on.
 */
function setOff(x: Side, y: Side, k: number) {
  const n = new Map(y.craft.parts.map((p, i) => [p.id, i]));
  x.c.chutes.forEach((ch, i) => {
    const at = n.get(x.craft.parts[ch.part].id);
    const j = y.c.chutes.findIndex((c) => c.part === at);
    if (j < 0 || ch.stage !== k || !isNaN(x.s.chuteT[i])) return;
    y.s.chuteT[j] = x.s.mode === "landed" && x.s.pad ? -Infinity : x.s.t;
    (y.s.thrown ??= [])[j] = x.s.t;
  });
  const lumps = lumpsOf(y.c, y.s, y.s.stageIdx, y.s.lost);
  const { m, com, I } = massProps(lumps);
  let push: Vec3 = [0, 0, 0];
  let turn: Vec3 = [0, 0, 0];
  y.c.parts.forEach((p, i) => {
    const d = partDef(p.def);
    if (!d.engine?.onDrop || y.s.lost.includes(i)) return;
    const kg = y.s.tank?.[i] ?? Math.min(d.prop, y.s.prop[p.pool]);
    const J = scale(orient(p, [0, 1, 0]), kg * d.engine.ispVac * G0);
    push = add(push, J);
    turn = add(turn, cross(sub(p.pos, com), J));
    y.s.prop[p.pool] -= kg;
    if (y.s.tank) y.s.tank[i] = 0;
  });
  y.s.v = add(y.s.v, scale(qRotate(y.s.q, push), 1 / m));
  y.s.w = add(y.s.w, [turn[0] / I[0], turn[1] / I[1], turn[2] / I[2]]);
}

/**
 * What stage k drops, x being the ship just before it fired (x.s.stageIdx = k). Fairing halves and anything under
 * 5 kg are left out: they are for show only.
 */
export function dropped(x: Side, k: number): Dropped[] {
  const on = stillOn(x.c, k, x.s.lost);
  const kg = partsAboard(x.c, x.s, on);
  const all = units(x, k).map((u) => {
    const skins = shells(x.c, (seg) => u.segs.includes(seg));
    const m = kg.reduce(
      (a, p) => (u.segs.includes(x.c.parts[p.part].seg) ? a + p.at.m : a),
      skins.reduce((a, i) => a + i.m, 0),
    );
    return { u, m };
  });
  // What stays: all of it but what goes, shells and all.
  const fairings = x.c.fairings.reduce(
    (m, f) =>
      m + (x.c.segments[f.seg].detach === k ? x.c.segments[f.seg].dry : 0),
    0,
  );
  const stays = Math.max(
    1,
    all.reduce((m, d) => m - d.m, massOf(x) - fairings),
  );
  const base = baseOf(x.c, { ...x.s, stageIdx: k + 1 });
  const { at: middle } = weighs(x);
  const make = ({ segs, lo, hi }: Unit): Shed => {
    const here = x.c.parts.flatMap((p, i) => (segs.includes(p.seg) ? [i] : []));
    // Only what leaves the ship now: not what stays on it, nor the halves of a shell this stage throws.
    // Not handled: the shroud of a `release` decoupler, which stays while the stage below leaves with the shroud's
    // weight. The piece has no maker to keep it on: that needs a cover part of its own.
    const side = piece(
      x,
      here,
      k + 1,
      (seg, maker) =>
        !attachedAt(x.c, seg, k + 1) &&
        !(partDef(maker.part).fairing && maker.stage === k),
    );
    const m = massOf(side);
    const first = x.c.segments[Math.min(...segs)];
    const mid = [0, 1, 2].map((n) => (lo[n] + hi[n]) / 2);
    const out: Vec3 = [mid[0], 0, mid[2]];
    // Along the sideways point it leaves; else outward from the axis; else along it.
    const dir: Vec3 =
      first.push ??
      (len(out) > 0.3
        ? scale(out, 1 / len(out))
        : [0, mid[1] < base ? -1 : 1, 0]);
    let dv = first.push || len(out) > 0.3 ? PUSH_RADIAL : PUSH_AXIAL;
    if (first.shove !== undefined)
      dv = Math.min(PUSH_MOST, first.shove * (1 / m + 1 / stays));
    // The spring sets them dv apart, shared by mass.
    const at = weighs(side).at;
    const spring = scale(qRotate(x.s.q, dir), (dv * stays) / (stays + m));
    side.s.v = add(speedAt(x, at, middle), spring);
    setOff(x, side, k);
    return Object.assign(side, {
      kick: { J: scale(spring, -m), arm: sub(at, middle) },
    });
  };
  return all.flatMap(({ u, m }) =>
    m < LEAST_KG ? [] : [{ segs: u.segs, make: () => make(u) }],
  );
}
