// Soft dark where things meet: between the parts of a ship, under its engines, at the foot of a wall. Light from all round
// reaches less of such places. It is worked out from the depth of the finished world alone, in a small picture, and laid
// over the world as a dark film at the back of the effects' own pass (fx.ts): the sky's shader has no texture to spare.
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  abs,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  fract,
  int,
  length,
  max,
  min,
  normalize,
  perspectiveDepthToViewZ,
  positionGeometry,
  rtt,
  screenCoordinate,
  screenUV,
  select,
  sin,
  smoothstep,
  sqrt,
  textureSize,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import { FX_LAYER, fxMaterial } from "./fx";

type Node = any;
const SMALL = 0.5; // of the screen's pixels, each way
const FAR = 450; // m from the camera to where there is none left
const WIDE = 0.09; // how far round a place is looked, as a share of its distance
const LEAST = 0.12; // m
const MOST = 3.5;
const DARK = 0.85; // how dark the deepest get, 0..1

export class Nooks {
  private readonly uArms = uniform(4, "int");
  private readonly uSteps = uniform(2, "int");
  private readonly uTan = uniform(new THREE.Vector2(1, 1));
  private readonly uNear = uniform(0.1);
  private readonly uFar = uniform(1e9);
  private pass: Node = null;
  private film!: THREE.Mesh;
  /** Whether it is wanted now. */
  on = false;

  /** depth, color: the finished world's, before the air is laid over it. */
  build(scene: THREE.Object3D, depth: Node, color: Node) {
    const size: Node = vec2((textureSize as Node)(depth, int(0)));
    /** The middle of the pixel of the depth uv is in. This picture's own middles are on the corners between four, where rounding picks one or another: a tread over all that is flat. */
    const mid = (uv: Node): Node => floor(uv.mul(size)).add(0.5).div(size);
    /** m along the view's axis to what is at uv; next to nothing where there is only sky. */
    const away = (uv: Node): Node => {
      const z = depth.sample(uv).x;
      const d: Node = perspectiveDepthToViewZ(z, this.uNear, this.uFar);
      return (select as Node)(z.lessThanEqual(0), float(1e6), d.negate());
    };
    const at = (uv: Node, d: Node): Node =>
      vec3(
        uv.x.mul(2).sub(1).mul(this.uTan.x).mul(d),
        uv.y.mul(-2).add(1).mul(this.uTan.y).mul(d),
        d.negate(),
      );
    const look = Fn(() => {
      // (a quarter of a pixel off the corner, so that it is always the same one of the four)
      const uv = mid(screenUV.add(vec2(0.25).div(size))).toVar();
      const d = away(uv).toVar();
      const open = float(1).toVar();
      If(d.lessThan(FAR), () => {
        const p = at(uv, d).toVar();
        const px = vec2(1).div(size).toVar();
        // Which way it faces, from its neighbours: on each axis the one whose depth is nearer its own.
        const side = (by: Node): Node => {
          const a = uv.add(by).toVar();
          const b = uv.sub(by).toVar();
          const da = away(a).toVar();
          const db = away(b).toVar();
          return (select as Node)(
            abs(da.sub(d)).lessThan(abs(db.sub(d))),
            at(a, da).sub(p),
            p.sub(at(b, db)),
          );
        };
        const n = normalize(
          cross(side(vec2(px.x, 0)), side(vec2(0, px.y.negate()))),
        ).toVar();
        const r = d.mul(WIDE).clamp(LEAST, MOST).toVar();
        const reach = vec2(r).div(this.uTan).div(d).mul(0.5).toVar();
        // Sixteen ways to look, one for each pixel of four by four: how far the arms are turned, and how far out along them.
        const cell = floor(screenCoordinate.xy).mod(4).toVar();
        const turn = cell.x.mul(4).add(cell.y).toVar();
        const spin = turn.add(0.5).div(16).toVar();
        const nudge = fract(turn.mul(0.618034)).toVar();
        const shut = float(0).toVar();
        Loop(
          { start: 0, end: this.uArms, type: "int" } as Node,
          ({ i }: { i: Node }) => {
            const a = float(i)
              .add(spin)
              .mul(2 * Math.PI)
              .div(float(this.uArms));
            const way = vec2(cos(a), sin(a)).mul(reach).toVar();
            Loop(
              { start: 0, end: this.uSteps, type: "int", name: "j" } as Node,
              (({ j }: { j: Node }) => {
                const s = float(j).add(nudge).add(0.15).div(float(this.uSteps));
                const q = mid(uv.add(way.mul(s))).toVar();
                const v = at(q, away(q)).sub(p).toVar();
                const l2 = max(dot(v, v), 1e-6);
                const l = sqrt(l2);
                // (What only just rises over the ground is the ground's own unevenness.)
                shut.addAssign(
                  max(dot(v, n).div(l).sub(0.12), 0).mul(
                    max(float(1).sub(l2.div(r.mul(r))), 0),
                  ),
                );
              }) as Node,
            );
          },
        );
        const much = shut.div(float(this.uArms.mul(this.uSteps))).mul(6);
        open.assign(
          float(1).sub(
            min(much, 1)
              .mul(DARK)
              .mul(smoothstep(FAR, FAR * 0.4, d)),
          ),
        );
      });
      return vec4(open, min(d, 1e4), 0, 1);
    });
    this.pass = rtt(look(), null, null, {
      resolutionScale: SMALL,
      depthBuffer: false,
      type: THREE.HalfFloatType,
      format: THREE.RGFormat, // (how open, and how far)
    });

    const m = fxMaterial(new THREE.MeshBasicNodeMaterial(), "over");
    m.depthTest = false;
    m.fog = false;
    m.vertexNode = vec4(positionGeometry.xy, 0.5, 1);
    m.colorNode = vec3(0);
    m.opacityNode = Fn(() => {
      const uv = screenUV;
      const size = vec2((textureSize as Node)(this.pass, int(0))).toVar();
      const own = this.pass.sample(uv).toVar();
      // The mean of just four by four of its pixels, in which every turn of the looks comes once, so that none of their
      // pattern is left; over what is about as far off only. Three samples each way, between pixels, take in all of them.
      const at = uv.mul(size).sub(2).toVar();
      const f = fract(at).toVar();
      const from = floor(at).add(0.5).toVar();
      const ways = [
        { w: f.negate().add(2), at: float(1).div(f.negate().add(2)) },
        { w: vec2(1), at: vec2(2) },
        { w: f.add(1), at: f.div(f.add(1)).add(3) },
      ].map((o) => ({ w: vec2(o.w).toVar(), at: vec2(o.at).toVar() }));
      // (where nothing near is about as far off, as on a silhouette, nothing is darkened: not black)
      const sum = float(1e-4).toVar();
      const w = float(1e-4).toVar();
      for (const x of ways)
        for (const y of ways) {
          const o = this.pass
            .sample(from.add(vec2(x.at.x, y.at.y)).div(size))
            .toVar();
          const k = exp(abs(o.y.sub(own.y)).div(own.y.mul(0.03)).negate())
            .mul(x.w.x)
            .mul(y.w.y);
          sum.addAssign(o.x.mul(k));
          w.addAssign(k);
        }
      // Sunlight comes from one side: it reaches into nooks, so what is bright with it darkens less.
      const lum = length(color.sample(uv).rgb);
      return float(1)
        .sub(sum.div(w))
        .mul(float(1).sub(smoothstep(0.8, 2.4, lum).mul(0.35)));
    })();
    this.film = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
    this.film.layers.set(FX_LAYER);
    this.film.frustumCulled = false;
    this.film.renderOrder = -1e6;
    this.film.visible = false;
    scene.add(this.film);
  }

  /** Draw the effects' pass with the film at its back: it is in the world for no other picture. */
  during<T>(draw: () => T): T {
    this.film.visible = this.on;
    const it = draw();
    this.film.visible = false;
    return it;
  }

  update(camera: THREE.PerspectiveCamera, wanted: boolean) {
    const n = Q().nooks;
    this.on = wanted && n > 0;
    if (!this.on) return;
    [this.uArms.value, this.uSteps.value] = [
      [4, 2],
      [6, 3],
      [8, 4],
    ][n - 1];
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    this.uTan.value.set(t * camera.aspect, t);
    this.uNear.value = camera.near;
    this.uFar.value = camera.far;
  }

  /** Give its picture back (it is made again when drawn once more). */
  dispose() {
    this.pass?.renderTarget.dispose();
  }

  /** The scene's depth is of another kind now (anti-aliasing changed). (needsUpdate would do nothing: three.js doesn't tell the two kinds apart.) */
  remake() {
    this.pass?._quadMesh.material.dispose();
  }
}
