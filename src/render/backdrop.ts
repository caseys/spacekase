import * as THREE from "three/webgpu";
import { AU_M } from "../sim/bodies";
import { MIDDLE, RING_UP } from "../sim/galaxy";
import type { Vec3 } from "../sim/vec";
import type { AirNodes } from "./sky";
import { airLit, NIGHT_AIR, skyDay, skyParts } from "./skyColor";
import {
  asin,
  atan,
  cos,
  cameraPosition,
  cameraProjectionMatrix,
  dot,
  exp,
  float,
  instancedBufferAttribute,
  length,
  max,
  min,
  mix,
  modelViewMatrix,
  normalize,
  positionLocal,
  positionWorld,
  select,
  sin,
  smoothstep,
  sqrt,
  texture,
  time,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import milkyWayWorker from "./milkyWayWorker.ts?worker&url";
import { keepMap, keptMap } from "./keptMaps";
import { glarePx } from "./detail";

// The sky beyond the atmosphere: a baked Milky Way, ~9k stars with realistic colours and
// magnitudes, and the sun's disc and corona. Everything sits on huge shells that follow the
// camera and is drawn before the atmosphere pass, which dims and reddens it through the air.
// The sky itself is drawn last of what is solid, and only where none of that is: the cabin one
// sits in, the ground and the ships cover most of a picture, and its light is worked out for
// every pixel of each eye in a headset.

type Node = any;

const R_SKY = 2e9;
const R_STARS = 1e9;
const N_STARS = 12000;
/** space × boost under which the stars are not drawn: the brightest of them would add 2e-4 to a sky of at least 0.1. */
const STARS_GONE = 1e-5;

/** AU from the black hole: from here in the sky no longer turns, and the band is as bright all round; from there out it is all as it is from a star. */
const INSIDE = 300;
const OUTSIDE = 1500;

/** Approximate blackbody colour of a star at temperature T (K), normalised to max 1. */
function starColor(T: number): [number, number, number] {
  const t = T / 100;
  const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332;
  const g =
    t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  const c = [r, g, b].map((x) => Math.min(255, Math.max(0, x)) / 255);
  const m = Math.max(...c);
  return [c[0] / m, c[1] / m, c[2] / m];
}

/** Small seeded PRNG so the sky is the same every launch. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Backdrop {
  /** Galactic frame: the group's local +Y is the galactic pole, +X the galactic centre. */
  readonly group = new THREE.Group();
  /** The stars, drawn only where they add something (update). */
  private readonly stars: THREE.Sprite;
  private readonly uSpace = uniform(1); // 0 in full daylight air, 1 in space / at night
  private readonly uDay = uniform(0); // how much of the day sky painted here there is, 0..1
  private readonly uAir = uniform(0); // looking through air: stars twinkle
  private readonly uPx = uniform(1); // world size of one CSS pixel at the star shell
  private readonly uSun = uniform(new THREE.Vector3(1, 0, 0));
  /** rad: half the sun's disc; 0 where there is none. And its color, ours being white. */
  private readonly uSunSize = uniform(0.0062);
  private readonly uSunOn = uniform(1);
  private readonly uSunCol = uniform(new THREE.Color(1, 1, 1));
  private readonly mwTex: THREE.DataTexture;
  private readonly uMw = uniform(0); // fades the Milky Way in once baked
  /** 1 among the stars, where the band is brightest toward the middle; 0 in the middle. */
  private readonly uCore = uniform(1);
  /** Scene axes to the galaxy's. */
  private readonly uInv = uniform(new THREE.Matrix3());
  private readonly uBoost = uniform(1); // eye adaptation: >1 when nothing bright is in view
  private boost = 1;
  private lastT = performance.now();

  /** Overhead, for the plain sky of VR. */
  readonly uUp = uniform(new THREE.Vector3(0, 1, 0));

  /** The light of the Milky Way in a direction, scene axes. */
  readonly milkyWay: (d: Node) => Node;
  /** The middle of the planet whose air the sky draws, scene axes (frameView.ts). */
  readonly uMid = uniform(new THREE.Vector3());
  /**
   * The air the sky draws itself, where there is no sky pass. full: its day, dusk and rim (with the haze, vrSky.ts); rim:
   * only its blue edge from space (a headset at Low); none: back to the sky without it.
   */
  readonly withAir: (air: AirNodes, how: "none" | "rim" | "full") => void;
  /** plainSky: there is no atmosphere pass (VR), so daylight is a blue painted on the sky sphere, paler toward the horizon. */
  constructor(plainSky = false) {
    this.lookFrom([0, 0, 0]);
    this.group.renderOrder = -3;

    // ---- Milky Way + sun on the sky sphere.
    const W = 1024;
    const H = 512;
    this.mwTex = new THREE.DataTexture(
      new Uint16Array(W * H * 4),
      W,
      H,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    Object.assign(this.mwTex, {
      magFilter: THREE.LinearFilter,
      minFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      generateMipmaps: false,
    });
    this.mwTex.needsUpdate = true;
    const show = (data: Uint16Array) => {
      (this.mwTex.image as { data: Uint16Array }).data = data;
      this.mwTex.needsUpdate = true;
      this.uMw.value = 1;
    };
    void keptMap("milkyWay", milkyWayWorker).then((kept) => {
      if (kept) return show(kept as Uint16Array);
      const w = new Worker(milkyWayWorker, { type: "module" });
      w.onmessage = ({ data }: MessageEvent<Uint16Array>) => {
        w.terminate();
        keepMap("milkyWay", milkyWayWorker, data);
        show(data);
      };
      w.onerror = () => w.terminate();
      w.postMessage({ W, H });
    });

    const skyMat = new THREE.MeshBasicNodeMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth, // (turned round with depth: no farther than what is there)
    });
    // Held against the depth of what was drawn before it, at the far end of depth itself: its shell is nearer than
    // the worlds far off, and would hide them. (Depth turned round has 0 there, and a lens for it has no −1 here.)
    // Exactly there, and let through where depth is as it was cleared, by a test that takes the same: 0 is 0 whatever
    // it is divided by, and w by itself is 1, in floats and in 24 bits. A hair nearer instead would be nearer than
    // ground a long way off (turned round, a millionth is 100 km), and the sky would be drawn over it.
    const flatAt: Node = cameraProjectionMatrix.mul(
      modelViewMatrix.mul(vec4(positionLocal, 1)),
    );
    const turned: Node = (cameraProjectionMatrix as Node)
      .element(2)
      .element(2)
      .greaterThan(-0.5);
    skyMat.vertexNode = vec4(
      flatAt.xy,
      select(turned, float(0), flatAt.w),
      flatAt.w,
    );
    const milky = (g: Node): Node => {
      const t: Node = texture(
        this.mwTex,
        vec2(
          atan(g.z, g.x)
            .div(2 * Math.PI)
            .add(0.5),
          float(0.5).sub(asin(g.y).div(Math.PI)),
        ),
      ).level(float(0));
      return t.rgb
        .mul(mix(t.a, 1, this.uCore))
        .mul(this.uMw)
        .mul(this.uSpace)
        .mul(this.uBoost.sub(1).mul(0.6).add(1));
    };
    const mw = milky(normalize(positionLocal)); // galactic direction
    this.milkyWay = (d) => milky(this.uInv.mul(d));
    const d = normalize(positionWorld.sub(cameraPosition));
    const mu = dot(d, this.uSun);
    const disc = smoothstep(
      cos(this.uSunSize.mul(1.15)),
      cos(this.uSunSize.mul(0.85)),
      mu,
    ).mul(80);
    // Corona: a tight bright halo and a wide faint one; mostly a space look (air makes its own glare).
    const near = float(0.0062).div(this.uSunSize).pow(2); // both grow with the disc
    const corona = exp(mu.sub(1).mul(2500).mul(near))
      .mul(1.4)
      .add(exp(mu.sub(1).mul(120).mul(min(near, 1))).mul(0.02))
      .mul(this.uSpace.mul(0.8).add(0.2));
    const far = mw.add(
      vec3(1.0, 0.93, 0.82)
        .mul(this.uSunCol)
        .mul(disc.add(corona))
        .mul(this.uSunOn),
    );
    // (Where there is a sky pass, it adds this itself.)
    const night = NIGHT_AIR.mul(
      exp(max(dot(d, this.uUp), 0).mul(-5))
        .mul(0.85)
        .add(0.15),
    );
    skyMat.colorNode = plainSky
      ? far
          .add(night)
          .add(
            skyDay(
              vec3(0.5, 0.68, 0.9),
              vec3(0.07, 0.2, 0.56),
              smoothstep(0, 0.6, dot(d, this.uUp)),
            ).mul(this.uDay),
          )
      : far;
    skyMat.fog = false;
    const bare: Node = skyMat.colorNode;
    /** From space, the planet's blue rim: lit as the haze before the ground is (vrSky.ts), the edge and the disc turning orange together, and gone at night. */
    const rimOf = (air: AirNodes): Node => {
      const { uR, uHr, uAmb, uBetaR } = air;
      // Past the planet's edge: the air a look skims through, thickest where it comes closest.
      const c = cameraPosition.sub(this.uMid);
      const near = max(dot(c, d).negate(), 0);
      const p = c.add(d.mul(near));
      const h = length(p).sub(uR);
      const out = smoothstep(15_000, 60_000, length(c).sub(uR));
      const much = exp(max(h, 0).div(uHr).negate())
        .mul(sqrt(uR.mul(uHr).mul(6.28)))
        .mul(smoothstep(0, 200_000, near));
      const lit = dot(normalize(p), this.uSun);
      return airLit(uAmb, lit, max(dot(d, this.uSun), 0))
        .mul(float(1).sub(exp(uBetaR.mul(much).negate())))
        .mul(smoothstep(-0.12, 0.2, lit))
        .mul(out);
    };
    /** The day's sky with the air's own light: white low down, orange toward a low sun; and from space its blue rim. */
    this.withAir = (air, how) => {
      skyMat.needsUpdate = true;
      if (how === "none") {
        skyMat.colorNode = bare;
        return;
      }
      if (how === "rim") {
        skyMat.colorNode = bare.add(rimOf(air));
        return;
      }
      const { day, dusk, round, sunUp } = skyParts(d, this.uUp, this.uSun);
      skyMat.colorNode = far
        .add(day.add(round).mul(this.uDay))
        .add(dusk.mul(this.uAir).mul(smoothstep(-0.25, -0.02, sunUp)))
        .add(rimOf(air))
        .add(night);
    };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(R_SKY, 48, 24), skyMat);
    sky.frustumCulled = false;
    // After all that is solid and writes depth (nothing solid but this leaves it unwritten), before all that is seen
    // through: the stars, the far worlds, the clouds and the black hole go over it as they did. In a group of its own,
    // or it would be drawn with the stars' group, first of all.
    sky.renderOrder = 0.5;
    const last = new THREE.Group();
    last.add(sky);
    this.group.add(last);

    // ---- Stars: instanced soft sprites.
    const rand = rng(1977);
    const pos = new Float32Array(N_STARS * 3);
    const size = new Float32Array(N_STARS);
    const col = new Float32Array(N_STARS * 4);
    for (let i = 0; i < N_STARS; i++) {
      // Counts rise ~2.8× per magnitude: few bright stars, many faint ones (m from ~−1 to 7.5).
      const m = 8 + Math.log10(Math.max(1e-6, rand())) / 0.45;
      // Faint stars crowd toward the galactic plane; bright (near) ones are spread evenly.
      const plane = m > 4 && rand() < 0.45;
      const lon = rand() * 2 * Math.PI;
      let lat = Math.asin(rand() * 2 - 1);
      if (plane)
        lat = Math.max(
          -1.5,
          Math.min(1.5, (rand() + rand() + rand() - 1.5) * 0.3),
        );
      pos.set(
        [
          Math.cos(lat) * Math.cos(lon) * R_STARS,
          Math.sin(lat) * R_STARS,
          Math.cos(lat) * Math.sin(lon) * R_STARS,
        ],
        i * 3,
      );
      // Temperature: mostly sun-like and cooler; bright stars are more often hot and blue.
      const hot = rand() < (m < 2.5 ? 0.35 : 0.08);
      const T = hot
        ? 9000 + rand() ** 1.5 * 16000
        : 3200 + rand() ** 1.2 * 4500;
      const [r, gg, b] = starColor(T);
      const I = 0.55 * 10 ** (-0.4 * (m - 6) * 0.5);
      // Colour saturation fades for faint stars (the eye sees them grey-white).
      const sat = Math.min(1, 0.35 + I * 0.25);
      col.set(
        [
          (1 - sat + sat * r) * I,
          (1 - sat + sat * gg) * I,
          (1 - sat + sat * b) * I,
          rand(),
        ],
        i * 4,
      );
      size[i] = 2.2 + Math.max(0, 3.5 - m) * 1.1;
    }
    const pA = new THREE.InstancedBufferAttribute(pos, 3);
    const sA = new THREE.InstancedBufferAttribute(size, 1);
    const cA = new THREE.InstancedBufferAttribute(col, 4);
    const starMat = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    starMat.fog = false;
    starMat.positionNode = instancedBufferAttribute(pA);
    starMat.scaleNode = (instancedBufferAttribute(sA) as Node).mul(this.uPx);
    const c: Node = instancedBufferAttribute(cA);
    const ph = c.w;
    const twinkle = sin(time.mul(ph.mul(9).add(6)).add(ph.mul(40)))
      .mul(this.uAir.mul(0.45))
      .add(1);
    const r = length(uv().sub(0.5)).mul(2);
    starMat.colorNode = c.xyz.mul(twinkle).mul(this.uSpace).mul(this.uBoost);
    starMat.opacityNode = exp(r.mul(r).mul(-7)).mul(smoothstep(1, 0.7, r));
    const stars = (this.stars = new THREE.Sprite(starMat));
    stars.count = N_STARS;
    stars.frustumCulled = false;
    stars.renderOrder = -2;
    this.group.add(stars);
  }

  /** The galaxy as it lies from a place (m from Helios): its pole always the same, and its bright middle toward the black hole. */
  private lookFrom(eye: Vec3) {
    const to = new THREE.Vector3(
      MIDDLE[0] - eye[0] / AU_M,
      MIDDLE[1] - eye[1] / AU_M,
      MIDDLE[2] - eye[2] / AU_M,
    );
    this.uCore.value = THREE.MathUtils.smoothstep(to.length(), INSIDE, OUTSIDE);
    const up = new THREE.Vector3(...RING_UP);
    to.addScaledVector(up, -to.dot(up)); // along its plane
    if (to.length() < INSIDE) return; // (close by, or over it, the hole is now here, now there)
    to.normalize();
    const m = new THREE.Matrix4().makeBasis(to, up, to.clone().cross(up));
    this.group.quaternion.setFromRotationMatrix(m);
    this.uInv.value.setFromMatrix4(m).transpose();
  }

  /**
   * eye: the same place, m from Helios. camPos: camera position (the group follows it). sun: the way to it (world, unit), half its disc (rad, 0: none) and its color. space: 0 in bright
   * daylight air .. 1 in space/night. day: how much of the plain day sky there is. air: how much air we look through (twinkle). fov in degrees.
   * glare 0..1: how much bright stuff (the sun, a sunlit planet) is in view; with none, the eye
   * adapts and the stars come up (over ~2 s, like pupils opening; faster closing).
   */
  update(
    eye: Vec3,
    camPos: THREE.Vector3,
    sun: { dir: THREE.Vector3; size: number; color: THREE.Color },
    space: number,
    day: number,
    air: number,
    fov: number,
    glare = 1,
  ) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    const target = 1 + 2.6 * (1 - glare) * space;
    this.boost +=
      (target - this.boost) *
      (1 - Math.exp(-dt * (target < this.boost ? 4 : 1.2)));
    this.uBoost.value = this.boost;
    this.group.position.copy(camPos);
    this.lookFrom(eye);
    this.uSun.value.copy(sun.dir);
    this.uSunOn.value = sun.size > 0 ? 1 : 0;
    if (sun.size > 0) this.uSunSize.value = sun.size;
    this.uSunCol.value.copy(sun.color);
    this.uSpace.value = space;
    this.stars.visible = space * this.boost > STARS_GONE; // (by day they add black)
    this.uDay.value = day;
    this.uAir.value = air;
    this.uPx.value = R_STARS * glarePx(fov);
  }
}
