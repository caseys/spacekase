import * as THREE from "three/webgpu";
import {
  abs,
  cameraPosition,
  cos,
  dot,
  float,
  max,
  mix,
  mx_noise_float,
  normalize,
  positionLocal,
  positionWorld,
  reflect,
  sin,
  smoothstep,
  sqrt,
  uniform,
  vec3,
} from "three/tsl";
import { Q } from "../quality";
import type { Vec3 } from "../sim/vec";

type Node = any;

/** The shields of other players' ships that are near enough to meet: soap bubbles round them. */
export class Bubbles {
  readonly group = new THREE.Group();
  private readonly ball = new THREE.SphereGeometry(1, 32, 16);
  /** For all the bubbles, set each frame. */
  private readonly time = uniform(0);
  private readonly up = uniform(new THREE.Vector3(0, 1, 0));
  private readonly air = uniform(0);
  private readonly sun = uniform(new THREE.Vector3(1, 0, 0));
  /** One for each level and strength, made when first drawn. */
  private readonly skins = new Map<string, THREE.MeshBasicNodeMaterial>();
  private skin(level: number, dome: boolean) {
    const key = `${level}${dome}`;
    let m = this.skins.get(key);
    if (!m) this.skins.set(key, (m = this.film(level, dome)));
    return m;
  }
  /** A soap film: light added at the rim, clear in the middle. */
  private film(level: number, dome: boolean) {
    const t = this.time;
    // (The meshes are never turned, so a point on the unit ball is its own normal.)
    const p: Node = positionLocal;
    const n: Node = normalize(positionLocal);
    const view: Node = normalize(cameraPosition.sub(positionWorld));
    const nv: Node = abs(dot(n, view)).min(1);

    // How thick the film is, nm: it drains, thin at the top, and swirls slowly.
    let swirl: Node = sin(p.x.mul(3).add(p.y.mul(2)).add(t.mul(0.3)))
      .mul(sin(p.z.mul(4).sub(p.y.mul(3)).sub(t.mul(0.2))))
      .mul(0.5);
    let bands: Node = float(0);
    if (level > 0) {
      const one: Node = mx_noise_float(
        p.mul(2.2).add(vec3(0, t.mul(0.08), t.mul(0.05))),
      );
      swirl = swirl.mul(0.5).add(one);
      if (level > 1) {
        const two: Node = mx_noise_float(
          p
            .mul(4.5)
            .add(one.mul(1.5))
            .sub(vec3(t.mul(0.06), 0, 0)),
        );
        swirl = swirl.add(two.mul(0.5));
        bands = sin(one.add(two.mul(0.5)).mul(12)).mul(70);
      }
    }
    const low: Node = float(0.5).sub(dot(n, this.up).mul(0.5));
    const d: Node = max(
      low.mul(690).add(10).mul(swirl.mul(0.5).add(1)).add(bands.mul(low)),
      0,
    );

    // Thin-film colour: the light off the two faces of the film interferes, by colour.
    const cosIn: Node = sqrt(
      float(1).sub(float(1).sub(nv.mul(nv)).div(1.7689)),
    );
    const wave: Node = d.mul(cosIn).mul(4 * Math.PI * 1.33);
    const film: Node = vec3(0.5)
      .sub(cos(vec3(wave).div(vec3(650, 510, 475))).mul(0.5))
      .mul(smoothstep(20, 60, d));

    // Schlick for water, with a little left in the middle.
    const fresnel: Node = float(1).sub(nv).pow(5).mul(0.98).add(0.02);

    // A film shows only what it mirrors: the sky above (none where there is no air), the ground or the
    // world below as lit by the sun, and a little so a shield is always seen, even in the dark.
    const mirror: Node = reflect(view.negate(), n);
    const day: Node = smoothstep(-0.15, 0.3, dot(this.up, this.sun));
    const env: Node = mix(
      vec3(0.32, 0.34, 0.36).mul(day.mul(0.9).add(0.1)),
      vec3(0.4, 0.62, 1).mul(this.air).mul(day.mul(0.8).add(0.2)),
      smoothstep(-0.2, 0.3, dot(mirror, this.up)),
    ).add(0.06);
    const glint: Node = max(dot(mirror, this.sun), 0).pow(400);

    const light: Node = film
      .mul(env)
      .mul(fresnel.mul(1.6).add(0.03))
      .add(env.mul(fresnel).mul(0.15))
      .add(mix(vec3(1), film, 0.5).mul(glint).mul(1.2));
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    m.colorNode = light;
    // Over a base: fainter, as one stands inside one's own.
    m.opacityNode = float(dome ? 0.5 : 1);
    return m;
  }
  /** up: away from the world's middle; air: 0 in space, 1 as at sea level; sun: the way to it. */
  update(
    list: { at: Vec3; r: number; dome?: boolean }[],
    place: (o: THREE.Object3D, world: Vec3) => void,
    up: Vec3,
    air: number,
    sun: THREE.Vector3,
  ) {
    this.time.value = performance.now() / 1000;
    this.up.value.set(up[0], up[1], up[2]);
    this.air.value = air;
    this.sun.value.copy(sun);
    // (Asked each frame: a headset changes the level without telling the listeners.)
    const level = Q().bubble;
    while (this.group.children.length < list.length)
      this.group.add(new THREE.Mesh(this.ball));
    this.group.children.forEach((m, i) => {
      const s = list[i];
      m.visible = !!s;
      if (s) {
        (m as THREE.Mesh).material = this.skin(level, !!s.dome);
        place(m, s.at);
        m.scale.setScalar(s.r);
      }
    });
  }
}
