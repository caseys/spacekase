import { BODIES, bodyPos, orbitAt, WORLDS, type Body } from "../sim/bodies";
import type { Snapshot } from "../sim/protocol";
import { goesRound, type Patch } from "../sim/predict";
import { timeToAnomaly, upOf } from "../sim/kepler";
import { add, cross, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import {
  patchLine,
  type MapNow,
  type MapView,
  type Spot,
} from "../render/cockpitMap";
import { dotOf } from "../render/worldColors";
import { deckAt } from "../render/pads";
import { atWorld } from "../sim/axis";
import { surfaceHeight } from "../terrain/height";
import { sites } from "../terrain/sites";
import { fmtDist } from "../ui/hud";
import {
  caCur,
  caPlan,
  live,
  patches,
  queue,
  setPickedId,
  target,
  targetShip,
  type ManeuverNode,
} from "./ctx";
import { refused } from "./simLink";
import { storyMarks } from "./ownShips";
import { autoHidden } from "./othersView";
import { SPOT_COLOR } from "./ground";
import type { GroundSpot } from "../world/store";

/** What the chart asks of main.ts. */
interface ChartHooks {
  /** The time shown, and where the ship is round its world. */
  at(): { t: number; r: Vec3 };
  shipWorld(id: string, t: number): { body: number; r: Vec3 } | null;
  shipPath(id: string, t: number): Patch[] | null;
  shipName(id: string): string | null;
  impactPoint(ps: Patch[]): { p: Patch; at: Vec3 } | null;
  next(): { act: string; name: string } | null;
  preset(act: string): void;
  burnName(n: ManeuverNode): string;
  /** Δv still to burn. */
  left(): Vec3 | null;
  /** Whose launch site it is. */
  agency(site: string): { color: string } | null;
  removeNode(n: ManeuverNode): void;
  toggleTarget(body: number): void;
  /** The path that the burns planned lead to, from which a new one can be put there, and putting it. */
  tail(): { ps: Patch[]; tMin: number };
  addNode(t: number): void;
  /** The PLAN page, beside the map. */
  open(): void;
  aimAt(ship: string | null): void;
}
/** How high the ground is at each place marked: worked out once, since there may be many. */
const highs = new WeakMap<GroundSpot, number>();
/** Each body's way round its parent, from the parent's middle: the same each time. */
const rounds = new Map<number, Vec3[]>();
export function roundOf(b: Body): Vec3[] {
  let pts = rounds.get(b.id);
  if (!pts)
    rounds.set(
      b.id,
      (pts = Array.from(
        { length: 73 },
        (_, i) => orbitAt(b, (i / 72) * 2 * Math.PI).r,
      )),
    );
  return pts;
}
/** The worlds the MAP page can be about: the ship's, those its paths come to, and the target's with what that goes round. */
function viewsOf(h: ChartHooks, s: Snapshot, t: number): number[] {
  const aim =
    target ?? (targetShip === null ? null : h.shipWorld(targetShip, t)?.body);
  const up = aim == null ? null : BODIES[aim].parent;
  return [
    ...new Set([
      s.body,
      ...[patches, ...queue.map((n) => n.path)].flat().map((p) => p.body),
      ...(aim == null ? [] : [aim]),
      ...(up === null ? [] : [up]),
    ]),
  ];
}
/** How wide the view of a world the ship isn't at begins: the pass by it, or its moons, or the world itself. */
function spanOf(b: Body, pass: Patch | undefined) {
  const moons = WORLDS.flatMap((m) =>
    m.parent === b.id && m.orbit ? [m.orbit.a * 1.15] : [],
  );
  const wide = pass
    ? Math.max(b.radius, pass.el.periapsis) * 3
    : Math.max(b.radius * 6, ...moons);
  return Math.min(wide, b.soi);
}
/** When the ship is at that place of its path, at `from` or after it if it comes round again (else it may be before). */
export function timeOn(p: Patch, at: Vec3, from: number) {
  const nu = Math.atan2(dot(at, p.el.Q), dot(at, p.el.P));
  const t = p.t0 + timeToAnomaly(p.r0, p.v0, BODIES[p.body].mu, nu);
  if (t >= from || !goesRound(p)) return t;
  return t + Math.ceil((from - t) / p.el.period) * p.el.period;
}
/** Burns put on the path by a press on it: the stretches round the world shown. */
function pathsHere(h: ChartHooks, body: number): MapNow["ways"] {
  const { ps, tMin } = h.tail();
  return ps
    .filter((p) => p.body === body)
    .map((p) => ({
      pts: patchLine(p),
      put: (v) => {
        const t = timeOn(p, v, tMin);
        if (t < tMin || refused()) return;
        h.addNode(t);
        h.open();
      },
    }));
}
/** For its MAP page: from above the ship's orbit, or above its system when that is in sight. zoom: 1.7 times wider for each step. about: from above that world instead. view: the headset's own map, instead. */
export function chartNow(
  h: ChartHooks,
  s: Snapshot,
  zoom: number,
  view?: MapView,
  about?: number,
): MapNow {
  const t = view ? h.at().t : s.t;
  const r = view ? h.at().r : s.r;
  const p = patches[0]?.body === s.body && !s.ground ? patches[0] : null;
  const B = BODIES[s.body];
  const rm = len(s.r);
  const round =
    p && p.el.e < 1 && p.el.apoapsis < B.soi
      ? p.el.apoapsis
      : Math.min(B.soi, rm * 1.5);
  // (room for the orbits planned too)
  const planned = view
    ? []
    : queue
        .flatMap((n) => n.path.slice(0, 1))
        .filter((q) => q.body === B.id && q.el.e < 1)
        .map((q) => Math.min(q.el.apoapsis, B.soi));
  let span =
    Math.max(Math.max(round, ...planned) * 1.15, B.radius * 1.35) * 1.7 ** zoom;
  let C = B;
  const views = view ? [] : viewsOf(h, s, t);
  const other = about !== s.body && views.includes(about ?? -1);
  const passes = [...patches, ...queue.flatMap((n) => n.path)];
  if (view) {
    C = BODIES[view.body];
    ({ span } = view);
  } else if (other) {
    C = BODIES[about!];
    span =
      spanOf(
        C,
        passes.find((q) => q.body === C.id),
      ) *
      1.7 ** zoom;
  }
  const shown = C.id;
  // Out of one body's reach, its own way round the next is the first thing to see.
  while (!view && C.parent !== null && C.orbit && span > 1.2 * C.soi) {
    span =
      C.orbit.a *
      1.15 *
      1.7 ** Math.floor(Math.log(span / (1.2 * C.soi)) / Math.log(1.7));
    C = BODIES[C.parent];
  }
  const most =
    C.parent === null
      ? 1.1 *
        Math.max(
          ...WORLDS.map((b) => (b.parent === C.id && b.orbit ? b.orbit.a : 0)),
          C.radius * 2,
        )
      : Infinity;
  const widest = span >= most;
  if (!view) span = Math.min(span, most);
  const up = p && C === B ? upOf(p.el) : ([0, 1, 0] as Vec3);
  const n = up[1] < 0 ? scale(up, -1) : up;
  const u = sub([1, 0, 0], scale(n, n[0]));
  const x = norm(len(u) > 0.1 ? u : sub([0, 0, 1], scale(n, n[2])));
  const y = cross(n, x);
  const mid = bodyPos(C, t);
  const off = (b: number, at = t) =>
    sub(bodyPos(BODIES[b], at), at === t ? mid : bodyPos(C, at));
  const spots: Spot[] = [];
  const lines: MapNow["lines"] = [];
  const dots = view ? 180 : 72;
  /** The headset has room to say how high. */
  const high = (name: string, r: number) =>
    view ? `${name} ${fmtDist(r - C.radius)}` : name;
  for (const b of WORLDS) {
    if (b.parent !== C.id || !b.orbit) continue;
    const aimed = b.id === target;
    lines.push({ pts: roundOf(b), kind: aimed ? "aimed" : "orbit" });
    spots.push({
      id: b.id === s.body ? undefined : `body${b.id}`,
      body: b.id,
      name: b.name,
      at: off(b.id),
      kind: "body",
      radius: b.radius,
      color: dotOf(b),
      aimed,
    });
  }
  for (const [id, i] of live.idle) {
    if (!i.craft || autoHidden(i.v)) continue;
    const w = h.shipWorld(id, t);
    if (w && (w.body === C.id || id === targetShip)) {
      spots.push({
        id: `ship${id}`,
        name: i.v.name,
        at: sub(w.r, mid),
        kind: "ship",
        color: "",
        aimed: id === targetShip,
        ...(i.v.auto && { auto: true }),
      });
      if (i.v.auto && id !== targetShip) {
        const way = i.track?.patches.reduce((b, x) => (t >= x.t0 ? x : b));
        if (way?.body === C.id)
          lines.push({ pts: patchLine(way, dots), kind: "auto" });
      }
    }
  }
  if (view)
    for (const m of storyMarks(t))
      if (m.body === C.id)
        spots.push({
          id: `story:${m.id}`,
          name: m.name,
          at: sub(m.at, mid),
          kind: "site",
          color: "#ffc46b",
        });
  if (view)
    for (const s of sites()) {
      if (s.body !== C.id) continue;
      const whose = h.agency(s.id);
      const own = whose === live.world.agency;
      spots.splice(own ? 0 : spots.length, 0, {
        id: `shipsite:${s.id}`,
        name: s.name,
        at: sub(deckAt(s, t), mid),
        kind: "site",
        color: whose?.color ?? "",
        aimed: targetShip === `site:${s.id}`,
      });
    }
  if (view)
    for (const x of live.world.spots ?? []) {
      if (x.body !== C.id) continue;
      let high = highs.get(x);
      if (high === undefined)
        highs.set(x, (high = surfaceHeight(C.id, x.at, C.radius)));
      spots.push({
        id: `shipspot:${x.id}`,
        name: x.name,
        at: atWorld(C, t, scale(x.at, C.radius + high)),
        kind: "site",
        color: SPOT_COLOR,
        aimed: targetShip === `spot:${x.id}`,
      });
    }
  if (targetShip !== null) {
    const w = h.shipWorld(targetShip, t);
    const path = h.shipPath(targetShip, t)?.[0];
    const id = `ship${targetShip}`;
    if (w && !spots.some((s) => s.id === id)) {
      spots.push({
        id: `ship${targetShip}`,
        name: h.shipName(targetShip) ?? "",
        at: sub(w.r, mid),
        kind: "ship",
        color: "",
        aimed: true,
      });
    }
    if (path)
      lines.push({
        pts: patchLine(path, dots).map((v) => add(v, off(path.body))),
        kind: "aimed",
      });
  }
  const along = (ps: Patch[], kind: "way" | "plan") => {
    for (const q of ps) {
      const o = off(q.body, q.body === s.body ? t : q.t0);
      lines.push({ pts: patchLine(q, dots).map((v) => add(v, o)), kind });
    }
  };
  if (p) along(patches, "way");
  for (const b of queue) {
    along(b.path, "plan");
    if (b.pre) {
      spots.push({
        id: view && `burn${b.id}`,
        name: "",
        at: add(b.pre.r, off(b.pre.body, b.pre.body === s.body ? t : b.t)),
        kind: "burn",
        color: "",
      });
    }
  }
  if (p && C === B && p.el.apoapsis - p.el.periapsis > 2_000) {
    if (p.el.e < 1)
      spots.push({
        name: high("AP", p.el.apoapsis),
        at: scale(p.el.P, -p.el.apoapsis),
        kind: "mark",
        color: "#8ff0b0",
      });
    if (p.el.periapsis > B.radius) {
      spots.push({
        name: high("PE", p.el.periapsis),
        at: scale(p.el.P, p.el.periapsis),
        kind: "mark",
        color: "#8ff0b0",
      });
    }
  }
  // How low the path goes by a world still to come.
  const pass = other && passes.filter((q) => q.body === C.id).at(-1);
  if (pass && pass.el.periapsis > C.radius)
    spots.push({
      name: `PE ${fmtDist(pass.el.periapsis - C.radius)}`,
      at: scale(pass.el.P, pass.el.periapsis),
      kind: "mark",
      color: "#8ff0b0",
    });
  const hit = p && h.impactPoint(patches);
  if (hit) {
    spots.push({
      name: "",
      at: add(hit.at, off(hit.p.body, hit.p.body === s.body ? t : hit.p.t0)),
      kind: "hit",
      color: "",
    });
  }
  const near = caPlan ?? caCur;
  if (near)
    spots.push({
      name: `${fmtDist(near.dist)} away`,
      at: add(near.ship, off(near.body, near.body === s.body ? t : near.t)),
      kind: "mark",
      color: "#8ff0b0",
    });
  spots.push({ name: "", at: add(r, off(s.body)), kind: "me", color: "" });
  let star = C;
  while (star.parent !== null) star = BODIES[star.parent];
  const b = queue[0];
  const offer = h.next();
  return {
    name: C.name,
    x,
    y,
    span,
    widest,
    middle:
      zoom < 0 && C === B ? scale(s.r, Math.min(1, -zoom / 2)) : [0, 0, 0],
    sun: star === C ? null : norm(sub(bodyPos(star, t), mid)),
    radius: C.radius,
    air: C.atmosphere?.top ?? 0,
    color: dotOf(C),
    spots,
    lines,
    about: shown,
    views,
    ways: view ? [] : pathsHere(h, C.id),
    next:
      offer && !queue.length
        ? {
            name: offer.name,
            run: () => {
              const now = h.next();
              if (!now || refused()) return;
              h.preset(now.act);
              h.open();
            },
          }
        : null,
    burn: b
      ? {
          name: h.burnName(b),
          in: b.t - t,
          dv: len(h.left() ?? b.D),
          open: () => h.open(),
          drop: () => {
            if (!refused()) h.removeNode(b);
          },
        }
      : null,
    aim: (id) => {
      if (id.startsWith("burn")) setPickedId(+id.slice(4));
      else if (id.startsWith("body")) h.toggleTarget(+id.slice(4));
      else h.aimAt(id.slice(4) === targetShip ? null : id.slice(4));
    },
  };
}
