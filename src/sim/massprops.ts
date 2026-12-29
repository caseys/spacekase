import { add, cross, scale, sub, type Vec3 } from "./vec";

/**
 * Rigid-body bookkeeping for a stack: centre of mass, moments of inertia, and the force and torque a set
 * of engines puts on it. Pure maths on craft-space numbers (+Y up the stack), shared by the builder (to
 * show thrust balance) and, next, by the flight model (to turn off-centre thrust into rotation).
 */
/** One lump of mass modelled as a solid cylinder, centred at c. */
export interface MassItem {
  m: number;
  c: Vec3;
  r: number;
  h: number;
  /** Which way it lies, unit length (default: along the stack). */ axis?: Vec3;
}
export interface MassProps {
  m: number;
  com: Vec3;
  /** principal moments about the CoM (kg·m²): [x pitch, y roll, z yaw] */ I: Vec3;
}

const ALONG: Vec3 = [0, 1, 0];
/** A cylinder's moment about an axis that has u of its own in it. */
const about = (lat: number, ax: number, u: number) => lat + (ax - lat) * u * u;

/** Makes nothing but its answer: asked each step an engine burns. */
export function massProps(items: MassItem[]): MassProps {
  let m = 0;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const i of items) {
    m += i.m;
    x += i.c[0] * i.m;
    y += i.c[1] * i.m;
    z += i.c[2] * i.m;
  }
  if (m <= 0) return { m: 0, com: [0, 0, 0], I: [1, 1, 1] };
  x *= 1 / m;
  y *= 1 / m;
  z *= 1 / m;
  const I: Vec3 = [0, 0, 0];
  for (const i of items) {
    const dx = i.c[0] - x;
    const dy = i.c[1] - y;
    const dz = i.c[2] - z;
    const lat = ((3 * i.r * i.r + i.h * i.h) / 12) * i.m; // about a diameter
    const ax = 0.5 * i.m * i.r * i.r; // about the cylinder axis
    const u = i.axis ?? ALONG;
    I[0] += about(lat, ax, u[0]) + i.m * (dy * dy + dz * dz);
    I[1] += about(lat, ax, u[1]) + i.m * (dx * dx + dz * dz);
    I[2] += about(lat, ax, u[2]) + i.m * (dx * dx + dy * dy);
  }
  return { m, com: [x, y, z], I };
}

/** An engine as the dynamics sees it: where it pushes from, which way, how hard (N). */
export interface Thruster {
  pos: Vec3;
  dir: Vec3;
  thrust: number;
}

/** Net force and the torque it makes about `com` (N, N·m). Zero torque = thrust through the centre of mass. */
export function thrustLoads(ts: Thruster[], com: Vec3) {
  let F: Vec3 = [0, 0, 0];
  let tau: Vec3 = [0, 0, 0];
  for (const t of ts) {
    const f = scale(t.dir, t.thrust);
    F = add(F, f);
    tau = add(tau, cross(sub(t.pos, com), f));
  }
  return { F, tau };
}
