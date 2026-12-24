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

export function massProps(items: MassItem[]): MassProps {
  let m = 0;
  let com: Vec3 = [0, 0, 0];
  for (const i of items) {
    m += i.m;
    com = add(com, scale(i.c, i.m));
  }
  if (m <= 0) return { m: 0, com: [0, 0, 0], I: [1, 1, 1] };
  com = scale(com, 1 / m);
  const I: Vec3 = [0, 0, 0];
  for (const i of items) {
    const d = sub(i.c, com);
    const lat = ((3 * i.r * i.r + i.h * i.h) / 12) * i.m; // about a diameter
    const ax = 0.5 * i.m * i.r * i.r; // about the cylinder axis
    const [ux, uy, uz] = i.axis ?? [0, 1, 0];
    const about = (u: number) => lat + (ax - lat) * u * u;
    I[0] += about(ux) + i.m * (d[1] * d[1] + d[2] * d[2]);
    I[1] += about(uy) + i.m * (d[0] * d[0] + d[2] * d[2]);
    I[2] += about(uz) + i.m * (d[0] * d[0] + d[1] * d[1]);
  }
  return { m, com, I };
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
