/**
 * suns.ts: the stars as the picture has them: which one shines where the view is, from where, how strongly and in what
 * color; the discs of all of them in the map; and those that don't shine here, as points in the sky.
 */
import * as THREE from "three/webgpu";
import {
  exp,
  float,
  instancedBufferAttribute,
  length,
  smoothstep,
  uniform,
  uv,
} from "three/tsl";
import {
  AU_M,
  SUN,
  WORLDS,
  betweenStars,
  bodyPos,
  starOf,
  type Body,
} from "../sim/bodies";
import { dot, len, scale, sub, type Vec3 } from "../sim/vec";
import { StarSphere } from "./bodyOrbits";
import { BlackHole } from "./blackHole";
import { sunShare } from "./worldLight";
import { glarePx } from "./detail";

const STARS = WORLDS.filter((b) => b.star);
const HOLES = STARS.filter((b) => b.hole);
/** px: a black hole this wide with its disc is no longer a point; and from here on drawn as it is alone. */
const HOLE_PX: [number, number] = [2, 8];
/** rad: the disc of Helios, the same from everywhere: a little larger than real from Tellus, so it reads on screen. */
const HELIOS_SIZE = 0.0062;
/** m: how far off the points are drawn. */
const SHELL = 1e9;

/** 1 for what is seen past a black hole, 0 behind its dark. d: the way there from the eye, unit. */
function pastHole(hole: Body, eye: Vec3, d: Vec3, t: number) {
  const to = sub(bodyPos(hole, t), eye);
  const on = dot(to, d);
  if (on <= 0) return 1;
  const by = Math.sqrt(Math.max(0, dot(to, to) - on * on)) / hole.radius;
  return THREE.MathUtils.smoothstep(by, 3, 9);
}

export class Suns {
  /** To the star that shines here, unit. */
  readonly dir = new THREE.Vector3(1, 0, 0);
  readonly color = new THREE.Color(1, 1, 1);
  /** rad: how large half its disc is; 0 between the stars. */
  size = HELIOS_SIZE;
  /** What the sunlight is times, against at Tellus. */
  share = 1;
  private star: Body = SUN;
  private readonly spheres: StarSphere[];
  private readonly hole: BlackHole;
  private readonly px = uniform(1);
  private readonly points: THREE.Sprite | null = null;
  private readonly at = new Float32Array(STARS.length * 3);
  private readonly col = new Float32Array(STARS.length * 4);
  private readonly buffers: THREE.InstancedBufferAttribute[] = [];

  /** milkyWay: its light in a direction. */
  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    milkyWay: (d: any) => any,
  ) {
    this.spheres = STARS.filter((b) => !b.hole).map(
      (b) => new StarSphere(scene, b, camera),
    );
    this.hole = new BlackHole(scene, milkyWay);
    if (STARS.length < 2) return;
    const at = new THREE.InstancedBufferAttribute(this.at, 3);
    const col = new THREE.InstancedBufferAttribute(this.col, 4); // w: its size, px
    this.buffers.push(at, col);
    const m = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    m.fog = false;
    m.positionNode = instancedBufferAttribute(at);
    const c: any = instancedBufferAttribute(col);
    m.scaleNode = c.w.mul(this.px);
    const r = length(uv().sub(0.5)).mul(2);
    m.colorNode = c.xyz;
    m.opacityNode = exp(r.mul(r).mul(-9)).mul(
      smoothstep(float(1), float(0.7), r),
    );
    this.points = new THREE.Sprite(m);
    this.points.count = STARS.length;
    this.points.frustumCulled = false;
    this.points.renderOrder = -0.9; // over the black hole's ball, which draws the sky anew
    scene.add(this.points);
  }

  /** The black hole, to have its shaders built (ahead.ts, Early). */
  early = () => this.hole.early();

  /** at: the body whose light it is, and what is looked at there (root frame). B: the world the ship is at. */
  shine(at: Body, focus: Vec3, t: number, B: Body) {
    const star = (this.star = starOf(at));
    const L = star.light;
    const mid = bodyPos(star, t);
    const to = sub(mid, focus);
    const far = len(to);
    // (Looking at the star itself, there is no way to it: as it was.)
    if (far > 1e6) this.dir.set(to[0] / far, to[1] / far, to[2] / far);
    const dark = betweenStars(at, sub(focus, mid));
    this.color.setRGB(...(L?.color ?? [1, 1, 1]));
    this.share = dark ? 0 : sunShare(B, far, L?.power);
    if (dark || L?.power === 0 || star.hole) this.size = 0;
    else if (star === SUN) this.size = HELIOS_SIZE;
    else
      this.size =
        far > 1e6
          ? 1.3 * Math.asin(Math.min(0.7, Math.max(0.0015, star.radius / far)))
          : 0;
  }

  /** eye: the camera, root frame; its place in the scene; space: 0 by day in air to 1 in space or at night. */
  draw(
    t: number,
    eye: Vec3,
    camera: THREE.PerspectiveCamera,
    place: (o: THREE.Object3D, world: Vec3) => void,
    map: boolean,
    space: number,
  ) {
    for (const s of this.spheres) s.update(t, eye, place, map);
    // Only one is ever near enough to be more than a point: the one that looks largest.
    const wideness = (b: Body) => b.radius / len(sub(bodyPos(b, t), eye));
    const hole = HOLES.reduce((a, b) => (wideness(b) > wideness(a) ? b : a));
    this.hole.update(hole, t, eye, camera, place);
    if (!this.points) return;
    this.px.value = SHELL * glarePx(camera.fov);
    this.points.position.copy(camera.position);
    STARS.forEach((b, i) => {
      const to = sub(bodyPos(b, t), eye);
      const far = len(to);
      this.at.set(scale(to, SHELL / far), i * 3);
      const power = b.light?.power ?? 1;
      // By eye: ten times as bright adds as much, wherever it starts.
      const I =
        b === this.star && this.size > 0
          ? 0
          : 2 * Math.max(0, Math.log10((1e10 * power) / (far / AU_M) ** 2));
      const c = b.light?.color ?? [1, 1, 1];
      const wide =
        b === hole ? ((24 * b.radius) / far) * (SHELL / this.px.value) : 0;
      const k =
        I *
        space *
        (b.hole
          ? 1 - THREE.MathUtils.smoothstep(wide, ...HOLE_PX)
          : pastHole(hole, eye, scale(to, 1 / far), t));
      this.col.set([c[0] * k, c[1] * k, c[2] * k, 5 + I * 0.7], i * 4);
    });
    for (const x of this.buffers) x.needsUpdate = true;
  }
}
