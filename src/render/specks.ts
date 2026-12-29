// Specks that hang in the air, or over the ground where there is none, so that you see yourself move past them:
// dust and faint wisps low down, ice glints high up, sparse ground dust on airless worlds. Lit by the sun and by the lamps around.
import * as THREE from "three/webgpu";
import { dustOf } from "./worldColors";
import {
  Fn,
  Loop,
  cross,
  dot,
  float,
  hash,
  instanceIndex,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  positionGeometry,
  pow,
  sin,
  smoothstep,
  uniform,
  uniformArray,
  varying,
  vec3,
} from "three/tsl";
import { settings } from "../quality";
import type { Body } from "../sim/bodies";
import { Vec3, len, norm } from "../sim/vec";
import { fxMaterial, toFx } from "./fx";
import { worldToFixed } from "../sim/axis";
import { setTurn } from "./turn";
import { glarePx } from "./detail";

type Node = any;

const NEAR = 32;
const FAR = 128; // the cubes of air round the camera that hold the small specks and the big ones, m (FAR a multiple of NEAR)
const SHUTTER = 1 / 45; // a streak is as long as the way flown in this time, s
const GROUND_TOP = 45; // over airless ground they thin out up to here, m
const LAMPS = 7; // lamps that can light them at once
const COUNT = { low: 450, medium: 800, high: 1200, ultra: 1500 };
/** What little light there is at night. */
const NIGHT = new THREE.Color(0.05, 0.045, 0.09);
const ss = THREE.MathUtils.smoothstep;
const wrap = (x: number) => ((x % FAR) + FAR) % FAR;

/** Two cubes of specks that go along with the camera, each speck wrapping round to the far side as it leaves. All on the GPU, in one draw. */
export class Specks {
  readonly mesh: THREE.Mesh;
  private readonly uOff = uniform(new THREE.Vector3());
  private readonly uDir = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uUp = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uSun = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uLight = uniform(new THREE.Color());
  private readonly uDust = uniform(new THREE.Color());
  private readonly uStreak = uniform(0);
  private readonly uSize = uniform(1);
  private readonly uAmount = uniform(0);
  private readonly uIce = uniform(0);
  private readonly uAirless = uniform(0);
  private readonly uHeight = uniform(0); // of the camera over the ground, m
  private readonly uPixel = uniform(0.001); // a pixel's width at 1 m
  private readonly uLit = uniform(1); // how much the sun lights them, 0..1
  private readonly uLamps = uniform(0, "int");
  // Each lamp that is on: place and reach; way and cosine of the cone's edge; colour and cosine where the edge starts to fade; decay.
  private readonly uLamp = uniformArray(
    Array.from({ length: LAMPS * 4 }, () => new THREE.Vector4()),
    "vec4",
  );
  private readonly pos = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly geo = new THREE.InstancedBufferGeometry();
  private amount = 0;

  /** lamps: the scene's lights that can light them; dark ones cost nothing. */
  constructor(private readonly lamps: (THREE.SpotLight | THREE.PointLight)[]) {
    const mat = fxMaterial(
      new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
      "over",
    );
    const vA = varying(float(0), "vSpeckA") as Node;
    const vC = varying(vec3(0), "vSpeckC") as Node;
    mat.positionNode = Fn(() => {
      const h = (k: number): Node => hash(instanceIndex.add(k * 7919));
      const big = instanceIndex.mod(3).equal(0);
      const L: Node = big.select(float(FAR), float(NEAR));
      const wisp: Node = big
        .and(h(4).lessThan(0.4))
        .select(float(1), float(0))
        .mul(this.uIce.oneMinus())
        .mul(this.uAirless.oneMinus());
      const at = mod(vec3(h(1), h(2), h(3)).mul(L).add(this.uOff), L)
        .sub(L.mul(0.5))
        .toVar();
      const d = length(at).toVar();
      const view = at.div(max(d, 1e-3));
      // Drawn out along the way we go, with the flat side to the eye.
      const side = normalize(cross(this.uDir, view).add(vec3(1e-5, 0, 2e-5)));
      const along = cross(view, side);
      const w0 = mix(
        h(5)
          .mul(0.014)
          .add(0.01)
          .mul(big.select(float(2.6), float(1)))
          .mul(this.uSize),
        h(5).mul(0.12).add(0.1),
        wisp,
      ).toVar();
      const w = max(w0, d.mul(this.uPixel).mul(0.9)).toVar();
      const streak = min(
        this.uStreak.add(wisp.mul(h(6).mul(2).add(1.2))),
        L.mul(0.002),
      ).toVar();
      const x = positionGeometry.x;
      const y = positionGeometry.y;
      // In from the edge of the cube, out right before the eye; thinner where it is drawn wider than it is, or long.
      const fade = smoothstep(L.mul(0.5), L.mul(0.33), d).mul(
        smoothstep(0.6, 2.2, d),
      );
      const high = this.uHeight.add(dot(at, this.uUp));
      const ground = mix(
        float(1),
        smoothstep(GROUND_TOP, 4, high),
        this.uAirless,
      );
      const thin = pow(w0.div(w), 0.6).mul(
        pow(w.mul(8).div(streak.add(w.mul(8))), 0.22),
      );
      // Ice turns and catches the sun now and then.
      const glint = pow(
        sin(dot(at, vec3(2.1, 1.7, 2.6)).add(h(7).mul(40)))
          .mul(0.5)
          .add(0.5),
        6,
      )
        .mul(1.2)
        .add(0.3);
      // The lamps, once for each corner: never for each pixel.
      const lamp = vec3(0).toVar();
      Loop(
        { start: 0, end: this.uLamps, type: "int" },
        ({ i }: { i: Node }) => {
          const u = (k: number): Node => this.uLamp.element(i.mul(4).add(k));
          const P = u(0);
          const D = u(1);
          const C = u(2);
          const v = at.sub(P.xyz).toVar();
          const r = length(v).max(0.5).toVar();
          const reach = P.w
            .greaterThan(0)
            .select(pow(r.div(P.w).min(1), 4).oneMinus(), float(1));
          lamp.addAssign(
            C.xyz
              .mul(smoothstep(D.w, C.w, dot(v.div(r), D.xyz)))
              .mul(reach.mul(reach))
              .div(pow(r, u(3).x)),
          );
        },
      );
      const shine = min(lamp.mul(0.45), 1.8).toVar();
      const seen = max(this.uLit, min(max(shine.x, max(shine.y, shine.z)), 1))
        .mul(0.7)
        .add(0.3); // unlit they would be dark marks
      vA.assign(
        fade
          .mul(ground)
          .mul(thin)
          .mul(mix(float(0.75), float(0.12), wisp))
          .mul(mix(float(1), glint, this.uIce))
          .mul(this.uAmount)
          .mul(seen)
          .min(1),
      );
      const toward = pow(max(dot(view, this.uSun), 0), 6)
        .mul(1.1)
        .add(0.8);
      vC.assign(
        mix(
          mix(this.uDust, vec3(1), wisp.mul(0.6)),
          vec3(0.93, 0.97, 1),
          this.uIce,
        ).mul(this.uLight.mul(toward).add(shine)),
      );
      return at
        .add(this.uDir.mul(x.mul(streak)))
        .add(along.mul(x.mul(w)))
        .add(side.mul(y.mul(w)));
    })();
    const p = varying(positionGeometry.xy, "vSpeckUv") as Node;
    mat.colorNode = vC;
    mat.opacityNode = vA.mul(smoothstep(0.5, 0.1, length(p)));
    const geo = this.geo;
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
        3,
      ),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = COUNT[settings.preset];
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    toFx(this.mesh);
  }

  /**
   * dt: real seconds. cam: the camera, planet-fixed; vel: how fast the ship goes against the air and ground, planet-fixed; spin: the
   * planet's turn; ground: the land's or the sea's height under the camera; heat 0..1: how much of a fireball it is in.
   */
  update(
    dt: number,
    B: Body,
    cam: Vec3,
    vel: Vec3,
    spin: number,
    ground: number,
    camera: THREE.PerspectiveCamera,
    sunDir: THREE.Vector3,
    sun: THREE.DirectionalLight,
    heat: number,
    show: boolean,
  ) {
    const r = len(cam);
    const h = r - B.radius;
    const over = h - ground;
    const speed = len(vel);
    const A = B.atmosphere;
    const place = A
      ? 1 - ss(h, A.top * 0.5, A.top * 0.8)
      : 1 - ss(over, GROUND_TOP, GROUND_TOP + FAR / 2);
    const want =
      show && !B.star && over > 0
        ? place *
          ss(speed, 0.2, 3) *
          // (Fast, they would cross the sky in long lines, like rain.)
          (1 - ss(speed, 50, 180)) *
          (1 - heat)
        : 0;
    this.amount = show
      ? this.amount + (want - this.amount) * Math.min(1, dt * 4)
      : 0;
    this.mesh.visible = this.amount > 0.01;
    if (!this.mesh.visible) return;
    const up = norm(cam);
    const to = worldToFixed(B, [sunDir.x, sunDir.y, sunDir.z], spin);
    this.uOff.value.set(wrap(-cam[0]), wrap(-cam[1]), wrap(-cam[2]));
    if (speed > 0.05)
      this.uDir.value.set(vel[0] / speed, vel[1] / speed, vel[2] / speed);
    this.uUp.value.set(up[0], up[1], up[2]);
    this.uSun.value.set(to[0], to[1], to[2]);
    this.uStreak.value = speed * SHUTTER;
    this.uHeight.value = over;
    this.uAirless.value = A ? 0 : 1;
    this.uIce.value = A ? ss(h, A.scaleHeight, A.scaleHeight * 1.8) : 0;
    this.uDust.value.setHex(dustOf(B));
    const day = ss(this.uSun.value.dot(this.uUp.value), -0.1, 0.15);
    const lit = day * Math.min(1, Math.sqrt(sun.intensity / 3.2)); // the eye makes up for part of a faint sun
    this.uLight.value
      .copy(sun.color)
      .multiplyScalar(1.5 * lit)
      .add(NIGHT);
    this.uAmount.value = this.amount;
    this.uLit.value = lit;
    this.uSize.value = 1 + 0.8 * (1 - ss(speed, 30, 120)); // easier to see at the pace of a drive
    // (the fov of the projection as it is: a view offset narrows it)
    const tall = 2 * Math.atan(1 / camera.projectionMatrix.elements[5]);
    this.uPixel.value = glarePx(THREE.MathUtils.radToDeg(tall));
    this.geo.instanceCount = COUNT[settings.preset];
    this.mesh.position.copy(camera.position);
    setTurn(this.mesh, B, spin);
    this.light();
  }

  /** Which lamps are on, and where, as the specks see them: round the camera, in the turning planet's frame. */
  private readonly back = new THREE.Quaternion();
  private light() {
    const a = this.uLamp.array as THREE.Vector4[];
    const { pos, to } = this;
    const back = this.back.copy(this.mesh.quaternion).invert();
    let n = 0;
    for (const l of this.lamps) {
      if (l.intensity <= 0 || n === LAMPS) continue;
      l.updateWorldMatrix(true, false);
      pos.setFromMatrixPosition(l.matrixWorld);
      let edge = -3;
      let full = -2; // a point light: no cone
      to.set(0, 1, 0);
      if (l instanceof THREE.SpotLight) {
        l.target.updateWorldMatrix(true, false);
        to.setFromMatrixPosition(l.target.matrixWorld)
          .sub(pos)
          .normalize()
          .applyQuaternion(back);
        edge = Math.cos(l.angle);
        full = Math.cos(l.angle * (1 - l.penumbra));
      }
      pos.sub(this.mesh.position).applyQuaternion(back);
      const c = l.color;
      const I = l.intensity;
      const k = n++ * 4;
      a[k].set(pos.x, pos.y, pos.z, l.distance);
      a[k + 1].set(to.x, to.y, to.z, edge);
      a[k + 2].set(c.r * I, c.g * I, c.b * I, full);
      a[k + 3].set(l.decay, 0, 0, 0);
    }
    this.uLamps.value = n;
  }
}
