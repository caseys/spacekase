import * as THREE from "three/webgpu";
import { seesCasts } from "./merge";
import { Q } from "../quality";
import { LampCone } from "./lampCones";

/**
 * Every lamp a player placed keeps its own position, direction, colour and cone. Lamps claim a spot each
 * frame (claimSpot); a fixed pool of real spotlights (made ahead, dark when unused: adding or removing a
 * light recompiles every lit material) is dealt to the lamps that matter most, nearest first.
 * By distance each lamp has three tiers, none of them a pop: near, a real light; middle, its bulb glows;
 * far, nothing. A lamp newly chosen or dropped fades over FADE seconds.
 */
const FADE = 0.5;
const REAL_NEAR = 70; // m: full light to here, none by REAL_FAR
const REAL_FAR = 110;
const GLOW_NEAR = 260; // the bulb's glow
const GLOW_FAR = 400;
const STEP = 8; // the pool grows by this many lights, so shaders rebuild once a step
const SHADOW_MAP = 512;
const SHADOW_MAP_ULTRA = 1024;
const SPOT_ANGLE = 0.6;
// A soft lamp, one that lights the ground just ahead of it: less falloff and a wider soft edge, with this share of
// its candela. By the inverse square the ground within a few metres went white, with a hard rim.
const SOFT_DECAY = 1.2;
const SOFT_SHARE = 1 / 40;

interface Claim {
  key: object | null;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  angle: number;
  soft: boolean;
  dist: number;
}
/** The pool's lights: scene.add'ed by addLampLights, listed for whoever lights things with them. */
export const lampLights: THREE.SpotLight[] = [];
const cones: LampCone[] = [];
const grown: ((l: THREE.SpotLight[]) => void)[] = [];
/** Told of lights added to the pool (now and when it grows). */
export function onLampLights(f: (l: THREE.SpotLight[]) => void) {
  grown.push(f);
  f(lampLights);
}
let home: THREE.Object3D | null = null;
const claims: Claim[] = [];
let used = 0; // claims in use this frame (the rest are kept to be reused)
const eye = new THREE.Vector3();
const weight = new Map<object, number>(); // 0..1: how far a lamp's light has faded in
const was = new Set<object>(); // lamps that had a light last frame
let last = 0;

const ramp = (d: number, near: number, far: number) =>
  d <= near ? 1 : d >= far ? 0 : 1 - (d - near) / (far - near);
/** How much of a bulb's glow shows at this distance from the camera: 1 near, 0 far, smooth between. */
export const glowFade = (dist: number) => {
  const k = ramp(dist, GLOW_NEAR, GLOW_FAR);
  return k * k * (3 - 2 * k);
};
export function lampEye(p: THREE.Vector3) {
  eye.copy(p);
}

function grow(to: number) {
  if (!home) return;
  const add: THREE.SpotLight[] = [];
  while (lampLights.length < to) {
    const l = new THREE.SpotLight(0xffffff, 0, 400, SPOT_ANGLE, 0.55, 2);
    l.shadow.autoUpdate = false;
    l.shadow.normalBias = 0.05;
    l.shadow.camera.near = 0.3;
    seesCasts(l);
    home.add(l, l.target);
    lampLights.push(l);
    cones.push(new LampCone(home, l.color));
    add.push(l);
  }
  if (add.length) for (const f of grown) f(add);
}
/** Make the pool for the quality in use (before any lamp wants it). */
export function addLampLights(scene: THREE.Object3D) {
  home = scene;
  grow(Q().lamps || STEP);
}

/** A lamp wants to shine: where it is, which way, its colour, strength (candela) and cone. key: the lamp itself, to follow it from frame to frame. */
export function claimSpot(
  pos: THREE.Vector3,
  dir: THREE.Vector3,
  color: THREE.ColorRepresentation,
  intensity: number,
  angle = SPOT_ANGLE,
  key: object | null = null,
  soft = false,
) {
  if (intensity <= 0) return;
  const dist = pos.distanceTo(eye);
  if (dist >= REAL_FAR) return;
  const c = (claims[used++] ??= {
    key,
    pos: new THREE.Vector3(),
    dir: new THREE.Vector3(),
    color: new THREE.Color(),
    intensity,
    angle,
    soft,
    dist,
  });
  c.key = key;
  c.pos.copy(pos);
  c.dir.copy(dir);
  c.color.set(color);
  c.intensity = intensity * ramp(dist, REAL_NEAR, REAL_FAR);
  c.angle = angle;
  c.soft = soft;
  c.dist = dist;
}

/** A suit's lamp: has a light when nothing else wants the pool. */
let beam: Parameters<typeof claimSpot> | null = null;
export function claimBeam(...a: Parameters<typeof claimSpot>) {
  beam = a;
}

/** Lamps that are too close on screen to tell apart, alike in colour and way: one lamp, the strength of both. */
function join(list: Claim[]) {
  for (let i = 0; i < list.length; i++) {
    for (let j = list.length; --j > i;) {
      const a = list[i];
      const b = list[j];
      const near = a.pos.distanceTo(b.pos) < 0.015 * Math.max(a.dist, 1);
      if (
        !near ||
        a.dir.dot(b.dir) < 0.95 ||
        Math.abs(a.color.r - b.color.r) +
          Math.abs(a.color.g - b.color.g) +
          Math.abs(a.color.b - b.color.b) >
          0.2
      )
        continue;
      const t = b.intensity / Math.max(a.intensity + b.intensity, 1e-6);
      a.pos.lerp(b.pos, t);
      a.soft &&= b.soft;
      a.intensity += b.intensity;
      a.angle = Math.max(a.angle, b.angle);
      list.splice(j, 1);
    }
  }
}

/** What throws shadows in a scene, and what of it moved: a shadow map is drawn again only for that. */
export class Casters {
  /** Something came, went, or was shown or hidden since the last look. */
  changed = false;
  /** What moved by more than `slack` since it was last found to have. */
  readonly moved: THREE.Object3D[] = [];
  private set = 0;
  private readonly were = new WeakMap<
    THREE.Object3D,
    { at: THREE.Matrix4; version: number; sum: number }
  >();
  /** slack: m, and the same in each number of a turn. */
  constructor(private readonly slack: number) {}
  /** Goes by where things were last drawn, so it can be a frame late. */
  look(scene: THREE.Object3D) {
    let set = 0;
    this.moved.length = 0;
    scene.traverseVisible((o) => {
      // (a body moves by its bones: its mesh stays)
      if (!o.castShadow && !(o as THREE.Bone).isBone) return;
      set = (set * 31 + o.id) | 0;
      if (this.moves(o)) this.moved.push(o);
    });
    this.changed = set !== this.set;
    this.set = set;
  }
  private moves(o: THREE.Object3D) {
    const many = o as THREE.InstancedMesh;
    const version = many.isInstancedMesh ? many.instanceMatrix.version : 0;
    const was = this.were.get(o);
    if (!was) {
      const at = o.matrixWorld.clone();
      this.were.set(o, { at, version, sum: version ? sumOf(many) : 0 });
      return true;
    }
    let moved = false;
    if (version !== was.version) {
      // (written anew is not yet moved: the cabin's switches are whenever a needle turns)
      const sum = sumOf(many);
      was.version = version;
      if (Math.abs(sum - was.sum) > this.slack) {
        was.sum = sum;
        moved = true;
      }
    }
    const a = o.matrixWorld.elements;
    const b = was.at.elements;
    for (let i = 0; i < 16 && !moved; i++)
      moved = Math.abs(a[i] - b[i]) > this.slack;
    if (moved) was.at.copy(o.matrixWorld);
    return moved;
  }
}
/** One number for where all of them stand. */
function sumOf(m: THREE.InstancedMesh) {
  const a = m.instanceMatrix.array;
  let sum = 0;
  for (let i = 0; i < m.count * 16; i++) sum += a[i] * (1 + (i % 7));
  return sum;
}

const SHADE_EVERY = 250; // ms: a shadow is drawn again at least this often, for what Casters can't tell
const casters = new Casters(1e-3);
/** How each lamp stood when its shadow was last drawn. */
const shaded = new Map<
  THREE.SpotLight,
  { pos: THREE.Vector3; to: THREE.Vector3; angle: number; turn: number }
>();
const ball = new THREE.Sphere();
/** Whether a lamp's shadow map has this in it. */
function shines(l: THREE.SpotLight, o: THREE.Object3D) {
  const f = l.shadow.getFrustum();
  if ((o as THREE.Bone).isBone) {
    ball.center.setFromMatrixPosition(o.matrixWorld);
    ball.radius = 0.5;
    return f.intersectsSphere(ball);
  }
  return !o.frustumCulled || f.intersectsObject(o);
}
/**
 * Draw the lamps' shadows again, where they would differ. By where a lamp is in the scene, not on its ship: the map is
 * read by its place there, so one that drifts with the scene's origin needs a new map too. And at once for what moves in
 * its light: whatever goes away from a lamp would stand in the shadow of where it was.
 */
function shade(now: number) {
  let looked = false;
  lampLights.forEach((l, i) => {
    if (!l.castShadow || !(l.intensity > 0)) {
      shaded.delete(l);
      return;
    }
    if (!looked) casters.look(home!);
    looked = true;
    const turn = Math.floor(now / SHADE_EVERY + i / 4); // (not all in one frame)
    const was = shaded.get(l);
    if (
      was?.turn === turn &&
      !casters.changed &&
      was.pos.distanceTo(l.position) < 2e-3 &&
      was.to.distanceTo(l.target.position) < 5e-3 &&
      Math.abs(was.angle - l.angle) < 1e-4 &&
      !casters.moved.some((o) => shines(l, o))
    )
      return;
    shaded.set(l, {
      pos: l.position.clone(),
      to: l.target.position.clone(),
      angle: l.angle,
      turn,
    });
    l.shadow.needsUpdate = true;
  });
}

export function applyLampLights() {
  if (beam && !used) claimSpot(...beam);
  beam = null;
  const q = Q();
  const all = q.lamps === 0;
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  let list = claims.slice(0, used);
  const cap = all ? Math.ceil(Math.max(list.length, 1) / STEP) * STEP : q.lamps;
  if (all) grow(Math.max(cap, lampLights.length));
  else grow(cap);
  const slots = all ? lampLights.length : Math.min(cap, lampLights.length);
  if (list.length > slots && !all) join(list);
  // Nearest first; the ones that had a light keep it a little further out, so the set doesn't flicker.
  const rank = (c: Claim) => c.dist * (c.key && was.has(c.key) ? 0.8 : 1);
  list.sort((a, b) => rank(a) - rank(b) || b.intensity - a.intensity);
  list = list.slice(0, slots);
  const step = dt / FADE;
  const seen = new Set<object>();
  const nShadow = Math.min(q.lampShadows, lampLights.length);
  lampLights.forEach((l, i) => {
    // Fixed by place in the pool, not by use: flipping castShadow rebuilds the shaders.
    const shadow = i < nShadow;
    if (l.castShadow === shadow) return;
    l.castShadow = shadow;
    const s = all ? SHADOW_MAP_ULTRA : SHADOW_MAP;
    l.shadow.mapSize.set(s, s);
  });
  const put = (i: number, c: Claim, w: number) => {
    const l = lampLights[i];
    l.intensity = c.intensity * w * (c.soft ? SOFT_SHARE : 1);
    l.decay = c.soft ? SOFT_DECAY : 2;
    l.penumbra = c.soft ? 0.9 : 0.55;
    l.position.copy(c.pos);
    l.target.position.copy(c.pos).addScaledVector(c.dir, 10);
    l.target.updateMatrixWorld();
    l.angle = c.angle;
    l.color.copy(c.color);
  };
  list.forEach((c, i) => {
    let w = 1;
    if (c.key) {
      w = Math.min(1, (weight.get(c.key) ?? 0) + step);
      weight.set(c.key, w);
      seen.add(c.key);
      const g = ghost.get(c.key) ?? ghost.set(c.key, cloneClaim(c)).get(c.key)!;
      copyClaim(g, c);
    }
    put(i, c, w);
  });
  let n = list.length;
  // A lamp that lost its light (or went out) fades out in a spare one, if there is one.
  for (const [k, w] of [...weight]) {
    if (seen.has(k)) continue;
    const g = ghost.get(k);
    const left = w - step;
    if (left > 0 && g && n < slots) {
      weight.set(k, left);
      put(n++, g, left);
    } else {
      weight.delete(k);
      ghost.delete(k);
    }
  }
  for (let i = n; i < lampLights.length; i++) lampLights[i].intensity = 0;
  shade(now);
  lampLights.forEach((l, i) => cones[i].follow(l, q.lampCones));
  was.clear();
  for (const k of seen) was.add(k);
  used = 0;
}
const ghost = new Map<object, Claim>();
function cloneClaim(c: Claim): Claim {
  return copyClaim(
    {
      key: c.key,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      color: new THREE.Color(),
      intensity: 0,
      angle: 0,
      soft: false,
      dist: 0,
    },
    c,
  );
}
function copyClaim(to: Claim, c: Claim) {
  to.pos.copy(c.pos);
  to.dir.copy(c.dir);
  to.color.copy(c.color);
  to.intensity = c.intensity;
  to.angle = c.angle;
  to.soft = c.soft;
  to.dist = c.dist;
  return to;
}
