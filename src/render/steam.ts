import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  cameraPosition,
  clamp,
  dot,
  float,
  instancedBufferAttribute,
  length,
  modelWorldMatrix,
  mix,
  normalize,
  pow,
  select,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { fxMaterial, toFx } from "./fx";
import { bakedNoise, NOISE_PERIOD } from "./noiseTex";
import { SUN_DIR } from "./terrain";
import { Q } from "../quality";
import { sampleTerrain, surfaceHeight } from "../terrain/height";
import { VOLCANOES } from "../terrain/vents";
import type { Body } from "../sim/bodies";
import { setTurn } from "./turn";
import { type Vec3, cross, norm, scale } from "../sim/vec";
import { comesLater } from "./ahead";

type Node = any;

/** Kinds of puff: a volcano's plume, a bank of steam seen from afar, a vent's thin plume on the ice. */
const PLUME = 0;
const BANK = 1;
const JET = 2;
/** Below this alpha nothing is drawn. */
const FAINT = 0.01;

/** Where steam comes up through Cinder's ice, the same for everyone: points well inside the flats. */
export function iceVents(B: Body, most: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < 900 && out.length < most; i++) {
    const z = 1 - 2 * ((i * 0.618034 + 0.13) % 1);
    const r = Math.sqrt(1 - z * z);
    const a = i * 2.39996 * 7.3;
    const d: Vec3 = [r * Math.cos(a), z, r * Math.sin(a)];
    if (sampleTerrain(B.id, d, B.radius).aux > 0.75) out.push(d);
  }
  return out;
}

/** A sideways direction at d, by number. */
function side(d: Vec3, k: number): Vec3 {
  const e = norm(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const n = cross(d, e);
  const a = k * 2.39996;
  return norm([
    e[0] * Math.cos(a) + n[0] * Math.sin(a),
    e[1] * Math.cos(a) + n[1] * Math.sin(a),
    e[2] * Math.cos(a) + n[2] * Math.sin(a),
  ]);
}

/**
 * Cinder's steam: thin plumes rising from its volcanoes and from vents in its ice, tall and straight in the weak pull and
 * with no air to stop them, and soft banks of it over the flats seen from afar. Each puff goes round its own life on the
 * clock, worked out in the shader: nothing is moved on the CPU. One draw, in the world's own frame.
 */
export class Steam {
  readonly mesh: THREE.Sprite;
  private readonly uT = uniform(0);
  /** How much of it there is (Q().steam). */
  readonly level = Q().steam;

  constructor(B: Body) {
    const q = this.level;
    const perPlume = [8, 16, 24][q];
    const perJet = [0, 5, 9][q];
    const vents = iceVents(B, 70);
    const R = B.radius;
    const rows: number[][] = [];
    let k = 0;
    const add = (
      kind: number,
      at: Vec3,
      up: Vec3,
      high: number,
      wide: number,
      life: number,
      s0: number,
      s1: number,
      alpha: number,
      glow: number,
    ) => {
      const s = side(up, k++);
      rows.push([
        ...at,
        kind,
        ...up,
        high,
        ...s,
        wide,
        (k * 0.618034) % 1,
        life,
        s0,
        s1,
        alpha,
        (k * 0.3819) % 1,
        glow,
        0,
      ]);
    };
    const ground = (d: Vec3) => scale(d, R + surfaceHeight(B.id, d, R));
    for (const v of VOLCANOES) {
      const at = ground(v.at);
      for (let i = 0; i < perPlume; i++)
        add(PLUME, at, v.at, 5_000, 1_100, 80, 260, 2_200, 0.6, 1);
      add(BANK, at, v.at, 3_500, 1_600, 1, 9_000, 0, 0.5, 0);
    }
    for (const d of vents) {
      const at = ground(d);
      for (let i = 0; i < perJet; i++)
        add(JET, at, d, 1_300, 30, 30, 20, 260, 0.6, 0.6);
      add(BANK, at, d, 900, 1_200, 1, 6_000, 0, 0.42, 0);
    }
    const N = rows.length;
    const attr = (j: number) => {
      const a = new Float32Array(N * 4);
      rows.forEach((r, i) => a.set(r.slice(j * 4, j * 4 + 4), i * 4));
      return instancedBufferAttribute(new THREE.InstancedBufferAttribute(a, 4));
    };
    const [a0, a1, a2, a3, a4]: Node[] = [0, 1, 2, 3, 4].map(attr);
    const kind = a0.w;
    const t = this.uT;
    // Plumes: each puff rises from the vent and slows toward the top, spreading as it goes; banks breathe and drift a little.
    const f = t.div(a3.y).add(a3.x).fract();
    const rise = float(1).sub(pow(float(1).sub(f), 2));
    const isBank = kind.equal(BANK);
    const sway = t.mul(0.012).add(a3.x.mul(6.3)).sin();
    const pos = a0.xyz.add(
      select(
        isBank,
        a1.xyz.mul(a1.w).add(a2.xyz.mul(a2.w.mul(sway))),
        a1.xyz.mul(a1.w.mul(rise)).add(a2.xyz.mul(a2.w.mul(f))),
      ),
    );
    const size = select(
      isBank,
      a3.z.mul(t.mul(0.05).add(a3.x.mul(20)).sin().mul(0.07).add(1)),
      mix(a3.z, a3.w, f.sqrt()),
    );
    const world = modelWorldMatrix.mul(vec4(pos, 1)).xyz;
    const far = length(world.sub(cameraPosition));
    const upW = normalize(modelWorldMatrix.mul(vec4(a1.xyz, 0)).xyz);
    const day = smoothstep(-0.15, 0.35, dot(upW, SUN_DIR));
    // Banks are for afar (close by, the plumes in them show); a vent's thin plume is too small to see from orbit.
    const seen = select(
      isBank,
      smoothstep(15_000, 40_000, far),
      select(kind.equal(JET), smoothstep(45_000, 20_000, far), float(1)),
    );
    const life = select(
      isBank,
      float(1),
      smoothstep(0, 0.03, f).mul(pow(float(1).sub(f), 0.8)),
    );
    const alpha = a4.x.mul(seen).mul(life);
    const mat = comesLater(fxMaterial(new THREE.SpriteNodeMaterial(), "over"));
    mat.positionNode = pos;
    // (One too faint to show takes up no room, or a bank would fill the screen from close by for nothing.)
    mat.scaleNode = select(alpha.lessThan(FAINT), float(0), size);
    const p = uv().sub(0.5).mul(2);
    const r = length(p);
    const off = vec2(
      a4.y.mul(NOISE_PERIOD),
      a4.y.mul(7.3).fract().mul(NOISE_PERIOD),
    );
    const lump = bakedNoise(
      uv()
        .mul(2.2)
        .add(off)
        .add(select(isBank, t.mul(0.01), f.mul(0.8))),
    );
    // (banks: softer still, all edge)
    const shape = smoothstep(1, 0.1, r)
      .mul(select(isBank, smoothstep(1, 0, r), float(1)))
      .mul(lump.mul(0.4).add(0.6));
    // Lit by the sun where the vent has it; faint in the night, warm low over a crater.
    const warm = a4.z
      .mul(smoothstep(0.05, 0, f))
      .mul(select(isBank, float(0), float(1)));
    mat.colorNode = vec3(0.93, 0.95, 1)
      .mul(day.mul(0.88).add(0.1))
      .add(vec3(1, 0.42, 0.14).mul(warm.mul(1.6)));
    mat.opacityNode = Fn(() => {
      const a = clamp(shape.mul(alpha), 0, 1);
      If(a.lessThan(FAINT), () => {
        Discard();
      });
      return a;
    })();
    this.mesh = new THREE.Sprite(mat);
    this.mesh.count = N;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    toFx(this.mesh);
  }

  /** Each frame, with the world's ground: where the world is and how far it has turned. */
  place(bodyRel: Vec3, B: Body, spinAngle: number) {
    this.mesh.position.set(...bodyRel);
    setTurn(this.mesh, B, spinAngle);
    this.mesh.visible = true;
    this.uT.value = (performance.now() / 1000) % 100_000;
  }

  dispose() {
    this.mesh.removeFromParent();
    (this.mesh.material as THREE.Material).dispose();
  }
}
