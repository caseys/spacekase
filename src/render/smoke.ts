import * as THREE from "three/webgpu";
import { PadSeam, fxMaterial, toFx, upTo } from "./fx";
import {
  Discard,
  Fn,
  If,
  cameraViewMatrix,
  clamp,
  dot,
  float,
  instancedDynamicBufferAttribute,
  length,
  max,
  mix,
  normalize,
  pow,
  smoothstep,
  sqrt,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Exhaust } from "../vessel/catalog";
import { bakedNoise, NOISE_PERIOD } from "./noiseTex";
import { SUN_DIR } from "./terrain";
import { Q, mostOf } from "../quality";
import { groundHeight, smooth } from "../terrain/height";
import { PAD_HALF, fromPad, type Placed } from "../terrain/sites";
import { BODIES, type Body } from "../sim/bodies";
import { Vec3, add, len, norm, scale, sub } from "../sim/vec";
import { fixedToWorld } from "../sim/axis";
import { setTurn } from "./turn";
import { floorOf } from "../terrain/ground";
import { NOON_GROUND, NOON_SKY } from "./worldLight";

type Node = any;

/** The smoke's fill from above and below under a Tellus noon. */
const SKY_FILL = new THREE.Color().setRGB(0.78, 0.85, 1);
const GROUND_FILL = new THREE.Color().setRGB(0.42, 0.4, 0.38);
const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const hue = new THREE.Color();
/** `usual`, leaned by how the hue of the light there differs from that of `noon` (brightness is left to `uAmb`), by k. */
function tinted(
  out: THREE.Color,
  usual: THREE.Color,
  now: THREE.Color,
  noon: THREE.Color,
  k: number,
) {
  const scale = lum(noon) / Math.max(lum(now), 0.01);
  hue.setRGB(
    (usual.r * now.r * scale) / noon.r,
    (usual.g * now.g * scale) / noon.g,
    (usual.b * now.b * scale) / noon.b,
  );
  out.copy(usual).lerp(hue, k);
}

/** How big a cloud engines of this thrust (N) throw up at the pad, as a share of a large rocket's (1 MN and over). */
export const cloudSize = (thrust: number) =>
  Math.max(0.25, Math.min(1, Math.cbrt(thrust / 1e6)));

/**
 * Per propellant: puff opacity, how long puffs last (s), tint, and how heavy the exhaust cloud is
 * (1: sooty/particulate, slumps and rolls out along the ground; 0: steam, rises at once).
 */
const LOOK: Record<
  Exhaust,
  { alpha: number; life: number; tint: [number, number, number]; heavy: number }
> = {
  kerolox: { alpha: 0.28, life: 12, tint: [0.84, 0.82, 0.8], heavy: 0.8 },
  methalox: { alpha: 0.16, life: 9, tint: [0.93, 0.94, 0.95], heavy: 0.2 },
  hydrolox: { alpha: 0.14, life: 8, tint: [0.95, 0.96, 0.98], heavy: 0 }, // mostly steam
  hypergolic: { alpha: 0.18, life: 10, tint: [0.9, 0.78, 0.66], heavy: 0.45 }, // faintly brown
  solid: { alpha: 0.7, life: 30, tint: [0.95, 0.95, 0.94], heavy: 1 },
  jet: { alpha: 0.02, life: 2, tint: [0.8, 0.8, 0.8], heavy: 0 },
};

/**
 * Exhaust smoke: soft puffs left behind where the plume ends, in the planet-fixed frame (they stay
 * where they were made and drift with the air), growing and thinning with age. They only form in
 * air, thinner the higher up. At liftoff the flame trench and deck throw out billows that roll out
 * along the ground (heavy exhaust hugs it) before lofting. Positions are relative to an anchor so a
 * trail tens of km long stays precise in floats; one instanced draw.
 *
 * Each puff is shaded as a lumpy sphere: a normal from the sprite's disc bent by the noise's
 * slope, lit by the sun with wrap-around diffuse (soft self-shadowing: the far side of a billow is
 * darker), sky light from above and dimmer ground bounce from below, a bright silver edge when the
 * sun is behind, and the flame's glow on fresh smoke.
 */
export class SmokeTrail {
  /** There is room for the most any level has; how many are used is the level's. */
  private readonly N = mostOf("smokeN");
  private most = this.N;
  readonly mesh: THREE.Sprite;
  private pos = new Float32Array(this.N * 3);
  private size = new Float32Array(this.N);
  private col = new Float32Array(this.N * 4); // tint rgb, alpha
  private aux = new Float32Array(this.N * 4); // seed, flame glow, age fraction, -
  private base = new Float32Array(this.N * 4); // size0, alpha0, life, seed
  private age = new Float32Array(this.N).fill(-1);
  private tint = new Float32Array(this.N * 3);
  private vel = new Float32Array(this.N * 3); // m/s, planet-fixed (pad billows only; the trail stands still)
  private heavy = new Float32Array(this.N); // pad billows: 0 steam .. 1 sooty; -1: trail puff (doesn't move)
  private grow = new Float32Array(this.N); // pad billows: how much they spread
  private gndR = new Float32Array(this.N); // pad billows: ground radius under the puff, minus groundR
  private padAcc = 0;
  private frame = 0;
  private moving = 0; // billows alive last frame
  private attrs: THREE.InstancedBufferAttribute[];
  private anchor: Vec3 | null = null;
  private padAt: Placed | null = null;
  private readonly seam = new PadSeam();
  private bodyId = -1;
  private next = 0;
  private sinceEmit = 0;
  private lastEmit: Vec3 | null = null;
  private live = 0;
  private spawned = false; // something was emitted since the last upload
  private groundR = 0;
  private readonly uSun = uniform(1);
  private readonly uAmb = uniform(0.45);
  private readonly uWarmSun = uniform(0);
  private readonly uUp = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uSky = uniform(SKY_FILL.clone());
  private readonly uGround = uniform(GROUND_FILL.clone());

  constructor() {
    this.heavy.fill(-1);
    const pA = new THREE.InstancedBufferAttribute(this.pos, 3);
    const sA = new THREE.InstancedBufferAttribute(this.size, 1);
    const cA = new THREE.InstancedBufferAttribute(this.col, 4);
    const xA = new THREE.InstancedBufferAttribute(this.aux, 4);
    this.attrs = [pA, sA, cA, xA];
    for (const a of this.attrs) a.setUsage(THREE.DynamicDrawUsage);
    const mat = fxMaterial(new THREE.SpriteNodeMaterial(), "over");
    const size: Node = instancedDynamicBufferAttribute(sA);
    const card = this.seam.card(instancedDynamicBufferAttribute(pA), size);
    mat.positionNode = card.position;
    mat.scaleNode = size.mul(card.scale);
    const c: Node = instancedDynamicBufferAttribute(cA);
    const x: Node = instancedDynamicBufferAttribute(xA);
    const p = uv().sub(0.5).mul(2); // view-aligned disc, y up on screen
    const r = length(p);
    // Two octaves of noise per puff (seed offsets the lookup), drifting with age so lumps roll.
    const sd = x.x;
    const off = vec2(
      sd.mul(NOISE_PERIOD),
      sd.mul(7.3).fract().mul(NOISE_PERIOD),
    ).add(x.z.mul(0.9));
    const q = uv().mul(2.4).add(off);
    const e = 0.18;
    const n0 = bakedNoise(q);
    const nx = bakedNoise(q.add(vec2(e, 0)));
    const ny = bakedNoise(q.add(vec2(0, e)));
    const n1 = bakedNoise(uv().mul(6.1).add(off.yx).sub(x.z.mul(1.7)));
    const lump = n0.mul(0.72).add(n1.mul(0.28));
    // Thinning from the middle out, ragged by the noise, so that no puff has an outline; thicker here and there
    // within. Older smoke frays: the noise eats further in.
    const shape = smoothstep(
      float(1),
      float(0.3),
      r.add(lump.sub(0.45).mul(float(1.5).add(x.z.mul(0.4)))),
    )
      .mul(smoothstep(1, 0.7, r)) // (nothing left at the sprite's own edge)
      .mul(lump.mul(1.3).add(0.45));
    // One the eye is all but inside fades, in place of a wall across the view.
    const near = smoothstep(0, size.mul(0.6), card.depth);
    mat.colorNode = Fn(() => {
      // Sphere normal in view space, bent by the noise's slope (billows on a billow).
      const z = sqrt(max(float(1).sub(r.mul(r)), 0.04));
      const g = vec2(nx.sub(n0), ny.sub(n0)).div(e).mul(0.11);
      const nrm = normalize(
        vec3(p.x.mul(0.9).sub(g.x), p.y.mul(0.9).sub(g.y), z),
      );
      const L = normalize(cameraViewMatrix.mul(vec4(SUN_DIR, 0)).xyz);
      const U = normalize(cameraViewMatrix.mul(vec4(this.uUp, 0)).xyz);
      const ndl = dot(nrm, L);
      // Wrap diffuse, squared: a soft terminator with a dark far side, as dense cloud self-shadows.
      const diff = pow(clamp(ndl.mul(0.6).add(0.4), 0, 1), 1.6);
      // Sun behind the puff: thin edges glow (forward scattering).
      const behind = pow(clamp(L.z.negate(), 0, 1), 4)
        .mul(smoothstep(0.35, 0.95, r))
        .mul(0.9);
      const sunCol = mix(
        vec3(1, 0.6, 0.38),
        vec3(1, 0.97, 0.92),
        this.uWarmSun,
      );
      const sky = mix(this.uGround, this.uSky, dot(nrm, U).mul(0.5).add(0.5));
      const lit = sunCol
        .mul(diff.add(behind).mul(this.uSun))
        .add(sky.mul(this.uAmb));
      const glow = vec3(1, 0.5, 0.2)
        .mul(x.y.mul(x.y).mul(1.8))
        .mul(clamp(dot(nrm, U).negate().add(0.6), 0, 1));
      return c.xyz.mul(lit).mul(lump.mul(0.9).add(0.55)).add(glow);
    })();
    mat.opacityNode = Fn(() => {
      // (And none at the very foot of it, which the ground would slice off in a straight line.)
      const a = card.shown(
        shape
          .mul(c.w)
          .mul(near)
          .mul(smoothstep(-0.85, -0.35, p.y))
          .mul(1.6),
        lump.sub(0.5),
      );
      // (Only what can't be seen is left out: cut any higher, each thin puff ends in a hard line.)
      If(a.lessThan(0.008), () => {
        Discard();
      });
      return a.sub(0.008);
    })();
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = this.most;
    this.fit();
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  private fit() {
    const n = Q().smokeN;
    if (n === this.most) return;
    this.age.fill(-1, n);
    this.size.fill(0, n);
    this.next %= n;
    this.mesh.count = this.most = n;
  }

  /**
   * dt sim seconds; emit: planet-fixed point where the plume ends (null: no exhaust in air);
   * R: plume radius there; pa: ambient pressure ratio; kind; light 0..1; bodyId; sky: the sky's light there,
   * whose colours the smoke takes by day.
   */
  update(
    dt: number,
    emit: Vec3 | null,
    R: number,
    pa: number,
    kind: Exhaust,
    light: number,
    bodyId: number,
    sky?: THREE.HemisphereLight,
  ) {
    dt = Math.min(dt, 0.5);
    if (bodyId !== this.bodyId) {
      this.clear();
      this.bodyId = bodyId;
    }
    this.uSun.value = light;
    this.uAmb.value = 0.1 + 0.38 * light;
    this.uWarmSun.value = smooth(0.15, 0.6, light);
    if (sky) {
      const k = this.uWarmSun.value;
      tinted(this.uSky.value, SKY_FILL, sky.color, NOON_SKY, k);
      tinted(this.uGround.value, GROUND_FILL, sky.groundColor, NOON_GROUND, k);
    }
    this.fit();
    const look = LOOK[kind];
    if (emit && pa > 0.01) {
      if (!this.anchor) {
        this.anchor = emit;
        this.groundR = len(emit);
      }
      // One puff per ~a plume radius of travel (a continuous column), and a few per second at rest.
      const spacing = Math.max(0.8, R * 0.9);
      const moved = this.lastEmit ? len(sub(emit, this.lastEmit)) : spacing;
      this.sinceEmit += dt;
      const count = Math.min(
        24,
        Math.floor(moved / spacing) + (this.sinceEmit > 0.08 ? 1 : 0),
      );
      for (let n = 0; n < count; n++) {
        const f = count > 1 ? n / count : 0;
        const at = this.lastEmit
          ? add(this.lastEmit, scale(sub(emit, this.lastEmit), f + 1 / count))
          : emit;
        const i = this.next;
        this.next = (this.next + 1) % this.most;
        const p = sub(at, this.anchor);
        const j = R * 0.4;
        this.pos.set(
          [
            p[0] + (Math.random() - 0.5) * j,
            p[1] + (Math.random() - 0.5) * j,
            p[2] + (Math.random() - 0.5) * j,
          ],
          i * 3,
        );
        // Low down (near the pad) puffs clear quickly so a falling vessel doesn't sink into
        // them; higher up the trail lingers and thins slowly, fading with the thinner air.
        const hAbove = len(at) - this.groundR;
        const lifeK = hAbove < 400 ? 1 : Math.min(5, 1 + hAbove / 1500);
        this.base.set(
          [
            R * (1.4 + Math.random() * 0.6),
            look.alpha * Math.min(1, pa ** 0.3 * 1.3),
            look.life * lifeK * (0.7 + 0.6 * Math.random()),
            Math.random(),
          ],
          i * 4,
        );
        this.tint.set(look.tint, i * 3);
        this.vel.fill(0, i * 3, i * 3 + 3);
        this.heavy[i] = -1;
        this.age[i] = 0;
      }
      if (count > 0) {
        this.lastEmit = emit;
        this.sinceEmit = 0;
        this.spawned = true;
      }
    } else this.lastEmit = null;

    // Nothing alive and nothing new: no loop, no upload.
    if (this.live === 0 && !this.spawned) return;
    this.spawned = false;
    this.live = 0;
    const A = this.anchor!;
    const Rb = BODIES[this.bodyId]?.radius ?? 0;
    // Re-sample the ground under ~24 billows per frame, in turn (they roll out over terrain).
    const stride = Math.max(1, Math.ceil(this.moving / 24));
    const phase = this.frame++ % stride;
    let moving = 0;
    for (let i = 0; i < this.most; i++) {
      if (this.age[i] < 0) {
        this.size[i] = 0;
        this.col[i * 4 + 3] = 0;
        continue;
      }
      this.age[i] += dt;
      const life = this.base[i * 4 + 2];
      const u = this.age[i] / life;
      if (u >= 1) {
        this.age[i] = -1;
        this.size[i] = 0;
        this.col[i * 4 + 3] = 0;
        continue;
      }
      this.live++;
      const v = i * 3;
      const hv = this.heavy[i];
      let grow: number;
      if (hv >= 0) {
        // Billows: thrown out of the trench, slumping and spreading along the ground as a gravity
        // current (heavy exhaust keeps rolling outward and stays low), then lofting as it mixes.
        grow = 1 + this.grow[i] * (1.2 * Math.sqrt(u) + u);
        const dh = Math.exp(-(0.75 - 0.5 * hv) * dt);
        const dv = Math.exp(-(0.6 + 1.6 * hv) * dt);
        const lift =
          (1 - hv) * 1.6 +
          hv * 1.1 * smooth(0.4, 0.95, u) -
          hv * 2 * (1 - smooth(0, 0.3, u));
        // Up and outward, split off the planet's axes: the pad can stand anywhere on it.
        const { up } = this.padAt!;
        const P = this.pos;
        const V = this.vel;
        const pu = P[v] * up[0] + P[v + 1] * up[1] + P[v + 2] * up[2];
        const vu = V[v] * up[0] + V[v + 1] * up[1] + V[v + 2] * up[2];
        const rh =
          Math.hypot(
            P[v] - up[0] * pu,
            P[v + 1] - up[1] * pu,
            P[v + 2] - up[2] * pu,
          ) || 1;
        const push =
          hv * 1.8 * (1 - u) * (1 - smooth(PAD_HALF, PAD_HALF * 12, rh) * 0.7);
        const nu = vu * dv + lift * dt;
        for (let k = 0; k < 3; k++) {
          V[v + k] =
            up[k] * nu +
            (V[v + k] - up[k] * vu) * dh +
            ((P[v + k] - up[k] * pu) / rh) * push * dt;
          P[v + k] += V[v + k] * dt;
        }
        // Ground: keep the puff's centre a fraction of its size above it (heavier: lower, so the
        // dense bottom of the bank lies on the ground and its lower edge is hidden by it).
        const px = A[0] + this.pos[v];
        const py = A[1] + this.pos[v + 1];
        const pz = A[2] + this.pos[v + 2];
        const rr = Math.hypot(px, py, pz);
        if (moving++ % stride === phase && Rb > 0) {
          this.gndR[i] =
            Rb +
            groundHeight(this.bodyId, [px / rr, py / rr, pz / rr], Rb) -
            this.groundR;
        }
        const s = this.base[i * 4] * grow;
        const gap = rr - this.groundR - this.gndR[i];
        const want = s * (0.42 - 0.17 * hv);
        if (gap < want) {
          for (let k = 0; k < 3; k++) {
            P[v + k] += up[k] * (want - gap);
            if (nu < 0) V[v + k] -= up[k] * nu;
          }
        }
      } else {
        // Trail: grows fast at first (turbulent spreading), then slowly: a widening, thinning column.
        grow = 1 + 5 * Math.sqrt(u) + 6 * u;
      }
      this.size[i] = this.base[i * 4] * grow;
      const a =
        (this.base[i * 4 + 1] * Math.min(1, this.age[i] * 4) * (1 - u) ** 1.5) /
        Math.sqrt(grow ** (hv >= 0 ? 0.6 : 1));
      const k = i * 4;
      this.col[k] = this.tint[i * 3];
      this.col[k + 1] = this.tint[i * 3 + 1];
      this.col[k + 2] = this.tint[i * 3 + 2];
      this.col[k + 3] = Math.min(1, a);
      // Fresh puffs glow from the flame.
      this.aux[k] = this.base[i * 4 + 3];
      this.aux[k + 1] = Math.max(0, 1 - this.age[i] * (hv >= 0 ? 0.9 : 1.5));
      this.aux[k + 2] = u;
    }
    this.moving = moving;
    for (const at of this.attrs) upTo(at, this.most);
    this.mesh.visible = this.live > 0;
  }

  /**
   * Liftoff billows from the flame trench (both ends) and around the deck of this pad. Worked out
   * along the pad's axes (x up, the trench along y); k 0..1: how close and hard the
   * engines are firing at the pad; size: cloudSize of their thrust.
   */
  padBurst(dt: number, pad: Placed, k: number, kind: Exhaust, size: number) {
    dt = Math.min(dt, 0.5);
    if (k <= 0) return;
    const site = scale(pad.up, BODIES[pad.body].radius + pad.deck);
    this.padAt = pad;
    if (!this.anchor) {
      this.anchor = site;
      this.groundR = len(site);
    }
    this.seam.set(
      pad.pad,
      sub(site, this.anchor),
      pad.up,
      pad.north,
      scale(pad.z, -1),
    );
    const look = LOOK[kind];
    const hv = look.heavy;
    // Budget: billows alive at once stay within ~60% of the pool, so the trail keeps its share
    // and the ring never overwrites a live billow mid-life (pop).
    const rate = this.most * 0.028 * k;
    const lifeMax = Math.min(10 + 14 * hv, 0.6 / 0.028);
    this.padAcc += dt * rate;
    const Rb = BODIES[this.bodyId]?.radius ?? 0;
    while (this.padAcc >= 1) {
      this.padAcc -= 1;
      const i = this.next;
      this.next = (this.next + 1) % this.most;
      const rnd = (a: number) => (Math.random() - 0.5) * a;
      let p: Vec3;
      let v: Vec3;
      let s0: number;
      if (Math.random() < (pad.pad.trench || pad.pad.heavy ? 0.7 : 0)) {
        // Out of a trench mouth, low and fast, fanning out.
        const side = Math.random() < 0.5 ? -1 : 1;
        p = [
          -pad.pad.raise + 2 + Math.random() * 2,
          side * (pad.pad.half + 2),
          rnd(6),
        ];
        v = [
          (2 + Math.random() * 5) * (1 - 0.6 * hv),
          side * (20 + Math.random() * 18),
          rnd(22),
        ];
        s0 = 5 + Math.random() * 4;
        if (pad.pad.heavy === "ring") {
          // Out from under the ring, to all sides.
          const a = Math.random() * 2 * Math.PI;
          const out = Math.abs(v[1]);
          p = [p[0], Math.cos(a) * 14, Math.sin(a) * 14];
          v = [v[0], Math.cos(a) * out, Math.sin(a) * out];
        } else if (pad.pad.heavy) {
          // One mouth only, to the east (z is west).
          p = [p[0], p[2], -36];
          v = [v[0], v[2] * 0.7, -Math.abs(v[1]) * 1.4];
        }
      } else {
        // Spill over the deck edges around the base.
        const a = Math.random() * Math.PI * 2;
        // (At a camp from under the stand, on the slab, to roll out and rise from there.)
        const out = pad.pad.slab ? 1.5 : Math.min(8, pad.pad.half);
        const up = pad.pad.slab ? floorOf(pad.pad) + 0.4 : 1.5;
        p = [up, Math.cos(a) * out, Math.sin(a) * out];
        v = [
          (2 + Math.random() * 3) * (1 - 0.5 * hv),
          Math.cos(a) * (10 + Math.random() * 10),
          Math.sin(a) * (10 + Math.random() * 10),
        ];
        s0 = 4 + Math.random() * 3;
      }
      if (pad.pad.slab) {
        s0 *= 0.4;
        v = scale(v, 0.55);
      } // only small ones go up from a camp
      // A small engine throws up a small cloud, thin enough that its rocket is seen through it.
      s0 *= size;
      v = scale(v, Math.sqrt(size));
      const at = add(site, fromPad(pad, p));
      this.pos.set(sub(at, this.anchor), i * 3);
      this.vel.set(fromPad(pad, v), i * 3);
      this.base.set(
        [
          s0,
          Math.min(1, look.alpha * 1.25 + 0.15) * (0.55 + 0.45 * size),
          lifeMax * (0.65 + 0.35 * Math.random()),
          Math.random(),
        ],
        i * 4,
      );
      // Billows vary a little in shade, so the bank reads as many clouds, not one.
      const sh = 0.92 + Math.random() * 0.1;
      this.tint.set(
        [look.tint[0] * sh, look.tint[1] * sh, look.tint[2] * sh],
        i * 3,
      );
      this.heavy[i] = hv;
      this.grow[i] = 4 + Math.random() * 3 + 2 * hv;
      const d = norm(at);
      this.gndR[i] =
        Rb > 0
          ? Rb + groundHeight(this.bodyId, d, Rb) - this.groundR
          : -pad.pad.raise;
      this.age[i] = 0;
      this.spawned = true;
    }
  }

  place(bodyRel: Vec3, body: Body, spinAngle: number) {
    if (!this.anchor) return;
    const p = add(bodyRel, fixedToWorld(body, this.anchor, spinAngle));
    this.mesh.position.set(p[0], p[1], p[2]);
    setTurn(this.mesh, body, spinAngle);
    const up = fixedToWorld(body, norm(this.anchor), spinAngle);
    this.uUp.value.set(up[0], up[1], up[2]);
  }

  clear() {
    this.vel.fill(0);
    this.heavy.fill(-1);
    this.age.fill(-1);
    this.anchor = null;
    this.seam.set(null);
    this.lastEmit = null;
    this.live = 0;
    this.mesh.visible = false;
  }
}
