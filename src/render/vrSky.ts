import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  normalize,
  output,
  positionGeometry,
  positionWorld,
  select,
  smoothstep,
  sqrt,
  texture3D,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { CloudDome, HANGS } from "./cloudDome";
import { FLASH } from "./lightning";
import { airLit, NIGHT_AIR, NIGHT_CLOUD, NIGHT_LAND } from "./skyColor";
import { cloudShape, turnBig, turnSmall, type AirNodes } from "./sky";
import type { Body } from "../sim/bodies";
import type { ThermalClouds } from "./thermalClouds";

type Node = any;

/**
 * Air and clouds for VR, where there is no sky pass (render/sky.ts): two eyes can't have a picture laid over them. Haze is
 * worked out where each thing is drawn, from how much air lies between it and the eye; clouds are one thin sheet, with the
 * weather, winds and colours of the real ones.
 */
export class VrSky {
  readonly clouds: THREE.Mesh;
  /** Those on rising air. */
  private readonly small: THREE.Object3D;
  private readonly smalls = new THREE.Group();
  /** For an eye among the clouds: the far ones all round it, and what is near. */
  private readonly among: THREE.Group;
  /** From the full sky's light to this one's. */
  readonly uSmall = uniform(1.15);
  /** The middle of the planet whose air it is, scene axes. */
  readonly uMid = uniform(new THREE.Vector3());
  private readonly haze: Node;
  private shown = false;
  /** The sheet, alone where there is no haze (a headset at Low). */
  private sheet = false;
  /** The big ones, marched. */
  readonly dome: CloudDome;
  /** How far round the planet the sheet reaches from overhead, rad. */
  private readonly uWide = uniform(0.2);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly air: AirNodes,
    thermals: ThermalClouds,
  ) {
    const { uR, uRb, uHr, uBetaR, uBetaM, uAmb, uHaze, uSun, uTint, uUnder } =
      air;
    const { uCloudSize, uDens } = air;
    /** Light the air sends on at p (from the planet's middle), seen along dir. */
    const glow = (p: Node, dir: Node): Node => {
      const up = dot(normalize(p), uSun);
      const day = smoothstep(-0.12, 0.2, up);
      const to = clamp(dot(dir, uSun), 0, 1);
      return airLit(uAmb, up, to)
        .add(vec3(1, 0.9, 0.75).mul(to.pow(8).mul(0.25)))
        .mul(day);
    };
    /** What the air between two places (from the planet's middle) leaves of the light, and what it adds. */
    const between = (a: Node, b: Node, far: Node, way: Node) => {
      const h0 = max(length(a).sub(uR), 0).div(uHr);
      const h1 = max(length(b).sub(uR), 0).div(uHr);
      // Air thins with height: what lies on a straight way from one to the other.
      // (Each end's own air is at most 1: nothing here overflows, however high the eye.)
      const x = h1.sub(h0);
      const d0 = exp(h0.negate());
      const d1 = exp(h1.negate());
      const mean = select(
        abs(x).lessThan(0.01),
        d0.mul(float(1).sub(x.mul(0.5))),
        d0.sub(d1).div(x),
      );
      // From high up the height changes anything but evenly: ground seen aslant lies under a long stretch of low air. Then
      // it is Chapman's: from a place out along the way to space lies H·e^-h / (c + (1-c)·sqrt(2H/πR)), c being how steeply
      // the way leaves the ground there, and what lies between two places is one's less the other's. Never more than
      // as if it were all at the ground (which THIN goes by).
      const k = sqrt(uHr.div(uR).mul(2 / Math.PI));
      const out = (p: Node, d: Node) =>
        d.div(mix(k, 1, abs(dot(way, normalize(p)))));
      const long = min(abs(out(b, d1).sub(out(a, d0))).mul(uHr), far);
      const much = mix(mean.mul(far), long, smoothstep(2, 6, h0)); // (h0: the eye's)
      const through = exp(
        uBetaR.add(uBetaM.mul(1.2)).mul(much).mul(uHaze).negate(),
      );
      const adds = glow(b, way)
        .add(FLASH.mul(0.05))
        .add(NIGHT_AIR.mul(NIGHT_LAND))
        .mul(float(1).sub(through));
      return { through, adds };
    };
    this.haze = Fn(() => {
      const way = positionWorld.sub(cameraPosition);
      const far = length(way);
      // The most air there can be on the way (it is nowhere thicker than at the ground): under THIN it would change
      // the colour by less than a thousandth, so what is near (one's body, the panels, the ground underfoot) is left as
      // it is. It fades in up to twice that, so no ring shows where it starts.
      const most = max(uBetaR.x, max(uBetaR.y, uBetaR.z))
        .add(uBetaM.mul(1.2))
        .mul(uHaze)
        .mul(far);
      const seen = vec4(output).toVar();
      If(most.greaterThan(THIN), () => {
        const a = cameraPosition.sub(this.uMid);
        const b = positionWorld.sub(this.uMid);
        const { through, adds } = between(a, b, far, way.div(max(far, 0.01)));
        const hazed = output.rgb.mul(through).add(adds.mul(air.ridges(b, far)));
        seen.rgb.assign(
          mix(output.rgb, hazed, smoothstep(THIN, THIN * 2, most)),
        );
      });
      return seen;
    })();
    // (The picture's light is of the full sky: uSmall makes it this one's.)
    this.dome = new CloudDome(air, (c, from, d, far) => {
      const { through, adds } = between(from, from.add(d.mul(far)), far, d);
      return vec4(c.rgb.mul(through).add(adds.div(this.uSmall).mul(c.a)), c.a);
    });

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
      // Stretched as the march's billows are, so the clouds keep their shape as the dome gives way to this.
      const pf = air
        .toPF(q)
        .mul(vec3(1, air.uStretch, 1))
        .toVar();
      const far = length(positionWorld.sub(cameraPosition));
      const map = air.weather(q).toVar(); // (one read for the cover and the rain)
      const cover = map.x.mul(0.92);
      const big = texture3D(
        shape,
        turnBig(pf)
          .div(uCloudSize.mul(41_000))
          .add(vec3(0.37, 0.71, 0.13))
          .add(air.puffs.mul(0.22)),
      ).r.toVar();
      // (Beyond 180 km the 9 km tile has no weight: it isn't read. Read at its one level: WGSL takes no implicit-lod read
      // where pixels may branch apart, and it has no other.)
      const fine = smoothstep(40_000, 180_000, far).toVar();
      const both = big.toVar();
      If(fine.lessThan(1), () => {
        const small = texture3D(
          shape,
          turnSmall(pf).div(uCloudSize.mul(9_000)).add(air.puffs),
        ).level(float(0)).r;
        both.assign(mix(small.mul(0.6).add(big.mul(0.4)), big, fine));
      });
      // Very far off a texel of the billows is smaller than a pixel, and they have no smaller pictures of themselves: they
      // would sparkle. There they go to their average, and the world's map alone gives the clouds' shapes.
      const billow = mix(
        both.sub(0.5).mul(1.35).add(0.5),
        float(0.5),
        smoothstep(500_000, 1_500_000, far.div(uCloudSize)),
      );
      // Web: the surface halfway up the billows, where one meets the next: strands round holes (as the march has it).
      const s = mix(
        billow,
        clamp(
          float(1.08).sub(abs(clamp(billow, 0, 1).sub(0.5)).mul(3.4)),
          0,
          1,
        ),
        air.uWeb,
      );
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
      const storm = map.w;
      const lit = mix(float(1).sub(d.mul(0.45)), float(0.95), above);
      const col = mix(uUnder, uTint, lit)
        .mul(warm.mul(lit).mul(0.95).add(uAmb.mul(0.2)))
        .mul(day.mul(0.97).add(0.03))
        .mul(storm.mul(mix(float(0.6), float(0.1), above)).oneMinus())
        .add(FLASH.mul(0.07))
        .add(NIGHT_AIR.mul(NIGHT_CLOUD))
        .add(
          vec3(0.7, 0.8, 1)
            .mul(air.flash(q))
            .mul(d.mul(0.85).add(0.15))
            .mul(1.5),
        );
      const edge = smoothstep(1, 0.93, positionGeometry.y);
      // One flies through them: no sheet right at the eye.
      const near = smoothstep(60, 900, far);
      const thin = vec4(
        col,
        max(
          smoothstep(0, 0.4, d),
          // (Overhead rain leaves no gaps; from above and far off the clouds' own shapes show.)
          storm.mul(above.oneMinus()).mul(smoothstep(50_000, 12_000, far)),
        )
          .mul(min1(uDens.mul(0.92)))
          .mul(edge)
          .mul(near),
      ).toVar();
      // (Where the dome has no weight, high above it or with none, it isn't read.)
      const seen = thin.toVar();
      If(this.dome.uOn.greaterThan(0), () => {
        const got = this.dome.seen(q, false).toVar();
        const flash = vec3(0.7, 0.8, 1).mul(air.flash(q)).mul(1.2);
        const thick = vec4(
          got.rgb
            .div(max(got.a, 0.001))
            .mul(this.uSmall)
            .add(FLASH.mul(0.07))
            .add(NIGHT_AIR.mul(NIGHT_CLOUD))
            .add(flash),
          got.a.mul(edge),
        );
        seen.assign(mix(thin, thick, this.dome.uOn));
      });
      return seen;
    })();
    m.colorNode = look;
    this.clouds = new THREE.Mesh(g, m);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -1;
    this.clouds.visible = false;
    scene.add(this.clouds);
    this.among = this.inside();
    scene.add(this.among);
    this.small = thermals.hang(this.uMid, this.uSmall);
    this.smalls.visible = false;
    this.smalls.add(this.small);
    scene.add(this.smalls);
  }

  private inside() {
    const { air, dome } = this;
    const all = new THREE.Group();
    const ball = (r: number, wide: number, high: number, order: number) => {
      const m = new THREE.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, wide, high), m);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.visible = false;
      all.add(mesh);
      return m;
    };
    /** From the full sky's light, times how much is stopped, to this one's. */
    const own = (c: Node, q: Node): Node =>
      vec4(
        c.rgb
          .div(max(c.a, 0.001))
          .mul(this.uSmall)
          .add(FLASH.mul(0.07))
          .add(NIGHT_AIR.mul(NIGHT_CLOUD))
          .add(vec3(0.7, 0.8, 1).mul(air.flash(q)).mul(1.2)),
        c.a,
      );
    const far = ball(HANGS, 48, 32, -1);
    far.colorNode = Fn(() => {
      const o = cameraPosition.sub(this.uMid).toVar();
      const d = normalize(positionWorld.sub(cameraPosition)).toVar();
      const q = dome.reach(o, d).q.toVar();
      return own(dome.seen(q, true).toVar(), q);
    })();
    // (Before what stands further off than this; the ship one looks at is in clear air.)
    const near = ball(90, 56, 36, 1);
    const got = varying(
      Fn(() =>
        dome.near(cameraPosition.sub(this.uMid), normalize(positionGeometry)),
      )(),
    ) as Node;
    near.colorNode = Fn(() =>
      own(got.toVar(), cameraPosition.sub(this.uMid)),
    )();
    return all;
  }

  private amid(on: boolean) {
    for (const o of this.among.children) o.visible = on;
  }
  /** The haze, the dome and the boards are on. */
  get on() {
    return this.shown;
  }
  /** The cloud sheet is on. */
  get sheetOn() {
    return this.sheet;
  }
  /** All that is drawn in the air of a world, of which an eye far from its clouds sees only a part. */
  early(): THREE.Object3D[] {
    if (!this.shown) return this.sheet ? [this.clouds] : [];
    return [this.clouds, ...this.among.children, this.small];
  }
  /** Have the air and clouds, or do without. (What is seen through the air is then built anew.) */
  /** What there is of it to be drawn, for who measures it. */
  get drawn(): THREE.Object3D[] {
    return [this.clouds, this.among, this.smalls];
  }
  /** on: the haze, the dome and the boards, and the sheet with them; sheet: the sheet alone, without them. */
  show(on: boolean, sheet = on) {
    this.shown = on;
    this.sheet = on || sheet;
    this.scene.fogNode = on ? this.haze : null;
    if (!this.sheet) this.clouds.visible = false;
    if (!on) this.amid(false);
    this.smalls.visible = on;
  }

  /** mid: the middle of the planet b; camera: the eye (both scene axes); t: the world's time. */
  update(
    renderer: THREE.WebGPURenderer,
    b: Body,
    t: number,
    mid: THREE.Vector3,
    camera: THREE.Vector3,
  ) {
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
    this.clouds.visible = this.sheet && r < R * 12;
    const top = C + (this.air.uThick.value as number);
    // (Not of those that lie on the ground, as dust: the picture doesn't know of hills, and would cover them.)
    const some = (this.air.uDens.value as number) > 0 && C > R;
    this.dome.update(
      renderer,
      b,
      t,
      up,
      C,
      top,
      this.shown && this.clouds.visible && some,
    );
    this.amid(this.dome.round);
    this.among.position.copy(camera);
    this.clouds.position.copy(mid);
    this.clouds.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      up.divideScalar(r),
    );
  }
}
const min1 = (x: Node) => clamp(x, 0, 1);
/** How much air one looks through before the haze is worked out at all (as the share of light it stops, near enough): about 25 m on Earth, 9 on the murkiest world. */
const THIN = 1e-3;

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
