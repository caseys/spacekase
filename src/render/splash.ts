import * as THREE from "three/webgpu";
import {
  atan,
  dot,
  exp,
  float,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  modelViewMatrix,
  modelWorldMatrix,
  positionLocal,
  select,
  smoothstep,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { BODIES, type Body } from "../sim/bodies";
import type { SimEvent, Snapshot } from "../sim/protocol";
import { add, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { surfaceHeight } from "../terrain/height";
import { LIQUID_LAYER, fxMaterial, toFx } from "./fx";
import { CLARITY, blobAt, liquidAt } from "./liquid";
import { NOISE_PERIOD, bakedNoise } from "./noiseTex";
import { pointShine, pointTint } from "./sharedLights";
import { atBody, fixedToWorld, worldToFixed } from "../sim/axis";

type Node = any;

/** How many can be seen at once; one more takes the place of the oldest. */
const MOST = 3;
/** Drops and clumps of water in one. */
const N = 1000;
/**
 * Where liquids are drawn as such (liquid.ts), most of it is that: blobs in strands, STRAND to each, that join, stretch
 * and pinch off, and only so much of the clumps among them, and so strong.
 */
const BLOBS = 1500;
const STRAND = 10;
const CLUMPS = 0.3;
const FAINT = 0.55;
/** How much of the smoke before it one blob takes away. */
const CLEARS = 0.6;
/** The last mist has gone, s after it. */
const LAST = 9;

/**
 * What the sea itself does where something fell in (nearOcean.ts draws it): at, in the planet's turning frame, where that
 * water would lie in a calm; age, s;
 * wide, m: the ring it was thrown up from; high, m: how far up.
 */
export interface Ripple {
  at: Vec3;
  age: number;
  wide: number;
  high: number;
}

/**
 * Water thrown up by what falls into the sea: a wall of it round the hull, drops flying out of that, the column that
 * shoots up as the hole closes, and mist left hanging. Where each clump is follows on the GPU from its age alone: a
 * throw, slowed by the air. One draw each, and none when there is nothing to see.
 */
/** What spray is in shadow, and the water seen from under it: as ever, or tinted by the sea of the world (Body.sea). */
const SPRAY_SHADE = uniform(new THREE.Color(0.3, 0.47, 0.55));
const MURK_DEEP = uniform(new THREE.Color(0.004, 0.045, 0.07));
const MURK_HIGH = uniform(new THREE.Color(0.09, 0.36, 0.4));
const OWN = new THREE.Color();
/** The sea of this world: home's, or its maker's color for spray in shadow and for the water seen from under it. */
function tintSea(sea: number | undefined, fog: number | undefined) {
  if (sea === undefined && fog === undefined) {
    SPRAY_SHADE.value.setRGB(0.3, 0.47, 0.55);
    MURK_DEEP.value.setRGB(0.004, 0.045, 0.07);
    MURK_HIGH.value.setRGB(0.09, 0.36, 0.4);
    return;
  }
  // Spray is the color of the water; what is seen from under it is the color of its fog, where the maker gave one.
  OWN.set(sea ?? fog!);
  SPRAY_SHADE.value.copy(OWN).multiplyScalar(1.6).addScalar(0.04);
  OWN.set(fog ?? sea!);
  MURK_DEEP.value.copy(OWN).multiplyScalar(0.25);
  MURK_HIGH.value.copy(OWN).multiplyScalar(1.1);
}
/** The light of a fire near by on spray, at a place in its splash: through it as much as off it. */
const fireOn = (at: Node): Node =>
  varying(pointShine(modelWorldMatrix.mul(vec4(at, 1)).xyz));
class Splash {
  readonly mesh: THREE.Sprite;
  /**
   * As liquid, which lies under all smoke and fire. So the strands before the middle are drawn once more, among those: to
   * thin what is over them.
   */
  readonly wet: THREE.Sprite[];
  private readonly uEye = uniform(new THREE.Vector2(1, 0));
  ripple: Ripple | null = null;
  private readonly uWet = uniform(0);
  private readonly uAge = uniform(0);
  private readonly uWide = uniform(1);
  private readonly uHigh = uniform(5);
  private readonly uG = uniform(9.8);
  private readonly uSeed = uniform(0);
  private readonly uLight = uniform(new THREE.Color(1, 1, 1));

  constructor() {
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    const h = (k: number): Node =>
      hash(instanceIndex.add(k * 7919).add(this.uSeed as Node));
    const i = float(instanceIndex).div(N);
    // Which it is: wall, drops, column, mist.
    const drop: Node = i.greaterThan(0.4).and(i.lessThan(0.86));
    const column: Node = i.greaterThanEqual(0.86).and(i.lessThan(0.97));
    const mist: Node = i.greaterThanEqual(0.97);
    const { uWide, uHigh, uG } = this;
    // Speed it takes to get that high, and the time up and down again.
    const speed: Node = uHigh.mul(uG).mul(2).sqrt();
    const flight: Node = speed.mul(2).div(uG);
    const starts: Node = select(
      column,
      flight.mul(0.3).add(h(1).mul(0.25)),
      h(1).mul(h(2)).mul(flight).mul(0.3),
    );
    const t: Node = max(this.uAge.sub(starts), 0);
    const a: Node = h(3).mul(Math.PI * 2);
    // The wall isn't even: higher in a few fingers round it.
    const finger: Node = a
      .mul(5)
      .add(this.uSeed)
      .sin()
      .mul(0.14)
      .add(a.mul(11).add(this.uSeed.mul(3)).sin().mul(0.1))
      .add(0.76);
    const up: Node = speed.mul(
      select(
        mist,
        h(4).mul(0.3).add(0.1),
        select(
          column,
          h(4).mul(0.6).add(0.25),
          select(drop, h(4).mul(0.75).add(0.4), h(4).sqrt().mul(finger)),
        ),
      ),
    );
    const out: Node = speed.mul(
      select(
        mist,
        h(5).mul(0.3).add(0.1),
        select(
          column,
          h(5).mul(0.05),
          select(drop, h(5).mul(0.5).add(0.15), h(5).mul(0.14).add(0.2)),
        ),
      ),
    );
    const from: Node = uWide.mul(
      select(column, h(6).mul(0.35), h(6).mul(0.35).add(0.95)),
    );
    const slow: Node = select(mist, float(1.3), float(0.22)); // 1/s
    const went: Node = float(1)
      .sub(exp(t.mul(slow).negate()))
      .div(slow);
    const falls: Node = select(mist, uG.mul(0.03), uG.mul(0.5));
    const y: Node = up.mul(went).sub(t.mul(t).mul(falls));
    const vy: Node = up.sub(t.mul(falls).mul(2));
    const life: Node = select(
      mist,
      h(7).mul(4).add(4),
      flight.mul(1.25).add(0.4),
    );
    const u: Node = t.div(life).min(1);
    const away: Node = from.add(out.mul(went));
    const at: Node = vec3(a.cos().mul(away), y, a.sin().mul(away));
    mat.positionNode = at;
    const fire = fireOn(at);
    const size: Node = select(
      mist,
      uHigh.mul(0.35).mul(u.sqrt().mul(1.6).add(0.4)),
      select(
        drop,
        uHigh
          .mul(0.005)
          .add(0.025)
          .mul(h(8).mul(h(8)).mul(2.2).add(0.5)),
        uHigh
          .mul(0.055)
          .add(0.16)
          .mul(h(8).mul(0.8).add(0.6))
          .mul(u.mul(1.6).add(0.7)),
      ),
    );
    // Drawn out along its way while it is quick.
    const long: Node = select(
      mist,
      float(1),
      vy.abs().div(speed).mul(3).add(1),
    );
    // (among liquid, fewer of them)
    const kept: Node = select(
      mist.or(h(10).lessThan(mix(float(1), float(CLUMPS), this.uWet))),
      float(1),
      float(0),
    );
    mat.scaleNode = vec2(size, size.mul(long)).mul(kept);
    const thick: Node = select(
      mist,
      float(0.12),
      select(drop, float(0.9), float(0.75)),
    );
    const vA = varying(
      smoothstep(0, 0.06, t)
        .mul(
          float(1)
            .sub(u)
            .pow(select(mist, float(1.2), float(0.8))),
        )
        .mul(thick)
        .mul(smoothstep(-0.3, 0.7, y)),
      "vSplashA",
    ) as Node;
    const vSeed = varying(h(9), "vSplashSeed") as Node;
    const vDrop = varying(select(drop, float(1), float(0)), "vSplashDrop");
    const p = uv().sub(0.5).mul(2);
    const off = vec2(
      vSeed.mul(NOISE_PERIOD),
      vSeed.mul(7.3).fract().mul(NOISE_PERIOD),
    );
    // Torn into strings and beads, not smoke.
    const lump = bakedNoise(uv().mul(2.3).add(off))
      .mul(0.55)
      .add(bakedNoise(uv().mul(9.3).add(off.yx)).mul(0.45));
    const shade = dot(p, vec2(0.15, 0.4)).add(lump.mul(0.6)).add(0.6);
    mat.colorNode = mix(SPRAY_SHADE, vec3(0.97, 0.99, 1), shade.clamp(0, 1))
      .mul(this.uLight)
      .mul(pointTint(fire))
      .add(fire.mul(shade.clamp(0.4, 1)));
    const round = smoothstep(float(1), float(0.45), length(p));
    const torn = smoothstep(
      float(1),
      float(0.25),
      length(p).add(lump.mul(1.15)),
    ).mul(smoothstep(float(1), float(0.75), length(p)));
    mat.opacityNode = mix(torn, round, vDrop)
      .mul(vA)
      .mul(mix(float(1), float(FAINT), this.uWet));
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    toFx(this.mesh);
    this.wet = [this.liquid(false), this.liquid(true)];
  }

  /** The same throw as liquid: a crown of strands that lean outward, and a column of them after it. */
  private liquid(clears: boolean) {
    const { uWide, uHigh, uG } = this;
    const strand: Node = float(instanceIndex).div(STRAND).floor();
    const own = (k: number): Node =>
      hash(instanceIndex.add(k * 6151).add(this.uSeed as Node));
    const all = (k: number): Node =>
      hash(strand.add(k * 3571).add(this.uSeed as Node));
    const column: Node = strand.greaterThanEqual((BLOBS / STRAND) * 0.82);
    const speed: Node = uHigh.mul(uG).mul(2).sqrt();
    const flight: Node = speed.mul(2).div(uG);
    const t: Node = max(
      this.uAge.sub(
        select(
          column,
          flight.mul(0.3).add(all(1).mul(0.3)),
          all(1).mul(all(2)).mul(flight).mul(0.15),
        ),
      ),
      0,
    );
    const way: Node = all(3).mul(Math.PI * 2);
    // (whole strands, or they would be cut where the two meet)
    const before: Node = way
      .cos()
      .mul(this.uEye.x)
      .add(way.sin().mul(this.uEye.y))
      .greaterThan(0);
    const a: Node = way.add(own(3).sub(0.5).mul(0.09));
    // Along a strand each blob goes a little faster than the last, which draws it out until it breaks.
    const along: Node = own(4).mul(0.35).add(0.65);
    const up: Node = speed
      .mul(
        select(
          column,
          all(4).mul(0.35).add(0.5),
          all(4).sqrt().mul(0.6).add(0.4),
        ),
      )
      .mul(along);
    const out: Node = speed
      .mul(select(column, all(5).mul(0.06), all(5).mul(0.24).add(0.14)))
      .mul(along);
    const slow = 0.22;
    const went: Node = float(1)
      .sub(exp(t.mul(-slow)))
      .div(slow);
    const y: Node = up.mul(went).sub(t.mul(t).mul(uG).mul(0.5));
    const away: Node = uWide
      .mul(select(column, all(6).mul(0.35), all(6).mul(0.3).add(0.9)))
      .add(out.mul(went));
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    const at: Node = vec3(a.cos().mul(away), y, a.sin().mul(away));
    mat.positionNode = at;
    const fire = fireOn(at);
    const fast: Node = out.mul(exp(t.mul(-slow)));
    const v: Node = modelViewMatrix.mul(
      vec4(
        a.cos().mul(fast),
        up.mul(exp(t.mul(-slow))).sub(uG.mul(t)),
        a.sin().mul(fast),
        0,
      ),
    );
    mat.rotationNode = atan(v.x.negate(), v.y);
    const u: Node = t.div(flight.mul(1.1).add(0.3)).min(1);
    const long: Node = v.xy.length().div(speed).mul(2).add(1);
    const wide: Node = uHigh
      .mul(0.045)
      .add(0.14)
      .mul(own(8).mul(0.8).add(0.6))
      .mul(float(1).sub(u.pow(3)));
    const shown: Node = t.greaterThan(0).and(y.greaterThan(-1));
    mat.scaleNode = vec2(wide.div(long.sqrt()), wide.mul(long)).mul(
      select(clears ? shown.and(before) : shown, float(1), float(0)),
    );
    mat.colorNode = mix(
      (SPRAY_SHADE as Node).mul(1.2),
      vec3(0.93, 0.97, 1),
      varying(all(9).mul(0.7), "vSplashFoam") as Node,
    )
      .mul(this.uLight)
      .mul(pointTint(fire))
      .add(fire);
    mat.opacityNode = blobAt(uv().sub(0.5)).mul(clears ? CLEARS : 0.8);
    if (clears) {
      // (takes light away, and lets more of what is behind through: fx.ts)
      mat.blendSrc = THREE.ZeroFactor;
      mat.blendDst = mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
      mat.blendSrcAlpha = THREE.OneFactor;
    }
    const sprite = new THREE.Sprite(mat);
    sprite.count = BLOBS;
    sprite.frustumCulled = false;
    sprite.renderOrder = clears ? 7 : 3;
    sprite.visible = false;
    toFx(sprite);
    if (!clears) sprite.layers.set(LIQUID_LAYER);
    return sprite;
  }

  start(at: Vec3, wide: number, high: number, g: number) {
    this.ripple = { at, age: 0, wide, high };
    this.uWide.value = wide;
    this.uHigh.value = high;
    this.uG.value = g;
    this.uSeed.value = Math.floor(Math.random() * 1000);
  }

  update(
    dt: number,
    bodyRel: Vec3,
    body: Body,
    spin: number,
    light: THREE.Color,
    sway: (at: Vec3) => Vec3,
    liquid: boolean,
    eye: THREE.Vector3,
  ) {
    const r = this.ripple;
    if (r) r.age += dt;
    if (r && r.age > Math.max(LAST, RIPPLES)) this.ripple = null;
    this.mesh.visible = !!r && r.age < LAST;
    for (const w of this.wet) w.visible = this.mesh.visible && liquid;
    this.uWet.value = liquid ? 1 : 0;
    if (!r || !this.mesh.visible) return;
    this.uAge.value = r.age;
    this.uLight.value.copy(light);
    const at = fixedToWorld(body, add(r.at, sway(r.at)), spin);
    this.mesh.position.set(
      bodyRel[0] + at[0],
      bodyRel[1] + at[1],
      bodyRel[2] + at[2],
    );
    this.mesh.quaternion.setFromUnitVectors(Y, UP.set(...norm(at)));
    for (const w of this.wet) {
      w.position.copy(this.mesh.position);
      w.quaternion.copy(this.mesh.quaternion);
    }
    TO_EYE.copy(eye).sub(this.mesh.position);
    TO_EYE.applyQuaternion(TURN.copy(this.mesh.quaternion).invert());
    this.uEye.value.set(TO_EYE.x, TO_EYE.z);
  }
}
const Y = new THREE.Vector3(0, 1, 0);
const UP = new THREE.Vector3();
const TO_EYE = new THREE.Vector3();
const TURN = new THREE.Quaternion();

/** The rings and the foam are gone, s after it. */
export const RIPPLES = 24;

/** Under water: what lies further off than the cabin's walls fades into green-blue. */
class Murk {
  readonly mesh: THREE.Mesh;
  private readonly uDeep = uniform(0);
  private readonly uLight = uniform(1);
  constructor() {
    const mat = fxMaterial(new THREE.MeshBasicNodeMaterial(), "over");
    mat.side = THREE.BackSide;
    const high = positionLocal.normalize().y;
    mat.colorNode = mix(MURK_DEEP, MURK_HIGH, smoothstep(-0.7, 1, high)).mul(
      this.uLight,
    );
    mat.opacityNode = this.uDeep.mul(
      mix(float(0.97), float(0.8), smoothstep(0.2, 1, high)),
    );
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
    toFx(this.mesh);
  }
  /** deep: m of water over the eye, less than none above it. clear: what is nearer than this is inside, m. */
  update(
    deep: number,
    clear: number,
    eye: THREE.Vector3,
    up: Vec3,
    light: number,
  ) {
    this.uDeep.value = THREE.MathUtils.smoothstep(deep, -0.1, 0.25);
    this.mesh.visible = this.uDeep.value > 0;
    if (!this.mesh.visible) return;
    this.uLight.value = light;
    this.mesh.scale.setScalar(clear);
    this.mesh.position.copy(eye);
    this.mesh.quaternion.setFromUnitVectors(Y, UP.set(...up));
  }
}

export class Splashes {
  readonly group = new THREE.Group();
  private readonly all = Array.from({ length: MOST }, () => new Splash());
  private readonly murk = new Murk();
  private body = -1;
  private readonly light = new THREE.Color();
  /** Where the drawn waves have carried the water, m, at a place in a body's turning frame: rings, foam and spray go along, as the ship does. */
  sway: (body: number, at: Vec3, t: number) => Vec3 = () => [0, 0, 0];

  constructor() {
    for (const s of this.all) this.group.add(s.mesh, ...s.wet);
    this.group.add(this.murk.mesh);
  }

  /**
   * Something has fallen into the sea of a body. at: any point above or below it, in its turning frame; wide: its
   * radius, m; speed: m/s.
   */
  add(body: Body, at: Vec3, wide: number, speed: number) {
    if (!wet(body, at)) return;
    if (body.id !== this.body) this.clear();
    this.body = body.id;
    const age = (s: Splash) => s.ripple?.age ?? Infinity;
    const free = this.all.reduce((a, b) => (age(b) > age(a) ? b : a));
    const high = Math.min(45, 1.2 * wide + 1.4 * speed * Math.sqrt(wide / 1.5));
    const here = scale(norm(at), body.radius);
    let calm = here;
    for (let i = 0; i < 3; i++)
      calm = sub(here, this.sway(body.id, calm, this.t));
    free.start(calm, wide, high, body.mu / body.radius ** 2);
  }
  /** Something has gone up on the water, or low over it, with so much fuel, kg. */
  blast(body: Body, at: Vec3, fuel: number) {
    this.add(body, at, 2 + 0.5 * Math.cbrt(Math.max(0, fuel)), 40);
  }
  /** What happens to the ship, and to the crew outside (its end is a blast). */
  felt(e: SimEvent, snap: Snapshot | null, craft: { area: number[] }) {
    if (!snap) return;
    const fell = (body: number, r: Vec3, wide: number, speed: number) =>
      this.add(BODIES[body], atBody(BODIES[body], snap.t, r), wide, speed);
    const wide = Math.sqrt(craft.area[snap.stageIdx] / Math.PI);
    if (e.type === "touchdown" && e.water)
      fell(snap.body, snap.r, wide, e.speed);
    else if (e.type === "surfaced") fell(snap.body, snap.r, wide, 2);
    else if (e.type === "eva" && e.what === "splash") {
      const o = snap.crew.out.find((x) => x.id === e.id);
      if (o) fell(o.body, o.r, 0.3, 4);
    }
  }
  clear() {
    for (const s of this.all) s.ripple = null;
  }
  /** What the sea has to show of them on that body. */
  ripples(body: number): Ripple[] {
    return body === this.body ? this.all.flatMap((s) => s.ripple ?? []) : [];
  }

  private t = 0;
  private last = 0;
  private wasClear = false;
  /** over: the ship is no more, and the world's time stands still: its splash falls back all the same. liquid: water can be drawn as such (not in a headset). t: sim time, so that a splash keeps up with the ship however slowly it is drawn. eye: the camera. area: of the ship whose cabin it may be in, m². map: nothing of it shows. */
  update(
    t: number,
    body: Body,
    bodyRel: Vec3,
    spin: number,
    sun: THREE.DirectionalLight,
    eye: THREE.Vector3,
    area: number,
    map: boolean,
    liquid: boolean,
    over: boolean,
  ) {
    const now = performance.now();
    const dt = over
      ? Math.min(0.1, (now - this.last) / 1000)
      : Math.max(0, t - this.t);
    this.last = now;
    this.t = t;
    if (body.id !== this.body) this.clear();
    tintSea(body.sea?.color, body.sea?.fog);
    const k = 0.05 + 0.95 * Math.min(1, sun.intensity / 3.2);
    this.light.setRGB(1, 1, 1).lerp(sun.color, 0.6).multiplyScalar(k);
    for (const s of this.all)
      s.update(
        dt,
        bodyRel,
        body,
        spin,
        this.light,
        (at) => this.sway(body.id, at, t),
        liquid,
        eye,
      );
    this.group.visible = !map;
    // (as clear as the pad's water, which says so itself each frame while its pad is drawn)
    if (!map)
      for (const s of this.all)
        if (s.wet[0].visible) liquidAt(s.wet[0].position, "splash");
    const clear = !map && this.all.some((s) => s.wet[0].visible);
    if (clear || this.wasClear) CLARITY.value = clear ? 1 : 0;
    this.wasClear = clear;
    const at = sub([eye.x, eye.y, eye.z], bodyRel);
    const deep = body.radius - len(at);
    this.murk.update(
      deep > -1 && wet(body, worldToFixed(body, at, spin)) ? deep : -1,
      // (a thicker haze, as its maker said, brings the murk nearer: 0.5 is ours)
      (1.8 * Math.sqrt(area / Math.PI) * 0.5) /
        Math.max(0.05, body.sea?.haze ?? 0.5), // the cabin's own walls are nearer
      eye,
      norm(at),
      k,
    );
  }
}
/** There is sea at that place, in the turning frame of the body. */
const wet = (body: Body, at: Vec3) =>
  !!body.ocean && surfaceHeight(body.id, norm(at), body.radius) <= 0;
