import * as THREE from "three/webgpu";
import {
  abs,
  clamp,
  cos,
  cross,
  dot,
  hash,
  instanceIndex,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  sign,
  sin,
  smoothstep,
  step,
  uniform,
  vec3,
} from "three/tsl";
import { Q } from "../quality";
import type { Body } from "../sim/bodies";
import {
  type Vec3,
  add,
  cross as crossed,
  dot as dotted,
  norm,
  scale,
  sub,
} from "../sim/vec";
import type { RisingAir } from "../sim/thermals";
import { isOcean, sampleTerrain, surfaceHeight } from "../terrain/height";
import { setTurn } from "./turn";

/**
 * Birds. Where each one is follows from the clock alone, in the vertex shader: they fly one winding way, each a little
 * behind the next and to a side of its own, so they look like a flock without knowing of each other. So there is nothing
 * to simulate or keep, WebGL and a headset's two eyes get the same, and a flock is one draw of some 16 triangles a bird,
 * left out when it isn't in view.
 */
type Node = any;

interface Kind {
  span: number; // m, from wing tip to wing tip
  body: number;
  wing: number;
  tip: number; // colours
  round: number; // m, how far from its middle the flock flies
  rise: number; // m, between its lowest and its highest
  speed: number; // m/s
  /** 0: circles, 1: it winds about. */
  winds: number;
  /** s, the last bird behind the first. */
  trail: number;
  /** m, how far to the side of the way they keep. */
  apart: number;
  /** Wingbeats a second, and how much of the time they beat and don't glide, 0..1. */
  beats: number;
  flaps: number;
}

/** One bird, a metre from tip to tip: x to its side, y up, z ahead. */
function birdShape() {
  const tris: number[][] = [];
  const nose = [0, 0, 0.2],
    top = [0, 0.045, 0.03],
    low = [0, -0.04, 0.03],
    tail = [0, 0.005, -0.15];
  for (const s of [-1, 1]) {
    const flank = [s * 0.045, 0, 0.02];
    tris.push([...nose, ...flank, ...top], [...nose, ...flank, ...low]);
    tris.push([...tail, ...flank, ...top], [...tail, ...flank, ...low]);
    const a = [s * 0.03, 0, 0.09],
      b = [s * 0.03, 0, -0.05],
      c = [s * 0.24, 0, 0.13],
      d = [s * 0.24, 0, -0.02];
    tris.push([...a, ...b, ...c], [...c, ...b, ...d]);
    tris.push([...c, ...d, ...[s * 0.5, 0, -0.03]]);
  }
  tris.push([0, 0.005, -0.1, -0.05, 0, -0.23, 0.05, 0, -0.23]);
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(tris.flat()), 3),
  );
  return g;
}

export class Flock {
  readonly mesh: THREE.Mesh;
  private clock = uniform(0);
  private up = uniform(new THREE.Vector3(0, 1, 0));
  private sun = uniform(new THREE.Vector3(0, 1, 0));
  private light = uniform(1);
  /** How much larger than they are they are drawn: from far off they would be less than a dot. */
  readonly large = uniform(1);
  private from = new THREE.Vector3();

  constructor(kind: Kind) {
    const h = (k: number): Node => hash(instanceIndex.add(k * 7919));
    const up: Node = this.up;
    const e: Node = normalize(vec3(up.z, 0, up.x.negate())).toVar();
    const n: Node = cross(up, e).toVar();
    const pace = kind.speed / kind.round;
    const behind = h(1).mul(kind.trail).toVar();
    const side = vec3(h(2), h(3), h(4)).sub(0.5).mul(2).toVar();
    /** Where this bird is, s seconds from now, from the flock's middle. */
    const way = (s: number): Node => {
      const t: Node = (this.clock as Node).add(s).toVar();
      const a: Node = t.sub(behind).mul(pace).toVar();
      const w = kind.winds;
      const x = sin(a).add(sin(a.mul(2.3).add(1)).mul(0.35 * w));
      const z = cos(a.mul(1 - 0.2 * w)).add(sin(a.mul(1.7)).mul(0.35 * w));
      const y = sin(a.mul(0.6)).mul(0.5).add(0.5);
      const own = side
        .add(sin(t.mul(0.5).add(side.mul(20))).mul(0.4))
        .mul(vec3(1, 0.35, 1))
        .mul(kind.apart);
      return e
        .mul(x.mul(kind.round * (1 - 0.25 * w)).add(own.x))
        .add(n.mul(z.mul(kind.round * (1 - 0.25 * w)).add(own.z)))
        .add(up.mul(y.mul(kind.rise).add(own.y)));
    };
    const here = way(0).toVar();
    const soon = way(0.2).toVar();
    const ahead: Node = normalize(soon.sub(here)).toVar();
    const then: Node = normalize(way(0.8).sub(soon)).toVar();
    // It leans into its turns.
    const turn = dot(cross(ahead, then), up);
    const right0: Node = normalize(cross(ahead, up)).toVar();
    const over: Node = normalize(
      up.add(right0.mul(clamp(turn.mul(-2.5), -0.9, 0.9))),
    );
    const right: Node = normalize(cross(ahead, over)).toVar();
    const top: Node = cross(right, ahead).toVar();
    // Wings: the outer half follows the inner; now and then they are held out, a little raised.
    const g = positionGeometry;
    const out = abs(g.x).toVar();
    const wing = step(0.05, out);
    const beat = (this.clock as Node)
      .mul(kind.beats * 2 * Math.PI)
      .mul(h(5).mul(0.2).add(0.9))
      .add(h(6).mul(40))
      .toVar();
    const rest = sin((this.clock as Node).mul(0.7).add(h(7).mul(40)));
    const works = smoothstep(-0.2, 0.2, rest.add(kind.flaps * 2 - 1)).toVar();
    const inner = min(out, 0.24);
    const outer = max(out.sub(0.24), 0);
    const lift = inner
      .mul(sin(beat).mul(0.75).mul(works).add(0.15))
      .add(outer.mul(sin(beat.sub(0.9)).mul(1.2).mul(works).add(0.05)))
      .mul(wing);
    const draws = outer.mul(works).mul(0.15); // the tips come in a little
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    mat.positionNode = here.add(
      right
        .mul(sign(g.x).mul(out.sub(draws)))
        .add(top.mul(g.y.add(lift)))
        .add(ahead.mul(g.z))
        .mul(h(8).mul(0.2).add(0.9).mul(kind.span).mul(this.large)),
    );
    const c = (hex: number) => {
      const k = new THREE.Color(hex);
      return vec3(k.r, k.g, k.b);
    };
    const tint = mix(
      mix(c(kind.body), c(kind.wing), step(0.05, out)),
      c(kind.tip),
      step(0.4, out),
    );
    const lit = max(dot(top, this.sun), 0).mul(0.4).add(0.6);
    mat.colorNode = tint.mul(lit.mul(this.light).toVarying());
    this.mesh = new THREE.Mesh(birdShape(), mat);
    this.mesh.geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(),
      kind.round * 1.4 + kind.rise + kind.apart * 2,
    );
    this.mesh.visible = false;
  }

  /** middle, cam, sun: planet-fixed; at: the camera in render space; spin: the planet's turn; light: 0..1; count: how many (0: none). */
  update(
    dt: number,
    middle: Vec3,
    cam: Vec3,
    at: THREE.Vector3,
    body: Body,
    spin: number,
    sun: Vec3,
    light: number,
    count: number,
  ) {
    this.mesh.visible = count > 0;
    if (!count) return;
    this.mesh.count = count;
    this.clock.value += dt;
    this.up.value.set(...norm(middle));
    this.sun.value.set(...sun);
    this.light.value = light;
    setTurn(this.mesh, body, spin);
    this.from
      .set(...sub(middle, cam))
      .applyQuaternion(this.mesh.quaternion)
      .add(at);
    this.mesh.position.copy(this.from);
  }
}

const REACH = [50, 130, 260, 430, 650]; // m, how far off a coast is looked for
const WAYS = 12; // directions, one a frame
const LEFT = 1300; // m: this far off the flock is out of sight, and another may be found
const LOW = 500; // m over the sea: from higher up they are not seen

const SOAR = 2_600; // m: from further off they are not seen
/** Buzzards in the air that rises (sim/thermals.ts), by day: a few in slow circles, higher the longer it has risen. */
export class Soarers {
  private readonly flocks = Array.from({ length: 3 }, () => ({
    flock: new Flock({
      span: 2.6,
      body: 0x2e2620,
      wing: 0x3a3028,
      tip: 0x15120f,
      round: 75,
      rise: 60,
      speed: 11,
      winds: 0,
      trail: 43,
      apart: 14,
      beats: 1.5,
      flaps: 0.06,
    }),
    of: "",
  }));
  readonly meshes = this.flocks.map((f) => f.flock.mesh);

  update(
    dt: number,
    air: readonly RisingAir[],
    cam: Vec3,
    at: THREE.Vector3,
    body: Body,
    spin: number,
    sun: Vec3,
    day: number,
    show: boolean,
  ) {
    const near = show
      ? air
          .filter((a) => a.lift > 1.5 && a.life < 1.8)
          .map((a) => {
            const high =
              a.from +
              260 +
              (a.top - a.from - 620) * Math.min(1, Math.max(0, a.life) / 1.2);
            const middle = scale(a.d, body.radius + high);
            return {
              id: a.d.join(),
              seed: a.seed,
              middle,
              far: Math.hypot(...sub(middle, cam)),
            };
          })
          .filter((a) => a.far < SOAR)
          .sort((a, b) => a.far - b.far)
          .slice(0, Q().adrift < 200 ? 2 : this.flocks.length)
      : [];
    // (Each keeps its flock while it is near: another's would jump across the sky.)
    for (const f of this.flocks)
      if (!near.some((a) => a.id === f.of)) f.of = "";
    for (const a of near)
      if (!this.flocks.some((f) => f.of === a.id))
        this.flocks.find((f) => !f.of)!.of = a.id;
    for (const { flock, of } of this.flocks) {
      const a = near.find((x) => x.id === of);
      flock.large.value = a ? Math.min(3.5, Math.max(1, a.far / 260)) : 1;
      flock.update(
        dt,
        a?.middle ?? cam,
        cam,
        at,
        body,
        spin,
        sun,
        0.12 + 0.88 * day,
        a ? 4 + Math.floor(a.seed * 5) : 0,
      );
    }
  }
}

/** Gulls over Tellus's coasts by day, wherever the camera comes near one. */
export class Shorebirds {
  private readonly flock = new Flock({
    span: 1.25,
    body: 0xf2f2ee,
    wing: 0xb9c0c6,
    tip: 0x24262a,
    round: 75,
    rise: 16,
    speed: 11,
    winds: 1,
    trail: 3.5,
    apart: 9,
    beats: 2.6,
    flaps: 0.55,
  });
  readonly mesh = this.flock.mesh;
  private middle: Vec3 | null = null;
  private turn = 0;

  update(
    dt: number,
    cam: Vec3,
    at: THREE.Vector3,
    body: Body,
    spin: number,
    sun: Vec3,
    day: number,
    rain: number,
    show: boolean,
  ) {
    const height = Math.hypot(...cam) - body.radius;
    const out =
      show && body.id === 0 && height < LOW && day > 0.4 && rain < 0.3;
    if (this.middle && Math.hypot(...sub(this.middle, cam)) > LEFT)
      this.middle = null;
    if (out && !this.middle) this.middle = this.coast(cam, body);
    this.flock.update(
      dt,
      this.middle ?? cam,
      cam,
      at,
      body,
      spin,
      sun,
      0.12 + 0.88 * day * (1 - 0.4 * Math.min(1, rain)),
      out && this.middle ? Math.round(8 + Q().adrift / 50) : 0,
    );
  }

  /** Looks along one direction a frame for where land meets the sea: the middle of a flock over it, or null. */
  private coast(cam: Vec3, b: Body): Vec3 | null {
    if (!isOcean(b.id)) return null;
    const d = norm(cam);
    const east = norm([d[2], 0, -d[0]]);
    const north = crossed(d, east);
    const a = (this.turn++ / WAYS) * 2 * Math.PI;
    const way = add(scale(east, Math.cos(a)), scale(north, Math.sin(a)));
    const over = (m: number) => norm(add(d, scale(way, m / b.radius)));
    const land = (m: number) => sampleTerrain(b.id, over(m), b.radius).h > 0;
    const first = land(REACH[0]);
    const i = REACH.findIndex((m, k) => k > 0 && land(m) !== first);
    if (i < 0) return null;
    let near = REACH[i - 1],
      far = REACH[i];
    for (let k = 0; k < 4; k++) {
      const m = (near + far) / 2;
      if (land(m) === first) near = m;
      else far = m;
    }
    const spot = over(far);
    // Clear of what stands about it.
    const e = norm([spot[2], 0, -spot[0]]);
    const n = crossed(spot, e);
    const ground = [e, n, scale(e, -1), scale(n, -1)].map((x) =>
      surfaceHeight(b.id, norm(add(spot, scale(x, 70 / b.radius))), b.radius),
    );
    return dotted(spot, d) > 0
      ? scale(spot, b.radius + Math.max(0, ...ground) + 9)
      : null;
  }
}
