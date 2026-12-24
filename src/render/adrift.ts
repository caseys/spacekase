import * as THREE from "three/webgpu";
import {
  abs,
  atan,
  color,
  cos,
  cross,
  dot,
  floor,
  fract,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  mod,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  step,
  time,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { Q } from "../quality";
import type { Body } from "../sim/bodies";
import { fallColors, season } from "../sim/season";
import { type Vec3, add, cross as crossed, norm, scale } from "../sim/vec";
import { RULES } from "../terrain/scatter";
import {
  MAX_HEIGHT,
  groundUnder,
  smooth,
  surfaceNormal,
} from "../terrain/height";
import { siteDistance } from "../terrain/sites";
import { setTurn } from "./turn";

/**
 * What the season has in the air near the ground on Tellus: leaves coming down by the trees in fall, dandelion seeds
 * and bees over the grass in spring. As with falling snow (snowfall.ts), a square of them goes along with the camera,
 * each one wrapping round to the far side as it leaves, and all of it is worked out on the GPU; nothing is drawn, nor
 * the ground looked up, where there is nothing.
 */
type Node = any;
const WIDE = 40; // m, the square of ground round the camera that has them over it
const WIDE_BEES = 16; // (small, so only seen close by)
const HIGH = 45; // m over the ground: from higher up they are not seen
const AROUND = 14; // m
const TOP = 9; // m, where leaves start to fall

const ruleOf = (kind: string) =>
  RULES.find((r) => r.body === 0 && r.kind === kind)!;

/** 0..1 each: how many leaves, seeds and bees there are over this ground. */
function adrift(t: number, b: Body, d: Vec3, h: number, steep: number) {
  const none = { leaves: 0, seeds: 0, bees: 0 };
  const now = b.id === 0 && h > 0 ? season(t, b.name, d[1]) : null;
  if (!now) return none;
  const site = siteDistance(b.id, d, b.radius);
  const grass = ruleOf("grass").mask(h, 0, steep, site);
  // (No tree stands by a launch site, but the wind brings some leaves there.)
  const trees =
    ruleOf("tree").mask(h, 0, steep, site) *
    (0.5 + 0.5 * smooth(150, 300, site));
  const spring =
    now.name === "spring"
      ? smooth(0.05, 0.3, now.through) * (1 - 0.7 * smooth(0.8, 1, now.through))
      : now.name === "summer"
        ? 0.3 * (1 - smooth(0, 0.3, now.through))
        : 0;
  return {
    leaves: trees * smooth(0.1, 0.7, fallColors(t, b.name, d[1])),
    seeds: grass * spring,
    bees: grass * Math.max(spring, now.name === "summer" ? 0.6 : 0),
  };
}

export class Adrift {
  readonly group = new THREE.Group();
  private up = uniform(new THREE.Vector3(0, 1, 0));
  private normal = uniform(new THREE.Vector3(0, 1, 0));
  /** How far under the camera the ground is, m. */
  private below = uniform(0);
  private off = uniform(new THREE.Vector3());
  private offBees = uniform(new THREE.Vector3());
  private light = uniform(1);
  private sun = uniform(new THREE.Vector3(0, 1, 0));
  private blown: Vec3 = [0, 0, 0];
  private t = 0;
  private readonly leaves: THREE.Mesh;
  private readonly seeds: THREE.Sprite;
  private readonly bees: THREE.Sprite;
  private looked = { at: null as Vec3 | null, t: -1, body: -1 };
  private there = { leaves: 0, seeds: 0, bees: 0 };
  private ground = 0;

  constructor() {
    this.leaves = this.makeLeaves();
    this.seeds = this.makeSeeds();
    this.bees = this.makeBees();
    for (const m of [this.leaves, this.seeds, this.bees]) {
      m.frustumCulled = false;
      m.count = Q().adrift;
      m.visible = false;
      this.group.add(m);
    }
    this.bees.count = Math.ceil(Q().adrift / 8);
    this.seeds.renderOrder = this.bees.renderOrder = 2;
  }

  /** Where one is over the ground, from the camera; and how much it shows there (0 at the edge of the square). */
  private place(wide: number, off: Node, aside: Node, height: Node) {
    const h = (k: number) => hash(instanceIndex.add(k * 7919));
    const p = mod(vec3(h(1), h(2), h(3)).mul(wide).add(off), wide)
      .sub(wide / 2)
      .toVar();
    const up: Node = this.up;
    const flat = p
      .sub(up.mul(dot(p, up)))
      .add(aside)
      .toVar();
    const slope = dot(flat, this.normal)
      .div(max(dot(up, this.normal), 0.3))
      .negate();
    const at = flat.add(up.mul(slope.sub(this.below).add(height))).toVar();
    const shows = smoothstep(wide / 2, wide * 0.36, length(p)).mul(
      smoothstep(0.3, 1, length(at)),
    );
    return { at, shows };
  }
  /** Two ways along the ground. */
  private axes(): [Node, Node] {
    const up: Node = this.up;
    const e: Node = normalize(vec3(up.z, 0, up.x.negate()));
    return [e, cross(up, e)];
  }

  private makeLeaves() {
    const h = (k: number): Node => hash(instanceIndex.add(k * 7919));
    const [e, n] = this.axes();
    // Down in slow turns, then a while along the ground, and again from the top.
    const round = fract(h(4).sub(time.mul(h(5).mul(0.03).add(0.05)))).toVar();
    const height = max(round.mul(TOP + 2).sub(2), 0.05).toVar();
    const lies = step(height, 0.06);
    const swing = time.mul(h(6).add(0.8)).add(h(7).mul(40)).toVar();
    const aside = e
      .mul(sin(swing))
      .add(n.mul(cos(swing.mul(0.8))))
      .mul(h(8).mul(0.5).add(0.3))
      .mul(lies.oneMinus());
    const { at, shows } = this.place(WIDE, this.off, aside, height);
    const size = h(9)
      .mul(0.07)
      .add(0.09)
      .mul(shows)
      .mul(smoothstep(0, 0.05, round))
      .mul(smoothstep(1, 0.95, round));
    const a = time.mul(h(10).mul(1.6).add(0.6)).add(h(11).mul(40)).toVar();
    const b = mix(
      time.mul(h(12).mul(2).add(1.2)).add(h(13).mul(40)),
      sin(time.mul(3).add(h(13).mul(40))).mul(0.25),
      lies,
    ).toVar();
    const x: Node = e
      .mul(cos(a))
      .add(n.mul(sin(a)))
      .toVar();
    const flat: Node = n.mul(cos(a)).sub(e.mul(sin(a)));
    const y: Node = flat
      .mul(cos(b))
      .add((this.up as Node).mul(sin(b)))
      .toVar();
    const face: Node = cross(x, y).toVar();
    const g = positionGeometry;
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    mat.positionNode = at.add(
      x
        .mul(g.x)
        .add(y.mul(g.y))
        .add(face.mul(g.x.mul(g.x).mul(1.1)))
        .mul(size),
    );
    // Pointed at both ends, with a rib and a stalk.
    const q = uv().sub(0.5).toVar();
    const along = q.y.add(0.42).div(0.92);
    const half = sin(along.clamp(0, 1).mul(Math.PI)).pow(0.8).mul(0.33);
    mat.maskNode = abs(q.x).lessThan(max(half, step(q.y, -0.38).mul(0.025)));
    const c = h(14).toVar();
    const tint = mix(
      mix(color(0xe0a51c), color(0xc95a16), smoothstep(0.15, 0.5, c)),
      mix(color(0xa8281a), color(0x70451f), step(0.86, c)),
      step(0.62, c),
    );
    // Lit from either side, as the sun shows through them.
    const lit = abs(dot(face, this.sun)).mul(0.65).add(0.4);
    mat.colorNode = tint
      .mul(lit.mul(this.light).toVarying())
      .mul(smoothstep(0.02, 0.05, abs(q.x)).mul(0.25).add(0.75));
    return new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 2, 1), mat);
  }

  private makeSeeds() {
    const h = (k: number): Node => hash(instanceIndex.add(k * 7919));
    const [e, n] = this.axes();
    const slow = time.mul(h(4).mul(0.3).add(0.25)).add(h(5).mul(40)).toVar();
    const aside = e
      .mul(sin(slow))
      .add(n.mul(cos(slow.mul(1.3))))
      .mul(0.8);
    const height = h(6)
      .mul(h(7))
      .mul(6)
      .add(0.7)
      .add(sin(slow.mul(1.7)).mul(0.5));
    const { at, shows } = this.place(WIDE, this.off, aside, height);
    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    });
    mat.positionNode = at;
    mat.scaleNode = h(8).mul(0.05).add(0.1);
    mat.rotationNode = sin(slow.mul(2.3)).mul(0.35);
    // A tuft of fine hairs spread over a stalk, with the seed at its foot.
    const q = uv().sub(vec2(0.5, 0.55)).toVar();
    const r = length(q).toVar();
    const turn = (atan as Node)(q.y, q.x).div(Math.PI * 2);
    const hair = smoothstep(0.22, 0.05, abs(fract(turn.mul(22)).sub(0.5)));
    const open = smoothstep(-0.12, 0.02, q.y);
    const tuft = smoothstep(0.42, 0.36, r)
      .mul(open)
      .mul(hair.mul(smoothstep(0.03, 0.4, r).mul(0.6).add(0.2)).add(0.16));
    const stalk = smoothstep(0.022, 0.008, abs(q.x))
      .mul(step(q.y, 0))
      .mul(step(-0.4, q.y));
    const seed = smoothstep(
      1,
      0.7,
      length(vec2(q.x.div(0.035), q.y.add(0.44).div(0.085))),
    );
    mat.colorNode = mix(
      vec3(0.95, 0.96, 0.93),
      vec3(0.2, 0.12, 0.06),
      seed,
    ).mul(this.light);
    mat.opacityNode = max(tuft, max(stalk.mul(0.55), seed)).mul(
      shows.toVarying(),
    );
    return new THREE.Sprite(mat);
  }

  private makeBees() {
    const h = (k: number): Node => hash(instanceIndex.add(k * 7919));
    const [e, n] = this.axes();
    // From flower to flower: a while about one place, then off to the next.
    const pace = time.mul(0.35).add(h(4).mul(40)).toVar();
    const leg = floor(pace).toVar();
    const go = smoothstep(0.62, 1, fract(pace)).toVar();
    const spot = (k: Node): Node =>
      vec2(
        hash(instanceIndex.add(k.mod(97).mul(131)).add(17)),
        hash(instanceIndex.add(k.mod(97).mul(131)).add(9001)),
      )
        .sub(0.5)
        .mul(5);
    const s: Node = mix(spot(leg), spot(leg.add(1)), go).toVar();
    const jig = time.mul(9).add(h(5).mul(40)).toVar();
    const aside = e
      .mul(s.x.add(sin(jig).mul(0.07)))
      .add(n.mul(s.y.add(cos(jig.mul(1.3)).mul(0.07))));
    const height = h(6)
      .mul(1.1)
      .add(0.45)
      .add(sin(go.mul(Math.PI)).mul(0.5))
      .add(sin(jig.mul(0.7)).mul(0.05));
    const { at, shows } = this.place(WIDE_BEES, this.offBees, aside, height);
    const mat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
    });
    mat.positionNode = at;
    mat.scaleNode = h(7).mul(0.02).add(0.09);
    mat.rotationNode = sin(jig.mul(0.4)).mul(0.3).add(h(8).sub(0.5));
    const q = uv().sub(0.5).toVar();
    const body = smoothstep(
      1,
      0.8,
      length(vec2(q.x.div(0.34), q.y.add(0.1).div(0.2))),
    );
    const stripes = smoothstep(-0.2, 0.2, sin(q.x.mul(34).add(0.6)));
    // The wings go too fast to be seen but as a haze.
    const wings = smoothstep(
      1,
      0.4,
      length(vec2(q.x.sub(0.02).div(0.26), q.y.sub(0.2).div(0.24))),
    );
    mat.colorNode = mix(
      vec3(0.8, 0.86, 0.92),
      mix(vec3(0.06, 0.035, 0.01), vec3(0.85, 0.48, 0.04), stripes),
      body,
    ).mul(this.light);
    mat.opacityNode = max(body, wings.mul(0.35)).mul(shows.toVarying());
    return new THREE.Sprite(mat);
  }

  /** dt: game seconds; t: the world's time; cam: the camera, planet-fixed; at: the same in render space; spin: the planet's turn; sun: planet-fixed; day, rain: 0..1. */
  update(
    dt: number,
    t: number,
    cam: Vec3,
    at: THREE.Vector3,
    body: Body,
    spin: number,
    sun: Vec3,
    day: number,
    rain: number,
    show: boolean,
  ) {
    const above = Math.hypot(...cam) - body.radius;
    const near = show && body.id === 0 && above < MAX_HEIGHT[0] + HIGH;
    if (near) this.look(t, cam, body);
    const height = above - this.ground;
    const some =
      near && height < HIGH ? 1 - smooth(HIGH * 0.6, HIGH, height) : 0;
    const most = Q().adrift;
    const dry = 1 - smooth(0.02, 0.25, rain);
    const count = (
      m: { count: number; visible: boolean },
      of: number,
      k: number,
    ) => {
      m.visible = some * k * of >= 1;
      if (m.visible) m.count = Math.round(of * some * k);
    };
    count(this.leaves, most, this.there.leaves);
    count(this.seeds, most * 0.6, this.there.seeds * dry);
    // (They sleep at night.)
    count(this.bees, most / 8, this.there.bees * dry * smooth(0.4, 0.8, day));
    if (!this.leaves.visible && !this.seeds.visible && !this.bees.visible)
      return;
    const up = norm(cam);
    const east = norm([up[2], 0, -up[0]]);
    this.t += dt;
    const gust = 0.7 + 0.6 * Math.max(0, Math.sin(this.t * 0.31));
    const go = add(scale(east, gust), scale(crossed(up, east), 0.35 * gust));
    const wrap = (x: number, by: number) => ((x % by) + by) % by;
    this.blown = this.blown.map((x, i) => wrap(x + go[i] * dt, WIDE)) as Vec3;
    this.off.value.set(
      ...(cam.map((x, i) => wrap(this.blown[i] - x, WIDE)) as Vec3),
    );
    this.offBees.value.set(...(cam.map((x) => wrap(-x, WIDE_BEES)) as Vec3));
    this.up.value.set(...up);
    this.below.value = height;
    this.sun.value.set(...sun);
    this.light.value = 0.12 + 0.88 * day * (1 - 0.4 * Math.min(1, rain));
    this.group.position.copy(at);
    setTurn(this.group, body, spin);
  }

  /** What there is here, and how the ground lies: looked up again when the camera has gone some way. */
  private look(t: number, cam: Vec3, body: Body) {
    const was = this.looked;
    const moved = was.at
      ? Math.hypot(cam[0] - was.at[0], cam[1] - was.at[1], cam[2] - was.at[2])
      : Infinity;
    if (moved < 1.5 && Math.abs(t - was.t) < 60 && was.body === body.id) return;
    this.looked = { at: cam, t, body: body.id };
    const d = norm(cam);
    // (The middle one of five places about it: neither a trench nor a mast under the camera tells how the ground lies.)
    const east = norm([d[2], 0, -d[0]]);
    const north = crossed(d, east);
    const h = [0, 1, 2, 3, 4]
      .map((k) =>
        groundUnder(
          body.id,
          k
            ? add(cam, scale(k % 2 ? east : north, k > 2 ? -AROUND : AROUND))
            : cam,
        ),
      )
      .sort((x, y) => x - y)[2];
    const n = surfaceNormal(body.id, d, body.radius, 12);
    this.ground = h;
    this.normal.value.set(...n);
    const steep = 1 - (n[0] * d[0] + n[1] * d[1] + n[2] * d[2]);
    this.there = adrift(t, body, d, h, steep);
  }
}
