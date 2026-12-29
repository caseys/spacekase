/**
 * blackHole.ts: a black hole, the one in the middle of the stars or one from a mod: a ring of golden gas, two jets, and the sky behind bent round it. A
 * ball round the hole, drawn on its inside, looks up for each pixel where its ray went (bentLight.ts): where it crossed the
 * disc, up to three times, how near it came to the jets, and which way it left.
 */
import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  atan,
  cameraPosition,
  clamp,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  log,
  log2,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  sqrt,
  texture,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Q, type Quality } from "../quality";
import { bodyPos, type Body } from "../sim/bodies";
import { RING_UP } from "../sim/galaxy";
import { INNER, JET, OUTER } from "../sim/nearHole";
import { len, sub, type Vec3 } from "../sim/vec";
import { RAYS, ROUND, STEPS, bend } from "./bentLight";
import { comesLater } from "./ahead";
import { glarePx } from "./detail";

type Node = any;
type Level = Quality["hole"];

/** In radii of the hole, as all here: where the gas begins to show. */
const FROM = INNER * 0.86;
/** How large the dark in the middle looks from afar. */
const SHADOW = 2.6;
/** How far out the ball reaches: the jets fit in, and light is hardly bent there. */
const BALL: Record<Level, number> = { full: 70, simple: 40, picture: 13 };
const GAS = { W: 1024, H: 512, from: FROM, to: OUTER };

/** The color of something this hot, linear, for 2000 to 6600 K. */
const glow = (kelvin: Node): Node => {
  const t = clamp(kelvin, 2000, 6600).div(100);
  const c = vec3(
    1,
    log(t).mul(0.39).sub(0.632),
    log(t.sub(10)).mul(0.543).sub(1.196),
  );
  return c.max(0).mul(c.max(0));
};
const chance = (p: Node, k: number): Node =>
  fract(sin(dot(p, vec3(127.1 + k, 311.7, 74.7 - k))).mul(43758.5453));

/** Stars of the kind the sky has, that can be asked for by direction: one at most in each square of a cube round the eye. */
const starsAt = (d: Node, px: Node): Node => {
  const N = 62;
  const a: Node = abs(d);
  const m: Node = max(a.x, max(a.y, a.z));
  const onX = a.x.greaterThanEqual(m);
  const onY = a.y.greaterThanEqual(m);
  const flat: Node = select(onX, d.zy, select(onY, d.xz, d.xy)).div(m);
  const side: Node = select(onX, d.x, select(onY, d.y, d.z)).sign();
  const face = select(onX, float(3), select(onY, float(13), float(23))).add(
    side,
  );
  const p: Node = flat.add(1).mul(N / 2);
  const cell = vec3(floor(p) as Node, face);
  const at: Node = vec2(chance(cell, 1), chance(cell, 2)).mul(0.7).add(0.15);
  const off = length((fract(p) as Node).sub(at)).mul(2 / N);
  const size: Node = max(px.mul(0.62), 0.0003);
  const bright = pow(chance(cell, 3), 10).mul(5).add(0.12);
  const tint = mix(vec3(1, 0.76, 0.55), vec3(0.7, 0.83, 1), chance(cell, 4));
  return tint
    .mul(bright)
    .mul(exp(off.div(size).pow(2).negate()))
    .mul(select(chance(cell, 5).lessThan(0.5), float(1), float(0)));
};

export class BlackHole {
  private readonly mesh: THREE.Mesh;
  private readonly shadow: THREE.Mesh;
  private readonly table: THREE.DataTexture;
  private readonly gas: THREE.DataTexture;
  private readonly uEdge = uniform(2);
  /** rad: one pixel. */
  private readonly uPx = uniform(0.001);
  private readonly uMid = uniform(new THREE.Vector3());
  private readonly uR = uniform(1);
  /** Its axis, the galaxy's pole, and two ways across it. */
  private readonly uAxis = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uAcross = uniform(new THREE.Vector3(1, 0, 0));
  private readonly uAlong = uniform(new THREE.Vector3(0, 0, 1));
  private readonly uGas = uniform(0);
  private painted = false;
  private level: Level | null = null;
  private laidOutFor = 0;
  /** What the table is worked out in, and what is handed over: the same, where the browser knows half floats. */
  private readonly work: Record<number, number>;
  private readonly halves = new Uint16Array(RAYS * STEPS * 4);

  /** sky: the light of the sky a way, without its stars. */
  constructor(
    scene: THREE.Scene,
    private readonly sky: (d: Node) => Node,
  ) {
    const F16 = (
      globalThis as {
        Float16Array?: new (b: ArrayBufferLike) => Record<number, number>;
      }
    ).Float16Array;
    this.work = F16
      ? new F16(this.halves.buffer)
      : new Float32Array(this.halves.length);
    this.table = new THREE.DataTexture(
      this.halves,
      RAYS,
      STEPS,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    this.gas = new THREE.DataTexture(
      new Uint8Array(GAS.W * GAS.H),
      GAS.W,
      GAS.H,
      THREE.RedFormat,
    );
    for (const t of [this.table, this.gas]) {
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearFilter;
    }
    this.gas.wrapS = THREE.RepeatWrapping;
    this.gas.minFilter = THREE.LinearMipmapLinearFilter;
    this.gas.generateMipmaps = true;
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1; // over the sky and its stars, under all else
    this.mesh.visible = false;
    // Lines behind it stop at the dark: drawn after the ball, before them, and only as depth.
    const dark = comesLater(
      new THREE.MeshBasicNodeMaterial({ transparent: true }),
    );
    dark.colorWrite = false;
    this.shadow = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), dark);
    this.shadow.frustumCulled = false;
    this.shadow.renderOrder = -0.5;
    this.shadow.visible = false;
    scene.add(this.mesh, this.shadow);
  }

  /** body: the hole to draw. eye: the camera, root frame. True when it is large enough to be seen as what it is; until then it is a point. */
  update(
    body: Body,
    t: number,
    eye: Vec3,
    camera: THREE.PerspectiveCamera,
    place: (o: THREE.Object3D, world: Vec3) => void,
  ) {
    const at = bodyPos(body, t);
    const r = Math.max(1.05, len(sub(eye, at)) / body.radius);
    const px = glarePx(camera.fov);
    this.mesh.visible = this.shadow.visible = OUTER / r > px;
    if (!this.mesh.visible) return;
    const level = this.follow();
    if (!this.painted) this.paint();
    // (Again once the disc's edge would be a third of a pixel off.)
    const off = Math.min(0.02, Math.max(0.0005, (0.3 * px * r) / OUTER));
    if (Math.abs(r / this.laidOutFor - 1) > off) {
      this.laidOutFor = r;
      this.uEdge.value = bend(r, this.work);
      if (this.work instanceof Float32Array)
        for (let i = 0; i < this.halves.length; i++)
          this.halves[i] = THREE.DataUtils.toHalfFloat(this.work[i]);
      this.table.needsUpdate = true;
    }
    this.uPx.value = px;
    this.uR.value = body.radius;
    const axis = this.uAxis.value.set(...RING_UP);
    this.uAcross.value.set(axis.y, -axis.x, 0).normalize();
    this.uAlong.value.crossVectors(axis, this.uAcross.value);
    place(this.mesh, at);
    this.shadow.position.copy(this.mesh.position);
    this.shadow.scale.setScalar(body.radius * SHADOW);
    this.uMid.value.copy(this.mesh.position);
    this.mesh.scale.setScalar(body.radius * BALL[level]);
  }

  /** Made for the level there is. */
  private follow() {
    const level = Q().hole;
    if (level !== this.level) {
      (this.mesh.material as THREE.Material).dispose();
      this.mesh.material = comesLater(this.make((this.level = level)));
    }
    return level;
  }
  /** To have its shaders built (ahead.ts, Early). */
  early() {
    this.follow();
    return [this.mesh, this.shadow];
  }

  private paint() {
    this.painted = true;
    const w = new Worker(new URL("./blackHoleWorker.ts", import.meta.url), {
      type: "module",
    });
    w.onmessage = (e: MessageEvent<Uint8Array>) => {
      (this.gas.image as { data: Uint8Array }).data = e.data;
      this.gas.needsUpdate = true;
      this.uGas.value = 1;
      w.terminate();
    };
    w.onerror = () => {
      w.terminate();
      setTimeout(() => (this.painted = false), 10_000); // (then it is tried again)
    };
    w.postMessage(GAS);
  }

  private make(level: Level) {
    const full = level === "full";
    const m = new THREE.MeshBasicNodeMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    m.fog = false;
    const up: Node = this.uAxis;

    const drawn: Node = Fn(() => {
      const eye: Node = cameraPosition.sub(this.uMid).div(this.uR);
      const d: Node = normalize(positionWorld.sub(cameraPosition));
      const far: Node = length(eye);
      // The plane the ray stays in: away from the hole, and the way it goes round.
      const out: Node = eye.div(far);
      const c: Node = dot(d, out);
      const aside: Node = d.sub(out.mul(c));
      const s: Node = max(length(aside), 1e-6);
      const round: Node = aside.div(s);
      const way: Node = atan(s, c);
      const falls: Node = way.greaterThan(this.uEdge);
      const n: Node = pow(
        select(
          falls,
          way.sub(this.uEdge).div(float(Math.PI).sub(this.uEdge)),
          this.uEdge.sub(way).div(this.uEdge),
        ).clamp(0, 1),
        1 / 3,
      );
      const half = RAYS / 2;
      const col: Node = select(
        falls,
        float(half - 0.5).sub(n.mul(half - 1)),
        float(half + 0.5).add(n.mul(half - 1)),
      )
        .div(RAYS)
        .toVar();
      const ray = (angle: Node): Node =>
        texture(
          this.table,
          vec2(
            col,
            angle
              .div(ROUND)
              .mul(STEPS - 1)
              .add(0.5)
              .div(STEPS),
          ),
        ).level(float(0));
      const toward = (angle: Node): Node =>
        out.mul(cos(angle)).add(round.mul(sin(angle)));

      const light: Node = vec3(0).toVar();
      const left: Node = float(1).toVar(); // of what is behind

      const gasAt = (angle: Node, r: Node, lod: Node): Node =>
        texture(
          this.gas,
          vec2(angle.div(2 * Math.PI), r.sub(FROM).div(OUTER - FROM)),
        ).level(lod).r;
      const disc = (angle: Node) => {
        const at: Node = ray(angle);
        const u: Node = at.x;
        const r: Node = float(1).div(max(u, 0.01));
        const edge: Node = smoothstep(FROM, INNER * 1.12, r)
          .mul(float(1).sub(smoothstep(OUTER * 0.45, OUTER, r)))
          .mul(select(u.greaterThan(0.01), float(1), float(0)));
        const e: Node = toward(angle);
        const go: Node = normalize(
          e.mul(at.z.negate()).add(
            round
              .mul(cos(angle))
              .sub(out.mul(sin(angle)))
              .mul(u),
          ),
        );
        const along: Node = cross(up, e);
        const a: Node = atan(dot(e, this.uAlong), dot(e, this.uAcross));
        // How many points of the painting a pixel covers, less where the disc is seen from above.
        const lod: Node = log2(
          this.uPx
            .mul(max(far, r))
            .mul(GAS.H / (OUTER - FROM))
            .div(sqrt(max(abs(dot(go, up)), 0.05))),
        ).max(0);
        const turn: Node = pow(r, -1.5).mul(44);
        // The inside goes round faster. Two paintings take turns, each wound up only so far.
        const one = (k: number): Node => {
          const ph: Node = fract(time.mul(0.05).add(k));
          return gasAt(a.sub(turn.mul(ph.sub(0.5))), r, lod).mul(
            float(1).sub(abs(ph.mul(2).sub(1))),
          );
        };
        const g: Node = full
          ? one(0).add(one(0.5))
          : gasAt(a.sub(time.mul(0.12)), r, lod);
        const streak: Node = pow(smoothstep(0.25, 0.7, g), 1.7);
        // Gas that comes toward the eye looks brighter and hotter; light that climbs out, dimmer.
        const v: Node = sqrt(float(0.5).div(max(r.sub(1), 0.5)));
        const D: Node = sqrt(max(float(1).sub(float(1).div(r)), 0.01))
          .mul(sqrt(float(1).sub(v.mul(v))))
          .div(float(1).add(v.mul(dot(along, go))));
        const f: Node = float(INNER).div(r);
        const shine: Node = glow(pow(f, 0.42).mul(pow(D, 0.35)).mul(5200))
          .mul(vec3(1, 0.86, 0.72))
          .mul(pow(f, 1.25))
          .mul(streak.mul(1.8).add(0.1))
          .mul(pow(D, 1.1))
          .mul(edge);
        light.addAssign(shine.mul(left).mul(this.uGas));
        left.mulAssign(
          float(1).sub(edge.mul(streak.mul(0.5).add(0.5)).mul(this.uGas)),
        );
      };
      // Where the ray comes nearest to the axis, and how near.
      const skew: Node = abs(dot(up, cross(out, round)));
      const jet = (angle: Node) => {
        const at: Node = ray(angle);
        const r: Node = float(1).div(max(at.x, 0.005));
        const y: Node = r.mul(sqrt(max(float(1).sub(skew.mul(skew)), 0)));
        const w: Node = y.mul(0.052).add(0.22);
        const near: Node = exp(r.mul(skew).div(w).pow(2).negate());
        const e: Node = toward(angle);
        const go: Node = normalize(
          e.mul(at.z.negate()).add(
            round
              .mul(cos(angle))
              .sub(out.mul(sin(angle)))
              .mul(at.x),
          ),
        );
        const slant: Node = dot(go, up);
        const thick: Node = w
          .mul(1.77)
          .div(max(sqrt(max(float(1).sub(slant.mul(slant)), 0)), 0.15));
        const knots: Node = pow(
          sin(y.mul(0.62).sub(time.mul(1.5)))
            .mul(0.5)
            .add(0.5),
          2,
        )
          .mul(0.35)
          .add(0.85);
        light.addAssign(
          mix(vec3(1, 0.9, 0.74), vec3(0.5, 0.62, 1), smoothstep(2, 16, y))
            .mul(near)
            .mul(thick)
            .mul(knots)
            .mul(0.17)
            .div(y.mul(0.075).add(1))
            .mul(smoothstep(1.2, 3, y))
            .mul(float(1).sub(smoothstep(JET / 2, JET, y)))
            .mul(select(at.x.greaterThan(0.005), float(1), float(0)))
            .mul(left),
        );
      };
      // The ray's plane cuts the disc's twice in a round, and comes past the axis halfway between.
      const a0: Node = dot(out, up);
      const b0: Node = dot(round, up);
      const half0 = (x: Node): Node =>
        x.sub(floor(x.div(Math.PI)).mul(Math.PI));
      const cut: Node = half0(atan(a0.negate(), b0));
      const pass: Node = half0(atan(b0, a0));
      const first: Node = pass.lessThan(cut);
      for (let k = 0; k < (full ? 3 : 2); k++) {
        const more = k * Math.PI;
        if (full && k < 2) {
          const keep: Node = left.toVar();
          const was: Node = light.toVar();
          jet(pass.add(more));
          const lit: Node = light.sub(was).toVar();
          light.assign(was);
          disc(cut.add(more));
          // (Before the disc, or behind it.)
          light.addAssign(
            select(first, lit, lit.mul(left).div(max(keep, 1e-4))),
          );
        } else disc(cut.add(more));
      }
      const seen: Node = select(falls, float(0), left);
      if (level === "picture") return vec4(light, float(1).sub(seen));
      // The sky it ends at; toward the ball's edge the bending fades, to meet the sky outside.
      const ball = BALL[level];
      const wide: Node = far.mul(s);
      const bent: Node = ray(float(0)).y.mul(
        float(1).sub(smoothstep(ball * 0.5, ball * 0.95, wide)),
      );
      const to: Node = normalize(toward(way.add(bent)));
      light.addAssign(
        this.sky(to)
          .add(
            // (A star right behind would be a ring too thin to draw.)
            starsAt(to, this.uPx).mul(
              smoothstep(0.02, 0.07, length(to.add(out))),
            ),
          )
          .mul(seen),
      );
      const rim: Node = float(1).sub(
        smoothstep(ball * 0.94, ball, min(wide, far)),
      );
      return vec4(light.mul(rim), rim);
    })();
    m.colorNode = drawn.xyz;
    m.opacityNode = drawn.w;
    return m;
  }
}
