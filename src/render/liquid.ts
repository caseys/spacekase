/**
 * Soft blobs made into liquid (the old trick: metaballs on the screen). Each blob in the liquid pass adds a little
 * cover; here the picture is read back as a density, and shown only where enough of it has gathered, so that blobs that
 * come together fuse with a neck and those that drift apart pinch off. A bright rim, a glint from above, and a wobble
 * of where it is read make it look wet. What is behind it shows through a little bent and blurred.
 */
import {
  cos,
  float,
  If,
  length,
  max,
  mix,
  screenSize,
  sin,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import {
  Color,
  Vector2,
  Vector3,
  type Camera,
  type DirectionalLight,
  type PointLight,
  type SpotLight,
} from "three/webgpu";

type Node = any;
/** One blob, q from -0.5 to 0.5 across its sprite: it fades out smoothly to nothing (Wyvill's curve). */
export function blobAt(q: Node): Node {
  const d = length(q).mul(2);
  return d.mul(d).oneMinus().max(0).pow(3);
}
/** 1: clear water, which more shows through (padFx.ts); 0: what leaks. */
export const CLARITY = uniform(0);
/**
 * What lights it (lightLiquid, below). The side of the liquid toward that is the bright one, in its color. With nothing
 * to speak of the light is from above, on the left.
 */
const uLampAt = uniform(new Vector2(0.5, 0.5)); // a lamp or a fire, on the screen, as uv
const uSunWay = uniform(new Vector2()); // the way to the sun, on the screen
const uShare = uniform(0); // how much of the two is the lamp's, 0..1
const uLit = uniform(0); // how much of all its light they are, 0..1
const uHue = uniform(new Color(1, 1, 1));
/** The density a surface shows at, and how soft its edge is. */
const AT = 0.5;
const SOFT = 0.12;

/**
 * `under` with the liquid in `tex` (premultiplied color; alpha is what still shows through) over it, at uv. `behind` is
 * the world's own picture, read again to blur what the liquid covers.
 */
export function liquidOver(
  tex: Node,
  uv: Node,
  under: Node,
  behind: Node,
): Node {
  // (out of step from place to place, or drops side by side sway as one)
  const wob = vec2(
    sin(
      uv.y
        .mul(90)
        .add(time.mul(6))
        .add(sin(uv.x.mul(53)).mul(2.5)),
    ),
    cos(
      uv.x
        .mul(70)
        .sub(time.mul(5))
        .add(sin(uv.y.mul(31)).mul(2.5)),
    ),
  ).mul(0.0022);
  const at = uv.add(wob);
  const thick = (p: Node) => max(tex.sample(p).a, 1e-4).log().negate();
  const here = tex.sample(at);
  const f = max(here.a, 1e-4).log().negate().toVar();
  const cover = smoothstep(AT - SOFT, AT + SOFT, f);
  const color = here.rgb.div(max(float(1).sub(here.a), 1e-3));
  // (which way the surface slopes, from a few pixels over)
  const px = vec2(4, 4).div(screenSize);
  const dx = thick(at.add(vec2(px.x, 0)))
    .sub(f)
    .toVar();
  const dy = thick(at.add(vec2(0, px.y)))
    .sub(f)
    .toVar();
  const rim = float(1).sub(smoothstep(AT, AT + 0.9, f));
  const lamp = uLampAt.sub(uv).mul(vec2(screenSize.x.div(screenSize.y), 1));
  const way = mix(uSunWay, lamp.div(length(lamp).max(0.02)), uShare);
  // (how far the surface leans to the light: it gets thinner that way)
  const toLight = vec2(dx, dy)
    .dot(way.div(length(way).max(0.05)))
    .mul(-1.4);
  const glint = mix(
    smoothstep(0.08, 0.5, dx.add(dy)).mul(0.45),
    smoothstep(0.04, 0.45, toLight).mul(0.9),
    uLit,
  );
  const shade = mix(
    float(1),
    smoothstep(-0.4, 0.3, toLight).mul(0.65).add(0.5),
    uLit,
  );
  // (all of it takes the light's color, its glints the most)
  const lit = color
    .mul(mix(vec3(1), uHue, uLit.mul(0.7)))
    .mul(rim.mul(mix(0.8, 0.3, CLARITY)).add(0.75))
    .mul(shade)
    .add(
      color
        .add(0.4)
        .mul(mix(vec3(1), uHue, uLit))
        .mul(glint),
    );
  // (four reads of what is behind, only where there is liquid: bent by the slope, and more blurred the thicker it is.
  // Only the difference is added, which leaves the air and the clouds already laid over it as they were)
  const seen = vec3(under).toVar();
  If(cover.greaterThan(0), () => {
    // (a level named, as reads inside a branch must be; these texture nodes drop it if it is chained)
    const read = (p: Node): Node => {
      const n = behind.sample(p);
      n.levelNode = float(0);
      return n.rgb;
    };
    const mid = uv.add(vec2(dx, dy).clamp(-1, 1).mul(px).mul(3));
    const r = px.mul(float(1.6).sub(rim));
    const soft = read(mid.add(r))
      .add(read(mid.sub(r)))
      .add(read(mid.add(vec2(r.x, r.y.negate()))))
      .add(read(mid.sub(vec2(r.x, r.y.negate()))))
      .mul(0.25);
    seen.assign(max(seen.add(soft.sub(read(uv))), 0));
  });
  // (thin in the middle, so that the ship shows through; its edge holds the shape)
  const most = mix(
    mix(float(0.55), float(0.85), rim),
    mix(float(0.36), float(0.5), rim),
    CLARITY,
  );
  return mix(seen, lit, cover.mul(most));
}

/** Where liquid is this frame (in the scene), and whose: of several the first of these is lit rightly, the rest nearly. */
const OF = ["splash", "pad", "leak"] as const;
const wetAt = new Vector3();
let wetOf: number = OF.length;
export function liquidAt(p: Vector3, of: (typeof OF)[number]) {
  const i = OF.indexOf(of);
  if (i >= wetOf) return;
  wetOf = i;
  wetAt.copy(p);
}
/** By the same, how strongly a light of 1 candela there shines at that place. */
const lampPos = new Vector3();
const lampWay = new Vector3();
function shines(l: PointLight | SpotLight) {
  l.getWorldPosition(lampPos);
  const d = lampPos.distanceTo(wetAt);
  if (l.distance && d > l.distance) return 0;
  let k = 1 / (d ** l.decay + 280); // (a fire is metres wide, and so is the water)
  if ("target" in l) {
    l.target.getWorldPosition(lampWay).sub(lampPos).normalize();
    const off = lampWay.angleTo(lampPos.clone().sub(wetAt).negate());
    k *= Math.max(0, Math.min(1, (l.angle * 1.3 - off) / (l.angle * 0.5)));
  }
  return k;
}
/** The lamp that lit it last, from the liquid, m; eased, so that one lamp taking over from another doesn't jump. */
const from = new Vector3();
const hue = new Color();
const DAY = new Color(1, 0.96, 0.88);
let last = 0;
/** Each frame, once all lights are set and the camera is where it will be: the sun, or the strongest of the lamps. */
export function lightLiquid(
  camera: Camera,
  sun: DirectionalLight,
  sunDir: Vector3,
  lamps: readonly (PointLight | SpotLight)[],
) {
  if (wetOf === OF.length) return;
  wetOf = OF.length;
  let most = 0;
  let best: PointLight | SpotLight | null = null;
  hue.setRGB(0, 0, 0);
  for (const l of lamps) {
    if (l.intensity <= 0) continue;
    const e = l.intensity * shines(l);
    hue.r += l.color.r * e;
    hue.g += l.color.g * e;
    hue.b += l.color.b * e;
    if (e > most) [most, best] = [e, l];
  }
  const now = performance.now();
  const ease = 1 - Math.exp(-(now - last) / 80);
  last = now;
  let lamp = most / (most + 1);
  if (best) {
    best.getWorldPosition(lampPos).sub(wetAt);
    if (uLit.value * uShare.value < 0.05) from.copy(lampPos);
    else from.lerp(lampPos, ease);
    lampPos.copy(from).add(wetAt).applyMatrix4(camera.matrixWorldInverse);
    if (lampPos.z > -0.5)
      lamp = 0; // (behind the eye)
    else {
      lampPos.applyMatrix4(camera.projectionMatrix);
      uLampAt.value.set((lampPos.x + 1) / 2, (1 - lampPos.y) / 2);
      hue.multiplyScalar(1 / Math.max(hue.r, hue.g, hue.b, 0.01));
    }
  } else lamp = 0;
  // (straight ahead or behind the eye the sun has no side to be on)
  lampWay.copy(sunDir).transformDirection(camera.matrixWorldInverse);
  uSunWay.value.set(lampWay.x, -lampWay.y);
  const aside = Math.min(1, uSunWay.value.length() / 0.5);
  uSunWay.value.normalize();
  const day = 0.6 * Math.min(1, sun.intensity / 3.2) * aside * (1 - lamp);
  uLit.value = lamp + day;
  uShare.value = lamp / Math.max(lamp + day, 1e-3);
  uHue.value.copy(DAY).lerp(hue, uShare.value);
}
