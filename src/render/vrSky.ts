import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  normalize,
  output,
  positionGeometry,
  positionWorld,
  select,
  smoothstep,
  texture3D,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { FLASH } from "./lightning";
import { cloudShape, turnBig, turnSmall, type AirNodes } from "./sky";

type Node = any;

/**
 * Air and clouds for VR, where there is no sky pass (render/sky.ts): two eyes can't have a picture laid over them. Haze is
 * worked out where each thing is drawn, from how much air lies between it and the eye; clouds are one thin sheet, with the
 * weather, winds and colours of the real ones.
 */
export class VrSky {
  readonly clouds: THREE.Mesh;
  /** The middle of the planet whose air it is, scene axes. */
  readonly uMid = uniform(new THREE.Vector3());
  private readonly haze: Node;
  private shown = false;
  /** How far round the planet the sheet reaches from overhead, rad. */
  private readonly uWide = uniform(0.2);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly air: AirNodes,
  ) {
    const { uR, uRb, uHr, uBetaR, uBetaM, uAmb, uHaze, uSun, uTint, uUnder } =
      air;
    const { uCloudSize, uDens } = air;
    /** Light the air sends on at p (from the planet's middle), seen along dir. */
    const glow = (p: Node, dir: Node): Node => {
      const up = dot(normalize(p), uSun);
      const day = smoothstep(-0.12, 0.2, up);
      const low = exp(up.mul(up).mul(-40)); // the sun at the horizon: the air is orange toward it
      const to = clamp(dot(dir, uSun), 0, 1);
      return mix(
        uAmb.mul(vec3(1.25, 1.3, 1.2)),
        vec3(1.0, 0.55, 0.28),
        low.mul(to.mul(0.75).add(0.1)),
      )
        .add(vec3(1, 0.9, 0.75).mul(to.pow(8).mul(0.25)))
        .mul(day);
    };
    this.haze = Fn(() => {
      const a = cameraPosition.sub(this.uMid);
      const b = positionWorld.sub(this.uMid);
      const way = positionWorld.sub(cameraPosition);
      const far = length(way);
      const h0 = max(length(a).sub(uR), 0).div(uHr);
      const h1 = max(length(b).sub(uR), 0).div(uHr);
      // Air thins with height: what lies on a straight way from one to the other.
      const x = h1.sub(h0);
      const thin = select(
        abs(x).lessThan(0.01),
        float(1).sub(x.mul(0.5)),
        float(1)
          .sub(exp(clamp(x.negate(), -30, 30)))
          .div(x),
      );
      const much = exp(h0.negate()).mul(thin).mul(far);
      const through = exp(
        uBetaR.add(uBetaM.mul(1.2)).mul(much).mul(uHaze).negate(),
      );
      return vec4(
        output.rgb.mul(through).add(
          glow(b, way.div(max(far, 0.01)))
            .add(FLASH.mul(0.05))
            .mul(float(1).sub(through)),
        ),
        output.a,
      );
    })();

    // A cap overhead, its rings close together where one stands under them.
    const g = new THREE.CylinderGeometry(1, 0, 0, 64, 40, true);
    const p = g.attributes.position;
    const n = 65;
    for (let i = 0; i < p.count; i++) {
      const t = Math.floor(i / n) / 40;
      const f = ((i % n) / 64) * Math.PI * 2;
      p.setXYZ(i, Math.cos(f), t ** 2.2, Math.sin(f)); // y: how far out, 0..1
    }
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const at = positionGeometry.y.mul(this.uWide) as Node;
    const high = uRb.add(air.uThick.mul(0.35));
    m.positionNode = vec3(
      at.sin().mul(positionGeometry.x),
      at.cos(),
      at.sin().mul(positionGeometry.z),
    ).mul(high);
    const shape = cloudShape();
    const look = Fn(() => {
      const q = positionWorld.sub(this.uMid).toVar();
      const pf = air.toPF(q).toVar();
      const far = length(positionWorld.sub(cameraPosition));
      const cover = air.coverage(q).mul(0.92);
      const small = texture3D(
        shape,
        turnSmall(pf).div(uCloudSize.mul(9_000)).add(air.puffs),
      ).r;
      const big = texture3D(
        shape,
        turnBig(pf)
          .div(uCloudSize.mul(41_000))
          .add(vec3(0.37, 0.71, 0.13))
          .add(air.puffs.mul(0.22)),
      ).r;
      const s = mix(
        small.mul(0.6).add(big.mul(0.4)),
        big,
        smoothstep(40_000, 180_000, far),
      )
        .sub(0.5)
        .mul(1.35)
        .add(0.5);
      const d = clamp(
        s.sub(float(1).sub(cover)).div(max(cover, 0.05)),
        0,
        1,
      ).toVar();
      const up = dot(normalize(q), uSun);
      const day = smoothstep(-0.1, 0.25, up);
      const warm = mix(
        vec3(1, 0.62, 0.4),
        vec3(1, 0.98, 0.95),
        smoothstep(0, 0.3, up),
      );
      // From below the thick parts are grey; from above all of it is bright.
      const above = smoothstep(
        0,
        500,
        length(cameraPosition.sub(this.uMid)).sub(high),
      );
      const storm = air.stormy(q).toVar();
      const lit = mix(float(1).sub(d.mul(0.45)), float(0.95), above);
      const col = mix(uUnder, uTint, lit)
        .mul(warm.mul(lit).mul(0.95).add(uAmb.mul(0.2)))
        .mul(day.mul(0.97).add(0.03))
        .mul(storm.mul(mix(float(0.6), float(0.1), above)).oneMinus())
        .add(FLASH.mul(0.07))
        .add(
          vec3(0.7, 0.8, 1)
            .mul(air.flash(q))
            .mul(d.mul(0.85).add(0.15))
            .mul(1.5),
        );
      const edge = smoothstep(1, 0.93, positionGeometry.y);
      // One flies through them: no sheet right at the eye.
      const near = smoothstep(60, 900, far);
      return vec4(
        col,
        max(
          smoothstep(0, 0.4, d),
          // (Overhead rain leaves no gaps; from above and far off the clouds' own shapes show.)
          storm.mul(above.oneMinus()).mul(smoothstep(50_000, 12_000, far)),
        )
          .mul(min1(uDens.mul(0.92)))
          .mul(edge)
          .mul(near),
      );
    })();
    m.colorNode = look;
    this.clouds = new THREE.Mesh(g, m);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -1;
    this.clouds.visible = false;
    scene.add(this.clouds);
  }

  get on() {
    return this.shown;
  }
  /** Have the air and clouds, or do without. (What is seen through the air is then built anew.) */
  show(on: boolean) {
    this.shown = on;
    this.scene.fogNode = on ? this.haze : null;
    if (!on) this.clouds.visible = false;
  }

  /** mid: the planet's middle; camera: the eye (both scene axes). */
  update(mid: THREE.Vector3, camera: THREE.Vector3) {
    this.uMid.value.copy(mid);
    const up = camera.clone().sub(mid);
    const r = up.length();
    const { uR, uRb } = this.air;
    const R = uR.value as number;
    const C = uRb.value as number;
    // To where the sheet goes down behind the horizon.
    const wide =
      Math.acos(Math.min(1, R / Math.max(R, r))) +
      Math.acos(Math.min(1, R / C));
    this.uWide.value = Math.min(1.65, wide * 1.02 + 0.004);
    this.clouds.visible = this.shown && r < R * 12;
    this.clouds.position.copy(mid);
    this.clouds.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      up.divideScalar(r),
    );
  }
}
const min1 = (x: Node) => clamp(x, 0, 1);

/** [along the line from the sun (0) through the middle of the view (1), size as a share of the view, colour, strength] */
const GHOSTS: [number, number, [number, number, number], number][] = [
  [0.32, 0.05, [0.47, 0.78, 1], 0.12],
  [0.58, 0.026, [1, 0.78, 0.47], 0.18],
  [0.86, 0.08, [0.59, 1, 0.74], 0.07],
  [1.18, 0.036, [0.78, 0.55, 1], 0.14],
  [1.45, 0.13, [0.43, 0.67, 1], 0.05],
  [1.72, 0.044, [1, 0.59, 0.43], 0.1],
];
const FAR = 60_000;
/** The sun's glare in the player's own lens, for two eyes: one set of quads a long way off, which what is nearer hides. */
export class VrFlare {
  readonly mesh: THREE.Mesh;
  private readonly at: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  private shown = 0;
  constructor() {
    const n = GHOSTS.length + 2;
    const g = new THREE.BufferGeometry();
    this.at = new THREE.BufferAttribute(new Float32Array(n * 12), 3);
    this.col = new THREE.BufferAttribute(new Float32Array(n * 16), 4);
    const uv = new Float32Array(n * 8);
    const index: number[] = [];
    for (let i = 0; i < n; i++) {
      uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
      index.push(...[0, 1, 2, 0, 2, 3].map((k) => k + i * 4));
    }
    // (a cell of the picture each: the glow, the streak, the ghosts)
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 4; k++)
        uv[i * 8 + k * 2] = (Math.min(i, 2) + uv[i * 8 + k * 2]) / 3;
    g.setAttribute("position", this.at);
    g.setAttribute("color", this.col);
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(index);
    const m = new THREE.MeshBasicMaterial({
      map: picture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    m.blending = THREE.CustomBlending;
    m.blendSrc = THREE.SrcAlphaFactor;
    m.blendDst = THREE.OneFactor;
    m.blendSrcAlpha = THREE.ZeroFactor;
    m.blendDstAlpha = THREE.OneFactor;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 50;
    this.mesh.visible = false;
  }
  /** visible: 0 when a planet or the cabin is before the sun. space: 0 in thick air .. 1 in space. */
  update(
    dt: number,
    camera: THREE.Camera,
    sun: THREE.Vector3,
    visible: number,
    space: number,
  ) {
    const inv = camera.quaternion.clone().invert();
    const s = sun.clone().applyQuaternion(inv); // in the view: ahead is −z
    const out = Math.hypot(s.x, s.y) / Math.max(0.01, -s.z);
    const want =
      s.z < -0.05
        ? visible *
          (1 - THREE.MathUtils.smoothstep(out, 0.8, 1.3)) *
          (0.45 + 0.55 * space)
        : 0;
    this.shown += (want - this.shown) * Math.min(1, dt * 10);
    this.mesh.visible = this.shown > 0.01;
    if (!this.mesh.visible) return;
    const x = s.x / -s.z;
    const y = s.y / -s.z;
    const put = (
      i: number,
      k: number,
      w: number,
      h: number,
      [r, g, b]: [number, number, number],
      a: number,
    ) => {
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].forEach(([u, v], c) => {
        const p = new THREE.Vector3(
          x * (1 - k) + u * w,
          y * (1 - k) + v * h,
          -1,
        ).multiplyScalar(FAR);
        p.applyQuaternion(camera.quaternion);
        this.at.setXYZ(i * 4 + c, p.x, p.y, p.z);
        this.col.setXYZW(i * 4 + c, r, g, b, a * this.shown);
      });
    };
    put(0, 0, 0.5, 0.5, [1, 0.93, 0.8], 0.65);
    put(1, 0, 1.1, 0.02, [0.75, 0.86, 1], 0.45);
    GHOSTS.forEach(([k, size, c, a], i) => put(i + 2, k, size, size, c, a));
    this.at.needsUpdate = this.col.needsUpdate = true;
    this.mesh.position.copy(camera.position);
  }
}
/** A glow, a streak and a ghost, side by side. */
function picture() {
  const c = document.createElement("canvas");
  c.width = 384;
  c.height = 128;
  const g = c.getContext("2d")!;
  const disc = (x: number, stops: [number, number][]) => {
    const f = g.createRadialGradient(x, 64, 0, x, 64, 62);
    for (const [at, a] of stops) f.addColorStop(at, `rgba(255,255,255,${a})`);
    g.fillStyle = f;
    g.fillRect(x - 64, 0, 128, 128);
  };
  // (many stops: with few, rings show where one gives way to the next)
  disc(
    64,
    Array.from({ length: 24 }, (_, i) => {
      const r = i / 23;
      return [r, (Math.exp(-r * 7) * 0.9 + 0.1 * (1 - r)) * (1 - r)];
    }),
  );
  disc(192, [
    [0, 0.9],
    [0.15, 0.45],
    [0.5, 0.12],
    [1, 0],
  ]);
  disc(320, [
    [0, 0.4],
    [0.72, 0.35],
    [0.88, 1],
    [0.97, 0.2],
    [1, 0],
  ]);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
