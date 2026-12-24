import { GET_UP } from "../sim/flung";
import { LyingView } from "./lyingView";
import { settleLying } from "../world/lying";
import { wears } from "../vessel/kit";
import * as THREE from "three/webgpu";
import { crewMember, isGuest } from "../crew/roster";
import type { EvaSnap } from "../sim/protocol";
import { BODIES } from "../sim/bodies";
import { propagate } from "../sim/kepler";
import { HALF, SEAT } from "../sim/evaPose";
import { sampleTerrain, surfaceHeight } from "../terrain/height";
import {
  Quat,
  Vec3,
  add,
  len,
  norm,
  qRotate,
  qmul,
  rotY,
  scale,
  sub,
} from "../sim/vec";
import {
  BODY,
  CrewModel,
  buildFlag,
  buildPlaque,
  crewCanopy,
  hangFrom,
  type Gesture,
  type Mood,
  type Move,
} from "./crewModel";
import { Q } from "../quality";
import { freeObjects } from "./free";
import { wearLimbs } from "./limbs";
import { speechOf } from "./speech";
import { getAccent } from "./partmesh";
import { claimBeam, claimPoint } from "./sharedLights";
import {
  atBody,
  atWorld,
  fixedToWorld,
  qAbout,
  turnedAbout,
} from "../sim/axis";
import { quatOf } from "./turn";

/** A planted flag, in its planet's own frame: where it stands and which way it flies. */
export interface Flag {
  body: number;
  at: Vec3;
  face: Vec3;
  by: string;
  name: string;
  color: string;
  /** The plaque of the base that was founded here: its site, when (world's time), and what is written on it. */ plaque?: {
    site: string;
    t: number;
    text: string;
  };
}
let flags: Flag[] = [];
let keep: (f: Flag[]) => void = () => {};
/** The world's flags, from now on; changed: one went up or came down. */
export function useFlags(f: Flag[], changed: (f: Flag[]) => void) {
  flags = f;
  keep = changed;
}
/** The flags from before there were worlds: the first world has them. */
export function oldFlags(): Flag[] {
  try {
    const f = JSON.parse(localStorage.getItem("spacerace.flags.v1") ?? "[]");
    return Array.isArray(f) ? f : [];
  } catch {
    return [];
  }
}

/** Those outside who are on the way out of sight (online/outside.ts): their size, 1..0. */
export const faded = new Map<string, number>();

/** Someone drawn just as they are: in an open seat, or standing by or holding on to a ship that nobody is flying. p: the middle of the body, relative to the view's centre. */
export interface Still {
  p: Vec3;
  q: Quat;
  as: "sit" | "stand" | "ladder";
  stick?: Vec3;
  throttle?: number;
}
/** The sim has a swimmer's soles 0.55 m under the water. They are drawn deeper, up to the shoulders in it, where the sea floor leaves room. */
function sunk(e: EvaSnap, t: number) {
  const B = BODIES[e.body];
  const depth = -sampleTerrain(B.id, norm(atBody(B, t, e.r)), B.radius).h;
  return Math.max(0, Math.min(0.35, depth - 0.55));
}
/** Where the game has somebody: their soles and how they are turned, in the scene. */
export interface Footing {
  p: THREE.Vector3;
  q: THREE.Quaternion;
}
/** A cut scene has this one: it places and poses them itself. there: where they would be drawn, if they would be. */
export type Act = (m: CrewModel, dt: number, there: Footing | null) => void;
/** Where someone outside is drawn this frame: middle of the body relative to their planet, and attitude. */
export interface Shown {
  /** Swimming: how much lower than the sim has them, m. */
  low?: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
}

/** Done with a canopy or a flag: its shapes go, and the materials made for it alone (userData.own), once any replacement has been drawn. */
function scrap(g: THREE.Object3D) {
  freeObjects(g);
  g.removeFromParent();
  setTimeout(
    () =>
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        const mat = m.material as THREE.MeshStandardMaterial | undefined;
        m.geometry?.dispose();
        if (mat && o.userData.own) {
          mat.map?.dispose();
          mat.dispose();
        }
      }),
    3000,
  );
}

/** p: the middle of a body, so far over its soles. */
const footing = (p: Vec3, q: Quat, over: number): Footing => ({
  p: new THREE.Vector3(...add(p, scale(qRotate(q, [0, 1, 0]), -over))),
  q: new THREE.Quaternion(...q),
});

/** The crew outside, and the flags they have planted. */
export class CrewView {
  readonly group = new THREE.Group();
  private readonly models = new Map<string, CrewModel>();
  private readonly canopies = new Map<string, THREE.Group>();
  private readonly flagAt = new Map<Flag, THREE.Group>();
  private readonly lying = new LyingView();
  /** How those outside feel. */
  readonly moods = new Map<string, Mood>();
  /** The camera, in the scene. */
  eyes: THREE.Matrix4 | null = null;
  private readonly speed = new Map<string, number>();
  private readonly sizes = new Map<string, number>();
  private readonly pops = new Map<string, number>();
  private readonly steps = new Map<string, number>();
  /** A boot came down: side 1 is their left (+X), v how fast they go. */
  onStep: ((e: EvaSnap, side: 1 | -1, v: number) => void) | null = null;

  /** Where those who are about are drawn, in the scene; whoever wears the headset too. */
  spots() {
    return [...this.models]
      .filter(([id, m]) => m.group.visible || id === this.worn)
      .map(([, m]) => m.group.getWorldPosition(new THREE.Vector3()));
  }
  /** A new flight: everyone in it, built now so stepping outside doesn't stall. */
  setCrew(ids: string[]) {
    for (const m of this.models.values()) {
      freeObjects(m.group);
      m.dispose();
    }
    for (const c of this.canopies.values()) scrap(c);
    this.models.clear();
    this.canopies.clear();
    ids.forEach((id) => this.make(id));
  }
  /** Somebody who may be among those outside from now on. */
  have(id: string) {
    this.make(id);
  }
  private make(id: string) {
    const c = crewMember(id);
    if (!c || this.models.has(id)) return;
    const m = new CrewModel(c);
    const p = crewCanopy(getAccent());
    m.group.visible = p.visible = false;
    this.models.set(id, m);
    this.canopies.set(id, p);
    this.group.add(m.group, p);
  }
  /** Whoever has the welding tool out, and what it points at (relative to the view's centre; null: nothing). */
  tool: { id: string; at: Vec3 | null } | null = null;
  private yaw = 0;
  muzzle(): THREE.Vector3 | null {
    const m = this.tool && this.models.get(this.tool.id);
    if (!m?.group.visible) return null;
    m.group.updateMatrixWorld(true);
    return m.muzzleAt(new THREE.Vector3());
  }
  /** Whom a cut scene has now. */
  readonly acts = new Map<string, Act>();
  /** Outside, and placed though the map hides them: a shot can begin from it. */
  private readonly placed = new Set<string>();
  /** Where they are drawn, if they are, or would be but for the map. */
  footing(id: string): Footing | null {
    const g = this.models.get(id)?.group;
    return g && (g.visible || id === this.worn || this.placed.has(id))
      ? { p: g.position.clone(), q: g.quaternion.clone() }
      : null;
  }
  private act(id: string, m: CrewModel, dt: number, there: Footing | null) {
    m.group.visible = true;
    this.canopies.get(id)!.visible = false;
    m.group.scale.setScalar(this.sizes.get(id) ?? m.group.scale.x);
    this.pops.set(id, 1);
    m.lampOn = m.toolOn = false;
    this.acts.get(id)!(m, dt, there);
  }
  /** Who is the player in VR: their body is another one (vrAvatar.ts). */
  worn: string | null = null;
  play(id: string, g: Gesture) {
    this.models.get(id)?.play(g);
  }
  /** The head of somebody outside, in the scene. */
  headOf(id: string): THREE.Vector3 | null {
    const g = this.models.get(id)?.group;
    return g && (g.visible || id === this.worn)
      ? g.localToWorld(new THREE.Vector3(0, 1.1, 0))
      : null;
  }
  /** Who is under a ray, of our own. */
  pick(ray: THREE.Raycaster): string | null {
    let best: string | null = null;
    let bd = Infinity;
    for (const [id, m] of this.models) {
      const d =
        m.group.visible && !isGuest(id)
          ? ray.intersectObject(m.group, true)[0]?.distance
          : undefined;
      if (d !== undefined && d < bd) {
        bd = d;
        best = id;
      }
    }
    return best;
  }
  gesturing(id: string) {
    return !!this.models.get(id)?.busy;
  }

  /**
   * The pose at dt past the snapshot, worked out the same way as the ship's (rails, flight or landed), so
   * the two keep still against each other.
   */
  static shown(
    e: EvaSnap,
    t: number,
    dt: number,
    ship: { r: Vec3; v: Vec3; q: Quat; rails: boolean },
  ): Shown {
    const B = BODIES[e.body];
    if (e.at)
      return {
        r: add(ship.r, qRotate(ship.q, e.at.p)),
        v: ship.v,
        q: qmul(ship.q, e.at.q),
      };
    if (e.mode === "ground" || e.mode === "swim") {
      const a = (2 * Math.PI * dt) / B.rotationPeriod;
      const r = turnedAbout(B, add(e.r, scale(atWorld(B, t, e.gv), dt)), a);
      const low = e.mode === "swim" ? sunk(e, t) : 0;
      return {
        r: add(r, scale(norm(r), -low)),
        low,
        v: e.v,
        q: qmul(qAbout(B, a), e.q),
      };
    }
    if (ship.rails) {
      const s = propagate(e.r, e.v, dt, B.mu);
      return { ...s, q: e.q };
    }
    return { r: add(e.r, scale(e.v, dt)), v: e.v, q: e.q };
  }

  /** at: each one's place relative to the view's centre, and how fast they go against the ground and air. */
  update(
    dt: number,
    out: EvaSnap[],
    at: Map<string, { p: Vec3; q: Quat; up: Vec3; alt: number; fall: number }>,
    mapMode: boolean,
    active: string | null = null,
    still = new Map<string, Still>(),
  ) {
    if (!mapMode) for (const id of still.keys()) this.make(id);
    const close = Q().faces;
    const eye = new THREE.Vector3();
    if (this.eyes) eye.setFromMatrixPosition(this.eyes);
    for (const [id, m] of this.models) {
      if (m.group.visible) {
        const far = m.group.position.distanceTo(eye);
        m.fine = far < (m.fine ? close * 1.15 : close);
      }
      const at0 = mapMode ? undefined : still.get(id);
      const w = at.get(id);
      const acts = !mapMode && this.acts.has(id);
      if (acts && (w || !at0)) {
        this.act(id, m, dt, w ? footing(w.p, w.q, HALF) : null);
        continue;
      }
      if (at0 && !out.some((x) => x.id === id)) {
        m.group.visible = true;
        this.canopies.get(id)!.visible = false;
        m.group.scale.setScalar(this.sizes.get(id) ?? m.group.scale.x);
        this.pops.set(id, 1);
        // Small or tall, it is the seat they sit on.
        const s = m.group.scale.x;
        const down = at0.as === "sit" ? HALF - SEAT + BODY.seat * s : HALF;
        const there = footing(at0.p, at0.q, down);
        if (acts) {
          this.act(id, m, dt, there);
          continue;
        }
        m.group.position.copy(there.p);
        m.group.quaternion.copy(there.q);
        m.lampOn = m.toolOn = false;
        m.pose(dt, {
          move: at0.as,
          speed: 0,
          mood: "calm",
          stick: at0.stick,
          throttle: at0.throttle,
          speech: speechOf(id, dt),
        });
        continue;
      }
      const e = out.find((x) => x.id === id);
      const can = this.canopies.get(id)!;
      const was = m.group.visible;
      m.group.visible = !!e && !!w && !mapMode;
      // Out of the hatch in a blink: they pop up to size.
      if (m.group.visible) {
        const full = this.sizes.get(id) ?? m.group.scale.x;
        const k = Math.min(
          1,
          was ? (this.pops.get(id) ?? 1) + dt / 0.22 : 0.25,
        );
        this.sizes.set(id, full);
        this.pops.set(id, k);
        m.group.scale.setScalar(
          full * (1 - (1 - k) ** 3) * (faded.get(id) ?? 1),
        );
      }
      can.visible = m.group.visible && !!e && e.chute > 0;
      if (id === this.worn) m.group.visible = false;
      this.placed.delete(id);
      if (!e || !w) continue;
      const body = qRotate(w.q, [0, 1, 0]);
      const feet = add(w.p, scale(body, -HALF));
      m.group.position.set(...feet);
      m.group.quaternion.set(...w.q);
      if (mapMode) {
        this.placed.add(id);
        continue;
      }
      const want =
        e.mode === "ladder" ? 0 : e.hull ? (e.drift ?? 0) : len(e.gv);
      const v =
        (this.speed.get(id) ?? 0) +
        (want - (this.speed.get(id) ?? 0)) * Math.min(1, dt * 10);
      this.speed.set(id, v);
      const near = w.alt < 30;
      const thrust = len(e.jet);
      const move: Move =
        e.mode === "ladder"
          ? "ladder"
          : e.mode === "tumble"
            ? "tumble"
            : e.mode === "swim"
              ? "swim"
              : e.down
                ? "rise"
                : e.mode === "ground" || e.hull
                  ? v > 0.15
                    ? "walk"
                    : "stand"
                  : e.chute > 0
                    ? "chute"
                    : near && !thrust
                      ? "air"
                      : "fly";
      const mood: Mood =
        e.mode === "tumble"
          ? "panic"
          : e.mode === "free" && e.chute === 0 && w.fall > 14 && w.alt < 3000
            ? "panic"
            : thrust > 0.1
              ? "focus"
              : e.mode === "free" && !e.hull
                ? "wow"
                : m.busy
                  ? "happy"
                  : "calm";
      m.lampOn = e.lamp;
      m.jetOn = wears(e, "jet");
      m.controls.update(dt, e.pack);
      const tool = this.tool?.id === id ? this.tool : null;
      m.toolOn = !!tool;
      let aim: Vec3 | undefined;
      if (tool) {
        const q = w.q;
        const to =
          tool.at &&
          qRotate(
            [-q[0], -q[1], -q[2], q[3]],
            sub(tool.at, add(w.p, scale(body, 0.1))),
          );
        // They turn to face it, unless their feet or hands are busy.
        const want =
          to && move !== "walk" && move !== "ladder" && move !== "swim"
            ? Math.atan2(to[0], to[2])
            : 0;
        const d = want - this.yaw;
        this.yaw +=
          Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-dt * 9));
        m.group.quaternion.multiply(
          new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            this.yaw,
          ),
        );
        if (to) aim = rotY(to, -this.yaw);
      }
      this.moods.set(id, tool ? "focus" : mood);
      m.pose(dt, {
        move,
        speed: v,
        mood: tool ? "focus" : mood,
        jet: e.jet,
        climb: e.climb,
        up: e.down ? 1 - e.down / GET_UP : undefined,
        aim,
        speech: m.group.visible ? speechOf(id, dt) : undefined,
      });
      wearLimbs(id, m, dt);
      if (move === "walk" && m.steps !== (this.steps.get(id) ?? m.steps))
        this.onStep?.(e, m.steps % 2 ? 1 : -1, v);
      this.steps.set(id, m.steps);
      if (e.lamp) {
        m.group.updateMatrixWorld(true);
        const p = new THREE.Vector3();
        const d = new THREE.Vector3();
        m.lamp(p, d);
        if (id === active || !out.some((x) => x.id === active && x.lamp)) {
          claimBeam(
            p.clone().addScaledVector(d, 0.15),
            d.clone(),
            0xfff1d6,
            260,
          );
        }
        claimPoint(p.addScaledVector(d, 0.9), 0xfff1d6, 3, 10); // and a little spill around them
      }
      if (can.visible) {
        const open = Math.max(0.12, Math.sqrt(e.chute));
        m.group.updateMatrixWorld(true);
        const left = m.shoulder(0, new THREE.Vector3());
        const right = m.shoulder(1, new THREE.Vector3());
        can.position.lerpVectors(left, right, 0.5);
        // Upright, and turned as they are.
        can.quaternion
          .setFromUnitVectors(
            new THREE.Vector3(...body),
            new THREE.Vector3(...w.up),
          )
          .multiply(m.group.quaternion);
        can.scale.set(open, 0.6 + 0.4 * open, open);
        hangFrom(can, left, right);
      }
    }
  }

  // ---- Flags --------------------------------------------------------------------------------------
  plant(f: Flag) {
    flags.push(f);
    if (flags.length > 60) {
      const i = flags.findIndex((x) => !x.plaque);
      if (i >= 0) flags.splice(i, 1);
    }
    keep(flags);
  }
  /** The plaques of the bases there are. */
  plaques(): (Flag & { plaque: NonNullable<Flag["plaque"]> })[] {
    return flags.filter(
      (f): f is Flag & { plaque: NonNullable<Flag["plaque"]> } => !!f.plaque,
    );
  }
  /** Their bases are gone, and so are they. */
  dropPlaques(sites: string[]) {
    if (!flags.some((f) => f.plaque && sites.includes(f.plaque.site))) return;
    flags = flags.filter((f) => !f.plaque || !sites.includes(f.plaque.site));
    keep(flags);
  }
  /** Pull up the flag nearest to a spot, if there is one within reach. */
  takeDown(body: number, at: Vec3): Flag | null {
    const f = this.nearFlag(body, at);
    if (f && !f.plaque) {
      flags = flags.filter((x) => x !== f);
      keep(flags);
    }
    return f;
  }
  nearFlag(body: number, at: Vec3) {
    return (
      flags.find((f) => f.body === body && len(sub(f.at, at)) < 1.6) ?? null
    );
  }
  /** Every flag stands on the ground as it is now: that can have changed since it was planted. */
  settleFlags() {
    settleLying();
    for (const f of flags) {
      const d = norm(f.at);
      const R = BODIES[f.body].radius;
      f.at = scale(d, R + surfaceHeight(f.body, d, R));
    }
  }
  /** Flags within a few km of the view. rel: a place in the body's frame → relative to the view's centre. */
  drawFlags(
    body: number,
    view: Vec3,
    spinNow: number,
    rel: (r: Vec3) => Vec3,
    mapMode: boolean,
  ) {
    if (!this.lying.group.parent) this.group.add(this.lying.group);
    this.lying.draw(body, view, spinNow, rel, mapMode);
    for (const f of flags) {
      const near = !mapMode && f.body === body && len(sub(f.at, view)) < 3000;
      let g = this.flagAt.get(f);
      if (!near) {
        if (g) g.visible = false;
        continue;
      }
      if (!g) {
        g = f.plaque ? buildPlaque(f.color, f.plaque.text) : buildFlag(f.color);
        this.flagAt.set(f, g);
        this.group.add(g);
      }
      g.visible = true;
      const lamp = g.userData.lamp as THREE.Object3D | undefined;
      if (lamp) lamp.visible = performance.now() % 1600 < 220;
      const up = norm(f.at);
      const x = new THREE.Vector3(
        ...norm(
          sub(
            f.face,
            scale(
              up,
              f.face[0] * up[0] + f.face[1] * up[1] + f.face[2] * up[2],
            ),
          ),
        ),
      );
      const y = new THREE.Vector3(...up);
      g.position.set(...rel(fixedToWorld(BODIES[body], f.at, spinNow)));
      g.quaternion.setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(
          x,
          y,
          new THREE.Vector3().crossVectors(x, y),
        ),
      );
      g.quaternion.premultiply(quatOf(BODIES[body], spinNow));
    }
    for (const [f, g] of this.flagAt) {
      if (!flags.includes(f)) {
        scrap(g);
        this.flagAt.delete(f);
      }
    }
  }
}
