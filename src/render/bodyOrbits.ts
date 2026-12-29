import * as THREE from "three/webgpu";
import {
  atan,
  clamp,
  color,
  float,
  length,
  mix,
  mx_fractal_noise_float,
  normalView,
  positionLocal,
  smoothstep,
  time,
  uv,
  vec3,
} from "three/tsl";
import {
  AU_M,
  BODIES,
  BODY_ORDER,
  PLANETS,
  SUN,
  systemOf,
  WORLDS,
  Body,
  bodyPos,
  childrenOf,
  orbitAt,
  planetOf,
} from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { dotOf } from "./worldColors";
import { Ribbon } from "./ribbon";
import { dot, len, scale, sub } from "../sim/vec";

const N = 256;
/**
 * Where the line's points are, as angles from the body: thick by it and ever further apart. The map is looked at from
 * there, and a long straight piece running past the camera is neither where the orbit is nor of one width on screen.
 */
const ANGLE = Array.from({ length: N + 1 }, (_, i) => {
  const s = (2 * i) / N - 1;
  return Math.PI * Math.sign(s) * Math.abs(s) ** 4;
});
/** m: the widest orbit round each body that has things going round it. */
const REACH = new Map<number, number>();
for (const b of WORLDS)
  if (b.orbit && b.parent !== null)
    REACH.set(b.parent, Math.max(REACH.get(b.parent) ?? 0, b.orbit.a));
/** m: how far out what belongs to a world goes: its moons, or without any as far as it looks its own. */
const sphereOf = (b: Body) => REACH.get(b.id) ?? Math.min(b.soi, b.radius * 20);
/** log2 of a sphere's size on the screen, px (its radius), at which what lies round it is not shown yet, and is wholly. */
const COMING: [number, number] = [Math.log2(60), Math.log2(450)];
/** m from the star that its sphere takes over from the sky's sun disc. */
const AWAY = 0.134 * AU_M;

/**
 * The map's orbit lines for every body that orbits another: the whole path around its parent, brightest
 * just behind the body and fading ahead (a trail, like the vessel's). Lines, dots and names are shown by sphere of
 * influence (levelOf): close to a world only what goes round it. As its sphere gets small on the screen, what goes round
 * the next one up fades in (a moon's planet with its other moons, then the star with the planets). Another planet's
 * moons show only when you are close to that planet. A line also fades in only once its orbit is big enough on screen.
 */
export class BodyOrbits {
  private readonly lines = new Map<number, Ribbon>();
  /** Where along its orbit each body was when its line was last drawn up (rad). */
  private readonly drawn = new Map<number, number>();
  /** How shown each world is now (0..1), eased toward what its level asks so a change of focus fades. */
  private readonly shown = new Map<number, number>();
  private last = 0;
  constructor(scene: THREE.Scene) {
    for (const b of WORLDS) {
      if (!b.orbit || b.parent === null) continue;
      const l = new Ribbon(N + 1, false, false, false);
      l.visible = false;
      scene.add(l);
      this.lines.set(b.id, l);
      // Trail shading: 1 at the body, fading to a faint tail just ahead of it.
      const base = new THREE.Color(b.line ?? dotOf(b));
      ANGLE.forEach((a, i) => {
        const br =
          0.07 +
          0.93 * (1 - (a > 0 ? 2 * Math.PI - a : -a) / (2 * Math.PI)) ** 1.7;
        l.cols.set([base.r * br, base.g * br, base.b * br], i * 3);
      });
      l.commitColors();
    }
  }

  /** How much of a world's dot and name the map shows, 0..1. */
  levelOf(id: number) {
    return this.shown.get(id) ?? 0;
  }

  /** The orbits are other ones now (useLevel). */
  shape() {
    this.drawn.clear();
  }

  /**
   * t: sim time; camWorld: camera position in the root frame; fov (rad), heightPx: the view;
   * place: positions an object at a root-frame point (floating origin); on: map view showing.
   * highlight: a body id whose orbit is drawn brighter (the target). focus: the body the map is about.
   */
  update(
    t: number,
    camWorld: Vec3,
    fov: number,
    heightPx: number,
    place: (o: THREE.Object3D, world: Vec3) => void,
    on: boolean,
    highlight: number | null,
    focus: number,
  ) {
    const focalPx = heightPx / (2 * Math.tan(fov / 2));
    const now = performance.now();
    const ease = 1 - Math.exp(-Math.min(0.5, (now - this.last) / 1000) / 0.12);
    this.last = now;
    /** m on the screen, px: there where a body is. */
    const pxAt = (m: number, q: number) =>
      (m / Math.max(1, len(sub(camWorld, bodyPos(BODIES[q], t))))) * focalPx;
    /** How near another sphere's level is. */
    const nearOf = (q: number) =>
      THREE.MathUtils.smoothstep(pxAt(REACH.get(q) ?? 0, q), 50, 140);
    // From the world looked at outward: how much is shown of what goes round each. A level comes in while the sphere
    // inside it shrinks, evenly by zoom.
    const level = new Map<number, number>();
    let all = 1;
    for (let b: Body = BODIES[focus]; ; b = BODIES[b.parent]) {
      level.set(b.id, all);
      if (b.parent === null) break;
      const size = pxAt(sphereOf(b), b.id);
      all = Math.min(
        all,
        1 - THREE.MathUtils.smoothstep(Math.log2(size), ...COMING),
      );
    }
    for (const b of WORLDS) {
      let up = b;
      while (!level.has(up.id) && up.parent !== null) up = BODIES[up.parent];
      // (another star comes with this one's planets)
      const goal = !on ? 0 : b.id === highlight ? 1 : (level.get(up.id) ?? all);
      const was = this.shown.get(b.id) ?? goal;
      this.shown.set(
        b.id,
        Math.abs(goal - was) < 0.003 ? goal : was + (goal - was) * ease,
      );
    }
    for (const [id, line] of this.lines) {
      const b: Body = BODIES[id];
      const o = b.orbit!;
      // What goes round the same as it does is one level, and the world looked at, always shown, has its line with those.
      const lv =
        id === highlight
          ? this.levelOf(id)
          : level.has(b.parent!)
            ? Math.min(this.levelOf(id), level.get(b.parent!)!)
            : this.levelOf(id) * nearOf(b.parent!);
      // How big the orbit looks, in pixels.
      const px = pxAt(o.a, b.parent!);
      const k = THREE.MathUtils.smoothstep(px, 16, 70) * lv;
      line.visible = on && k > 0.01;
      if (!line.visible) continue;
      line.material.opacity = (id === highlight ? 0.95 : 0.55) * k;
      // From the body itself, so that the near points are exact.
      const M = o.phase0 + (2 * Math.PI * t) / o.period;
      const at = orbitAt(b, M).r;
      place(line, bodyPos(b, t));
      if (Math.abs(M - (this.drawn.get(id) ?? Infinity)) < 1e-5) continue; // less than a pixel, from anywhere
      this.drawn.set(id, M);
      for (let i = 0; i <= N; i++) {
        const p = orbitAt(b, M + ANGLE[i]).r;
        line.pts[i * 3] = p[0] - at[0];
        line.pts[i * 3 + 1] = p[1] - at[1];
        line.pts[i * 3 + 2] = p[2] - at[2];
      }
      line.commitPoints();
    }
  }
}

/**
 * The star as a bright sphere, for the system map (zoomed far out). Near a planet the app's own sun disc
 * and glare already show it, so the sphere only appears once the camera is well away from the star.
 */
export class StarSphere {
  private readonly mesh: THREE.Mesh;
  private readonly glow: THREE.Mesh;
  constructor(
    scene: THREE.Scene,
    private star: Body,
    private camera: THREE.Camera,
  ) {
    const L = star.light ?? {
      color: [1, 1, 1] as [number, number, number],
      power: 1,
      corona: 2.6,
      coronaColor: [1, 0.78, 0.45] as [number, number, number],
    };
    // However much light it gives, its face has to be seen.
    const shown = L.power > 0 ? Math.min(1.5, Math.max(0.4, L.power)) : 0;
    // The disc: limb-darkened, with a slow boiling granulation, bright enough to bloom.
    const m = new THREE.MeshBasicNodeMaterial();
    const nv = normalView.z.abs(); // 1 at the disc centre, 0 at the limb
    const grain = mx_fractal_noise_float(
      positionLocal.mul(9).add(vec3(0, time.mul(0.05), 0)),
      3,
      2.0,
      0.5,
    );

    const base: any = (color(0xffdf9a) as any)
      .mul(vec3(new THREE.Vector3(...L.color)))
      .mul(shown * 4);
    m.colorNode = base
      .mul(nv.mul(0.55).add(0.45))
      .mul(grain.mul(0.16).add(1))
      .mul(mix(vec3(1, 0.62, 0.3), vec3(1), nv.pow(0.5)));
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), m);
    this.mesh.scale.setScalar(star.radius);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    // The corona: a camera-facing additive glow, set a radius behind the star so the disc and any planet in front cover it.
    const g = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const r = length(uv().sub(0.5)).mul(2); // 1 at the plane's edge
    const core = float(1).div(L.corona); // the disc's edge
    const falloff = clamp(r.sub(core).div(float(1).sub(core)), 0, 1);
    const ray = mx_fractal_noise_float(
      vec3(atan(uv().y.sub(0.5), uv().x.sub(0.5)).mul(3), time.mul(0.02), 0),
      2,
      2.0,
      0.5,
    );
    const a = float(1)
      .sub(falloff)
      .pow(3.2)
      .mul(smoothstep(0, 0.03, falloff.add(0.02)))
      .mul(ray.mul(0.35).add(1))
      .mul(shown);
    g.colorNode = vec3(new THREE.Vector3(...L.coronaColor))
      .mul(vec3(new THREE.Vector3(...L.color)))
      .mul(a)
      .mul(1.6);
    g.opacityNode = float(1);
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), g);
    this.glow.scale.setScalar(star.radius * L.corona);
    this.glow.frustumCulled = false;
    this.glow.visible = false;
    scene.add(this.glow);
  }
  update(
    t: number,
    camWorld: Vec3,
    place: (o: THREE.Object3D, world: Vec3) => void,
    on: boolean,
  ) {
    const p = bodyPos(this.star, t);
    const away = sub(p, camWorld);
    const d = len(away);
    // (Another star's disc in the sky is as large as it is: the sphere covers it from anywhere.)
    this.mesh.visible = this.glow.visible =
      on && (d > AWAY || this.star !== SUN);
    if (!this.mesh.visible) return;
    place(this.mesh, p);
    const k = this.star.radius / d;
    place(this.glow, [
      p[0] + away[0] * k,
      p[1] + away[1] * k,
      p[2] + away[2] * k,
    ]);
    this.glow.quaternion.copy(this.camera.quaternion);
  }
}

/** The star at the root of a body's system. */
/**
 * A moon that would sit on top of its planet's dot: the map leaves it out until you zoom in. And of another star's system
 * than the one looked at (focus), all but the star.
 */
export const moonHidden = (
  b: Body,
  d: number,
  pxPerRad: number,
  t: number,
  target: number | null,
  focus: number,
) =>
  b.parent !== null &&
  b.id !== target &&
  (systemOf(b) !== systemOf(BODIES[focus]) ||
    (!BODIES[b.parent].spot && // (the planets of a star that goes round another, too)
      b.parent !== SUN.id &&
      (len(sub(bodyPos(b, t), bodyPos(BODIES[b.parent], t))) / d) * pxPerRad <
        26));

/** Is a point (world) hidden from the camera behind a body? */
export function isBehind(body: number, w: Vec3, t: number, camWorld: Vec3) {
  const B = BODIES[body];
  const toC = sub(camWorld, w);
  const d = len(toC);
  const u = scale(toC, 1 / d);
  const c = sub(bodyPos(B, t), w);
  const k = dot(c, u);
  return k > 0 && k < d && len(sub(c, scale(u, k))) < B.radius * 0.995;
}
/** Map number keys: 0 = the root, 1-9 = planets in order; with Shift, moons of the focused planet. */
export function numbered(n: number, shift: boolean, focus: Body) {
  if (shift) return childrenOf(planetOf(focus))[n - 1];
  return n === 0 ? BODY_ORDER[0] : PLANETS[n - 1];
}
/** m: how far off the map looks at a body from, when it is chosen. (Of the black hole, all of its disc.) */
export const viewFrom = (b: Body) => b.radius * (b.hole ? 34 : 8);
/** m over its middle: where its name stands on the map. */
export const topOf = (b: Body) => b.radius * (b.hole ? 8 : 1.15);
/** m from its middle: how near the map goes. (Of the black hole, to the inner edge of its gas.) */
export const closestTo = (b: Body) => b.radius * (b.hole ? 3 : 1.3);
/** m from its middle: what the map looks at under a ship r from there; lift: 0 at the ground to 1 at the ship. (A star has no ground to look at.) */
export const under = (b: Body, r: number, lift: number) =>
  b.star ? r : b.radius + Math.max(0, r - b.radius) * lift;
const front = new THREE.Vector3();
/** Whether a place in the scene lies before the camera, however far off: other stars are beyond all it draws. */
export const inFront = (camera: THREE.Camera, at: Vec3) =>
  front.set(...at).applyMatrix4(camera.matrixWorldInverse).z < 0;
