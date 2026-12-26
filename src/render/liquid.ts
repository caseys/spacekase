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
  vec2,
  vec3,
} from "three/tsl";

type Node = any;
/** One blob, q from -0.5 to 0.5 across its sprite: it fades out smoothly to nothing (Wyvill's curve). */
export function blobAt(q: Node): Node {
  const d = length(q).mul(2);
  return d.mul(d).oneMinus().max(0).pow(3);
}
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
  const glint = smoothstep(0.08, 0.5, dx.add(dy)).mul(0.45);
  const rim = float(1).sub(smoothstep(AT, AT + 0.9, f));
  const lit = color.mul(rim.mul(0.8).add(0.75)).add(color.add(0.4).mul(glint));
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
  return mix(seen, lit, cover.mul(mix(float(0.55), float(0.85), rim)));
}
