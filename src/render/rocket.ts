import { Followers } from "./followers";
import { poseShip } from "../vessel/pose";
import { FloatBags } from "./floatBags";
import { setGhost } from "./seeThrough";
import {
  apart,
  castAsOne,
  drawAsOne,
  keptAsOne,
  lookOf,
  plainFrom,
} from "./merge";
import { flownSeen, markPaint } from "./oneCoat";
import { strongly } from "./vivid";
import { glarePx } from "./detail";
import { LampHalo } from "./lampHalo";
import { LOST_BLUE, lost } from "./lostTint";
import type { LightType } from "../vessel/catalog";
import * as THREE from "three/webgpu";
import { CAPSULES } from "./capsuleSpec";
import { cabinOf, isOpen } from "./openCabin";
import {
  claimPoint,
  claimSpot,
  glowFade,
  lampEye,
  type Tail,
} from "./sharedLights";
import { fueled } from "../vessel/feed";
import { RcsFx } from "./rcsFx";
import type { ModuleStates } from "../modules/types";

/** RCS quad housing: a small dark block on the pod's side (shared by all vessels). */
import { isProbe, soundIn, partDef, tempLimit } from "../vessel/catalog";
import { isComputer, isGear } from "../vessel/breaking";
import {
  CPart,
  Compiled,
  attachedAt,
  chuteAt,
  orient,
  seatRadius,
} from "../vessel/craft";
import { hotColor } from "./plasma";
import { HeatChunks } from "./heatChunks";
import type { Snapshot } from "../sim/protocol";
import {
  buildFairing,
  openFairing,
  buildPart,
  buildShroud,
  canopyMaterial,
  pieceGroups,
  rcsQuad,
  seatPack,
  setCabinLights,
  tiltOf,
  ventPlate,
} from "./partmesh";
import { wornBy } from "./paints";
import { comesLater } from "./ahead";
import { DISH } from "./partshapes";
import { fxMaterial, toFx } from "./fx";
import { freeObjects } from "./free";
import { foldWheel, poseModel, rollModel, spinRotors } from "./models";
import { drive, glowerOf, type Glower } from "./glow";
import { turnOf, wheelsOf } from "../sim/wheels";
import { ventsOf } from "../sim/boiloff";
import { aimParts, type Aimed } from "./aim";
import type { Where } from "../sim/aims";
import type { Quat } from "../sim/vec";
import { modulePose } from "../modules";
import { ChuteCloth, spreadCloths, type ChuteAir } from "./chuteCloth";
import type { Burning, Plume } from "./plume";
import { Flames, light, type Fire } from "./flames";
import {
  releasePlasma,
  releasePlume,
  releaseVapor,
  takePlasma,
  takePlume,
  takeVapor,
} from "./effectPool";
import type { Shoulder } from "./vapor";
import { exp, length, smoothstep, uniform, uv } from "three/tsl";

/** A lamp on the craft: a glare sprite (and, for floodlights, a real spotlight). */
interface Lamp {
  type: LightType;
  sprite: THREE.Sprite;
  uI: { value: number };
  dir: THREE.Vector3;
  color: string;
  /** The glare's colour as it is drawn: the lamp's own, or blue (lostTint.ts). */
  tint: THREE.Color;
  phase: number;
  lens: THREE.Mesh;
  halo: LampHalo;
}
const STROBE_PERIOD = 1.3;
const CROSSES = 0.6; // s the glow of re-entry takes from one end of a ship to the other
/** A lamp's real light: its strength (candela), cone (rad; undefined: the usual) and whether it is a soft one. */
const BEAMS: Record<string, [number, number | undefined, boolean?]> = {
  landing: [450, undefined],
  flood: [600, 1.1, true],
  dock: [300, 0.3],
};
const _attach = new THREE.Vector3();
const _jd = new THREE.Vector3();

/** RCS quads round a pod's side (the sim gives pods monopropellant thrusters); none for any other part. */
export function podQuads(p: CPart) {
  // High on the cone, clear of the hatch, ladder and windows, set 45° round from them; the
  // quad leans back with the wall so it sits on it.
  const d = partDef(p.def);
  const cap = CAPSULES[p.def];
  const f = 0.76;
  const y = p.pos[1] + d.h * f;
  if (!cap && !isProbe(d)) return [];
  // Radius of the hull at that height (the capsule's cone, see buildCapsule), plate flush on it.
  const rr =
    (cap ? cap.coneR(d.h * f) : d.rBot + (d.rTop - d.rBot) * f) + 0.045;
  const lean = cap ? Math.atan2(cap.taper * d.rBot, 0.74 * d.h) : 0;
  return [0, 1, 2, 3].map((i) => {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const at = new THREE.Vector3(p.pos[0], y, p.pos[2]).addScaledVector(u, rr);
    const q = rcsQuad();
    q.position.copy(at);
    q.rotation.y = -a;
    q.rotateZ(lean);
    if (p.pitch || p.roll) {
      // a docked ship's, lying any way round
      const o = new THREE.Vector3(...p.pos);
      const turn = tiltOf(p);
      at.sub(o).applyQuaternion(turn).add(o);
      q.position.copy(at);
      q.quaternion.premultiply(turn);
    }
    return { q, at };
  });
}

/** Turn a docking spotlight's head to look the way the nearest docking port faces (a free one, if there is one). */
function aimAtPort(g: THREE.Object3D, p: CPart, c: Compiled) {
  const head = g.getObjectByName("lampHead");
  const lens = g.getObjectByName("lightLens");
  const free = c.ports.filter((x) => !x.by.length);
  const ports = free.length ? free : c.ports;
  if (!head || !lens || !ports.length) return;
  const at = new THREE.Vector3(...p.pos);
  const far = (x: (typeof ports)[number]) =>
    at.distanceTo(new THREE.Vector3(...x.at));
  const port = ports.reduce((a, b) => (far(b) < far(a) ? b : a));
  const axis = new THREE.Vector3(...port.axis)
    .applyQuaternion(g.quaternion.clone().invert())
    .normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    axis,
  );
  head.quaternion.premultiply(turn);
  lens.position.sub(head.position).applyQuaternion(turn).add(head.position);
  lens.quaternion.premultiply(turn);
}

/** A broken part, seen from outside: knocked out of line, or a wheel folded away. (A leg folds by its own joint: its deploy module says how far.) A computer shows nothing. */
export function breakPart(o: THREE.Object3D, p: CPart) {
  const d = partDef(p.def);
  if (d.tire) foldWheel(o, p);
  else if (!isComputer(d) && !(isGear(d) && d.modules?.deploy)) {
    o.rotateZ(0.17);
    o.rotateX(0.14);
  }
}

/** A compiled craft in flight. Origin at the bottom of the attached stack. */
export interface PartHit {
  part: number | null;
  at: THREE.Vector3;
  n: THREE.Vector3;
  dist: number;
} // part null: something covers it
/** K: what is cooler doesn't glow. */
const GLOWS = 525;
/** Of parts (by index) and what covers them, the first a ray meets. */
export function nearestPart(
  ray: THREE.Raycaster,
  parts: (THREE.Object3D | null | undefined)[],
  covers: THREE.Object3D[] = [],
): PartHit | null {
  let best: PartHit | null = null;
  const take = (o: THREE.Object3D, part: number | null) => {
    const h = ray
      .intersectObject(o, true)
      .find(
        (x) => (x.object as THREE.Mesh).isMesh && x.face && x.object.visible,
      );
    if (h && (!best || h.distance < best.dist)) {
      best = {
        part,
        at: h.point,
        n: h.face!.normal.clone().transformDirection(h.object.matrixWorld),
        dist: h.distance,
      };
    }
  };
  parts.forEach((o, i) => {
    if (o) take(o, i);
  });
  for (const c of covers) take(c, null);
  return best;
}
/** A lamp's glare: a hot core and a soft halo; all of it scales with the lamp's current intensity. */
function glareMaterial(tint: THREE.Color, uI: ReturnType<typeof uniform>) {
  const mat = new THREE.SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const r = length(uv().sub(0.5)).mul(2);
  mat.colorNode = (uniform(tint) as any).mul(uI);
  mat.opacityNode = exp(r.mul(r).mul(-70))
    .add(exp(r.mul(r).mul(-8)).mul(0.22))
    .add(exp(r.mul(-5)).mul(0.06))
    .mul(smoothstep(1, 0.8, r));
  return strongly(mat);
}
/** dir: the way the lamp faces, in its part's axes. */
function glareOn(
  part: THREE.Object3D,
  lens: THREE.Object3D,
  type: LightType,
  mat: THREE.SpriteNodeMaterial,
) {
  const flat = type === "landing" || type === "flood" || type === "dock"; // a flat glass facing its own +Z; domes face +Y
  const dir = (flat ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0))
    .applyQuaternion(lens.quaternion)
    .normalize();
  const sprite = new THREE.Sprite(mat);
  // On the glass, just proud of it (so the housing doesn't hide it), not hovering out in front.
  sprite.position.copy(lens.position).addScaledVector(dir, flat ? 0.02 : 0.05);
  sprite.renderOrder = 5;
  sprite.visible = false;
  part.add(sprite);
  return { sprite, dir };
}

/** The flames of a ship nobody here flies (fleet.ts): at full throttle and straight, as no more is known of it. */
export class NearFire {
  private readonly group = new THREE.Group();
  private readonly fires = new Flames();
  private readonly lit: {
    own?: Fire;
    plume?: Plume;
    r: number;
    air: boolean;
  }[] = [];
  constructor(
    c: Compiled,
    s: { stageIdx: number; lost: readonly number[] },
    on: THREE.Object3D,
  ) {
    const k = s.stageIdx;
    for (const e of c.engines) {
      if (
        e.stage < 0 ||
        e.stage >= k ||
        !attachedAt(c, e.seg, k) ||
        s.lost.includes(e.part)
      )
        continue;
      const p = c.parts[e.part];
      const d = partDef(p.def);
      const at = e.modes?.[e.mode ?? 0];
      const air = !!(at ?? e).air;
      const own = this.fires.add(d, at?.id, p, tiltOf(p));
      if (own) {
        this.lit.push({ own, r: 0, air });
        continue;
      }
      for (const n of at?.nozzles ?? d.engine!.nozzles) {
        const plume = takePlume(
          at?.exhaust ??
            d.engine!.exhaust ??
            (e.throttleable ? "kerolox" : "solid"),
        );
        const o = orient(p, [n.x, 0, n.z]);
        plume.mesh.position.set(
          p.pos[0] + o[0],
          p.pos[1] + o[1],
          p.pos[2] + o[2],
        );
        plume.mesh.quaternion.copy(tiltOf(p));
        plume.mesh.visible = true;
        this.group.add(plume.mesh);
        this.lit.push({ plume, r: n.r, air });
      }
    }
    this.fires.hang(this.group);
    // (Their shaders are mostly there; one that isn't must not hold the page up.)
    for (const m of this.group.children)
      comesLater((m as THREE.Mesh).material as THREE.Material);
    on.add(this.group);
  }
  /** pressure: 1 at the home planet's sea level. */
  update(burning: boolean, pressure: number) {
    this.group.visible = burning;
    if (!burning) return;
    for (const f of this.lit) {
      const on = !f.air || pressure > 0.01; // (no jet burns in space)
      if (f.own) {
        f.own.on = on;
        f.own.throttle = 1;
      } else {
        f.plume!.mesh.visible = on;
        if (on) f.plume!.update(1, pressure, f.r);
      }
    }
    this.fires.update(pressure);
  }
  /** Before the ship's own geometry is disposed of: the plumes and the grid are not its. */
  dispose() {
    for (const f of this.lit) if (f.plume) releasePlume(f.plume);
    this.fires.dispose();
    this.group.removeFromParent();
  }
}

// The glare of those ships' lamps: one material a colour for all of them, as each new one holds the page a moment.
const nearSteady = uniform(0);
const nearFlash = uniform(0);
const glares = new Map<string, THREE.SpriteNodeMaterial>();
function nearGlare(color: string, flash: boolean) {
  const key = `${color}|${flash}`;
  let m = glares.get(key);
  if (!m) {
    m = comesLater(
      glareMaterial(new THREE.Color(color), flash ? nearFlash : nearSteady),
    );
    glares.set(key, m);
  }
  return m;
}
const _lamp = new THREE.Vector3();

/** The lamps of such a ship: their bulbs glow, and light nothing round them. */
export class NearLamps {
  private readonly lamps: {
    sprite: THREE.Sprite;
    lens: THREE.MeshBasicMaterial;
    color: string;
    flash: boolean;
  }[] = [];
  constructor(
    c: Compiled,
    body: THREE.Object3D,
    /** false: the glass is dark. */ lit: boolean,
    legs: boolean,
  ) {
    for (const o of [...body.children]) {
      const i = o.userData.part as number | undefined;
      if (i === undefined) continue;
      const p = c.parts[i];
      const d = partDef(p.def);
      const lens = o.getObjectByName("lightLens") as THREE.Mesh | undefined;
      if (!d.light || !lens?.isMesh) continue;
      const { type } = d.light;
      if (type === "dock") aimAtPort(o, p, c);
      const glass = lens.material as THREE.MeshBasicMaterial;
      if (!lit || (type === "landing" && !legs)) {
        glass.color.set(0x3a3d42);
        continue;
      }
      if (type === "strip") continue; // a strip only glows
      const color = p.color ?? d.light.color;
      const flash = type === "strobe";
      const { sprite } = glareOn(o, lens, type, nearGlare(color, flash));
      sprite.raycast = () => {}; // (no part to be picked, and a ray asks a sprite for a camera)
      this.lamps.push({ sprite, lens: glass, color, flash });
    }
  }
  update(camera: THREE.PerspectiveCamera, night: number) {
    nearSteady.value = 2.8 * (0.3 + 0.7 * night);
    nearFlash.value = 9 * (0.3 + 0.7 * night);
    const ph = (performance.now() / 1000) % STROBE_PERIOD;
    const flashing = ph < 0.05 || (ph > 0.15 && ph < 0.2);
    const px = glarePx(camera.fov);
    for (const l of this.lamps) {
      if (l.flash) l.lens.color.set(flashing ? l.color : 0x3a3d42);
      const dist = l.sprite.getWorldPosition(_lamp).distanceTo(camera.position);
      const k = l.flash && !flashing ? 0 : glowFade(dist);
      l.sprite.visible = k > 0;
      if (k) l.sprite.scale.setScalar((l.flash ? 34 : 18) * k * px * dist);
    }
  }
}

/** Frames a stage has to lie still before it is drawn as one again. */
const STILL = 30;
/** Where a stage's parts are and how they are turned, as one number: another, and one of them has moved. */
function poseOf(g: THREE.Object3D) {
  let x = 0;
  for (const { position: p, quaternion: q } of g.children)
    x += p.x + 2 * p.y + 3 * p.z + 5 * q.x + 7 * q.y + 11 * q.z + 13 * q.w;
  return x;
}
/** What keptAsOne goes by, of the pieces drawn as one and what they hang on, as one number: another, and it has to look. */
function stateOf({ nodes, looks }: Taken) {
  let x = 0;
  let n = 1; // (a weight for each: what two mirrored pieces do must not cancel out)
  for (const o of nodes) {
    const { position: p, quaternion: q, scale: z } = o;
    let y = p.x + 2 * p.y + 3 * p.z + 5 * q.x + 7 * q.y + 11 * q.z + 13 * q.w;
    y += 17 * z.x + 19 * z.y + 23 * z.z + (o.visible ? 29 : 0);
    if (o.parent) y += 31 * o.parent.id;
    const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    if (m.isMesh) {
      const at = m.geometry.attributes.position as THREE.BufferAttribute;
      y += 37 * m.geometry.id + 41 * m.material.id + 43 * at.version;
    }
    x += y * n++;
  }
  for (const m of looks) {
    const { r, g, b } = m.color;
    x += (r + 2 * g + 3 * b + 5 * m.roughness + 7 * m.metalness) * n++;
  }
  return x;
}
/** Of a stage drawn as one: its pieces and what they hang on, their own looks where those are paints, and stateOf them when last looked at. */
interface Taken {
  nodes: THREE.Object3D[];
  looks: THREE.MeshStandardMaterial[];
  state: number;
}
const _look = new THREE.Vector3();
const BOX_RAY = new THREE.Ray();
const BOX_INV = new THREE.Matrix4();
const BOX_AT = new THREE.Vector3();
/** The box round all that is drawn of something, in its own axes; kept in `boxes`. */
export function boxOf(
  o: THREE.Object3D,
  boxes: WeakMap<THREE.Object3D, THREE.Box3>,
) {
  let b = boxes.get(o);
  if (!b) {
    b = new THREE.Box3();
    const inv = o.matrixWorld.clone().invert();
    const one = new THREE.Box3();
    o.traverse((x) => {
      const g = (x as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (!g || !(x as THREE.Mesh).isMesh) return;
      if (!g.boundingBox) g.computeBoundingBox();
      b!.union(
        one
          .copy(g.boundingBox!)
          .applyMatrix4(inv.clone().multiply(x.matrixWorld)),
      );
    });
    boxes.set(o, b);
  }
  return b;
}

export class RocketView {
  readonly group = new THREE.Group();
  /** Where a point of craft space is in the group. */
  inGroup(p: readonly number[]) {
    return new THREE.Vector3(p[0], p[1], p[2]).add(this.stack.position);
  }
  private readonly stack = new THREE.Group();
  private readonly rcsFx = new RcsFx();
  private readonly segGroups: THREE.Group[];
  private readonly partMeshes: THREE.Object3D[] = [];
  /** Parts whose glow follows the engine's throttle, by part; and those that follow how hot they are. Most ships have none. */
  private readonly burning = new Map<number, Glower>();
  private readonly lit = new Map<number, number>();
  /** The battery is flat: electric engines don't burn. */
  unfed = false;
  private readonly heating: { gl: Glower; y: number; limit: number }[] = [];
  private readonly aimed: Aimed[] = [];
  /** mode: of an engine with several, the one these plumes are of: only they show while it runs in it. own: the flames its part brings, drawn in place of the plume. */
  private readonly flames: {
    eng: number;
    plume: Plume;
    r: number;
    tilt: THREE.Quaternion | null;
    mode?: number;
    own?: Fire;
    sound: Burning["sound"];
  }[] = [];
  private readonly fires = new Flames();
  private readonly canopies: THREE.Group[] = [];
  private readonly cloths: ChuteCloth[] = [];
  private readonly air: ChuteAir = {
    vAir: new THREE.Vector3(),
    up: new THREE.Vector3(0, 1, 0),
    fill: 0,
    landed: false,
    sea: null,
    thrustAcc: 0,
    hits: 0,
  };
  /** Steerable fins: what turns, and the torque its lift makes (unit, vessel axes). */
  private readonly rotors: { o: THREE.Object3D; part: number }[] = [];
  private readonly blades: { o: THREE.Object3D; part: number }[] = [];
  private readonly finPivots: { o: THREE.Object3D; k: number; s: number }[] =
    [];
  private readonly lamps: Lamp[] = [];
  /** The biggest burning plume's far end, in vessel axes (y along the nose), for the smoke trail. */
  exhaust: Burning | null = null;
  private readonly vapor = takeVapor();
  private shoulderK = -1;
  private shoulders: [nose: Shoulder, tail: Shoulder] | null = null;
  /** Where the oncoming air comes from, vessel axes. */
  private readonly oncoming = new THREE.Vector3(0, 1, 0);
  /** (a shot of the first glow asks it for a shower of sparks) */
  /** The glow of re-entry at the tail and at the nose: the one fades as the other comes, as the ship swings round. */
  readonly plasmas = [takePlasma(), takePlasma()];
  private noseward: number | null = null; // 0: the tail meets the air, 1: the nose
  private flux = 0; // the sim's, eased: it jumps with the end that leads
  private heatT = 0; // the game's clock when last drawn
  /** The heat shield's glowing chunks, swept back along the hull. */
  private readonly chunks: HeatChunks;
  /** Incandescent tail face, coloured by skin temperature: a heat shield's own dish (unit radius and rise), flattened on a flat end. */
  private readonly hotFace = new THREE.Mesh(
    new THREE.LatheGeometry(
      DISH.profile().map(([r, y]) => new THREE.Vector2(r, y)),
      48,
    ),
    // On the effects layer, like the plasma: in the world pass the sky hazed it as whatever lay behind.
    fxMaterial(
      new THREE.MeshBasicMaterial({
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
      "add",
    ),
  );

  /** What goes along with a part when a joint moves it. */
  private readonly along: Followers;
  /** Round a capsule's nose in the water. */
  readonly bags: FloatBags;
  constructor(private c: Compiled) {
    this.group.userData.placed = true; // (its cabin and parts are asked for where they are though hidden: hidden.ts)
    this.bags = new FloatBags(c, this.stack, (i) => this.fitted(i));
    this.along = new Followers(c);
    this.segGroups = pieceGroups(c);
    const midY = (c.top[0] + c.bottom[0]) / 2;
    // Fins, then airbrakes: as their angles come.
    // (one with a fin across its tip is there twice, as the sim has it: plane.ts surfacesOf)
    const turning = c.parts.flatMap((q) => {
      const f = partDef(q.def).fin;
      return !f ? [] : f.ends ? [q, q] : [q];
    });
    turning.push(...c.parts.filter((q) => partDef(q.def).airbrake));
    const wears = wornBy(c);
    for (const p of c.parts) {
      const d = partDef(p.def);
      const m = buildPart(d, wears(p), p);
      if (d.shape === "sidepack" && p.on !== undefined)
        seatPack(m, d, seatRadius(p, c.parts[p.on]));
      m.position.set(...p.pos);
      m.rotation.set(p.pitch, p.rot, p.roll, "YXZ");
      if (d.ladder) m.userData.ladder = d.ladder; // (render/scene/ladderScene.ts)
      const lens = m.getObjectByName("lightLens");
      if (d.light?.type === "dock") aimAtPort(m, p, c);
      if (d.light && (lens as THREE.Mesh | undefined)?.isMesh) {
        this.addLamp(m, lens!, d.light.type, p.color ?? d.light.color);
      }
      this.segGroups[p.seg].add(m);
      for (const vent of ventsOf(p, c.pools[p.pool]?.fuel)) {
        const plate = ventPlate(Math.min(0.2, Math.max(0.1, vent.r * 0.22)));
        plate.position.set(...vent.at);
        plate.rotation.y = -vent.a;
        m.add(plate);
      }
      if (d.point) this.aimed.push({ o: m, d, i: this.partMeshes.length });
      const lit = d.glow && glowerOf(m);
      if (lit?.drives.has("throttle"))
        this.burning.set(this.partMeshes.length, lit);
      if (lit?.drives.has("heat"))
        this.heating.push({ gl: lit, y: p.pos[1], limit: tempLimit(d, "top") });
      this.partMeshes.push(m);
      this.own.add(m);
      const shown = () => this.segGroups[p.seg].visible && m.visible;
      const along = { on: this.along, part: this.partMeshes.length - 1 };
      if (d.rcs) this.rcsFx.addPart(p, midY, this.fires, shown, along, lit);
      if (d.rotors) this.rotors.push({ o: m, part: c.parts.indexOf(p) });
      const blades = m.getObjectByName("blades");
      if (blades) this.blades.push({ o: blades, part: c.parts.indexOf(p) });
      m.traverse((o) => {
        if (o.name.startsWith("finPivot"))
          this.finPivots.push({ o, k: turning.indexOf(p), s: 1 }); // (the second in a model is finPivot_1)
        else if (o.name.startsWith("endPivot"))
          this.finPivots.push({
            o,
            k: turning.indexOf(p) + 1,
            s: o.name.endsWith("Down") ? -1 : 1,
          }); // the rudder on its tip, which goes up from one side of it or the other
        else if (o.name.startsWith("brakePivot"))
          this.finPivots.push({
            o,
            k: turning.lastIndexOf(p),
            s: o.name.endsWith("B") ? -1 : 1,
          }); // a rudder that opens in two halves to brake: its part is a fin and an airbrake both, the brake after
      });
      // (An open cockpit is drawn from its part's own pieces, by whoever sits in it: interiors.ts shellOf.)
      const cabin = d.crew && cabinOf(d);
      if (cabin && !isOpen(cabin)) this.wholes.push(m);
      m.traverse((o) => {
        if (this.finPivots.some((f) => f.o === o)) this.wholes.push(o);
      });
      for (const { q, at } of podQuads(p)) {
        this.segGroups[p.seg].add(q);
        this.own.add(q);
        this.along.object(along.part, q);
        this.rcsFx.addQuad(at, q.quaternion, midY, this.fires, shown, along);
        castAsOne(q);
      }
      castAsOne(m);
    }
    c.engines.forEach((e, i) => {
      const p = c.parts[e.part];
      const d = partDef(p.def);
      // An engine with modes has the plumes of each, and shows those of the one it runs in.
      (e.modes ?? [undefined]).forEach((m, k) => {
        const own = this.fires.add(d, m?.id, p, tiltOf(p));
        this.along.place(e.part, own?.place);
        for (const n of m?.nozzles ?? d.engine!.nozzles) {
          const plume = takePlume(
            m?.exhaust ??
              d.engine!.exhaust ??
              (e.throttleable ? "kerolox" : "solid"),
            !own,
          );
          const o = orient(p, [n.x, 0, n.z]);
          plume.mesh.position.set(
            p.pos[0] + o[0],
            p.pos[1] + o[1],
            p.pos[2] + o[2],
          );
          plume.mesh.visible = false;
          this.segGroups[e.seg].add(plume.mesh);
          this.along.object(e.part, plume.mesh);
          const flame: (typeof this.flames)[number] = {
            eng: i,
            plume,
            r: n.r,
            sound: soundIn(d, m?.id),
            tilt: p.pitch || p.roll ? tiltOf(p) : null,
            ...(m ? { mode: k } : {}),
            own,
          };
          this.flames.push(flame);
          this.along.then(e.part, () => {
            flame.tilt = tiltOf(c.parts[e.part]);
          });
        }
      });
    });
    this.fires.hang(this.stack);
    for (const f of c.fairings) {
      const g = buildFairing(f);
      this.covers.push({ mesh: g, seg: f.seg, kind: "fairing" });
      this.own.add(g);
      this.segGroups[f.seg].add(g);
    }
    for (const sh of c.shrouds) {
      const g = buildShroud(sh);
      this.covers.push({ mesh: g, seg: sh.seg, kind: "shroud" });
      this.own.add(g);
      this.segGroups[sh.seg].add(g);
    }
    for (const ch of c.chutes) {
      const p = c.parts[ch.part];
      const cloth = new ChuteCloth(ch.radius, canopyMaterial());
      const g = cloth.group;
      {
        const o = chuteAt(p);
        g.position.set(p.pos[0] + o[0], p.pos[1] + o[1], p.pos[2] + o[2]);
        const at = g.position.clone();
        this.along.point(ch.part, at);
        this.along.then(ch.part, () => g.position.copy(at)); // (the cloth hangs its own way)
      }
      this.cloths.push(cloth);
      g.visible = false;
      this.segGroups[ch.seg].add(g);
      this.canopies.push(g);
    }
    this.stack.add(...this.segGroups, this.vapor.mesh);
    this.group.add(this.stack);
    this.chunks = new HeatChunks(
      this.canopies,
      this.cloths,
      this.chuteF,
      this.stack,
      this.air,
    );
    toFx(this.hotFace);
    this.group.add(
      ...this.plasmas.map((p) => p.group),
      this.hotFace,
      this.chunks.mesh,
    );
  }

  /** Re-entry glow on the end meeting the airflow; upstream is the oncoming-air direction in vessel axes. */
  setHeat(
    dt: number,
    t: number,
    h: Snapshot["heat"],
    upstream: THREE.Vector3 | null,
    k: number,
    gear: boolean,
  ) {
    const c = this.c;
    if (upstream) this.oncoming.copy(upstream);
    if (this.broken) {
      this.hotFace.visible = false;
      this.chunks.clear();
      for (const p of this.plasmas) p.update(dt, 0, 0, null, 1);
      return;
    } // the wreck has its own fire
    const mid = (c.top[k] + c.bottom[k]) / 2;
    for (const x of this.heating) {
      drive(
        x.gl,
        "heat",
        ((x.y > mid ? h.top : h.bot) - GLOWS) / Math.max(1, x.limit - GLOWS),
        dt,
      );
    }
    const base = gear ? c.bottom[k] : c.bottomStowed[k];
    // By the game's clock, so that it takes as long on film as in play.
    const step = THREE.MathUtils.clamp(t - this.heatT, 0, 0.1) / CROSSES;
    this.heatT = t;
    const top = h.lead > 0;
    const want = top ? 1 : 0;
    this.noseward ??= want;
    this.noseward += THREE.MathUtils.clamp(want - this.noseward, -step, step);
    this.flux += (h.flux - this.flux) * Math.min(1, 2 * step);
    // The face at the tail glows with its own heat, whichever end leads.
    const face = c.heatBot[k];
    const glow = THREE.MathUtils.smoothstep(h.bot, 650, 1400);
    const tail = c.bottomStowed[k] - base;
    this.chunks.shed(
      dt,
      h,
      top,
      top ? c.heatTop[k] : face,
      tail,
      this.oncoming,
    );
    this.hotFace.visible = glow > 0.002; // a shield is flat; a nose isn't, and glows in the plasma's own film
    if (this.hotFace.visible) {
      const m = this.hotFace.material;
      hotColor(h.bot, m.color).multiplyScalar(1.2 + 1.3 * glow);
      m.opacity = Math.min(1, 0.35 + glow) * Math.min(1, 20 * glow);
      const r = face.id <= -2 ? (0.6 * face.rn) / 0.4 : face.rn; // fairing: rn is 0.4 × shell radius
      const rise = face.shield
        ? partDef(c.parts[face.id].def).h * DISH.rise
        : 1e-4;
      this.hotFace.scale.set(r * DISH.r, rise, r * DISH.r);
      this.hotFace.position.set(0, tail - 0.012, 0);
    }
    const R = Math.max(0.5, Math.sqrt(c.area[k] / Math.PI));
    const nose = this.noseward * this.noseward * (3 - 2 * this.noseward);
    this.plasmas.forEach((p, end) => {
      const share = end ? nose : 1 - nose;
      const edge = this.edges(k)[end ? 0 : 1];
      const tip = end ? c.top[k] : c.bottomStowed[k];
      const rn = (end ? c.heatTop : c.heatBot)[k].rn;
      p.group.position.set(0, end ? c.top[k] - base : tail, 0);
      p.update(
        dt,
        this.flux * share,
        650 + ((end ? h.top : h.bot) - 650) * share,
        share > 0 ? upstream : null,
        R,
        {
          R: edge.R,
          tip: THREE.MathUtils.clamp(rn / edge.R, 0.06, 1),
          L: Math.abs(tip - edge.y) / edge.R,
          taper: edge.taper,
          len: (c.top[k] - c.bottomStowed[k]) / edge.R,
          nose: !!end,
        },
      );
    });
  }

  private addLamp(
    part: THREE.Object3D,
    lens: THREE.Object3D,
    type: LightType,
    color: string,
  ) {
    const uI = uniform(0);
    const tint = new THREE.Color(color);
    const { sprite, dir } = glareOn(part, lens, type, glareMaterial(tint, uI));
    // Landing lamps light the ground through the shared spot (see sharedLights), claimed per frame.
    this.lamps.push({
      type,
      sprite,
      uI,
      dir,
      color,
      tint,
      phase: 0,
      lens: lens as THREE.Mesh,
      halo: new LampHalo(part, sprite.position, color),
    }); // beacons flash in step
  }

  /** Top of the full-width body (where the nose or fairing ogive starts) for stage k. */
  private shoulderAt(k: number) {
    const c = this.c;
    for (const f of c.fairings)
      if (attachedAt(c, f.seg, k)) return { y: f.y1, R: f.r };
    let R = 0;
    const axial = c.parts.filter(
      (p) => attachedAt(c, p.seg, k) && Math.hypot(p.pos[0], p.pos[2]) < 0.01,
    );
    for (const p of axial) {
      const d = partDef(p.def);
      R = Math.max(R, d.rTop, d.rBot);
    }
    let y = -Infinity;
    for (const p of axial) {
      const d = partDef(p.def);
      if (d.rTop >= 0.9 * R) y = Math.max(y, p.pos[1] + d.h);
      else if (d.rBot >= 0.9 * R) y = Math.max(y, p.pos[1]);
    }
    return { y: isFinite(y) ? y : 0, R: Math.max(R, 0.3) };
  }

  /** The widest edge as the air meets it, nose or tail first, for stage k. */
  private edgeFor(k: number, nose: boolean): Shoulder {
    const c = this.c;
    const top = this.shoulderAt(k);
    const R = top.R;
    const axial = c.parts
      .filter(
        (p) => attachedAt(c, p.seg, k) && Math.hypot(p.pos[0], p.pos[2]) < 0.01,
      )
      .map((p) => ({ y: p.pos[1], d: partDef(p.def) }));
    let y = top.y;
    if (!nose) {
      for (const { y: p, d } of axial)
        y = Math.min(
          y,
          d.rBot >= 0.9 * R ? p : d.rTop >= 0.9 * R ? p + d.h : y,
        );
    }
    // How far the hull has narrowed a radius and a half downstream.
    const to = y + (nose ? -1.5 : 1.5) * R;
    const on = axial.find(({ y: p, d }) => to >= p && to < p + d.h);
    const r = on
      ? on.d.rBot + ((on.d.rTop - on.d.rBot) * (to - on.y)) / on.d.h
      : nose
        ? R
        : 0.4 * R;
    return { y, R, taper: THREE.MathUtils.clamp((R - r) / (1.5 * R), 0, 0.5) };
  }

  private edges(k: number) {
    if (k !== this.shoulderK || !this.shoulders) {
      this.shoulderK = k;
      this.shoulders = [this.edgeFor(k, true), this.edgeFor(k, false)];
    }
    return this.shoulders;
  }

  /** Vapour cone near Mach 1 in moist air. */
  updateVapor(k: number, mach: number, humid: number, light: number) {
    this.fires.mach = mach;
    this.vapor.update(
      this.edges(k)[this.oncoming.y >= 0 ? 0 : 1],
      this.oncoming,
      mach,
      humid,
      light,
    );
  }

  /** Is a part still there to be seen? (Not staged away or torn off.) */
  fitted(i: number) {
    return (
      !this.broken &&
      this.segGroups[this.c.parts[i].seg].visible &&
      !this.torn.has(i)
    );
  }
  /** A part's mesh and the group that moves with its stage: the inside of a module is drawn there (ui/float.ts). */
  part(i: number) {
    return {
      mesh: this.partMeshes[i],
      seg: this.segGroups[this.c.parts[i].seg],
    };
  }

  /** The crew capsule the pilot sits in, while it is still whole and on the vessel; null otherwise. */
  cabin(): THREE.Object3D | null {
    const i = this.cabinPart();
    return i < 0 ? null : this.partMeshes[i];
  }

  /** Its part id, which says what the cabin looks like. */
  cabinDef() {
    return this.c.parts[this.cabinPart()]?.def ?? null;
  }

  /** That capsule's index into the craft's parts (its crew are the ones drawn inside), or -1. */
  cabinPart() {
    if (this.broken) return -1;
    const there = (p: CPart, k: number) =>
      this.partMeshes[k].visible && this.segGroups[p.seg].visible;
    const closed = this.c.parts.findIndex(
      (p, k) => CAPSULES[p.def] && there(p, k),
    );
    if (closed >= 0) return closed;
    // Where one flies from, before a cabin that only has seats.
    const kind = (p: CPart) => {
      const c = cabinOf(partDef(p.def));
      return c && "open" in c && c.open === "cab" ? 2 : c ? 1 : 0;
    };
    for (const want of [1, 2]) {
      const k = this.c.parts.findIndex(
        (p, k) => kind(p) === want && there(p, k),
      );
      if (k >= 0) return k;
    }
    return -1;
  }

  /** The doors in its fairings, 0..1 open: for the crew arm at the pad. */
  openDoors(open: number) {
    if (open === this.doors) return;
    this.doors = open;
    for (const c of this.covers)
      if (c.kind === "fairing") openFairing(c.mesh, open);
  }
  private doors = 0;
  /** The payload fairing closed round that capsule, in the capsule's own axes; null once it's gone (or never was). */
  shroudOf(capsule: THREE.Object3D) {
    const p = capsule.position;
    for (const [i, cv] of this.covers.entries()) {
      const f = cv.kind === "fairing" ? this.c.fairings[i] : undefined;
      if (!f || !cv.mesh.visible || !this.segGroups[cv.seg].visible) continue;
      const eye = p.y + 1.3;
      if (
        eye > f.y0 &&
        eye < f.y1 + f.nose &&
        Math.hypot(p.x - f.x, p.z - f.z) < f.r
      ) {
        return {
          x: f.x - p.x,
          y: f.y0 - p.y,
          z: f.z - p.z,
          r: f.r,
          h: f.y1 - f.y0,
          nose: f.nose,
          // (its door, while it stands open)
          door:
            f.door && this.doors > 0
              ? { ...f.door, y0: f.door.y0 - p.y, y1: f.door.y1 - p.y }
              : undefined,
        };
      }
    }
    return null;
  }

  /** Shells over other parts (payload fairings, then engine shrouds) and which are see-through. */
  readonly covers: {
    mesh: THREE.Object3D;
    seg: number;
    kind: "fairing" | "shroud";
  }[] = [];
  /**
   * Each stage is drawn as one shape a material (merge.ts drawAsOne): a ship of two hundred parts is a thousand draws
   * otherwise. false: every piece by itself, to compare the two.
   */
  asOne = true;
  /** By stage: put together, or looked at and found to have nothing to put together. */
  private readonly one: boolean[] = [];
  /** By stage: frames to wait before putting it together again, after something in it moved. */
  private readonly wait: number[] = [];
  /** By stage, while it waits: where its parts were a frame ago, as one number. */
  private readonly pose: number[] = [];
  /** By stage, while it is put together. */
  private readonly taken: (Taken | undefined)[] = [];
  /** What hangs on a stage's group and is this view's own: parts, their thrusters' blocks, shells. */
  private readonly own = new Set<THREE.Object3D>();
  /**
   * Left as it is, drawn by itself: what another hung on a stage (a room's inside, its doors), a canopy, a part
   * somebody sits in (the cockpit hides it by layer; see wholes), one that is see-through; and inside a part all but its own
   * plain pieces, for a group there may turn or fold.
   */
  private readonly alone = (o: THREE.Object3D) => {
    if (!this.own.has(o))
      return !(o as THREE.Mesh).isMesh || !this.own.has(o.parent!);
    const i = this.partMeshes.indexOf(o);
    if (i >= 0)
      return this.partGhost.has(i) || !!partDef(this.c.parts[i].def).crew;
    const ci = this.covers.findIndex((c) => c.mesh === o);
    return ci >= 0 && this.coverGhost.has(ci);
  };
  /** What moves or is hidden as a whole, and stays whole inside: each is drawn as one by itself. Fins that turn, and closed cabins. */
  private readonly wholes: THREE.Object3D[] = [];
  /** A stage, and the wholes on it. */
  private rootsOf(g: THREE.Object3D) {
    const on = (o: THREE.Object3D | null): boolean =>
      !!o && (o === g || on(o.parent));
    return [g, ...this.wholes.filter(on)];
  }
  /** What of a stage was drawn as one just now. */
  private takenOf(g: THREE.Object3D): Taken {
    const nodes = new Set<THREE.Object3D>();
    const looks = new Set<THREE.MeshStandardMaterial>();
    for (const root of this.rootsOf(g))
      root.traverse((o) => {
        const look = lookOf(root, o as THREE.Mesh);
        if (!look) return;
        if ((look as THREE.MeshStandardMaterial).isMeshStandardMaterial)
          looks.add(look as THREE.MeshStandardMaterial);
        for (let x: THREE.Object3D | null = o; x && x !== root; x = x.parent)
          nodes.add(x);
      });
    const t = { nodes: [...nodes], looks: [...looks], state: 0 };
    t.state = stateOf(t);
    return t;
  }
  /**
   * Once a frame, after everything has been posed (a frame late, the stage would be drawn once as it was). Whoever moves,
   * hides or paints a piece, from anywhere, need not say so: one number tells (stateOf), and only when it is another are
   * the pieces' places worked out and gone through. A stage in which something moved since is taken apart and left so until it
   * has lain still for half a second, so that a joint at work does not have it put together again and again.
   */
  together() {
    if (this.broken || !this.asOne) return;
    let made = false;
    this.segGroups.forEach((g, s) => {
      if (!g.visible) return;
      if (this.wait[s] > 0) {
        // (still moving: the half second begins again, or a joint at work would have it put together twice a second)
        const now = poseOf(g);
        if (now === this.pose[s]) this.wait[s]--;
        else this.wait[s] = STILL;
        this.pose[s] = now;
      } else if (!this.one[s]) {
        // (one stage a frame: each is some work)
        if (made) return;
        for (const o of this.rootsOf(g)) {
          drawAsOne(o, o === g ? this.alone : (x) => !(x as THREE.Mesh).isMesh);
          markPaint(o);
        }
        this.one[s] = made = true;
        this.taken[s] = this.takenOf(g);
      } else {
        const t = this.taken[s]!;
        const now = stateOf(t);
        if (now === t.state) return;
        t.state = now;
        g.updateMatrixWorld();
        if (!this.rootsOf(g).some(keptAsOne)) return;
        this.rootsOf(g).forEach(apart);
        this.one[s] = false;
        this.taken[s] = undefined;
        this.wait[s] = STILL;
        this.pose[s] = poseOf(g);
      }
    });
  }
  /** Seen from there (world axes): each part as plainly as its distance allows. k: metres count for so many. */
  look(eye: THREE.Vector3, k: number) {
    flownSeen(k);
    const until = performance.now() + 2;
    this.segGroups.forEach((g, s) => {
      if (!this.one[s] || !g.visible) return;
      for (const root of this.rootsOf(g)) {
        const at = root.worldToLocal(_look.copy(eye));
        for (const o of root.children)
          if (o.userData.pieces) plainFrom(o as THREE.Mesh, at, k, until);
      }
    });
  }
  /** Every piece by itself again, before one is copied, taken away or given another look; put together anew the next frame. */
  apart(s?: number) {
    this.segGroups.forEach((g, k) => {
      if (s !== undefined && s !== k) return;
      this.rootsOf(g).forEach(apart);
      this.one[k] = false;
      this.taken[k] = undefined;
    });
  }
  readonly coverGhost = new Set<number>();
  setCoverGhost(ci: number, on: boolean) {
    this.apart(this.covers[ci]?.seg);
    if (on) this.coverGhost.add(ci);
    else this.coverGhost.delete(ci);
    setGhost(this.covers[ci]?.mesh, on);
  }
  /** Parts whose wall is see-through (their own menu's switch). */
  readonly partGhost = new Set<number>();
  setPartGhost(i: number, on: boolean) {
    this.apart(this.c.parts[i]?.seg);
    if (on) this.partGhost.add(i);
    else this.partGhost.delete(i);
    setGhost(this.partMeshes[i], on);
  }
  /** The part under the ray (index into c.parts), or a shell (index into covers).
   *  A see-through shell gives way to the parts inside it. */
  /** The part whose box a ray meets first, and how far off: quick enough for each frame, for a beam. `of`: those that count. */
  boxHit(
    ray: THREE.Ray,
    of: (i: number) => boolean,
  ): { part: number; far: number } | null {
    let best: { part: number; far: number } | null = null;
    this.partMeshes.forEach((m, i) => {
      if (!m.visible || !this.segGroups[this.c.parts[i].seg].visible) return;
      if (!of(i)) return;
      const box = boxOf(m, this.boxes);
      BOX_RAY.copy(ray).applyMatrix4(BOX_INV.copy(m.matrixWorld).invert());
      if (!BOX_RAY.intersectBox(box, BOX_AT)) return;
      const far = BOX_AT.applyMatrix4(m.matrixWorld).distanceTo(ray.origin);
      if (!best || far < best.far) best = { part: i, far };
    });
    return best;
  }
  private readonly boxes = new WeakMap<THREE.Object3D, THREE.Box3>();
  pickAny(
    ray: THREE.Raycaster,
  ): { part: number; on?: THREE.Object3D } | { cover: number } | null {
    const owner = new Map<THREE.Object3D, number>();
    this.partMeshes.forEach((m, i) => owner.set(m, i));
    const fOwner = new Map<THREE.Object3D, number>();
    this.covers.forEach((c, i) => fOwner.set(c.mesh, i));
    const meshes: THREE.Object3D[] = [];
    for (const g of this.segGroups) {
      if (g.visible) {
        g.traverseVisible((o) => {
          if ((o as THREE.Mesh).isMesh) meshes.push(o);
        });
      }
    }
    let ghost: number | null = null;
    let ghostPart: number | null = null;
    for (const hit of ray.intersectObjects(meshes, false)) {
      for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
        const i = owner.get(o);
        if (i !== undefined) {
          if (!this.partGhost.has(i)) return { part: i, on: hit.object };
          ghostPart ??= i; // a see-through wall gives way to what lies in it
          break;
        }
        const f = fOwner.get(o);
        if (f !== undefined) {
          if (!this.coverGhost.has(f)) return { cover: f };
          ghost ??= f;
          break;
        }
      }
    }
    if (ghostPart !== null) return { part: ghostPart };
    return ghost === null ? null : { cover: ghost };
  }
  /** What of it a ray meets first, where, and which way the surface faces (world). Parts in `off` aren't there. */
  hitPart(ray: THREE.Raycaster, off: ReadonlySet<number>): PartHit | null {
    const covers = this.covers.flatMap((c) =>
      this.segGroups[c.seg].visible && c.mesh.visible ? [c.mesh] : [],
    );
    return nearestPart(
      ray,
      this.partMeshes.map((m, i) =>
        off.has(i) || !m.visible || !this.segGroups[this.c.parts[i].seg].visible
          ? null
          : m,
      ),
      covers,
    );
  }
  readonly torn = new Set<number>();
  partMesh(i: number): THREE.Object3D | undefined {
    return this.partMeshes[i];
  }
  /** Anything the lights switch controls: lamps, or a crew cabin's windows. */
  get hasLights() {
    return this.lamps.length > 0 || this.c.parts.some((p) => CAPSULES[p.def]);
  }

  /** Lamps: strobes flash (white double flash), floodlights follow the switch. night: 0 bright day .. 1 dark. */
  updateLights(
    camera: THREE.PerspectiveCamera,
    on: boolean,
    night: number,
    gear = true,
  ) {
    const t = performance.now() / 1000;
    setCabinLights(on);
    lampEye(camera.position);
    const pxWorld = glarePx(camera.fov);
    const wp = new THREE.Vector3();
    const wd = new THREE.Vector3();
    const q = new THREE.Quaternion();
    for (const l of this.lamps) {
      const color = lost.value ? LOST_BLUE : l.color;
      l.tint.set(color);
      l.halo.tint.set(color);
      let I = 0;
      let px = 0;
      // Landing floods only work with the legs down.
      const lit =
        on && (l.type !== "landing" || gear) && !this.deadLamps.has(l);
      if (l.type === "strobe") {
        const ph = (t + l.phase) % STROBE_PERIOD;
        I = lit && (ph < 0.05 || (ph > 0.15 && ph < 0.2)) ? 1 : 0;
        px = 34;
      } else if (l.type === "nav") {
        I = lit ? 0.7 : 0;
        px = 16;
      } else if (l.type !== "strip") {
        // a strip only glows
        l.sprite.getWorldQuaternion(q);
        l.sprite.getWorldPosition(wp);
        wd.copy(l.dir).applyQuaternion(q);
        // The beam starts a little out from the lens.
        if (lit && l.sprite.parent?.visible !== false) {
          claimSpot(
            wp.clone().addScaledVector(wd, 0.4),
            wd,
            color,
            (BEAMS[l.type] ?? BEAMS.landing)[0],
            (BEAMS[l.type] ?? BEAMS.landing)[1],
            l,
            (BEAMS[l.type] ?? BEAMS.landing)[2],
          );
        }
        const facing = Math.max(
          0,
          wd.dot(camera.position.clone().sub(wp).normalize()),
        );
        I = lit ? 0.1 * facing + 0.7 * facing ** 2 : 0; // none from behind the lamp
        px = 10 + 18 * facing;
      }
      // The glass glows only while lit (it's unlit material: it would otherwise always look on).
      const glows = l.type === "strobe" ? I > 0 : lit;
      (l.lens.material as THREE.MeshBasicMaterial).color.set(
        glows ? color : 0x3a3d42,
      );
      l.sprite.getWorldPosition(wp);
      const dist = wp.distanceTo(camera.position);
      l.halo.set(glows, dist, pxWorld, night);
      I *= glowFade(dist); // the bulb glows where placed while in range, and fades out beyond it
      l.sprite.visible = I > 0;
      if (!I) continue;
      l.sprite.scale.setScalar(px * pxWorld * dist);
      l.uI.value =
        I *
        (l.type === "strobe" ? 9 : l.type === "nav" ? 4 : 5) *
        (0.3 + 0.7 * night);
    }
  }

  private colKey = -1;
  /** The attached hull as upright frustums (vessel axes) for the chute cloth to collide with. */
  private setChuteColliders(k: number, gear: boolean) {
    const c = this.c;
    const sy = -(gear ? c.bottom[k] : c.bottomStowed[k]);
    const out: number[] = [];
    c.parts.forEach((p, i) => {
      const d = partDef(p.def);
      if (
        !attachedAt(c, p.seg, k) ||
        !this.partMeshes[i].visible ||
        p.pitch ||
        p.roll ||
        d.h <= 0
      )
        return;
      out.push(
        p.pos[0],
        p.pos[2],
        p.pos[1] + sy,
        p.pos[1] + sy + d.h,
        d.rBot,
        d.rTop,
      );
    });
    for (const cl of this.cloths) cl.setColliders(out);
    this.colKey = k * 2 + +gear;
  }

  /**
   * Airflow for the parachute cloth: velocity relative to the air and the local vertical (world axes);
   * thrustAcc: thrust / mass, m/s².
   */
  setAir(
    vAir: THREE.Vector3,
    up: THREE.Vector3,
    landed: boolean,
    thrustAcc = 0,
    sea: number | null = null,
  ) {
    this.air.sea = sea;
    this.air.vAir.copy(vAir);
    this.air.up.copy(up);
    this.air.landed = landed;
    this.air.thrustAcc = thrustAcc;
  }
  /** Each parachute's open fraction last frame (undefined before the first). */
  private readonly chuteF: number[] = [];
  // Shaken by a parachute ripping off: per body axis, a damped swing (rad, rad/s) the jerks kick.
  private readonly swing = [0, 0, 0];
  private readonly swingV = [0, 0, 0];

  /** A parachute line parted; the rest pull the nose toward (x, z). Long vehicles barely feel it. */
  private jerk(x: number, z: number, k: number) {
    const s = this.c.tough[k]
      ? 1
      : Math.min(0.5, 4 / Math.max(1, this.c.top[k] - this.c.bottom[k]));
    const r = () => Math.random() - 0.5;
    this.swingV[0] += s * (2.4 * z + 3.2 * r());
    this.swingV[2] += s * (-2.4 * x + 3.2 * r());
    this.swingV[1] += s * 0.7 * r();
  }

  /**
   * Change of body rates (rad/s) over dt from that shaking, for the sim; null when still. The swing
   * dies out to nothing, so the changes sum to zero and it leaves no spin behind.
   */
  shake(dt: number): [number, number, number] | null {
    const { swing: a, swingV: v } = this;
    if (!v[0] && !v[1] && !v[2]) return null;
    const out: [number, number, number] = [0, 0, 0];
    const n = Math.max(1, Math.ceil(dt / 0.01));
    const h = dt / n;
    let e = 0;
    for (let i = 0; i < 3; i++) {
      const v0 = this.shaken[i];
      for (let s = 0; s < n; s++) {
        v[i] += (-64 * a[i] - 2 * v[i]) * h;
        a[i] += v[i] * h;
      } // ~1.3 Hz, gone in ~3 s
      e += Math.abs(v[i]) + 8 * Math.abs(a[i]);
      this.shaken[i] = v[i];
      out[i] = v[i] - v0;
    }
    if (e < 0.01) {
      for (let i = 0; i < 3; i++) {
        out[i] -= v[i];
        a[i] = v[i] = this.shaken[i] = 0;
      }
    }
    return out;
  }
  private readonly shaken = [0, 0, 0]; // body rates already handed to the sim

  /** Parts whose parachute burned away since the last call (for the sim: no more drag). */
  readonly chuteCuts: number[] = [];
  /** Burning plumes in vessel axes for the cloth (see ChuteCloth.setJets), from the previous frame. */
  private readonly jets: number[] = [];

  /** Turn the steerable fins. at: how far each fin's flap is turned, rad, in the order of the parts. */
  steerFins(dt: number, at: readonly number[] | undefined) {
    for (const f of this.finPivots)
      f.o.rotation.x +=
        (-(at?.[f.k] ?? 0) * f.s - f.o.rotation.x) * (1 - Math.exp(-dt * 10)); // turned into the wind: the sim counts the other way round
  }

  /** Turn, spring and roll its wheels. */
  rollWheels(s: Pick<Snapshot, "wheels" | "press">, dt: number) {
    for (const w of (this.wheelSet ??= wheelsOf(this.c.parts))?.list ?? []) {
      const x = s.wheels?.[w.part];
      const { turn, way } = turnOf(this.c.parts[w.part], w, x?.turn ?? 0);
      rollModel(
        this.partMeshes[w.part],
        turn,
        s.press?.[w.part] ?? 0,
        (x?.spin ?? 0) * dt * way,
        x?.flat,
        w.stand,
      );
    }
  }
  private wheelSet: ReturnType<typeof wheelsOf> = null;
  private get legs() {
    return (this.legList ??= this.c.parts.flatMap((p, i) =>
      partDef(p.def).kind === "leg" ? [i] : [],
    ));
  }
  private legList: number[] | null = null;
  /** Turn the pieces that point at something. */
  aim(w: Where, q: Quat, mods: Snapshot["mods"], dt: number) {
    aimParts(this.aimed, w, q, (i) => mods?.[i]?.deploy?.at ?? 1, dt);
  }

  /** Pose the parts whose modules move them, from the sim's states, and its legs by how far they are pressed in. */
  poseModules(mods: Snapshot["mods"], press: Snapshot["press"] = {}) {
    poseShip(this.c, mods);
    if (this.along.follow(this.partMeshes)) {
      for (const [i, q] of this.bent) {
        q.copy(this.partMeshes[i].quaternion);
        breakPart(this.partMeshes[i], this.c.parts[i]);
      }
    }
    for (const i of this.legs)
      poseModel(this.partMeshes[i], { press: press[i] ?? 0 });
    for (const [i, s] of Object.entries(mods ?? {})) {
      poseModel(
        this.partMeshes[+i],
        modulePose(partDef(this.c.parts[+i].def), s),
      );
    }
  }

  /** The thrusters that fire, from the sim's firing state (null: no RCS). */
  get firing() {
    return this.rcsFx.firing;
  }
  /** From the ship's axes, which the thrusters are in, to those of one of its parts. */
  toPart(part: THREE.Object3D) {
    part.updateWorldMatrix(true, false);
    return part.matrixWorld.clone().invert().multiply(this.stack.matrixWorld);
  }
  updateRcs(
    rcs: { on: boolean; fire: readonly number[] } | null,
    mods?: Record<number, ModuleStates>,
  ) {
    this.rcsFx.update(rcs?.on ? rcs.fire : null, mods);
  }

  /** k: stage events fired; throttle 0 hides liquid flames; prop per segment. */
  update(
    k: number,
    throttle: number,
    pRatio: number,
    prop: number[],
    thrusting: boolean,
    chutes: number[] = [],
    gear = true,
    dt = 0,
    gimbal?: [number, number][],
    engLevel?: number[],
  ) {
    const c = this.c;
    const pull = (part: number) =>
      engLevel?.[c.engines.findIndex((e) => e.part === part)] ?? 0;
    for (const b of this.blades)
      b.o.rotation.y += dt * 40 * Math.sqrt(pull(b.part));
    spinRotors(this.rotors, pull, dt);
    const open: ChuteCloth[] = [];
    const at: THREE.Vector3[] = [];
    this.canopies.forEach((g, i) => {
      const f = chutes[i] ?? 0;
      const seg = c.chutes[i].seg;
      const cl = this.cloths[i];
      // Burnt (the sim then reports it torn) it stays until it has burnt away or drifted off.
      // Cut loose once down, it all goes at once.
      // Ripped off by the airflow (or the sim tore it as it opened): the lines go a few at a time.
      cl.tangled = f === -3;
      if (f < 0 && f !== -3 && this.partMeshes[c.chutes[i].part].visible) {
        if (f === -2) cl.letGo();
        else if (this.chuteF[i] > 0 || this.chuteF[i] === -3) cl.tear();
        else if (this.chuteF[i] === 0) cl.tear(true);
      }
      if (f === 0 && this.chuteF[i] < 0) cl.stow(); // an earlier moment restored: packed again
      this.chuteF[i] = f;
      g.visible =
        !cl.gone &&
        (cl.free ||
          ((f > 0 || cl.tangled || cl.lost) && attachedAt(c, seg, k)));
      // Cloth sim (see chuteCloth): the reefing line limits the skirt to √f of its span; with no air
      // (space, the top of the atmosphere) nothing inflates it and it hangs limp.
      if (!g.visible) {
        cl.stow();
        return;
      }
      this.air.fill = THREE.MathUtils.smoothstep(pRatio, 0, 0.004);
      _attach.copy(g.position).add(this.stack.position);
      if (this.colKey !== k * 2 + +gear) this.setChuteColliders(k, gear);
      cl.setJets(this.jets);
      cl.update(dt, f, this.air, this.group.quaternion, _attach);
      for (let j = 0; j < cl.jerks.length; j += 2)
        this.jerk(cl.jerks[j], cl.jerks[j + 1], k);
      cl.jerks.length = 0;
      if (cl.takeCut()) this.chuteCuts.push(c.chutes[i].part);
      open.push(cl);
      at.push(_attach.clone().applyQuaternion(this.group.quaternion));
    });
    spreadCloths(open, at, this.air.vAir);
    this.jets.length = 0;
    this.segGroups.forEach((g, s) => (g.visible = attachedAt(c, s, k)));
    this.stack.position.y = -(gear ? c.bottom[k] : c.bottomStowed[k]);
    this.exhaust = null;
    if (this.broken) {
      for (const f of this.flames) f.plume.mesh.visible = false;
      for (const gl of this.burning.values()) drive(gl, "throttle", 0, dt);
      this.fires.hide();
      return;
    }
    this.lit.clear();
    let best = 0;
    let glow = 0;
    let wide = 0;
    this.flameAt.set(0, 0, 0);
    let bestF: (typeof this.flames)[number] | null = null;
    for (const f of this.flames) {
      const e = c.engines[f.eng];
      const now = e.mode ?? 0;
      const at = f.mode === undefined ? e : e.modes![f.mode];
      const thr =
        at.air || at.spool
          ? (engLevel?.[f.eng] ?? throttle)
          : at.throttleable
            ? throttle
            : (engLevel?.[f.eng] ?? 1);
      const on =
        (f.mode === undefined || f.mode === now) &&
        thrusting &&
        thr > 0 &&
        !this.torn.has(e.part) &&
        e.stage >= 0 &&
        e.stage < k &&
        attachedAt(c, e.seg, k) &&
        (at.air?.fuel === false || fueled(c, e, k, prop)) &&
        !(this.unfed && at.watts);
      f.plume.mesh.visible = on;
      if (on && this.burning.has(e.part))
        this.lit.set(e.part, Math.max(thr, this.lit.get(e.part) ?? 0));
      if (on) {
        const g = gimbal?.[f.eng];
        f.plume.mesh.rotation.set(g ? g[1] : 0, 0, g ? -g[0] : 0); // exhaust leans opposite the thrust deflection
        light(f, thr);
        if (f.tilt) f.plume.mesh.quaternion.multiply(f.tilt);
        f.plume.update(thr, pRatio, f.r);
        if (this.cloths.length) {
          const m = f.plume.mesh;
          const d = _jd.set(0, -1, 0).applyEuler(m.rotation);
          this.jets.push(
            m.position.x,
            m.position.y + this.stack.position.y,
            m.position.z,
            d.x,
            d.y,
            d.z,
            f.r,
            f.plume.core,
            f.plume.spreadNear,
            f.plume.spreadFar,
            f.plume.length,
            0.35 + 0.65 * thr,
          );
        }
        if (f.r * thr > best) {
          best = f.r * thr;
          const y =
            this.stack.position.y +
            f.plume.mesh.position.y -
            f.plume.length * 0.45;
          this.exhaust = {
            y,
            R: f.plume.endRadius * 1.2,
            kind: f.plume.kind,
            sound: f.sound,
          };
          bestF = f;
        }
        const w = thr * f.r ** 2;
        const at = f.plume.mesh.position;
        wide += w;
        this.flameAt.x += at.x * w;
        this.flameAt.z += at.z * w;
        glow += thr * (0.5 + f.r) ** 2 * (f.plume.kind === "jet" ? 0.02 : 1); // a jet hardly shines
      }
    }
    this.fires.update(pRatio);
    for (const [part, gl] of this.burning)
      drive(gl, "throttle", this.lit.get(part) ?? 0, dt);
    // The flame is a light: it lights the deck, the gear and the vehicle's own tail (and the
    // ground's bounce). One point light amid all that burn, a few nozzle radii below the biggest.
    if (bestF) {
      const m = bestF.plume.mesh;
      this.flameAt.set(
        this.flameAt.x / wide,
        m.position.y - bestF.r * 3,
        this.flameAt.z / wide,
      );
      m.parent!.localToWorld(this.flameAt);
      claimPoint(
        this.flameAt,
        0xffb468,
        4000 * glow,
        0,
        this.tailAt(k, m.parent!),
      );
    }
  }
  private readonly tail: Tail = {
    at: new THREE.Vector3(),
    axis: new THREE.Vector3(),
    r: 0,
  };
  private tailKey = "";
  private readonly tailMid = new THREE.Vector3();
  /** The hull's tail above what burns, in the world: it keeps the flame's light off the rest of the ship. */
  private tailAt(k: number, space: THREE.Object3D): Tail {
    const c = this.c;
    const burning = c.engines.filter((_, i) =>
      this.flames.some((f) => f.eng === i && f.plume.mesh.visible),
    );
    const key = `${k}|${burning.map((e) => e.part).join()}|${this.torn.size}`;
    if (key !== this.tailKey) {
      this.tailKey = key;
      // Where each one's bells end and the hull begins; of several, the highest that isn't far up the side.
      const ys = burning.map((e) => {
        const p = c.parts[e.part];
        const d = partDef(p.def);
        return (
          p.pos[1] + (d.kind === "solid" ? 2 * d.engine!.nozzles[0].r : d.h)
        );
      });
      const low = Math.min(...ys);
      const y = Math.max(...ys.filter((v) => v < low + 4));
      const hull = c.parts
        .filter((p, i) => {
          const d = partDef(p.def);
          return (
            !this.torn.has(i) &&
            attachedAt(c, p.seg, k) &&
            d.rBot >= 0.4 &&
            d.kind !== "leg" &&
            p.pos[1] < y + 2 &&
            p.pos[1] + d.h > y - 0.1
          );
        })
        .map((p) => ({ x: p.pos[0], z: p.pos[2], r: partDef(p.def).rBot }));
      const mid = (a: "x" | "z") =>
        (Math.min(...hull.map((h) => h[a] - h.r)) +
          Math.max(...hull.map((h) => h[a] + h.r))) /
        2;
      const x = hull.length ? mid("x") : 0;
      const z = hull.length ? mid("z") : 0;
      this.tailMid.set(x, y, z);
      this.tail.r = hull.reduce(
        (m, h) => Math.max(m, Math.hypot(h.x - x, h.z - z) + h.r),
        0,
      );
    }
    space.localToWorld(this.tail.at.copy(this.tailMid));
    this.tail.axis.set(0, 1, 0).transformDirection(space.matrixWorld);
    return this.tail;
  }
  private readonly flameAt = new THREE.Vector3();

  /**
   * Break the vessel into its parts for the wreck: every visible part (and fairing shell)
   * leaves this view, keeping its world transform; plumes, canopies and the vapor stay behind.
   */
  breakApart(): THREE.Object3D[] {
    this.apart();
    this.group.updateMatrixWorld(true);
    const skip = this.effects();
    const out: THREE.Object3D[] = [];
    for (const g of this.segGroups) {
      if (!g.visible) continue;
      for (const o of [...g.children]) if (!skip.has(o)) out.push(o);
    }
    for (const f of this.flames) f.plume.mesh.visible = false;
    for (const l of this.lamps)
      l.sprite.visible = l.halo.sprite.visible = false;
    this.lamps.length = 0; // the wreck keeps the housings; no more glare or light
    this.vapor.mesh.visible = false;
    this.broken = true;
    return out;
  }
  broken = false;

  /** What hangs on the segments but is no part of them: plumes and canopies. */
  private effects() {
    return new Set<THREE.Object3D>([
      ...this.flames.map((f) => f.plume.mesh),
      ...this.canopies,
    ]);
  }

  /** Of what was let go as debris: no longer in the group, but it still goes when the view does. */
  private readonly given: THREE.BufferGeometry[] = [];
  /** Meshes taken off it (takeSegment) that go on riding with it till they are another ship's. */
  hold(o: THREE.Object3D) {
    this.stack.add(o);
  }
  /**
   * Segment s in craft space, to fly on as debris, without plumes, canopies or lamp glare. The meshes
   * themselves, not copies: the renderer sets up every new mesh anew, in each pass, all in the frame of
   * the staging.
   */
  takeSegment(s: number): THREE.Group {
    this.apart(s);
    const skip = this.effects();
    const out = new THREE.Group();
    out.add(...this.segGroups[s].children.filter((o) => !skip.has(o)));
    const off = new Set<THREE.Object3D>();
    out.traverse((o) => {
      if (o instanceof THREE.Sprite) off.add(o);
      else if (o instanceof THREE.Mesh) this.given.push(o.geometry);
    });
    for (const o of off) o.visible = false;
    for (let i = this.lamps.length; i--;)
      if (off.has(this.lamps[i].sprite)) this.lamps.splice(i, 1);
    return out;
  }

  /**
   * Part i torn off by a hit: hides it here and returns a copy (craft space, same geometry and
   * materials) to fly on as debris; null if already gone or hidden.
   */
  private bent = new Map<number, THREE.Quaternion>();
  private bentKey = "";
  private deadLamps = new Set<Lamp>();
  /** These parts don't work: they hang askew (a computer shows nothing), and their lamps are out. */
  setBroken(parts: number[]) {
    const key = parts.join();
    if (key === this.bentKey) return;
    this.bentKey = key;
    for (const [i, q] of this.bent) {
      if (!parts.includes(i)) {
        this.partMeshes[i].quaternion.copy(q);
        this.bent.delete(i);
      }
    }
    for (const i of parts) {
      if (
        !this.bent.has(i) &&
        this.partMeshes[i] &&
        !isComputer(partDef(this.c.parts[i].def))
      ) {
        this.bent.set(i, this.partMeshes[i].quaternion.clone());
        breakPart(this.partMeshes[i], this.c.parts[i]);
      }
    }
    this.deadLamps = new Set(
      this.lamps.filter((l) =>
        parts.some((i) => {
          let o: THREE.Object3D | null = l.sprite;
          while (o && o !== this.partMeshes[i]) o = o.parent;
          return !!o && !isComputer(partDef(this.c.parts[i].def));
        }),
      ),
    );
  }
  tearOff(i: number): THREE.Object3D | null {
    const src = this.partMeshes[i];
    if (!src?.visible) return null;
    this.apart(this.c.parts[i].seg);
    src.visible = false;
    this.torn.add(i);
    this.chunks.burnApart(this.c.parts[i]);
    const c = src.clone(true);
    c.visible = true;
    c.traverse((m) => {
      if (m instanceof THREE.Sprite) m.visible = false;
      else if (
        m instanceof THREE.Mesh &&
        !(m.material as THREE.Material).transparent
      )
        m.castShadow = true;
    });
    return c;
  }

  dispose() {
    this.apart();
    this.group.removeFromParent();
    // Pooled effects leave with their geometry and materials intact (the next vessel reuses them).
    for (const f of this.flames) releasePlume(f.plume);
    this.fires.dispose();
    releaseVapor(this.vapor);
    this.plasmas.forEach(releasePlasma);
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    for (const g of this.given) g.dispose();
    freeObjects(this.group);
  }
}
