import * as THREE from "three/webgpu";
import { WorldPicture } from "./worldPicture";
import { paletteOf } from "./worldColors";
import { VIVID, strongly } from "./vivid";
import {
  clamp,
  color,
  cos,
  cross,
  dot,
  float,
  length,
  mix,
  normalView,
  normalWorld,
  normalize,
  positionLocal,
  positionViewDirection,
  pow,
  sin,
  smoothstep,
  texture3D,
  uniform,
  vec3,
} from "three/tsl";
import type { Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { setTurn } from "./turn";
import { ringShade } from "./ringShadow";
import { cloudShape } from "./sky";
import { SUN_DIR } from "./terrain";
import { pixelSize } from "./groundNoise";
import { comesLater } from "./ahead";

type Node = any;

/**
 * A gas giant: no ground, just a banded, flowing sphere lit by the sun. Colour bands of uneven width by
 * latitude, bent by the clouds' tiling noise read a few times, each read bending where the next is taken:
 * curls and eddies where bands shear past each other, long streaks, small ovals, a great storm the bands
 * flow round, and a soft bright rim. Each world gets its own bands. Cheap enough to draw always; placed
 * like the terrain bodies (floating origin) and turned by its spin.
 */
export class GasGiant {
  readonly mesh: THREE.Mesh;
  private ringCentre: THREE.Vector3 | null = null;
  /** How strong the sunlight is, at most full: none between the stars. Not the ship's eclipse. */
  private readonly uLight = uniform(1);
  constructor(
    scene: THREE.Object3D,
    private readonly body: Body,
  ) {
    const mat = comesLater(
      new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 }),
    );
    const pal = paletteOf(body);
    const dir = normalize(positionLocal);
    const { colour, shade } = flow(dir, body);
    let c: any = colour(pal);
    if (body.paint?.picture) c = new WorldPicture(body, 4096).at(dir);
    let paint: any = vec3(c).mul(shade);
    strongly(mat, VIVID.land);
    const rings = ringShade(body);
    if (rings) {
      paint = paint.mul(rings.light);
      this.ringCentre = rings.centre;
    }
    mat.colorNode = paint;
    // Soft haze at the limb, only where the sun shines on it.
    const rim = pow(
      float(1).sub(clamp(dot(normalView, positionViewDirection), 0, 1)),
      3,
    );
    const sunlit = smoothstep(-0.1, 0.25, dot(normalWorld, SUN_DIR));
    mat.emissiveNode = color(0xd8c7a0)
      .mul(rim)
      .mul(sunlit)
      .mul(this.uLight)
      .mul(0.1);
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), mat);
    this.mesh.scale.setScalar(body.radius);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
  /** bodyRel: the centre in render space (doubles in, floats out); visible: false hides it (too small to matter). */
  place(bodyRel: Vec3, spinAngle: number, visible: boolean, sunShare: number) {
    this.mesh.visible = visible;
    if (!visible) return;
    this.uLight.value = Math.min(1, sunShare);
    this.mesh.position.set(bodyRel[0], bodyRel[1], bodyRel[2]);
    this.ringCentre?.set(bodyRel[0], bodyRel[1], bodyRel[2]);
    setTurn(this.mesh, this.body, spinAngle);
  }
}

// One turn for each read of the noise, none lining up with another or with the planet: axis and angle.
const TURNS = [
  [1, 2, 3, 1],
  [3, -1, 2, 2.3],
  [-2, 3, 1, 0.7],
  [2, 1, -3, 1.7],
  [-1, -3, 2, 2.9],
].map(
  ([x, y, z, a]) =>
    new THREE.Matrix4().makeRotationAxis(
      new THREE.Vector3(x, y, z).normalize(),
      a,
    ).elements,
);

/** The bands, streaks, ovals and great storm at dir (from the middle; y to the pole). shade: a slight light and dark. */
function flow(dir: Node, body: Body) {
  /** 0..1, the same for a world every time. */
  const own = (i: number) => {
    const x = Math.sin(body.id * 12.9898 + i * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const noise = cloudShape();
  const perPixel = pixelSize().div(body.radius); // radians of the ball
  /**
   * The i-th read, about -1..1: `s` tiles to a radius, `stretch` times finer north to south than east to west.
   * It fades to nothing as its features get finer than a pixel, so it doesn't glitter.
   */
  const read = (i: number, p: Node, s: number, stretch: number): Node => {
    const q = p.mul(vec3(s, s * stretch, s));
    const m = TURNS[i];
    const turned = vec3(
      dot(q, vec3(m[0], m[4], m[8])),
      dot(q, vec3(m[1], m[5], m[9])),
      dot(q, vec3(m[2], m[6], m[10])),
    ).add(vec3(own(i), own(i + 5), own(i + 10)));
    const size = 1 / (4 * s * stretch);
    return texture3D(noise, turned)
      .level(float(0))
      .x.sub(0.45) // its middle value
      .mul(4)
      .mul(smoothstep(0.7 * size, 0.12 * size, perPixel));
  };

  // The great storm: an oval. Round it the coordinates are drawn in, so the bands part, and swirled.
  const spot = normalize(vec3(0.3, -0.32, 0.9));
  const size = 0.2 + 0.07 * own(21);
  const off = dir.sub(spot);
  const away = length(off.mul(vec3(1, 1.7, 1)));
  const bell = away
    .div(1.4 * size)
    .pow2()
    .negate()
    .exp();
  const drawn = dir.sub(off.mul(bell.mul(0.4)));
  const swirl = bell.mul(1.8);
  const q = drawn
    .mul(cos(swirl))
    .add(cross(spot, drawn).mul(sin(swirl)))
    .add(spot.mul(dot(spot, drawn).mul(float(1).sub(cos(swirl)))))
    .toVar();

  // Bands: three waves of latitude that don't line up, so their widths and strengths vary.
  const count = 0.8 + 0.45 * own(20);
  const bands = (lat: Node): Node[] => {
    const w = lat.add(sin(lat.mul(7).add(own(22) * 6.3)).mul(0.05));
    return [11, 19, 37].map((f, i) =>
      sin(w.mul(f * count).add(own(23 + i) * 6.3)),
    );
  };
  // Each broad read bends where the next, finer one is taken.
  const a = read(0, q, 0.55, 2.2).toVar();
  const calm = smoothstep(0.95, 0.55, q.y.abs()); // little stirs toward the poles
  const [s1, s2] = bands(q.y);
  // Where neighbouring bands meet the wind shears; a band's middle runs smooth.
  const shear = smoothstep(0.8, 0.1, s1.mul(0.65).add(s2.mul(0.35)).abs()).mul(
    calm,
  );
  const qb = q.add(vec3(a.mul(0.1), a.mul(0.02), a.mul(-0.1))).toVar();
  const b = read(1, qb, 1.3, 2.5).toVar();
  const qc = qb.add(vec3(b.mul(0.08), b.mul(0.03), b.mul(-0.08))).toVar();
  const eddy = read(2, qc, 3, 2.6).toVar();
  const streak = read(3, qc.add(vec3(0, eddy.mul(0.008), 0)), 1.6, 11).toVar();
  const lat = q.y
    .add(calm.mul(a.mul(0.02).add(streak.mul(0.006))))
    .add(shear.mul(b.mul(0.05).add(eddy.mul(0.022))));
  const [b1, b2, b3] = bands(lat);
  // Small ovals, in some latitudes only.
  const oval = read(4, q.add(vec3(b.mul(0.012), 0, b.mul(-0.012))), 2.4, 1.7);
  const zone = smoothstep(0.1, 0.5, sin(q.y.mul(9).add(own(26) * 6.3))).mul(
    calm,
  );
  const ragged = away.add(eddy.mul(0.025)).add(b.mul(0.015));

  const colour = (pal: { light: number; dark: number; rock: number }) => {
    const cream = color(0xf5ecd2);
    let c: Node = mix(
      color(pal.light),
      color(pal.dark),
      smoothstep(
        -0.35,
        0.45,
        b1.mul(0.65).add(b2.mul(0.35)).add(streak.mul(0.3)),
      ),
    );
    c = mix(
      c,
      color(pal.rock),
      smoothstep(
        0.3,
        0.95,
        b2.mul(0.6).add(b3.mul(0.4)).add(eddy.mul(0.25)),
      ).mul(0.85),
    );
    c = mix(
      c,
      cream,
      smoothstep(0.35, 0.95, b3.sub(b1).mul(0.5).add(streak.mul(0.35))).mul(
        0.75,
      ),
    );
    // Each oval with a darker edge.
    c = mix(
      c,
      color(pal.rock),
      smoothstep(0.55, 0.78, oval).mul(zone).mul(0.5),
    );
    c = mix(c, cream, smoothstep(0.74, 1, oval).mul(zone).mul(0.85));
    // The storm's pale collar, then the storm.
    c = mix(
      c,
      cream,
      smoothstep(0.1 * size, 0, ragged.sub(1.15 * size).abs()).mul(0.6),
    );
    return mix(
      c,
      color(0xb4502e),
      smoothstep(1.05 * size, 0.45 * size, ragged).mul(
        float(0.8).add(streak.mul(0.15)).add(eddy.mul(0.1)),
      ),
    );
  };
  return {
    colour,
    shade: float(0.95).add(streak.mul(0.07)).add(eddy.mul(0.03)),
  };
}
