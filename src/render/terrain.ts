import {
  FAR_KINDS,
  PLANTS,
  RULES,
  WOOD_TIERS,
  rockColorOf,
} from "../terrain/scatter";
import * as THREE from "three/webgpu";
import { comesLater, computesLater } from "./ahead";
import { VIVID, greenery, strongly } from "./vivid";
import { freeObjects } from "./free";
import {
  Fn,
  If,
  abs,
  attribute,
  bool,
  cameraViewMatrix,
  cameraPosition,
  cameraWorldMatrix,
  clamp,
  cross,
  luminance,
  color,
  cos,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  fwidth,
  length,
  mat4,
  max,
  mix,
  modelWorldMatrix,
  mx_noise_float,
  normalLocal,
  normalView,
  normalViewGeometry,
  normalWorld,
  normalize,
  positionGeometry,
  positionLocal,
  positionView,
  positionWorld,
  positionViewDirection,
  pow,
  sin,
  smoothstep,
  sqrt,
  step,
  time,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { bump } from "./grain";
import { AtlasSlot, BodyAtlas, groundPieces } from "./atlas";
import { crewInWater } from "./crewMirror";
import { WATERS, paletteOf } from "./worldColors";
import { groundName } from "../plugins/choices";
import { pictureFor } from "../terrain/pictures";
import { WorldPicture } from "./worldPicture";
import { dropTiles, tilesOf } from "./packTile";
import { orbitRelief } from "./orbitRelief";
import { dropNormals, normalsOf } from "./worldNormals";
import { NightLights, unlessDrawn } from "./nightLights";
import { NIGHT_FILL, NIGHT_HUE, dusty, groundLit } from "./sharedLights";
import { BED, SHORE, overSand, shelfDepth, shoreAt, vnoise } from "./shore";
import { hullWash, wash } from "./hullWash";
import { skyParts } from "./skyColor";
import { dress, type Scattered } from "./scenery";
import { REACH, WET, rainLight, wetAt } from "./puddles";
import { ONE_SEASON, SNOW, STRAW, WILT, warmthOf } from "./snowfall";
import { SNOW_LIGHTS, snowLights } from "./snowLights";
import { LAT, LIES, WILTS } from "../sim/season";
import {
  LOD_SWITCH,
  SHRUB_PLAIN,
  SCATTER_RANGE,
  stoneGrown,
  stoneThin,
  ScatterKit,
  scatterEye,
  scatterKits,
  scatterPools,
} from "./scatterMesh";
import { HEADS, ROADSIDE, lampsLit } from "./roadside";
import { FarWoods } from "./farWoods";
import {
  ScatterGPU,
  ScatterPool,
  gpuScatterSupported,
  stoneNumber,
} from "./gpuScatter";
import { Grass, GrassTile } from "./grass";
import { AlienFlowers, blooms } from "./alienFlowers";
import { Crowd, Plants } from "./plantJoin";
import { GroundJoin, indexOf, lossesOf, type Losses } from "./groundJoin";
import {
  WRAP,
  bowls,
  broad,
  cracks,
  fbm3,
  tilted,
  aslant,
  noise1,
  pixelSize,
  wide,
  wideCraters,
  pancakeShape,
  widePancakes,
  wideGaps,
  widePlates,
  edgeNodes,
  edgeAt,
} from "./groundNoise";
import { TreeShadows, treeShade } from "./treeShadow";
import { burntNear, charred, updateWind } from "./windPush";
import { LIGHT, Q, settings } from "../quality";
import { dotAngle, finer } from "./detail";
import type { Body, Falling, Sea } from "../sim/bodies";
import { Vec3, len, sub } from "../sim/vec";
import {
  CHUNK_N,
  ChunkRequest,
  ChunkResult,
  LAMPS,
  OF_H,
  OF_ROAD,
  cubeDir,
} from "../terrain/cube";
import {
  MAX_HEIGHT,
  cities,
  hasBeaches,
  surfaceHeight,
  sampleTerrain,
} from "../terrain/height";
import { CLIMATE, averageOf } from "../terrain/climate";
import { APRON, reachOf, sitesOn } from "../terrain/sites";
import { impactsBy } from "../terrain/impacts";
import { worldToFixed } from "../sim/axis";
import { setTurn } from "./turn";
import { postOfGround, type Post } from "./hidden";
import { ringShade } from "./ringShadow";
import { Steam } from "./steam";
import { cinderGround } from "./cinderGround";
import { FLASH } from "./lightning";

type Node = any;

/** World-space direction to the sun, set by the app each frame. */
export const SUN_DIR = uniform(new THREE.Vector3(1, 0, 0));

// ---- Materials --------------------------------------------------------------------------
// Far: colour from the planet data map (sharp from orbit). Near: per-vertex height and the
// mesh normal. Close (< ~1.5 km): procedural surface detail per terrain type, in 3D noise
// over planet coordinates (no stretching on cliffs), with bump-mapped lighting.

/**
 * Night side: a faint violet glow (not physical; reads like starlight and airglow), strongest
 * just past the terminator and fading toward midnight, so the dark side has some shape.
 * up: which way is up there (world space), so a steep slope facing away from the sun by day doesn't glow.
 */
export function nightGlow(up: Node = normalWorld): Node {
  const sunDot = dot(up, SUN_DIR);
  return color(0x4a3a8a)
    .mul(smoothstep(0.04, -0.18, sunDot))
    .mul(mix(float(0.45), float(1), smoothstep(-0.95, -0.12, sunDot)))
    .mul(0.21)
    .mul(float(1).sub((FLASH as Node).b.min(1).mul(0.85))) // (gone in a lightning flash: violet grass looks like water)
    .mul(NIGHT_FILL);
}

// ---- Sea surface look -----------------------------------------------------------------------
// Shared by the terrain's water and the near-ocean FFT surface (nearOcean.ts), so the two shade
// identically where one hands over to the other.

/** The near ocean's patch: terrain water within `radius` of `center` (render space) sinks `depth` m. */
export const OCEAN_HOLE = {
  center: uniform(new THREE.Vector3()),
  radius: uniform(1),
  depth: uniform(0),
};
/**
 * Ice at the poles, on land and on the sea: a ragged cap that grows toward the equator in its hemisphere's winter and
 * shrinks in summer (the same cold as the snow, sim/season.ts). dir: planet-fixed; ragged: a
 * smooth noise, about -1..1, to break the edge up.
 */
export function polarIce(
  body: Body,
  dir: Node,
  ragged: Node,
  { q, region } = countryOf(dir),
): Node {
  const y = dir.y;
  // Where it is cold enough all year (terrain/climate.ts); a warm world has only a little, right at the poles.
  const [warm, frozen] = averageOf(body) ?? [22, -29];
  const at = Math.min(
    0.97,
    Math.sqrt((warm - CLIMATE.ice) / Math.max(1, warm - frozen)),
  );
  // The edge runs in bays and tongues hundreds of km long, then tens, and only its last few km are ragged.
  const bay = float(0)
    .add(sin(q.x.mul(5.3).add(q.y.mul(2.1))))
    .add(sin(q.z.mul(6.7).sub(q.x.mul(3.1))))
    .add(sin(q.y.mul(17).add(q.z.mul(11))).mul(0.4))
    .add(sin(q.x.mul(43).sub(q.z.mul(29)).add(q.y.mul(13))).mul(0.15));
  const wander = region.mul(0.035).add(bay.mul(0.008)).add(ragged.mul(0.001));
  const s = body.seasons;
  if (!s) return smoothstep(at, at + 0.0015, abs(y).sub(wander));
  const hemi = mix(
    smoothstep(LAT.swap[0], LAT.swap[1], y).mul(2).sub(1),
    float(1),
    ONE_SEASON,
  );
  const chill = warmthOf(body.name).negate().mul(hemi);
  const edge = mix(
    float(at + 0.07),
    float(at - 0.06),
    smoothstep(-0.6, 1, chill),
  );
  return smoothstep(edge, edge.add(0.0015), abs(y).sub(wander));
}
/** climate.ts country(), in nodes; q: the bent place itself. */
function countryOf(dir: Node): { q: Node; region: Node; wet: Node } {
  let q = dir.mul(CLIMATE.scale);
  for (const [f, by, u, v, w] of CLIMATE.bends)
    q = q.add(sin(q.yzx.mul(f).add(vec3(u, v, w))).mul(by)).toVar();
  return {
    q,
    region: dot(sin(q) as Node, cos(q.yzx) as Node).div(1.5),
    wet: dot(sin(q.yzx.add(2)) as Node, cos(q.add(1)) as Node).div(1.5),
  };
}
/** climate.ts climateAt(), in nodes: (°C, how dry 0..1). */
function climateOf(
  body: Body,
  dir: Node,
  h: Node,
  { region, wet } = countryOf(dir),
): { T: Node; dry: Node } {
  const [warm, cold] = averageOf(body) ?? [22, -29];
  const [at, wide, sway] = CLIMATE.belt;
  const [mean, by, from, to] = CLIMATE.dry;
  const off = abs(dir.y).add(region.mul(sway)).sub(at).div(wide);
  return {
    T: dir.y
      .mul(dir.y)
      .mul(cold - warm)
      .add(warm)
      .add(region.mul(CLIMATE.region))
      .sub(max(h, 0).mul(CLIMATE.lapse)),
    dry: smoothstep(
      from,
      to,
      exp(off.mul(off).negate()).mul(wet.mul(-by).add(mean)),
    ),
  };
}
/**
 * The sea where it freezes (cap: polarIce), over its own colour: angular floes of several sizes, the small ones in the
 * gaps between the big; toward the cap's edge the gaps widen until only pieces drift there. From higher up, wider and
 * fainter plates. Flat at the lowest quality; glints on top at the higher ones.
 */
export function seaIce(
  open: Node,
  cap: Node,
  grain: Node,
  pm: Node,
  fw: Node,
): Node {
  const white = color(0xe4eef5);
  // (Asked when the shader is built, not when the material is made: another level builds it anew.)
  return Fn(() => {
    if (Q().ice < 1) return mix(open, white, cap);
    const sea = vec3(open).toVar();
    const glint = smoothstep(0.55, 0.8, grain).mul(0.3).toVar();
    const o = vec3(sea).toVar();
    If(cap.greaterThan(0), () => {
      // Here packed tight, there loose or broken up.
      const loose = wide(pm, 7_000, fw).x.toVar();
      const melt = cap.oneMinus().mul(0.5).toVar();
      const big = wideGaps(
        pm,
        1_100,
        loose.mul(0.16).add(0.08).max(0.015).add(melt),
        0.2,
        fw,
      );
      const mid = wideGaps(
        pm,
        260,
        loose.mul(-0.1).add(0.07).max(0.02).add(melt),
        0.25,
        fw,
      ).toVar();
      const small = wideGaps(pm, 55, melt.add(0.09), 0.35, fw);
      const broken = smoothstep(0.05, 0.3, loose);
      const lead = mix(color(0x4d7f9c), sea, melt.mul(2));
      let ice: Node = mix(color(0xb3cad7), lead, small);
      ice = mix(color(0xd3e1e9), ice, mid);
      ice = mix(white, ice, big.max(mid.mul(broken)));
      // From high up: old and new ice, and the great leads that open in it.
      ice = ice.mul(wide(pm, 60_000, fw).x.mul(0.2).add(0.98));
      const far = wideGaps(pm, 26_000, float(0.012), 0, fw)
        .mul(0.45)
        .add(wideGaps(pm, 5_500, float(0.01), 0, fw).mul(0.3));
      ice = mix(ice, color(0x6f9ab8), far);
      if (Q().ice >= 2) ice = ice.add(glint);
      o.assign(mix(sea, ice, smoothstep(0, 0.35, cap)));
    });
    return o;
  })();
}
export const WATER_SPEC = 0.55;
/** The sheen of the sea: ours, or as bright next to ours as its maker said. */
export const waterSpec = (sea?: Sea) =>
  sea && sea.shine !== 1 ? WATER_SPEC * sea.shine : WATER_SPEC;
export const WATER_SPEC_COLOR = color(0xffd6a0);
/** The glint's colour: warm in the sharp sparkles close by, nearly white where rough water spreads it (thin, the warm one is brown on blue). */
export const glintColor = (rough: Node): Node =>
  mix(WATER_SPEC_COLOR, color(0xfff6e8), smoothstep(0, 0.012, rough));

/**
 * What lies in the shallows, by world and by place: (the shelf's colour, the beach's edge). On Tellus clear water over sand in the
 * tropics, green with plankton farther off, brown with peat toward the poles and rusty with algae on some of those coasts; the
 * lines between them wander by hundreds of km. dir: planet-fixed.
 */
function shallows(body: Body, dir: Node): { shelf: Node; edge: Node } {
  const own = WATERS[body.name];
  if (own) return { shelf: color(own.shelf), edge: color(own.edge) };
  const region = sin(dir.x.mul(17).add(2))
    .mul(sin(dir.z.mul(23).add(dir.y.mul(9))))
    .toVar();
  const lat = abs(dir.y).add(region.mul(0.12)).toVar();
  const green = smoothstep(0.4, 0.6, lat).toVar();
  const brown = smoothstep(0.62, 0.78, lat).toVar();
  const rust = smoothstep(0.15, 0.5, region);
  return {
    shelf: mix(
      mix(color(0x1f8a9c), color(0x2b6a5c), green),
      color(0x4a4028),
      brown,
    ),
    edge: mix(
      mix(color(0x30a09a), color(0x6d8c4c), green),
      mix(color(0x7d5630), color(0x8e3f2c), rust),
      brown,
    ),
  };
}

/**
 * Water by depth: deep navy offshore, blue over the shelf, and in the shallows by the beach what lies there; broad patches of
 * tone (plankton, sediment) so open ocean isn't one flat colour.
 * h: seabed height (m, negative under water), d1: the ~1 km tone noise, dir: planet-fixed.
 */
export function waterColor(body: Body, h: Node, d1: Node, dir: Node): Node {
  const sea = body.sea;
  // A maker's own color: our depth shading, darker out in the deep and lighter in the shallows, but of that color.
  if (sea?.color !== undefined) {
    const own = color(sea.color);
    const shaded = mix(
      mix(own.mul(0.45), own, smoothstep(-900, -80, h)),
      own.mul(1.3),
      smoothstep(-70, -4, h),
    );
    return shaded.mul(d1.mul(0.12).add(1));
  }
  const deep = WATERS[body.name];
  const shoal = shallows(body, dir);
  let water: Node = mix(
    color(deep?.deep ?? 0x03142e),
    color(deep?.blue ?? 0x16507a),
    smoothstep(-900, -80, h),
  );
  const reach = deep?.reach ?? 1;
  water = mix(water, shoal.shelf, smoothstep(-75 * reach, -22 * reach, h));
  water = mix(water, shoal.edge, smoothstep(-28 * reach, -4 * reach, h));
  return water.mul(d1.mul(0.12).add(1));
}

/**
 * The shallows, broken up: bars and channels shift the colour bands so they don't ring the land evenly, and reefs and weed
 * lie dark between them. h: seabed (m), P: planet-fixed metres. Gives (h for waterColor, reef 0..1).
 * The near ocean asks the same, so the two meet.
 */
export function seabed(
  h: Node,
  P: Node,
  fw: Node,
  gate: Node = bool(true),
  /** Metres up the beach (shore.ts), for sandbanks off the coast: here and there, up to 2 km out. */
  s: Node = float(-2000),
): Node {
  return Fn(() => {
    const o = vec2(h, 0).toVar();
    const near = s.greaterThan(-1900);
    If(gate.and(h.greaterThan(-900).or(near)).and(h.lessThan(0)), () => {
      const bars = wide(P, 1100, fw).x.toVar();
      const reefs = wide(P, 210, fw, true).x.toVar();
      o.x.assign(
        h.mul(
          clamp(
            float(1).sub(
              bars
                .mul(0.75)
                .add(reefs.mul(0.35))
                .mul(smoothstep(-500, -70, h).mul(0.7).add(0.3)),
            ),
            0.35,
            1.9,
          ),
        ),
      );
      o.y.assign(
        smoothstep(0.1, 0.42, reefs.add(bars.mul(0.5)))
          .mul(smoothstep(-55, -22, h))
          .mul(smoothstep(-2, -7, h)),
      );
      o.x.assign(
        mix(
          o.x,
          reefs.mul(-16).sub(14).min(-6),
          smoothstep(0.26, 0.6, bars.add(reefs.mul(0.25)))
            .mul(smoothstep(-1900, -1300, s))
            .mul(smoothstep(-250, -450, s)),
        ),
      );
    });
    return o;
  })();
}
export const overReef = (water: Node, reef: Node): Node =>
  mix(water, color(0x1b4f55), reef.mul(0.6));

/** The launch site nearest the camera (planet-fixed metres): the woods painted on the ground keep off it, as the trees do. */
const CLEARING = uniform(new THREE.Vector3());

export interface WaterLook {
  foam: Node;
  wave: Node;
  /** The ripples a hull makes, already in wave. */
  stir: Node;
  shallowGlow: Node;
}

/** Surf foam, wave normal perturbation (view-space offset) and shallow glow. gate: skip the noise where false. */
/** waveGate: also skip the wave noise where false (defaults to gate). surf: foam from the real beach waves (shore.ts), in place of the bands here. */
export function waterLook(
  body: Body,
  h: Node,
  dir: Node,
  dist: Node,
  gate: Node,
  waveGate: Node = gate,
  surf?: Node,
  /** Local chart metres (vec2) for the ripples; else the planet-fixed position, flattened. */
  chart?: Node,
  /** Metres per pixel there; else from distance. */
  footprint?: Node,
  up: Node = normalWorld,
): WaterLook {
  const P = dir.mul(body.radius);
  // Surf: white foam where the sea meets the shore, in bands that wash in and out (only close up;
  // from far away a faint pale fringe).
  const nearF = smoothstep(14_000, 2_000, dist);
  const stirred = hullWash(
    [CONTACT, CONTACT_CREW],
    footprint ?? dist.mul(0.0012),
  ).toVar();
  const stir = cameraViewMatrix.mul(vec4(stirred.xyz, 0)).xyz;
  const breaking =
    surf ??
    Fn(() => {
      const o = float(0).toVar();
      If(gate.and(h.greaterThan(-30)), () => {
        const edge = smoothstep(-30, -1, h); // 0 offshore .. 1 at the beach
        const bands = mx_noise_float(P.div(14).add(vec3(0, time.mul(0.12), 0)))
          .mul(0.5)
          .add(0.5);
        const surge = edge
          .add(bands.sub(0.5).mul(0.5))
          .sub(float(0.6).add(time.mul(0.35).sin().mul(0.08)));
        const lace = smoothstep(0.0, 0.18, surge).mul(
          mx_noise_float(P.div(2.2).add(vec3(time.mul(0.3), 0, 0)))
            .mul(0.6)
            .add(0.7),
        );
        o.assign(mix(edge.pow(3).mul(0.25), lace.clamp(0, 1).mul(0.85), nearF));
      });
      return o;
    })();
  const foam = max(breaking, stirred.w);
  // Waves: drifting noise in the normal (faded with distance so they don't shimmer): wind chop
  // close up, plus long swell that still breaks up the glint from high up.
  // Seen aslant a pixel covers far more water than its width: there the noise would only speckle, so it goes sooner
  // (and isn't worked out); how rough the sea is then shows in how it reflects (waterSkyLight).
  const spread = dist
    .mul(0.0012)
    .div(max(dot(normalViewGeometry, positionViewDirection), 0.002));
  const nearW = smoothstep(30_000, 1_500, dist).mul(smoothstep(30, 8, spread));
  const swellW = smoothstep(160_000, 20_000, dist).mul(
    smoothstep(700, 200, spread),
  );
  const wave = Fn(() => {
    const o = vec3(0).toVar();
    If(waveGate.and(swellW.greaterThan(0)), () => {
      // (The stored slopes of the baked noise, not noise worked out here: half the sea may be drawn from this.)
      const swell = wide(
        P.add(vec3(time.mul(5.4), 0, time.mul(3.6))),
        900,
        spread,
      ).yzw;
      o.assign(swell.mul(900 * 0.02).mul(swellW));
      If(nearW.greaterThan(0), () => {
        const chop = wide(
          P.add(vec3(time.mul(1.4), time.mul(1.05), 0)),
          35,
          spread,
          true,
        ).yzw;
        o.addAssign(chop.mul(35 * 0.06).mul(nearW));
      });
    });
    // Ripples: two scrolling layers of tiling noise (4 m and 1.1 m) tilt the normal where there is no
    // geometry to do it; each fades out once a pixel spans a good part of its wavelength.
    const ch = chart ?? vec2(P.x.add(P.y.mul(0.37)), P.z.sub(P.y.mul(0.21)));
    const fw = footprint ?? dist.mul(0.0012);
    const kA = float(1).sub(smoothstep(0.4, 2, fw));
    const kB = float(1)
      .sub(smoothstep(0.1, 0.55, fw))
      .mul(kA);
    const rip = vec2(0).toVar();
    If(gate.and(kA.greaterThan(0.001)), () => {
      const tA = time.div(512).fract().mul(64);
      const tB = time.div(256).fract().mul(64);
      const a = vnoise(ch, 1 / 4, fw, vec2(tA, tA.mul(0.5))).rg.sub(0.5);
      rip.assign(a.mul(float(0.26).mul(kA)));
      If(kB.greaterThan(0.001), () => {
        const b = vnoise(
          ch,
          1 / 1.1,
          fw,
          vec2(tB.negate(), tB.mul(0.7)),
        ).ba.sub(0.5);
        rip.addAssign(b.mul(float(0.17).mul(kB)));
      });
    });
    const ref = mix(vec3(0, 1, 0), vec3(1, 0, 0), step(0.95, abs(up.y)));
    const t1 = normalize(cross(up, ref));
    const t2 = cross(up, t1);
    o.addAssign(
      cameraViewMatrix
        .mul(vec4(t1.mul(rip.x).add(t2.mul(rip.y)), 0))
        .xyz.mul(float(1).sub(surf ?? float(0))),
    );
    return o;
  })();
  // A little light scattered back up out of the shallows.
  const shallowGlow = color(0x2a9a9a)
    .mul(smoothstep(-60, -3, h))
    .mul(0.06);
  return { foam, wave: wave.add(stir), stir, shallowGlow };
}

/**
 * Sky reflected by Fresnel (Schlick, on view-space normal n): the analytic day sky (skyColor.ts) along the reflected ray, so
 * the horizon, the sun's glow and sunset orange show in the water; plus the shallow glow. Only where there is air.
 */
/**
 * The ship's dark streak in the water: one capsule (scene metres, a to b, radius r) that the reflected sky ray is tested against,
 * a few lines of maths in the water shader, so it costs the same on every tier. on: 0 off, 1 on (a debug switch for now).
 */
const capsule = () => ({
  a: uniform(new THREE.Vector3()),
  b: uniform(new THREE.Vector3()),
  r: uniform(1),
  on: uniform(0),
  ...wash(),
});
export const CONTACT = capsule();
/** The same for the character outside, which also shows in the water. */
export const CONTACT_CREW = capsule();

/** 0..1: how much of the reflected ray (from p along unit d) passes through the capsule, soft at the edge. */
function contactStreak(p: Node, d: Node, c: ReturnType<typeof capsule>): Node {
  const u = c.b.sub(c.a);
  const w0 = p.sub(c.a);
  const a = dot(u, u);
  const b = dot(u, d);
  const dd = dot(u, w0);
  const e = dot(d, w0);
  const s = clamp(dd.sub(b.mul(e)).div(max(a.sub(b.mul(b)), 1e-4)), 0, 1);
  const t = max(s.mul(b).sub(e), 0);
  const gap = length(w0.add(d.mul(t)).sub(u.mul(s)));
  return float(1)
    .sub(smoothstep(c.r, c.r.mul(1.8).add(t.mul(0.02)), gap))
    .mul(c.on);
}

export function waterSkyLight(
  n: Node,
  wl: WaterLook,
  hasAir = true,
  /** Slope variance of the waves too small to be in n (openSea). */
  rough: Node = float(0),
): Node {
  const V = positionViewDirection;
  const nv = clamp(dot(n, V), 0, 1);
  // Waves too small to see still show: along the surface you look at their near sides, which are tilted toward you, so the
  // sea mirrors less than flat water would, and a higher, darker part of the sky. That is what draws the line of the
  // horizon. The mean Fresnel is Bruneton's fit ("Real-time Realistic Ocean Lighting", 2010).
  const sig = sqrt(rough.mul(0.5)).toVar();
  const fres = pow(float(1).sub(nv), exp(sig.mul(-2.69)).mul(5))
    .div(pow(sig, 1.5).mul(22.7).add(1))
    .mul(0.98)
    .add(0.02);
  const facing = normalize(
    n.add(
      V.sub(n.mul(nv)).mul(
        rough.mul(0.5).div(sqrt(nv.mul(nv).add(rough.mul(0.32)).add(1e-6))),
      ),
    ),
  );
  const up = normalWorld;
  const sunUp = dot(up, SUN_DIR);
  const daylight = smoothstep(-0.08, 0.3, sunUp);
  let sky: Node = vec3(0);
  if (hasAir) {
    const r = facing.mul(dot(facing, V).mul(2)).sub(V);
    const rw = normalize(cameraWorldMatrix.mul(vec4(r, 0)).xyz);
    const p = skyParts(rw, up, SUN_DIR);
    const streak = max(
      contactStreak(positionWorld, rw, CONTACT),
      contactStreak(positionWorld, rw, CONTACT_CREW),
    );
    sky = p.day
      .add(p.round)
      .mul(daylight)
      .add(p.dusk.mul(smoothstep(-0.25, -0.02, sunUp)))
      .add(FLASH.mul(0.07))
      .mul(float(1).sub(streak.mul(0.85)));
    sky = crewInWater(sky, rw, 0.05)
      .mul(fres)
      .mul(float(1).sub(wl.foam.mul(0.7)))
      .mul(0.85);
  }
  return sky
    .add(wl.shallowGlow.mul(daylight))
    .mul(float(1).sub(wl.foam.mul(0.7)));
}

/**
 * Living light: what drifts in a world's sea (WATERS glow) shines at night where the water is stirred, in breakers, whitecaps
 * and round a hull, and faintly by itself in the shallows, in patches. Painted, no light of its own on anything.
 * (By day the faces of waves turned from the sun show it too: normalWorld is the wave's own.)
 * Close by it is iridescent, as oil on water is: its colors turn with the angle it is seen at and swim about.
 * foam: 0..1, without ice. h: seabed (m). d1: the 900 m noise. n: the water's normal (view space). chart: metres.
 */
export function livingLight(
  body: Body,
  wl: WaterLook,
  foam: Node,
  h: Node,
  d1: Node,
  n: Node,
  chart: Node,
  dist: Node,
): Node {
  const own = WATERS[body.name]?.glow;
  if (!own) return vec3(0);
  const night = smoothstep(0.02, -0.16, dot(normalWorld, SUN_DIR));
  const bloom = smoothstep(-0.45, 0.55, d1);
  const still = smoothstep(-55, -2, h).mul(bloom).mul(0.09);
  const stirred = smoothstep(0.03, 0.35, length(wl.stir)).mul(0.35);
  // A thin film: light from its two faces meets in or out of step, each color at its own thickness (nm) and angle.
  const film = Fn(() => {
    const o = vec3(1).toVar();
    const near = smoothstep(160, 25, dist).toVar();
    If(near.mul(night).greaterThan(0), () => {
      const nv = clamp(dot(n, positionViewDirection), 0, 1);
      const inside = sqrt(
        float(1).sub(
          nv
            .mul(nv)
            .oneMinus()
            .div(1.33 ** 2),
        ),
      );
      const swim = vnoise(
        chart,
        1 / 7,
        dist.mul(0.0012),
        vec2(time.mul(0.05), time.mul(-0.035)),
      );
      const thick = swim.r.mul(620).add(swim.g.mul(260)).add(180);
      const turn = vec3(1 / 640, 1 / 535, 1 / 450).mul(
        thick.mul(inside).mul(2 * 1.33 * 2 * Math.PI),
      );
      const shift = turn.cos().mul(-0.5).add(0.5);
      o.assign(mix(vec3(1), shift.mul(vec3(2.6, 1.3, 1.5)).add(0.12), near));
    });
    return o;
  })();
  return color(own[1])
    .mul(still.add(stirred))
    .add(
      mix(color(own[1]), color(own[0]), foam).mul(
        foam.mul(bloom.mul(0.65).add(0.35)).mul(0.9),
      ),
    )
    .add(vec3(0.05, 0.1, 0.1).mul(still.add(stirred))) // (so that the film has some red to turn to)
    .mul(film)
    .mul(night);
}

/** Slope variance of the open sea in a moderate breeze, in patches (d1: the 900 m noise) where the wind ruffles it more or less. */
export const openSea = (d1: Node): Node =>
  mix(float(0.012), float(0.045), smoothstep(-0.7, 0.7, d1));

/** The sun's glint on water: a sharp lobe, wider the rougher the waves (slope variance) and under foam. */
export const waterRoughness = (foam: Node, rough: Node = float(0)): Node =>
  mix(max(float(0.12), pow(rough.mul(0.5), 0.25)), float(0.85), foam);

/**
 * The middle distance's three layers of noise: wide drifts, and two finer ones (a and b metres across) bent by them. In one
 * piece, so each is read once: apart, the drifts would be read again in the branch of each of the others.
 */
function groundLayers(PM: Node, on: Node, fw: Node, a: number, b: number) {
  const all: Node = Fn(() => {
    const drift = vec4(0).toVar();
    const m1 = vec4(0).toVar();
    const m2 = vec4(0).toVar();
    If(on, () => {
      drift.assign(wide(PM, 5200, fw));
      const PB = PM.add(drift.yzw.mul(5200 * 110)).toVar();
      m1.assign(wide(PB, a, fw));
      m2.assign(wide(PB, b, fw, true));
    });
    return mat4(drift, m1, m2, vec4(0));
  })().toVar();
  const drift: Node = all.element(0);
  return {
    drift,
    PB: PM.add(drift.yzw.mul(5200 * 110)),
    m1: all.element(1),
    m2: all.element(2),
  };
}

/** Tellus's open land: green, parched and bare patches. */
function openLand(drift: Node, m1: Node, m2: Node, d2: Node, steep: Node) {
  const parched = smoothstep(
    0.0,
    0.6,
    m1.x.mul(0.45).add(m2.x.mul(0.4)).sub(drift.x.mul(0.9)).add(0.08),
  );
  const bare = smoothstep(
    0.45,
    0.65,
    m2.x.sub(drift.x.mul(0.5)).add(d2.mul(0.3)),
  )
    .mul(0.5)
    .max(smoothstep(0.025, 0.08, steep).mul(0.5));
  return mix(
    mix(color(0x456329), color(0x75703f), parched.mul(0.85)),
    color(0x6f6044),
    bare,
  );
}
/** Its dry country: straw-coloured, then sand and red earth. */
const dryLand = (drift: Node, arid: Node): Node =>
  mix(
    color(0x7f7a3e),
    mix(color(0xa88a50), color(0x946a3c), smoothstep(-0.2, 0.5, drift.x)),
    smoothstep(0.45, 1, arid),
  );
/**
 * The colour of Tellus's ground at a place (planet-fixed, m), for what stands on it to take some of (vivid.ts settled): its
 * wide patches, climate and season, without the finer grain. Read once a corner.
 */
function soilAt(body: Body, at: Node): Node {
  const far = length(at).toVar();
  const dir = at.div(far).toVar();
  const h = far.sub(body.radius).toVar();
  const { drift, m1, m2 } = groundLayers(
    dir.mul(body.radius),
    h.greaterThan(0),
    float(10),
    520,
    115,
  );
  const { T, dry } = climateOf(body, dir, h);
  const land = mix(
    mix(
      openLand(drift, m1, m2, float(0), float(0)),
      dryLand(drift, dry),
      smoothstep(0, 0.5, dry),
    ),
    color(0x737048),
    smoothstep(CLIMATE.tundra[1], CLIMATE.tundra[0], T).oneMinus(),
  );
  return mix(
    mix(land, color(STRAW), WILT.mul(0.85)),
    color(0xc2b280),
    smoothstep(15, 6, h),
  );
}

/**
 * Airless and alien ground in the middle distance, from where the close detail ends up to low orbit, each world with its own
 * pattern. tint: what the ground colour is multiplied by; over/amount: a colour laid on it; relief: slope for the lighting;
 * glow: 0..1 where lava shows (null: no lava).
 */
function midGround(
  body: Body,
  o: {
    PM: Node;
    fw: Node;
    h: Node;
    aux: Node;
    steep: Node;
    dry: Node;
    rays: Node;
  },
) {
  const { PM, fw, h, aux, steep, dry } = o;
  const layer = (f: () => Node): Node =>
    Fn(() => {
      const v = vec4(0).toVar();
      If(dry, () => {
        v.assign(f());
      });
      return v;
    })().toVar();
  const { drift, PB, m1, m2 } = groundLayers(PM, dry, fw, 620, 130);
  let tint: Node = drift.x
    .mul(0.16)
    .add(m1.x.mul(0.14))
    .add(m2.x.mul(0.14))
    .add(1);
  let relief: Node = m1.yzw
    .mul(mix(float(12), float(30), steep))
    .add(m2.yzw.mul(mix(float(3), float(11), steep)));
  let over: Node = vec3(0);
  let amount: Node = float(0);
  let glow: Node | null = null;
  const level = float(1).sub(steep);
  switch (body.look) {
    case "desert": {
      // Dunes across one prevailing wind, in fields on the pale lowlands: long windward backs, crests that wander and fork.
      const wind = new THREE.Vector3(0.62, 0.36, 0.7).normalize();
      const W = vec3(wind.x, wind.y, wind.z);
      const field = smoothstep(
        -0.12,
        0.3,
        drift.x.sub(aux.mul(0.7)).add(m1.x.mul(0.3)).add(0.2),
      )
        .mul(level)
        .toVar();
      const dunes = (L: number, bend: Node, high: number) => {
        const a = dot(PM, W).div(L).add(bend).mul(Math.PI);
        const show = smoothstep(0.45, 0.12, fw.div(L));
        const crest = float(1).sub(abs(a.sin())); // sharp on top, round below
        return {
          tone: crest.sub(0.36).mul(show),
          slope: W.mul(
            a
              .cos()
              .mul(a.sin().sign())
              .mul((-Math.PI * high) / L),
          ).mul(show),
        };
      };
      const big = dunes(230, m1.x.mul(1.1).add(m2.x.mul(0.22)), 17);
      const small = dunes(58, m2.x.mul(0.8).add(m1.x.mul(1.8)), 3);
      relief = relief
        .mul(float(1).sub(field.mul(0.6)))
        .add(big.slope.add(small.slope).mul(field));
      tint = tint.add(big.tone.mul(0.3).add(small.tone.mul(0.14)).mul(field));
      // Beds of rock laid down flat, laid bare on slopes and canyon walls.
      const z = h.add(m1.x.mul(45)).add(m2.x.mul(14));
      const beds = z
        .div(26)
        .sin()
        .mul(0.5)
        .add(z.div(61).add(1.3).sin().mul(0.7))
        .add(z.div(143).sin().mul(0.6));
      over = mix(color(0x5a2c1c), color(0xd9b184), smoothstep(-0.7, 0.9, beds));
      amount = smoothstep(0.1, 0.6, steep)
        .mul(0.6)
        .mul(smoothstep(60, 12, fw));
      break;
    }
    case "ice":
    case "iceocean": {
      // Long straight fractures, set across set, each a dark blue trough between raised lips; the crust between them in plates.
      const set = (
        x: number,
        y: number,
        z: number,
        L: number,
        bend: Node,
        w: number,
        gaps: Node,
      ) => {
        const u = new THREE.Vector3(x, y, z).normalize();
        const a = dot(PM, vec3(u.x, u.y, u.z))
          .div(L)
          .add(bend)
          .mul(Math.PI);
        const d = a.sin().mul(L / Math.PI);
        const t = d.abs().div(w).toVar(); // metres from the line; in its widths
        const on = smoothstep(-0.05, 0.12, gaps).mul(
          smoothstep(w * 0.9, w * 0.25, fw),
        );
        const trough = smoothstep(1, 0.2, t);
        const lip = smoothstep(0.8, 1.5, t).mul(smoothstep(3.2, 1.5, t));
        const pitch = t
          .lessThan(1.3)
          .select(0.34, t.lessThan(3.2).select(-0.12, 0))
          .mul(d.mul(a.cos()).sign());
        return {
          x: trough.mul(on),
          lip: lip.mul(on),
          slope: vec3(u.x, u.y, u.z).mul(pitch.mul(on)),
        };
      };
      let pans: Node = vec3(0);
      const ragged = m2.x.mul(0.012).add(m1.x.mul(0.05));
      const f = [
        set(
          0.9,
          0.3,
          -0.35,
          5200,
          drift.x.mul(0.3).add(ragged),
          75,
          m1.x.mul(0.2).add(0.15),
        ),
        set(
          -0.25,
          0.75,
          0.6,
          3700,
          drift.x.mul(-0.35).add(ragged),
          48,
          drift.x.add(0.12),
        ),
        set(
          0.5,
          -0.6,
          0.65,
          2300,
          drift.x.mul(0.45).add(ragged),
          30,
          drift.x.mul(-1).add(m1.x.mul(0.3)).add(0.05),
        ),
        set(
          -0.7,
          0.1,
          0.7,
          1300,
          drift.x.mul(0.6).add(ragged),
          18,
          m1.x.mul(0.5).add(drift.x),
        ),
      ];
      const net = layer(() => widePlates(PB, 900, 0.07, fw));
      const worn = smoothstep(-0.1, 0.35, m1.x.mul(0.6).sub(drift.x)).toVar();
      const cut = f.reduce(
        (m: Node, v) => m.max(v.x),
        net.x.mul(worn).mul(0.4),
      );
      let lips: Node = f.reduce((m: Node, v) => m.max(v.lip), float(0) as Node);
      over = color(0x35607c);
      amount = cut.mul(0.8);
      // A frozen ocean breaks up into pancakes too: round rafts with raised rims, dark slush between.
      if (body.look === "iceocean") {
        const q = layer(() => widePancakes(PB, 400, fw));
        const shape = pancakeShape(q.x, 0.4);
        amount = amount.max(float(1).sub(shape.floe).mul(0.6));
        lips = lips.max(shape.rim);
        pans = q.yzw.mul(shape.tilt);
      }
      relief = f
        .reduce(
          (m: Node, v) => m.add(v.slope),
          relief.mul(0.6).sub(net.yzw.mul(worn.mul(7))),
        )
        .add(pans.mul(0.5));
      tint = tint
        .add(lips.mul(0.12))
        .mul(
          mix(
            float(1.04),
            float(0.86),
            smoothstep(-0.1, 0.4, m1.x.sub(drift.x)),
          ),
        );
      break;
    }
    case "lava": {
      // Basins: plates of cooled crust, the melt showing in the cracks between and in a few open pools. Elsewhere old flows, lobe over lobe.
      const a = layer(() => widePlates(PB, 620, 0.1, fw));
      const b = layer(() => widePlates(PB.add(m2.yzw.mul(900)), 165, 0.11, fw));
      const hot = smoothstep(-0.25, 0.5, m1.x.add(drift.x.mul(0.9))).toVar();
      const seams = a.x
        .mul(hot.mul(0.75).add(0.18))
        .add(b.x.mul(hot.mul(hot).mul(0.55)));
      const pool = smoothstep(
        0.62,
        0.85,
        m1.x.add(m2.x.mul(0.35)).add(drift.x.mul(0.4)),
      );
      // From orbit: rafts of crust kilometres across, and hot and cold regions; the small seams shrink below a pixel there, to their average.
      const broadHot = layer(() => wide(PM.add(7000), 31_000, fw));
      const rafts = layer(() =>
        widePlates(PM.add(drift.yzw.mul(5200 * 500)), 5200, 0.07, fw),
      );
      const heat = smoothstep(-0.45, 0.6, broadHot.x.add(drift.x.mul(0.8)));
      const afar = heat
        .mul(heat)
        .mul(0.34)
        .add(0.03)
        .add(rafts.x.mul(heat.mul(0.45).add(0.12)));
      glow = mix(afar, seams.max(pool).clamp(0, 1), smoothstep(150, 40, fw));
      const flow = smoothstep(
        -0.25,
        0.3,
        m1.x.mul(0.5).add(m2.x.mul(0.3)).add(drift.x),
      );
      tint = tint.mul(
        mix(mix(float(1.18), float(0.74), flow), float(0.55), aux),
      );
      over = color(0x7a5f2c);
      amount = smoothstep(0.15, 0.6, drift.x.mul(-1).add(m2.x.mul(0.35)))
        .mul(float(1).sub(aux))
        .mul(0.3); // sulphur
      relief = relief.sub(a.yzw.mul(aux.mul(9))).sub(b.yzw.mul(aux.mul(2)));
      break;
    }
    case "cloud": {
      over = color(0x8a6a3a);
      amount = smoothstep(
        0.1,
        0.5,
        m1.x.mul(0.7).add(m2.x.mul(0.4)).add(drift.x.mul(0.6)),
      )
        .mul(0.45)
        .mul(level);
      break;
    }
    default: {
      // Small craters, in crowds and gaps; here and there a young one, its streaks of pale dust still lying round it.
      const c1 = wideCraters(
        PM,
        640,
        m1.x.add(drift.x.mul(0.5)).mul(0.28).add(0.13).clamp(0, 0.36),
        fw,
      );
      const c2 = wideCraters(
        PM.add(977),
        190,
        m2.x.sub(drift.x.mul(0.5)).mul(0.3).add(0.14).clamp(0, 0.38),
        fw,
      );
      const young = wideCraters(
        PM.add(3100),
        5600,
        smoothstep(-0.1, 0.1, drift.x).mul(0.055),
        fw,
      );
      relief = relief
        .mul(0.6)
        .add(c1.slope)
        .add(c2.slope.mul(0.8))
        .add(young.slope.mul(1.2));
      tint = tint
        .sub(c1.depth.mul(0.08))
        .sub(c2.depth.mul(0.07))
        .add(young.rays.mul(o.rays));
    }
  }
  return { tint, over, amount, relief, glow };
}

/**
 * Slope for bump() where the map has taken over from the tiles (far), from the map's own heights: the tiles' vertices lie
 * kilometres apart out there, and a crater would be lost between them. In place of the slope the tiles' normals give.
 */
function mapRelief(
  atlas: Pick<BodyAtlas, "uN" | "sample">,
  dir: Node,
  R: Node,
  h0: Node,
  far: Node,
): Node {
  return Fn(() => {
    const o = vec3(0).toVar();
    If(far.greaterThan(0), () => {
      const e = float(Math.PI / 2).div(atlas.uN); // one texel, rad
      const a = normalize(cross(dir, vec3(0.31, 0.89, 0.33)));
      const b = cross(dir, a);
      const rise = (t: Node) =>
        t.mul(
          atlas
            .sample(normalize(dir.add(t.mul(e))))
            .x.sub(h0)
            .div(e.mul(R)),
        );
      const tiles = normalLocal.div(dot(normalLocal, dir)).sub(dir);
      o.assign(rise(a).add(rise(b)).add(tiles).mul(far));
    });
    return o;
  })().mul(float(1));
}

/**
 * A road, where the tile says one runs (terrain/roads.ts). In the country: old blacktop, gray and patched, with a broken line
 * down the middle and sand along its edges. A highway: wider, darker and smoother, two lanes each way. No lines where two
 * roads meet. From further off it is never thinner than a pixel, but fades: a country road by 6 km, where it is thinner than one.
 */
function roadAt(
  PM: Node,
  fw: Node,
  dist: Node,
  /** Seen from kilometres off: a plain line. */
  afar = false,
): { color: Node; on: Node; big: Node; lamps: Node } {
  const r: Node = attribute("road", "vec4");
  const d = abs(r.x).toVar();
  const px = max(fw, 0.02).toVar();
  const near = smoothstep(0.985, 0.999, r.y);
  const big = smoothstep(3.5, 4.5, r.w).toVar();
  const half = r.w.max(px.mul(0.55)).toVar();
  // xyz: its color, w: how much of it. Most of a tile that has a road is beside it: nothing is worked out there.
  const strip: Node = Fn(() => {
    const o = vec4(0).toVar();
    const here = near
      .greaterThan(0)
      .and(d.lessThan(half.add(px).add(4)))
      .and(dist.lessThan(ROADS_END));
    If(here, () => {
      const rough = vec2(0).toVar();
      if (!afar)
        If(dist.lessThan(900), () => {
          rough.assign(
            vec2(mx_noise_float(PM.mul(0.9)), mx_noise_float(PM.mul(0.13))),
          );
        });
      const edge = (w: Node, soft: Node) =>
        smoothstep(w.add(soft), w.sub(soft), d);
      const tar = edge(
        half.sub(rough.x.mul(0.22)),
        max(px.mul(0.6), 0.08),
      ).toVar();
      const verge = edge(
        half.add(1.5).add(rough.x.mul(0.7)).add(rough.y.mul(0.8)),
        max(px.mul(0.7), 0.6),
      );
      const wheel = exp(d.sub(1.4).abs().div(0.5).pow(2).negate()).mul(
        big.oneMinus(),
      );
      const black = mix(color(0x7c7972), color(0x5d5c5a), big).mul(
        rough.y
          .mul(0.16)
          .add(rough.x.mul(0.07))
          .mul(big.mul(0.5).oneMinus())
          .add(1)
          .sub(wheel.mul(0.12)),
      );
      const top = mix(
        color(0x9c8a66).mul(rough.x.mul(0.1).add(1)),
        black,
        tar,
      ).toVar();
      // From where a pixel is nearly a metre wide it has no lines.
      if (!afar)
        If(px.lessThan(0.9), () => {
          const stripe = (at: Node) =>
            smoothstep(px.mul(0.6).add(0.08), 0.05, abs(d.sub(at)));
          const broken = smoothstep(0.62, 0.56, r.z.div(12).fract()).toVar();
          const worn = smoothstep(0.9, 0.2, px)
            .mul(rough.x.mul(0.35).add(0.75))
            .mul(smoothstep(1.4, 1.02, r.y))
            .toVar();
          const middle = mix(
            stripe(float(0)).mul(broken),
            stripe(float(0.2)),
            big,
          );
          const white = max(
            stripe(r.w.mul(0.48)).mul(broken),
            stripe(r.w.sub(0.5)),
          ).mul(big);
          top.assign(mix(top, color(0xd9b24a), middle.mul(worn)));
          top.assign(mix(top, color(0xdcdad2), white.mul(worn)));
        });
      o.assign(
        vec4(
          top as Node,
          verge
            .mul(tar.max(0.75))
            .mul(r.w.div(half))
            .mul(near)
            .mul(
              smoothstep(
                mix(float(6_000), float(ROADS_END), big),
                mix(float(3_000), float(20_000), big),
                dist,
              ),
            ),
        ),
      );
    });
    return o;
  })().toVar();
  // The light of its lamps (roadside.ts), for those close by: as they stand along it, and to both sides alike.
  const lamps: Node = afar
    ? float(0)
    : Fn(() => {
        const o = float(0).toVar();
        If(near.greaterThan(0).and(dist.lessThan(ROADSIDE.lamp)), () => {
          const apart = mix(float(LAMPS[0]), float(LAMPS[1]), big);
          const s = r.z.div(apart).add(0.5).fract().sub(0.5).mul(apart);
          const c = d.sub(mix(float(2.2), float(5.2), big));
          o.assign(
            exp(s.mul(s).add(c.mul(c).mul(1.6)).div(-95))
              .mul(near)
              .mul(smoothstep(1.6, 1.1, r.y))
              .mul(smoothstep(20, 40, r.z))
              .mul(smoothstep(ROADSIDE.lamp, ROADSIDE.lamp * 0.75, dist)),
          );
        });
        return o;
      })();
  return {
    lamps,
    big,
    color: strip.xyz,
    on: strip.w,
  };
}

/**
 * Pale and dark ground where they meet: aux only fades from one to the other over tens of km. Here the line between them is
 * drawn: bays and tongues of the one in the other, with patches left standing off it, the edge sharp in places and lost in
 * others. Out of two noises, read only where the two mix; each goes as it shrinks below a pixel, so that from far off aux
 * itself is left. (Cinder's aux is how thick its ice lies: that stays.)
 */
function meeting(body: Body, aux: Node, PM: Node, fw: Node): Node {
  if (body.terrain.recipe === "icefire") return aux;
  return Fn(() => {
    const o = aux.toVar();
    If(aux.greaterThan(0.02).and(aux.lessThan(0.98)), () => {
      const edge = edgeNodes(PM, fw);
      const { wander } = edge;
      const soft = edge.soft.add(smoothstep(150, 1_500, fw).mul(0.1)); // half the width of the edge: softer from orbit
      const line = smoothstep(
        float(0.5).sub(soft),
        float(0.5).add(soft),
        aux.add(wander),
      );
      // (Nothing of it at either end of the fade, where the noise is not read.)
      const mixed = smoothstep(0.02, 0.2, aux).mul(smoothstep(0.98, 0.8, aux));
      o.assign(
        mix(aux, line, mixed.mul(0.75).mul(smoothstep(12_000, 3_000, fw))),
      );
    });
    return o;
  })().toVar();
}

/**
 * Where two kinds of ground meet on a world with no sea, as they are drawn (meeting, and the materials below): of one kind
 * where it is below 0 at a unit direction, of the other above, and NaN where no line is drawn. Null: nothing to go by (a
 * sea, a picture's colours, no ground).
 */
export function kindsMeet(body: Body): ((d: Vec3) => number) | null {
  const { recipe } = body.terrain;
  if (body.ocean || body.look === "terra" || body.paint?.picture) return null;
  if (recipe === "star" || recipe === "gas") return null;
  const R = body.radius;
  const aux = (d: Vec3) => sampleTerrain(body.id, d, R).aux;
  // Cinder's ice lies over the rock as far as aux says, half covered at a quarter (cinderGround.ts).
  if (recipe === "icefire") return (d) => aux(d) - 0.25;
  if (body.id === 1) return (d) => aux(d) - 0.5; // Selene fades from one to the other: no line is drawn
  return (d) => {
    const a = aux(d);
    if (a < 0.2 || a > 0.8) return NaN;
    const { wander, soft } = edgeAt(d[0] * R, d[1] * R, d[2] * R);
    // (on the rock's side of lava)
    return a + wander - 0.5 + (recipe === "lava" ? soft : 0);
  };
}

/**
 * About how far off, m, the map takes over from the tiles: where they get coarser than it (a tile's vertices lie ~1/60 of its
 * distance apart). Nearer, it blurs canyons and craters, cuts shorelines into straight pieces and disagrees with the tiles
 * about what is sea.
 */
const evenAt = (body: Body, atlas: BodyAtlas) => evenBy(body) / atlas.N;
const evenBy = (body: Body) => body.radius * EVEN;
const EVEN = (Math.PI / 2) * 60;
/** What the plants of a tile go by, as it is made. */
const plantsBy = () => {
  const { scatter, scatterLevels, flowers } = Q();
  const { rock, boulder } = stoneTiers();
  return `${scatter}|${scatterLevels}|${flowers > 0}|${rock}${boulder}`;
};
/** Of that, where it begins to. */
const MAPPED = 0.45;
/** m from where on there are no roads to be seen (roadAt). */
const ROADS_END = 45_000;
/**
 * m to a tile, from where on it has no surf (shore.ts: 4.5 km), puddles or close detail, and its roads are plain lines. More
 * than those fade by, which is how far off straight ahead: less than this toward a corner of the view.
 */
const AFAR = 8_000;
const hasRoad = (road: Float32Array) =>
  road.some((x, i) => i % OF_ROAD === 1 && x > 0);
/** No sea or beach on this tile: its lowest point well above the tides, and past where the surf runs up. */
function landAlone(hdat: Float32Array) {
  for (let i = 0; i < hdat.length; i += OF_H)
    if (hdat[i] < 2 || hdat[i + 1] < 40) return false;
  return true;
}
/** What is left of it for tiles that need not all. */
type Less = "land" | "road" | "afar";
/** What one world of plain rock has other than the next, as numbers told to the one material they share (RockGround). */
interface RockNumbers {
  /** m */
  R: Node;
  light: Node;
  dark: Node;
  rock: Node;
  /** How pale the dust round its young craters is. */
  rays: Node;
}
const RAYS = { dark: 0.3, moon: 0.42 };
const raysOf = (body: Body) => (body.look === "dark" ? RAYS.dark : RAYS.moon);
function terrainMaterial(
  body: Body,
  atlas: Pick<BodyAtlas, "ready" | "uN" | "sample">,
  picture: WorldPicture | null,
  lights: NightLights | null,
  /**
   * For home's tiles where the rest comes to nothing (QuadTerrain.lookOf), but working it out takes a third of a picture's
   * time. land: no sea, beach, road, puddle or burnt patch; road: that with a road; afar: past where any of those but the sea and roads can be seen, nor what
   * is seen close by. The same to the eye as all of it.
   */
  only: "all" | Less = "all",
  /** They are told to it, and not written into its shader. */
  told: RockNumbers | null = null,
): THREE.MeshStandardNodeMaterial {
  const R: Node = told?.R ?? body.radius;
  const inland = only === "land" || only === "road";
  const all = only === "all";
  // Physical only for its specular intensity/colour (the water glint); no clearcoat or sheen.
  const physical = inland ? null : new THREE.MeshPhysicalNodeMaterial();
  const mat = comesLater(
    groundLit(physical ?? new THREE.MeshStandardNodeMaterial()),
  );
  const hd = attribute("hdat", "vec3");
  const dir: Node = attribute("pdir", "vec3");
  const dist = positionView.z.negate();
  const even: Node = (told ? told.R.mul(EVEN) : float(evenBy(body))).div(
    atlas.uN,
  );
  const far = smoothstep(even.mul(MAPPED), even.mul(1.1), dist)
    .mul(atlas.ready)
    .toVar();
  const A: Node = Fn(() => {
    const o = vec4(0).toVar();
    If(far.greaterThan(0), () => {
      o.assign(atlas.sample(dir));
    });
    return o;
  })().toVar(); // (not read where it has no weight)
  const h: Node = mix(hd.x, A.x, far);
  const aux: Node = mix(hd.y, A.y, far);
  const steepRaw = mix(float(1).sub(dot(normalLocal, dir)), A.z, far);
  const steep = smoothstep(0.07, 0.22, steepRaw);
  /** Bare ground that an impact threw up (terrain/impacts.ts). */
  const dug: Node = hd.z.mul(far.oneMinus());
  const beach = hasBeaches(body.id);
  // Sea hidden under the near ocean (nearOcean.ts): the terrain can be drawn before the ocean, so these
  // pixels are still shaded; skip their noise.
  const under = OCEAN_HOLE.depth
    .greaterThan(0)
    .and(h.lessThan(-1))
    .and(beach ? hd.y.lessThan(-12) : bool(true))
    .and(
      positionWorld
        .distance(OCEAN_HOLE.center)
        .lessThan(OCEAN_HOLE.radius.mul(0.85)),
    );
  // Open water (fully wet, below −1 m): the land-only layers (grain, close detail) have zero weight
  // there, so skip them; the sea keeps only d1 (its colour) and its own wave/foam noise.
  // Real beaches (shore.ts): s is metres up the sand from the waterline, tide included.
  const s: Node = hd.y.sub(SHORE.tide);
  const landish = beach
    ? h.greaterThan(-1).or(s.greaterThan(-40))
    : h.greaterThan(-1);
  const fw = pixelSize();
  const P: Node = positionGeometry.add(
    uniform(new THREE.Vector3()).onObjectUpdate(({ object }, self) =>
      self.value.copy(object!.userData.wrap),
    ),
  ); // planet-fixed metres, modulo WRAP
  const d1 = Fn(() => {
    const o = float(0).toVar();
    If(under.not(), () => {
      o.assign(
        broad(dir.mul(told ? R.div(900) : body.radius / 900), fw.div(900)),
      );
    }); // ~1 km patches
    return o;
  })();
  // Noise layers are computed only where their weight is non-zero (mix() doesn't branch, so
  // otherwise every pixel paid for all of them).
  const grain24: Node = Fn(() => {
    const o = vec4(0).toVar();
    If(far.lessThan(0.999).and(landish), () => {
      o.assign(fbm3(tilted(P), 24, fw));
    }); // ~25 m grain
    return o;
  })().toVar();
  const d2 = grain24.x;
  const grain = d1
    .mul(0.22)
    .add(d2.mul(0.12).mul(float(1).sub(far)))
    .add(1);

  // Close-range detail, faded out by ~1.5 km.
  const near = smoothstep(1_500, 150, dist);
  // (all read askew to the planet's axes, see tilted)
  const fine = () => aslant(P, (q) => fbm3(q, 1.6, fw)).toVar(); // ~1.5 m
  const clump = () => aslant(P, (q) => fbm3(q, 6, fw)).toVar(); // ~6 m
  const crack = () => aslant(P, (q) => cracks(q, 4.8, fw)).toVar();
  // Snow blown by the wind (sastrugi): low drifts and ridges drawn out east to west, the pole's axis squeezed 4 times
  // (a whole number, so it still wraps), the lines wandering by `bend`. x: brightness, yzw: slope. Nothing read off snow.
  const blown = (lying: Node, bend: Node): Node =>
    Fn(() => {
      const o = vec4(1, 0, 0, 0).toVar();
      If(lying.greaterThan(0), () => {
        const p = vec3(P.x, P.y.add(bend.mul(1.5)).mul(4), P.z);
        const across = fw.mul(4); // (faded by their width across the wind)
        const drift = aslant(p, (q) => noise1(q, 12, across)).toVar();
        const ridge = aslant(p, (q) => noise1(q, 4, across)).toVar();
        const up = ridge.x.max(0).toVar(); // sharp crests, flat hollows
        const slope = drift.yzw
          .mul(1.1)
          .add(ridge.yzw.mul(up.mul(3).add(1)).mul(0.5))
          .toVar();
        o.assign(
          vec4(
            ridge.x
              .add(up.mul(up).mul(1.5))
              .mul(0.1)
              .add(drift.x.mul(0.05))
              .add(1),
            slope.x,
            slope.y.mul(4), // (the squeeze, carried into the slope)
            slope.z,
          ),
        );
      });
      return o;
    })();

  const upWorld = normalize(modelWorldMatrix.mul(vec4(dir, 0)).xyz);
  const night = nightGlow(upWorld);
  mat.aoNode = mix(
    NIGHT_FILL,
    float(1),
    smoothstep(-0.18, 0.04, dot(upWorld, SUN_DIR)),
  );
  // From orbit it is fainter, on every world: at full strength a whole night side is plainly purple.
  const nightFar = night.mul(
    mix(float(1), float(0.6), smoothstep(40e3, 140e3, dist)),
  );

  // How strong its colours are shown, point by point (vivid.ts): the sea all the way, the land by how lush it is.
  let by: Node;
  if (body.look !== "terra") {
    const moon: boolean = body.id === 1; // Selene: its own greys and light
    const pal = moon
      ? { ...paletteOf(body), light: 0x94928f, dark: 0x3b3b40 }
      : paletteOf(body);
    const light: Node = told?.light ?? color(pal.light);
    // A picture's colors, where it has one. Close by, patches finer than its points, and bare rock on the slopes.
    const shown = picture?.at(dir).toVar();
    const tone = shown || moon ? aux : meeting(body, aux, dir.mul(R), fw);
    const patches = mix(float(1.06), float(0.94), aux);
    const regolith = shown
      ? shown.mul(patches)
      : mix(light, told?.dark ?? color(pal.dark), tone);
    const rock = told?.rock ?? color(pal.rock);
    // Craterlets: a few metres across, as bowls in the bump height and slightly darker floors.
    // Open water on Glacies: nothing of this there. Lava shows from any distance.
    const air = (
      pal.glow ? float(1) : smoothstep(160_000, 60_000, dist)
    ).toVar();
    const mid = midGround(body, {
      rays: told?.rays ?? raysOf(body),
      PM: dir.mul(R),
      fw,
      h,
      aux: tone,
      steep,
      dry: air.greaterThan(0).and(body.ocean ? h.greaterThan(-1) : bool(true)),
    });
    const bare = shown
      ? steep.mul(0.6).mul(smoothstep(60_000, 4_000, dist))
      : steep.mul(0.7);
    const plain = mix(regolith, rock, bare);
    let base: Node = mix(
      plain,
      mix(plain, mid.over, shown ? mid.amount.mul(0.3) : mid.amount).mul(
        mid.tint,
      ),
      air,
    ).mul(grain);
    base = mix(base, light.mul(1.12).mul(grain), dug.mul(0.8));
    if (moon) {
      // Greys that lean a little blue or a little brown, the lavas most.
      const lean = wide(dir.mul(R).add(321), 45_000, fw).x;
      const hue = mix(
        vec3(0.94, 0.975, 1.06),
        vec3(1.07, 1.0, 0.91),
        smoothstep(-0.22, 0.22, lean),
      );
      base = base.mul(mix(vec3(1), hue, aux.mul(0.75).add(0.25)));
      dusty(mat);
    }
    // One of ours with no air: its map has the relief from afar, and its small bumps lie flat with the sun behind the eye.
    const airless =
      !body.atmosphere && !body.paint && body.terrain.seed === undefined;
    // (the shadows of real bumps are hidden behind them then; a bent normal's would show as black specks)
    const level = airless
      ? mix(
          float(1),
          float(0.25),
          smoothstep(
            0.5,
            0.95,
            dot(SUN_DIR, normalize(cameraPosition.sub(positionWorld))),
          ),
        )
      : float(1);
    // x: colour detail factor, yzw: slope of the bump height.
    const dh = Fn(() => {
      const o = vec4(1, 0, 0, 0).toVar();
      If(near.greaterThan(0), () => {
        const f = fine();
        const c = clump();
        // (on Selene's dust the bowls are worn: full depth reads as black dots under a low sun)
        const bowl = aslant(P, (q) => bowls(q, 24 / 7, 0.42, fw))
          .mul(moon ? 0.5 : 1)
          .toVar();
        o.assign(
          vec4(
            f.x.mul(0.08).add(bowl.x.mul(-0.05)).add(c.x.mul(0.05)).add(1),
            f
              .mul(0.12)
              .add(c.mul(0.25))
              .sub(bowl.mul(0.45))
              .add(crack().mul(steep.mul(dug.oneMinus())).mul(-0.15)).yzw,
          ),
        );
      });
      return o;
    })();
    // Worlds with open water (Glacies' melted face): the sea sits at h = 0, dark blue-green over the deep, with a sheen.
    const icy = body.terrain.recipe === "icefire";
    // (Cinder's ice flats: the bumps of the ground lie mostly flat under them, as water does.)
    const wet: Node = body.ocean
      ? smoothstep(0.5, -1, h)
      : icy
        ? aux.mul(2).min(1).mul(0.85)
        : float(0);
    const ground = base.mul(mix(float(1), dh.x, near));
    let land: Node = ground;
    by = body.ocean
      ? mix(float(VIVID.land), float(VIVID.sea), wet)
      : float(VIVID.land);
    const s = body.seasons;
    let drifted: Node = vec3(0); // the slope of what the wind has made of it
    if (s) {
      // What the season has laid down (sim/season.ts): the weather's round the camera, the season's by latitude farther off.
      // (a world whose seasons come of its orbit has them the same all over)
      const hemi = s.global
        ? float(1)
        : mix(
            smoothstep(LAT.swap[0], LAT.swap[1], dir.y).mul(2).sub(1),
            float(1),
            ONE_SEASON,
          );
      const felt = s.global
        ? float(1)
        : mix(float(LAT.mild), float(1), smoothstep(0, LAT.full, abs(dir.y)));
      const w = warmthOf(body.name).mul(hemi).mul(felt).mul(s.strength);
      const cover = (f: Falling | undefined, deep: Node): Node => {
        if (!f) return float(0);
        if (!f.caps) return smoothstep(LIES[0], LIES[1], deep).mul(f.deepest);
        const edge = float(1).sub(deep.max(0).mul(0.8));
        return smoothstep(0, 0.2, deep)
          .mul(
            smoothstep(
              edge.sub(0.1),
              edge.add(0.1),
              abs(dir.y).add(d1.mul(0.15)),
            ),
          )
          .mul(f.deepest); // (a ragged edge)
      };
      const lies = mix(
        SNOW,
        cover(s.falls, w.negate()).add(cover(s.dry, w)),
        smoothstep(5_000, 40_000, dist),
      );
      const fray = d2.mul(
        mix(float(0.6), float(0.15), smoothstep(300, 2_500, dist)),
      );
      const fallen = lies
        .mul(smoothstep(-0.4, 0.4, d1.mul(1.5).add(fray).add(lies.sub(0.28))))
        .mul(float(1).sub(steep.mul(0.6)));
      const cold = color(s.falls?.color ?? 0xf1f4f7);
      // (bent by the 25 m grain, which is already read)
      const wind = blown(fallen.mul(near), d2).toVar();
      drifted = wind.yzw.mul(fallen.mul(near));
      land = mix(
        land,
        mix(
          cold,
          color(s.dry?.color ?? s.falls?.color ?? 0xf1f4f7),
          smoothstep(-0.02, 0.02, w),
        ).mul(mix(float(1), wind.x, near)),
        fallen,
      );
    }
    const cinder = icy
      ? cinderGround({ land, dir, aux, fw, d1, d2, R: body.radius })
      : null;
    if (cinder) land = cinder.color;
    land = land.mul(treeShade(positionWorld)); // (on what has fallen too)
    // The ice shelves run on under the water, broken up as home's sand is.
    const bed = seabed(h, dir.mul(R), fw).toVar();
    mat.colorNode = body.ocean
      ? mix(land, waterColor(body, bed.x, d1, dir), wet)
      : land;
    mat.normalNode = bump(
      normalView,
      dh.yzw
        .mul(near.mul(level))
        .add(drifted)
        .add(mid.relief.mul(air).mul(smoothstep(150, 1_000, dist)))
        .add(normalsOf(body)?.slope(dir) ?? vec3(0))
        .add(
          airless
            ? mapRelief(atlas, dir, R, A.x, far)
            : body.paint?.normals
              ? vec3(0)
              : orbitRelief(dir, R, fw, far),
        )
        .add(tilesOf(body)?.slope(P, dir, dist, h, steep) ?? vec3(0))
        .mul(float(1).sub(wet)),
    );
    mat.roughnessNode = body.ocean
      ? mix(float(0.96), float(0.12), wet)
      : mix(float(0.96), float(0.5), wet);
    // Lava basins glow (aux is the lava amount there).
    mat.emissiveNode = pal.glow
      ? nightFar.add(
          color(pal.glow).mul(tone.mul(tone)).mul(mid.glow!.mul(2.2)),
        )
      : cinder
        ? nightFar.add(cinder.glow)
        : moon
          ? mix(vec3(luminance(nightFar)), nightFar, NIGHT_HUE).mul(0.7)
          : nightFar;
  } else {
    const wpos = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz;
    const rel = wpos.sub(SHORE.center);
    const chart = varying(
      vec2(dot(rel, SHORE.ex), dot(rel, SHORE.ez)).add(SHORE.off),
    );
    // (foam, sheet of water on the sand, wetness, surf slope), and the sea's depth from the beach out.
    const shore: Node =
      beach && all
        ? shoreAt(
            chart,
            s,
            dist,
            max(fwidth(chart).length(), 1e-3),
            under.not(),
          )
        : vec4(0);
    // From the map, the metres to the water are its continent field by how steep that lies here (as between pixels, within
    // what coasts have: the steepest are those of the launch island).
    const rise = length(vec2(dFdx(A.y), dFdy(A.y))).div(fw);
    const out = beach
      ? mix(s, A.y.div(rise.clamp(4e-6, 5e-5)).max(-2000), far).toVar()
      : s;
    const hs = beach ? shelfDepth(h, out, d1) : h;
    const PM = dir.mul(body.radius);
    const bed = seabed(
      hs,
      PM,
      fw,
      under.not(),
      beach ? out : undefined,
    ).toVar();
    const sea = overReef(waterColor(body, bed.x, d1, dir), bed.y);
    const open = beach
      ? mix(
          overSand(sea, s.negate().max(0)),
          sea,
          smoothstep(1_500, 5_000, dist),
        )
      : sea;
    const place = countryOf(dir);
    const cap = polarIce(body, dir, d1, place).toVar();
    const water = inland ? null : seaIce(open, cap, d2, PM, fw).toVar();
    // The middle distance, from where the close detail ends up to low orbit: ground cover in ragged patches (noise bent by
    // wider noise), and the same noise as relief in the lighting. Each layer goes as it shrinks below a pixel.
    const air = smoothstep(160_000, 60_000, dist).toVar();
    const onLand = h.greaterThan(0).and(air.greaterThan(0));
    const { drift, m1, m2 } = groundLayers(PM, onLand, fw, 520, 115);
    const sand = color(0xc2b280);
    const field = m1.x
      .mul(0.75)
      .add(m2.x.mul(0.5))
      .add(d1.mul(0.3))
      .add(drift.x.mul(0.75))
      .toVar();
    // What the climate makes of the land (terrain/climate.ts), its borders frayed by the noise that is there anyway.
    const clime = climateOf(body, dir, h, place);
    const T = clime.T.add(d1.mul(3)).add(drift.x.mul(3)).toVar();
    const arid = clamp(
      clime.dry.add(
        d1
          .mul(0.35)
          .add(m1.x.mul(0.3))
          .mul(clime.dry.mul(clime.dry.oneMinus()).mul(4)),
      ),
      0,
      1,
    ).toVar();
    const tundra = smoothstep(CLIMATE.tundra[1], CLIMATE.tundra[0], T)
      .oneMinus()
      .toVar();
    const lush = smoothstep(9, 24, h)
      .mul(arid.mul(-0.9).add(1))
      .mul(tundra.oneMinus())
      .mul(float(1).sub(smoothstep(700, 1300, h)))
      .mul(float(1).sub(smoothstep(0.08, 0.2, steepRaw)));
    const grown = smoothstep(0.02, 0.2, field.add(d2.mul(0.08)))
      .mul(lush)
      .mul(smoothstep(200, 420, PM.distance(CLEARING)))
      .toVar();
    // Where the trees end (scatterMesh.ts) their tops are painted on the ground, and bushes on open land, out of the 25 m
    // grain that is read anyway: its hollows are the gaps between them, and the woods end from clump to clump.
    const painted = smoothstep(700, 1_400, dist).toVar();
    const woods = mix(
      grown,
      smoothstep(0.35, 0.6, grown.add(d2.mul(0.7))),
      painted,
    ).toVar();
    const tops = smoothstep(-0.3, 0.15, d2)
      .sub(0.62)
      .mul(0.75)
      .mul(painted)
      .mul(smoothstep(12, 4, fw))
      .toVar();
    const scrub = smoothstep(0.2, 0.34, d2.add(m2.x.mul(0.25)))
      .mul(woods.oneMinus())
      .mul(steep.oneMinus())
      .mul(smoothstep(3, 6, h))
      .mul(painted)
      .toVar();
    const cover = mix(
      openLand(drift, m1, m2, d2, steepRaw),
      mix(
        color(0x203a1b),
        color(0x37532a),
        smoothstep(-0.5, 0.6, d2.add(m2.x.mul(0.4))),
      ),
      woods,
    );
    // The season by latitude (sim/season.ts), the same there as here: how cold it is, and how dried out the grass.
    const hemi = mix(
      smoothstep(LAT.swap[0], LAT.swap[1], dir.y).mul(2).sub(1),
      float(1),
      ONE_SEASON,
    );
    const felt = mix(
      float(LAT.mild),
      float(1),
      smoothstep(0, LAT.full, abs(dir.y)),
    );
    const seasons = body.seasons;
    const falls = seasons?.falls;
    const strength = seasons?.strength ?? 0;
    const chill = warmthOf(body.name).negate().mul(hemi);
    const cold = chill.mul(felt).mul(strength);
    const wilt = seasons
      ? smoothstep(WILTS[0], WILTS[1], chill).mul(felt.mul(strength).sqrt())
      : float(0);
    const green = mix(
      mix(color(0x3e6b2b), color(0x2c4f22), smoothstep(-0.2, 0.3, d1)),
      cover,
      air.mul(mix(float(0.35), float(1), smoothstep(150, 1_400, dist))),
    );
    // The tropics: deep green where it is wet; the north: duller and bluer.
    const jungle = smoothstep(CLIMATE.hot[0], CLIMATE.hot[1], T).mul(
      smoothstep(-0.5, 0.5, place.wet).mul(0.6).add(0.1),
    );
    const living = mix(
      green.mul(
        mix(
          vec3(0.8, 0.84, 0.95),
          vec3(1),
          smoothstep(CLIMATE.north[1], CLIMATE.north[0], T),
        ),
      ),
      mix(color(0x2f6a1f), color(0x1c4a18), smoothstep(-0.4, 0.4, field)),
      jungle,
    ).toVar();
    // Dry country: straw-coloured, then sand and red earth. Tundra: moss and lichen between grey stones.
    const shades = d1.mul(0.3).add(m2.x.mul(0.2)).add(1);
    const barren = dryLand(drift, arid).mul(shades);
    const grass = mix(
      mix(
        mix(living, barren, smoothstep(0, 0.5, arid)),
        mix(
          color(0x77704e),
          color(0x6f7068),
          smoothstep(-0.2, 0.4, d1.add(m1.x)),
        ).mul(shades),
        tundra,
      ),
      color(STRAW).mul(d1.mul(0.25).add(0.8)),
      wilt.mul(0.85),
    );
    const dry = color(0x7d6d4b);
    const rock = color(0x6b625a);
    const snowLine = float(3300).add(d1.mul(500)).sub(abs(dir.y).mul(2600));
    // Scrub comes down to the beach in tongues, and sand blows up between them.
    const mSand = float(1).sub(
      smoothstep(
        6,
        15,
        h.add(
          m2.x
            .mul(9)
            .add(m1.x.mul(8))
            .add(d2.mul(8))
            .mul(smoothstep(2, 7, h)),
        ),
      ),
    );
    const mDry = smoothstep(700, 1800, h);
    const mRock = smoothstep(1900, 2800, h).max(steep);
    // Snow lies in patches, thin on sand and on steep ground: the weather's round the camera (snowfall.ts), and farther off
    // the season's by latitude (sim/season.ts), so that from orbit winter is white and the other half of the world isn't.
    // The wide noise makes the drifts and the bare stretches; the fine one only frays their edges, less and less with distance.
    const fray = d2.mul(
      mix(float(0.6), float(0.15), smoothstep(300, 2_500, dist)),
    );
    // (SNOW is the camera's world's: a world with nothing falling shows none of it from far off.)
    const lies = mix(
      SNOW,
      falls ? smoothstep(LIES[0], LIES[1], cold).mul(falls.deepest) : float(0),
      smoothstep(5_000, 40_000, dist),
    );
    // With a mod's lights strung over it (snowLights.ts), what lies from far off lies whole: no bare patches.
    const lit = SNOW_LIGHTS.mul(smoothstep(5_000, 40_000, dist));
    const fallen = lies
      .mul(
        mix(
          smoothstep(-0.4, 0.4, d1.mul(1.5).add(fray).add(lies.sub(0.28))),
          smoothstep(0.05, 0.25, lies),
          lit,
        ),
      )
      .mul(float(1).sub(mSand.mul(0.6)));
    const peaks = smoothstep(snowLine, snowLine.add(150), h);
    const holds = float(1).sub(steep.mul(0.6));
    const mSnow = peaks.max(fallen).mul(holds);
    let land: Node = mix(
      mix(grass.mul(tops.mul(woods).add(1)), sand, mSand),
      color(0x3d4522),
      scrub.mul(0.6),
    );
    land = mix(land, dry, mDry);
    land = mix(
      land,
      rock.mul(m2.x.mul(0.3).add(m1.x.mul(0.2)).mul(air).add(1)),
      mRock,
    );
    // Earth out of a hole: darker and damper from deep down, and lying in clods.
    land = mix(
      land,
      mix(color(0x73593c), color(0x57432e), smoothstep(0.55, 1, dug)).mul(
        d2.mul(0.35).add(m2.x.mul(0.25)).add(1),
      ),
      smoothstep(
        0.1,
        0.5,
        dug.add(d2.mul(0.2).mul(dug.mul(dug.oneMinus()).mul(4))),
      ),
    );
    land = mix(land, color(0xf1f4f7), peaks.mul(holds));
    land = mix(land, color(falls?.color ?? 0xf1f4f7), fallen.mul(holds));
    land = mix(land, color(0xeef3f8), cap); // polar ice
    // The lights, from 3 km off, on snow: not worked out where there is none, or at sea.
    const strung: Node = Fn(() => {
      const o = vec4(0).toVar();
      const some = SNOW_LIGHTS.greaterThan(0)
        .and(dist.greaterThan(3_000))
        .and(mSnow.greaterThan(0.3))
        .and(landish);
      If(some, () => {
        o.assign(snowLights(dir.mul(body.radius), fw));
      });
      return o;
    })().toVar();
    const hung = strung.w
      .mul(1.8)
      .min(1)
      .mul(smoothstep(0.3, 0.6, mSnow))
      .mul(smoothstep(3_000, 8_000, dist))
      .toVar();
    land = mix(land, strung.xyz, hung);
    const way =
      body.id === 0 && only !== "land"
        ? roadAt(PM, fw, dist, only === "afar")
        : null;
    if (way)
      land = mix(
        land,
        way.color,
        way.on.mul(mSnow.mul(mix(float(0.75), float(0.3), way.big)).oneMinus()), // (a highway is cleared)
      );
    // Close detail per surface: grass clumps and blades of colour, rock tone and cracks,
    // sand ripples, soft snow.
    const dh: Node =
      only === "afar"
        ? vec4(1, 0, 0, 0)
        : Fn(() => {
            const o = vec4(1, 0, 0, 0).toVar();
            If(near.greaterThan(0).and(landish), () => {
              const fine_ = fine();
              const clump_ = clump();
              const crack_ = vec4(0).toVar();
              const ripple = vec4(0).toVar();
              If(mRock.greaterThan(0).and(dug.lessThan(0.9)), () => {
                crack_.assign(crack().mul(dug.oneMinus()));
              });
              If(mSand.greaterThan(0), () => {
                const warped = P.add(vec3(clump_.x.mul(2.7), 0, 0));
                ripple.assign(aslant(warped, (q) => noise1(q, 24 / 27, fw)));
              });
              const wind = blown(mSnow, clump_.x).toVar();
              const grassD = clump_.x.mul(0.18).add(fine_.x.mul(0.14)).add(1);
              const rockD = fine_.x.mul(0.16).add(crack_.x.mul(-0.35)).add(1);
              const sandD = ripple.x.mul(0.06).add(fine_.x.mul(0.05)).add(1);
              let detail: Node = mix(grassD, sandD, mSand);
              detail = mix(detail, rockD, mRock);
              detail = mix(detail, fine_.x.mul(0.03).add(wind.x), mSnow);
              let H: Node = mix(
                clump_.mul(0.12).add(fine_.mul(0.06)),
                ripple.mul(0.04),
                mSand,
              );
              H = mix(
                H,
                fine_.mul(0.35).add(clump_.mul(0.5)).sub(crack_.mul(0.12)),
                mRock,
              );
              H = mix(H, clump_.mul(0.08).add(vec4(0, wind.yzw)), mSnow);
              o.assign(vec4(detail, H.yzw));
            });
            return o;
          })();
    const detail = way ? mix(dh.x, float(1), way.on.mul(0.75)) : dh.x;
    // 1 below sea level. Off a beach by distance to the waterline, which is smooth where h drops off a step.
    // The map's heights drop 30 m at the coast, which blurs the line inland; its continent field (A.y) crosses 0 there smoothly.
    const wet: Node = inland
      ? float(0)
      : beach
        ? mix(smoothstep(0.3, -0.3, s), smoothstep(0.003, -0.003, A.y), far)
        : smoothstep(0.5, -1, h);
    // Rain close by (puddles.ts): metres east and north along the ground.
    const east = normalize(vec3(dir.z, 0, dir.x.negate()));
    const along = vec2(dot(P, east), dot(P, cross(dir, east))).toVar();
    const rained = !all
      ? vec3(0)
      : wetAt(
          along,
          smoothstep(0.03, 0.01, steepRaw)
            .mul(float(1).sub(mSnow))
            .mul(float(1).sub(mSand))
            .mul(float(1).sub(wet)),
        );
    const film = shore.y.mul(float(1).sub(wet));
    const smoothed = film.max(rained.y);
    const damp = shore.z.mul(float(1).sub(wet));
    // Cities seen from afar: grey built-up patches by day (near up, render/cities.ts draws the real ones; their lights: nightLights.ts).
    const farCity = smoothstep(9_000, 30_000, dist);
    const cityMask: Node = Fn(() => {
      const sum = float(0).toVar();
      if (body.id === 0) {
        If(farCity.greaterThan(0), () => {
          for (const c of cities()) {
            const reach = c.r / body.radius;
            const cd = dot(dir, vec3(c.dir[0], c.dir[1], c.dir[2]));
            sum.addAssign(
              pow(
                smoothstep(
                  float(Math.cos(reach * 1.6)),
                  float(Math.cos(reach * 0.15)),
                  cd,
                ),
                c.major ? 1.2 : 1.6,
              ),
            );
          }
        });
      }
      return sum;
    })()
      .min(1)
      .mul(float(1).sub(wet))
      .toVar();
    // The small towns by day.
    const town = lights
      ? Fn(() => {
          const o = float(0).toVar();
          If(farCity.greaterThan(0), () => {
            o.assign(
              lights.town(dir, fw).mul(0.8).mul(unlessDrawn(dir, body.radius)),
            );
          });
          return o;
        })().toVar()
      : float(0);
    const patch = Fn(() => {
      const o = float(0).toVar();
      If(farCity.greaterThan(0).and(cityMask.greaterThan(0)), () => {
        o.assign(
          step(
            float(0.3),
            mx_noise_float(dir.mul(body.radius / 180))
              .add(mx_noise_float(dir.mul(body.radius / 55)).mul(0.5))
              .add(0.5),
          ),
        );
      });
      return o;
    })();
    const sunDotC = dot(upWorld, SUN_DIR);
    const dark = smoothstep(0.02, -0.12, sunDotC).toVar();
    const orbitLight = lights
      ? lights.at(dir, body.radius, dist, fw, dark).mul(float(1).sub(wet))
      : vec3(0);
    const wl = inland
      ? null
      : waterLook(
          body,
          h,
          dir,
          dist,
          wet.greaterThan(0).and(under.not()),
          undefined,
          // Beyond the waves' range only a pale fringe.
          beach
            ? max(
                shore.x,
                smoothstep(-45, -2, s)
                  .mul(0.22)
                  .mul(smoothstep(2_500, 5_000, dist))
                  .mul(float(1).sub(far)),
              )
            : undefined,
        );
    // How rough the sea is where its waves are too small to see. (Puddles and wet sand stay smooth.)
    const ruffled = openSea(d1)
      .mul(wet)
      .mul(smoothstep(60, 600, dist))
      .toVar();
    const howLush = greenery(
      smoothstep(-0.5, 0.7, d1.add(m2.x.mul(0.5)).add(drift.x.mul(0.3))),
    );
    by = wl ? mix(howLush, float(VIVID.sea), wet) : howLush;
    const ashore = mix(
      mix(
        land,
        color(0x62656a),
        cityMask.max(town).mul(patch.mul(0.35).add(0.5)).mul(farCity),
      )
        .mul(grain)
        .mul(mix(float(1), detail, near.mul(float(1).sub(smoothed))))
        .mul(mix(float(1), float(0.52), damp))
        .mul(rained.x.mul(-0.25).add(1))
        .mul(rained.y.mul(-0.45).add(1))
        .mul(treeShade(positionWorld))
        .mul(
          !all
            ? vec3(1)
            : mix(vec3(1), vec3(0.2, 0.15, 0.13), charred(positionWorld)),
        ),
      color(0xf2f6f8),
      beach ? shore.x.mul(float(1).sub(wet)) : float(0),
    );
    mat.colorNode = (
      wl
        ? mix(
            ashore,
            mix(water, color(0xf2f6f8), wl.foam.mul(float(1).sub(cap))),
            wet,
          )
        : ashore
    ).mul(
      // From orbit the ground is darker at night than its lights.
      lights
        ? mix(float(1), float(0.35), smoothstep(40e3, 140e3, dist).mul(dark))
        : float(1),
    );
    // Relief too fine for the tiles out there, m high: rolling ground, crags where it's rocky, the tops of the woods.
    const soft = float(1)
      .sub(mSand.mul(0.85))
      .mul(float(1).sub(mSnow.mul(0.5)));
    const relief = m1.yzw
      .mul(mix(float(16), float(34), mRock))
      .add(m2.yzw.mul(mix(float(5), float(13), mRock)))
      .add(
        grain24.yzw.mul(
          woods.mul(painted.mul(3).add(3)).add(mRock.mul(2.5)).add(0.5),
        ),
      )
      .mul(soft)
      .mul(air)
      .mul(smoothstep(250, 1_800, dist));
    const landN = bump(
      normalView,
      dh.yzw
        .mul(near.mul(float(1).sub(damp.mul(0.5))).mul(float(1).sub(smoothed)))
        .add(relief)
        .add(orbitRelief(dir, body.radius, fw, far).mul(float(1).sub(wet))),
    );
    // (Ice has no waves and no sky in it, as foam has not.)
    const matt = (wl ? max(wl.foam, cap) : cap).toVar();
    mat.normalNode = wl
      ? normalize(
          mix(landN, normalView.add(wl.wave.mul(float(1).sub(matt))), wet),
        )
      : landN;
    // Fallen snow close by glitters: here and there a crystal faces you, a different one with every step.
    const glint = Fn(() => {
      const o = float(0).toVar();
      If(dist.lessThan(22).and(fallen.greaterThan(0.3)), () => {
        const r = dot(P.mul(55).floor(), vec3(12.9898, 78.233, 37.719))
          .sin()
          .mul(43758.5453)
          .fract()
          .toVar();
        const v = positionViewDirection;
        o.assign(
          step(0.9, r)
            .mul(
              smoothstep(
                0.85,
                1,
                r.mul(900).add(v.x.mul(60)).add(v.y.mul(47)).sin(),
              ),
            )
            .mul(fallen)
            .mul(smoothstep(22, 5, dist))
            .mul(smoothstep(0, 0.25, dot(normalWorld, SUN_DIR))),
        );
      });
      return o;
    })();
    mat.emissiveNode = vec3(glint.mul(0.9))
      .add(all ? rainLight(along, rained) : vec3(0))
      .add(
        wl
          ? waterSkyLight(
              normalView,
              { ...wl, foam: matt },
              !!body.atmosphere,
              ruffled,
            )
              .mul(wet.max(film).max(damp.mul(0.35)))
              .add(
                livingLight(
                  body,
                  wl,
                  wl.foam.mul(float(1).sub(cap)),
                  hs,
                  d1,
                  mat.normalNode,
                  chart,
                  dist,
                ).mul(beach ? wet.max(shore.x) : wet),
              )
          : vec3(0),
      )
      .add(lights ? nightFar : night)
      .add(orbitLight)
      .add(
        way
          ? land
              .mul(vec3(1, 0.72, 0.4))
              .mul(way.lamps.mul(lampsLit()).mul(1.6))
              .mul(float(1).sub(wet))
          : vec3(0),
      )
      .add(
        strung.xyz
          .mul(hung.mul(float(1).sub(wet)))
          .mul(mix(float(0.3), float(2), dark)),
      );
    const dryRough = mix(float(0.93), float(0.6), mSnow);
    mat.roughnessNode = inland
      ? dryRough
      : mix(
          mix(dryRough, float(0.45), damp),
          waterRoughness(matt, ruffled),
          wet.max(smoothed),
        );
    if (physical) {
      physical.specularIntensityNode = mix(float(1), waterSpec(body.sea), wet);
      physical.specularColorNode = mix(vec3(1), glintColor(ruffled), wet);
    }
  }
  if (body.ocean) {
    // Under the near ocean (nearOcean.ts) the sea here sinks a few metres, so the displaced FFT
    // surface covers it without z-fighting; the sink fades out just past the near ocean's edge.
    // Off a beach it follows the sand down, so the waves wash over a real slope.
    const at = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz;
    const sink = OCEAN_HOLE.depth
      .mul(smoothstep(0, -1, hd.x))
      .min(beach ? hd.y.negate().max(0).mul(BED) : float(1e3))
      .mul(
        float(1).sub(
          smoothstep(
            OCEAN_HOLE.radius.mul(0.85),
            OCEAN_HOLE.radius.mul(1.02),
            at.sub(OCEAN_HOLE.center).length(),
          ),
        ),
      );
    mat.positionNode = positionLocal.sub(dir.mul(sink));
  }
  mat.metalnessNode = float(0);
  // Where the world's rings keep the sun off its ground.
  const rings = ringShade(body);
  if (rings && mat.colorNode) {
    mat.colorNode = mat.colorNode.mul(rings.light);
    mat.userData.ringCentre = rings.centre;
  }
  return strongly(mat, by);
}

// ---- Chunk build workers ----------------------------------------------------------------
interface Job {
  req: ChunkRequest;
  cb: (r: ChunkResult) => void;
  prio: () => number;
  alive: () => boolean;
  /** Its worker stopped at it once already. */
  failed?: boolean;
}
interface Builder {
  w: Worker;
  bring: (body: number) => void;
  job: Job | null;
  /** It has built something: it was loaded. */
  works: boolean;
  rest: number;
}
/** ms: for so long after the ground was last near, or a builder last had work, it is kept. */
const REST = 30_000;
/** How many build at once: the page and the sim have a core each, and every builder has a copy of the terrain's code and tables, so a phone or a headset has two. */
const mostBuilders = () =>
  Math.max(
    1,
    Math.min(
      LIGHT || settings.preset === "low" ? 2 : 4,
      (navigator.hardwareConcurrency || 4) - 2,
    ),
  );
class Builders {
  /** Those there are. The first of them get the work, so that the last can go. */
  private all: Builder[] = [];
  private queue: Job[] = [];
  private nearAt = -Infinity;
  /** One has stopped: no other is made before this. */
  private wait = 0;
  private get isNear() {
    return performance.now() - this.nearAt < REST;
  }
  /** Called at each look at the ground from near by: they are all there before much is asked of them, one more a look. */
  near() {
    this.nearAt = performance.now();
    if (this.all.length < mostBuilders()) this.hire();
  }
  private hire() {
    if (performance.now() < this.wait) return null;
    const w = new Worker(
      new URL("../terrain/chunkWorker.ts", import.meta.url),
      { type: "module", name: groundName() },
    );
    const b: Builder = {
      w,
      bring: pictureFor(w),
      job: null,
      works: false,
      rest: 0,
    };
    w.onmessage = (ev: MessageEvent<ChunkResult>) => {
      const { job } = b;
      groundPieces.came++;
      b.works = true;
      b.job = null;
      this.idle(b);
      job?.cb(ev.data);
      this.pump();
    };
    w.onerror = () => {
      const { job } = b;
      this.end(b);
      this.wait = performance.now() + 2_000;
      setTimeout(() => this.pump(), 2_100); // (the ground asks for nothing while the camera rests)
      // What it was at goes to another, once. (Never loaded, no connection perhaps: it wasn't the tile's fault.)
      if (job && !job.failed) this.queue.push({ ...job, failed: b.works });
    };
    this.all.push(b);
    this.idle(b);
    return b;
  }
  private idle(b: Builder) {
    clearTimeout(b.rest);
    b.rest = window.setTimeout(() => {
      if (this.isNear && this.all.indexOf(b) < mostBuilders()) this.idle(b);
      else this.end(b);
    }, REST);
  }
  private end(b: Builder) {
    clearTimeout(b.rest);
    b.w.terminate();
    this.all = this.all.filter((x) => x !== b);
  }
  /** Nothing queued or building closer than d m (priority = level·1e9 + distance to the camera). */
  idleWithin(d: number) {
    const near = (j: Job) => j.prio() % 1e9 < d;
    return (
      !this.queue.some((q) => q.alive() && near(q)) &&
      !this.all.some((b) => b.job && near(b.job))
    );
  }
  request(job: Job) {
    this.queue.push(job);
  }
  pump() {
    this.queue = this.queue.filter((q) => q.alive());
    if (!this.queue.length) return;
    this.queue.sort((a, b) => a.prio() - b.prio());
    // (From orbit a few coarse tiles are wanted now and then: one builder does those.)
    const some = this.isNear
      ? mostBuilders()
      : Math.min(mostBuilders(), Math.ceil(this.queue.length / 8));
    for (let i = 0; i < some && this.queue.length; i++) {
      const b = this.all[i] ?? this.hire();
      if (!b) return;
      if (b.job) continue;
      clearTimeout(b.rest);
      b.job = this.queue.shift()!;
      b.bring(b.job.req.body);
      b.w.postMessage(b.job.req);
    }
  }
}
const BUILDERS = new Builders();
let nextId = 1;
/** Alien flora to show on Tellus (?flora=mushroom,spire,plume or ?flora=all), for look-dev before those worlds exist. */
const FLORA_PREVIEW = (() => {
  const f = new URLSearchParams(location.search).get("flora");
  return f === "all"
    ? [
        "mushroom",
        "spire",
        "plume",
        "icespike",
        "icetower",
        "crystal",
        "crystaltree",
        "geyser",
        "cactus",
      ]
    : f
      ? f.split(",")
      : undefined;
})();

/** The plant species a body's rules use (plus the ?flora= preview kinds on Tellus): only these get meshes and pools. */
const floraOf = (id: number): Set<string> => {
  const s = new Set<string>();
  for (const r of RULES) {
    if (
      r.body === id &&
      PLANTS.has(r.kind) &&
      (!r.preview || FLORA_PREVIEW?.includes(r.kind))
    )
      s.add(r.kind);
  }
  return s;
};

/** Trunk radius of what grows, as a share of its size (render/flora.ts). */
const TRUNK: Record<string, number> = {
  tree: 0.045,
  pine: 0.035,
  mushroom: 0.07,
  spire: 0.12,
  plume: 0.04,
  icespike: 0.07,
  icetower: 0.22,
  crystal: 0.13,
  crystaltree: 0.055,
  cactus: 0.075,
  lamp: 0.013,
  pole: 0.018,
  lampPole: 0.018,
};
/** The post of a tile with that growing on it. */
function grown(post: Post, geo: THREE.BufferGeometry, places: Float32Array) {
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const { center, radius } = geo.boundingSphere!;
  let most = 0;
  for (let i = 0; i < places.length; i += 16)
    for (const c of [i, i + 4, i + 8])
      most = Math.max(
        most,
        places[c] ** 2 + places[c + 1] ** 2 + places[c + 2] ** 2,
      );
  const out = Math.sqrt(most) * (center.length() + radius);
  return { ...post, r: post.r + out, top: post.top + out };
}
/**
 * A tile splits when the eye is nearer than this × its size: farther off on a finer picture, nearer on a coarser one
 * (tiles go by the square of it, so only so far). In steps, so it holds still. With grass never under 1.2: a finest tile
 * of 61 m is there to 2 × 1.2 − √2 of that, 60 m, and the grass reaches 50.
 */
const splitAt = () =>
  Math.max(
    Q().grassRange ? 1.2 : 0,
    (Q().terrainSplit *
      Math.round(Math.min(1.25, Math.max(0.8, Math.sqrt(finer()))) * 20)) /
      20,
  );
/**
 * The coarsest tiles each stone is planted on: how far off it is drawn goes by them (reachStones). The pools hold them
 * only from tiles within that.
 */
const stoneTiers = () => {
  const { terrainSplit } = Q();
  return {
    pebble: 0,
    rock: 2,
    boulder: terrainSplit < 1.5 ? 3 : 2,
  };
};
/** The farthest any ground scatter is drawn, m. */
const SCATTER_REACH = Math.max(...Object.values(SCATTER_RANGE));
/** m over another world from which its plants are made ready, and over any the builders of its ground: some seconds before the first can be seen. */
const SOW_AT = 60_000;

/** A single plant's place. */
const ONE = new THREE.InstancedBufferAttribute(
  new Float32Array(new THREE.Matrix4().elements),
  16,
);

const ORIGIN: Vec3 = [0, 0, 0];
/** (scratch) */
const SPOT: Vec3 = [0, 0, 0];

// ---- Quadtree ---------------------------------------------------------------------------------
interface QNode {
  face: number;
  level: number;
  ix: number;
  iy: number;
  dir: Vec3; // centre direction
  mid: Vec3; // its centre on the ground (planet-fixed): the detail goes by the distance to it
  size: number; // edge length, m
  kids: QNode[] | null;
  mesh: THREE.Mesh | null;
  center: Vec3 | null;
  pending: boolean;
  /** How many times it was asked for: only the last counts. */ asked: number;
  dead: boolean;
  dist: number; // how far the camera was at the last walk
  up: QNode | null; // the tile it is a quarter of
  inland: boolean;
  road: boolean;
  /** How plainly its grid is drawn, and what each step of that loses (worked out when it is first drawn). */
  plain: number;
  losses: Losses | null;
  /** GPU scatter: the tile's instances (kept on the CPU), uploaded only while the tile is drawn. */
  scatter: Scattered[] | null;
  /** The pictures of trees on it (farWoods.ts). */
  woods: Float32Array | null;
  /** The last list of drawn tiles it was in (QuadTerrain.list). */
  seen: number;
  /** Which of the plainer materials show all there is on it: LAND, AFAR. */
  fits: number;
  /** Of the finest, once grass has been near: what the grass takes of it. */
  lawn: Lawn | null;
  gpu: {
    slot: number;
    parts: Record<
      string,
      { pool: ScatterPool; r: { start: number; n: number }; was: string }
    >;
  } | null;
}

/** A tile for the close-up grass, with its ball: the middle (planet-fixed), the radius, and how far off the camera is. */
interface Lawn extends GrassTile {
  center: Vec3;
  mid: Vec3;
  r: number;
  d: number;
}
function lawnOf(n: QNode): Lawn {
  const { attributes, boundingSphere } = n.mesh!.geometry;
  const arr = (k: string) =>
    (attributes[k] as THREE.BufferAttribute).array as Float32Array;
  const [x, y, z] = n.center!;
  const { center: c, radius: r } = boundingSphere!;
  return {
    key: `${n.face}/${n.ix}/${n.iy}/${n.mesh!.id}`, // (one built again is another)
    ix: n.ix,
    iy: n.iy,
    face: n.face,
    position: arr("position"),
    hdat: arr("hdat"),
    road: arr("road"),
    normal: arr("normal"),
    pdir: arr("pdir"),
    pos: [0, 0, 0],
    center: [x, y, z],
    mid: [x + c.x, y + c.y, z + c.z],
    r,
    d: 0,
  };
}
const nearestFirst = (a: Lawn, b: Lawn) => a.d - b.d;
const LAND = 1;
const AFAR_OFF = 2;
/** How plainly a tile d m off may be drawn that is drawn so plainly now. own: with its own colors and shores, not the map's. */
function plainest(
  l: Losses,
  now: number,
  d: number,
  own: boolean,
  ground: number,
) {
  if (own && l.shore) return 0;
  for (let i = l.steps.length; i > 0; i--) {
    const { off, light, color } = l.steps[i - 1];
    const most = ground * (now >= i ? 1 : 0.8); // (not to and fro at the edge)
    if (
      off / d < most * dotAngle() &&
      Math.max(light, own ? color : 0) < 0.07 * most
    )
      return i;
  }
  return 0;
}
/** (Math.hypot makes garbage, and this is asked of every tile.) */
function apart(a: Vec3, b: Vec3) {
  const x = a[0] - b[0];
  const y = a[1] - b[1];
  const z = a[2] - b[2];
  return Math.sqrt(x * x + y * y + z * z);
}

/** ms between two looks at which tiles to draw and with what, while the camera moves little. */
const EVERY = 100;
/** It is looked at at once when the camera has moved this far, m, or this share of its height over the highest ground. */
const SLACK = 20;
const SLACK_UP = 0.01;
/** ms from a change of the drawn tiles till they are all joined again: what has to stay the same first, and some frames. */
const WIDENS = 2500;
/** m: moved less than this, it stands still. */
const STILL = 0.01;

/** A speck of ground made as the tiles are, of nothing to be seen. */
function speckOf(mat: THREE.Material) {
  const g = new THREE.BufferGeometry();
  for (const [name, size] of [
    ["position", 3],
    ["normal", 3],
    ["pdir", 3],
    ["hdat", OF_H],
    ["road", OF_ROAD],
  ] as const)
    g.setAttribute(
      name,
      new THREE.BufferAttribute(new Float32Array(3 * size), size),
    );
  g.setIndex([0, 1, 2]);
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  m.userData.wrap = new THREE.Vector3();
  return m;
}

/** It has nothing to its ground that another such world has not: no air, sea or seasons, nor pictures of a mod's. */
const isPlainRock = (b: Body) =>
  (b.look === "moon" || b.look === "dark") &&
  b.id !== 1 && // (Selene has greys and dust of its own)
  b.terrain.recipe !== "icefire" &&
  b.terrain.seed === undefined &&
  !(b.ocean || b.atmosphere || b.seasons || b.paint || b.rings?.length);
/**
 * The ground of the worlds of plain rock: one material, told the numbers and the map of the world it is at, and handed on to
 * the next. So its shader is there for all of them once it is for one. There are as many as there were ever such worlds with
 * their ground at once.
 */
class RockGround {
  private static readonly all: RockGround[] = [];
  static at(body: Body) {
    let g = this.all.find((x) => !x.taken);
    if (!g) this.all.push((g = new RockGround(body)));
    g.taken = true;
    const { R, light, dark, rock, rays } = g.told;
    const pal = paletteOf(body);
    R.value = body.radius;
    light.value.setHex(pal.light);
    dark.value.setHex(pal.dark);
    rock.value.setHex(pal.rock);
    rays.value = raysOf(body);
    return g;
  }
  private taken = false;
  readonly atlas = new AtlasSlot();
  private readonly told: RockNumbers = {
    R: uniform(1),
    light: uniform(new THREE.Color()),
    dark: uniform(new THREE.Color()),
    rock: uniform(new THREE.Color()),
    rays: uniform(0),
  };
  readonly mat: THREE.MeshStandardNodeMaterial;
  /** three.js forgets a shader's text with the last thing drawn with it: this one stays. */
  readonly speck: THREE.Mesh;
  private constructor(like: Body) {
    const { atlas, told } = this;
    this.mat = terrainMaterial(like, atlas, null, null, "all", told);
    this.speck = speckOf(this.mat);
    this.speck.frustumCulled = false;
  }
  free() {
    this.taken = false;
    this.speck.removeFromParent();
  }
}

/** One of the things on a world's ground: what draws it, and what works out where it is. run: or how it is drawn, if elsewhere. */
interface Kind {
  meshes: THREE.Object3D[];
  kernels?: object[];
  run?: () => void;
}

/**
 * Cube-sphere quadtree terrain for one body. Chunks split near the camera and
 * merge away from it; each chunk's vertices are relative to its own centre. The
 * chunks lie still in a group in the planet-fixed frame, and only that is placed
 * each frame (floating origin; three.js multiplies matrices in doubles).
 *
 * Which are drawn, and with what, is looked at when that can have changed (due()), not each frame.
 */
export class QuadTerrain {
  readonly group = new THREE.Group();
  /** The drawn tiles, and those joined: planet-fixed. */
  private readonly tiles = new THREE.Group();
  /** The world as it is in there: without its lean. */
  private readonly upright: Body;
  private readonly roots: QNode[];
  private readonly mat: THREE.MeshStandardNodeMaterial;
  /** Whose that is, if it isn't its own. */
  private readonly rock: RockGround | null;
  /** For tiles that need not all of it, on home and with WebGPU: a headset has more to lose by drawing more things than to win. */
  private less: Record<Less, THREE.MeshStandardNodeMaterial> | null = null;
  private readonly maxLevel: number;
  private drawn: QNode[] = [];
  private ready: { n: QNode; r: ChunkResult }[] = [];

  readonly atlas: BodyAtlas;
  private readonly picture: WorldPicture | null = null;
  /** Tellus's lights from orbit. */
  private readonly lights: NightLights | null = null;
  private readonly kits: Record<string, ScatterKit> = {};
  /** GPU-culled scatter (WebGPU); null on the WebGL2 fallback, which keeps per-tile instancing. */
  private readonly gpu: ScatterGPU | null = null;
  /** Tellus's pools are made at load; other worlds' when their first plants or rocks are drawn (~24 MB a world). */
  private pools: Record<string, ScatterPool> | null = null;
  private far: FarWoods | null = null;
  /** From where things are drawn back to the planet-fixed frame: its middle there, and its turn. */
  private readonly uMiddle = uniform(new THREE.Vector3());
  private readonly uBack = uniform(new THREE.Matrix3());
  private readonly reach = {
    pebble: uniform(0),
    rock: uniform(0),
    boulder: uniform(0),
  };
  /** Which list of drawn tiles this is, and which one the pools were last filled for. */
  private list = 0;
  private housed = -1;
  /** One has come within SOW_AT of its ground. */
  private near = false;
  private grass: Grass | AlienFlowers | null = null;
  private readonly join: GroundJoin;
  private steam: Steam | null = null;
  private shadows: TreeShadows | null = null;
  private lastPlace = 0;
  private disposed = false;

  constructor(
    private body: Body,
    private readonly renderer?: THREE.WebGPURenderer,
  ) {
    this.rock = isPlainRock(body) ? RockGround.at(body) : null;
    this.atlas = new BodyAtlas(
      body,
      this.mapped(Q().atlasRes),
      this.rock?.atlas,
    );
    this.atlas.bake().catch((e) => console.warn("Planet data map failed", e));
    if (body.paint?.picture)
      this.picture = new WorldPicture(body, Q().atlasRes * 4);
    normalsOf(body); // (its normal maps start loading)
    tilesOf(body);
    if (body.id === 0) this.lights = new NightLights();
    this.mat =
      this.rock?.mat ??
      terrainMaterial(body, this.atlas, this.picture, this.lights);
    if (this.rock) this.tiles.add(this.rock.speck);
    this.join = new GroundJoin(
      (tiles) => this.lookOf(tiles as QNode[]),
      () => !this.less,
    );
    this.upright = { ...body, tilt: 0 };
    this.tiles.add(this.join.group);
    this.group.add(this.tiles);
    if (body.terrain.recipe === "icefire") {
      this.steam = new Steam(body);
      this.group.add(this.steam.mesh);
    }
    // GPU-culled scatter by default; ?scatter=tile for the older per-tile instancing (also the WebGL2 path).
    if (
      renderer &&
      gpuScatterSupported(renderer) &&
      new URLSearchParams(location.search).get("scatter") !== "tile"
    ) {
      this.gpu = new ScatterGPU(renderer, this.soil());
      if (body.id === 0) {
        this.makePools();
        const { atlas, picture, lights } = this;
        const only = (what: Less) =>
          terrainMaterial(body, atlas, picture, lights, what);
        this.less = {
          land: only("land"),
          road: only("road"),
          afar: only("afar"),
        };
      }
      this.group.add(this.gpu.group);
    } else
      this.kits = scatterKits(
        body.look === "terra" ? "terra" : "moon",
        floraOf(body.id),
        rockColorOf(body),
        this.soil(),
        this.reach,
      );
    // (Who goes through the scene for what shadows fall on is to find all of these, also those no drawn tile has now: keptShadow.ts.)
    Object.assign(this.tiles, {
      receiveShadow: true,
      material: [this.mat, ...Object.values(this.less ?? {})],
    });
    const faceEdge = (Math.PI / 2) * body.radius;
    this.maxLevel = Math.ceil(Math.log2(faceEdge / (CHUNK_N * 3))); // ~3 m between vertices at the finest level
    this.roots = Array.from({ length: 6 }, (_, f) =>
      this.node(null, f, 0, 0, 0),
    );
  }

  /**
   * The data map: texels about as fine as a few km on Tellus at High.
   * Capped: the 6 faces sit side by side and WebGPU textures are at most 8192 wide.
   */
  private mapped(res: number) {
    return Math.min(1360, this.body.id === 0 ? res : Math.round(res * 0.6));
  }
  /** What the tiles there are were planted by. */
  private planted = plantsBy();
  /** The player has changed what is worked out once: maps as fine as res says, and the plants of the level now. */
  follow(res: number) {
    this.atlas.resize(this.mapped(res));
    this.picture?.resize(res * 4);
    if (this.steam && this.steam.level !== Q().steam) {
      this.steam.dispose();
      this.steam = new Steam(this.body);
      this.group.add(this.steam.mesh);
    }
    if (this.planted === plantsBy()) return;
    this.planted = plantsBy();
    if (this.pools && !this.grass) this.sprout();
    const visit = (n: QNode) => {
      // (nothing grows on the coarser ones: terrain/chunkWorker.ts)
      if ((n.mesh || n.pending) && this.maxLevel - n.level <= WOOD_TIERS)
        this.ask(n);
      n.kids?.forEach(visit);
    };
    this.roots.forEach(visit);
  }

  /** The ground's colour under a drawn place, on worlds like home. (Other worlds' plants keep their own.) */
  private soil() {
    if (this.body.look !== "terra") return undefined;
    return (p: Node): Node =>
      soilAt(this.body, (this.uBack as Node).mul(p.sub(this.uMiddle as Node)));
  }

  private makePools() {
    if (this.pools) return this.pools;
    this.pools = scatterPools(
      this.gpu!,
      this.body.look === "terra" ? "terra" : "moon",
      floraOf(this.body.id),
      rockColorOf(this.body),
      this.reach,
    );
    this.sprout();
    return this.pools;
  }
  private sprout() {
    if (this.body.id === 0) this.grass = new Grass(this.gpu!);
    else if (blooms(this.body.id) && Q().flowers)
      this.grass = new AlienFlowers(this.gpu!, this.body.id);
  }

  /** Free everything (the body is a speck again). The terrain can't be used after this. */
  dispose() {
    this.disposed = true;
    this.roots.forEach((n) => this.free(n));
    this.ready = [];
    this.drawn = this.pieces = this.wooded = [];
    this.lawn.length = this.close4.length = 0;
    this.gpu?.dispose();
    this.far?.dispose();
    this.join.dispose();
    this.steam?.dispose();
    this.grass?.dispose();
    this.shadows?.dispose();
    for (const k of Object.values(this.kits)) {
      k.crowds?.forEach((c) => c.dispose());
      k.lods.forEach((g) => g.dispose());
      k.material.dispose();
    }
    if (this.rock) this.rock.free();
    else {
      this.speck?.geometry.dispose();
      this.mat.dispose();
    }
    for (const less of Object.values(this.less ?? {})) less.dispose();
    this.atlas.dispose();
    this.picture?.dispose();
    dropNormals(this.body);
    dropTiles(this.body);
    this.lights?.dispose();
    this.group.removeFromParent();
  }

  private node(
    up: QNode | null,
    face: number,
    level: number,
    ix: number,
    iy: number,
  ): QNode {
    const size = 2 / 2 ** level;
    const R = this.body.radius;
    const dir = cubeDir(face, -1 + (ix + 0.5) * size, -1 + (iy + 0.5) * size);
    const r = R + surfaceHeight(this.body.id, dir, R);
    return {
      up,
      face,
      level,
      ix,
      iy,
      dir,
      mid: [dir[0] * r, dir[1] * r, dir[2] * r],
      size: ((Math.PI / 2) * this.body.radius) / 2 ** level,
      kids: null,
      mesh: null,
      center: null,
      pending: false,
      asked: 0,
      dead: false,
      dist: Infinity,
      plain: 0,
      inland: false,
      road: false,
      losses: null,
      scatter: null,
      woods: null,
      seen: -1,
      fits: 0,
      lawn: null,
      gpu: null,
    };
  }

  private build(n: QNode) {
    if (!n.pending && !n.mesh) this.ask(n);
  }
  private ask(n: QNode) {
    n.pending = true;
    const asked = ++n.asked;
    const q = Q();
    const req: ChunkRequest = {
      id: nextId++,
      body: this.body.id,
      R: this.body.radius,
      face: n.face,
      level: n.level,
      ix: n.ix,
      iy: n.iy,
      tier: this.maxLevel - n.level,
      scatter: q.scatter,
      scatterLevels: q.scatterLevels,
      stones: stoneTiers(),
      culled: !!this.gpu,
      preview: FLORA_PREVIEW,
      roadsFrom:
        this.body.id === 0 && n.size < 15_000
          ? sitesOn(0).filter(
              (s) => len(sub(s.dir, n.dir)) * this.body.radius < 135_000,
            )
          : [],
      // (none that its corners lie too far apart for: one of them would be a spike or a pit)
      impacts: impactsBy(this.body.id, n.dir, this.body.radius, n.size).filter(
        (i) => i.r > (n.size / CHUNK_N) * 0.7,
      ),
      sites: sitesOn(this.body.id).filter(
        (s) =>
          Math.hypot(
            s.up[0] - n.dir[0],
            s.up[1] - n.dir[1],
            s.up[2] - n.dir[2],
          ) *
            this.body.radius <
          n.size + APRON + reachOf(s),
      ), // the ones it can meet
    };
    BUILDERS.request({
      req,
      // Results queue up and are applied a couple per frame (see takeIn()).
      cb: (r) => {
        if (!this.disposed && asked === n.asked) this.ready.push({ n, r });
      },
      prio: () => n.level * 1e9 + n.dist,
      alive: () => !n.dead && asked === n.asked,
    });
  }

  /** What grows only close by, and the kernels of all that grows: to have their shaders built before the camera is there. */
  get close(): THREE.Object3D[] {
    return this.grass?.meshes ?? [];
  }
  askKernels() {
    this.gpu?.ask(this.grass?.kernels ?? []);
  }
  /** A speck of ground made as the tiles are, to have their shaders built before there are any. */
  warm(): THREE.Mesh {
    const m = speckOf(this.mat);
    const g = m.geometry;
    for (const less of Object.values(this.less ?? {})) {
      const other = new THREE.Mesh(g, less);
      other.receiveShadow = true;
      other.userData.wrap = m.userData.wrap;
      m.add(other);
    }
    return m;
  }

  /** One of each plant and rock there is on this world, for their shaders too: else each kind holds up the frame it is first seen in. */
  seeds(): THREE.Object3D[] {
    return Object.values(this.kits).map((kit) => {
      const m = new Plants(kit.lods[0], kit.material, ONE);
      m.castShadow = kit.shadow;
      m.receiveShadow = true;
      return m;
    });
  }

  private readonly nursery = new THREE.Group();
  /** What is still to be drawn once for its shaders. */
  private sown: Kind[] = [];
  /** All there was of that, and what the shaders went by when it was asked for from afar (ahead). */
  private kinds: Kind[] = [];
  private sownFor = "";
  private speck: THREE.Mesh | null = null;
  /**
   * Called now and then while this world is still a ball, but one they are on the way to: the next thing of it is drawn once.
   * look: what the shaders go by. False: there is nothing left. bodyRel, spinAngle: as for place().
   */
  ahead(look: string, bodyRel: Vec3, spinAngle: number) {
    if (!this.near) {
      this.near = true;
      this.sow();
    } else if (look !== this.sownFor) this.sown = [...this.kinds];
    const { steam } = this;
    if (look !== this.sownFor) {
      if (steam) this.sown.push({ meshes: [steam.mesh] });
      if (this.far) this.sown.push(...this.farKinds());
    }
    this.sownFor = look;
    // (It draws itself where it is, however far.)
    steam?.place(bodyRel, this.body, spinAngle);
    if (steam) steam.mesh.visible = false;
    const waits = !!this.far && !this.far.ready();
    if (this.sown.length) this.raise();
    else if (this.wooden && !this.far) this.sown.push(...this.farKinds());
    else return waits;
    return true;
  }
  private farKinds(): Kind[] {
    const { mesh } = this.farWoods(this.renderer!);
    return [{ meshes: [mesh] }, { meshes: [], run: () => this.shadows!.ask() }];
  }
  /**
   * A speck of each kind of home's ground, for good: from afar home has no tiles, and three.js forgets a shader's text with the
   * last thing drawn with it.
   */
  private stays() {
    if (this.speck) return this.speck;
    this.speck = this.warm();
    this.speck.traverse((o) => (o.frustumCulled = false));
    this.group.add(this.speck);
    return this.speck;
  }
  /** All of it has been asked for, by this look. */
  whole(look: string) {
    if (look !== this.sownFor || this.sown.length) return false;
    return !this.wooden || !!this.far?.ready();
  }
  /**
   * All of that at once, where they wait for it (app/worldReady.ts): each shows a piece as nothing, for a picture, and gives back
   * what hides it again. look, bodyRel, spinAngle: as for ahead().
   */
  asks(look: string, bodyRel: Vec3, spinAngle: number) {
    // (Home's own ground and what grows on it are built with the game.)
    if (this.body.id && !this.near) {
      this.near = true;
      this.sow();
    }
    this.sown = [];
    this.sownFor = look;
    const { steam } = this;
    const show = (get: () => Kind[]) => () => {
      const undo: (() => void)[] = [];
      const see = (o: THREE.Object3D, on: Partial<THREE.Object3D>) => {
        const { visible, frustumCulled } = o;
        undo.push(() => Object.assign(o, { visible, frustumCulled }));
        Object.assign(o, on);
      };
      for (const { meshes, kernels, run } of get()) {
        run?.();
        if (this.gpu && kernels)
          void this.gpu.renderer.compute(kernels as THREE.ComputeNode[]);
        for (const m of meshes) {
          if (m.parent && m.parent !== this.group)
            see(m.parent, { visible: true });
          see(m, { visible: true, frustumCulled: false });
        }
      }
      return () => {
        for (const f of undo.reverse()) f();
      };
    };
    return [
      ...(this.body.id ? [] : [show(() => [{ meshes: [this.stays()] }])]),
      ...this.kinds.map((k) => show(() => [k])),
      ...(steam
        ? [
            show(() => {
              steam.place(bodyRel, this.body, spinAngle);
              return [{ meshes: [steam.mesh] }];
            }),
          ]
        : []),
      ...(this.wooden ? [show(() => this.farKinds())] : []),
    ];
  }
  /** They are at this world, and near enough for its ground to be drawn: what of that wasn't asked for from afar is now. */
  arrive() {
    if (this.near) return;
    this.near = true;
    this.sow();
  }
  /** Something grows there that is drawn from afar. */
  private get wooden() {
    const grows = floraOf(this.body.id);
    return !!this.renderer && FAR_KINDS.some((k) => grows.has(k));
  }
  private farWoods(renderer: THREE.WebGPURenderer) {
    if (this.far) return this.far;
    this.far = new FarWoods(
      renderer,
      floraOf(this.body.id),
      !!this.gpu,
      this.body.look === "terra" ? (at) => soilAt(this.body, at) : undefined,
    );
    comesLater(this.far.mesh.material as THREE.Material);
    this.group.add(this.far.mesh);
    this.shadows = new TreeShadows(renderer, this.far);
    return this.far;
  }
  /**
   * There is no loading view on the way to another world, so while its ground is still far off the ground, and each kind of
   * plant and rock, is drawn once, as nothing, one a frame: their shaders are then built by the time one comes down there.
   */
  private sow() {
    if (this.gpu) {
      const all = Object.values(this.makePools());
      this.sown = all.map((p) => ({ meshes: p.meshes, kernels: [p.kernel] }));
      if (this.grass)
        this.sown.push({
          meshes: this.grass.meshes,
          kernels: this.grass.kernels,
        });
    } else {
      this.nursery.add(...this.seeds());
      this.sown = this.nursery.children.map((m) => ({ meshes: [m] }));
      this.group.add(this.nursery);
      for (const m of this.nursery.children) {
        m.scale.setScalar(0);
        m.frustumCulled = false;
      }
    }
    const speck = (this.speck = this.rock?.speck ?? speckOf(this.mat));
    speck.frustumCulled = false;
    this.group.add(speck);
    this.sown.unshift({ meshes: [speck] });
    for (const m of this.sown.flatMap((x) => x.meshes)) {
      m.visible = false;
      comesLater((m as THREE.Mesh).material as THREE.Material);
    }
    this.kinds = [...this.sown];
  }
  private up: THREE.Object3D[] = [];
  /**
   * The next of them is shown, till the picture had it in it (there is none for a while as a flight begins). Close by, the
   * pools see to theirs by themselves.
   */
  private raise() {
    if (!this.sown.length && !this.up.length) return;
    if (!this.gpu?.group.visible) for (const m of this.up) m.visible = false;
    for (const m of this.up) m.userData.early = false;
    const [next] = this.sown;
    this.up = next?.meshes ?? [];
    if (!next) return;
    next.run?.();
    const [first] = next.meshes;
    if (!first) return void this.sown.shift();
    for (const m of next.meshes) {
      m.visible = true;
      m.userData.early = true;
    }
    (this.gpu?.group ?? this.nursery).visible = true;
    first.onBeforeRender = () => {
      first.onBeforeRender = () => {};
      if (this.sown[0] === next) this.sown.shift();
    };
    const { gpu } = this;
    const { kernels } = next;
    if (gpu && kernels)
      computesLater(
        () => void gpu.renderer.compute(kernels as THREE.ComputeNode[]),
      );
    next.kernels = undefined;
  }

  private apply(n: QNode, r: ChunkResult) {
    {
      n.pending = false;
      if (n.dead) return;
      this.strip(n);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(r.position, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(r.normal, 3));
      g.setAttribute("pdir", new THREE.BufferAttribute(r.pdir, 3));
      g.setAttribute("hdat", new THREE.BufferAttribute(r.hdat, OF_H));
      g.setAttribute("road", new THREE.BufferAttribute(r.road, OF_ROAD));
      g.setIndex(indexOf([0]));
      g.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(r.bsphere[0], r.bsphere[1], r.bsphere[2]),
        r.bsphere[3],
      );
      n.mesh = new THREE.Mesh(g, this.mat);
      n.mesh.position.set(...r.center);
      n.mesh.updateMatrix();
      n.mesh.matrixAutoUpdate = false; // (it stays there: this.tiles moves)
      n.mesh.receiveShadow = true;
      n.road = !!this.less && hasRoad(r.road);
      n.inland = !!this.less && landAlone(r.hdat);
      n.center = r.center;
      const post = postOfGround(r.position, r.center);
      n.mesh.userData.post = post;
      n.mesh.userData.wrap = new THREE.Vector3(
        ...r.center.map((x) => x - Math.round(x / WRAP) * WRAP),
      );
      n.woods = r.woods;
      // (for the kernels it rides in a place of the matrix that neither they nor the materials read as part of it)
      for (const s of this.gpu ? r.scatter : []) {
        const short = this.lies(n, s);
        if (short)
          for (let o = 0; o < s.matrices.length; o += 16)
            s.matrices[o + 11] = short(o);
      }
      if (r.scatter.length) n.scatter = this.gpu ? dress(r.scatter) : r.scatter; // uploaded when drawn (place())
      for (const s of this.gpu ? [] : r.scatter) {
        const kit = this.kits[s.kind];
        if (!kit) continue;
        // One instance buffer, shared by each LOD's mesh; the tile picks the LOD by distance.
        const buf = new THREE.InstancedBufferAttribute(s.matrices, 16);
        const short = this.lies(n, s);
        const numbered =
          s.kind in this.reach
            ? new THREE.InstancedBufferAttribute(
                Float32Array.from({ length: buf.count * 2 }, (_, i) =>
                  i % 2
                    ? (short?.((i >> 1) * 16) ?? 0)
                    : stoneNumber(s.matrices, (i >> 1) * 16),
                ),
                2,
              )
            : undefined;
        const crowds = (kit.crowds ??= kit.lods.map(
          (geo) => new Crowd(geo, kit.material),
        ));
        kit.lods.forEach((geo, lod) => {
          const im = new Plants(
            geo,
            kit.material,
            buf,
            r.center,
            crowds[lod],
            numbered,
          );
          im.matrixAutoUpdate = false;
          // (on the lowest level a plain stone casts one too, or shadows would end where the plain shape begins)
          im.castShadow =
            kit.shadow &&
            (lod === 0 ||
              s.kind === "shrub" ||
              (s.kind in this.reach && Q().terrainSplit < 1.5));
          im.receiveShadow = true;
          im.computeBoundingSphere(); // whole-tile frustum culling
          im.userData.post = grown(post, geo, s.matrices);
          im.userData.kind = s.kind;
          im.userData.lod = lod;
          im.userData.lods = kit.lods.length;
          n.mesh!.add(im);
        });
      }
      this.built++;
    }
  }

  private free(n: QNode) {
    n.dead = true;
    this.strip(n);
    n.kids?.forEach((k) => this.free(k));
    n.kids = null;
  }
  /** Without its mesh and what grows on it. */
  private strip(n: QNode) {
    if (n.mesh) {
      n.mesh.geometry.dispose();
      for (const c of n.mesh.children) {
        (c as THREE.InstancedMesh).dispose?.();
        // (a stone's numbers are its tile's own, and dispose() frees only the places; the others share one list)
        if (c.userData.kind in this.reach) (c as Plants).instanceSeed.dispose();
      }
      freeObjects(n.mesh);
      n.mesh.removeFromParent();
      n.mesh = null;
      this.built--;
    }
    this.evict(n);
    n.scatter = null;
    n.lawn = null;
    n.losses = null;
    n.plain = 0;
  }

  /** The same, but each tile stays as it is until the new one is there: for what is watched as it happens. */
  renew(dir: Vec3, reach: number) {
    const R = this.body.radius;
    const visit = (n: QNode) => {
      const far =
        Math.hypot(dir[0] - n.dir[0], dir[1] - n.dir[1], dir[2] - n.dir[2]) * R;
      if (far > n.size * 0.9 + reach) return;
      if ((n.mesh || n.pending) && n.size / CHUNK_N < reach) this.ask(n);
      n.kids?.forEach(visit);
    };
    this.roots.forEach(visit);
  }

  /**
   * The ground changed within reach (m) of unit direction dir: build its tiles again. The coarse ones, too
   * rough to show it, stay, and cover the place meanwhile.
   */
  redo(dir: Vec3, reach: number) {
    const R = this.body.radius;
    const at: Vec3 = [dir[0] * R, dir[1] * R, dir[2] * R];
    const visit = (n: QNode) => {
      if (
        !n.kids ||
        len(sub(at, [n.dir[0] * R, n.dir[1] * R, n.dir[2] * R])) >
          n.size * 0.9 + reach
      )
        return;
      if (n.size / 2 / CHUNK_N > reach / 2) return n.kids.forEach(visit);
      this.prune(n);
      this.stale = true;
    };
    this.roots.forEach(visit);
  }

  /** Finished tiles put in per frame: 2 keeps flight smooth; more behind the loading screen, where a slow frame doesn't show. */
  applyPerFrame = 2;
  /** Tiles still being built or waiting to be applied (shared builders: any body's work counts). */
  get loading() {
    return !BUILDERS.idleWithin(20_000) || this.ready.length > 0;
  }

  /** Picks the chunks to draw, if that can have changed; placement happens in place(). */
  /** camPF: where detail is wanted (planet-fixed); viewPF: the actual camera, for horizon culling. */
  /**
   * coarse: draw only the detail the view can show, while tiles stay loaded around camPF (the map, whose
   * camera is far off but must not make leaving it rebuild the ground under the vessel).
   */
  update(camPF: Vec3, viewPF: Vec3 = camPF, coarse = false) {
    this.takeIn();
    if (this.due(camPF, viewPF, coarse)) this.walk(camPF, viewPF, coarse);
    // (One for all worlds, so it is said each time.)
    if (this.clearing) CLEARING.value.set(...this.clearing);
  }

  /**
   * Apply finished tiles (each builds meshes and uploads buffers): a few each frame, and more while it takes
   * little time, or the ground round a new place is many seconds in coming, rocks and plants last of all.
   * On its own for ground that isn't updated (a ball from here): else `loading` would stay true.
   */
  takeIn() {
    if (!this.ready.length) return;
    const from = performance.now();
    for (let k = 0; this.ready.length;) {
      const { n, r } = this.ready.shift()!;
      if (n.dead) continue; // (left behind: nothing to make of it)
      const again = !!n.mesh;
      this.apply(n, r);
      // (One of four changes nothing yet while another of them is still to come; one built again leaves a gap till the next look.)
      if (!again && n.up?.kids?.some((k) => k.pending)) this.arrived = true;
      else this.stale = true;
      if (++k >= this.applyPerFrame * 4) break;
      if (k >= this.applyPerFrame && performance.now() - from > 2) break;
    }
  }

  /** Something other than the camera has changed what is to be drawn; or may have, which can wait for the next look. */
  private stale = true;
  private arrived = false;
  /** How it was at the last walk: when (ms), from where, for what. */
  private walked = 0;
  private cam: Vec3 = [0, 0, 0];
  private view: Vec3 = [0, 0, 0];
  private coarse = false;
  private quality = Q();
  private splits = splitAt();
  /** How far the camera may move from there before the next one can't wait, m. What was drawn covers all that is in sight till then. */
  private slack = 0;
  private due(camPF: Vec3, viewPF: Vec3, coarse: boolean) {
    const moved = Math.max(apart(camPF, this.cam), apart(viewPF, this.view));
    return (
      this.stale ||
      moved > this.slack ||
      coarse !== this.coarse ||
      this.quality !== Q() ||
      this.splits !== splitAt() ||
      ((this.arrived || moved > STILL) &&
        performance.now() - this.walked >= EVERY)
    );
  }

  /** How far from the middle of the world it was looked at from, m. */
  private out = 0;
  /** How far round the world from below the camera anything can be seen, rad. */
  private horizon = 0;
  /** The middle of the launch site nearest the camera. */
  private clearing: Vec3 | null = null;
  private walk(camPF: Vec3, viewPF: Vec3, coarse: boolean) {
    const R = this.body.radius;
    const high = MAX_HEIGHT[this.body.id];
    this.stale = this.arrived = false;
    this.fresh = true;
    this.walked = performance.now();
    this.cam = camPF;
    this.view = viewPF;
    this.coarse = coarse;
    this.quality = Q();
    this.splits = splitAt();
    this.reachStones();
    let nearest = Infinity;
    for (const { up } of sitesOn(this.body.id)) {
      const at: Vec3 = [up[0] * R, up[1] * R, up[2] * R];
      const d = apart(viewPF, at);
      if (d < nearest) {
        nearest = d;
        this.clearing = at;
      }
    }
    const cl = (this.out = len(viewPF));
    this.slack = Math.max(SLACK, (cl - R - high) * SLACK_UP);
    // Horizon: anything farther round the planet than this angle (plus mountain allowance) is hidden, from
    // wherever the camera may be before the next walk.
    const top = cl + this.slack;
    this.horizon =
      (top > R ? Math.acos(R / top) : 0) +
      Math.acos(R / (R + high)) +
      this.slack / R;
    const { found } = this;
    found.length = 0;
    for (const n of this.roots) this.visit(n);
    this.covered = found.length;
    if (coarse) {
      // Same walk, stopping at the first tile fine enough for the view.
      found.length = 0;
      for (const n of this.roots) this.show(n);
    }
    if (len(camPF) - R - MAX_HEIGHT[this.body.id] < SOW_AT) BUILDERS.near();
    BUILDERS.pump();
    if (
      found.length !== this.drawn.length ||
      // (or one of them was built again: its new mesh isn't in the picture yet)
      found.some((n, i) => n !== this.drawn[i] || !n.mesh!.parent)
    )
      this.take(found.slice());
    this.housed = -1; // (which tiles' stones are within reach is looked at again)
  }

  /**
   * A stone is drawn only as far as the coarsest tiles that have it are always there, so it grows out of the ground and
   * never comes with a tile. A tile of size s is there while the eye is nearer than splits × 2s to the middle of the one
   * it was split from, and on flat ground none of it is more than s × √2 from that middle (lies(): on steep ground).
   */
  private reachStones() {
    const finest = ((Math.PI / 2) * this.body.radius) / 2 ** this.maxLevel;
    const tiers = stoneTiers();
    // (on the lowest level, which must draw no more of them than it did: few far off, and each grows over a longer way)
    const low = Q().terrainSplit < 1.5;
    stoneGrown.value = low ? 0.4 : 0.75;
    stoneThin.value = low ? 0.5 : 0;
    for (const kind of ["pebble", "rock", "boulder"] as const) {
      this.reach[kind].value = Math.min(
        SCATTER_RANGE[kind],
        finest * 2 ** tiers[kind] * (2 * this.splits - 1.5),
      );
    }
  }

  /**
   * On steep ground a stone can lie further than the 1.5 × s that reachStones allows from the middle its coarsest tile
   * is split by: for the stones of a tile, how much less far the one at a place in their matrices is drawn, m.
   */
  private lies(n: QNode, { kind, matrices: m }: Scattered) {
    if (!(kind in this.reach)) return;
    const finer = this.maxLevel - stoneTiers()[kind as keyof typeof this.reach];
    let up = n;
    while (up.level >= finer && up.up) up = up.up;
    if (up.level >= finer) return;
    const [x, y, z] = sub(n.center!, up.mid);
    return (o: number) =>
      Math.max(
        0,
        Math.hypot(x + m[o + 12], y + m[o + 13], z + m[o + 14]) -
          0.75 * up.size,
      );
  }

  /** What the walk under way has found. */
  private readonly found: QNode[] = [];
  /** How many tiles are on show. */
  get tilesDrawn() {
    return this.tiles.visible ? this.drawn.length : 0;
  }
  /** These are drawn from now on. */
  private take(drawn: QNode[]) {
    this.list++;
    for (const n of drawn) n.seen = this.list;
    for (const n of this.drawn)
      if (n.seen !== this.list) n.mesh?.removeFromParent();
    for (const n of drawn)
      if (n.mesh!.parent !== this.tiles) this.tiles.add(n.mesh!);
    if (!this.less) this.widening = performance.now() + WIDENS;
    this.drawn = drawn;
    this.pieces = drawn.map((n) => n.mesh!);
    this.wooded = drawn.filter((n) => n.woods?.length);
  }

  private visit(n: QNode) {
    n.dist = apart(this.cam, n.mid);
    if (this.hidden(n)) return this.prune(n); // behind the horizon: drop detail
    const k = this.splits;
    if (n.level < this.maxLevel && n.dist < n.size * k) this.split(n);
    else if (n.dist > n.size * (k + 0.5)) this.prune(n);
    this.build(n);
    // Hand over to the children only when every one of them can cover its own area (its mesh, or
    // its children recursively, or it is behind the horizon). A child that already split but
    // has no mesh yet would otherwise draw nothing: a hole, which under time warp (the ground
    // below racing by) made whole chunks of the planet blink out.
    if (this.handsOver(n)) for (const kid of n.kids!) this.visit(kid);
    else if (n.mesh) this.found.push(n);
  }
  private split(n: QNode) {
    n.kids ??= [0, 1, 2, 3].map((q) =>
      this.node(
        n,
        n.face,
        n.level + 1,
        n.ix * 2 + (q & 1),
        n.iy * 2 + (q >> 1),
      ),
    );
    // (Their distances now: what they are queued by, and they are not walked until all four are built.)
    for (const kid of n.kids) {
      kid.dist = apart(this.cam, kid.mid);
      this.build(kid);
    }
  }
  private prune(n: QNode) {
    if (!n.kids) return;
    for (const kid of n.kids) this.free(kid);
    n.kids = null;
  }
  /** For a far view: the first tile fine enough. */
  private show(n: QNode) {
    if (this.hidden(n)) return;
    const near = apart(this.view, n.mid) <= n.size * this.splits;
    if ((near || !n.mesh) && this.handsOver(n))
      for (const kid of n.kids!) this.show(kid);
    else if (n.mesh) this.found.push(n);
  }
  private hidden(n: QNode) {
    if (!n.level) return false;
    const { view, body } = this;
    const c =
      (view[0] * n.dir[0] + view[1] * n.dir[1] + view[2] * n.dir[2]) / this.out;
    return (
      Math.acos(Math.max(-1, Math.min(1, c))) - (n.size / body.radius) * 0.75 >
      this.horizon
    );
  }
  private handsOver(n: QNode): boolean {
    if (!n.kids) return false;
    for (const kid of n.kids)
      if (!kid.mesh && !this.hidden(kid) && !this.handsOver(kid)) return false;
    return true;
  }

  /**
   * GPU scatter residency: only drawn tiles hold pool space. Loaded-but-hidden tiles (the parents
   * of drawn ones, which repeat the same world-fixed instances) would otherwise fill the pools
   * several times over, leaving later tiles bare. Kinds that didn't fit are tried again when others have gone.
   */
  private resident = new Set<QNode>();
  private upload(n: QNode) {
    if (!n.scatter || !this.gpu) return;
    if (!n.gpu) {
      const slot = this.gpu.allocTile();
      if (slot < 0) return;
      n.gpu = { slot, parts: {} };
      this.resident.add(n);
    }
    for (const s of n.scatter) {
      const was = s.was ?? s.kind; // (a mod's model goes as what it stands in for)
      const part = s.kind + was; // (one model may stand in for two kinds on a tile)
      if (n.gpu.parts[part] || this.past(n, was)) continue;
      const pool = this.makePools()[s.kind];
      let r = pool?.add(s.matrices, n.gpu.slot);
      // (a full pool of stones gives up its farthest, never near ones)
      if (pool && !r && was in this.reach) {
        const off = (m: QNode) => apart(this.view, m.mid);
        const farther = [...this.resident]
          .filter((m) => m.gpu!.parts[part] && off(m) > off(n))
          .sort((a, b) => off(b) - off(a));
        for (const m of farther) {
          this.drop(m, part);
          if ((r = pool.add(s.matrices, n.gpu.slot))) break;
        }
      }
      if (r) n.gpu.parts[part] = { pool, r, was };
    }
  }
  /** A tile lies wholly past where its stones of this kind are drawn. */
  private past(n: QNode, kind: string) {
    const reach = this.reach[kind as keyof typeof this.reach];
    return !!reach && apart(this.view, n.mid) > reach.value + n.size;
  }
  private drop(n: QNode, part: string) {
    const { pool, r } = n.gpu!.parts[part];
    pool.remove(r);
    delete n.gpu!.parts[part];
  }
  /** Room for the plants of the tiles now drawn, and only theirs. */
  private house() {
    this.housed = this.list;
    // Free space first.
    for (const n of this.resident)
      if (n.seen !== this.list) this.evict(n);
      else
        for (const [part, { was }] of Object.entries(n.gpu!.parts))
          if (this.past(n, was)) this.drop(n, part);
    // Nearest first: what a full pool leaves out is the farthest.
    const off = (n: QNode) => apart(this.view, n.mid);
    for (const n of [...this.drawn].sort((a, b) => off(a) - off(b)))
      this.upload(n);
  }
  private evict(n: QNode) {
    if (!n.gpu) return;
    for (const { pool, r } of Object.values(n.gpu.parts)) pool.remove(r);
    this.gpu!.releaseTile(n.gpu.slot);
    n.gpu = null;
    this.resident.delete(n);
  }

  /** Trunks and rocks drawn within reach of a place (planet-fixed), for the crew to bump into: see Crew.setPosts. */
  postsNear(at: Vec3, reach: number): number[] {
    const out: number[] = [];
    for (const n of this.drawn) {
      if (!n.scatter || !n.center || len(sub(n.center, at)) > n.size + reach)
        continue;
      const [cx, cy, cz] = n.center;
      for (const { kind: as, was, matrices: m } of n.scatter) {
        const kind = was ?? as;
        const rock = kind === "rock" || kind === "boulder";
        const trunk = TRUNK[kind];
        if (!rock && !trunk) continue;
        for (let o = 0; o < m.length; o += 16) {
          const x = m[o + 12] + cx;
          const y = m[o + 13] + cy;
          const z = m[o + 14] + cz;
          if (Math.hypot(x - at[0], y - at[1], z - at[2]) > reach) continue;
          const w = Math.hypot(m[o], m[o + 1], m[o + 2]);
          const h = Math.hypot(m[o + 4], m[o + 5], m[o + 6]);
          out.push(
            x,
            y,
            z,
            w * (trunk ?? 0.85),
            h * (rock ? 0.85 : 0.6),
            rock ? 1 : 0,
          );
        }
      }
    }
    return out;
  }

  /** The lamps of its roads within reach of a place (both planet-fixed): where each one's light is. */
  lampsNear(at: Vec3, reach: number): { at: Vec3; key: object }[] {
    const out: { at: Vec3; key: object }[] = [];
    for (const n of this.drawn) {
      if (!n.scatter || !n.center || len(sub(n.center, at)) > n.size + reach)
        continue;
      for (const { kind, matrices: m } of n.scatter) {
        const head = HEADS[kind];
        if (!head) continue;
        let had = this.heads.get(m);
        if (!had) {
          had = [];
          for (let o = 0; o < m.length; o += 16) {
            const on = (k: number) =>
              n.center![k] +
              m[o + 12 + k] +
              head[0] * m[o + k] +
              head[1] * m[o + 4 + k];
            had.push({ at: [on(0), on(1), on(2)], key: {} });
          }
          this.heads.set(m, had);
        }
        for (const l of had) if (len(sub(l.at, at)) < reach) out.push(l);
      }
    }
    return out;
  }
  private readonly heads = new WeakMap<
    Float32Array,
    { at: Vec3; key: object }[]
  >();

  /** The finest tiles that the close-up grass can come within reach of before the next walk. */
  private readonly lawn: Lawn[] = [];
  private findLawn() {
    this.lawn.length = 0;
    const reach = Math.max(Q().grassRange, Q().flowerRange);
    if (!reach) return;
    for (const n of this.drawn) {
      if (n.level !== this.maxLevel) continue;
      const t = (n.lawn ??= lawnOf(n));
      if (apart(this.view, t.mid) <= t.r + reach + this.slack)
        this.lawn.push(t);
    }
  }
  /** Those within its reach now, nearest first. (The same list each time.) */
  private readonly close4: Lawn[] = [];
  private grassTiles(camPF: Vec3): GrassTile[] {
    const out = this.close4;
    out.length = 0;
    const reach = Math.max(Q().grassRange, Q().flowerRange);
    for (const t of this.lawn) {
      t.d = apart(camPF, t.mid);
      if (t.d > t.r + reach) continue;
      this.drawnAt(t.center, t.pos);
      out.push(t);
    }
    return out.sort(nearestFirst);
  }
  /** Where a planet-fixed place is drawn. */
  private drawnAt(at: Vec3, out: Vec3) {
    const e = this.tiles.matrix.elements;
    for (let i = 0; i < 3; i++)
      out[i] = e[i] * at[0] + e[i + 4] * at[1] + e[i + 8] * at[2] + e[i + 12];
  }

  /** Place drawn chunks relative to the render origin. bodyRel: body centre − focus (doubles).
   *  camera: the scene camera, for the GPU scatter cull (omit to skip it this frame). */
  place(
    bodyRel: Vec3,
    spinAngle: number,
    visible: boolean,
    camera?: THREE.Camera,
  ) {
    for (const m of this.group.children) m.visible = false;
    if (!visible) return;
    const { tiles } = this;
    tiles.visible = true;
    tiles.position.set(...bodyRel);
    setTurn(tiles, this.body, spinAngle);
    tiles.updateMatrix();
    (this.mat.userData.ringCentre as THREE.Vector3 | undefined)?.set(
      ...bodyRel,
    );
    this.uMiddle.value.set(...bodyRel);
    this.uBack.value.setFromMatrix4(tiles.matrix).transpose();
    // Camera farther off than anything on the ground is drawn (orbit, the map): leave the pools alone, hidden.
    const c = camera?.position;
    const high = c
      ? Math.hypot(c.x - bodyRel[0], c.y - bodyRel[1], c.z - bodyRel[2]) -
        this.body.radius -
        MAX_HEIGHT[this.body.id]
      : 0;
    const inReach = high < SCATTER_REACH;
    if (this.body.id && !this.near && high < SOW_AT) {
      this.near = true;
      this.sow();
    }
    this.settle();
    if (camera) scatterEye.value.setFromMatrixPosition(camera.matrixWorld);
    if (this.gpu && inReach) {
      this.gpu.group.visible = true;
      this.gpu.begin(this.body, spinAngle);
      if (this.housed !== this.list) this.house();
      for (const n of this.resident) {
        this.drawnAt(n.center!, SPOT);
        this.gpu.show(n.gpu!.slot, SPOT[0], SPOT[1], SPOT[2]);
      }
      if (camera) {
        const now = performance.now();
        const dt = Math.min(0.1, (now - this.lastPlace) / 1000);
        const R = this.body.radius;
        this.lastPlace = now;
        const camPF = worldToFixed(
          this.body,
          sub(
            [camera.position.x, camera.position.y, camera.position.z],
            bodyRel,
          ),
          spinAngle,
        );
        updateWind(
          camPF,
          bodyRel,
          this.body,
          spinAngle,
          R,
          !!this.body.atmosphere,
          dt,
        );
        this.gpu.cull(
          camera,
          () => this.grass?.prepare(this.grassTiles(camPF), R) ?? [],
        );
      }
    }
    this.raise();
    if (camera && this.renderer && this.wooded.length) {
      const far = this.farWoods(this.renderer);
      const { x, y, z } = camera.position;
      const at = worldToFixed(this.body, sub([x, y, z], bodyRel), spinAngle);
      far.show(this.wooded, bodyRel, this.body, spinAngle, at);
      if (inReach)
        this.shadows?.update(
          at,
          bodyRel,
          this.body,
          spinAngle,
          this.body.radius,
          SUN_DIR.value.toArray(),
        );
    }
    this.steam?.place(bodyRel, this.body, spinAngle);
  }

  /** The walk was since the last of this; or not all of it was done. */
  private fresh = true;
  private settled = 0;
  /** How plainly the drawn tiles are drawn, and with what: after a walk, and now and then for the rain, burnt ground and the map. */
  private settle() {
    const now = performance.now();
    if (!this.fresh && now - this.settled < EVERY) {
      if (this.joining || now < this.widening) this.together();
      return;
    }
    this.settled = now;
    this.fresh = !this.plainly();
    this.fit();
    this.findLawn();
    for (const n of this.drawn) {
      const m = n.mesh!;
      m.material = this.madeOf(n.fits, n.road);
      for (const c of m.children) {
        const kind = c.userData.kind as string;
        const range = SCATTER_RANGE[kind];
        const drawn =
          this.reach[kind as keyof typeof this.reach]?.value ?? range;
        // (the whole tile at once: a shrub's tile, about when its middle is that far)
        const far =
          n.dist >
          (c.userData.kind === "shrub"
            ? SHRUB_PLAIN + n.size * 0.5
            : // (on the lowest level, where whole tiles go to the chip here: rocks are always plain, boulders from nearer)
              Q().terrainSplit < 1.5
              ? kind === "rock"
                ? 0
                : drawn * LOD_SWITCH
              : range * LOD_SWITCH);
        c.visible =
          n.dist < drawn + n.size * 0.7 &&
          (c.userData.lods === 1 || (c.userData.lod === 1) === far);
      }
    }
    this.together();
  }

  /** Some were joined just now: there may be more. */
  private joining = false;
  /** Where whole rings are joined (GroundJoin's ways), a few tiles a frame, it is done with it by then, ms. */
  private widening = 0;
  private together() {
    const { children } = this.join.group;
    const newest = children.at(-1);
    this.join.show(this.drawn, ORIGIN, this.upright, 0);
    this.joining = children.at(-1) !== newest;
    // (Like the tiles they stay where they are.)
    for (const m of children) {
      if (!m.matrixAutoUpdate) continue;
      m.updateMatrix();
      m.matrixAutoUpdate = false;
    }
  }

  /** Which plainer materials do for each tile. */
  private fit() {
    if (!this.less) return;
    // (Farther than that the map takes over from the tiles, and has shores of its own.)
    const mapped = evenAt(this.body, this.atlas) * MAPPED;
    const wet = WET.value ? REACH : -Infinity;
    const burnt = burntNear(this.view, Infinity);
    for (const n of this.drawn) {
      const wide = n.size * 1.5;
      n.fits = 0;
      if (burnt && burntNear(n.mid, wide)) continue;
      if (n.inland && n.dist + wide < mapped && n.dist - wide > wet)
        n.fits |= LAND;
      if (n.dist - wide > AFAR) n.fits |= AFAR_OFF;
    }
  }
  /** What these tiles are drawn with, as one: the least that shows all there is on them. */
  private lookOf(tiles: QNode[]) {
    let fits = LAND | AFAR_OFF;
    let road = false;
    for (const n of tiles) {
      fits &= n.fits;
      road ||= n.road;
    }
    return this.madeOf(fits, road);
  }
  private madeOf(fits: number, road: boolean) {
    const { less } = this;
    if (!less) return this.mat;
    if (fits & LAND) return less[road ? "road" : "land"];
    return fits & AFAR_OFF ? less.afar : this.mat;
  }
  /** Each tile with as few lines of its grid as show: flat land, the sea and far hills need next to none. False: some are still to be looked at. */
  private plainly() {
    const { ground } = Q();
    // From here on its colors and its shores are the map's.
    const mapped = this.atlas.ready.value
      ? evenAt(this.body, this.atlas) * 1.1
      : Infinity;
    const since = performance.now();
    let all = true;
    for (const n of this.drawn) {
      if (!n.losses) {
        if (performance.now() - since > 2) {
          all = false; // (all of it, for a frame or two)
          continue;
        }
        n.losses = lossesOf(n.mesh!.geometry);
      }
      const d = Math.max(1, apart(this.view, n.mid) - n.size * 0.7);
      const plain = plainest(n.losses, n.plain, d, d < mapped, ground);
      if (plain === n.plain) continue;
      n.plain = plain;
      n.mesh!.geometry.setIndex(indexOf([plain]));
    }
    return all;
  }

  /** The ground's pieces that are drawn, each by itself (joined or not): the same list for as long as they are the same. */
  get meshes() {
    return this.pieces;
  }
  private pieces: THREE.Mesh[] = [];
  /** Those with pictures of trees on them. */
  private wooded: QNode[] = [];
  /** Tiles that could be drawn (before the map thins them out). */
  private covered = 0;
  private built = 0;
  get chunkCount() {
    return this.covered;
  }
  /** Tiles there are, drawn or not: for test scripts (window.game). */
  get pendingCount() {
    return this.built;
  }
}
