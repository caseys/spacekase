import * as THREE from "three/webgpu";
import {
  BRDF_GGX,
  F_Schlick,
  Fn,
  acos,
  attribute,
  diffuseContribution,
  dot,
  float,
  length,
  lights,
  luminance,
  max,
  mix,
  normalView,
  positionViewDirection,
  positionWorld,
  renderGroup,
  roughness,
  select,
  smoothstep,
  specularColor,
  specularColorBlended,
  specularF90,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import {
  addLampLights,
  applyLampLights,
  claimBeam,
  claimSpot,
  glowFade,
  lampEye,
  onLampLights,
} from "./lampPool";

/**
 * The scene's only dynamic lights besides the sun and sky: the lamp pool (render/lampPool.ts) and one
 * point light (re-entry plasma, explosion flash). They always exist, dark when unused: a light
 * appearing or disappearing changes every lit material's shader and recompiles them all (a hitch).
 * Users claim them each frame; apply() sets them and resets the claims.
 */
export const sharedPoint = new THREE.PointLight(0xffaa55, 0, 0, 2);
const groundMats = new WeakSet<THREE.Material>();
/** It is the ground, or grows or lies on it. */
export const isGround = (m: THREE.Material) => groundMats.has(m);
/**
 * What lights a cabin that stands in the world: the sun (which has shadows), and its own fill and lamp (main.ts and
 * cockpit.ts add them). The sky, the pad's floodlights and the lamps on ships have no shadows: they would shine through
 * its walls.
 */
export const indoorLightList: THREE.Light[] = [];
/**
 * The sun's share indoors: 0 in a closed cabin with no shadow map to keep it out. A number in the shader, as taking the
 * sun off the list would build every cabin material again. Asked of each thing drawn, as some of those materials are on
 * the ship outside too, which keeps the sun.
 */
let sunIndoors = 1;
const uCabinSun = uniform(1).onObjectUpdate(({ object }) =>
  object?.userData.inCabin ? sunIndoors : 1,
);
export const cabinSun = (on: boolean) => {
  sunIndoors = on ? 1 : 0;
};
/** (setupDirectLight is in the build but not in three's types.) */
class IndoorLights extends (THREE as any).LightsNode {
  // (or a material lit by the same lights without this would share its shader)
  customCacheKey(): number {
    return super.customCacheKey() + 1;
  }
  setupDirectLight(builder: any, lightNode: any, data: any) {
    // (the sun is the one directional light indoors)
    super.setupDirectLight(
      builder,
      lightNode,
      lightNode.light.isDirectionalLight
        ? { ...data, lightColor: vec3(data.lightColor).mul(uCabinSun) }
        : data,
    );
  }
}
let indoorLights: THREE.LightsNode | null = null;
let sunnyLights: THREE.LightsNode | null = null;
/**
 * on: lit as a cabin in the world is. Off: by the lights of the scene it is in. sunny: in an open seat, so it keeps the
 * sun though the cabin we look from does without.
 */
export function indoors(o: THREE.Object3D, on = true, sunny = false) {
  const by = !on
    ? null
    : sunny
      ? (sunnyLights ??= lights(indoorLightList))
      : (indoorLights ??= new IndoorLights().setLights(
          indoorLightList,
        ) as THREE.LightsNode);
  o.traverse((x) => {
    x.userData.inCabin = on; // (cabinSun)
    const m = (x as THREE.Mesh).material as
      THREE.NodeMaterial | THREE.NodeMaterial[] | undefined;
    if (!m) return;
    // (and what a tinted body goes back to: suitTint.ts)
    for (const y of [
      m,
      x.userData.plain ?? [],
    ].flat() as THREE.NodeMaterial[]) {
      if ((y.lightsNode ?? null) === by) continue;
      y.lightsNode = by;
      y.needsUpdate = true;
    }
  });
}

/**
 * A ship is in its own way of its engines' light: its tail is a disc, and what the disc hides from the flame is dark. No
 * shadow map, which a point light would draw six times a frame: the ray from the flame is met with the disc, in every
 * material that has the light. r 0: nothing in the way.
 */
export interface Tail {
  at: THREE.Vector3;
  axis: THREE.Vector3;
  r: number;
}
/**
 * (Told to every material each frame, as three.js does a light's own color. Without that, what lies still and has a plain
 * material keeps the value it last had: scraps of a wreck stayed lit by a blast long over.)
 */
const uPoint = uniform(new THREE.Color(0)).setGroup(renderGroup);
const uFrom = uniform(new THREE.Vector3()).setGroup(renderGroup);
const FADE = 1.2; // radii up the hull to where none is left
const MOST = 12; // the most light that reaches the hull: a flame is metres across, and a point this near would burn it white
const uTail = uniform(new THREE.Vector3()).setGroup(renderGroup);
const uAxis = uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup);
const uTailR = uniform(0).setGroup(renderGroup);
(sharedPoint as THREE.PointLight & { colorNode?: unknown }).colorNode = (
  Fn as unknown as (
    f: (b: { material: THREE.Material }) => unknown,
  ) => () => unknown
)((builder) => {
  // The ground and all that stands on it lie below the tail or well out of its shade.
  if (groundMats.has(builder.material)) return uPoint;
  const ray = vec3(positionWorld).sub(uFrom);
  const up = dot(ray, uAxis);
  const tail = dot(uTail.sub(uFrom), uAxis);
  const past = up.sub(tail);
  const off = length(
    uFrom.add(ray.mul(tail.div(max(up, 0.01)))).sub(uTail),
  ).div(max(uTailR, 0.01)); // where it crosses the disc, in radii
  // A flame is wide: the edge is soft, and the first of the hull past the tail still catches some.
  const lit = mix(
    float(1),
    smoothstep(1, 1.5, off),
    smoothstep(0, FADE, past.div(max(uTailR, 0.01))),
  );
  const near = max(uPoint.r, max(uPoint.g, uPoint.b)).div(
    max(dot(ray, ray), 0.01),
  );
  const eased = mix(
    float(1),
    float(1).div(near.div(MOST).add(1)),
    smoothstep(-0.5, 0, up.div(max(uTailR, 0.01))),
  ); // the pad below gets it all
  return uPoint.mul(
    select(uTailR.greaterThan(0), lit.mul(lit).mul(eased), float(1)),
  );
})();

/**
 * That light on what scatters it whichever way it faces, as spray and foam do, at a place in the scene. (soft: m, how
 * wide a fire is: nothing is nearer to it than that.)
 */
export function pointShine(at: any, soft = 9): any {
  const ray: any = vec3(at).sub(uFrom);
  return (uPoint as any).div(dot(ray, ray).add(soft * soft)).div(Math.PI);
}

/**
 * What white turns to in that light (pointShine), to be multiplied by. By day it is near the brightest that can be shown
 * already, and more light on it would only bleach it: the fire's color shows by what is taken from the rest.
 */
export function pointTint(shine: any): any {
  const most: any = max(shine.r, max(shine.g, shine.b));
  const hue: any = shine.div(most.max(1e-4)).mul(0.75).add(0.25);
  return mix(vec3(1), hue, most.div(most.add(0.5)));
}

let pointI = 0;
let pointD = 0;
let pointTail: Tail | null = null;
const pointPos = new THREE.Vector3();
const pointCol = new THREE.Color();

/**
 * The lights the planet's ground and scatter use: sun, sky, the lamp pool and the shared point light (main.ts adds
 * the first two). Leaving out the pad's floodlights spares every ground pixel, in orbit too, a
 * loop over five lights that are dark nearly always; only the pad and the vessels get those.
 */
export const groundLightList: THREE.Light[] = [sharedPoint];
onLampLights(
  (l) => groundLightList.push(...l),
  (gone) => {
    for (const l of gone) groundLightList.splice(groundLightList.indexOf(l), 1);
  },
);
export function groundLit<M extends THREE.NodeMaterial>(m: M): M {
  groundMats.add(m);
  m.lightsNode = lights(groundLightList);
  return m;
}

/**
 * How light comes back off the fine dust of a world with no air (Selene), in place of a matte ball's. It is bright to the
 * very edge at full (Lommel-Seeliger, weighed against Lambert by the angle between sun and eye as McEwen fitted it for the
 * Moon), brighter still with the sun straight behind the eye (the shadows of the grains hide under the grains: Hapke's
 * surge), and darker looking toward the sun.
 */
function dustFactor(lightDirection: any) {
  const N: any = normalView;
  const V: any = positionViewDirection;
  const mu0 = dot(N, lightDirection).max(0);
  const mu = dot(N, V).max(0.06);
  const cg = dot(lightDirection, V).clamp(-0.999, 1);
  const g = acos(cg)
    .mul(180 / Math.PI)
    .min(130);
  const L = float(1)
    .add(g.mul(g.mul(g.mul(-1.46e-6).add(2.42e-4)).add(-0.019)))
    .clamp(0, 1);
  const half = float(1).sub(cg).div(float(1).add(cg)).sqrt(); // tan(g / 2)
  const surge = float(0.3).div(half.div(0.07).add(1)).add(1);
  const back = float(1).sub(smoothstep(0.35, -0.85, cg).mul(0.25));
  // (lifted off the fit where the sun is well to one side: a half-lit world stays readable)
  const lift = float(1).add(smoothstep(0.8, 0, cg).mul(0.35));
  return L.mul(2)
    .div(mu0.add(mu))
    .add(float(1).sub(L))
    .mul(lift)
    .mul(surge)
    .mul(back);
}
/** The night's own light (the glow, and the ground's share of the fill): 0 in a Hard world, whose night sides are pitch black. */
export const NIGHT_FILL = uniform(1);
/** How much of the night's purple Selene's grey ground keeps. */
export const NIGHT_HUE = 0.15;
/** (The class is in the build but not in three's types.) */
const Physical = (THREE as any).PhysicalLightingModel;
/**
 * How a light comes back off a surface, as functions the shader has once. three.js writes it all out again for each light,
 * and with up to fifteen of them that was a good part of what is built before the first picture.
 */
const once = Fn as unknown as (
  f: (o: any) => unknown,
  layout: Record<string, string>,
) => (o: Record<string, unknown>) => any;
const bounced = once(
  ({ L, V, f0, f90 }) =>
    F_Schlick({ f0, f90, dotVH: dot(V, L.add(V).normalize()).clamp() }),
  { L: "vec3", V: "vec3", f0: "vec3", f90: "float", return: "vec3" },
);
const gleam = once((o) => (BRDF_GGX as any)(o), {
  lightDirection: "vec3",
  f0: "vec3",
  f90: "float",
  roughness: "float",
  normalView: "vec3",
  viewDirection: "vec3",
  return: "vec3",
});
/** A plain material's share of one light. falloff: its own answer to how the light comes in, for what comes back out. */
function plainDirect(model: any, input: any, falloff?: (nl: any) => any) {
  const { lightDirection, lightColor, reflectedLight } = input;
  const nl = dot(normalView, lightDirection);
  const light = nl.clamp().mul(lightColor).toVar();
  // What spreads through it comes out as `falloff` says, not as it came in.
  const spread = falloff ? falloff(nl).mul(lightColor) : light;
  const f = bounced({
    L: lightDirection,
    V: positionViewDirection,
    f0: specularColor,
    f90: specularF90,
  });
  reflectedLight.directDiffuse.addAssign(
    spread.mul(diffuseContribution.mul(1 / Math.PI)).mul(f.oneMinus()),
  );
  const g = gleam({
    lightDirection,
    f0: specularColorBlended,
    f90: specularF90,
    roughness,
    normalView,
    viewDirection: positionViewDirection,
  });
  reflectedLight.directSpecular.addAssign(
    light.mul(g).mul(model.multiScatteringCompensation),
  );
}
/**
 * From here on every plain material is lit by those. (A skin that shimmers or is lacquered has more to it: three's own.)
 * It stands in for three's direct(): threeAsItWas in vite.config.ts says when an update has changed that.
 */
function shareLighting() {
  const own = Physical.prototype.direct;
  Physical.prototype.direct = function (input: any, builder: any) {
    const special =
      this.sheen ||
      this.clearcoat ||
      this.iridescence ||
      this.anisotropy ||
      this.retroreflection ||
      this.diffuseRoughness;
    if (special) return own.call(this, input, builder);
    plainDirect(this, input);
  };
}
class DustLight extends Physical {
  direct(input: any, builder: any) {
    const factor = dustFactor(input.lightDirection);
    super.direct(
      { ...input, lightColor: vec3(input.lightColor).mul(factor) },
      builder,
    );
  }
  indirect(builder: any) {
    super.indirect(builder);
    // Grey ground stays grey in its own shade: all but NIGHT_HUE of the fill's colour is taken out.
    const lit = builder.context.reflectedLight.indirectDiffuse;
    lit.assign(mix(vec3(luminance(lit)), lit, NIGHT_HUE));
  }
}
export function dusty(m: THREE.NodeMaterial) {
  (m as any).setupLightingModel = () => new DustLight();
}

/** `?skin=0`, for debugging: faces and bare hands are lit as any plain material is. */
const skinWanted = () =>
  new URLSearchParams(globalThis.location?.search).get("skin") !== "0";

/**
 * Light goes into skin and comes out a little way off, so the edge of the lit side is soft. How soft is worked out
 * beforehand (Penner's pre-integrated skin): for each angle of the light (across) and how tightly the surface curves
 * (down), what a round surface gets when that spread is gathered from all round it. Red for a narrow spread, green
 * for a wide one.
 */
const SKIN_W = 32;
const SKIN_H = 16;
const SPREAD = [0.35, 0.8]; // how far the two go where it curves most, radii
let skinTable: THREE.DataTexture | null = null;
function skinFalloff() {
  if (skinTable) return skinTable;
  const data = new Uint8Array(SKIN_W * SKIN_H * 2);
  const STEPS = 90; // to each side
  for (let j = 0, n = 0; j < SKIN_H; j++)
    for (let i = 0; i < SKIN_W; i++) {
      const at = Math.acos((i / (SKIN_W - 1)) * 2 - 1);
      for (const spread of SPREAD) {
        const s = Math.max((j / (SKIN_H - 1)) * spread, 1e-3);
        let sum = 0;
        let all = 0;
        for (let k = -STEPS; k <= STEPS; k++) {
          const x = (k / STEPS) * Math.PI;
          const far = 2 * Math.sin(x / 2); // straight through, radii
          const w = Math.exp((-far * far) / (2 * s * s));
          sum += Math.max(0, Math.cos(at + x)) * w;
          all += w;
        }
        data[n++] = Math.round((sum / all) * 255);
      }
    }
  skinTable = new THREE.DataTexture(data, SKIN_W, SKIN_H, THREE.RGFormat);
  skinTable.magFilter = skinTable.minFilter = THREE.LinearFilter;
  skinTable.needsUpdate = true;
  return skinTable;
}
/** How far toward blush pink the light in a skin leans from the skin's own color. */
const BLOOD = 0.25;
/** How much the colors part in how far they spread: what tints the edge of the lit side. */
const HUE = 0.35;
class SkinLight extends Physical {
  constructor(
    private readonly scatter: any,
    private readonly curvature: any,
  ) {
    super();
  }
  direct(input: any) {
    plainDirect(this, input, (nl) => {
      // (the table's ends are at the middle of its outer texels)
      const uv = vec2(
        nl.mul((SKIN_W - 1) / (2 * SKIN_W)).add(0.5),
        this.curvature.mul((SKIN_H - 1) / SKIN_H).add(0.5 / SKIN_H),
      );
      const both = texture(skinFalloff(), uv).level(float(0));
      return mix(vec3(both.r), vec3(both.g), this.scatter);
    });
  }
}
/** The skin color's spread of whichever skin is drawn: one node for them all, as a node of its own is a shader of its own. */
const uScatter = uniform(new THREE.Color()).onObjectUpdate(
  ({ material }) => (material as SkinMaterial).scatter,
);
/**
 * How curved a skin is, 0 flat to 1 as tight as a nose's tip (the same few nodes for every material, for the same
 * reason). sheet: from the geometry's own.
 */
export const SKIN_CURVE = {
  plain: float(0.5),
  thin: float(0.8), // (fingers)
  sheet: attribute("curvature", "float"),
};
/**
 * A plain material lit as skin, each color of the light spreading as far as that skin has of it. A class of its own,
 * not a setting on one material: clone() makes another of the same class, and takes these two along.
 */
export class SkinMaterial extends THREE.MeshStandardNodeMaterial {
  static readonly type = "SkinMaterial";
  readonly scatter = new THREE.Color();
  curvature: any = SKIN_CURVE.plain;
  constructor(
    values?: THREE.MeshStandardNodeMaterialParameters,
    skin?: THREE.Color,
  ) {
    super(values);
    if (!skin) return;
    const c = this.scatter;
    c.copy(skin).lerp(new THREE.Color("#ff4f74"), BLOOD);
    // (about halfway between the two spreads, each color a little to its side)
    c.multiplyScalar(HUE / Math.max(c.r, c.g, c.b, 1e-3));
    c.addScalar((1 - HUE) / 2);
  }
  setupLightingModel(): any {
    return skinWanted()
      ? new SkinLight(uScatter, this.curvature)
      : super.setupLightingModel();
  }
}

export function addSharedLights(scene: THREE.Scene) {
  shareLighting();
  scene.add(sharedPoint);
  addLampLights(scene);
}

export { claimSpot, claimBeam, lampEye, glowFade };

/** The brightest claim this frame wins. distance 0: unlimited. tail: what of the claimer's own is in the way. */
export function claimPoint(
  pos: THREE.Vector3,
  color: THREE.ColorRepresentation,
  intensity: number,
  distance: number,
  tail: Tail | null = null,
) {
  if (intensity <= pointI) return;
  pointI = intensity;
  pointD = distance;
  pointTail = tail;
  pointPos.copy(pos);
  pointCol.set(color);
}

let flashI = 0;
const flashPos = new THREE.Vector3();
const flashCol = new THREE.Color();
/** A flash of lightning, `off` m away: how brightly it lights the camera's surroundings. The light is its for as long as nothing near by shines more. */
export function claimFlash(
  pos: THREE.Vector3,
  color: THREE.Color,
  lit: number,
  off: number,
) {
  flashI = lit * off * off;
  flashPos.copy(pos);
  flashCol.copy(color);
  flashLit = lit;
}
let flashLit = 0;
const NEAR = 20; // m that what else has the light is taken to be from what it lights

export function applySharedLights() {
  applyLampLights();
  if (flashLit > pointI / NEAR ** 2) {
    pointI = flashI;
    pointD = 0;
    pointTail = null;
    pointPos.copy(flashPos);
    pointCol.copy(flashCol);
  }
  flashLit = 0;
  sharedPoint.intensity = pointI;
  if (pointI) {
    sharedPoint.position.copy(pointPos);
    sharedPoint.color.copy(pointCol);
    sharedPoint.distance = pointD;
  }
  uPoint.value.copy(sharedPoint.color).multiplyScalar(pointI);
  uFrom.value.copy(sharedPoint.position);
  uTailR.value = pointTail?.r ?? 0;
  if (pointTail) {
    uTail.value.copy(pointTail.at);
    uAxis.value.copy(pointTail.axis);
  }
  pointTail = null;
  pointI = 0;
}
