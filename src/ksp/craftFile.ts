import { TELLUS, toOrbit } from "../sim/bodies";
import { matchTanks } from "../vessel/match";
import { FIT } from "./fit";
import { girth, isLeg, mountY, onChord, seatSides, sideOf } from "./surfaces";
import { seatLines } from "./seats";
import { storedOf } from "./storedParts.ts";
import { readCfg, val, vals, kids, type Node as CfgNode } from "./cfg";
import { scaleId, scaleOf } from "../vessel/scaleName";
import { looked } from "./chosen";
import { layFuelLines, numberOf } from "./fuelLines";
import { withHose } from "./kasHose";
import { filedStruts, isStrut, strutFrom } from "./struts";
import {
  asPart,
  back,
  beside,
  onto,
  poseOf,
  turned,
  vec,
  yawOf,
} from "./poses";
import { pair } from "./craftPair";
import { jointLines, onWall, roboticOf, tweakRatio } from "./robotics";
import { flies, modParts } from "./modParts";
import {
  nameIn,
  treeOf,
  keyOf,
  nameOf,
  endsFirst,
  byFoot,
  joinOf,
  one,
} from "./craftTree";
import {
  actsLine,
  craftActs,
  limitOf,
  modeSet,
  type PartActs,
} from "./craftActions";
import {
  CTRLS,
  INTAKE_BODIES,
  NOT_NEEDED,
  OURS_FIRST,
  PLANE_PARTS,
  SIDE_INTAKES,
  STOCK_PARTS,
  WINGLETS,
  WINGS,
  oursFor,
  duoShape,
  plates,
  pointOf,
  squash,
  stockPush,
} from "./stockParts";
import {
  hasPart,
  nodeOf,
  nodesOf,
  partDef,
  portSink,
  type PartDef,
} from "../vessel/catalog";
import {
  autoStage,
  built,
  compile,
  orient,
  leanOf,
  flownLimit,
  limitsNow,
  surfacePose,
  upOnSlope,
  usualBy,
  type Craft,
  type CraftPart,
  type LoosePart,
} from "../vessel/craft";
import { hung, partQ, qBetween } from "../vessel/dock";
import { checkStand, standId } from "../vessel/standIn";
import {
  add,
  conj,
  cross,
  dot,
  len,
  qAxisAngle,
  qFromBasis,
  qRotate,
  qmul,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { planeFacts } from "../vessel/plane";
import { asBuilt, lumpsOf } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import {
  cornersOf,
  fixedOutline,
  inSlot,
  rowOf,
  type Row,
  hingeOn,
  inFront,
  onFront,
  within,
  frameOf,
  guessOutline,
  kspOutlines,
  laidPose,
  mirrorOf,
  onEdge,
  toSide,
  unite,
  type Frame,
  type Laid,
  type Outline,
  type Planform,
} from "./wings";
import {
  DELTA_SWEEP,
  areaOf,
  isPlanId,
  planId,
  planOf,
  sweepOf,
  type PlanKind,
} from "../vessel/shapedWing";
import { wheelsOf } from "../sim/wheels";
import { SHIP_LIMITS } from "../vessel/limits";
import { cleanText } from "../vessel/shipFile";

/**
 * A KSP .craft file as one of our ships. The file is KSP's own text format: PART blocks that name themselves (`part = name_id`),
 * the parts they are fixed to (`attN` for stacks, `srfN` for the side, `link`), and where they stand. Parts are put where they
 * hang on each other, by the attachment points of ours, since our parts are redrawn and moved to a new origin; the file's
 * places are used only for what hangs on the side and for turns about the stack.
 */
export const MOST_CRAFT = 8 * 1024 * 1024;
export const MOST_KSP_PARTS = 2000;

export interface CraftOutcome {
  craft: Craft;
  /** How many parts the file has, how many came from mods that are on, how many were swapped for ours, how many are nowhere, and how many were set aside (those are in the count of missing or kept). */
  total: number;
  kept: number;
  swapped: number;
  missing: number;
  aside: number;
  /** KSP's names of the missing ones, each once. */
  gone: string[];
  /** One line each, for the list behind the "i". */
  lines: string[];
  /** The id of the part of the craft that each part of the file (by its place in it) became; absent: it has none. */
  from?: (number | undefined)[];
}

interface K {
  token: string;
  name: string;
  pos: Vec3;
  q: Quat;
  istg: number;
  sym: string[];
  mirror: boolean;
  limit?: number;
  looks: string[];
  links: string[];
  srf?: string;
  /** It is fixed to a side by its foot, not by its own side. */ stands: boolean;
  att: [string, string][];
}
const MOST_REFS = 200;
/** at: the part (by file order) it hangs on, -1 for the first of a group. by: which of its own points it hangs by. */
interface Spot {
  pos: Vec3;
  rot: number;
  pitch?: number;
  roll?: number;
  part: string;
  group: number;
  at: number;
  node: string;
  by?: string;
}
const stageable = (d: PartDef) =>
  !!d.engine ||
  d.kind === "decoupler" ||
  d.kind === "radial" ||
  !!d.chute ||
  !!d.fairing;

/** The ship in a .craft file; throws with what to tell the player. Its parts come from the mods that are on, else the nearest of ours. */
export function fromCraftFile(text: string, turn?: Quat): CraftOutcome {
  if (text.length > MOST_CRAFT)
    throw new Error("That file is too big to be a ship");
  const root = readCfg(text);
  const blocks = kids(root, "PART");
  if (!blocks.length) throw new Error("That file has no parts in it");
  if (blocks.length > MOST_KSP_PARTS)
    throw new Error(`That ship has more than ${MOST_KSP_PARTS} parts`);
  const ks: K[] = blocks.map((b) => {
    const token = one(val(b, "part")) || one(val(b, "name"));
    return {
      token,
      name: nameOf(token),
      pos: vec(val(b, "pos")).map((v, i) => (i ? v : -v) * FIT) as Vec3,
      q: turned(val(b, "rot"), val(b, "mir")),
      istg:
        Number.isFinite(+val(b, "istg")!) && !unstaged(b)
          ? +val(b, "istg")!
          : -1,
      sym: vals(b, "sym").slice(0, MOST_REFS).map(one),
      mirror: /mirror/i.test(val(b, "symMethod") ?? ""),
      ...limitOf(b),
      looks: kids(b, "MODULE")
        .slice(0, 60)
        .flatMap((m) => [val(m, "selectedVariant"), val(m, "currentSubtype")])
        .filter((s): s is string => !!s),
      links: vals(b, "link").slice(0, MOST_REFS).map(one),
      srf: val(b, "srfN")
        ? one(val(b, "srfN")!.split(",").slice(1).join(","))
        : undefined,
      stands: byFoot(val(b, "srfN")),
      att: vals(b, "attN").slice(0, MOST_REFS).map(joinOf),
    };
  });
  // Its clamps hold it down till their stage: the engines KSP lights before that burn against them. Nothing holds it here, so all
  // of it goes at once. (Not if something is let go before: those clamps were never staged.)
  const freed = Math.min(
    ...ks.filter((k) => /^launchClamp/i.test(k.name)).map((k) => k.istg),
  );
  if (
    freed >= 0 &&
    Number.isFinite(freed) &&
    !ks.some(
      (k, i) =>
        k.istg > freed &&
        kids(blocks[i], "MODULE").some((m) =>
          DECOUPLER.test(val(m, "name") ?? ""),
        ),
    )
  )
    for (const k of ks) k.istg = Math.min(k.istg, freed);
  const n = ks.length;
  const byToken = new Map(ks.map((k, i) => [keyOf(k.token), i]));
  const ref = (r: string): number => (r ? (byToken.get(keyOf(r)) ?? -1) : -1);
  const mods = modParts();
  // The tree: from the first part, over every link there is.
  const adj: Set<number>[] = ks.map(() => new Set());
  const node = ks.map(() => new Map<number, string>());
  const srfOf = ks.map(() => -1);
  ks.forEach((k, i) => {
    const join = (j: number) => {
      if (j >= 0 && j !== i) {
        adj[i].add(j);
        adj[j].add(i);
      }
    };
    k.links.forEach((l) => join(ref(l)));
    const own = mods.has(squash(k.name));
    for (const [said, r] of k.att) {
      const nm = own ? said : pointOf(squash(k.name), said);
      const j = ref(r);
      join(j);
      if (j >= 0 && j !== i) node[i].set(j, nm);
    }
    if (k.srf) {
      const j = ref(k.srf);
      join(j);
      if (j >= 0 && j !== i) srfOf[i] = j;
    }
  });
  endsFirst(node, srfOf);
  // What each part is here. A plane (from the SPH, with wings, stock or of a mod) also gets the stock wings, jets, gear and the rest of PLANE_PARTS.
  const lying = /^\s*type\s*=\s*SPH/m.test(text);
  const plane =
    lying && ks.some((k) => flies(squash(k.name), mods.get(squash(k.name))));
  /** KSP's wings converted here: their outlines (wings.ts). */
  const outlines = plane ? kspOutlines() : new Map<string, Outline>();
  /** A fin or tail of KSP's that ours is a plate for, or whose outline is here. */
  const finned = (key: string) => {
    const id = STOCK_PARTS.get(key) ?? PLANE_PARTS.get(key);
    return (
      outlines.has(key) ||
      (!!id && hasPart(id) && partDef(id).fin?.shape === "plate")
    );
  };
  /** What a plane's part does in the air: wing, ctrl (elevon, rudder), winglet (or another fin), gear; its area in m² as KSP draws it. */
  const role = ks.map(
    (
      k,
    ):
      | {
          k: "wing" | "ctrl" | "winglet" | "gear" | "intake";
          area: number;
          shape?: "delta" | "straight" | "swept";
        }
      | undefined => {
      if (!plane) return undefined;
      const key = squash(k.name);
      const w = WINGS.get(key);
      const c = CTRLS.get(key);
      return w
        ? { k: "wing", ...w }
        : c
          ? { k: "ctrl", area: c.area }
          : WINGLETS.has(key) || finned(key)
            ? { k: "winglet", area: 0 }
            : (PLANE_PARTS.get(key) ?? "").startsWith("gear")
              ? { k: "gear", area: 0 }
              : SIDE_INTAKES.has(key)
                ? { k: "intake", area: 0 }
                : undefined;
    },
  );
  /** Its joints. An unlisted one is as wide as what it is fixed to. */
  const robots = ks.map((k, i) => {
    const wide = [...adj[i]].some((j) => {
      const key = squash(ks[j].name);
      const id = mods.get(key) ?? STOCK_PARTS.get(key);
      return !!id && hasPart(id) && partDef(id).rBot >= 0.75;
    });
    return roboticOf(blocks[i], k.name, k.q, wide);
  });
  /** How the end of a part that something is fixed to stands: a joint's far end is turned as it was left. */
  const facing = (i: number, by?: string): Quat =>
    robots[i] ? (by === "top" ? robots[i].end : robots[i].foot) : ks[i].q;
  const shapeNotes: string[] = [];
  const made = ks.map((k, i) => {
    const key = squash(k.name);
    const m = OURS_FIRST.test(key) ? undefined : mods.get(key);
    const r = role[i];
    const duo = duoShape(key, variantIn(blocks[i]));
    if (duo?.note) shapeNotes.push(duo.note);
    const s = duo?.id ?? withEngines(oursFor(key, r), key, blocks[i]);
    if (NOT_NEEDED.has(key) || isStrut(key)) {
      robots[i] = undefined;
      return null;
    }
    if (robots[i] && (robots[i].known || !m))
      return { id: robots[i].id, swap: true };
    robots[i] = undefined;
    const size = (id: string) =>
      scaleId(id, scaleOf(id) * tweakRatio(blocks[i]));
    return m
      ? { id: size(looked(m, k.looks)), swap: false }
      : s && hasPart(s)
        ? { id: size(s), swap: true }
        : null;
  });
  // A part we have nothing for gets a plain stand-in where it was, so that what hangs on it isn't left in the air.
  const stood = new Set<number>();
  ks.forEach((k, i) => {
    const key = squash(k.name);
    if (made[i] || NOT_NEEDED.has(key) || isStrut(key)) return;
    const near = [...adj[i]];
    made[i] = {
      id: standFor(
        blocks[i],
        k,
        near.filter((j) => srfOf[j] === i).map((j) => ks[j].pos),
        near
          .filter((j) => srfOf[j] !== i && srfOf[i] !== j)
          .map((j) => ks[j].pos),
      ),
      swap: true,
    };
    stood.add(i);
  });
  // A wheel is the same before and behind, so KSP's mirror (which flips it along the way it rolls) changes nothing on it; the half
  // turn that stands in for a mirror on other parts would only face it in toward the ship.
  ks.forEach((k, i) => {
    if (made[i] && partDef(made[i].id).tire)
      k.q = turned(val(blocks[i], "rot"));
  });
  // The tree: from the file's first part, or, if that isn't here, from the heaviest piece that is.
  const { parent, order } = treeOf(adj, (i) => {
    const d = made[i] && partDef(made[i].id);
    return d ? Math.max(1, d.mass + d.prop) : 0;
  });
  // On a plane, a wing that hangs on a wing in its plane is folded into it (the two are one wing of their outlines together); elevons and winglets stay, as parts of their own.
  const outlineOf = (i: number): Outline | undefined =>
    outlines.get(squash(ks[i].name)) ??
    guessOutline(squash(ks[i].name)) ??
    (made[i] ? fixedOutline(partDef(made[i].id)) : undefined);
  /** Which way its flat side looks, in the file's axes. */
  const normalOf = (i: number) => {
    const o = outlineOf(i);
    return qRotate(ks[i].q, o ? cross(o.x, o.y) : [0, 0, 1]);
  };
  const fold = new Set<number>();
  const asWing = (i: number) => role[i]?.k === "wing" || role[i]?.k === "ctrl";
  ks.forEach((_, i) => {
    if (
      made[i] &&
      role[i]?.k === "wing" &&
      parent[i] >= 0 &&
      asWing(parent[i]) &&
      made[parent[i]] &&
      Math.abs(dot(normalOf(i), normalOf(parent[i]))) > 0.8
    )
      fold.add(i);
  });
  const topWing = (i: number) => {
    while (fold.has(i)) i = parent[i];
    return i;
  };
  const area = ks.map(() => 0);
  ks.forEach((_, i) => {
    if (made[i] && role[i] && (!fold.has(i) || role[i].k !== "winglet"))
      area[topWing(i)] += role[i].area * FIT ** 2;
  });
  const present = (i: number) => !!made[i] && !fold.has(i);
  const stack = (c: number) =>
    srfOf[c] !== parent[c] && !(parent[c] >= 0 && srfOf[parent[c]] === c);
  const above = (p: number) => {
    while (p >= 0 && !present(p)) p = parent[p];
    return p;
  };
  /** Where part c hangs: the nearest part above it that is here, through missing ones only when they were all stacked end to end. */
  const anchor = (
    c: number,
  ): { a: number; pn?: string; cn?: string; surface: boolean } | null => {
    let p = parent[c];
    if (p >= 0 && fold.has(p)) p = topWing(p); // what hung on a folded wing hangs on the wing it was folded into
    // A plane's wing, tail or wheel whose part isn't here hangs on the nearest one above it that is: by where it stood, not by what it hung on.
    for (let n = 0; plane && role[c] && p >= 0 && !present(p) && n < 8; n++)
      p = parent[p];
    if (p < 0) return null;
    const cn = node[c].get(p);
    const d = partDef(made[c]!.id);
    const surface =
      !stack(c) || (plane && !!role[c]) || (!nodesOf(d).length && d.srf);
    /** On the side of the nearest one above it that is here, by where it stood. */
    const aside = () => {
      const a = above(p);
      return a >= 0 && d.srf && partDef(made[a]!.id).srfTarget
        ? { a, surface: true }
        : null;
    };
    if (present(p)) return { a: p, pn: node[p].get(c), cn, surface };
    if (surface) return aside();
    for (let m = p; ;) {
      const g = parent[m];
      if (g < 0 || !stack(m)) return aside();
      if (present(g)) return { a: g, pn: node[g].get(m), cn, surface: false };
      m = g;
    }
  };

  const spots = new Map<number, Spot>();
  const groups: number[][] = [[]];
  const used = new Set<string>();
  const asideOf = new Set<number>();
  const rootOf = order.find((i) => parent[i] < 0 && present(i)) ?? -1;
  if (rootOf < 0) {
    throw new Error(
      "None of the parts in that ship are in this game" +
        (n
          ? `: ${[...new Set(ks.map((k) => k.name))].slice(0, 6).join(", ")}`
          : ""),
    );
  }
  // A plane: KSP's world (x right, y up, z ahead; x already mirrored) to ours (nose +Y, belly +Z): lying down about x.
  const F = qAxisAngle([1, 0, 0], -Math.PI / 2);
  const toCraft = (v: Vec3) => qRotate(F, v);
  /** Where along the plane a thing is in KSP's file, to where it is here: the stack's parts are our lengths, not KSP's, so between them it stretches. */
  let along: (a: number) => number = (a) => a;
  const stretch = () => {
    const at = [...spots]
      .filter(
        ([c, sp]) =>
          sp.group === 0 &&
          hull.has(c) &&
          Math.abs(qRotate(partQ(sp), [0, 1, 0])[1]) > 0.99,
      )
      .map(
        ([c, sp]) =>
          [
            toCraft(sub(ks[c].pos, ks[rootOf].pos))[1],
            add(sp.pos, qRotate(partQ(sp), [0, partDef(sp.part).h / 2, 0]))[1],
          ] as [number, number],
      )
      .sort((x, y) => x[0] - y[0]);
    if (at.length < 2) return;
    along = (a) => {
      let k = 0;
      while (k < at.length - 2 && a > at[k + 1][0]) k++;
      const [a0, b0] = at[k];
      const [a1, b1] = at[k + 1];
      return a < a0
        ? b0 + (a - a0)
        : a > a1
          ? b1 + (a - a1)
          : a1 - a0 > 1e-3
            ? b0 + ((a - a0) / (a1 - a0)) * (b1 - b0)
            : b0;
    };
  };
  /** Ours for a plane's part by where it points: a wing or control surface is level or upright, its size from the wing it makes with what is folded into it. */
  const pick = (c: number, upright: boolean): string => {
    const r = role[c];
    const big =
      area[c] > (r?.k === "wing" ? 5 : upright ? 3.5 : 2.7) ? "L" : "S";
    return r?.k === "wing" || r?.k === "ctrl"
      ? upright
        ? `tail.fin.${big}`
        : r.k === "wing"
          ? `wing.${r.shape}.${big}`
          : `tail.plane.${big}`
      : r?.k === "gear"
        ? ks[c].sym.length
          ? `gear.main.${/^gear\.main\.([A-Z]+)/.exec(made[c]!.id)?.[1] ?? "S"}`
          : `gear.nose.${/^gear\.\w+\.S\b/.test(made[c]!.id) ? "S" : "L"}`
        : made[c]!.id;
  };
  /**
   * A plane's wings, tails and control surfaces of KSP, as they will be here: each one's frame, its outline with what is folded
   * into it, its root's trailing edge and its own corners from where the file has the part. end: the upright fin its tip bends up into. tipped: a winglet or fin of the
   * file's is at its tip. main: a main wing (level, and of the biggest).
   */
  interface Shaped {
    f: Frame;
    plan: Planform;
    te: Vec3;
    quad: Vec3[];
    o: Outline;
    tipped?: boolean;
    end?: Planform;
    main?: boolean;
  }
  const shaped = new Map<number, Shaped>();
  const NONE: Planform = { root: 0, tip: 0, span: 0, sweep: 0 };
  const shapeAll = () => {
    const ahead: Vec3 = [0, 1, 0];
    /** Out: toward what hangs on it, else away from where it hangs, across the plane (and up, where that says nothing). */
    const away = (i: number, from: number): Vec3 => {
      const on = ks.flatMap((_, j) => (parent[j] === i ? [ks[j].pos] : []));
      const o = on.length
        ? toCraft(
            sub(
              on.reduce((a, p) => add(a, scale(p, 1 / on.length)), [0, 0, 0]),
              ks[i].pos,
            ),
          )
        : toCraft(sub(ks[i].pos, ks[from].pos));
      const l = Math.hypot(o[0], o[2]) || 1;
      return [o[0] / l, 0, o[2] / l - 0.2];
    };
    for (const c of order) {
      const k = role[c]?.k;
      if (!present(c) || (k !== "wing" && k !== "ctrl" && k !== "winglet"))
        continue;
      const o = outlineOf(c);
      if (!o || parent[c] < 0) continue;
      const f = frameOf(o, ks[c].q, toCraft, away(c, parent[c]), ahead);
      const quad = cornersOf(o, f, [0, 0, 0]);
      const quads = [quad];
      ks.forEach((_, j) => {
        const oj = fold.has(j) && topWing(j) === c ? outlineOf(j) : undefined;
        if (oj)
          quads.push(
            cornersOf(
              oj,
              frameOf(oj, ks[j].q, toCraft, f.u, ahead),
              toCraft(sub(ks[j].pos, ks[c].pos)),
            ),
          );
      });
      shaped.set(c, { f, ...unite(f, quads), quad, o });
    }
    const level = [...shaped].filter(
      ([c, s]) =>
        role[c]!.k === "wing" && Math.abs(s.f.n[2]) > Math.abs(s.f.n[0]),
    );
    const most = Math.max(0, ...level.map(([, s]) => areaOf(s.plan)));
    for (const [, s] of level) s.main = areaOf(s.plan) >= 0.5 * most;
    for (const [j, s] of shaped) {
      const p = parent[j] >= 0 ? topWing(parent[j]) : -1;
      const w = shaped.get(p);
      if (!w || role[j]!.k === "ctrl" || Math.abs(dot(s.f.n, w.f.n)) > 0.8)
        continue;
      const at = dot(sub(toCraft(sub(ks[j].pos, ks[p].pos)), w.te), w.f.u);
      if (at > 0.75 * w.plan.span) w.tipped = true;
      // An upright fin on a tailplane's tip, with nothing on it: the tailplane's own, its tip bent up into it.
      if (
        at > 0.75 * w.plan.span &&
        role[j]!.k === "winglet" &&
        role[p]!.k === "winglet" &&
        Math.abs(w.f.n[2]) > Math.abs(w.f.n[0]) &&
        s.f.u[2] < -0.6 &&
        (w.o.flap ?? 0) < 0.9 &&
        w.plan.tip >= 0.2 &&
        !parent.includes(j)
      ) {
        if (areaOf(s.plan) > areaOf(w.end ?? NONE)) w.end = s.plan;
        fold.add(j);
      }
    }
    for (const j of fold) shaped.delete(j);
  };
  /** Where each was put: as laid, where the file's place of it is here (O, after its root was moved to its hull) and before (at0). */
  const laid = new Map<number, Laid & { O: Vec3; at0: Vec3 }>();
  /** The control surfaces in the trailing edge of each. */
  const rows = new Map<number, Row>();
  /** Where control surface j has its hinge on wing c, laid as w with its origin at O. null: it isn't one of its own, or stands out of it. */
  const hinge = (j: number, c: number, w: Laid, O: Vec3) => {
    const s = shaped.get(j)!;
    if (
      role[j]!.k !== "ctrl" ||
      topWing(parent[j]) !== c ||
      Math.abs(dot(s.f.n, w.f.n)) <= 0.8
    )
      return null;
    const Oj = add(O, toCraft(sub(ks[j].pos, ks[c].pos)));
    return hingeOn(
      w,
      s.o,
      s.quad.map((v) => add(Oj, v)),
    );
  };
  /** One of them put: on the side of what it hangs on, or on the wing it hangs on, a control surface on its trailing edge; a pair the file mirrors as one and its mirror. */
  const layShaped = (c: number, a: number, pa: Spot, group: number): Spot => {
    const sh = shaped.get(c)!;
    const pd = partDef(pa.part);
    const on = laid.get(a);
    const rel = toCraft(sub(ks[c].pos, ks[a].pos));
    let O: Vec3;
    if (on) O = add(on.O, rel);
    else {
      const mid = add(pa.pos, qRotate(partQ(pa), [0, pd.h / 2, 0]));
      O = [
        mid[0] + rel[0],
        along(toCraft(sub(ks[c].pos, ks[rootOf].pos))[1]),
        mid[2] + rel[2],
      ];
    }
    const k = role[c]!.k;
    const upright = Math.abs(sh.f.n[0]) > Math.abs(sh.f.n[2]);
    const mid = (x: Laid) => add(x.te, scale(x.f.c, x.plan.root / 2));
    let w: Laid = { f: sh.f, plan: sh.plan, te: add(O, sh.te) };
    let kind: PlanKind;
    const row = rows.get(a);
    const slotted = !!row?.at.has(c);
    const at = on && role[a]?.k !== "ctrl" ? hinge(c, a, on, on.O) : null;
    const edge = slotted
      ? inSlot(on!, row!, c)
      : at && inFront(at)
        ? onFront(on!, sh.o, at.from)
        : on && !at && k === "ctrl" && Math.abs(dot(sh.f.n, on.f.n)) > 0.8
          ? onEdge(
              on,
              sh.o,
              sh.quad.map((v) => add(O, v)),
            )
          : null;
    if (edge) {
      w = edge;
      kind = "flap";
    } else {
      kind =
        k === "wing"
          ? upright
            ? "fin"
            : "wing"
          : k === "ctrl"
            ? "flap"
            : upright
              ? "fin"
              : (sh.o.flap ?? 0) >= 0.9
                ? "flap"
                : "tail";
      if (on) {
        // standing out of the wing it is on: its root on that wing
        const t = dot(on.f.n, w.f.u);
        if (Math.abs(t) > 0.3)
          w = {
            ...w,
            te: add(w.te, scale(w.f.u, dot(sub(on.te, mid(w)), on.f.n) / t)),
          };
        // (one that steers in the middle of the wing: in it, not over or under: the panel it was on is part of the wing now)
        if (at) w = within(on, w);
        // no further out than the tip of the wing it is on (where ours of it is shorter than KSP's)
        const out = dot(sub(mid(w), on.te), on.f.u);
        const most = Math.max(0, Math.min(on.plan.span, out));
        if (most !== out)
          w = { ...w, te: add(w.te, scale(on.f.u, most - out)) };
      } else if (!pd.fin) {
        // (on a part beside the hull, whose length here isn't KSP's: no further along than its ends)
        const ax = qRotate(partQ(pa), [0, 1, 0]);
        const y = dot(sub(mid(w), pa.pos), ax);
        if (!hull.has(a) && (y < 0 || y > pd.h))
          w = {
            ...w,
            te: add(w.te, scale(ax, Math.min(pd.h, Math.max(0, y)) - y)),
          };
        // (a tail or canard whose outline is a guess: its root between the ends of the hull it is on, but for a quarter of it that may trail behind)
        if (hull.has(a) && k === "winglet" && sh.o.guessed) {
          let [lo, hi] = [0, pd.h];
          for (const h of hull) {
            const s = spots.get(h);
            if (!s) continue;
            const l = sub(s.pos, pa.pos);
            const y0 = dot(l, ax);
            if (Math.hypot(...sub(l, scale(ax, y0))) > pd.rBot) continue;
            const y1 =
              y0 + partDef(s.part).h * dot(qRotate(partQ(s), [0, 1, 0]), ax);
            lo = Math.min(lo, y0, y1);
            hi = Math.max(hi, y0, y1);
          }
          const behind = w.plan.root / 4;
          if (dot(w.f.c, ax) > 0) lo -= behind;
          else hi += behind;
          const y = dot(sub(mid(w), pa.pos), ax);
          const half = Math.min(w.plan.root, hi - lo) / 2;
          const to = Math.min(hi - half, Math.max(lo + half, y));
          w = { ...w, te: add(w.te, scale(ax, to - y)) };
        }
        const t = toSide(mid(w), w.f.u, poseOf(pa), pd);
        if (t !== null && Math.abs(t) < Math.max(1.5, 2 * pd.rBot))
          w = { ...w, te: add(w.te, scale(w.f.u, t)) };
      }
    }
    const winglet =
      kind === "wing" &&
      !!sh.main &&
      !sh.tipped &&
      w.plan.span >= 1.5 &&
      sweepOf(w.plan) <= DELTA_SWEEP;
    // (as big as the file's, on a foot as wide as the tip, but not much taller)
    const end = kind === "tail" ? sh.end : undefined;
    const reach =
      end && Math.min(1.2 * end.span, areaOf(end) / (0.78 * w.plan.tip));
    // Fuel in the wings: as much to the m² as ours take, in those of its panels that have some.
    const full = partDef("wing.swept.L@tank=full");
    const fuel =
      kind === "flap"
        ? 0
        : ks.reduce(
            (a, _, j) =>
              role[j] && topWing(j) === c
                ? a + fueled(blocks[j]) * role[j].area * FIT ** 2
                : a,
            0,
          ) *
          (full.prop / full.fin!.area / 1000);
    const p = planOf({
      kind,
      ...w.plan,
      ...(fuel ? { fuel } : {}),
      ...(winglet ? { winglet } : {}),
      ...(reach
        ? { ends: { reach, tip: 0.56 * w.plan.tip, sweep: 0.6 * reach } }
        : {}),
    });
    let id = p ? planId(p) : pick(c, upright);
    // the other of a pair the file mirrors: the first one's mirror image
    const twin = ks[c].sym
      .map(ref)
      .find((j) => laid.has(j) && ks[j].name === ks[c].name);
    const tw = twin === undefined ? undefined : laid.get(twin)!;
    if (
      tw &&
      !slotted &&
      Math.abs(O[0] + tw.at0[0]) < 0.3 &&
      Math.abs(O[1] - tw.at0[1]) < 0.3 &&
      Math.abs(O[2] - tw.at0[2]) < 0.3
    ) {
      w = mirrorOf(tw);
      id = spots.get(twin!)!.part;
    }
    const from = add(O, sub(w.te, add(O, sh.te)));
    laid.set(c, { ...w, O: from, at0: O });
    // What steers on its trailing edge goes in slots in it, and it is that much deeper all along: one edge, not steps.
    const theirs =
      twin !== undefined && id === spots.get(twin)!.part
        ? rows.get(twin)
        : undefined;
    let deeper = theirs?.deeper ?? 0; // (its name has the slots already)
    const mine =
      p && k !== "ctrl"
        ? rowOf(
            w,
            [...shaped.keys()].flatMap((j) => {
              const h = hinge(j, c, w, from);
              return h ? [{ c: j, o: shaped.get(j)!.o, ...h }] : [];
            }),
            winglet,
          )
        : null;
    if (p && mine) {
      if (theirs?.slots.length === mine.slots.length) {
        mine.slots = theirs.slots;
        mine.deeper = theirs.deeper;
      }
      const wide = planOf({
        ...p,
        root: w.plan.root * (1 + mine.deeper),
        tip: w.plan.tip * (1 + mine.deeper),
        slots: mine.slots,
      });
      if (wide) {
        id = planId(wide);
        deeper = mine.deeper;
        rows.set(c, mine);
      }
    }
    made[c]!.id = id;
    const put = { ...w, te: sub(w.te, scale(w.f.c, deeper * w.plan.root)) };
    return {
      ...asPart(laidPose(put, partDef(id).srfR)),
      part: id,
      group,
      at: a,
      node: "surface",
    };
  };
  /** Some wheel is, or hangs under, a part that doesn't stand upright: ours hung on one another would tip over with it. */
  let filed = false;
  /** How far each part, and what hangs on it, was moved from the file's place to meet our narrower or wider hulls. */
  const shifts = new Map<number, Vec3>();
  /** The first part of each piece set aside, by its group. */
  const firsts = new Map<number, number>();
  /** Where the file has a part, standing as the editor had it: our up is its up. side: the one it is fixed to the side of. */
  // (where it is from: the ship's first part, or the first of the piece set aside that it is in, which stands at zero)
  const asFiled = (
    c: number,
    d: PartDef,
    a: number,
    side?: Spot,
    first?: true,
  ) => {
    const by = turn ?? ([0, 0, 0, 1] as Quat);
    const r0 = made[rootOf]!;
    const d0 = partDef(r0.id);
    const from = first ? c : firsts.get(spots.get(a)?.group ?? 0);
    let at = add(
      add(
        from === undefined
          ? qRotate(
              partQ(spot0),
              (!r0.swap && d0.origin?.at) || [0, d0.h / 2, 0],
            )
          : [0, 0, 0],
        qRotate(by, sub(ks[c].pos, ks[from ?? rootOf].pos)),
      ),
      shifts.get(a) ?? [0, 0, 0],
    );
    if (shifts.has(a)) shifts.set(c, shifts.get(a)!);
    let q = qmul(by, facing(c));
    if (d.origin && !made[c]!.swap)
      return asPart(
        onto({ p: at, q }, back({ p: d.origin.at, q: d.origin.turn })),
      );
    // A wheel by its hub, outward (+X) as the file has it; one on its back stands up.
    if (d.tire && qRotate(q, [0, 1, 0])[1] < 0) q = qmul(q, [1, 0, 0, 0]);
    // A gear leg of ours goes down along its own +X, not out: it hangs under where the file has it.
    const leg = isLeg(d);
    if (leg) q = qmul(q, qAxisAngle([0, 0, 1], -Math.PI / 2));
    // On a side: along the hull as the file has it, but as far out as our face is (a wheel's place in the file is its mount).
    if (side && !leg) {
      const pd = partDef(side.part);
      const to = partQ(side);
      const l = qRotate(conj(to), sub(at, side.pos));
      const x = d.tire ? qRotate(conj(to), qRotate(q, [1, 0, 0])) : l;
      const r = girth(pd, l[1]);
      const { at: face, n } = sideOf(pd, [x[0], x[2]], r);
      // Ours look out of the hull along their own +X. One already near it is seated on our hull's side as that leans here (a cone of
      // ours may lean more or less than KSP's), keeping the player's twist about it; what stands out on its end stays. A parachute's
      // case lies as ours are made to: flat on the hull, its length along the hull's.
      if (made[c]!.swap && upOnSlope(d) && !ks[c].stands) {
        const lean = leanOf(pd);
        const N = qRotate(to, [
          n[0] * Math.cos(lean),
          Math.sin(lean),
          n[2] * Math.cos(lean),
        ]);
        const along = qRotate(to, [
          -n[0] * Math.sin(lean),
          Math.cos(lean),
          -n[2] * Math.sin(lean),
        ]);
        const ax = qRotate(q, [1, 0, 0]);
        if (d.chute) q = qFromBasis(N, along, cross(N, along));
        else if (dot(ax, N) > Math.cos((35 * Math.PI) / 180))
          q = qmul(qBetween(ax, N), q);
      }
      // (its middle as far out as it stands from the face: half its height on its foot, less what goes into the hull, else its own srfR)
      const off =
        Math.hypot(face[0] * n[0], face[2] * n[2]) +
        (d.tire
          ? 0
          : ks[c].stands
            ? d.h / 2 - portSink(d, pd.box ? 0 : r)
            : d.srfR);
      const out = l[0] * n[0] + l[2] * n[2];
      // (Not what stands on its end.)
      if (out > 0.3 * off && l[1] > -0.2 && l[1] < pd.h + 0.2) {
        const move = qRotate(to, [n[0] * (off - out), 0, n[2] * (off - out)]);
        at = add(at, move);
        shifts.set(c, add(shifts.get(a) ?? [0, 0, 0], move));
      }
    }
    const own: Vec3 = d.tire ? [-d.srfR, mountY(d), 0] : [0, d.h / 2, 0];
    return asPart({ p: sub(at, qRotate(q, own)), q });
  };
  /**
   * How far ours in the place of part a is turned about its length from how the file has it: one on a side always looks out
   * of it here. What hangs on it goes where the file has it, not round with it.
   */
  const twist = (a: number): Quat => {
    const s = spots.get(a);
    const none: Quat = [0, 0, 0, 1];
    if (plane || !s || robots[a] || !made[a]!.swap || !made[rootOf]!.swap)
      return none;
    if (partDef(s.part).box || !partDef(s.part).srfTarget) return none;
    const back = qmul(
      conj(partQ(s)),
      qmul(partQ(spot0), qmul(conj(facing(rootOf)), facing(a))),
    );
    const x = qRotate(back, [1, 0, 0]);
    if (qRotate(back, [0, 1, 0])[1] < 0.95) return none;
    const by = Math.atan2(-x[2], x[0]);
    return Math.abs(by) < 0.02 ? none : qAxisAngle([0, 1, 0], by);
  };
  const place = (c: number, group: number): Spot | null => {
    let id = made[c]!.id;
    const d = partDef(id);
    const an = anchor(c);
    const pa = an && spots.get(an.a);
    if (!an || !pa) return null;
    const pd = partDef(pa.part);
    const up = ks[an.a];
    const me = ks[c];
    const dy = me.pos[1] - up.pos[1];
    const key = `${an.a}:`;
    if (filed) {
      const np = an.surface
        ? null
        : pair(pd, d, an.pn, an.cn, dy, (nm) => used.has(key + nm));
      if (np) used.add(key + np[0]);
      return {
        ...asFiled(c, d, an.a, an.surface ? pa : undefined),
        part: id,
        group,
        at: an.a,
        node: np?.[0] ?? "surface",
        ...(np ? { by: np[1] } : {}),
      };
    }
    if (d.origin && pd.origin && !made[c]!.swap && !made[an.a]!.swap) {
      // both as they are in KSP: just where the file has it
      const at = onto(
        onto(
          onto(poseOf(pa), { p: pd.origin.at, q: pd.origin.turn }),
          back({ p: up.pos, q: up.q }),
        ),
        onto(
          { p: me.pos, q: me.q },
          back({ p: d.origin.at, q: d.origin.turn }),
        ),
      );
      const np = an.surface
        ? null
        : pair(pd, d, an.pn, an.cn, dy, (nm) => used.has(key + nm));
      if (np) used.add(key + np[0]);
      return {
        ...asPart(at),
        part: id,
        group,
        at: an.a,
        node: np?.[0] ?? "surface",
        ...(np ? { by: np[1] } : {}),
      };
    }
    if (an.surface && plane && shaped.has(c))
      return layShaped(c, an.a, pa, group);
    if (an.surface && plane && asWing(an.a)) {
      const own = role[c] && role[c].k !== "intake" ? role[c].k : undefined;
      const part = own ? pick(c, false) : id;
      const top = add(pa.pos, qRotate(partQ(pa), [0, pd.h / 2, 0]));
      const p = add(top, toCraft(sub(me.pos, up.pos)));
      if (own === "gear" || !own) {
        // A wheel stands under it. An engine's pod, a tank or anything else is under or over it, or beside a fin.
        const beside = pa.part.startsWith("tail.fin.");
        const k = beside ? 0 : 2;
        const n: Vec3 = [0, 0, 0];
        n[k] = own || p[k] >= top[k] ? 1 : -1;
        if (!own) {
          p[k] = top[k];
          const far = Math.abs(pa.pos[0]) + 0.9 * (pd.fin?.span ?? 2);
          if (!beside) p[0] = Math.max(-far, Math.min(far, p[0])); // no further than its tip
          const foot = top[1] - pd.h / 2;
          p[1] = foot + onChord(pd, p[0] - pa.pos[0], p[1] - foot);
        }
        return {
          ...asPart(poseOf(surfacePose(part, p, n))),
          part,
          group,
          at: an.a,
          node: "surface",
        };
      }
      // An elevon: level, out along the wing, no further than its tip. A winglet: upright there, up unless it hangs well below.
      const side = Math.sign(p[0]) || 1;
      const tip = pd.fin?.span ?? 2;
      p[0] = side * Math.min(Math.abs(p[0]), Math.abs(pa.pos[0]) + 0.9 * tip);
      return {
        ...asPart(
          poseOf(
            surfacePose(
              part,
              p,
              own === "winglet"
                ? [0, 0, p[2] - top[2] > 0.4 ? 1 : -1]
                : [side, 0, 0],
            ),
          ),
        ),
        part,
        group,
        at: an.a,
        node: "surface",
      };
    }
    if (
      an.surface &&
      (robots[c] || (me.stands && made[c]!.swap && d.bottom && !role[c]))
    ) {
      // (A plane's hull may stand turned end for end: by the ship's axes, as below.)
      const own = plane
        ? qmul(conj(partQ(pa)), F)
        : qmul(twist(an.a), conj(facing(an.a, an.pn)));
      const at = onWall(
        pd,
        qmul(own, facing(c)),
        qRotate(own, sub(me.pos, up.pos)),
      );
      // a port on its foot goes into the hull (a joint, none)
      const sink = me.stands ? portSink(d, pd.box ? 0 : pd.rBot) : 0;
      if (sink) at.p = sub(at.p, qRotate(at.q, [0, sink, 0]));
      return {
        ...asPart(onto(poseOf(pa), at)),
        part: id,
        group,
        at: an.a,
        node: "surface",
      };
    }
    if (plates(me.name, up.name))
      return {
        ...beside(poseOf(pa), pd.h, d.h, up, me),
        part: id,
        group,
        at: an.a,
        node: "surface",
      };
    // An engine KSP has on a side, but under the end: on our joint there that is nearest to it.
    const under = (): [string, string] | null => {
      if (!an.surface || plane || !d.engine || !d.top) return null;
      const l = qRotate(
        twist(an.a),
        qRotate(conj(facing(an.a, an.pn)), sub(me.pos, up.pos)),
      );
      if (l[1] >= 0 || Math.hypot(l[0], l[2]) > 0.8 * girth(pd, 0)) return null;
      const off = (x: { at: Vec3 }) =>
        Math.hypot(x.at[0] - l[0], x.at[2] - l[2]);
      const free = nodesOf(pd)
        .filter(([nm, x]) => x.dir[1] < -0.99 && !used.has(key + nm))
        .sort((x, y) => off(x[1]) - off(y[1]));
      return free.length ? [free[0][0], "top"] : null;
    };
    // Where ours has no point left for it, it goes on the side.
    const np = an.surface
      ? under()
      : pair(pd, d, an.pn, an.cn, dy, (nm) => used.has(key + nm));
    if (
      (an.surface && !np) ||
      (!np && d.srf && pd.srfTarget && !asWing(an.a))
    ) {
      // In the parent's own axes, as if it stood upright; then turned as it is here. A plane's hull may stand turned end for end, so its places are worked out in the ship's axes and then put in the parent's.
      const own = conj(partQ(pa));
      const turnedBy = twist(an.a);
      let local = qRotate(
        turnedBy,
        qRotate(conj(facing(an.a, an.pn)), sub(me.pos, up.pos)),
      );
      if (plane) {
        // from the middle of the parent: sideways and up as the file has it, along the hull as ours is stretched
        const o = toCraft(sub(me.pos, up.pos));
        const mid = add(pa.pos, qRotate(partQ(pa), [0, pd.h / 2, 0]));
        local = qRotate(
          own,
          role[c]
            ? [
                o[0],
                along(toCraft(sub(me.pos, ks[rootOf].pos))[1]) - mid[1],
                o[2],
              ]
            : o,
        );
      }
      const dy = local[1];
      const h = [local[0], local[2]];
      const r = pa.node === "surface" ? pd.srfR : girth(pd, pd.h / 2 + dy);
      if (plane && role[c] && role[c].k !== "intake") {
        // a wing, tail or wheel: level, upright or down as it nearly is
        const k = role[c].k;
        const o = toCraft(sub(me.pos, up.pos));
        const high = Math.abs(o[2]) > Math.abs(o[0]) && k !== "gear";
        const side = Math.sign(high ? o[2] : o[0]) || 1;
        const lim = (v: number) => Math.max(-0.8 * r, Math.min(0.8 * r, v));
        id = pick(c, high);
        made[c]!.id = id;
        const nC: Vec3 =
          k === "gear" ? [0, 0, 1] : high ? [0, 0, side] : [side, 0, 0];
        const atC: Vec3 =
          k === "gear"
            ? [lim(o[0]), dy, Math.sqrt(r * r - lim(o[0]) ** 2)]
            : high
              ? [lim(o[0]), dy, side * r]
              : [side * r, dy, lim(o[2])];
        // dy is in the parent's axes already; the rest of the place goes in them too
        const n = qRotate(own, nC);
        const at = qRotate(own, [atC[0], 0, atC[2]]);
        return {
          ...asPart(
            onto(
              poseOf(pa),
              poseOf(
                surfacePose(
                  id,
                  [at[0], Math.min(pd.h, Math.max(0, pd.h / 2 + dy)), at[2]],
                  n,
                ),
              ),
            ),
          ),
          part: id,
          group,
          at: an.a,
          node: "surface",
        };
      }
      // A fin on a round hull points out as the file has it turned (its span along its own x), not only by where it is.
      const out =
        !plane && d.fin && !pd.box
          ? qRotate(
              turnedBy,
              qRotate(conj(facing(an.a, an.pn)), qRotate(me.q, [1, 0, 0])),
            )
          : null;
      const way =
        out && Math.hypot(out[0], out[2]) > 0.5
          ? [out[0], out[2]].map(
              (v) => v * (out[0] * h[0] + out[2] * h[1] < 0 ? -1 : 1),
            )
          : h;
      const side = sideOf(pd, [way[0], way[1]], r);
      const s = surfacePose(
        id,
        [side.at[0], Math.min(pd.h, Math.max(0, pd.h / 2 + dy)), side.at[2]],
        side.n,
        pd,
        r,
      );
      return {
        ...asPart(onto(poseOf(pa), poseOf(s))),
        part: id,
        group,
        at: an.a,
        node: "surface",
      };
    }
    if (!np) return null;
    used.add(key + np[0]);
    const x = nodeOf(pd, np[0])!;
    const y = nodeOf(d, np[1])!;
    const h = hung(pa, x, y);
    const s: Spot = {
      pos: h.pos,
      rot: h.rot,
      part: id,
      group,
      at: an.a,
      node: np[0],
    };
    if (h.pitch) s.pitch = h.pitch;
    if (h.roll) s.roll = h.roll;
    s.by = np[1];
    const yaw =
      !h.pitch && !h.roll && !y.at[0] && !y.at[2]
        ? yawOf(qmul(conj(facing(an.a, np[0])), facing(c, np[1])))
        : null;
    if (yaw) s.rot += yaw;
    return s;
  };

  let loose = 0;
  // A plane lies on its belly in the file: here its nose is up. KSP mirrors left and right (x); ours do too for a plane, else across z (so the rest is turned a quarter).
  // A plane isn't turned: its pairs are left and right ('x'), and its first part, if it is ours, stands as the file has it.
  const d0 = partDef(made[rootOf]!.id);
  const o0 = !made[rootOf]!.swap && d0.origin;
  // A ship on wheels of ours isn't turned either: they roll along our +Z, which is where the file's front is.
  const level = plane || made.some((m) => !!m && !!partDef(m.id).tire);
  const mirrors = !level && ks.some((k) => k.mirror && k.sym.length);
  const face = qmul(
    qAxisAngle([0, 1, 0], mirrors ? Math.PI / 2 : 0),
    lying ? qAxisAngle([1, 0, 0], -Math.PI / 2) : [0, 0, 0, 1],
  );
  const first = o0
    ? asPart({ p: [0, 0, 0], q: qmul(qmul(face, ks[rootOf].q), conj(o0.turn)) })
    : plane
      ? asPart({ p: [0, 0, 0], q: qmul(F, ks[rootOf].q) })
      : level
        ? asPart({
            p: [0, 0, 0],
            q: qmul(turn ?? [0, 0, 0, 1], ks[rootOf].q),
          })
        : { rot: mirrors ? Math.PI / 2 : 0 };
  const spot0: Spot = {
    ...first,
    pos: [0, 0, 0],
    part: made[rootOf]!.id,
    group: 0,
    at: -1,
    node: "top",
  };
  // (A rocket held by clamps only carries its cars: it isn't stood on them.)
  filed =
    level &&
    !plane &&
    !ks.some((k) => /^launchClamp/i.test(k.name)) &&
    made.some((m, i) => {
      if (!m || !partDef(m.id).tire) return false;
      for (let j = i; j >= 0; j = parent[j])
        if (qRotate(ks[j].q, [0, 1, 0])[1] < 0.99) return true;
      return false;
    });
  // A plane's hull first (what stands in the stack), then what hangs on its side, which is put by where the hull came to be.
  const hull = new Set<number>();
  for (const c of order)
    if (c === rootOf || (parent[c] >= 0 && stack(c) && hull.has(parent[c])))
      hull.add(c);
  let stretched = false;
  if (plane) shapeAll();
  for (const c of plane
    ? [
        ...order.filter((c) => hull.has(c)),
        ...order.filter((c) => !hull.has(c)),
      ]
    : order) {
    if (!present(c)) continue;
    if (plane && !stretched && !hull.has(c)) {
      stretch();
      stretched = true;
    }
    let s: Spot | null;
    if (c === rootOf) s = spot0;
    else {
      s = place(c, 0);
      if (s) s.group = spots.get(s.at)!.group;
      else {
        const g = groups.push([]) - 1;
        // as the file has it, if it is: its own parts are put by it
        s = {
          ...(filed
            ? asFiled(c, partDef(made[c]!.id), -1, undefined, true)
            : { pos: [0, 0, 0] as Vec3, rot: 0 }),
          part: made[c]!.id,
          group: g,
          at: -1,
          node: "top",
        };
        firsts.set(g, c);
        asideOf.add(c);
        loose++;
      }
    }
    spots.set(c, s);
    groups[s.group].push(c);
  }

  // Action groups: Custom01 to Custom10 become buttons 1 to 10, where the part that stands in has the same thing to press.
  const acted: PartActs[] = ks.map((_, i) =>
    craftActs(
      blocks[i],
      present(i) ? partDef(made[i]!.id) : undefined,
      robots[i]?.act,
    ),
  );

  /**
   * The thrust limit an engine launches with: the file's, and where ours in the place of KSP's pushes more than KSP's would,
   * that much less again. A solid's is only held to the least one can be made for.
   */
  let eased = 0;
  const limitFor = (c: number, part: string) => {
    const e = partDef(part).engine;
    if (!e) return {};
    let limit = ks[c].limit;
    if (!e.throttleable && limit! < limitsNow(e).throttleMin!) eased++;
    const key = squash(ks[c].name);
    const theirs = made[c]!.swap && e.throttleable && stockPush(key);
    const ours = theirs && partDef(STOCK_PARTS.get(key)!).engine?.thrustVac;
    if (theirs && ours && theirs / ours < 0.995)
      limit = Math.round((limit ?? 1) * (theirs / ours) * 100) / 100;
    return limit === undefined ? {} : { limit: flownLimit({ part, limit }) };
  };
  const storeNotes: string[] = [];
  // The ship, and what could not be hung on it, set aside.
  const craft: Craft = {
    name: cleanText(nameIn(text), SHIP_LIMITS.name) || "KSP ship",
    parts: [],
  };
  const ids = new Map<number, number>();
  /** What each became, on the ship or beside it. */
  const put = new Map<number, CraftPart | LoosePart>();
  for (const c of groups[0]) {
    const s = spots.get(c)!;
    const by = s.by;
    const p: CraftPart = {
      id: craft.parts.length + 1,
      part: s.part,
      parent: s.at < 0 ? -1 : ids.get(s.at)!,
      node: s.node,
      pos: s.pos,
      rot: s.rot,
      stage: -1,
      sym: 0,
      ...limitFor(c, s.part),
      ...modeSet(blocks[c], partDef(s.part)),
    };
    if (by && by !== usualBy(s.node)) p.by = by;
    if (robots[c]) p.mod = robots[c].mod;
    else if (partDef(s.part).modules?.deploy && wheelFolded(blocks[c]))
      p.mod = { deploy: { open: false, at: 0 } };
    if (acted[c].acts.length) p.act = acted[c].acts;
    const held = withHose(
      ks[c].name,
      s.part,
      storedOf(blocks[c], s.part, mods, storeNotes),
    );
    if (held.length) p.inv = held;
    if (s.pitch) p.pitch = s.pitch;
    if (s.roll) p.roll = s.roll;
    ids.set(c, p.id);
    put.set(c, p);
    craft.parts.push(p);
  }
  if (craft.parts.length > SHIP_LIMITS.parts)
    throw new Error(`That ship has more than ${SHIP_LIMITS.parts} parts`);
  const reach = Math.max(
    1,
    ...craft.parts.map(
      (p) => Math.hypot(p.pos[0], p.pos[2]) + partDef(p.part).rBot,
    ),
  );
  // The biggest pieces, as many as a ship may have; the rest stay behind.
  let room = SHIP_LIMITS.parts;
  const pieces = groups
    .slice(1)
    .sort((a, b) => b.length - a.length)
    .filter((g) => (room -= g.length) >= 0);
  pieces.forEach((g, k) => {
    const at = new Map(g.map((c, i) => [c, i]));
    const parts: LoosePart[] = g.map((c) => {
      const s = spots.get(c)!;
      const by = s.by;
      const l: LoosePart = {
        part: s.part,
        rel: s.pos,
        rot: s.rot,
        pitch: s.pitch ?? 0,
        roll: s.roll ?? 0,
        parent: s.at < 0 ? -1 : at.get(s.at)!,
        node: s.node,
      };
      if (by && by !== usualBy(s.node)) l.by = by;
      if (robots[c]) l.mod = robots[c].mod;
      put.set(c, l);
      if (acted[c].acts.length) l.act = acted[c].acts; // beside the ship, not flown: not counted as come over
      return l;
    });
    (craft.loose ??= []).push({
      parts,
      pos: [
        reach + 3 * (k + 1),
        -Math.min(0, ...parts.map((l) => l.rel[1])),
        0,
      ],
    });
  });

  const fuelLines = layFuelLines(
    blocks,
    new Map(
      [...put].map(([c, p]) => {
        const at = spots.get(c)!.at;
        return [
          numberOf(ks[c].token),
          {
            p,
            b: blocks[c],
            name: ks[c].name,
            ...(at >= 0 ? { up: numberOf(ks[at].token) } : {}),
          },
        ];
      }),
    ),
  );

  // Staging: KSP counts down (the highest number goes first), ours counts up. Parts that ours doesn't stage stay out.
  const nums1 = [
    ...new Set(
      groups[0]
        .filter(
          (c) => stageable(partDef(spots.get(c)!.part)) && ks[c].istg >= 0,
        )
        .map((c) => ks[c].istg),
    ),
  ].sort((a, b) => b - a);
  for (const c of groups[0]) {
    const p = craft.parts[ids.get(c)! - 1];
    if (stageable(partDef(p.part)) && ks[c].istg >= 0)
      p.stage = nums1.indexOf(ks[c].istg);
  }
  if (!craft.parts.some((p) => p.stage >= 0 && partDef(p.part).engine))
    autoStage(craft);

  // Symmetry: the partners a part lists, kept for copies of the same part that all hang on the ship.
  const comp = new Map<number, number[]>();
  const seen = new Set<number>();
  for (const c of groups[0]) {
    if (seen.has(c)) continue;
    const g = [c];
    const todo = [c];
    seen.add(c);
    for (const t of todo) {
      for (const j of ks[t].sym.map(ref)) {
        if (j >= 0 && j < n && !seen.has(j) && ids.has(j)) {
          seen.add(j);
          g.push(j);
          todo.push(j);
        }
      }
    }
    comp.set(c, g);
  }
  let sym = 0;
  for (const g of comp.values()) {
    if (
      g.length < 2 ||
      g.some((c) => spots.get(c)!.part !== spots.get(g[0])!.part)
    )
      continue;
    sym++;
    for (const c of g) craft.parts[ids.get(c)! - 1].sym = sym;
    if (g.length === 2 && spots.get(g[0])!.node === "surface") {
      if (!ks[g[0]].mirror) continue;
      // A plane's pair is left and right, when it stands so; else the old way, belly and back.
      const [a, b] = g.map((c) => spots.get(c)!.pos);
      const left =
        level &&
        Math.abs(a[0] + b[0]) < 0.05 + 0.1 * Math.abs(a[0] - b[0]) &&
        Math.abs(a[1] - b[1]) < 0.3 &&
        Math.abs(a[2] - b[2]) < 0.3;
      if (!level || left)
        for (const c of g)
          craft.parts[ids.get(c)! - 1].mirror = level ? "x" : true;
    }
  }

  // A fuselage of KSP's with an intake built in: a tank here, with a pair of intakes on its sides.
  for (const c of groups[0]) {
    if (plane && INTAKE_BODIES.has(squash(ks[c].name))) {
      const sp = spots.get(c)!;
      const d = partDef(sp.part);
      const id = ids.get(c)!;
      const g = ++sym;
      for (const side of [1, -1]) {
        craft.parts.push({
          id: craft.parts.length + 1,
          part: "intake.side",
          parent: id,
          node: "surface",
          ...asPart(
            onto(
              poseOf(sp),
              poseOf(
                surfacePose(
                  "intake.side",
                  [side * d.rBot, d.h / 2, 0],
                  [side, 0, 0],
                ),
              ),
            ),
          ),
          stage: -1,
          sym: g,
          mirror: "x",
        });
      }
    }
  }

  // A jet of KSP's that is its own intake: ours has one on its front.
  for (const c of groups[0]) {
    const sp = spots.get(c)!;
    if (
      !made[c]!.swap ||
      !partDef(sp.part).engine?.air ||
      groups[0].some((j) => spots.get(j)!.at === c) ||
      !kids(blocks[c], "MODULE").some(
        (m) => val(m, "name") === "ModuleResourceIntake",
      )
    )
      continue;
    craft.parts.push({
      id: craft.parts.length + 1,
      part: "intake.nose.S",
      parent: ids.get(c)!,
      node: "top",
      ...asPart(
        onto(poseOf(sp), { p: [0, partDef(sp.part).h, 0], q: [0, 0, 0, 1] }),
      ),
      stage: -1,
      sym: 0,
    });
  }

  // KSP's planes have their lift behind their mass, but our parts weigh otherwise, so the lift may come to stand ahead of it, or so
  // far behind that the tail can't lift the nose: slide the main wings, with all that hangs on them, till it is a little behind (as
  // planeFacts reckons). Theirs is a share of the lift: they go that much further. Then a root that came to where the hull is
  // narrower or wider is on its side again.
  if (plane) {
    const kids = new Map<number, CraftPart[]>();
    for (const p of craft.parts)
      kids.set(p.parent, [...(kids.get(p.parent) ?? []), p]);
    const finOf = (p?: CraftPart) => (p ? partDef(p.part).fin : undefined);
    const roots = craft.parts.filter(
      (p) =>
        finOf(p) &&
        !p.part.startsWith("fin.") &&
        !finOf(craft.parts[p.parent - 1]),
    );
    const level = roots.filter((p) => {
      const n = qRotate(partQ(p), [0, 0, 1]);
      return Math.abs(n[2]) > Math.abs(n[0]);
    });
    const most = Math.max(0, ...level.map((p) => finOf(p)!.area));
    const main = level.filter((p) => finOf(p)!.area >= 0.5 * most);
    const moved = new Set<CraftPart>();
    for (const todo = [...main]; todo.length;) {
      const x = todo.pop()!;
      if (!moved.has(x)) todo.push(...(kids.get(x.id) ?? []));
      moved.add(x);
    }
    const sum = (ps: Iterable<CraftPart>) =>
      [...ps].reduce((a, p) => a + (finOf(p)?.area ?? 0), 0);
    const share = sum(moved) / (sum(craft.parts) || 1);
    // (a tenth of their mean chord behind, and no more than a fifth of it further)
    const chord =
      main.reduce((a, p) => a + finOf(p)!.area ** 2 / finOf(p)!.span, 0) /
      (sum(main) || 1);
    const aim = Math.max(0.3, 0.1 * chord);
    for (let k = 0; k < 4 && main.length; k++) {
      let move: number;
      try {
        const facts = planeFacts(compile(craft));
        if (!facts) break;
        move = facts.lift[1] - Math.min(facts.full[1], facts.dry[1]) + aim;
      } catch {
        break;
      }
      if (move < 0.05 && move > -0.05) break;
      const step = Math.max(-3, Math.min(3, move / Math.max(0.3, share)));
      for (const p of moved) p.pos = [p.pos[0], p.pos[1] - step, p.pos[2]];
    }
    for (const p of craft.parts) {
      const par = craft.parts[p.parent - 1];
      if (!isPlanId(p.part) || !par || partDef(par.part).fin) continue;
      const d = partDef(p.part);
      const q = partQ(p);
      const u = qRotate(q, [1, 0, 0]);
      const mid = add(
        sub(p.pos, scale(u, d.srfR)),
        qRotate(q, [0, d.h / 2, 0]),
      );
      const t = toSide(
        mid,
        u,
        { p: par.pos, q: partQ(par) },
        partDef(par.part),
      );
      if (t === null || Math.abs(t) < 0.005 || Math.abs(t) > 1.5) continue;
      for (const todo = [p]; todo.length;) {
        const x = todo.pop()!;
        x.pos = add(x.pos, scale(u, t));
        todo.push(...(kids.get(x.id) ?? []));
      }
    }
  }

  // A plane's mass isn't KSP's (ours are lighter or heavier in other places), so its wheels may be where it sits on its tail or nips its nose: move them till it stands (as planeFacts reckons).
  if (plane) {
    for (let k = 0; k < 6; k++) {
      let move = 0;
      let mains = true;
      try {
        const c = compile(craft);
        const facts = planeFacts(c);
        const W = wheelsOf(c.parts);
        if (!facts || !W) break;
        const at = W.list.map((w) => dot(w.hub, W.fwd));
        const back = Math.min(...at);
        const front = Math.max(...at);
        const low = Math.min(
          ...W.list.map((w) => dot(w.hub, W.up) - w.tire.radius),
        );
        const y = [facts.full, facts.dry].map((m) => dot(m, W.fwd));
        const room = 0.12 * (dot(facts.full, W.up) - low) + 0.15;
        if (Math.min(...y) < back + room) move = back + room - Math.min(...y);
        else if (Math.max(...y) > front - room) {
          move = Math.max(...y) - (front - room);
          mains = false;
        }
      } catch {
        break;
      }
      if (move < 0.02) break;
      for (const p of craft.parts) {
        if (p.part.startsWith(mains ? "gear.main." : "gear.nose.")) {
          p.pos = [p.pos[0], p.pos[1] + (mains ? -move : move), p.pos[2]];
        }
      }
    }
  }

  // What hangs on a side, on our hulls' skin (ours aren't KSP's shape), before the struts are put by where it came to be.
  seatSides(craft);

  // KSP's struts: ours, its foot where the near end comes to be on ours, reaching the way and as far as the file has it, to the face of the part it reached (struts.ts).
  const partOf = (j: number) => {
    const id = ids.get(fold.has(j) ? topWing(j) : j);
    return id === undefined ? null : craft.parts[id - 1];
  };
  /** The file's turn, at part i, to ours. */
  const turnAt = (i: number, cp: CraftPart, v: Vec3) =>
    plane ? toCraft(v) : qRotate(partQ(cp), qRotate(conj(facing(i)), v));
  /** The point on our part's face straight in or out from P, at its height on the part; on a wing, P itself. */
  const onFace = (cp: CraftPart, P: Vec3): Vec3 => {
    const d = partDef(cp.part);
    if (d.fin) return P;
    const l = qRotate(conj(partQ(cp)), sub(P, cp.pos));
    const y = Math.min(d.h, Math.max(0, l[1]));
    const s = sideOf(d, [l[0], l[2]], girth(d, y));
    return onto(poseOf(cp), { p: [s.at[0], y, s.at[2]], q: [0, 0, 0, 1] }).p;
  };
  const ties = filedStruts(blocks, ks, srfOf);
  let untied = ties.lost;
  for (const t of ties.struts) {
    const pa = partOf(t.at);
    const pb = partOf(t.to);
    if (!pa || !pb || craft.parts.length >= SHIP_LIMITS.parts) {
      untied++;
      continue;
    }
    const i = fold.has(t.at) ? topWing(t.at) : t.at;
    const mid = add(pa.pos, qRotate(partQ(pa), [0, partDef(pa.part).h / 2, 0]));
    const a = onFace(pa, add(mid, turnAt(i, pa, sub(t.near, ks[i].pos))));
    const b = onFace(pb, add(a, turnAt(i, pa, sub(t.far, t.near))));
    // (Far longer than in the file: ours stand otherwise, and it would cross the ship.)
    const s = strutFrom(a, b, len(sub(t.far, t.near)));
    if (!s) {
      untied++;
      continue;
    }
    craft.parts.push({
      id: craft.parts.length + 1,
      parent: pa.id,
      node: "surface",
      stage: -1,
      sym: 0,
      ...s,
    });
  }

  if (filed) {
    settle(craft);
    seatSides(craft, true);
  }

  let stands = false;
  try {
    const k = compile(craft);
    stands = [...k.bottom, ...k.top].every(isFinite);
  } catch {
    // It doesn't stand.
  }
  if (!stands) throw new Error("That ship can't be built here");

  // What to tell the player.
  const tally = (list: string[]) => {
    const m = new Map<string, number>();
    for (const s of list) m.set(s, (m.get(s) ?? 0) + 1);
    return [...m].map(([s, c]) => (c > 1 ? `${s} ×${c}` : s));
  };
  const swappedLines = tally(
    ks.flatMap((k, i) =>
      made[i]?.swap && !fold.has(i) && !stood.has(i)
        ? [`${k.name} → ${partDef(made[i].id).name}`]
        : [],
    ),
  );
  const foldedLines = tally(
    ks.flatMap((k, i) => (fold.has(i) ? [k.name] : [])),
  );
  const idle = (i: number) =>
    !made[i] &&
    (NOT_NEEDED.has(squash(ks[i].name)) || isStrut(squash(ks[i].name)));
  const gone = (i: number) => (!made[i] || stood.has(i)) && !idle(i);
  const missingLines = tally(ks.flatMap((k, i) => (gone(i) ? [k.name] : [])));
  const idleLines = tally(
    ks.flatMap((k, i) => (idle(i) && !isStrut(squash(k.name)) ? [k.name] : [])),
  );
  const lines = [
    ...swappedLines.map((s) => `Swapped: ${s}`),
    ...foldedLines.map((s) => `Folded into its wing: ${s}`),
    ...missingLines.map((s) => `Missing: ${s} (a stand-in in its place)`),
    ...tally(shapeNotes),
    ...jointLines(robots),
    ...seatLines(
      ks.map((k, i) => ({
        name: k.name,
        id: made[i]?.swap ? made[i].id : undefined,
      })),
    ),
    ...idleLines.map((s) => `Left out, ships here do without: ${s}`),
    ...fuelLines,
    ...(untied
      ? [
          `Strut left out: ${untied} (a part it joins isn't on the ship, or ours stand too far apart for it)`,
        ]
      : []),
    ...(loose
      ? [
          `Set aside beside the ship: ${loose} (they hung on a part that is missing)`,
        ]
      : []),
    ...actsLine(acted, craft.parts),
    ...storeNotes.map((t) => `Locker, ${t}`),
    ...(eased
      ? [`Solid motors kept at half thrust, the least here: ${eased}`]
      : []),
  ];
  // On wheels: turned again, once, so that it stands on them and they roll ahead. (Not one built upright on engines that push it
  // up, as a shuttle is: its wheels are for coming home.)
  const lifts =
    !lying &&
    groups[0].some(
      (c) =>
        partDef(made[c]!.id).engine && qRotate(ks[c].q, [0, 1, 0])[1] > 0.9,
    );
  const t = level && !plane && !turn && !lifts ? onWheels(craft) : null;
  if (t) return fromCraftFile(text, t);
  const sw = made.filter((m, i) => m?.swap && !stood.has(i)).length;
  craft.told = true;
  matchTanks(craft); // our tanks hold what the engines burn
  const short = plane ? undefined : shortOfOrbit(craft);
  if (short) lines.unshift(short);
  return {
    craft,
    total: n,
    kept: made.filter((m) => m && !m.swap).length,
    swapped: sw,
    missing: ks.filter((_, i) => gone(i)).length,
    aside: loose,
    gone: [...new Set(ks.flatMap((k, i) => (gone(i) ? [k.name] : [])))],
    lines,
    from: ks.map((_, c) => ids.get(c)),
  };
}

/** m/s from the pad to low orbit; and what a ship made in KSP for this much comes to about. */
const orbitHere = () => 100 * Math.round(toOrbit(TELLUS) / 100);
const madeFor = () => 10 * Math.round(orbitHere() / 11.38);
/** Says so of a ship that lifts off and can't reach orbit. */
function shortOfOrbit(craft: Craft): string | undefined {
  const c = compile(craft);
  const ps = built(c);
  if (!((ps.find((p) => p.F > 0)?.twrSL ?? 0) > 1)) return undefined;
  const dv = ps.reduce((a, p) => a + p.dv, 0);
  if (dv >= orbitHere()) return undefined;
  const say = (x: number) => x.toLocaleString("en");
  return `Short of orbit: ${say(Math.round(dv / 10) * 10)} m/s here, where orbit takes ${say(orbitHere())}. In KSP, make it for ${say(madeFor())} m/s or more.`;
}

/** A point in an attN line: x|y|z, the first after the name of who is there. */
const AT =
  /_(-?[\d.]+(?:e[-+]?\d+)?)\|(-?[\d.]+(?:e[-+]?\d+)?)\|(-?[\d.]+(?:e[-+]?\d+)?)/i;
/**
 * A plain stand-in for a part of KSP's we have nothing for, to stand where it was: as long and as wide as the places the parts
 * beside it fix to (its own points, and what hangs on its side; else halfway to what it is stacked with), at least a little,
 * light and holding nothing. hung, joined: where those parts are, as ks has them.
 */
function standFor(b: CfgNode, k: K, hung: Vec3[], joined: Vec3[]): string {
  const back = conj(k.q);
  const own = (v: Vec3) => qRotate(back, sub(v, k.pos));
  const points = vals(b, "attN").flatMap((a): Vec3[] => {
    const m = AT.exec(a);
    return m ? [[-Number(m[1]) * FIT, +m[2] * FIT, +m[3] * FIT]] : [];
  });
  if (!points.length)
    points.push(...joined.map((v) => own(v).map((x) => x / 2) as Vec3));
  points.push(...hung.map(own));
  const most = (k: number) =>
    Math.min(20, Math.max(0.15, ...points.map((p) => Math.abs(p[k]))));
  const box: [number, number] = [most(0), most(2)];
  const r = Math.min(
    20,
    Math.max(0.3, ...points.map((p) => Math.hypot(p[0], p[2]))),
  );
  const h = Math.min(
    40,
    Math.max(0.3, ...points.map((p) => 2 * Math.abs(p[1]))),
  );
  const s = checkStand({
    kind: "part",
    h,
    rTop: r,
    rBot: r,
    // (on a side it is a box: its back half its width out from where it is fixed)
    srfR: box[0],
    mass: 10,
    top: true,
    bottom: true,
    srf: true,
    srfTarget: true,
    box,
    of: k.name.replace(/[^\w.-]/g, "_").slice(0, 40) || "part",
  });
  return standId(s!);
}
/**
 * A rover stood as the file has it, but our wheels and masses aren't KSP's: its wheels, all alike, go down (no further
 * than their mounts stay on their faces) until nothing else reaches the ground first, and along until its weight is between them.
 */
function settle(craft: Craft) {
  const c = compile(craft);
  const W = wheelsOf(c.parts);
  if (!W || W.up[1] < 0.9 || Math.abs(W.fwd[2]) < 0.9) return;
  const low = Math.min(...W.list.map((w) => w.hub[1] - w.tire.radius));
  let under = Infinity;
  /** The box round each part but the wheels. */
  const boxes: { id: number; lo: Vec3; hi: Vec3 }[] = [];
  for (const [i, p] of c.parts.entries()) {
    const d = partDef(p.def);
    const top = orient(p, [0, d.h, 0]);
    const mid = add(p.pos, orient(p, [0, d.h / 2, 0]));
    if (d.tire) continue;
    const along = orient(p, [0, 1, 0]);
    const r = Math.max(d.rTop, d.rBot);
    // a flat-sided one as wide and deep as its box, a round one as its radius
    const bx = d.box && orient(p, [d.box[0], 0, 0]);
    const bz = d.box && orient(p, [0, 0, d.box[1]]);
    const half = along.map(
      (u, k) =>
        Math.abs(top[k]) / 2 +
        (bx && bz
          ? Math.abs(bx[k]) + Math.abs(bz[k])
          : r * Math.sqrt(Math.max(0, 1 - u * u))),
    );
    boxes.push({
      id: craft.parts[i].id,
      lo: mid.map((v, k) => v - half[k]) as Vec3,
      hi: mid.map((v, k) => v + half[k]) as Vec3,
    });
    under = Math.min(under, boxes[boxes.length - 1].lo[1]);
  }
  const com = massProps(lumpsOf(c, asBuilt(c))).com[2];
  const drop = Math.max(0, low + 0.1 - under);
  const at = W.list.map((w) => w.hub[2]);
  const back = Math.min(...at);
  const front = Math.max(...at);
  const room = Math.min(0.3, (front - back) / 4);
  const want = Math.min(0, com - back - room) + Math.max(0, com - front + room);
  // A wheel goes no further than the lowest of the part it is on reaches: below it, its mount would hang in the air (it is
  // then seated on that part's skin, seatSides).
  const reach = c.parts.flatMap((p, i) => {
    const d = partDef(p.def);
    if (!d.tire) return [];
    const at = add(p.pos, orient(p, [0, mountY(d), 0]));
    const faces = boxes.filter((b) => b.id === craft.parts[i].parent);
    return [at[1] - Math.min(at[1], ...faces.map((b) => b.lo[1]))];
  });
  const down = Math.min(drop, ...reach);
  // Along, no further than every mount stays beside the part it is on.
  let fore = Infinity;
  let aft = -Infinity;
  c.parts.forEach((p, i) => {
    const d = partDef(p.def);
    const on = boxes.find((b) => b.id === craft.parts[i].parent);
    if (!d.tire || !on) return;
    const z = add(p.pos, orient(p, [0, mountY(d), 0]))[2];
    fore = Math.min(fore, Math.max(0, on.hi[2] - z));
    aft = Math.max(aft, Math.min(0, on.lo[2] - z));
  });
  const move = Math.max(aft, Math.min(fore, want));
  for (const p of craft.parts)
    if (partDef(p.part).tire)
      p.pos = [p.pos[0], p.pos[1] - down, p.pos[2] + move];
}

const DECOUPLER = /^Module(Anchored)?Decouple(r)?$/;
/** A decoupler its builder took out of the stages: it lets go by hand only. */
const unstaged = (b: CfgNode) => {
  const own = kids(b, "MODULE").filter((m) =>
    DECOUPLER.test(val(m, "name") ?? ""),
  );
  return (
    own.length > 0 &&
    own.every((m) => /^false$/i.test(val(m, "stagingEnabled") ?? ""))
  );
};
/** How full of LiquidFuel the file has a part, 0..1; 0 for one that holds none. */
function fueled(b: CfgNode): number {
  const f = kids(b, "RESOURCE").find((x) => val(x, "name") === "LiquidFuel");
  const share = f ? +val(f, "amount")! / +val(f, "maxAmount")! : 0;
  return Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0;
}

/** The shape KSP's own variants were left on, as a .craft keeps it. */
function variantIn(b: CfgNode): string | undefined {
  const m = kids(b, "MODULE").find(
    (x) => val(x, "name") === "ModulePartVariants",
  );
  return (m && val(m, "selectedVariant")) || undefined;
}

/** The nearest of ±X, ±Y, ±Z to v. */
const axisOf = (v: Vec3): Vec3 => {
  const k = [0, 1, 2].reduce((a, b) =>
    Math.abs(v[b]) > Math.abs(v[a]) ? b : a,
  );
  const a: Vec3 = [0, 0, 0];
  a[k] = Math.sign(v[k]) || 1;
  return a;
};
/** The axis most of vs are nearest, by count (a tie goes to the first). */
function most(vs: Vec3[]): Vec3 | undefined {
  const n = new Map<string, { a: Vec3; n: number }>();
  for (const v of vs) {
    const a = axisOf(v);
    const e = n.get(String(a)) ?? { a, n: 0 };
    e.n++;
    n.set(String(a), e);
  }
  return [...n.values()].sort((x, y) => y.n - x.n)[0]?.a;
}
/**
 * How a ship on wheels is to be turned to stand on them, as it came out standing as the file has it: the way most of its
 * wheels' suspensions go becomes up, and the way most of them roll (across that) ahead, our +Z, where our wheels roll. By the
 * wheels' own axes, not where they are. None if it stands so already.
 */
function onWheels(craft: Craft): Quat | null {
  const ws = compile(craft).parts.flatMap((p) => {
    const t = partDef(p.def).tire;
    return t
      ? [{ up: orient(p, t.up ?? [0, 1, 0]), roll: orient(p, [0, 0, 1]) }]
      : [];
  });
  const U = most(ws.map((w) => w.up));
  const R =
    U &&
    most(
      ws.map((w) => w.roll).filter((r) => Math.abs(dot(axisOf(r), U)) < 0.5),
    );
  if (!U || !R || (U[1] === 1 && R[2] === 1)) return null;
  return conj(qFromBasis(cross(U, R), U, R));
}

/** A KSP wheel that folds was saved folded. */
function wheelFolded(b: CfgNode): boolean {
  const m = kids(b, "MODULE").find(
    (x) => val(x, "name") === "ModuleWheelDeployment",
  );
  return !!m && /retract/i.test(val(m, "stateString") ?? "");
}

/** An engine plate of ours set to as many engines as KSP's has fixed to it: its points are N<count>_<which>. */
function withEngines(id: string | undefined, key: string, b: CfgNode) {
  if (!id || !key.startsWith("engineplate")) return id;
  const used = vals(b, "attN")
    .map((a) => /^N(\d+)_\d+,(?!Null_)/.exec(a)?.[1])
    .filter((k): k is string => !!k);
  const n = Math.min(8, Math.max(0, ...used.map(Number)));
  return n ? `${id}@count=x${n}` : id;
}
