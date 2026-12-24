type Node = any;
import { dot, exp, max, mix, smoothstep, vec3 } from "three/tsl";

/**
 * The cheap analytic day sky, shared by the backdrop and the water's reflection of it: the blue gradient, the sun's round glow,
 * and the orange low-sun glow. d: direction looked along, up: local up, sun: direction to the sun (all world space, unit).
 * `dusk` still wants its own fade-in (uAir, smoothstep of the sun's height) from the caller.
 */
export function skyParts(d: Node, up: Node, sun: Node) {
  const mu = dot(d, sun);
  const h = dot(d, up);
  const sunUp = dot(sun, up);
  const low = exp(sunUp.mul(sunUp).mul(-45));
  const toSun = max(mu, 0);
  const day = mix(
    vec3(0.4, 0.62, 0.9),
    vec3(0.04, 0.14, 0.5),
    smoothstep(-0.02, 0.6, h).pow(0.55),
  );
  const dusk = vec3(1.1, 0.5, 0.2)
    .mul(low)
    .mul(exp(max(h, 0).mul(-5)))
    .mul(toSun.pow(3).mul(0.85).add(0.12));
  const round = vec3(1, 0.92, 0.78).mul(
    toSun.pow(60).mul(0.35).add(toSun.pow(6).mul(0.12)),
  );
  return { day, dusk, round, sunUp };
}
