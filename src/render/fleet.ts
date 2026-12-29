import { poseShip } from "../vessel/pose";
import * as THREE from "three/webgpu";
import { attribute, uniform } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { modulePose } from "../modules";
import {
  BODIES,
  bodyPos,
  atmospheres,
  pressureRatio,
  surfaceVelocity,
} from "../sim/bodies";
import { planeFacts } from "../vessel/plane";
import type { FlightSave } from "../sim/protocol";
import {
  Quat,
  Vec3,
  add,
  dot,
  len,
  norm,
  qRotate,
  scale,
  sub,
} from "../sim/vec";
import { partDef, type PartDef } from "../vessel/catalog";
import {
  Compiled,
  attachedAt,
  orient,
  type CPart,
  type Craft,
} from "../vessel/craft";
import type { Pose } from "../sim/idle";
import { baseOf } from "../vessel/dock";
import { FloatBags } from "./floatBags";
import { freeObjects } from "./free";
import {
  apart,
  castAsOne,
  caster,
  drawAsOne,
  keptAsOne,
  OFF_FROM_OTHERS,
  plainFrom,
  trisOf,
} from "./merge";
import { Q } from "../quality";
import { dotAngle, metreFor, sharp } from "./detail";
import { OneCoat } from "./oneCoat";
import { strongly } from "./vivid";
import { aimParts, type Aimed } from "./aim";
import { onModels, poseModel, restWheel, usingModels } from "./models";
import { baseId } from "../vessel/versions";
import { inStyle, patternOf, wornBy, type PaintRole } from "./paints";
import {
  buildFairing,
  buildPart,
  buildShroud,
  liveryColors,
  onAccent,
  onBody,
  onSecond,
  tiltOf,
} from "./partmesh";
import {
  breakPart,
  nearestPart,
  NearFire,
  NearLamps,
  podQuads,
  type PartHit,
} from "./rocket";

/**
 * The ships nobody is flying, as far as they can be seen: whole close by, a plain shape further off, then a point with a
 * name. Beyond that only the map shows them. Each of these goes by how large the ship is in dots of the screen: the
 * distances here are those of a ship 40 m long on the screen GIVEN is for (16 dots tall at 2.5 km, 2 at 20 km). A name
 * is the same size whatever it stands for, so how far off it shows goes by the screen alone.
 */
export const NEAR = 2_500;
const NEAR_KEEP = 3_000;
const SHAPE = 20_000;
const SHAPE_KEEP = 22_000;
const POINT = 100_000;
/** Half of that ship's length, m. */
const USUAL = 20;
/** However small it is or coarse the screen, a ship this near is itself: one can walk to it, or dock. */
const WHOLE_SURE = 200;
/** A whole ship gives its place among the few (Q().shipsWhole) only to one that ranks better by this share (its distance, against its size and for its cost): two alike don't take turns. */
const GIVES_WAY = 0.85;
/** A whole ship stays whole with the triangles before it over the budget (Q().tris) by so much at most. */
const KEPT_OVER = 1.15;
/**
 * A ship of more triangles than this is taken down sooner, by the square root, twice as soon at most: it loses its small
 * pieces, then the whole picture, then the shape, each so much nearer.
 */
const HEAVY = 50_000;
/** So many pieces of debris are whole whatever the triangles before them come to, on any level. */
const DEBRIS_SURE = 4;
/**
 * m from the eye past which a whole ship is drawn without the pieces too small to see, and throws one plain shadow;
 * and nearer than which it is all there again. Pixels across (the ball round a piece) under which a piece is left
 * out, and over which it is back: between the two it stays as it was, so nothing comes and goes on the line.
 */
const FAR = 150;
const FAR_KEEP = 130;
const SEEN = 5;
const SEEN_KEEP = 7;
const _eye = new THREE.Vector3();

/** Any ship but the one being flown: one's own or somebody else's. state: another object whenever it looks different. */
export interface Shown {
  v: {
    id: string;
    /** A dropped piece with no pod or probe core: the last to be drawn whole, and never named. */ debris?: true;
    state: Pick<
      FlightSave,
      "stageIdx" | "lost" | "mods" | "press" | "flats" | "broken"
    > &
      Partial<Pick<FlightSave, "wet" | "chuteT" | "power">> & {
        /** false: its lamps are dark. */ lit?: boolean;
      };
  };
  /** One's own that flies by itself: along a way flown before, with its engines on unless free. */
  track?: { play?: { free?: true } } | null;
  craft: Compiled | null;
  /** Its craft is on the way: meanwhile it is a point with a name. */ loading?: boolean;
  /** Stand-ins for parts that aren't here. */ shown?: Compiled | null;
  /** Something else draws it. */ bare?: true;
}
/** pose: null when there is nothing to see. */
export interface Ships<I extends Shown> {
  readonly idle: ReadonlyMap<string, I>;
  pose(i: I, t: number): Posed | null;
}
/** Where it was and how it moved at a time. */
interface Moving {
  r: Vec3;
  v: Vec3;
  t0: number;
}
/**
 * underPower: somebody else's, that isn't coasting or at rest; from, to: two known points about now. throttle: the real
 * one, of a neighbour there is a link to.
 */
type Posed = Pose & {
  underPower?: boolean;
  throttle?: number;
  from?: Moving;
  to?: Moving;
};

/**
 * Are engines pushing it, by how its motion changed from a to b? What is left of that without gravity, along the way
 * they push (axis, world), is them: in air, not counting drag. A winged ship there is lifted too, so for it only what
 * speeds it up counts, or that it keeps its height and speed. was: what was said last.
 */
function pushing(
  body: number,
  a: Moving,
  b: Moving,
  axis: Vec3,
  winged: boolean,
  was: boolean,
) {
  const B = BODIES[body];
  const h = b.t0 - a.t0;
  if (!(h > 0.05 && h <= 90)) return false;
  const r = scale(add(a.r, b.r), 0.5);
  const l = len(r);
  let f = add(scale(sub(b.v, a.v), 1 / h), scale(r, B.mu / (l * l * l)));
  const enough = was ? 0.6 : 1; // m/s²
  if (pressureRatio(B, l - B.radius) > 1e-4) {
    const va = sub(a.v, surfaceVelocity(B, a.r));
    const vb = sub(b.v, surfaceVelocity(B, b.r));
    const v = add(va, vb);
    if (len(v) > 2) {
      const u = norm(v);
      const along = dot(f, u);
      if (winged) {
        return (
          along > enough ||
          (len(vb) > 20 &&
            (len(b.r) - len(a.r)) / h > (was ? -1.5 : -0.5) &&
            (len(vb) - len(va)) / h > (was ? -0.3 : -0.1))
        );
      }
      if (along < 0) f = sub(f, scale(u, along));
    }
  }
  return dot(f, axis) > enough;
}
type State = Shown["v"]["state"];
type Level = "whole" | "shape" | "point" | "none";
interface Seen<I> {
  i: I;
  built: number;
  level: Level;
  view: THREE.Group | null;
  state: State;
  next: number;
  dist: number;
  /** About half of how large it is across, m. */
  size: number;
  /** Triangles of its picture as last counted, and of the whole one in full (0: never built). */
  tris: number;
  full: number;
  at: Vec3;
  q: Quat;
  centre: Vec3;
  pose: Posed | null;
  aimed: Aimed[];
  /** Made when it first burns. */ fire: NearFire | null;
  lamps: NearLamps | null;
  /** The way its engines push, ship axes (null: it has none left), and whether it has wings. */
  push: Vec3 | null;
  winged: boolean;
  burning: boolean;
  /** The point its motion was last judged from. */
  known: Moving | null;
  /** Far enough to be drawn without its small pieces (null: to be seen to anew), and the shadows put away for that. */
  far: boolean | null;
  hid: THREE.Object3D[];
  /** All of it as one draw, while it is far. */
  coat: OneCoat | null;
}

function whole(c: Compiled, s: State): THREE.Group {
  poseShip(c, s.mods);
  const g = new THREE.Group();
  const on = (seg: number) => attachedAt(c, seg, s.stageIdx);
  const wears = wornBy(c);
  c.parts.forEach((p, i) => {
    if (!on(p.seg) || s.lost.includes(i)) return;
    const d = partDef(p.def);
    const m = buildPart(d, wears(p), p);
    m.position.set(...p.pos);
    m.rotation.set(p.pitch, p.rot, p.roll, "YXZ");
    if (s.broken?.includes(i)) breakPart(m, p);
    if (s.mods?.[i]) poseModel(m, modulePose(d, s.mods[i]));
    if (s.press?.[i]) poseModel(m, { press: s.press[i] });
    restWheel(m, p, s.press?.[i], s.flats?.includes(i));
    m.userData.part = i;
    if (d.crew) m.userData.crew = d.crew; // (where somebody gets in: src/app/scenes.ts)
    if (d.ladder) m.userData.ladder = d.ladder; // (and up what: render/scene/ladderScene.ts)
    // Nobody steers its fins: unnamed, they are drawn as one with the rest (drawAsOne leaves what has a name alone).
    m.traverse((o) => {
      if (o.name.startsWith("finPivot")) o.name = "";
    });
    castAsOne(m);
    g.add(m);
    for (const { q } of podQuads(p)) {
      castAsOne(q);
      g.add(q);
    }
  });
  for (const f of [
    ...c.fairings.filter((f) => on(f.seg)).map((f) => buildFairing(f)),
    ...c.shrouds.filter((f) => on(f.seg)).map((f) => buildShroud(f)),
  ]) {
    f.userData.cover = true;
    g.add(f);
  }
  return g;
}
/** A ship's design and what it compiles to. */
interface Made {
  craft: Pick<Craft, "parts">;
  c: Compiled;
}
/**
 * The meshes of a stage just let go (RocketView.takeSegment, in the craft space of `was`) made into what `whole` would
 * build of the piece `now`: moved into its space, with its part numbers. A part is known by where it stands.
 */
function takenOver(group: THREE.Group, was: Made, now: Made) {
  const at = new Map(now.craft.parts.map((p, j) => [p.id, j]));
  const left = was.c.parts.flatMap((p, i) => {
    const j = at.get(was.craft.parts[i].id);
    return j === undefined ? [] : [{ p, j }];
  });
  // (pipes are bare meshes: a part, its thrusters and a shell are not all so)
  const found = new Map<THREE.Object3D, { p: CPart; j: number }>();
  for (const o of group.children) {
    if ((o as THREE.Mesh).isMesh) continue;
    const k = left.findIndex(
      ({ p }) => o.position.distanceToSquared(_eye.set(...p.pos)) < 1e-4,
    );
    if (k >= 0) found.set(o, left.splice(k, 1)[0]);
  }
  const turn = new THREE.Quaternion();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  /** From here on, things move as this part did. */
  const follow = ({ p, j }: { p: CPart; j: number }) => {
    const q = now.c.parts[j];
    turn.copy(tiltOf(q)).multiply(tiltOf(p).invert());
    from.set(...p.pos);
    to.set(...q.pos);
  };
  const first = found.values().next().value;
  if (first) follow(first);
  for (const o of group.children) {
    const part = found.get(o);
    if (part) follow(part);
    else if (
      was.c.shrouds.some(
        (s) => o.position.distanceToSquared(_eye.set(s.x, s.y0, s.z)) < 1e-4,
      )
    )
      o.userData.cover = true;
    o.position.sub(from).applyQuaternion(turn).add(to);
    o.quaternion.premultiply(turn);
    if (!part) continue;
    const d = partDef(now.c.parts[part.j].def);
    o.userData.part = part.j;
    if (d.crew) o.userData.crew = d.crew;
    if (d.ladder) o.userData.ladder = d.ladder;
    o.traverse((x) => {
      if (x.name.startsWith("finPivot")) x.name = "";
    });
  }
  return group;
}
function drop(o: THREE.Object3D) {
  o.traverse((m) => {
    if (m instanceof THREE.Mesh) m.geometry.dispose();
  });
  freeObjects(o);
}
let plain: THREE.MeshLambertNodeMaterial | null = null;
/**
 * A ship's plain shape keeps in its points how much of each is the agency's main color, second and body, so that a far
 * ship reads as the same ship, a far fleet as the agency's, and it is one draw.
 */
function plainLook() {
  if (!plain) {
    const c = liveryColors();
    const w = attribute<"vec3">("livery", "vec3");
    plain = strongly(new THREE.MeshLambertNodeMaterial());
    plain.colorNode = uniform(c.main)
      .mul(w.x)
      .add(uniform(c.second).mul(w.y))
      .add(uniform(c.body).mul(w.z).mul(SKIN));
  }
  return plain;
}
/** How much darker than its color a white hull is by the picture on it. */
const SKIN = 0.83;
const ROLES: PaintRole[] = ["main", "second", "body"];
/**
 * What a part's paint comes to from far off: its height cut where a patch begins or ends, and how much of the way round
 * each band is in each color. Thin lines are left out.
 */
function bands(d: PartDef) {
  const pat = patternOf(d);
  const R = Math.max(d.rTop, d.rBot);
  const patches = (
    pat?.zones[d.kind]?.({ R, y0: 0, y1: d.h, smooth: 0 }) ?? []
  ).flatMap((z) => {
    const share = z.round ?? (z.wide ? z.wide / (2 * Math.PI * R) : 1);
    const up = (z.chevron ?? 0) / 2;
    const y0 = Math.max(0, z.y0 + up);
    const y1 = Math.min(d.h, z.y1 + up);
    return share > 0.1 && y1 > y0 ? [{ role: z.role, y0, y1, share }] : [];
  });
  const cuts = [
    ...new Set([0, d.h, ...patches.flatMap((p) => [p.y0, p.y1])]),
  ].sort((a, b) => a - b);
  return cuts.slice(1).map((y1, i) => {
    const y0 = cuts[i];
    const on = patches.filter((p) => p.y0 <= y0 && p.y1 >= y1);
    const all = on.reduce((s, p) => s + p.share, 0);
    const covered = Math.min(1, all);
    const mix = ROLES.map(
      (role) =>
        (role === (pat?.skin ?? "body") ? 1 - covered : 0) +
        on.reduce(
          (s, p) => s + (p.role === role ? (p.share * covered) / all : 0),
          0,
        ),
    );
    return { y0, y1, mix };
  });
}
function shape(c: Compiled, s: State): THREE.Group {
  poseShip(c, s.mods);
  const wears = wornBy(c);
  const bits = c.parts.flatMap((p, i) => {
    const d = inStyle(partDef(p.def), wears(p));
    if (
      !attachedAt(c, p.seg, s.stageIdx) ||
      s.lost.includes(i) ||
      Math.max(d.rTop, d.rBot) < 0.15 ||
      d.h <= 0
    ) {
      return [];
    }
    const at = new THREE.Matrix4()
      .makeRotationFromEuler(new THREE.Euler(p.pitch, p.rot, p.roll, "YXZ"))
      .setPosition(...p.pos);
    const r = (y: number) => d.rBot + ((d.rTop - d.rBot) * y) / d.h;
    return bands(d).map(({ y0, y1, mix }) => {
      const g = new THREE.CylinderGeometry(
        r(y1),
        r(y0),
        y1 - y0,
        10,
        1,
        y0 > 0 && y1 < d.h, // (lids only on the part's own ends)
      )
        .translate(0, (y0 + y1) / 2, 0)
        .applyMatrix4(at);
      const n = g.attributes.position.count;
      const livery = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) livery.set(mix, k * 3);
      return g.setAttribute("livery", new THREE.BufferAttribute(livery, 3));
    });
  });
  const g = new THREE.Group();
  if (bits.length) {
    g.add(new THREE.Mesh(mergeGeometries(bits), plainLook()));
  }
  bits.forEach((b) => b.dispose());
  return g;
}

/**
 * Triangles of a frame, counted on from one fleet to the next. drawn: of the ships as they are now, the flown one's
 * share first; asked: of all in view, the whole ones in full.
 */
export const tally = { drawn: 0, asked: 0 };

export class Fleet<I extends Shown> {
  readonly group = new THREE.Group();
  private readonly seen = new Map<string, Seen<I>>();
  /**
   * shapes, names: the nearest so many are drawn, or at least named. parts: with more, it is only ever a plain shape.
   * calm: ms before a ship is built anew; gap: and before any other is, since what is new costs most to draw. For
   * strangers' ships, which could be any number, anywhere, and change as fast as they like.
   */
  constructor(
    private readonly most = {
      shapes: Infinity,
      names: Infinity,
      parts: Infinity,
      calm: 0,
      gap: 0,
    },
  ) {
    const parts = (s: Seen<I>) =>
      s.level === "whole" ? (s.i.craft?.parts.map((p) => p.def) ?? []) : [];
    usingModels(() => [...this.seen.values()].flatMap(parts));
    onModels((came) => {
      for (const s of this.seen.values()) {
        if (parts(s).some((id) => came.has(baseId(id)))) {
          s.built = -Infinity;
          this.show(s, "none");
        }
      }
    }); // built again with them
    // What is drawn as one keeps its colors in its points: put together anew when the agency picks others.
    const repaint = () => {
      for (const s of this.seen.values())
        if (s.coat) {
          this.bare(s);
          s.far = null;
        }
    };
    for (const on of [onAccent, onSecond, onBody]) on(repaint);
  }
  /** Meshes waiting for the ship they are the model of. */
  private readonly adopted = new Map<string, THREE.Group>();
  /**
   * The meshes of a piece just dropped are ship `id`'s model, so that nothing is built or compiled anew. `group`: what
   * RocketView.takeSegment gave (several stages: all their children in one group); `was`: the ship they were on; `now`:
   * the piece. Call it before the frame's `update`: what that one doesn't draw whole is let go.
   */
  adopt(id: string, group: THREE.Group, was: Made, now: Made) {
    const old = this.adopted.get(id);
    if (old) drop(old);
    this.adopted.set(id, takenOver(group, was, now));
  }
  /** Those looked at in the last frame, in their order. */
  private close: Seen<I>[] = [];
  private lastBuilt = -Infinity;
  private recounted = -Infinity;
  /** Triangles in full of a part, by the whole ship built last: for one not built whole yet. */
  private perPart = 0;
  private looked = 0;
  /** When a ship was last made one draw (as `looked`). */
  private coated = -1;

  /** Once a frame. from: the ship being flown, world; place: puts an object at a world position. */
  update(
    w: Ships<I>,
    t: number,
    warp: number,
    from: Vec3,
    place: (o: THREE.Object3D, world: Vec3) => void,
    mapMode: boolean,
    /** night (for the lamps' glare): 0 bright day .. 1 dark. */
    eye: { camera: THREE.PerspectiveCamera; night: number },
  ) {
    const now = performance.now();
    const point = POINT * sharp();
    for (const [id, s] of this.seen) {
      if (w.idle.get(id) !== s.i) {
        this.show(s, "none");
        this.seen.delete(id);
      }
    }
    const close: Seen<I>[] = (this.close = []);
    for (const i of w.idle.values()) {
      let s = this.seen.get(i.v.id);
      if (!s) {
        this.seen.set(
          i.v.id,
          (s = {
            i,
            built: -Infinity,
            level: "none",
            view: null,
            state: i.v.state,
            next: 0,
            dist: Infinity,
            size: 1,
            tris: 0,
            full: 0,
            at: [0, 0, 0],
            q: [0, 0, 0, 1],
            centre: [0, 0, 0],
            pose: null,
            aimed: [],
            fire: null,
            lamps: null,
            push: null,
            winged: false,
            burning: false,
            known: null,
            far: false,
            hid: [],
            coat: null,
          }),
        );
      }
      const c = i.craft;
      if (!c && !i.loading) {
        this.show(s, "none");
        continue;
      }
      if (s.next > now && s.level === "none") continue;
      const p = w.pose(i, t);
      if (!p) {
        this.show(s, "none");
        s.next = now + 500;
        continue;
      }
      const k = i.v.state.stageIdx;
      const up = qRotate(p.q, [0, 1, 0]);
      const at = add(bodyPos(BODIES[p.body], t), p.r);
      s.centre = c
        ? add(at, scale(up, (c.top[k] - baseOf(c, i.v.state)) / 2))
        : at;
      s.dist = len(sub(s.centre, from));
      if (c)
        s.size = Math.max(
          (c.top[k] - baseOf(c, i.v.state)) / 2,
          Math.sqrt(c.area[k] / Math.PI),
          0.5,
        );
      // Far off: no need to look again until it could have come near (ships pass at up to ~20 km/s).
      if (s.dist > point * 1.5) {
        this.show(s, "none");
        s.next =
          now + Math.min(2_000, (s.dist - point) / 20 / Math.max(1, warp));
        continue;
      }
      if (len(p.r) < BODIES[p.body].radius * 0.99) {
        this.show(s, "none");
        continue;
      } // coming down, and by the bare orbit already under ground
      if (
        s.state !== i.v.state &&
        (!s.view ||
          (now >= s.built + this.most.calm &&
            now >= this.lastBuilt + this.most.gap))
      ) {
        this.show(s, "none");
        s.state = i.v.state;
      } // it landed, or was flown: not as it was
      s.at = at;
      s.q = p.q;
      s.pose = p;
      s.next = 0;
      close.push(s);
    }
    // Those near enough to be whole: the largest on the screen for what they cost first; then the rest, the nearest first.
    const rank = (s: Seen<I>) => {
      const d = s.level === "whole" ? s.dist * GIVES_WAY : s.dist;
      return s.dist < this.wholeWithin(s)
        ? (d / s.size) * Math.sqrt(this.weight(s))
        : 1e9 + d;
    };
    close.sort(
      (a, b) => +!!a.i.v.debris - +!!b.i.v.debris || rank(a) - rank(b),
    );
    // One ship a frame: whatever hid or moved a piece of it since it was put together as one is put right.
    const look = close[this.looked++ % Math.max(1, close.length)];
    if (
      look?.level === "whole" &&
      look.view &&
      keptAsOne(look.view.children[0])
    )
      look.far = null;
    const recount = !mapMode && now - this.recounted >= 250;
    if (recount) this.recounted = now;
    let loading = 0; // (they take no place among those drawn whole or as a shape)
    // Debris ranks after the ships and is counted by itself, and so are its triangles: none of them is a ship's.
    let pieces = 0;
    let scraps = 0;
    close.forEach((s, m) => {
      const n = m - loading;
      const named = !s.i.v.debris && s.dist < point;
      if (!s.i.craft) {
        loading++;
        this.show(s, named && m < this.most.names ? "point" : "none");
        return;
      }
      const was = s.level;
      const debris = !!s.i.v.debris;
      const nth = debris ? pieces++ : n;
      const reach =
        s.dist < this.wholeWithin(s) &&
        nth < (debris ? Q().debrisWhole : Q().shipsWhole) &&
        s.i.craft.parts.length <= this.most.parts;
      const whole =
        reach &&
        ((debris && nth < DEBRIS_SURE) ||
          tally.drawn + scraps < Q().tris * (was === "whole" ? KEPT_OVER : 1));
      const shape =
        s.dist < this.within(s, was === "shape" ? SHAPE_KEEP : SHAPE) &&
        n < this.most.shapes &&
        (!debris || nth < Q().debrisWhole + Q().debrisShape);
      this.show(
        s,
        whole
          ? "whole"
          : shape
            ? "shape"
            : named && n < this.most.names
              ? "point"
              : "none",
      );
      if (s.view) {
        place(s.view, s.at);
        s.view.quaternion.set(...s.q);
        s.view.visible = !mapMode;
        if (recount) s.tris = trisOf(s.view);
      }
      // (asked in full, or how many it stands for would fall as they are drawn plainer)
      if (s.view && debris) scraps += s.tris;
      else if (s.view) tally.drawn += s.tris;
      if (reach) tally.asked += this.weight(s);
      else if (s.view) tally.asked += s.tris;
      if (s.level === "whole" && !mapMode && !s.i.bare) {
        const p = s.pose!;
        this.judge(s, p, t);
        const burning = s.burning;
        if (burning && !s.fire)
          s.fire = new NearFire(s.i.craft, s.state, s.view!.children[0]);
        if (s.fire) {
          const B = BODIES[p.body];
          s.fire.update(
            burning,
            Math.min(1, atmospheres(B, len(p.r) - B.radius)),
          );
        }
        s.lamps?.update(eye.camera, eye.night);
        this.thin(s, eye.camera);
      }
      if (s.aimed.length && !mapMode) {
        const p = s.pose!;
        aimParts(
          s.aimed,
          { body: BODIES[p.body], r: p.r, v: p.v, t },
          p.q,
          (i) => s.state.mods?.[i]?.deploy?.at ?? 1,
          Infinity,
        );
      }
    });
    if (this.adopted.size) {
      this.adopted.forEach(drop);
      this.adopted.clear();
    }
  }
  private wholeWithin(s: Seen<I>) {
    const keep = s.level === "whole";
    return Math.max(
      WHOLE_SURE * (keep ? NEAR_KEEP / NEAR : 1),
      this.within(s, keep ? NEAR_KEEP : NEAR),
    );
  }
  /** How near it has to be for its size and what it costs; far: m, for the usual ship on the usual screen. */
  private within(s: Seen<I>, far: number) {
    return (
      (far * (s.size / USUAL) * sharp() * (s.i.v.debris ? Q().debrisNear : 1)) /
      this.heavy(s)
    );
  }
  private heavy(s: Seen<I>) {
    return Math.min(2, Math.max(1, Math.sqrt(this.weight(s) / HEAVY)));
  }
  /** Triangles of it whole and in full, as counted or guessed (parts, till any ship has been built). */
  private weight(s: Seen<I>) {
    return s.full || (this.perPart || 1) * (s.i.craft?.parts.length ?? 1);
  }
  /** Adds what is drawn of them now: triangles, and ships drawn whole. */
  count(into: { tris: number; ships: number }) {
    for (const { view, level } of this.close) {
      if (!view) continue;
      into.tris += trisOf(view);
      if (level === "whole" && view.visible) into.ships++;
    }
  }
  /**
   * A whole ship is drawn as plainly as its distance allows, part by part, and only as far down as its pieces can be
   * seen, by their size in dots of the screen (the view's angle counts: a long lens brings them back). Far from the eye it is
   * one draw, and one plain shape throws its shadow, or on low nothing.
   */
  private thin(s: Seen<I>, camera: THREE.PerspectiveCamera) {
    const body = s.view!.children[0];
    // (in a headset the camera hangs under the place it stands on)
    const d = _eye
      .setFromMatrixPosition(camera.matrixWorld)
      .distanceTo(s.view!.position);
    const k = metreFor() * this.heavy(s);
    const until = performance.now() + 1;
    const far = d * k > (s.far ? FAR_KEEP : FAR);
    const seen = !far ? 2 : s.coat ? 1 : SEEN; // (nearer by, or as one draw, only what is next to nothing)
    // m a dot covers out there.
    const px = dotAngle() * d;
    // Each part of it by its own distance: one may stand at one end of a wreck, and a plane is long.
    body.updateWorldMatrix(true, false);
    const at = body.worldToLocal(_eye);
    const drawn = s.coat?.meshes ?? body.children;
    for (const o of drawn)
      if (o.userData.pieces)
        plainFrom(
          o as THREE.Mesh,
          at,
          k,
          until,
          [(seen / 2) * px, ((seen * SEEN_KEEP) / SEEN / 2) * px],
          OFF_FROM_OTHERS,
        );
    if (far && s.far && !s.coat && this.coated !== this.looked) {
      this.coated = this.looked; // (one a frame: it takes some milliseconds)
      const put = body.children.filter((o) => o.userData.pieces);
      s.coat = new OneCoat(body, null, (o) => s.aimed.some((x) => x.o === o));
      for (const o of put) o.visible = false;
    }
    if (far === s.far) return;
    this.bare(s);
    s.far = far;
    let plain = body.children.find((o) => o.userData.plain);
    if (far && !plain && Q().cityShadows) {
      const from = shape(s.i.craft!, s.state).children[0] as
        THREE.Mesh | undefined;
      if (from) {
        plain = caster(from.geometry, THREE.FrontSide);
        plain.userData.plain = true;
        body.add(plain);
      }
    }
    // Each shadow thrower that is drawn (one put together with others is not: its place is in theirs).
    body.traverse((o) => {
      const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      if (!m.isMesh || !m.userData.casts || m === plain) return;
      if (far && m.visible && m.material.visible) {
        m.visible = false;
        s.hid.push(m);
      }
    });
    if (plain) plain.visible = far;
  }
  /** Each piece looks as it does close by, and throws its own shadow. */
  private bare(s: Seen<I>) {
    for (const o of s.hid) o.visible = true;
    s.hid = [];
    if (!s.coat) return;
    freeObjects(...s.coat.undo());
    s.coat = null;
    for (const o of s.view!.children[0].children)
      if (o.userData.pieces) o.visible = true;
  }
  private judge(s: Seen<I>, p: Posed, t: number) {
    const play = s.i.track?.play;
    let from: Moving | null = null;
    let to: Moving | null = null;
    if (p.throttle !== undefined) s.burning = !!p.underPower;
    else if (p.underPower && p.from && p.to) {
      if (p.to === s.known) return;
      from = p.from;
      to = p.to;
    } else if (play && !play.free) {
      // One's own, along a way flown before: judged over half a second or more.
      const h = s.known ? t - s.known.t0 : -1;
      if (h >= 0 && h < 0.5) return;
      to = { r: p.r, v: p.v, t0: t };
      if (h >= 0 && h <= 30) from = s.known;
      else {
        s.known = to;
        return;
      }
    } else s.burning = false;
    s.known = to;
    if (from && to)
      s.burning =
        !!s.push &&
        pushing(p.body, from, to, qRotate(p.q, s.push), s.winged, s.burning);
  }
  private show(s: Seen<I>, level: Level) {
    if (s.level === level) return;
    const build = level === "whole" || level === "shape";
    const now = performance.now();
    if (
      build &&
      (now < s.built + this.most.calm || now < this.lastBuilt + this.most.gap)
    ) {
      if (s.view) return;
      level = "point";
    }
    s.level = level;
    const old = s.view;
    s.view = null;
    s.aimed = [];
    s.fire?.dispose(); // (first: its geometry is not the ship's)
    s.fire = null;
    s.lamps = null;
    s.far = false;
    s.hid = [];
    s.coat = null;
    if (old) {
      old.removeFromParent();
      old.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      freeObjects(old);
    }
    if (level !== "whole" && level !== "shape") return;
    s.built = this.lastBuilt = now;
    const c = s.i.craft!;
    const st = s.state;
    const taken = level === "whole" ? this.adopted.get(s.i.v.id) : undefined;
    if (taken) {
      this.adopted.delete(s.i.v.id);
      poseShip(c, st.mods);
    }
    const body = s.i.bare
      ? new THREE.Group()
      : (taken ?? (level === "whole" ? whole(c, st) : shape(c, st)));
    body.position.y = -baseOf(c, st);
    s.view = new THREE.Group();
    s.view.add(body);
    // The balls a capsule has blown up in the water.
    if (st.wet && !s.i.bare)
      new FloatBags(
        c,
        body,
        (i) =>
          attachedAt(c, c.parts[i].seg, st.stageIdx) &&
          !st.lost.includes(i) &&
          st.chuteT?.[c.chutes.findIndex((x) => x.part === i)] !== -Infinity,
      ).show(st.wet);
    s.view.userData.ship = s.i.v.id;
    if (level === "whole") {
      let push: Vec3 = [0, 0, 0];
      for (const e of c.engines) {
        if (
          e.stage >= 0 &&
          e.stage < st.stageIdx &&
          attachedAt(c, e.seg, st.stageIdx) &&
          !st.lost.includes(e.part)
        )
          push = add(push, orient(c.parts[e.part], [0, 1, 0]));
      }
      s.push = len(push) > 0.1 ? norm(push) : null;
      s.winged = !!planeFacts(c);
      if (!s.i.bare)
        s.lamps = new NearLamps(
          c,
          body,
          st.lit !== false && !st.power?.dead,
          Object.keys(st.press ?? {}).length > 0,
        );
      s.aimed = body.children.flatMap((o) => {
        const i = o.userData.part as number | undefined;
        const d = i === undefined ? null : partDef(c.parts[i].def);
        return d?.point ? [{ o, d, i: i! }] : [];
      });
      // Last, with every part where it stays: all that lies still is drawn as one (what is aimed each frame is not).
      if (!s.i.bare) drawAsOne(body, (o) => s.aimed.some((a) => a.o === o));
    }
    s.tris = trisOf(s.view); // (in full, at the level it is built at)
    if (level === "whole" && !s.i.bare) {
      s.full = s.tris;
      this.perPart = s.tris / Math.max(1, c.parts.length);
    }
    this.group.add(s.view);
  }
  /** Those close enough to see or name, nearest first; at: the middle of the ship, world. quiet: debris, not to be named. */
  inSight(): {
    i: I;
    dist: number;
    at: Vec3;
    near: boolean;
    quiet: boolean;
  }[] {
    return [...this.seen.values()]
      .filter((s) => s.level !== "none")
      .sort((a, b) => a.dist - b.dist)
      .map((s) => ({
        i: s.i,
        dist: s.dist,
        at: s.centre,
        near: s.dist < NEAR,
        quiet: !!s.i.v.debris,
      }));
  }
  /** What one is drawn with, if it is near enough to be. */
  viewOf(id: string): THREE.Object3D | null {
    return this.seen.get(id)?.view ?? null;
  }
  /** The same, for whoever copies one or takes it away: from here on each is drawn by itself, until the ship is built anew. */
  take(id: string): THREE.Object3D[] | null {
    const s = this.seen.get(id);
    const body = s?.view?.children[0];
    if (s && body) {
      // (each piece throws its own shadow again, for the copy to have)
      this.bare(s);
      s.far = null;
      apart(body);
    }
    return this.partsOf(id);
  }
  /** The parts of a ship that is near enough to be drawn whole, by index (null: it isn't). To look at and aim a ray at: `take` to do more. */
  partsOf(id: string): THREE.Object3D[] | null {
    const s = this.seen.get(id);
    const out: THREE.Object3D[] = [];
    if (s?.level !== "whole" || !s.view) return null;
    for (const o of s.view.children[0].children)
      if (o.userData.part !== undefined) out[o.userData.part as number] = o;
    return out;
  }
  /** Of the ships within `most` m, the first part a ray meets. */
  hitPart(
    ray: THREE.Raycaster,
    most: number,
    off: (ship: string, part: number) => boolean,
  ): (PartHit & { ship: string }) | null {
    let best: (PartHit & { ship: string }) | null = null;
    for (const [id, s] of this.seen) {
      const parts = s.dist < most ? this.partsOf(id) : null;
      const c = s.i.craft;
      if (!parts || !c) continue;
      s.view!.updateWorldMatrix(true, true);
      const covers = s.view!.children[0].children.filter(
        (o) => o.userData.cover,
      );
      const h = nearestPart(
        ray,
        Array.from(parts, (o, i) => (o && !off(id, i) ? o : null)),
        covers,
      );
      if (h && (!best || h.dist < best.dist)) best = { ...h, ship: id };
    }
    return best;
  }
  /** The ship under a ray, and which part of it (null: too far off to tell). */
  pick(ray: THREE.Raycaster): { ship: string; part: number | null } | null {
    let part: number | null = null;
    this.group.updateWorldMatrix(true, true); // (a ray meets what is hidden too)
    for (
      let o: THREE.Object3D | null =
        ray.intersectObject(this.group, true)[0]?.object ?? null;
      o;
      o = o.parent
    ) {
      if (o.userData.part !== undefined) part = o.userData.part as number;
      if (o.userData.ship) return { ship: o.userData.ship as string, part };
    }
    return null;
  }
}
