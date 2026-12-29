import * as THREE from "three/webgpu";
import {
  color,
  dot,
  float,
  mix,
  mx_noise_float,
  normalize,
  positionLocal,
  positionWorld,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { Q } from "../quality";
import { poleOf } from "../science/radiation";
import { bodyPos, type AuroraLook, type Body } from "../sim/bodies";
import { len, sub, type Vec3 } from "../sim/vec";
import { SUN_DIR } from "./terrain";
import { comesLater } from "./ahead";

type Node = any;

/** An aurora this small on screen (radius over distance) isn't drawn. */
const SPECK = 0.002;
/** They go by the game's clock, so faster in time warp, but no more than this many times: past it they would flicker. */
const FASTEST = 30;
/** s they have been going. */
const clock = uniform(0);
const ROUND = 96;
/** How high the curtains stand, in world radii. */
const HEIGHT = 0.055;
/** Curtains round each magnetic pole, one for each layer: how far from it (rad), how far it wanders, and how it drifts (rad a second round the pole: slow, a ribbon takes minutes to change; the second layer goes the other way, a little faster). */
const LAYERS = [
  { away: 0.4, wander: 0.05, seed: 1, drift: 0.0012 },
  { away: 0.46, wander: 0.04, seed: 2.3, drift: -0.0017 },
];
const DEFAULT: AuroraLook = {
  body: [0x46ff8c, 0x28c8a0],
  low: 0xff5a96,
  top: 0x9a5cff,
};

/**
 * Auroras over the worlds that have both a magnetic field (science/radiation.ts) and air: a few curtain strips standing round each
 * magnetic pole, drawn on the night side only, with rays and patches of scrolling noise in the fragment. No ray march: a few
 * hundred vertices and a cheap shader, additive. Shown when `Q().aurora` is on. The idea of curtains whose ends fade up into
 * colour comes from "Auroral curtain" in glsl-studies (MIT), which marches a volume instead.
 */
export class Auroras {
  private readonly all: {
    body: Body;
    meshes: THREE.Mesh[];
    centre: THREE.Vector3;
  }[] = [];
  readonly group = new THREE.Group();
  private last = { t: 0, now: 0 };

  constructor(
    bodies: readonly Body[],
    scene: { add(o: THREE.Group): unknown },
  ) {
    scene.add(this.group);
    for (const b of bodies) if (b.atmosphere && b.field) this.make(b);
  }

  private make(body: Body) {
    const look = body.atmosphere?.aurora ?? DEFAULT;
    const centre = new THREE.Vector3();
    const uCentre = uniform(centre);
    const meshes = LAYERS.map((o, layer) =>
      this.layer(o, layer, look, uCentre),
    );
    meshes.forEach((m) => this.group.add(m));
    this.all.push({ body, meshes, centre });
  }

  /** One layer's curtains, round both poles. */
  private layer(
    o: (typeof LAYERS)[number],
    layer: number,
    look: AuroraLook,
    uCentre: Node,
  ) {
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (const side of [1, -1]) {
      const first = pos.length / 3;
      for (let i = 0; i <= ROUND; i++) {
        const a = (i / ROUND) * 2 * Math.PI;
        const away =
          o.away +
          o.wander *
            (Math.sin(a * 2 + o.seed) * 0.7 +
              Math.sin(a * 5 + o.seed * 3) * 0.3);
        for (let j = 0; j <= 1; j++) {
          const r = 1.003 + j * HEIGHT;
          pos.push(
            r * Math.sin(away) * Math.cos(a),
            side * r * Math.cos(away),
            r * Math.sin(away) * Math.sin(a),
          );
          uvs.push(i / ROUND, j);
        }
      }
      for (let i = 0; i < ROUND; i++) {
        const q = first + i * 2;
        idx.push(q, q + 1, q + 2, q + 2, q + 1, q + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);

    const v = uv().y;
    // The ribbon drifts round the pole (the direction round it is turned by the time), and its rays and brightness change over
    // minutes. The direction, not the angle, goes into the noise, so there is no seam.
    const turn = clock.mul(o.drift);
    const dx = positionLocal.x
      .mul(turn.cos())
      .sub(positionLocal.z.mul(turn.sin()));
    const dz = positionLocal.x
      .mul(turn.sin())
      .add(positionLocal.z.mul(turn.cos()));
    const round = normalize(vec2(dx, dz));
    const n = (k: number, z: Node) =>
      mx_noise_float(vec3(round.x.mul(k), round.y.mul(k), z))
        .mul(0.5)
        .add(0.5);
    const rays = smoothstep(0.3, 0.75, n(22, clock.mul(0.012).add(layer * 5)));
    const patches = smoothstep(
      0.35,
      0.7,
      n(3.5, clock.mul(0.004).add(7 + layer)),
    );
    // How tall the ribbon stands here: low in places, to the top in others.
    const reach = mix(
      float(0.35),
      float(1),
      n(6, clock.mul(0.006).add(21 + layer)),
    );
    // A bright lower edge, then fading away upward, sooner where the ribbon stands low.
    const edge = smoothstep(0, 0.07, v);
    const fade = float(1)
      .sub(smoothstep(0, reach, v))
      .pow(1.5);
    const height = edge.mul(fade);
    const hue = mix(
      mix(
        color(look.low),
        mix(
          color(look.body[0]),
          color(look.body[1]),
          n(9, clock.mul(0.005).add(13)),
        ),
        smoothstep(0.02, 0.2, v),
      ),
      color(look.top),
      smoothstep(0.45, 0.95, v.div(reach.max(0.35))),
    );
    // Night only: the sun below the horizon of the place under the curtain.
    const here = normalize(positionWorld.sub(uCentre));
    const night = smoothstep(0.15, -0.2, dot(here, SUN_DIR));
    const mat = comesLater(
      new THREE.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    mat.colorNode = hue.mul(
      rays.mul(0.7).add(0.3).mul(patches).mul(height).mul(night).mul(1.8),
    );
    mat.opacityNode = float(1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 3;
    return mesh;
  }

  /** Those of a world that this level shows, to have their shaders built (ahead.ts, Early). */
  of(b: Body) {
    const own = this.all.find((x) => x.body === b);
    return own?.meshes.slice(0, Q().aurora) ?? [];
  }
  /** Each aurora round its world's magnetic poles (rel: render space from the world's position). */
  update(t: number, camWorld: Vec3, rel: (p: Vec3) => Vec3) {
    const layers = Q().aurora;
    const now = performance.now() / 1000;
    const most = FASTEST * Math.min(0.1, now - this.last.now);
    clock.value += Math.max(0, Math.min(most, t - this.last.t));
    this.last = { t, now };
    for (const x of this.all) {
      const at = bodyPos(x.body, t);
      const shown =
        layers > 0 &&
        x.body.radius / Math.max(1, len(sub(camWorld, at))) > SPECK;
      x.meshes.forEach((m, i) => (m.visible = shown && i < layers));
      if (!shown) continue;
      const { up, mid } = poleOf(x.body, x.body.field!, t);
      const p = rel(at);
      x.centre.set(p[0], p[1], p[2]);
      for (const m of x.meshes) {
        m.position.set(p[0] + mid[0], p[1] + mid[1], p[2] + mid[2]);
        m.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(...up),
        );
        m.scale.setScalar(x.body.radius);
      }
    }
  }
}
