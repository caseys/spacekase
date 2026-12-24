/**
 * galaxyPaint.ts: the galaxy as a picture: two arms of stars wound round the middle. Painted once on a plain canvas, so it is the
 * same whatever draws the game; the page (ui/galaxyView.ts) and the table in the headset (vrStars.ts) both use it.
 */
import { AU_M } from "../sim/bodies";
import { MIDDLE, RING_UP } from "../sim/galaxy";
import { cross, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";

/** How far from the middle Helios is, m. */
export const RING = len(MIDDLE) * AU_M;
/** Where a place (m from Helios) is in the galaxy, m from its middle: to the right, up, and toward us. */
export function inRing(p: Vec3): Vec3 {
  const mid = scale(MIDDLE, AU_M);
  // Seen from our side: Helios is nearest.
  const toUs = norm(sub(scale(mid, -1), scale(RING_UP, -dot(mid, RING_UP))));
  const d = sub(p, mid);
  return [dot(d, cross(RING_UP, toUs)), dot(d, RING_UP), dot(d, toUs)];
}

/** Chance numbers that are the same each time. */
function dice(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A soft spot of light, to be stamped. */
function puffOf(color: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const soft = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  soft.addColorStop(0, color);
  soft.addColorStop(1, "transparent");
  g.fillStyle = soft;
  g.fillRect(0, 0, 64, 64);
  return c;
}
const BLUE = ["#8fb0ff", "#b9ccff", "#dfe8ff"];
const GOLD = ["#ffd9a8", "#ffc48a", "#fff0dc"];
/** How tightly the arms are wound: rad for each e-fold further out. */
const WOUND = 2.6;
/** Where the stars (m from Helios) are that stand between the two arms: how far out, against Helios, and which way, rad. */
function aside(stars: Vec3[]) {
  return stars.flatMap((p) => {
    const [x, , z] = inRing(p);
    const far = Math.hypot(x, z) / RING;
    const way = Math.atan2(z, x);
    if (far < 0.2) return [];
    // (1 or -1 in the middle of an arm)
    const off = Math.cos(way - Math.PI / 2 + WOUND * Math.log(far));
    return Math.abs(off) > 0.95 ? [] : [{ far, way }];
  });
}

/** px: how large the black hole in the middle is. */
export const middleSize = (ring: number) => Math.max(130, ring * 0.42);
/**
 * Blue outside and gold inside. ring: px, how far out our own neighborhood is; tip: how far it is tipped, its height against its
 * width; stars: the ones to go to (m from Helios), each with
 * a wisp of its own where it is in neither arm; behind: the color it is on; hole: the picture of the black hole in the middle, light on black, if it goes in too.
 */
export function paintStars(
  c: HTMLCanvasElement,
  W: number,
  H: number,
  ring: number,
  tip: number,
  stars: Vec3[],
  behind: string,
  hole?: HTMLImageElement,
) {
  const k = Math.min(2, devicePixelRatio);
  c.width = W * k;
  c.height = H * k;
  const g = c.getContext("2d")!;
  g.scale(k, k);
  g.fillStyle = behind;
  g.fillRect(0, 0, W, H);
  const chance = dice(11);
  const near = () => (chance() + chance() + chance() - 1.5) / 1.5;
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(210, 225, 255, ${chance() * 0.5})`;
    g.fillRect(chance() * W, chance() * H, 1, 1);
  }
  g.globalCompositeOperation = "lighter";
  /** A place in the arms: from the middle 0 to 1.3 rings out. */
  const place = (spread: number) => {
    const far = 0.24 + 1.06 * Math.sqrt(chance());
    const arm = chance() < 0.5 ? 0 : Math.PI;
    const loose = chance() < 0.3 ? 2.2 : 1;
    // (Turned so that an arm runs through where we are, at the bottom.)
    const a =
      Math.PI / 2 + arm - WOUND * Math.log(far) + near() * spread * loose;
    const r = far * ring;
    return {
      far,
      x: W / 2 + Math.cos(a) * r,
      y: H / 2 + Math.sin(a) * r * tip + near() * ring * 0.025,
    };
  };
  const clouds = [puffOf("#7f8fe0"), puffOf("#e0a070"), puffOf("#e070a8")];
  for (let i = 0; i < 900; i++) {
    const { far, x, y } = place(0.55);
    const size = ring * (0.05 + 0.11 * chance());
    const kind = chance() < 0.05 ? 2 : chance() < far ? 0 : 1;
    g.globalAlpha = 0.045 * Math.min(1, 1.6 - far);
    g.drawImage(clouds[kind], x - size, y - size, 2 * size, 2 * size);
  }
  const speck = (x: number, y: number, some: string[], light: number) => {
    const bright = chance() ** 5;
    g.fillStyle = some[Math.floor(chance() * 3)];
    g.globalAlpha = (0.18 + 0.8 * bright) * light;
    const size = 0.7 + 1.3 * bright;
    g.fillRect(x, y, size, size);
  };
  const many = Math.min(26_000, W * H * 0.03);
  for (let i = 0; i < many; i++) {
    const { far, x, y } = place(0.62);
    const some = chance() < 0.25 + far * 0.6 ? BLUE : GOLD;
    speck(x, y, some, Math.min(1, (1.35 - far) * 3));
  }
  // A wisp: a short piece of an arm, thinner at both ends. The more there are, the thinner each is.
  const wisps = aside(stars);
  const each =
    1900 * Math.min(1, Math.sqrt(6 / wisps.length)) * (many / 26_000);
  for (const { far, way } of wisps)
    for (let i = 0; i < each; i++) {
      const along = near() * 0.75;
      const r = ring * (far * Math.exp(-along / WOUND) + near() * 0.09);
      const x = W / 2 + Math.cos(way + along) * r;
      const y = H / 2 + Math.sin(way + along) * r * tip + near() * ring * 0.02;
      if (i % 24 === 0) {
        const size = ring * (0.05 + 0.08 * chance());
        g.globalAlpha = 0.045;
        g.drawImage(
          clouds[chance() < 0.2 ? 1 : 0],
          x - size,
          y - size,
          2 * size,
          2 * size,
        );
      } else speck(x, y, chance() < 0.75 ? BLUE : GOLD, 1);
    }
  // The glow in the middle, and the hole in it.
  const glow = puffOf("#ffb870");
  g.globalAlpha = 0.5;
  const wide = ring * 0.5;
  g.drawImage(glow, W / 2 - wide, H / 2 - wide * tip, 2 * wide, 2 * wide * tip);
  g.globalAlpha = 1;
  const size = middleSize(ring);
  g.globalCompositeOperation = "source-over";
  g.drawImage(
    puffOf("#000"),
    W / 2 - size / 4,
    H / 2 - size / 4,
    size / 2,
    size / 2,
  );
  g.globalCompositeOperation = "lighter";
  if (hole?.complete && hole.naturalWidth)
    g.drawImage(hole, W / 2 - size / 2, H / 2 - size / 2, size, size);
}
