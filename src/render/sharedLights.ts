import * as THREE from "three/webgpu";
import {
  Fn,
  acos,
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
  select,
  smoothstep,
  uniform,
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
/**
 * What lights a cabin that stands in the world: the sun (which has shadows), the sky and its own lamp (main.ts and
 * cockpit.ts add them). The pad's floodlights and the lamps on ships have no shadows: they would shine through its walls.
 */
export const indoorLightList: THREE.Light[] = [];
let indoorLights: ReturnType<typeof lights> | null = null;
/** on: lit as a cabin in the world is. Off: by the lights of the scene it is in. */
export function indoors(o: THREE.Object3D, on = true) {
  const by = on ? (indoorLights ??= lights(indoorLightList)) : null;
  o.traverse((x) => {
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
const uPoint = uniform(new THREE.Color(0));
const uFrom = uniform(new THREE.Vector3());
const FADE = 1.2; // radii up the hull to where none is left
const MOST = 12; // the most light that reaches the hull: a flame is metres across, and a point this near would burn it white
const uTail = uniform(new THREE.Vector3());
const uAxis = uniform(new THREE.Vector3(0, 1, 0));
const uTailR = uniform(0);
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
onLampLights((l) => groundLightList.push(...l));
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

export function addSharedLights(scene: THREE.Scene) {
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
