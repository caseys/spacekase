import { poseShip } from "../vessel/pose";
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { modulePose } from "../modules";
import { BODIES, bodyPos, pressureRatio, surfaceVelocity } from "../sim/bodies";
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
import { partDef } from "../vessel/catalog";
import { Compiled, attachedAt, orient } from "../vessel/craft";
import type { Pose } from "../sim/idle";
import { baseOf } from "../vessel/dock";
import { FloatBags } from "./floatBags";
import { freeObjects } from "./free";
import {
  apart,
  castAsOne,
  caster,
  drawAsOne,
  drawnDownTo,
  keptAsOne,
} from "./merge";
import { Q } from "../quality";
import { aimParts, type Aimed } from "./aim";
import { onModels, poseModel, restWheel, usingModels } from "./models";
import { baseId } from "../vessel/versions";
import { buildFairing, buildPart, buildShroud } from "./partmesh";
import {
  breakPart,
  nearestPart,
  NearFire,
  NearLamps,
  podQuads,
  type PartHit,
} from "./rocket";

/**
 * The ships nobody is flying, as far as they can be seen: whole close by, a plain shape further off (a 40 m ship is
 * 15 pixels tall at 2.5 km, 2 at 20 km), then a point with a name. Beyond that only the map shows them.
 */
export const NEAR = 2_500;
const NEAR_KEEP = 3_000;
const SHAPE = 20_000;
const SHAPE_KEEP = 22_000;
const POINT = 100_000;
/** A whole ship gives its place among the few (Q().shipsWhole) only to one nearer than this share of its distance: two as far off don't take turns. */
const GIVES_WAY = 0.85;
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
}

function whole(c: Compiled, s: State): THREE.Group {
  poseShip(c, s.mods);
  const g = new THREE.Group();
  const on = (seg: number) => attachedAt(c, seg, s.stageIdx);
  c.parts.forEach((p, i) => {
    if (!on(p.seg) || s.lost.includes(i)) return;
    const d = partDef(p.def);
    const m = buildPart(d, p.paint, p);
    m.position.set(...p.pos);
    m.rotation.set(p.pitch, p.rot, p.roll, "YXZ");
    if (s.broken?.includes(i)) breakPart(m, p);
    if (s.mods?.[i]) poseModel(m, modulePose(d, s.mods[i]));
    if (s.press?.[i]) poseModel(m, { press: s.press[i] });
    restWheel(m, p, s.press?.[i], s.flats?.includes(i));
    m.userData.part = i;
    if (d.crew) m.userData.crew = d.crew; // (where somebody gets in: src/app/scenes.ts)
    if (d.ladder) m.userData.ladder = d.ladder; // (and up what: render/scene/ladderScene.ts)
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
let plain: THREE.Material | null = null;
function shape(c: Compiled, s: State): THREE.Group {
  poseShip(c, s.mods);
  const bits = c.parts.flatMap((p, i) => {
    const d = partDef(p.def);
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
    return [
      new THREE.CylinderGeometry(d.rTop, d.rBot, d.h, 10)
        .translate(0, d.h / 2, 0)
        .applyMatrix4(at),
    ];
  });
  const g = new THREE.Group();
  if (bits.length) {
    g.add(
      new THREE.Mesh(
        mergeGeometries(bits),
        (plain ??= new THREE.MeshLambertNodeMaterial({ color: 0xc4c8ce })),
      ),
    );
  }
  bits.forEach((b) => b.dispose());
  return g;
}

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
  }
  private lastBuilt = -Infinity;
  private looked = 0;

  /** Once a frame. from: the ship being flown, world; place: puts an object at a world position. */
  update(
    w: Ships<I>,
    t: number,
    warp: number,
    from: Vec3,
    place: (o: THREE.Object3D, world: Vec3) => void,
    mapMode: boolean,
    /** tall: how many dots high its picture is. night (for the lamps' glare): 0 bright day .. 1 dark. */
    eye: { camera: THREE.PerspectiveCamera; tall: number; night: number },
  ) {
    const now = performance.now();
    for (const [id, s] of this.seen) {
      if (w.idle.get(id) !== s.i) {
        this.show(s, "none");
        this.seen.delete(id);
      }
    }
    const close: Seen<I>[] = [];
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
      // Far off: no need to look again until it could have come near (ships pass at up to ~20 km/s).
      if (s.dist > POINT * 1.5) {
        this.show(s, "none");
        s.next =
          now + Math.min(2_000, (s.dist - POINT) / 20 / Math.max(1, warp));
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
    const rank = (s: Seen<I>) =>
      s.level === "whole" ? s.dist * GIVES_WAY : s.dist;
    close.sort((a, b) => rank(a) - rank(b));
    // One ship a frame: whatever hid or moved a piece of it since it was put together as one is put right.
    const look = close[this.looked++ % Math.max(1, close.length)];
    if (
      look?.level === "whole" &&
      look.view &&
      keptAsOne(look.view.children[0])
    )
      look.far = null;
    let loading = 0; // (they take no place among those drawn whole or as a shape)
    close.forEach((s, m) => {
      const n = m - loading;
      if (!s.i.craft) {
        loading++;
        this.show(s, s.dist < POINT && m < this.most.names ? "point" : "none");
        return;
      }
      const was = s.level;
      const whole =
        s.dist < (was === "whole" ? NEAR_KEEP : NEAR) &&
        n < Q().shipsWhole &&
        s.i.craft.parts.length <= this.most.parts;
      const shape =
        s.dist < (was === "shape" ? SHAPE_KEEP : SHAPE) && n < this.most.shapes;
      this.show(
        s,
        whole
          ? "whole"
          : shape
            ? "shape"
            : s.dist < POINT && n < this.most.names
              ? "point"
              : "none",
      );
      if (s.view) {
        place(s.view, s.at);
        s.view.quaternion.set(...s.q);
        s.view.visible = !mapMode;
      }
      if (s.level === "whole" && !mapMode && !s.i.bare) {
        const p = s.pose!;
        this.judge(s, p, t);
        const burning = s.burning;
        if (burning && !s.fire)
          s.fire = new NearFire(s.i.craft, s.state, s.view!.children[0]);
        if (s.fire) {
          const B = BODIES[p.body];
          s.fire.update(burning, pressureRatio(B, len(p.r) - B.radius));
        }
        s.lamps?.update(eye.camera, eye.night);
        this.thin(s, eye.camera, eye.tall);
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
  }
  /**
   * Far from the eye a whole ship is drawn only as far down as its pieces can be seen, by their size on the screen
   * (the view's angle counts: a long lens brings them back), and one plain shape throws its shadow, or on low nothing.
   */
  private thin(s: Seen<I>, camera: THREE.PerspectiveCamera, tall: number) {
    const body = s.view!.children[0];
    // (in a headset the camera hangs under the place it stands on)
    const d = _eye
      .setFromMatrixPosition(camera.matrixWorld)
      .distanceTo(s.view!.position);
    const far = d > (s.far ? FAR_KEEP : FAR);
    // m a pixel covers out there.
    const px =
      (2 * Math.tan((camera.fov * Math.PI) / 360) * d) / camera.zoom / tall;
    for (const o of body.children)
      if (o.userData.pieces)
        drawnDownTo(
          o as THREE.Mesh,
          far ? (SEEN / 2) * px : 0,
          far ? (SEEN_KEEP / 2) * px : 0,
        );
    if (far === s.far) return;
    s.far = far;
    for (const o of s.hid) o.visible = true;
    s.hid = [];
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
    const body = s.i.bare
      ? new THREE.Group()
      : level === "whole"
        ? whole(c, st)
        : shape(c, st);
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
    this.group.add(s.view);
  }
  /** Those close enough to see or name, nearest first; at: the middle of the ship, world. */
  inSight(): { i: I; dist: number; at: Vec3; near: boolean }[] {
    return [...this.seen.values()]
      .filter((s) => s.level !== "none")
      .sort((a, b) => a.dist - b.dist)
      .map((s) => ({
        i: s.i,
        dist: s.dist,
        at: s.centre,
        near: s.dist < NEAR,
      }));
  }
  /** The same, for whoever copies one or takes it away: from here on each is drawn by itself, until the ship is built anew. */
  take(id: string): THREE.Object3D[] | null {
    const s = this.seen.get(id);
    const body = s?.view?.children[0];
    if (s && body) {
      // (each piece throws its own shadow again, for the copy to have)
      for (const o of s.hid) o.visible = true;
      s.hid = [];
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
