import type { Thruster } from "./massprops";
import type { Vec3 } from "./vec";

/** How far every engine's push is off its axis, as a share of its thrust (about a tenth of a degree, as real engines are). */
const OFF = 0.0017;

/**
 * The small sideways push every real engine has, each its own way and always the same way: the torque it makes about
 * `com`, N·m. A ship has to steer against it (gimbal, wheels, RCS or fins) or it slowly leaves its line: the bigger the
 * engines and the farther from the centre of mass, the more steering it needs.
 */
export function misalignTorque(ts: readonly Thruster[], com: Vec3): Vec3 {
  const tau: Vec3 = [0, 0, 0];
  ts.forEach((t, i) => {
    const a = 2.4 * i + 1; // (each engine its own direction, the same every time)
    const fx = Math.cos(a) * t.thrust * OFF;
    const fz = Math.sin(a) * t.thrust * OFF;
    const [rx, ry, rz] = [
      t.pos[0] - com[0],
      t.pos[1] - com[1],
      t.pos[2] - com[2],
    ];
    tau[0] += ry * fz;
    tau[1] += rz * fx - rx * fz;
    tau[2] -= ry * fx;
  });
  return tau;
}
