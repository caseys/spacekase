import { type Vec3, add, cross, dot, len, scale, sub } from "./vec";

export interface Hull {
  base: Vec3;
  axis: Vec3;
  h: number;
  r0: number;
  r1: number;
  part: number;
}

export const unit = (v: Vec3, or: Vec3): Vec3 => {
  const l = len(v);
  return l > 1e-9 ? scale(v, 1 / l) : or;
};

/** Distance from a point to a part's hull (a frustum), negative inside, and the way out. */
export function gap(h: Hull, p: Vec3): { d: number; n: Vec3 } {
  const rel = sub(p, h.base);
  const y = dot(rel, h.axis);
  const side = sub(rel, scale(h.axis, y));
  const x = len(side);
  const u: Vec3 =
    x > 1e-6
      ? scale(side, 1 / x)
      : unit(cross(h.axis, [0.3, 0.1, 1]), [1, 0, 0]);
  // In the (radius, height) plane: the wall and both ends.
  const inside = y >= 0 && y <= h.h && x <= h.r0 + ((h.r1 - h.r0) * y) / h.h;
  let d = Infinity;
  let nx = 1;
  let ny = 0;
  for (const [ax, ay, bx, by, ox, oy] of [
    [h.r0, 0, h.r1, h.h, h.h, h.r0 - h.r1],
    [0, h.h, h.r1, h.h, 0, 1],
    [0, 0, h.r0, 0, 0, -1],
  ]) {
    const ex = bx - ax;
    const ey = by - ay;
    const k = Math.max(
      0,
      Math.min(
        1,
        ((x - ax) * ex + (y - ay) * ey) / Math.max(1e-9, ex * ex + ey * ey),
      ),
    );
    const dx = x - (ax + ex * k);
    const dy = y - (ay + ey * k);
    const l = Math.hypot(dx, dy);
    if (l >= d) continue;
    d = l;
    if (inside || l < 1e-6) {
      const ol = Math.hypot(ox, oy) || 1;
      nx = ox / ol;
      ny = oy / ol;
    } else {
      nx = dx / l;
      ny = dy / l;
    }
  }
  return { d: inside ? -d : d, n: add(scale(u, nx), scale(h.axis, ny)) };
}
