import * as THREE from "three/webgpu";
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  ceil,
  clamp,
  int,
  cross,
  dot,
  exp,
  float,
  fract,
  ivec2,
  sin,
  getViewPosition,
  interleavedGradientNoise,
  length,
  log2,
  perspectiveDepthToViewZ,
  max,
  min,
  mix,
  mx_fractal_noise_float,
  normalize,
  pass,
  pow,
  rtt,
  screenCoordinate,
  screenSize,
  screenUV,
  select,
  smoothstep,
  sqrt,
  step,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
  acos,
  cos,
  texture,
  mx_worley_noise_float,
} from "three/tsl";
import { atBody } from "../sim/axis";
import { norm } from "../sim/vec";
import { sampleTerrain } from "../terrain/height";
import { WIDER } from "../config";
import type { Body, CloudPattern } from "../sim/bodies";
import { ThermalClouds } from "./thermalClouds";
import type { BodyAtlas } from "./atlas";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { smaa } from "three/addons/tsl/display/SMAANode.js";
import { Q, antialias } from "../quality";
import { CloudHistory } from "./cloudHistory";
import { GodRays } from "./godRays";
import { placedOnce } from "./hidden";
import { FX_LAYER, LIQUID_LAYER, anyFx, sunWorld } from "./fx";
import { liquidOver } from "./liquid";
import { VIVID, shown, strong } from "./vivid";
import { quatOf } from "./turn";
import type { Vec3 } from "../sim/vec";
import { carried, cloudTime } from "../sim/weather";
import { CloudCover, onGlobe } from "./cloudCover";
import { FLASH, Lightning } from "./lightning";
import { NIGHT_AIR, NIGHT_CLOUD, NIGHT_LAND, skyOf } from "./skyColor";
import { Nooks } from "./nooks";
import { bandSeed, DARKEST, pictureOf, ringBands, ringPlane } from "./ringLook";
import { comesLater } from "./ahead";

type Node = any;
const LUT_W = 128; // sky lookup: x steps round from the sun (each half of its width), y steps from straight up
const LUT_H = 128;
const LUT_STEPS = 48;
const G_ROWS = 128; // rows of it baked a frame
const G_EVERY = 20; // s between bakes (the billows drift)

// ---- Tileable 3D noise for cloud shapes (baked once) --------------------------------------
function bakeNoise(
  size: number,
  periods: number[],
  detail: boolean,
): THREE.Data3DTexture {
  const data = new Uint8Array(size ** 3);
  const h3 = (x: number, y: number, z: number, s: number) => {
    let h =
      Math.imul(x, 0x8da6b343) ^
      Math.imul(y, 0xd8163841) ^
      Math.imul(z, 0xcb1ab31f) ^
      Math.imul(s, 0x165667b1);
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  };
  const md = (a: number, p: number) => ((a % p) + p) % p;
  // Each cell's feature point, worked out once: every voxel asks for the 27 about it, and the cells repeat every p.
  const points = periods.map((p, i) => {
    const at = new Float64Array(p ** 3 * 3);
    let n = 0;
    for (let x = 0; x < p; x++)
      for (let y = 0; y < p; y++)
        for (let z = 0; z < p; z++)
          for (let k = 0; k < 3; k++) at[n++] = h3(x, y, z, i * 7 + k);
    return at;
  });
  // Tileable Worley (cellular) noise: 1 near feature points, 0 between them.
  const worley = (
    x: number,
    y: number,
    z: number,
    p: number,
    at: Float64Array,
  ) => {
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const fz = Math.floor(z);
    let best = 9;
    for (let a = -1; a <= 1; a++) {
      const X = fx + a;
      const wx = md(X, p);
      for (let b = -1; b <= 1; b++) {
        const Y = fy + b;
        const wy = md(Y, p);
        for (let c = -1; c <= 1; c++) {
          const Z = fz + c;
          const n = ((wx * p + wy) * p + md(Z, p)) * 3;
          const dx = X + at[n] - x;
          const dy = Y + at[n + 1] - y;
          const dz = Z + at[n + 2] - z;
          best = Math.min(best, dx * dx + dy * dy + dz * dz);
        }
      }
    }
    return 1 - Math.min(1, Math.sqrt(best));
  };
  // Tileable value noise for the billowy base.
  const value = (x: number, y: number, z: number, p: number) => {
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const fz = Math.floor(z);
    const tx = x - fx;
    const ty = y - fy;
    const tz = z - fz;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const sz = tz * tz * (3 - 2 * tz);
    const v = (a: number, b: number, c: number) =>
      h3(md(fx + a, p), md(fy + b, p), md(fz + c, p), 99);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(v(0, 0, 0), v(1, 0, 0), sx), l(v(0, 1, 0), v(1, 1, 0), sx), sy),
      l(l(v(0, 0, 1), v(1, 0, 1), sx), l(v(0, 1, 1), v(1, 1, 1), sx), sy),
      sz,
    );
  };
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let w = 0;
        let wn = 0;
        let amp = 1;
        periods.forEach((p, i) => {
          w +=
            amp *
            worley(
              (x / size) * p,
              (y / size) * p,
              (z / size) * p,
              p,
              points[i],
            );
          wn += amp;
          amp *= 0.5;
        });
        w /= wn;
        let v = w;
        if (!detail) {
          const p0 = periods[0];
          const val =
            value((x / size) * p0, (y / size) * p0, (z / size) * p0, p0) * 0.6 +
            value(
              (x / size) * p0 * 2,
              (y / size) * p0 * 2,
              (z / size) * p0 * 2,
              p0 * 2,
            ) *
              0.4;
          v = Math.min(1, Math.max(0, val * 0.55 + w * 0.6 - 0.1)); // Perlin-Worley-like billows
        }
        data[(z * size + y) * size + x] = Math.round(v * 255);
      }
    }
  }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.format = THREE.RedFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
/**
 * A fixed turn for one read of a tiling noise (as askew in groundNoise.ts). Unturned, the tile's grid lies along the
 * ground at the launch sites and shows it repeating; each read has its own, so their repeats don't line up either.
 */
const turnOf = (x: number, y: number, z: number, angle: number) => {
  const m = new THREE.Matrix4().makeRotationAxis(
    new THREE.Vector3(x, y, z).normalize(),
    angle,
  ).elements;
  return (p: Node): Node =>
    vec3(
      dot(p, vec3(m[0], m[4], m[8])),
      dot(p, vec3(m[1], m[5], m[9])),
      dot(p, vec3(m[2], m[6], m[10])),
    );
};
/** The turns of the 9 km and 41 km billows (vrSky.ts reads them too), the 17 km ones, the fine detail and the sheet. */
export const turnSmall = turnOf(3, 1, 2, 1);
export const turnBig = turnOf(-1, 3, 2, 2.25);
const turnMid = turnOf(2, -3, 1, 4.05);
const turnDetail = turnOf(1, 1, -2, 1.2);
const turnSheet = turnOf(-2, 1, 3, 0.4);
/** The air of the world the sky is over, and its clouds, as shader nodes (vrSky.ts). Places are from the planet's middle. */
export interface AirNodes {
  toPF(p: Node): Node;
  coverage(p: Node): Node;
  /** How thick the rain clouds are there, 0..1. */
  stormy(p: Node): Node;
  /** The clouds' map at p in one read (cloudCover.ts): x the cover, w how thick the rain clouds are. */
  weather(p: Node): Node;
  /** The world's billows: how much taller than wide (1: round), and how much they are strands round holes (0: none). */
  uStretch: Node;
  uWeb: Node;
  /** How far the billows have drifted, in tiles of the small ones. */
  puffs: Node;
  /** How brightly lightning lights the clouds there, 0..1. */
  flash(p: Node): Node;
  uR: Node;
  uRb: Node;
  uThick: Node;
  uHr: Node;
  uBetaR: Node;
  uBetaM: Node;
  uAmb: Node;
  uHaze: Node;
  /** Of the haze's light before the ground at p, so many m off, what is seen: by p's height, on worlds that have it so. */
  ridges(p: Node, far: Node): Node;
  uSun: Node;
  uTint: Node;
  uUnder: Node;
  uDens: Node;
  uCloudSize: Node;
  /** The thick clouds as marched through, along d from a place: their light in rgb, how much they stop in a, and how far off they are. No air before them, no lightning. */
  big(
    from: Node,
    d: Node,
    jitter: Node,
    steps: Node,
    lights: Node,
    /** Only what lies between so many m; and how much of it counts at each distance. */
    part?: { from: Node; to: Node; share: (t: Node) => Node },
  ): { seen: Node; /** m, about */ far: Node };
}
let shape: THREE.Data3DTexture | null = null;
/** The clouds' billows, tiling; other clouds may use them too. */
export const cloudShape = () => (shape ??= bakeNoise(64, [4, 8, 16], false));

/** Those whose samples aren't kept; null once something needs them. */
let unkept: Set<THREE.RenderTarget> | null = new Set();
/**
 * Only its smoothed picture is ever read: its samples needn't be written to memory (nor, where the browser can, have any).
 * depth: nor those of its depth. Not for what a later pass draws on in.
 * Glass that bends light, which a mod may bring, reads the picture so far in the midst of its being drawn: they are kept for
 * all from then on, and that glass shows nothing behind it in its first picture.
 */
export function smoothedOnly(
  renderer: THREE.WebGPURenderer,
  rt: THREE.RenderTarget,
  depth = false,
) {
  if (!unkept) return;
  if (!unkept.size) {
    const copy = renderer.copyFramebufferToTexture.bind(renderer);
    renderer.copyFramebufferToTexture = (...a) => {
      const into = renderer.getRenderTarget();
      if (!into?.samples || !unkept?.has(into)) return copy(...a);
      // (made all the same, or it would be of another kind than what is copied into it next time)
      const { _textures } = renderer as unknown as {
        _textures: { updateTexture(t: object, o: object): void };
      };
      _textures.updateTexture(a[0], { renderTarget: into });
      queueMicrotask(() => {
        for (const t of unkept ?? []) {
          t.storeMultisampledColorBuffer = true;
          t.storeMultisampledDepthBuffer = true;
          t.storeMultisampledStencilBuffer = true;
          t.dispose();
        }
        unkept = null;
      });
    };
  }
  unkept.add(rt);
  rt.storeMultisampledColorBuffer = false;
  if (depth)
    rt.storeMultisampledDepthBuffer = rt.storeMultisampledStencilBuffer = false;
}

/**
 * The world pass plus a full-screen sky pass. Per pixel, from the scene's depth:
 * volumetric clouds (1.5–4.8 km up on Tellus, coverage from the planet data map, sun and sky
 * lighting), then Rayleigh + Mie single scattering up to the cloud or the surface, and
 * cloud shadows on the ground. Everything is in front of or behind the right things,
 * including the vessel, because it all comes from the depth buffer.
 */
export class Sky {
  /** The air and weather it draws, for VR, which can't have this pass. */
  readonly air: AirNodes;
  readonly pipeline: THREE.RenderPipeline;
  /** Take up the anti-aliasing now chosen in the settings. */
  readonly applyAA: () => void;
  /**
   * Give back every target as large as the screen, while the builder draws with its own (about 200 MB). The next picture
   * makes them again at the size the screen then has: that is one behind the loading screen, or drawn for its shaders.
   */
  readonly release: () => void;
  private cheap = false;
  /** True: the cheap sky is on (see setCheap). */
  get isCheap() {
    return this.cheap;
  }
  /**
   * Draw without the full-screen atmosphere and cloud pass (the air is then VrSky's, in the scene). The pass's own
   * target is given back while it is off, and only made again when it is drawn once more. True: that changed.
   */
  setCheap(on: boolean) {
    if (on === this.cheap) return false;
    this.cheap = on;
    if (on) {
      this.clouds.dispose();
      this.rays.dispose();
      this.globe.dispose();
      this.bakeAnew();
    }
    this.applyAA();
    return true;
  }
  /**
   * True while a headset is worn: render() isn't called then, so what only its pass reads (the cloud globe, the air
   * lookup) isn't drawn. Both are made anew afterwards.
   */
  unseen = false;
  private readonly uCam = uniform(new THREE.Vector3()); // camera, relative to the planet centre
  private readonly uSun = uniform(new THREE.Vector3(1, 0, 0));
  private readonly uAtmoSteps = uniform(16, "int");
  private readonly uAirLut = uniform(0);
  private readonly uLutR = uniform(1); // the lookup's camera, from the planet's middle
  private readonly uLutSun = uniform(new THREE.Vector3(1, 0, 0)); // the sun as the lookup has it (x-y plane, y up)
  private readonly uLutAng = uniform(new THREE.Vector2(Math.PI / 2, 0)); // horizon angle, limb angle (from up)
  private readonly uLutUp = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uLutSunH = uniform(new THREE.Vector3(1, 0, 0)); // the sun's direction along the ground
  private lutTex: Node = null;
  private lutBody = 0; // bumps when the air's numbers change
  private lutHave = { on: false, r: 0, mu: 2, body: -1 };
  private readonly uCloudSteps = uniform(40, "int");
  private readonly uCloudLight = uniform(5, "int");
  private readonly uCloudAtmoSteps = uniform(8, "int");
  private cloudTex: Node;
  private cloudScale = 0.5;
  private readonly clouds = new CloudHistory();
  readonly rays = new GodRays();
  readonly nooks = new Nooks();
  private readonly renderer: THREE.WebGPURenderer;
  // The scene camera's matrices: inside a post pass, the camera nodes refer to the pass's own quad camera.
  private readonly uProjInv = uniform(new THREE.Matrix4());
  private readonly uCamWorld = uniform(new THREE.Matrix4());
  private readonly uNear = uniform(0.1);
  private readonly uFar = uniform(1e9);
  /** 1: lay the cabin (the inside view, see cockpit.ts) over the world. */
  readonly uCabin = uniform(0);
  /** Camera-to-vessel distance, m: where the effects sit for cloud occlusion. */
  readonly uFxDist = uniform(0);
  private bodyR = 0;
  private readonly uR = uniform(1);
  private readonly uRa = uniform(1);
  private readonly uRb = uniform(1);
  private readonly uRt = uniform(1);
  private readonly uHr = uniform(7_000);
  private readonly uHm = uniform(1_200);
  private readonly uBetaR = uniform(
    new THREE.Vector3(5.8e-6, 13.5e-6, 33.1e-6),
  );
  private readonly uBetaM = uniform(8e-6);
  // What a world's dust makes of the Mie light under a low sun: the colour of the sky round about, and close to the sun.
  private readonly uDusk = uniform(new THREE.Vector3(1, 1, 1));
  private readonly uHalo = uniform(new THREE.Vector3(1, 1, 1));
  private readonly uSunPow = uniform(12);
  /** The star's colour. */
  readonly uSunCol = uniform(new THREE.Color(1, 1, 1));
  private readonly uAmb = uniform(new THREE.Vector3(0.35, 0.48, 0.7)); // ambient (sky-fill) light colour in clouds
  private readonly uCloudSize = uniform(1); // multiplies the cloud noise tile sizes
  /** x: how much far hills are shaded by height; y: how high the ground lies about the camera, m from the planet's middle. */
  private readonly uRidges = uniform(new THREE.Vector2());
  private readonly uHaze = uniform(1); // aerial-perspective boost near the ground / horizon
  private readonly uThin = uniform(0.45); // how much of the air shows when looking down (1 = all of it)
  /** 1: cloud cover from the body's data map (Tellus); 0: from noise (every other world). */
  private readonly uUseAtlas = uniform(1);
  private readonly uCovBias = uniform(0);
  private readonly uCovScale = uniform(2.5);
  // The layer's height, colours, shape and motion (sim/bodies.ts, CloudLook), and the thin second one (CloudSheet).
  private readonly uBase = uniform(1_500);
  private readonly uThick = uniform(3_300);
  private readonly uTint = uniform(new THREE.Vector3(1, 1, 1));
  private readonly uUnder = uniform(new THREE.Vector3(1, 1, 1));
  private readonly uDens = uniform(1);
  private readonly uStretch = uniform(1);
  private readonly uWeb = uniform(0);
  private readonly uWisp = uniform(0.35);
  private readonly uGlow = uniform(new THREE.Vector3());
  private readonly uReach = uniform(120_000); // how far through the layer a ray is followed, m
  /** The small ones that stand on rising air. */
  thermals!: ThermalClouds;
  private readonly uCloudSpin = uniform(new THREE.Vector2(1, 0)); // cos, sin of the planet's rotation and how far the wind has carried the layer round it
  private readonly uSheet = uniform(new THREE.Vector4(0, 0, 0, 1)); // radius, opacity (0: none), cover, feature size
  private readonly uSheetLook = uniform(new THREE.Vector4(1, 0, 1, 0)); // stretch, ripples, ripple size, pearl
  private readonly uSheetWisps = uniform(0);
  private readonly uSheetTint = uniform(new THREE.Vector3(1, 1, 1));
  private readonly uSheetGlow = uniform(new THREE.Vector3());
  private readonly uSheetSpin = uniform(new THREE.Vector2(1, 0));
  /** From the inertial frame to the one whose +Y is the world's own axis: the lean undone (none: the identity). */
  private readonly uLean = uniform(new THREE.Matrix3());
  /** Up to four rings of the world: normal; inner and outer radius, how much of the sun the thickest part keeps back (0: no ring) and its bands; and whether it has a picture. */
  private readonly uRingN = Array.from({ length: 4 }, () =>
    uniform(new THREE.Vector3(0, 1, 0)),
  );
  private readonly uRingPar = Array.from({ length: 4 }, () =>
    uniform(new THREE.Vector4()),
  );
  private readonly uRingHas = Array.from({ length: 4 }, () => uniform(0));
  private readonly ringTex = Array.from({ length: 4 }, () =>
    texture(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)),
  );
  /**
   * How thick those pictures have their rings, from the inside out: one ring in each channel of one picture. A shader reads
   * 16 pictures at most, and the last pass, which reads them, is near that.
   */
  private readonly strips = new THREE.RenderTarget(1024, 1, {
    depthBuffer: false,
  });
  private stripsQuad: THREE.QuadMesh | null = null;
  private ringed: Body | null = null;
  private readonly uRingsOn = uniform(0);
  private sheetWind = 0;
  /** How thick the rain clouds over the camera are (sim/weather.ts), 0..1: how much of the sun they keep back. */
  front = 0;
  private carried = 0;
  private last = 0;
  private now!: CloudCover;
  readonly lightning: Lightning;
  private sheetCarried = 0;
  private pattern: CloudPattern = "belts";
  private tellusId = 0;
  /** Cloud cover of the current world (of Tellus, only its sheet's), drawn once when the sky moves to it: x: the main layer's, y: the sheet's, z: 0..1 regions of the darker colour. */
  private readonly cover = new THREE.RenderTarget(2048, 1024, {
    wrapS: THREE.RepeatWrapping,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  private readonly coverQuads = new Map<CloudPattern, THREE.QuadMesh>();
  /** The main layer as seen from above the cloud tops (see globeMake): r coverage, g and b the big billows at its middle. */
  // (As wide as the level has it, half as high: applyQuality.)
  private readonly globe = new THREE.RenderTarget(1, 1, {
    wrapS: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
  });
  private globeQuad: THREE.QuadMesh | null = null;
  private globeRow = 0;
  private globeReady = false;
  private globeT = -1e9;
  private globeOf = -1;
  private readonly uGlobeHigh = uniform(1); // texels from pole to pole
  /** 0: clouds from the march; 1: from the globe (high above them). */
  private readonly uTexW = uniform(0);
  /** 1: clouds throw their shadows on the ground; 0 where the light has to be always the same. */
  readonly uShadows = uniform(1);
  private readonly uPixAng = uniform(0.001); // a pixel's angle across, rad
  private coverStale = false;
  /**
   * Where the clouds are, by the world's pattern, shifted by its own bias. The cloud march needs it at every step of
   * every pixel, so it is drawn to a map once instead of worked out each time (and may be as elaborate as it likes).
   */
  private bakeCover() {
    const there = this.drawCover(this.pattern, this.cover);
    // (Drawn again until its shader is there, and then what was made of the empty map is made anew.)
    if (there && this.coverLate) {
      this.now.setBody(this.ringed!, this.uUseAtlas.value === 1);
      this.bakeAnew();
    }
    this.coverStale = this.coverLate = !there;
  }
  private coverLate = false;
  /** False: its shader is still being built, and nothing was drawn. */
  private drawCover(pattern: CloudPattern, into: THREE.RenderTarget) {
    let quad = this.coverQuads.get(pattern);
    if (!quad) {
      const mat = comesLater(new THREE.NodeMaterial());
      mat.fragmentNode = this.coverNode(pattern);
      this.coverQuads.set(pattern, (quad = new THREE.QuadMesh(mat)));
      quad.userData.early = into !== this.cover;
    }
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(into);
    quad.render(this.renderer);
    this.renderer.setRenderTarget(before);
    return !(quad.material as THREE.Material).userData.coming;
  }
  /** That was done for its clouds' pattern, or it is in use. */
  knows(b: Body) {
    return this.coverQuads.has(b.atmosphere?.sky?.clouds?.pattern ?? "belts");
  }
  /** The clouds' pattern of a world that is still ahead is drawn once, small and for nothing, to have its shader built. */
  early(b: Body) {
    if (this.knows(b)) return;
    const { pattern = "belts" } = b.atmosphere?.sky?.clouds ?? {};
    const into = this.cover.clone();
    into.setSize(1, 1);
    this.drawCover(pattern, into);
    this.coverQuads.get(pattern)!.userData.early = false;
    into.dispose();
  }
  private drawStrips() {
    if (!this.stripsQuad) {
      const mat = new THREE.NodeMaterial();
      mat.blending = THREE.NoBlending;
      const [a, b, c, d] = this.ringTex.map(
        (t: Node) => t.sample(vec2(screenUV.x, 0.5)).a,
      );
      mat.fragmentNode = vec4(a, b, c, d);
      this.stripsQuad = new THREE.QuadMesh(mat);
    }
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.strips);
    this.stripsQuad.render(this.renderer);
    this.renderer.setRenderTarget(before);
  }
  private coverNode(pattern: CloudPattern): Node {
    const lon: Node = screenUV.x.sub(0.5).mul(2 * Math.PI);
    const lat: Node = screenUV.y.sub(0.5).mul(Math.PI);
    const at = (lo: Node, la: Node): Node =>
      vec3(cos(la).mul(cos(lo)), sin(la), cos(la).mul(sin(lo)));
    const dir = at(lon, lat);
    const k: Node = this.uCovScale;
    const fbm = (p: Node, oct = 4): Node =>
      mx_fractal_noise_float(p, oct, 2.0, 0.5);
    const belts = () =>
      fbm(dir.mul(k).add(vec3(7.3, 1.9, 4.1)))
        .mul(0.75)
        .add(0.5)
        .add(sin(dir.y.mul(9)).mul(0.12));
    let c: Node;
    if (pattern === "stripes") {
      const bend = fbm(dir.mul(vec3(3, 9, 3)).mul(k)).toVar();
      c = sin(dir.y.mul(34).add(bend.mul(2.6)))
        .mul(0.22)
        .add(sin(dir.y.mul(13).add(bend.mul(1.4)).add(1.3)).mul(0.18))
        .add(fbm(dir.mul(vec3(6, 40, 6)).mul(k), 5).mul(0.5))
        .add(0.5);
    } else if (pattern === "chevrons") {
      const swept = at(lon.add(abs(lat).mul(1.7)), lat);
      const bend = fbm(swept.mul(k)).toVar();
      c = fbm(
        vec3(
          swept.x.mul(2),
          lat.mul(13).add(bend.mul(2.2)),
          swept.z.mul(2),
        ).mul(k),
        5,
      )
        .mul(0.7)
        .add(sin(lat.mul(8).add(bend.mul(3))).mul(0.12))
        .add(0.5);
    } else if (pattern === "storms") {
      // Noise wound up round a dozen centres: arms trail out of each, about a clear eye.
      let s = 1234567;
      const rnd = () =>
        (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      let p: Node = dir;
      let boost: Node = float(0);
      const many = 12 * WIDER ** 2; // (a storm keeps its size, so a wider world has more)
      for (let i = 0; i < many; i++) {
        const y = (i % 2 ? 1 : -1) * (0.16 + 0.62 * rnd());
        const a = rnd() * Math.PI * 2;
        const q = Math.sqrt(1 - y * y);
        const size = (0.1 + 0.17 * rnd() ** 2) / WIDER;
        const o = new THREE.Vector3(q * Math.cos(a), y, q * Math.sin(a));
        const O = vec3(o.x, o.y, o.z);
        const d = length(dir.sub(O)).div(size).toVar();
        const turn = exp(d.mul(-1.5))
          .mul(y > 0 ? 7 : -7)
          .toVar();
        p = p
          .mul(cos(turn))
          .add(cross(O, p).mul(sin(turn)))
          .add(O.mul(dot(O, p)).mul(cos(turn).oneMinus()))
          .toVar();
        boost = boost
          .add(exp(d.mul(d).mul(-1.3)).mul(0.42))
          .sub(smoothstep(0.13, 0.05, d).mul(1.2));
      }
      c = fbm(p.mul(k.mul(2.4)).add(vec3(7.3, 1.9, 4.1)), 5)
        .mul(0.85)
        .add(0.42)
        .add(boost);
    } else if (pattern === "froth") {
      const bent = dir.add(
        vec3(
          fbm(dir.mul(k.mul(3))),
          fbm(dir.mul(k.mul(3)).add(11)),
          fbm(dir.mul(k.mul(3)).add(23)),
        ).mul(0.06),
      );
      c = mx_worley_noise_float(bent.mul(k.mul(5)))
        .mul(0.9)
        .add(mx_worley_noise_float(bent.mul(k.mul(13))).mul(0.3))
        .add(fbm(dir.mul(k)).mul(0.5))
        .sub(0.1);
    } else if (pattern === "fronts") {
      const bend = fbm(dir.mul(k.mul(0.8))).toVar();
      const line = float(1)
        .sub(abs(fbm(dir.mul(k).add(bend.mul(0.5)).add(3.7))).mul(5))
        .max(0);
      c = line
        .mul(0.75)
        .add(fbm(dir.mul(k.mul(4))).mul(0.4))
        .add(0.12)
        .mul(smoothstep(-0.25, 0.15, fbm(dir.mul(k.mul(0.6)).add(9))));
    } else c = belts();
    const veil = fbm(
      dir
        .mul(vec3(1, 2.5, 1))
        .mul(3.1 * WIDER)
        .add(vec3(2.2, 8.4, 5.5)),
    )
      .mul(0.8)
      .add(0.5);
    const tone = smoothstep(
      -0.25,
      0.45,
      fbm(dir.mul(vec3(1.6, 4, 1.6)).add(vec3(5.1, 0.7, 3.3))),
    );
    return vec4(clamp(c.add(this.uCovBias), 0, 1), clamp(veil, 0, 1), tone, 1);
  }

  constructor(
    renderer: THREE.WebGPURenderer,
    private readonly scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    body: Body,
    atlas: BodyAtlas,
    cabin: THREE.Texture,
  ) {
    this.renderer = renderer;
    this.now = new CloudCover(this.cover.texture, atlas);
    this.lightning = new Lightning(this.now);
    this.lightning.addTo(scene);
    this.bodyR = body.radius;
    // The atmosphere's numbers are uniforms, so one pass can be pointed at whichever body's air the camera
    // is in (setBody): radius, top of the air, the cloud shell (1.5-4.8 km up), scale heights, and the
    // Rayleigh/Mie coefficients. Tellus's own values are the defaults.
    const R: Node = this.uR;
    const Ra: Node = this.uRa;
    const Rb: Node = this.uRb;
    const Rt: Node = this.uRt;
    const Hr: Node = this.uHr;
    const Hm: Node = this.uHm;
    const betaR: Node = this.uBetaR;
    const betaM: Node = this.uBetaM;
    const SUN: Node = this.uSunPow.mul(this.uSunCol);
    const g = 0.76;
    const useAtlas: Node = this.uUseAtlas;
    this.setBody(body);
    const shapeTex = cloudShape();
    const detailTex = bakeNoise(32, [4, 8], true);

    // MSAA on the world and effects passes only (they share a depth buffer, so the same samples);
    // the full-screen sky/cloud passes don't need it.
    const { samples } = antialias();
    let was = samples;
    const scenePass = pass(scene, camera, { samples });
    const sceneCol = scenePass.getTextureNode("output");
    const sceneDepth = scenePass.getTextureNode("depth");
    // Effects pass: only the FX layer, tested against the world's depth (shared, not cleared, not written).
    const fxPass = pass(scene, camera, { samples });
    fxPass.setLayers(new THREE.Layers());
    fxPass.getLayers().set(FX_LAYER);
    fxPass.renderTarget.depthTexture = scenePass.renderTarget.depthTexture;
    fxPass.autoClearDepth = false;
    const fxCol = fxPass.getTextureNode("output");
    this.nooks.build(scene, sceneDepth, sceneCol);
    /** Before one of the two is drawn over the world: three.js empties the depth of a target that is new, which is the world's. */
    const keepDepth = (p: typeof fxPass) => {
      const { width, height } = scenePass.renderTarget;
      p.setSize(width, height);
      const { _textures } = renderer as unknown as {
        _textures: { get(rt: object): { depthInitialized?: boolean } };
      };
      _textures.get(p.renderTarget).depthInitialized = true;
    };
    const drawFx = fxPass.updateBefore.bind(fxPass);
    /** 1 while there is anything in it: it isn't drawn otherwise, and holds an old picture. */
    const uFx = uniform(0);
    fxPass.updateBefore = (frame) => {
      const any = this.nooks.on || anyFx(scene);
      uFx.value = any ? 1 : 0;
      if (any) keepDepth(fxPass);
      return any ? this.nooks.during(() => drawFx(frame)) : undefined;
    };
    /** Light in rgb, and in a how much of what is behind shows through. */
    const fxAt = (uv: Node): Node => {
      const c = vec4(0, 0, 0, 1).toVar();
      If(uFx.greaterThan(0.5), () => {
        c.assign(fxCol.sample(uv));
      });
      return c;
    };
    // Liquids, the same way, but only while there are any (liquid.ts makes their surface in the last pass).
    const wetPass = pass(scene, camera, { samples });
    wetPass.setLayers(new THREE.Layers());
    wetPass.getLayers().set(LIQUID_LAYER);
    wetPass.renderTarget.depthTexture = scenePass.renderTarget.depthTexture;
    wetPass.autoClearDepth = false;
    const wetCol = wetPass.getTextureNode("output");
    const drawWet = wetPass.updateBefore.bind(wetPass);
    const uWet = uniform(0);
    /** When there last was any, and ms after that until its picture is let go of. */
    let wetAt = 0;
    const DRY = 5000;
    wetPass.updateBefore = (frame) => {
      const any = anyFx(scene, LIQUID_LAYER);
      uWet.value = any ? 1 : 0;
      const now = performance.now();
      if (any) {
        wetAt = now;
        keepDepth(wetPass);
      }
      // As large as the screen, and none of it is looked at: let go of (drawWet has it made again).
      else if (wetPass.renderTarget.width > 1 && now - wetAt > DRY)
        wetPass.renderTarget.setSize(1, 1);
      return any ? drawWet(frame) : undefined;
    };
    const wet = (uv: Node, under: Node): Node => {
      const c = vec3(under).toVar();
      If(uWet.greaterThan(0.5), () => {
        c.assign(liquidOver(wetCol, uv, under, sceneCol));
      });
      return c;
    };
    // (Their depth is kept: the effects and the liquids are held against the world's, and the air is worked out from it.)
    for (const p of [scenePass, fxPass, wetPass])
      smoothedOnly(renderer, p.renderTarget);
    const o: Node = this.uCam;
    const S: Node = this.uSun;
    const spin: Node = this.uCloudSpin;

    /** Ray–sphere: returns vec2(t near, t far); far < near when missed. */
    const sphere = (ro: Node, rd: Node, r: Node) => {
      // From the ray's closest approach to the centre, not b² − (|ro|² − r²): that loses the sphere in
      // float32 rounding once the camera is hundreds of thousands of km away.
      const b = dot(ro, rd);
      const q = ro.sub(rd.mul(b));
      const disc = r.mul(r).sub(dot(q, q));
      const sq = sqrt(max(disc, 0));
      return select(
        disc.lessThan(0),
        vec3(1, -1, 0).xy,
        vec3(b.negate().sub(sq), b.negate().add(sq), 0).xy,
      );
    };
    /** Inertial → the clouds' own frame (undo the planet's spin about +Y, and how far the wind has carried them). */
    const turned = (p: Node, by: Node) =>
      vec3(
        p.x.mul(by.x).sub(p.z.mul(by.y)),
        p.y,
        p.x.mul(by.y).add(p.z.mul(by.x)),
      );
    const lean: Node = this.uLean;
    const toPF = (p: Node) => turned(lean.mul(p), spin);

    /** The clouds' map (cloudCover.ts) at an inertial point p relative to the planet centre. */
    const weather = (p: Node): Node => this.now.at(toPF(p).div(length(p)));
    const coverage = (p: Node): Node => weather(p).x;
    const stormy = (p: Node): Node => weather(p).w;
    this.air = {
      toPF,
      coverage,
      stormy,
      weather,
      uStretch: this.uStretch,
      uWeb: this.uWeb,
      puffs: this.now.puffs,
      flash: (p) => this.lightning.glow(toPF(p).div(length(p))),
      uR: this.uR,
      uRb: this.uRb,
      uThick: this.uThick,
      uHr: this.uHr,
      uBetaR: this.uBetaR,
      uBetaM: this.uBetaM,
      uAmb: this.uAmb,
      uHaze: this.uHaze,
      ridges: (p, far) => {
        const h = length(p).sub(this.uRidges.y).toVar();
        const foot = smoothstep(100, 900, h).mul(0.6).add(0.4);
        const top = smoothstep(1_100, 2_600, h).mul(-0.55).add(1);
        const low = smoothstep(
          15_000,
          5_000,
          length(this.uCam).sub(this.uRidges.y),
        );
        return mix(
          float(1),
          foot.mul(top),
          smoothstep(4_000, 12_000, far).mul(low).mul(this.uRidges.x),
        );
      },
      uSun: this.uSun,
      uTint: this.uTint,
      uUnder: this.uUnder,
      uDens: this.uDens,
      uCloudSize: this.uCloudSize,
      big: () => ({ seen: vec4(0), far: float(0) }), // (below, with the march)
    };
    const wind: Node = this.now.puffs;
    // The three tiles of billows at a point pf of the layer's frame (stretched): 9 km, 41 km and 17 km (turned,
    // incommensurate, so no grid shows from orbit).
    const shapeS = (pf: Node): Node =>
      texture3D(
        shapeTex,
        turnSmall(pf).div(this.uCloudSize.mul(9_000)).add(wind),
      ).r;
    const shapeB = (pf: Node): Node =>
      texture3D(
        shapeTex,
        turnBig(pf)
          .div(this.uCloudSize.mul(41_000))
          .add(vec3(0.37, 0.71, 0.13))
          .add(wind.mul(0.22)),
      ).r;
    const shapeM = (pf: Node): Node =>
      texture3D(
        shapeTex,
        turnMid(pf)
          .div(this.uCloudSize.mul(17_300))
          .add(vec3(0.61, 0.29, 0.83))
          .add(wind.mul(0.5)),
      ).r;
    /**
     * Billows (shRaw) and coverage → density (1/m) at pf, prof up the layer's height. dist: how far away it is seen
     * (detail: the far pattern and the fine wisps by that).
     */
    const fromShape = (
      shRaw: Node,
      cov: Node,
      prof: Node,
      pf: Node,
      detail: boolean,
      dist: Node,
    ): Node => {
      // Averaging lowers the contrast; stretch it back so coverage keeps the same meaning.
      const billow = clamp(shRaw.sub(0.5).mul(1.35).add(0.5), 0, 1);
      // Web: the surface halfway up the billows, where one meets the next: strands round holes.
      const sh0 = mix(
        billow,
        clamp(float(1.08).sub(abs(billow.sub(0.5)).mul(3.4)), 0, 1),
        this.uWeb,
      );
      // From orbit the world's own pattern (its cover map) shows, not the tile's lumps.
      const sh = detail
        ? mix(
            sh0,
            sh0.mul(0.35).add(0.4),
            smoothstep(60_000, 350_000, dist).mul(float(1).sub(useAtlas)),
          )
        : sh0;
      const c = cov.mul(0.92);
      let d: Node = clamp(sh.sub(float(1).sub(c)).div(max(c, 0.05)), 0, 1).mul(
        prof,
      );
      if (detail) {
        // Fine detail only up close: from far away (orbit) it is sub-pixel and just sparkles.
        const near = float(1).sub(smoothstep(15_000, 60_000, dist));
        const dd = d.toVar();
        // (It only takes away: where there is no cloud it isn't read.)
        If(near.greaterThan(0).and(dd.greaterThan(0)), () => {
          const det = texture3D(
            detailTex,
            turnDetail(pf).div(this.uCloudSize.mul(1_400)),
          ).r;
          dd.assign(
            clamp(
              dd.sub(det.mul(this.uWisp).mul(near).mul(float(1).sub(dd))),
              0,
              1,
            ),
          );
        });
        d = dd;
      }
      return d.mul(this.uDens.mul(0.045));
    };
    this.thermals = new ThermalClouds(
      shapeTex,
      (sun: Node) => (h, od, dens, k, d) => {
        // (In the cloud's own axes: up is y.)
        const sunMu = sun.y;
        const air = Hr.mul(exp(this.uBase.add(h).negate().div(Hr))).div(
          max(sunMu.add(0.035), 0.02),
        );
        const sunCol = exp(
          betaR.mul(air).add(betaM.mul(air).mul(0.25)).negate(),
        ).mul(smoothstep(-0.12, 0.02, sunMu));
        const mu = dot(d, sun);
        const hg = (g: number) =>
          float((1 - g * g) / (4 * Math.PI)).div(
            pow(float(1 + g * g).sub(mu.mul(2 * g)), 1.5),
          );
        const phase = hg(0.6).mul(0.7).add(hg(-0.25).mul(0.3));
        const beer = exp(od.negate());
        const powder = float(1).sub(exp(dens.mul(-90)));
        const bounced = exp(od.mul(-0.2)).sub(beer).mul(0.03);
        const amb = this.uAmb
          .mul(0.06)
          .mul(smoothstep(-0.2, 0.15, sunMu))
          .mul(k.mul(0.7).add(0.3));
        return sunCol
          .mul(
            beer
              .mul(phase)
              .mul(mix(float(0.6), float(1), powder))
              .add(bounced),
          )
          .mul(SUN.mul(0.9))
          .add(amb.mul(SUN))
          .mul(mix(this.uUnder, this.uTint, smoothstep(0.05, 0.75, k)));
      },
    );
    /** A place in the layer's own frame, stretched as its billows are. */
    const billowAt = (p: Node): Node => toPF(p).mul(vec3(1, this.uStretch, 1));
    /** covIn, pfIn: coverage and billowAt(p), when the caller already has them (the light steps reuse the primary sample's). */
    const density = (
      p: Node,
      detail: boolean,
      dist: Node = float(0),
      covIn: Node | null = null,
      pfIn: Node | null = null,
    ) => {
      const hf = length(p).sub(Rb).div(Rt.sub(Rb));
      const cov = covIn ?? coverage(p);
      const out = float(0).toVar();
      const prof = smoothstep(0.0, 0.12, hf)
        .mul(smoothstep(1.0, 0.5, hf))
        .toVar();
      // (Above and below the layer there is nothing to read: many of the light steps end there.)
      If(prof.greaterThan(0), () => {
        const pf = (pfIn ?? billowAt(p)).toVar();
        // Shape: the 9 km noise tile alone repeats hundreds of times round the planet and reads as a
        // grid from orbit, so blend in a big (~41 km), rotated, incommensurate layer to break it up;
        // far away (orbit) lean on the big layers: softer, larger clouds instead of tiny repeats.
        const shB = shapeB(pf).toVar();
        const sh = shapeS(pf).mul(0.6).add(shB.mul(0.4)).toVar();
        if (detail) {
          // (Close by the 17 km tile has no weight: it isn't read.)
          const far = smoothstep(40_000, 180_000, dist).toVar();
          If(far.greaterThan(0), () => {
            sh.assign(mix(sh, shB.mul(0.65).add(shapeM(pf).mul(0.35)), far));
          });
        }
        out.assign(fromShape(sh, cov, prof, pf, detail, dist));
      });
      return out;
    };

    // ---- Clouds from high up: the layer as a texture round the planet ----
    // Above the cloud tops the march hands over to this. Per texel of a longitude/latitude map in the layer's own
    // frame: the coverage and the two big tiles of billows at the layer's middle, the same reads the march makes
    // there, baked a strip at a time (bakeGlobe). Drawing then adds only the 9 km tile, and only close by.
    const midR = Rb.add(this.uThick.mul(0.4));
    const globeMake = Fn(() => {
      const lon = screenUV.x.sub(0.5).mul(2 * Math.PI);
      const lat = screenUV.y.sub(0.5).mul(Math.PI);
      const dirPF = vec3(
        cos(lat).mul(cos(lon)),
        sin(lat),
        cos(lat).mul(sin(lon)),
      ).toVar();
      const pf = dirPF
        .mul(midR)
        .mul(vec3(1, this.uStretch, 1))
        .toVar();
      return vec4(this.now.at(dirPF).x, shapeB(pf), shapeM(pf), 1);
    });
    {
      const mat = new THREE.NodeMaterial();
      mat.fragmentNode = globeMake();
      this.globeQuad = new THREE.QuadMesh(mat);
      this.globe.texture.mipmapsAutoUpdate = false;
    }
    const globeAt = (dirPF: Node, lod: Node): Node =>
      texture(this.globe.texture, onGlobe(dirPF)).level(lod);

    /** The clouds' own light at p: a glow from their thick parts, and lightning (lightning.ts). */
    const shine = (p: Node, dens: Node, hfrac: Node, high = false): Node =>
      Fn(() => {
        const out = vec3(0).toVar();
        const deep = clamp(dens.div(this.uDens.mul(0.045)), 0, 1);
        out.assign(this.uGlow.mul(deep.mul(deep)).mul(float(1.2).sub(hfrac)));
        out.addAssign(
          vec3(0.7, 0.8, 1)
            .mul(this.lightning.glow(toPF(p).div(length(p)), high ? 1.6 : 1))
            .mul(deep.mul(0.85).add(0.15))
            .mul(high ? 7 : 3),
        );
        return out;
      })();
    /** The thin second layer where the ray d meets it, t along: light it adds, and how much it covers. air: Rayleigh path scale. */
    const sheetAt = (d: Node, t: Node, mu: Node): Node =>
      Fn(() => {
        const out = vec4(0).toVar();
        const p = o.add(d.mul(t)).toVar();
        const up = normalize(p);
        const own = turned(lean.mul(p), this.uSheetSpin).toVar();
        const cov = this.now.at(normalize(own)).y.add(this.uSheet.z).toVar();
        If(cov.greaterThan(0.05), () => {
          // (The tile is 4 features wide.)
          const tile = this.uSheet.w.mul(4);
          const stretched = (at: Node, by: Node) =>
            turnSheet(at.mul(vec3(1, by, 1))).div(tile);
          const q = stretched(own, this.uSheetLook.x).toVar();
          const b = texture3D(shapeTex, q.zxy.mul(0.23).add(0.4)).r.toVar();
          // Wisps: the slow noise bends where the finer ones are read, which are drawn out further, and a finer one
          // still frays them.
          const wisps = this.uSheetWisps;
          const qa = q.toVar();
          const fray = float(1).toVar();
          If(wisps.greaterThan(0), () => {
            const north = b.sub(0.5).mul(this.uSheet.w).mul(wisps.mul(3));
            qa.assign(
              stretched(
                own.add(vec3(0, north, 0)),
                this.uSheetLook.x.mul(wisps.mul(1.5).add(1)),
              ),
            );
            const f = texture3D(shapeTex, qa.zxy.mul(5.3).add(0.2)).r;
            fray.assign(clamp(f.sub(0.25).mul(2.5), 0, 1));
          });
          const a = texture3D(shapeTex, qa).r;
          const c = texture3D(shapeTex, qa.yzx.mul(3.1).add(0.7)).r;
          const n = a
            .mul(0.5)
            .add(b.mul(0.35))
            .add(c.mul(0.15))
            .sub(0.5)
            .mul(1.7)
            .add(0.5)
            .toVar();
          const far = smoothstep(
            this.uSheet.w.mul(1.2),
            this.uSheet.w.mul(14),
            t,
          ); // the ripples are too fine to draw out there
          const rows = sin(
            own.x
              .mul(0.6)
              .add(own.y.mul(0.8))
              .add(own.z.mul(0.35))
              .div(this.uSheetLook.z)
              .mul(2 * Math.PI)
              .add(a.mul(8))
              .add(b.mul(15)),
          )
            .mul(0.5)
            .add(0.5)
            .mul(smoothstep(0.25, 0.6, c.add(b.mul(0.4))))
            .toVar();
          const thick = smoothstep(float(1).sub(cov), float(1.45).sub(cov), n);
          // The fraying eats the thin edges, not the thick middles, and is too fine to show from far off.
          const body = thick
            .mul(
              mix(
                float(1),
                mix(fray, float(1), thick),
                wisps.mul(far.oneMinus()),
              ),
            )
            .mul(mix(float(1), rows, this.uSheetLook.y.mul(far.oneMinus())));
          const flat = body.mul(this.uSheet.y).clamp(0, 0.97);
          // Seen aslant there is more of it in the way.
          const alpha = float(1)
            .sub(
              pow(float(1).sub(flat), float(1).div(max(abs(dot(up, d)), 0.22))),
            )
            .toVar();
          const sunMu = dot(up, S);
          const hp = length(p).sub(R);
          const air = Hr.mul(exp(hp.negate().div(Hr))).div(
            max(sunMu.add(0.035), 0.02),
          );
          const sunCol = exp(
            betaR.mul(air).add(betaM.mul(air).mul(0.25)).negate(),
          ).mul(smoothstep(-0.14, 0.02, sunMu));
          const lobe = float((1 - 0.36) / (4 * Math.PI))
            .div(pow(float(1.36).sub(mu.mul(1.2)), 1.5))
            .mul(0.55)
            .add(0.055);
          const pearly = cos(
            vec3(0, 2.1, 4.2).add(n.mul(13)).add(mu.mul(5)).add(rows.mul(1.5)),
          )
            .mul(0.5)
            .add(0.62);
          const tint = this.uSheetTint.mul(
            mix(vec3(1), pearly, this.uSheetLook.w),
          );
          const lum = sunCol
            .mul(lobe)
            .mul(SUN.mul(0.9))
            .add(
              this.uAmb
                .mul(0.05)
                .mul(smoothstep(-0.2, 0.15, sunMu))
                .mul(SUN),
            )
            .mul(tint)
            .add(this.uSheetGlow);
          out.assign(vec4(lum.mul(alpha), alpha));
        });
        return out;
      })();
    /** Distances along d to the sheet: nearer and farther crossing ("never" where there is none ahead). */
    const sheetHits = (d: Node): Node => {
      const h = sphere(o, d, this.uSheet.x);
      const on = this.uSheet.y.greaterThan(0).and(h.y.greaterThan(h.x));
      return vec2(
        select(on.and(h.x.greaterThan(0)), h.x, float(1e12)),
        select(on.and(h.y.greaterThan(0)), h.y, float(1e12)),
      );
    };

    /** The view ray through a screen uv: direction d (inertial), scene distance dist, background flag. */
    const viewRay = (uv: Node, z: Node = sceneDepth.sample(uv).x) => {
      const vdir = normalize(getViewPosition(uv, float(0.5), this.uProjInv));
      const viewZ = perspectiveDepthToViewZ(z, this.uNear, this.uFar);
      const bg = z.lessThanEqual(0);
      const dist = select(bg, float(1e12), viewZ.div(vdir.z));
      const d = normalize(this.uCamWorld.mul(vec4(vdir, 0)).xyz);
      return { bg, dist, d };
    };
    /** Distance to the sea-level sphere along d (or "never"). */
    const seaHit = (d: Node, from: Node = o) => {
      const sp = sphere(from, d, R);
      return select(
        sp.y.greaterThan(sp.x).and(sp.x.greaterThan(0)),
        sp.x,
        float(1e12),
      );
    };
    /** Where the ray enters the cloud shell (0 when the camera is inside it). */
    const shellEntry = (d: Node, from: Node = o) => {
      const so = sphere(from, d, Rt);
      const si = sphere(from, d, Rb);
      const ro = length(from);
      return {
        so,
        si,
        ro,
        ta: max(max(so.x, 0), select(ro.lessThan(Rb), max(si.y, 0), float(0))),
      };
    };
    /**
     * Single scattering along d from o (the camera, or the lookup's own) to tEnd, the sun at S: in-scattered
     * light La and transmittance Ta. jit offsets the sample points.
     */
    const strips: Node = texture(this.strips.texture);
    /** How much of the sun's light a world's rings let through to the point p (the world's center at the origin), 1 when it has none. */
    const ringLit = (p: Node, sun: Node): Node => {
      const k = float(1).toVar();
      If(this.uRingsOn.greaterThan(0), () => {
        for (let j = 0; j < 4; j++) {
          const N: Node = this.uRingN[j];
          const par: Node = this.uRingPar[j];
          If(par.z.greaterThan(0), () => {
            const d = dot(sun, N);
            const side = select(d.abs().lessThan(0.02), float(0.02), d);
            const tau = dot(p, N).negate().div(side);
            const t = length(p.add(sun.mul(tau)))
              .sub(par.x)
              .div(par.y.sub(par.x));
            const over = step(0, tau)
              .mul(step(0, t))
              .mul(step(t, 1))
              .mul(step(0.02, d.abs()));
            // (The same bands, or picture, as the shadow on the ground: ringShadow.ts.)
            const tc = t.clamp(0, 1);
            const thick = mix(
              ringBands(tc, par.w),
              strips.sample(vec2(tc, 0.5)).level(float(0))["xyzw"[j]],
              this.uRingHas[j],
            );
            k.mulAssign(float(1).sub(over.mul(thick).mul(par.z)));
          });
        }
      });
      return k;
    };
    const atmosphereFrom = (
      o: Node,
      S: Node,
      d: Node,
      mu: Node,
      tEnd: Node,
      steps: Node,
      jit: Node,
      ringed = false,
    ) => {
      const sa = sphere(o, d, Ra);
      const La = vec3(0).toVar();
      const od = vec3(0).toVar();
      const dust: Node = mix(
        vec3(1),
        mix(this.uDusk, this.uHalo, pow(max(mu, 0), 20)),
        smoothstep(0.35, 0.05, dot(normalize(o), S)),
      );
      const t0 = max(sa.x, 0);
      const t1 = min(sa.y, tEnd);
      // Skip rays that miss the air or end at once; short ones (the vessel, the pad up close)
      // need only a couple of steps: ~one per 1.5 km, capped by the quality's count.
      If(sa.y.greaterThan(sa.x).and(t1.greaterThan(t0.add(1))), () => {
        const n = clamp(ceil(t1.sub(t0).div(1_500)), 2, float(steps));
        const seg = t1.sub(t0).div(n);
        const odR = float(0).toVar();
        const odM = float(0).toVar();
        // Per-pixel offset of the sample points (instead of every pixel sampling the same depths):
        // turns the steps of a short march, and the jumps where the step count changes, from
        // visible bands near the horizon into fine noise that the output dither hides.
        // Looking up from low in the air, most of it is close by: the steps start short and grow. (Even ones put
        // the first sample anywhere in the thickest air, and that came out as a halftone pattern round the sun.)
        const low = smoothstep(30_000, 8_000, length(o).sub(R))
          .mul(smoothstep(0, 0.2, dot(d, normalize(o))))
          .toVar();
        Loop(
          { start: int(0), end: int(n), name: "k" } as Node,
          (({ k }: { k: Node }) => {
            const x = float(k).add(jit).div(n).max(1e-4);
            const g1 = pow(x, low).toVar();
            const step1 = seg.mul(g1).mul(low.add(1));
            const p = o.add(d.mul(t0.add(t1.sub(t0).mul(x).mul(g1))));
            const h = length(p).sub(R);
            const hr = exp(h.negate().div(Hr)).mul(step1);
            const hm = exp(h.negate().div(Hm)).mul(step1);
            odR.addAssign(hr);
            odM.addAssign(hm);
            const up = normalize(p);
            const sMu = dot(up, S);
            // Optical depth toward the sun (Chapman-style approximation), shadowed by the planet.
            const sl = sphere(p, S, R);
            const lit = select(
              sl.y.greaterThan(sl.x).and(sl.x.greaterThan(0)),
              float(0),
              float(1),
            );
            const airL = exp(h.negate().div(Hr)).div(max(sMu.add(0.035), 0.02));
            const tau = betaR
              .mul(odR.add(airL.mul(Hr)))
              .add(betaM.mul(1.1).mul(odM.add(airL.mul(Hm).mul(0.6))));
            const att = exp(tau.negate())
              .mul(lit)
              .mul(ringed ? ringLit(p, S) : 1);
            La.addAssign(
              att.mul(
                betaR
                  .mul(hr)
                  .mul(float(3 / (16 * Math.PI)).mul(mu.mul(mu).add(1)))
                  .add(
                    vec3(betaM.mul(hm))
                      .mul(dust)
                      .mul(
                        float(((3 / (8 * Math.PI)) * (1 - g * g)) / (2 + g * g))
                          .mul(mu.mul(mu).add(1))
                          .div(pow(float(1 + g * g).sub(mu.mul(2 * g)), 1.5)),
                      ),
                  ),
              ),
            );
          }) as Node,
        );
        od.assign(betaR.mul(odR).add(betaM.mul(1.1).mul(odM)));
      });
      return { La, Ta: exp(od.negate()) };
    };
    const atmosphere = (d: Node, mu: Node, tEnd: Node, steps: Node) =>
      atmosphereFrom(
        o,
        S,
        d,
        mu,
        tEnd,
        steps,
        interleavedGradientNoise(screenCoordinate.xy),
        true,
      );

    // ---- The air as a lookup (Hillaire's sky-view idea) ----
    // For the camera's height and the sun's angle to its up, every ray that runs to the ground or out of
    // the air is the same whichever way the camera faces round the planet. So that is drawn once, small,
    // and redrawn only when the height or the sun's angle changes: x = angle round from the sun
    // (0..pi, mirrored), y = angle from straight up, squeezed toward the horizon (sqrt on each side, so the
    // horizon line and, from space, the thin ring of the limb get most of the rows). The left half holds
    // the in-scattered light (before the star's colour), the right half the transmittance (no x).
    const lutMake = Fn(() => {
      const x = screenUV.x.mul(2);
      const right = x.greaterThanEqual(1);
      const uL = select(right, x.sub(1), x);
      const phi = clamp(
        uL
          .mul(LUT_W)
          .sub(0.5)
          .div(LUT_W - 1),
        float(0),
        float(1),
      ).mul(Math.PI);
      const v = screenUV.y;
      const thH = this.uLutAng.x;
      const thLo = this.uLutAng.y;
      const tUp = clamp(float(1).sub(v.mul(2)), float(0), float(1));
      const tDn = clamp(v.mul(2).sub(1), float(0), float(1));
      const theta = select(
        v.lessThan(0.5),
        thH.sub(tUp.mul(tUp).mul(thH.sub(thLo))),
        thH.add(tDn.mul(tDn).mul(float(Math.PI).sub(thH))),
      );
      const st = sin(theta);
      const d = vec3(st.mul(cos(phi)), cos(theta), st.mul(sin(phi)));
      const lo = vec3(0, this.uLutR, 0);
      const ls: Node = this.uLutSun;
      const sp = sphere(lo, d, R);
      const tEnd = select(
        sp.y.greaterThan(sp.x).and(sp.x.greaterThan(0)),
        sp.x,
        float(1e12),
      );
      const { La, Ta } = atmosphereFrom(
        lo,
        ls,
        d,
        dot(d, ls),
        tEnd,
        int(LUT_STEPS),
        float(0.5),
      );
      return select(right, vec4(Ta, 1), vec4(La, 1));
    });
    const lutTex: Node = rtt(lutMake(), LUT_W * 2, LUT_H, {
      depthBuffer: false,
      autoUpdate: false,
    });
    lutTex.textureNeedsUpdate = true;
    this.lutTex = lutTex;
    /** The lookup's La and Ta for a view ray d from the camera. */
    const lutLookup = (d: Node) => {
      const up: Node = this.uLutUp;
      const cosT = clamp(dot(d, up), float(-1), float(1));
      const theta = acos(cosT);
      const dh = d.sub(up.mul(cosT));
      const hl = length(dh);
      const cphi = select(
        hl.greaterThan(1e-5),
        dot(dh, this.uLutSunH).div(hl),
        float(1),
      );
      const phi = acos(clamp(cphi, float(-1), float(1)));
      const thH = this.uLutAng.x;
      const thLo = this.uLutAng.y;
      const tA = sqrt(
        clamp(thH.sub(theta).div(thH.sub(thLo)), float(0), float(1)),
      );
      const tB = sqrt(
        clamp(theta.sub(thH).div(float(Math.PI).sub(thH)), float(0), float(1)),
      );
      const v = select(
        theta.lessThan(thH),
        float(0.5).sub(tA.mul(0.5)),
        float(0.5).add(tB.mul(0.5)),
      );
      const u = phi
        .div(Math.PI)
        .mul(LUT_W - 1)
        .add(0.5)
        .div(LUT_W);
      const La = lutTex.sample(vec2(u.mul(0.5), v)).level(float(0)).rgb;
      const Ta = lutTex.sample(vec2(0.75, v)).level(float(0)).rgb;
      const miss = theta.lessThan(thLo); // from space: above the limb
      return {
        La: select(miss, vec3(0), La),
        Ta: select(miss, vec3(1), Ta),
      };
    };

    /** The thick layer along d from o, between ta and tb: into sum its light (Lc), what comes through (Tc), and how far off it is (dc / wsum). flashes: with its own light and lightning. */
    const thickOnes = (
      o: Node,
      d: Node,
      ta: Node,
      tb: Node,
      jitter: Node,
      steps: Node,
      lights: Node,
      flashes: boolean,
      { Tc, Lc, dc, wsum }: Record<"Tc" | "Lc" | "dc" | "wsum", Node>,
      share?: (t: Node) => Node,
    ) => {
      const ro = length(o);
      const mu = dot(d, S);
      const hg = (gg: number) =>
        float((1 - gg * gg) / (4 * Math.PI)).div(
          pow(float(1 + gg * gg).sub(mu.mul(2 * gg)), 1.5),
        );
      const phase = hg(0.6).mul(0.7).add(hg(-0.25).mul(0.3)).toVar();
      const n = float(steps);
      const len = min(tb.sub(ta), this.uReach).toVar();
      const sunward = billowAt(S).toVar();
      // In fog on the ground, short steps close by and long ones far off.
      const inFog = this.uBase
        .lessThan(0)
        .and(ro.greaterThan(Rb))
        .and(ro.lessThan(Rt));
      Loop({ start: 0, end: steps } as Node, ({ i }: { i: Node }) => {
        const x = float(i).add(jitter).div(n);
        const t = ta.add(len.mul(select(inFog, x.mul(x), x)));
        const seg = len.div(n).mul(select(inFog, x.mul(2), float(1)));
        const p = o.add(d.mul(t));
        const here = weather(p).toVar();
        const cov = here.x;
        // Clear sky or outside the cloud layer: skip the 3D noise reads entirely.
        const hf0 = length(p).sub(Rb).div(Rt.sub(Rb));
        const dens = float(0).toVar();
        If(
          cov.greaterThan(0.02).and(hf0.greaterThan(0)).and(hf0.lessThan(1)),
          () => {
            dens.assign(density(p, true, t, cov));
            if (share) dens.mulAssign(share(t));
          },
        );
        If(dens.greaterThan(1e-5), () => {
          const tone = here.z;
          // Light toward the sun through the cloud, a few growing steps.
          const odl = float(0).toVar();
          const reachL = this.uThick.mul(120 / 3_300);
          const from = billowAt(p).toVar();
          Loop(
            { start: 0, end: lights, name: "j" } as Node,
            (({ j }: { j: Node }) => {
              const ls = float(j).add(0.5).mul(float(j).add(1)).mul(reachL);
              odl.addAssign(
                density(
                  p.add(S.mul(ls)),
                  false,
                  float(0),
                  cov,
                  from.add(sunward.mul(ls)),
                ).mul(float(j).add(1).mul(reachL.mul(2))),
              );
            }) as Node,
          );
          const up = normalize(p);
          const sunMu = dot(up, S);
          const hp = length(p).sub(R);
          // Sunlight reaching this height, reddened by the air below the sun's path.
          const air = Hr.mul(exp(hp.negate().div(Hr))).div(
            max(sunMu.add(0.035), 0.02),
          );
          const sunCol = exp(
            betaR.mul(air).add(betaM.mul(air).mul(0.25)).negate(),
          ).mul(smoothstep(-0.12, 0.02, sunMu));
          const beer = exp(odl.negate());
          const powder = float(1).sub(exp(dens.mul(-2 * 240)));
          // Sunlight that has bounced about inside reaches deeper, from every side: only what the straight light
          // has lost, so sunlit faces stay as they are.
          const bounced = exp(odl.mul(-0.2)).sub(beer).mul(0.03);
          const hfrac = clamp(hp.sub(this.uBase).div(this.uThick), 0, 1);
          const tint = mix(
            this.uUnder,
            this.uTint,
            clamp(smoothstep(0.05, 0.75, hfrac).sub(tone.mul(0.75)), 0, 1),
          ).mul(
            // (Dark underneath; the tops stay bright.)
            here.w
              .mul(smoothstep(0.9, 0.3, hfrac))
              .mul(0.5)
              .oneMinus(),
          );
          const amb = this.uAmb
            .mul(0.06)
            .mul(smoothstep(-0.2, 0.15, sunMu))
            .mul(hfrac.mul(0.6).add(0.4));
          const lum = sunCol
            .mul(
              beer
                .mul(phase)
                .mul(mix(float(0.6), float(1), powder))
                .add(bounced),
            )
            .mul(SUN.mul(0.9))
            .add(amb.mul(SUN))
            .mul(tint)
            .add(flashes ? shine(p, dens, hfrac) : vec3(0));
          const tr = exp(dens.mul(seg).negate());
          Lc.addAssign(Tc.mul(lum).mul(float(1).sub(tr)));
          dc.addAssign(t.mul(Tc.mul(float(1).sub(tr))));
          wsum.addAssign(Tc.mul(float(1).sub(tr)));
          Tc.mulAssign(tr);
        });
        If(Tc.lessThan(0.01), () => {
          Break();
        });
      });
    };
    this.air.big = (from, d, jitter, steps, lights, part) => {
      const { so, si, ro, ta: enters } = shellEntry(d, from);
      const ta = (part ? max(enters, part.from) : enters).toVar();
      const inner = si.y.greaterThan(si.x).and(si.x.greaterThan(0));
      const tb = min(
        min(so.y, select(inner.and(ro.greaterThan(Rb)), si.x, float(1e12))),
        part ? min(seaHit(d, from), part.to) : seaHit(d, from),
      ).toVar();
      const sum = {
        Tc: float(1).toVar(),
        Lc: vec3(0).toVar(),
        dc: float(0).toVar(),
        wsum: float(0).toVar(),
      };
      If(so.y.greaterThan(so.x).and(tb.greaterThan(ta)), () => {
        thickOnes(
          from,
          d,
          ta,
          tb,
          jitter,
          steps,
          lights,
          false,
          sum,
          part?.share,
        );
      });
      return {
        seen: vec4(sum.Lc, sum.Tc.oneMinus()),
        far: sum.dc.div(max(sum.wsum, 1e-4)),
      };
    };

    // ---- Clouds: their own pass, at a quality-dependent fraction of the screen resolution ----
    // Output: rgb = cloud light already hazed by the air in front of it; a = cloud transmittance.
    const cloudPass = Fn(() => {
      // Drawn at a quarter of the pixels, shifted a little each frame (see CloudHistory).
      const uv = screenUV.add(this.clouds.uJit);
      const { dist, d } = viewRay(uv);
      // Start offset: gradient noise moved along a golden-ratio sequence each frame, so the frames
      // together cover the steps evenly.
      const jitter = fract(
        interleavedGradientNoise(screenCoordinate.xy).add(this.clouds.uOff),
      );
      const { so, si, ro, ta } = shellEntry(d);
      // Geometry nearer than the cloud layer (the vessel) is masked at full resolution; march past it
      // here so low-resolution texels next to the vessel still hold the clouds behind it.
      const sea = seaHit(d);
      const hits = sheetHits(d).toVar();
      const tGround = select(
        dist.lessThan(min(ta, min(hits.x, hits.y))),
        sea,
        min(dist, sea),
      ).toVar();
      const innerAhead = si.y.greaterThan(si.x).and(si.x.greaterThan(0));
      const tb = min(
        min(
          so.y,
          select(innerAhead.and(ro.greaterThan(Rb)), si.x, float(1e12)),
        ),
        tGround,
      );
      const Tc = float(1).toVar();
      const Lc = vec3(0).toVar();
      const dc = float(0).toVar();
      const wsum = float(0).toVar();
      const mu = dot(d, S);
      If(so.y.greaterThan(so.x).and(tb.greaterThan(ta)), () => {
        thickOnes(
          o,
          d,
          ta,
          tb,
          jitter,
          this.uCloudSteps,
          this.uCloudLight,
          true,
          {
            Tc,
            Lc,
            dc,
            wsum,
          },
        );
      });
      // The small ones on rising air, before the big ones or behind them.
      const small = this.thermals.seen(o, d, tGround, jitter);
      const got = small.T.oneMinus().toVar();
      If(got.greaterThan(1e-4), () => {
        const before = small.far
          .div(got)
          .lessThan(
            select(
              wsum.greaterThan(1e-4),
              dc.div(max(wsum, 1e-4)),
              float(1e12),
            ),
          )
          .toVar();
        Lc.assign(
          select(before, small.L.add(Lc.mul(small.T)), Lc.add(small.L.mul(Tc))),
        );
        dc.assign(
          select(
            before,
            small.far.add(dc.mul(small.T)),
            dc.add(small.far.mul(Tc)),
          ),
        );
        wsum.assign(
          select(before, got.add(wsum.mul(small.T)), wsum.add(got.mul(Tc))),
        );
        Tc.mulAssign(small.T);
      });
      // The thin layer: what of it lies before the thick one goes over that, the rest behind.
      If(this.uSheet.y.greaterThan(0), () => {
        for (const t of [hits.y, hits.x]) {
          If(t.lessThan(tGround), () => {
            const s = sheetAt(d, t, mu).toVar();
            const before = t.lessThan(max(ta, 1)).or(so.y.lessThanEqual(so.x));
            const share = select(before, s.a, s.a.mul(Tc));
            Lc.assign(
              select(
                before,
                s.rgb.add(Lc.mul(s.a.oneMinus())),
                Lc.add(s.rgb.mul(Tc)),
              ),
            );
            dc.assign(
              select(before, dc.mul(s.a.oneMinus()), dc).add(t.mul(share)),
            );
            wsum.assign(
              select(before, wsum.mul(s.a.oneMinus()), wsum).add(share),
            );
            Tc.mulAssign(s.a.oneMinus());
          });
        }
      });
      // Haze in front of the clouds: air between the camera and the cloud's light-weighted depth.
      const front = vec3(0).toVar();
      If(wsum.greaterThan(1e-4), () => {
        const { La, Ta } = atmosphere(
          d,
          mu,
          dc.div(wsum),
          this.uCloudAtmoSteps,
        );
        front.assign(Lc.mul(Ta).add(La.mul(SUN).mul(float(1).sub(Tc))));
      });
      return vec4(front, Tc);
    });
    // A cloud point of a screen uv: the distance is a guess (part way through the layer), enough to find it last frame.
    const cloudPoint = (uv: Node) => {
      const { d } = viewRay(uv, float(0.5));
      const { so, si, ro, ta } = shellEntry(d);
      const hitIn = si.y.greaterThan(si.x).and(si.x.greaterThan(0));
      const end = min(
        so.y,
        select(hitIn.and(ro.greaterThan(Rb)), si.x, float(1e12)),
      );
      const hit = so.y.greaterThan(so.x);
      const t = select(
        hit,
        ta.add(max(min(end, ta.add(this.uReach)).sub(ta), 0).mul(0.3)),
        float(1e5),
      );
      return o.add(d.mul(t));
    };
    const { march: cloudTex, resolved } = this.clouds.build(
      cloudPass(),
      cloudPoint,
      turned,
    );
    this.rays.build(resolved, sceneDepth);
    this.cloudTex = cloudTex;

    /** Where the ray d meets the layer's middle, or, for a ray that only grazes the layer, where it comes closest. */
    const globeT = (d: Node): Node => {
      const sm = sphere(o, d, midR);
      const st = sphere(o, d, Rt);
      return select(sm.y.greaterThan(sm.x), sm.x, st.x.add(st.y).mul(0.5));
    };
    /**
     * The main layer from high up, out of the globe: where the ray d crosses the layer's middle (before the
     * surface at dist), a few slices of it, lit by the sun. rgb: its light (premultiplied), a: how much it covers.
     */
    const globeCloud = (d: Node, dist: Node): Node =>
      Fn(() => {
        const out = vec4(0).toVar();
        const st = sphere(o, d, Rt);
        const t = globeT(d).toVar();
        If(
          st.y.greaterThan(st.x).and(t.greaterThan(0)).and(t.lessThan(dist)),
          () => {
            const p = o.add(d.mul(t)).toVar();
            const up = normalize(p);
            const cosv = abs(dot(up, d)).max(0.2).toVar();
            // Mip level by a pixel's footprint on the layer (equirect texels: pi R / uGlobeHigh tall).
            const foot = t.mul(this.uPixAng).div(cosv);
            const lod = log2(foot.div(midR.mul(Math.PI).div(this.uGlobeHigh)))
              .add(1.5)
              .max(0)
              .toVar();
            const far = smoothstep(40_000, 180_000, t).toVar();
            // Clear sky round here (the coverage, averaged a little wider): nothing more to read.
            const wider = globeAt(normalize(toPF(p)), lod.add(2)).toVar();
            const near = wider.r;
            If(near.greaterThan(0.01), () => {
              /** Density (0..1 of the full) at q, hf up the layer, as the march has it. */
              const slice = (q: Node, hf: number, tq: Node): Node => {
                const own = toPF(q).toVar();
                const pf = own.mul(vec3(1, this.uStretch, 1)).toVar();
                const g = globeAt(normalize(own), lod).toVar();
                const big = g.g.mul(0.65).add(g.b.mul(0.35)).toVar();
                const sh = big.toVar();
                // (Clear sky: no billows to read, as in the march.)
                If(far.lessThan(1).and(g.r.greaterThan(0.02)), () => {
                  sh.assign(
                    mix(shapeS(pf).mul(0.6).add(g.g.mul(0.4)), big, far),
                  );
                });
                const ss = THREE.MathUtils.smoothstep;
                const prof = ss(hf, 0, 0.12) * (1 - ss(hf, 0.5, 1));
                return fromShape(
                  sh,
                  g.r.mul(mix(float(1.07), float(1.15), far)),
                  float(prof),
                  pf,
                  true,
                  tq,
                ).div(this.uDens.mul(0.045));
              };
              const tone = weather(p).z;
              // Three slices from the top down, each where the ray crosses it: thickness seen aslant, some
              // parallax, and each lit through the ones above it (bright tops, shaded flanks and gaps).
              const Tq = float(1).toVar();
              // Cloudy blotches: how thin it is here, 0..1, whatever its shape (the two big tiles of billows against each
              // other, out of the read above: nothing more is looked up for it).
              const thin = smoothstep(0.14, -0.16, wider.b.sub(wider.g))
                .mul(smoothstep(20_000, 90_000, t))
                .toVar();
              const pTop = p.toVar(); // where the ray meets the cloud first
              const lit = float(0).toVar();
              const above = float(0).toVar();
              const seg = this.uDens
                .mul(0.045)
                .mul(this.uThick.mul(0.12).div(3))
                .div(cosv)
                .toVar();
              for (const hf of [0.65, 0.4, 0.15]) {
                const sc = sphere(o, d, Rb.add(this.uThick.mul(hf)));
                const tq = sc.x.toVar();
                // (A ray that grazes the layer misses its lower slices.)
                If(sc.y.greaterThan(sc.x).and(tq.greaterThan(0)), () => {
                  // Close by each slice where the ray crosses it (parallax, as in the march). Far off straight up from
                  // the middle, or a small puff shows once in each slice: a stack of dashes.
                  const q = mix(
                    o.add(d.mul(tq)),
                    p.add(up.mul(this.uThick.mul(hf - 0.4))),
                    far,
                  ).toVar();
                  // (Faded out where the ray only grazes the slice, or its edge shows as a band.)
                  const dn = slice(q, hf, tq)
                    .mul(smoothstep(0, 40_000, sc.y.sub(sc.x)))
                    .toVar();
                  // The rims of the heaps thin out a little from far off, or they look cut out with scissors; and where it is
                  // thin the ground shows through, more so toward the rim.
                  dn.mulAssign(
                    mix(float(1), smoothstep(0, 0.3, dn), far.mul(0.75)).mul(
                      exp(thin.mul(dn.mul(1.8).sub(3.6))),
                    ),
                  );
                  If(Tq.greaterThan(0.999).and(dn.greaterThan(1e-3)), () => {
                    pTop.assign(q);
                  });
                  const ai = float(1).sub(exp(dn.mul(seg).negate()));
                  lit.addAssign(Tq.mul(ai).mul(exp(above.mul(3).negate())));
                  Tq.mulAssign(ai.oneMinus());
                  above.addAssign(dn);
                });
              }
              const a = Tq.oneMinus().toVar();
              If(a.greaterThan(1e-3), () => {
                // False relief: how thick the cloud is a little toward the sun and a little away from it. Thicker
                // toward it, this is a far side, and dark; thinner, a sunlit side, and bright.
                const fine = smoothstep(60_000, 250_000, t);
                const thickAt = (q: Node): Node => {
                  const own = toPF(q).toVar();
                  const gq = globeAt(normalize(own), lod).toVar();
                  const pf = own.mul(vec3(1, this.uStretch, 1));
                  const sh = gq.g.mul(0.65).add(gq.b.mul(0.35)).toVar();
                  // (The 9 km billows are too fine to show from far off, where they would only sparkle.)
                  If(fine.lessThan(1), () => {
                    sh.assign(
                      mix(shapeS(pf).mul(0.6).add(gq.g.mul(0.4)), sh, fine),
                    );
                  });
                  return fromShape(sh, gq.r, float(1), pf, false, t).div(
                    this.uDens.mul(0.045),
                  );
                };
                const along = S.sub(up.mul(dot(up, S))).toVar(); // the sun's direction along the ground, short when it is high
                const off = normalize(along.add(up.mul(1e-4)))
                  .mul(max(this.uThick.mul(1.3), foot.mul(1.5)))
                  .toVar();
                const toward = thickAt(pTop.add(off)).toVar();
                const slope = thickAt(pTop.sub(off)).sub(toward);
                const relief = exp(toward.mul(1.4).negate()).mul(
                  clamp(
                    slope.mul(3.5).mul(length(along).mul(0.8).add(0.2)).add(1),
                    0.35,
                    1.5,
                  ),
                );
                const sunMu = dot(up, S);
                const hp = length(p).sub(R);
                const air = Hr.mul(exp(hp.negate().div(Hr))).div(
                  max(sunMu.add(0.035), 0.02),
                );
                const sunCol = exp(
                  betaR.mul(air).add(betaM.mul(air).mul(0.25)).negate(),
                ).mul(smoothstep(-0.12, 0.02, sunMu));
                const mu = dot(d, S);
                const hg = (gg: number) =>
                  float((1 - gg * gg) / (4 * Math.PI)).div(
                    pow(float(1 + gg * gg).sub(mu.mul(2 * gg)), 1.5),
                  );
                const phase = hg(0.6).mul(0.7).add(hg(-0.25).mul(0.3));
                const hfrac = float(0.7);
                const tint = mix(
                  this.uUnder,
                  this.uTint,
                  clamp(
                    smoothstep(0.05, 0.75, hfrac).sub(tone.mul(0.75)),
                    0,
                    1,
                  ),
                );
                const amb = this.uAmb
                  .mul(0.06)
                  .mul(smoothstep(-0.2, 0.15, sunMu))
                  .mul(hfrac.mul(0.6).add(0.4));
                // rgb: light already weighted by cover (premultiplied).
                const lum = sunCol
                  .mul(phase.mul(lit).mul(relief).mul(1.75))
                  .mul(SUN.mul(0.9))
                  .add(amb.mul(SUN).mul(a))
                  .mul(tint)
                  .add(
                    shine(
                      p,
                      above.div(3).mul(this.uDens.mul(0.045)),
                      hfrac,
                      true,
                    ).mul(a),
                  );
                out.assign(vec4(lum, a));
              });
            });
          },
        );
        return out;
      })();

    /** What the air and clouds do to a surface at depth z in this pixel: how much of its light gets through, and the light they add. */
    const through = (
      uv: Node,
      z: Node,
      c: Node,
      beam: Node,
    ): { keep: Node; add: Node } => {
      const { bg, dist, d } = viewRay(uv, z);
      const tGround = min(dist, seaHit(d));
      const shade = float(1).toVar();

      // Cloud shadow on surfaces near the planet: one density sample where the sun ray crosses mid-cloud.
      const ps = o.add(d.mul(dist));
      // Only on the day side (no sun, no shadow), and one sample once the ground is far away.
      const shaded = bg
        .not()
        .and(length(ps).lessThan(Rt))
        .and(dot(normalize(ps), S).greaterThan(-0.1))
        .and(this.uShadows.greaterThan(0))
        .toVar();
      If(shaded.and(this.uTexW.lessThan(1)), () => {
        const ta1 = normalize(
          cross(
            S,
            select(abs(S.y).lessThan(0.9), vec3(0, 1, 0), vec3(1, 0, 0)),
          ),
        );
        const ta2 = cross(S, ta1);
        const od = float(0).toVar();
        If(dist.lessThan(20_000), () => {
          // Four samples over a ~1.6 km disc: soft, blurry shadows, cheaper than a sharp one would be.
          let acc: Node = float(0);
          for (const [hgt, ox, oy] of [
            [1 / 3, 0.5, 0.5],
            [17 / 33, -0.5, 0.5],
            [1 / 3, -0.5, -0.5],
            [17 / 33, 0.5, -0.5],
          ] as const) {
            const hit = sphere(ps, S, Rb.add(this.uThick.mul(hgt)));
            const pc = ps
              .add(S.mul(max(hit.y, 0)))
              .add(ta1.mul(ox * 1_600))
              .add(ta2.mul(oy * 1_600));
            acc = acc.add(density(pc, false));
          }
          od.assign(acc.div(4));
        }).Else(() => {
          const hit = sphere(ps, S, Rb.add(this.uThick.mul(14 / 33)));
          // The same shapes as the clouds seen from this far, or the shadows match none of them.
          od.assign(density(ps.add(S.mul(max(hit.y, 0))), true, dist));
        });
        // Darker from far off: from orbit the shadow beside a cloud is what shows its height.
        shade.assign(
          mix(
            float(1),
            exp(od.mul(this.uThick.div(-3))),
            select(dist.lessThan(20_000), float(0.6), float(0.68)),
          ),
        );
        shade.mulAssign(this.thermals.shade(ps, S));
      });
      // From the globe: one read of it where the sun's ray crosses the upper part of the layer, so the shadow lies
      // off to the side by the clouds' height; a blurred read and a slow ramp, so it stays soft.
      If(shaded.and(this.uTexW.greaterThan(0)), () => {
        const hit = sphere(ps, S, Rb.add(this.uThick.mul(0.65)));
        const own = toPF(ps.add(S.mul(max(hit.y, 0)))).toVar();
        const lod = log2(
          dist.mul(this.uPixAng).div(midR.mul(Math.PI).div(this.uGlobeHigh)),
        ).max(log2(this.uGlobeHigh.div(2048)).add(1.5)); // (as soft on the ground at every size)
        const g = globeAt(normalize(own), lod).toVar();
        const dens = fromShape(
          g.g.mul(0.65).add(g.b.mul(0.35)),
          g.r.mul(1.15),
          float(1),
          own,
          false,
          dist,
        ).div(this.uDens.mul(0.045));
        const dark = smoothstep(0, 0.45, dens.mul(this.uDens.min(1)));
        shade.assign(mix(shade, dark.mul(0.8).oneMinus(), this.uTexW));
      });

      // Atmosphere to the ground (or out to space), at full resolution.
      const mu = dot(d, S);
      const La = vec3(0).toVar();
      const Ta = vec3(1).toVar();
      // Rays that run the whole way (to the sea, or out of the air) take the lookup; ones that stop
      // short (the vessel, the pad, hills) march as before.
      const sa = sphere(o, d, Ra);
      const tFull = select(
        sa.y.greaterThan(sa.x),
        min(sa.y, seaHit(d)),
        float(0),
      );
      If(
        this.uAirLut
          .greaterThan(0.5)
          .and(dist.greaterThanEqual(tFull.mul(0.98))),
        () => {
          const l = lutLookup(d);
          La.assign(l.La);
          Ta.assign(l.Ta);
        },
      ).Else(() => {
        const a = atmosphere(d, mu, tGround, this.uAtmoSteps);
        La.assign(a.La);
        Ta.assign(a.Ta);
      });
      // Clouds from their pass; none on pixels nearer than the cloud layer (the vessel, the pad).
      const ahead = sheetHits(d);
      const visible = dist.greaterThanEqual(
        min(shellEntry(d).ta, min(ahead.x, ahead.y)).mul(0.999),
      );
      const Tc = select(visible, c.a, float(1)).toVar();
      // (Before what stands nearer there are only the sun's rays, and less of them the nearer: the clouds are behind it.)
      const front = select(
        visible,
        c.rgb,
        beam.mul(smoothstep(200, 9_000, dist).mul(0.8)),
      ).toVar();
      If(this.uTexW.greaterThan(0), () => {
        const g = globeCloud(d, dist).toVar();
        const Lg = g.rgb.toVar();
        const Tg = g.a.oneMinus().toVar();
        // The thin second layer, before or behind the main one (the march draws it too, but isn't drawn now).
        If(this.uSheet.y.greaterThan(0), () => {
          const tm = globeT(d);
          const mu = dot(d, S);
          for (const t of [ahead.y, ahead.x]) {
            If(t.lessThan(dist), () => {
              const sh = sheetAt(d, t, mu).toVar();
              const before = t.lessThan(tm).or(g.a.lessThanEqual(0));
              Lg.assign(
                select(
                  before,
                  sh.rgb.add(Lg.mul(sh.a.oneMinus())),
                  Lg.add(sh.rgb.mul(Tg)),
                ),
              );
              Tg.mulAssign(sh.a.oneMinus());
            });
          }
        });
        // The air in front of the clouds: of the whole path's, the share that lies above them.
        const f = exp(R.sub(midR).div(Hr)).min(1);
        const fr = Lg.mul(pow(Ta, vec3(f))).add(
          La.mul(SUN).mul(f).mul(Tg.oneMinus()),
        );
        Tc.assign(mix(Tc, Tg, this.uTexW));
        front.assign(mix(front, fr, this.uTexW));
      });
      // Aerial perspective: the air's optical depth to the ground is scaled by k (light and extinction
      // together, so colours stay consistent). Toward the horizon it is exaggerated close to the ground
      // (a 1/5-scale planet's horizon is near, too little air for real haze), and only on short,
      // low paths: from higher up, long boosted paths saturate to white, the sea paler halfway out than
      // at the horizon. Looking down it is thinned
      // instead, or the same air lies over the whole view as a pale film and washes out the sea.
      const camAlt = length(o).sub(R);
      const down = dot(d, normalize(o.add(d.mul(tGround)))).negate(); // 1 straight down, 0 along the ground
      const graze = smoothstep(0.4, 0.05, down);
      const kPath = smoothstep(40_000, 8_000, tGround);
      const near = float(1).add(
        this.uHaze
          .mul(3)
          .mul(smoothstep(3_000, 300, camAlt))
          .mul(kPath),
      );
      const k = select(bg, float(1), mix(this.uThin, near, graze));
      const TaK = pow(Ta, vec3(k));
      const LaK = La.mul(
        float(1)
          .sub(TaK)
          .div(max(float(1).sub(Ta), vec3(1e-4))),
      );
      return {
        keep: TaK.mul(shade).mul(Tc),
        add: strong(LaK.mul(SUN), VIVID.sky)
          .mul(select(bg, float(1), this.air.ridges(ps, dist)))
          .mul(Tc)
          .add(front)
          // (Lightning near by: the clouds overhead and the wet air light up.)
          .add(
            FLASH.mul(Tc.oneMinus().mul(0.025).add(TaK.y.oneMinus().mul(0.05))),
          )
          .add(
            NIGHT_AIR.mul(
              max(
                Tc.oneMinus().mul(NIGHT_CLOUD),
                TaK.y.oneMinus().mul(select(bg, float(1), float(NIGHT_LAND))),
              ),
            ),
          ),
      };
    };
    const out = Fn(() => {
      const uv = screenUV;
      // The cabin goes over it all (premultiplied; clear where the windows are). Where it hides all of the world, none
      // of the air, the clouds or the effects is worked out: most of the picture, seen from inside. Only where this
      // pixel and all eight round it are hidden wholly: a pixel that shows any of the world (a window's edge, its glass)
      // then has every neighbour working it out too, so what is read by how fast it changes across them is as it was.
      // (Wholly: all but a thousandth. What is solid in there writes 1, but glass and light laid over a wall are summed
      // in half floats, and may come to a step less.)
      const SOLID = 0.999;
      const cab = texture(cabin, uv).toVar();
      const cover = cab.a.mul(this.uCabin).toVar();
      const hid = float(0).toVar();
      If(cover.greaterThanEqual(SOLID), () => {
        const px = vec2(1).div(screenSize);
        let least: Node = cover;
        for (const [x, y] of [
          [-1, -1],
          [0, -1],
          [1, -1],
          [-1, 0],
          [1, 0],
          [-1, 1],
          [0, 1],
          [1, 1],
        ]) {
          const a: Node = texture(cabin, uv.add(px.mul(vec2(x, y)))).level(
            float(0),
          ).a;
          least = min(least, a.mul(this.uCabin));
        }
        hid.assign(step(SOLID, least));
      });
      const world = vec3(0).toVar();
      If(hid.lessThan(0.5), () => {
        const col = sceneCol.sample(uv).rgb;
        // The cloud picture built up over frames (CloudHistory): one read, no blur.
        // (Not read once the globe has taken over: then neither it nor the march is drawn.)
        const c = vec4(0, 0, 0, 1).toVar();
        const beam = vec3(0).toVar(); // the light of the sun's rays in it
        If(this.uTexW.lessThan(1), () => {
          c.assign(resolved.sample(uv));
          beam.assign(this.rays.lay(c, uv));
        });
        const keep = vec3(1).toVar();
        const add = vec3(0).toVar();
        if (
          was &&
          (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend
        ) {
          // MSAA: the colour is four samples averaged, but each has its own depth. Where they differ, an edge with
          // something well beyond it, the air is worked out for both and shared out by how many samples each has:
          // with one depth for the lot, the pixel is all ship or all sky and the edge is jagged again.
          const at = ivec2(screenCoordinate.xy);
          const zs = [0, 1, 2, 3].map((i) =>
            (sceneDepth as Node).load(at).level(int(i)).x.toVar(),
          );
          const zn = max(max(zs[0], zs[1]), max(zs[2], zs[3])).toVar();
          const zf = min(min(zs[0], zs[1]), min(zs[2], zs[3])).toVar(); // (reversed: nearer is greater)
          const beyond = viewRay(uv, zf).dist;
          const edge = zf
            .lessThan(zn.mul(0.9))
            .and(beyond.greaterThan(300))
            .toVar();
          const mid = zn.add(zf).mul(0.5);
          const share = zs
            .map((z) => select(z.greaterThan(mid), float(0.25), float(0)))
            .reduce((p: Node, q: Node) => p.add(q))
            .toVar();
          Loop(
            { start: int(0), end: int(2), name: "e" } as Node,
            (({ e }: { e: Node }) => {
              const near = e.equal(0);
              const t = through(
                uv,
                select(near, select(edge, zn, zs[0]), zf),
                c,
                beam,
              );
              If(edge.not(), () => {
                keep.assign(t.keep);
                add.assign(t.add);
                Break();
              });
              If(near, () => {
                keep.assign(t.keep);
                add.assign(t.add.mul(share));
              }).Else(() => {
                // Open sky has next to no colour of its own in the average, so the surface's share of it stands.
                keep.assign(
                  mix(
                    t.keep,
                    keep,
                    select(zf.lessThanEqual(0), float(1), share),
                  ),
                );
                add.addAssign(t.add.mul(float(1).sub(share)));
              });
            }) as Node,
          );
        } else {
          const t = through(uv, sceneDepth.sample(uv).x, c, beam);
          keep.assign(t.keep);
          add.assign(t.add);
        }
        // (liquids under the effects: a pad's water would show through its smoke)
        const base = wet(uv, col.mul(keep).add(add));
        // Effects over everything; clouds in front of the vessel (seen from far below/above) hide them.
        const fx = fxAt(uv);
        const occ = select(
          this.uFxDist.greaterThan(shellEntry(viewRay(uv, float(0)).d).ta),
          c.a,
          float(1),
        );
        world.assign(
          base
            .mul(float(1).sub(float(1).sub(fx.a).mul(occ)))
            .add(fx.rgb.mul(occ)),
        );
      });
      // (before tone mapping)
      return vec4(
        world.mul(float(1).sub(cover)).add(cab.rgb.mul(this.uCabin)),
        1,
      );
    });

    // The cheap sky (render/vrSky.ts does the air and the clouds in the scene itself): the world and the effects over it,
    // and the cabin, with none of the above. Nothing here reads the cloud pass, so it is never drawn.
    const plain = Fn(() => {
      const uv = screenUV;
      // (the world first: the effects' pass needs its depth)
      const seen = sceneCol.sample(uv).rgb.toVar();
      const fx = fxAt(uv);
      const world = wet(uv, seen).mul(fx.a).add(fx.rgb);
      const cab = texture(cabin, uv);
      return vec4(
        world
          .mul(float(1).sub(cab.a.mul(this.uCabin)))
          .add(cab.rgb.mul(this.uCabin)),
        1,
      );
    });
    this.pipeline = new THREE.RenderPipeline(renderer);
    // Tone-map and encode here, then add ±1 LSB triangular noise in display space: smooth
    // gradients (sky, haze, clouds) otherwise band in 8-bit output.
    this.pipeline.outputColorTransform = false;
    const sc = screenCoordinate.xy;
    const tri = interleavedGradientNoise(sc)
      .add(interleavedGradientNoise(sc.add(vec2(47.3, 13.1))))
      .sub(1);
    let post: Node = null;
    let now = "";
    this.applyAA = () => {
      const aa = antialias();
      const key = `${aa.samples} ${aa.post} ${this.cheap}`;
      if (key === now) return;
      now = key;
      if (aa.samples !== was) {
        was = aa.samples;
        for (const p of [scenePass, fxPass, wetPass]) {
          p.options.samples = was;
          p.renderTarget.samples = was;
          p.renderTarget.dispose();
        }
        cloudTex._quadMesh.material.dispose(); // it reads the depth, whose type has changed (as in nooks.ts)
        this.rays.remake();
        this.nooks.remake();
      }
      const seen = shown(this.cheap ? plain() : out());
      post?.textureNode.dispose();
      post?.dispose();
      // The filters work on the finished picture, as it will be shown: edges are judged as the eye sees them. They expect
      // no more than 1: what is brighter is brought down to that, and alpha carries by how much (as light, not as encoded),
      // so that is smoothed along edges too and a glint stays as bright. What is ordinary is as on any screen.
      const from = (
        Fn(() => {
          const c = seen.rgb.toVar();
          const over = max(max(c.r, c.g), max(c.b, 1));
          return vec4(c.div(over), pow(over, 2.4));
        }) as Node
      )();
      const f: Node =
        aa.post === "fxaa"
          ? fxaa(from)
          : aa.post === "smaa"
            ? smaa(from)
            : null;
      // (where the edges are, and how much of each neighbor to take, fit in 8 bits)
      for (const t of [f?._renderTargetEdges, f?._renderTargetWeights])
        if (t) t.texture.type = THREE.UnsignedByteType;
      post = f;
      const smoothed = vec4(f ?? seen).toVar();
      const done = f ? smoothed.rgb.mul(pow(smoothed.a, 1 / 2.4)) : seen.rgb;
      this.pipeline.outputNode = vec4(max(done.add(tri.div(255)), vec3(0)), 1);
      this.pipeline.needsUpdate = true;
    };
    this.release = () => {
      if (scenePass.renderTarget.width <= 1) return;
      for (const p of [scenePass, fxPass, wetPass])
        p.renderTarget.setSize(1, 1);
      this.clouds.dispose();
      this.rays.dispose();
      this.nooks.dispose();
      post?.textureNode.renderTarget?.setSize(1, 1);
      post?.setSize?.(1, 1);
    };
    this.applyAA();
  }

  /**
   * Point the pass at a body's air: its density-driven colours, cloud cover and size, ambient fill and haze.
   * Safe to call every frame (only uniforms change).
   */
  setBody(body: Body) {
    this.lutBody++;
    const a = body.atmosphere;
    this.bodyR = body.radius;
    const sky = a?.sky;
    const top = a ? Math.min(a.top, 10 * a.scaleHeight) : 1; // (above that nothing is seen of it)
    this.uR.value = body.radius;
    this.uRa.value = body.radius + top;
    const c = sky?.clouds ?? {};
    const base = c.base ?? 1_500;
    const roof = c.top ?? 4_800;
    const sh = sky?.sheet;
    this.uRb.value = body.radius + base;
    this.uRt.value = body.radius + roof;
    this.uBase.value = base;
    this.uThick.value = roof - base;
    this.uReach.value = Math.max(120_000, (roof - base) * 12);
    this.uTint.value.set(...(c.color ?? [1, 1, 1]));
    this.uUnder.value.set(...(c.under ?? c.color ?? [1, 1, 1]));
    this.uDens.value = c.density ?? 1;
    this.uStretch.value = c.stretch ?? 1;
    this.uWeb.value = c.web ?? 0;
    this.uWisp.value = c.wisp ?? 0.35;
    this.uGlow.value.set(...(c.glow ?? [0, 0, 0]));
    this.pattern = c.pattern ?? "belts";
    this.sheetWind = (sh?.wind ?? 0) / body.radius;
    this.uSheet.value.set(
      body.radius + (sh?.height ?? 0),
      sh?.opacity ?? 0,
      sh?.cover ?? 0,
      sh?.size ?? 1,
    );
    this.uSheetLook.value.set(
      sh?.stretch ?? 1,
      sh?.ripples ?? 0,
      sh?.rippleSize ?? 1_000,
      sh?.pearl ?? 0,
    );
    this.uSheetWisps.value = sh?.wisps ?? 0;
    this.uSheetTint.value.set(...(sh?.color ?? [1, 1, 1]));
    this.uSheetGlow.value.set(...(sh?.glow ?? [0, 0, 0]));
    skyOf(body);
    this.uHr.value = a?.scaleHeight ?? 7_000;
    this.uHm.value = sky?.hm ?? 1_200;
    this.uBetaR.value.set(...(sky?.rayleigh ?? [5.8e-6, 13.5e-6, 33.1e-6]));
    this.uBetaM.value = sky?.mie ?? 8e-6;
    this.uDusk.value.set(...(sky?.dusk?.sky ?? [1, 1, 1]));
    this.uHalo.value.set(...(sky?.dusk?.halo ?? [1, 1, 1]));
    this.uAmb.value.set(...(sky?.ambient ?? [0.35, 0.48, 0.7]));
    this.uHaze.value = sky?.haze ?? 1;
    this.uRidges.value.x = sky?.ridges ?? 0;
    this.uThin.value = this.uHaze.value > 1.5 ? 1 : 0.45; // murky worlds stay murky from above
    this.uCloudSize.value = sky?.cloudSize ?? 1;
    this.uCovBias.value = sky?.cover ?? 0;
    // (Weather keeps its size on a wider world. A gas giant's bands are the world's own shape.)
    this.uCovScale.value =
      (sky?.coverScale ?? 2.5) * (body.terrain.recipe === "gas" ? 1 : WIDER);
    this.uUseAtlas.value = body.id === this.tellusId ? 1 : 0;
    this.uRingsOn.value = body.rings?.length ? 1 : 0;
    this.ringed = body;
    for (let j = 0; j < 4; j++) {
      const r = body.rings?.[j];
      this.uRingPar[j].value.set(
        r?.inner ?? 0,
        r?.outer ?? 0,
        r ? r.opacity * DARKEST : 0,
        r ? bandSeed(r, j) : 0,
      );
      this.uRingHas[j].value = r?.picture ? 1 : 0;
      if (r)
        this.uRingN[j].value.set(0, 1, 0).applyQuaternion(ringPlane(body, r));
    }
    this.uLean.value.setFromMatrix4(
      new THREE.Matrix4().makeRotationFromQuaternion(
        quatOf(body, 0).conjugate(),
      ),
    );
    // (Tellus has its own cover, but its sheet's is drawn here as any other's.)
    this.coverStale = body.id !== this.tellusId || !!sh;
    this.now.setBody(body, body.id === this.tellusId);
    this.lightning.setBody(body);
    this.bakeAnew();
  }
  /** What the globe holds no longer counts: the march draws the clouds until it is baked again. */
  private bakeAnew() {
    this.globeRow = 0;
    this.globeReady = false;
  }
  /** Clouds gather over a place, for a mod's rain (cloudCover.ts). */
  gather(d: Vec3 | null, much: number) {
    this.now.gather(d, much);
  }

  /**
   * Bake the next strip of the cloud globe (globeMake), and start over every G_EVERY seconds so the billows drift
   * on. Spread over frames so none of them hitches; the mipmaps are made when a whole bake is done.
   */
  private bakeGlobe(now: number) {
    const quad = this.globeQuad;
    if (!quad) return;
    if (this.globeRow === 0) {
      // (In time warp the clouds change faster: as soon as their map has.)
      const { version } = this.now;
      if (
        this.globeReady &&
        now - this.globeT < G_EVERY &&
        version === this.globeOf
      )
        return;
      this.globeOf = version;
      this.globeT = now;
    }
    const y = this.globeRow;
    const rt = this.globe;
    const last = y + G_ROWS >= rt.height;
    rt.scissor.set(0, y, rt.width, G_ROWS);
    rt.scissorTest = true;
    rt.texture.mipmapsAutoUpdate = last;
    const before = this.renderer.getRenderTarget();
    const clear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(rt);
    quad.render(this.renderer);
    this.renderer.setRenderTarget(before);
    this.renderer.autoClear = clear;
    this.globeRow = last ? 0 : y + G_ROWS;
    if (last) this.globeReady = true;
  }

  /** camRel: camera minus planet centre (render frame = inertial axes); spinAngle: the planet's rotation. */
  update(
    camRel: THREE.Vector3,
    sunDir: THREE.Vector3,
    spinAngle: number,
    t: number,
    map = false,
    warp = 1,
  ) {
    if (this.coverStale) this.bakeCover();
    let other = false;
    this.ringed?.rings?.slice(0, 4).forEach((r, j) => {
      const seen = r.picture && pictureOf(r, this.ringed!.name).value;
      if (!seen || seen === this.ringTex[j].value) return;
      this.ringTex[j].value = seen;
      other = true;
    });
    if (other) this.drawStrips();
    this.uCam.value.copy(camRel);
    this.uSun.value.copy(sunDir);
    if (this.uRidges.value.x) {
      const { id, radius } = this.ringed!;
      const under = norm(atBody(this.ringed!, t, camRel.toArray()));
      const ground = radius + sampleTerrain(id, under, radius).h;
      // (Slowly: a hill flown over doesn't darken all the others.)
      const was = this.uRidges.value.y;
      this.uRidges.value.y =
        Math.abs(ground - was) > 3_000 ? ground : was + (ground - was) * 0.02;
    }
    sunWorld.copy(sunDir);
    // The wind carries each layer round the planet.
    const now = performance.now() / 1000;
    // (By the world's clock: the same for every player.)
    this.carried = carried(t, this.ringed!);
    this.sheetCarried = (this.sheetWind * cloudTime(t)) % (2 * Math.PI);
    this.now.update(this.renderer, t, now - this.last, warp);
    this.last = now;
    // (East is toward −z from +x: rotation about +Y, the way the planet turns.)
    this.uCloudSpin.value.set(
      Math.cos(spinAngle + this.carried),
      Math.sin(spinAngle + this.carried),
    );
    this.uSheetSpin.value.set(
      Math.cos(spinAngle + this.sheetCarried),
      Math.sin(spinAngle + this.sheetCarried),
    );
    this.uProjInv.value.copy(this.camera.projectionMatrixInverse);
    this.uCamWorld.value.copy(this.camera.matrixWorld);
    this.uNear.value = this.camera.near;
    this.uFar.value = this.camera.far;
    this.thermals.update(
      this.renderer,
      this.ringed!,
      t,
      this.uRb.value,
      camRel,
      sunDir,
      this.uPixAng.value,
      !this.cheap,
    );
    this.applyQuality(map);
    this.nooks.update(this.camera, !map);
    this.updateLut(camRel, sunDir);
    const alt = camRel.length() - this.bodyR;
    this.handOver(alt, now);
    this.clouds.update(
      this.renderer,
      this.camera,
      camRel,
      spinAngle + this.carried,
      `${this.lutBody} ${map}`,
      alt,
    );
  }

  /**
   * Above the cloud tops the march hands over to the globe, which is baked from there up. Below them nothing
   * changes: under, through and past the clouds is the march. Where the globe has taken over the march isn't drawn.
   */
  private handOver(alt: number, now: number) {
    const db = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.uPixAng.value =
      (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) /
      Math.max(1, db.y);
    const top = this.uBase.value + this.uThick.value;
    if (this.unseen) this.bakeAnew();
    else if (alt > top && !this.cheap) this.bakeGlobe(now);
    const { x, y } = this.handoff;
    const w = this.globeReady
      ? THREE.MathUtils.smoothstep(alt, top + x, top + y)
      : 0;
    this.uTexW.value = w;
    this.clouds.setOn(w < 1);
  }
  /** Where the march hands over to the globe: from this far above the cloud tops, to this far, m. */
  readonly handoff = new THREE.Vector2(15_000, 55_000);

  /** Keep the air lookup (airLut) current: redrawn only when the height, the sun's angle or the air change. */
  private updateLut(camRel: THREE.Vector3, sunDir: THREE.Vector3) {
    const R = this.uR.value;
    const Ra = this.uRa.value;
    const len = camRel.length();
    // From high up on every level: the air is then a thin shell seen whole, and the lookup shows it as well as a march.
    const on =
      !this.unseen &&
      (Q().airLut || len - R > 40_000) &&
      len > R &&
      !!this.lutTex;
    this.uAirLut.value = on ? 1 : 0;
    if (!on) {
      this.lutHave.on = false;
      return;
    }
    const up = this.uLutUp.value.copy(camRel).divideScalar(len);
    const mu = THREE.MathUtils.clamp(up.dot(sunDir), -1, 1);
    const h = this.uLutSunH.value.copy(sunDir).addScaledVector(up, -mu);
    if (h.lengthSq() < 1e-8) h.set(up.y, -up.x, 0);
    if (h.lengthSq() < 1e-8) h.set(0, 0, 1);
    h.normalize();
    const r = Math.max(len, R + 1);
    const have = this.lutHave;
    if (
      have.on &&
      have.body === this.lutBody &&
      Math.abs(r - have.r) < Math.max(1, 0.003 * (r - R)) &&
      Math.abs(mu - have.mu) < 2e-4
    )
      return;
    this.lutHave = { on: true, r, mu, body: this.lutBody };
    this.uLutR.value = r;
    this.uLutSun.value.set(Math.sqrt(Math.max(0, 1 - mu * mu)), mu, 0);
    this.uLutAng.value.set(
      Math.PI - Math.asin(Math.min(1, R / r)),
      r > Ra ? Math.PI - Math.asin(Math.min(1, Ra / r)) : 0,
    );
    this.lutTex.textureNeedsUpdate = true;
  }

  /** Take up the steps and resolution of the level drawn with. map: seen from the map's height. */
  applyQuality(map = false) {
    const q = Q();
    const wide = q.cloudGlobe;
    if (wide !== this.globe.width) {
      this.globe.setSize(wide, wide / 2);
      this.uGlobeHigh.value = wide / 2;
      this.bakeAnew();
      // (The march until then, also for one who draws without update: the level finder of the game menu.)
      this.uTexW.value = 0;
      this.clouds.setOn(true);
    }
    this.uAtmoSteps.value = q.atmoSteps;
    this.uCloudAtmoSteps.value = Math.max(4, q.atmoSteps >> 1);
    // From the map's height the clouds are a thin skin: a few steps look the same as many.
    const cq = map
      ? {
          steps: Math.min(16, q.cloudSteps),
          light: Math.min(5, q.cloudLight), // (lit sides and dark ones show the height)
          res: q.cloudRes,
        }
      : { steps: q.cloudSteps, light: q.cloudLight, res: q.cloudRes };
    this.uCloudSteps.value = cq.steps;
    this.uCloudLight.value = cq.light;
    if (cq.res !== this.cloudScale) {
      this.cloudScale = cq.res;
      this.clouds.setScale(cq.res);
    }
  }

  /** What it drew was only to have its shaders built (ahead.ts): what it draws once and keeps is to be drawn again. */
  forget() {
    this.lutHave.on = false;
  }
  /** Draws all it has for that, the clouds' own pictures too: each of those is as much work as all the rest of the air. */
  ask() {
    this.bakeCover();
    this.coverStale = true;
    this.now.setBody(this.ringed!, this.uUseAtlas.value === 1);
    this.now.update(this.renderer, 0, 0, 1);
    this.now.setBody(this.ringed!, this.uUseAtlas.value === 1);
    if (!this.cheap) this.bakeGlobe(0);
    this.bakeAnew();
    this.render();
    this.forget();
  }
  render() {
    placedOnce(this.scene, () => this.pipeline.render());
    if (!this.cheap) this.clouds.markDrawn();
  }
}
