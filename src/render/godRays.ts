import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  clamp,
  cos,
  exp,
  float,
  interleavedGradientNoise,
  length,
  min,
  rtt,
  screenCoordinate,
  screenUV,
  select,
  sin,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";

/**
 * God rays: light and shadow that fan out from the sun, through the gaps in the clouds and past whatever else stands
 * before it. Not worked out in the air: a small picture of how much of the sky is clear (the clouds' own picture, and
 * what the scene hides) is smeared away from the sun, after the old trick for light shafts in GPU Gems 3, and laid over
 * the view. So there are none with one's back to the sun. The pass is only drawn while there is something to see.
 */
type Node = any;
const RING = 16; // looks about the sun, for how clear the sky is there on the whole
const BRIGHT = 2.7;
const DARK = 1.7;
const SIZE = 0.25; // of the screen's pixels, each way: what is smeared is soft

export class GodRays {
  private readonly uSun = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly uAspect = uniform(1);
  private readonly uSteps = uniform(16, "int");
  private readonly uMuch = uniform(0);
  private readonly uColor = uniform(new THREE.Color(1, 1, 1));
  private pass: Node = null;
  private over: Node = null;
  private scale = 0.5;
  private readonly v = new THREE.Vector3();

  /** clouds: their picture (alpha: how much light gets through); depth: of the scene, 0 where there is only sky. Gives the clouds with the rays over them. */
  build(clouds: Node, depth: Node): Node {
    const draw = Fn(() => {
      const uv = screenUV;
      const round = vec2(this.uAspect, 1);
      const way = this.uSun.sub(uv).toVar();
      const far = length(way.mul(round));
      // Toward the sun, but no farther than this: what is a screen away no longer tells.
      const go = way.mul(min(float(0.9).div(far.max(1e-3)), 1)).toVar();
      const n = float(this.uSteps);
      const jitter = interleavedGradientNoise(screenCoordinate.xy);
      // x: how clear it is there; y: whether that is known (past the edge of the view it is not); z: whether it is sky.
      const look = (p: Node) => {
        const q = clamp(p, 0.001, 0.999);
        const on = select(length(q.sub(p)).lessThan(0.002), 1, 0);
        const sky = select(depth.sample(q).x.lessThanEqual(0), 1, 0);
        return vec3(clouds.sample(q).a.mul(sky), on, sky);
      };
      const sum = vec2(0).toVar();
      Loop({ start: 0, end: this.uSteps } as Node, ({ i }: { i: Node }) => {
        const p = uv.add(go.mul(float(i).add(jitter).div(n))).toVar();
        const near = exp(length(this.uSun.sub(p).mul(round)).mul(-3.2));
        const l = look(p).toVar();
        const w = near.mul(l.y).mul(l.z.mul(0.7).add(0.3));
        sum.addAssign(vec2(l.x, 1).mul(w));
      });
      // Set against the sky all round the sun: an even sky, clear or grey, has no rays, and a broken one has light and dark.
      const all = vec2(0).toVar();
      Loop(RING, ({ i }: { i: Node }) => {
        const turn = float(i).mul((Math.PI * 2 * 5) / RING);
        const out = float(i)
          .add(1)
          .mul(0.34 / RING);
        const l = look(
          this.uSun.add(vec2(cos(turn), sin(turn)).mul(out).div(round)),
        ).toVar();
        all.addAssign(vec2(l.x, 1).mul(l.y).mul(l.z));
      });
      const ray = sum.x
        .div(sum.y.max(1e-4))
        .sub(all.x.div(all.y.max(1e-4)))
        .mul(step(1e-3, sum.y))
        .mul(step(0.5, all.y));
      return vec4(ray.mul(exp(far.mul(-1.3))), 0, 0, 1);
    });
    this.pass = rtt(draw(), null, null, {
      resolutionScale: SIZE,
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.pass.autoUpdate = false;
    // Laid into the clouds' picture, and not read by the last pass as one more: that has all the textures it may have (16).
    return (this.over = rtt(
      Fn(() => {
        const c = clouds.sample(screenUV).toVar();
        If(this.uMuch.greaterThan(0), () => {
          // (Eight looks round about, or the jitter shows as a hatching.)
          const px = vec2(1).div(vec2(this.pass.size()));
          const at = (x: number, y: number) =>
            this.pass.sample(screenUV.add(px.mul(vec2(x, y)))).r;
          const ray = at(-1.5, -0.5)
            .add(at(0.5, -1.5))
            .add(at(1.5, 0.5))
            .add(at(-0.5, 1.5))
            .add(at(-0.5, -0.5))
            .add(at(0.5, 0.5))
            .add(at(1.5, -1.5))
            .add(at(-1.5, 1.5))
            .mul(0.125)
            .mul(this.uMuch)
            .toVar();
          const light = ray.max(0).mul(BRIGHT);
          // (Evening out toward the top, or the middle of it burns white.)
          c.rgb.addAssign(
            vec3(this.uColor as Node).mul(light.div(light.mul(0.3).add(1))),
          );
          c.mulAssign(float(1).sub(ray.negate().max(0).mul(DARK)).max(0.5));
        });
        return c;
      })(),
      null,
      null,
      { resolutionScale: 0.5, depthBuffer: false, type: THREE.HalfFloatType },
    ));
  }

  /** scale: the clouds' picture's, of the screen; on: whether it is drawn. */
  follow(scale: number, on: boolean) {
    this.over.autoUpdate = on;
    if (scale !== this.scale)
      this.over.setResolutionScale((this.scale = scale));
  }
  dispose() {
    this.pass?.renderTarget.dispose();
    this.over?.renderTarget.dispose();
  }

  /** The scene's depth is of another kind now (anti-aliasing changed). */
  remake() {
    if (this.pass) this.pass._quadMesh.material.needsUpdate = true;
  }

  /** much: how strong, 0 for none; low: how low the sun stands, 0..1 (1: at the horizon). */
  update(
    camera: THREE.PerspectiveCamera,
    sun: THREE.Vector3,
    much: number,
    low: number,
  ) {
    const steps = Q().godRays;
    const v = this.v.copy(sun).transformDirection(camera.matrixWorldInverse);
    let on = 0;
    if (steps && much > 0.01 && v.z < -0.05) {
      const k = 1 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      const x = (v.x / -v.z) * (k / camera.aspect);
      const y = (v.y / -v.z) * k;
      this.uSun.value.set(x * 0.5 + 0.5, 0.5 - y * 0.5);
      on = much * (1 - THREE.MathUtils.smoothstep(Math.hypot(x, y), 1.1, 1.9));
    }
    this.uMuch.value = on > 0.01 ? on : 0;
    this.pass.autoUpdate = this.uMuch.value > 0;
    if (!on) return;
    this.uSteps.value = steps;
    this.uAspect.value = camera.aspect;
    this.uColor.value.setRGB(1, 0.9 - 0.25 * low, 0.72 - 0.38 * low);
  }
}
