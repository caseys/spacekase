// The big clouds for a sky with no pass of its own (vrSky.ts: the headset, and Low): marched through as the full sky does it,
// but into a picture of all there is of them round the eye, a small square of it a frame. A frame then costs one read of it,
// for each eye the same. It is seen from where the eye was as it was begun, so it is laid on the clouds' own height, and the
// next fades in over it. Among the clouds it is all round the eye and leaves out what is near, which is worked out anew each
// frame, coarsely, on a ball about the eye (`near`): grey or bright as that cloud is, and never quite shut.
import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  clamp,
  dot,
  float,
  fract,
  int,
  interleavedGradientNoise,
  max,
  min,
  mix,
  normalize,
  screenCoordinate,
  select,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import { atBody, atWorld } from "../sim/axis";
import type { Body } from "../sim/bodies";
import { cross, len, norm, sub, type Vec3 } from "../sim/vec";
import type { AirNodes } from "./sky";

type Node = any;
const DIP = 0.09; // how far past level it reaches: from up here the horizon is lower
/** Among them: m from the eye that what is near gives way to the picture, and how far off that hangs. */
export const NEAR = [350, 1_100] as const;
export const HANGS = 1_200;
/** How much of what is behind it the thickest cloud stops, near by and further off: deep among them hints of it still show. */
const SHUT = [0.8, 0.9] as const;
const AWAY = 40_000; // m over their tops: from higher up the sheet does as well

type At = "under" | "among" | "over";
/** Where a picture is seen from and which way it lies: planet-fixed, and as uniforms in scene axes. */
class View {
  eye: Vec3 = [0, 0, 0];
  axes: [Vec3, Vec3, Vec3] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  readonly uEye = uniform(new THREE.Vector3());
  readonly uX = uniform(new THREE.Vector3());
  readonly uUp = uniform(new THREE.Vector3());
  readonly uZ = uniform(new THREE.Vector3());
  /** 1: all round, from among the clouds; 0: only up, or down. */
  readonly uRound = uniform(0);
  look(eye: Vec3, at: At) {
    this.eye = eye;
    this.uRound.value = at === "among" ? 1 : 0;
    const down = at === "over";
    const up = norm(eye).map((x) => (down ? -x : x)) as Vec3;
    const x = norm(cross(Math.abs(up[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0], up));
    this.axes = [x, up, cross(x, up)];
  }
  turn(b: Body, t: number) {
    this.uEye.value.set(...atWorld(b, t, this.eye));
    const [x, up, z] = this.axes.map((a) => atWorld(b, t, a));
    this.uX.value.set(...x);
    this.uUp.value.set(...up);
    this.uZ.value.set(...z);
  }
  copy(v: View) {
    this.eye = v.eye;
    this.axes = v.axes;
    this.uRound.value = v.uRound.value;
  }
}
const sheet = () =>
  new THREE.RenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });

export class CloudDome {
  /** 0: the sheet's own look, 1: this. */
  readonly uOn = uniform(0);
  private readonly uFade = uniform(1);
  private readonly uSteps = uniform(48, "int");
  private readonly uLights = uniform(4, "int");
  private readonly uShift = uniform(0);
  private readonly uTurns = uniform(1); // 2 while the two are of different kinds
  private readonly uShut = uniform(new THREE.Vector2(1, 1));
  private readonly uKeep = uniform(0); // how much of the last picture goes into the next
  private readonly drawn = uniform(1); // dots along it
  private readonly views = [new View(), new View()]; // the last, and the one now shown
  private readonly next = new View();
  private readonly sheets = [sheet(), sheet(), sheet()]; // the same, and the one being drawn
  private readonly reads: Node[];
  private readonly quad: THREE.QuadMesh;
  private size = 0;
  private row = 0;
  private have = 0; // pictures done since it began anew
  /** 1 while some of a picture from among them is shown. */
  round = false;

  /** air: of that world. haze: light in rgb and how much is stopped in a, from so many m off along d from a place, as it comes through the air. */
  constructor(
    private readonly air: AirNodes,
    haze: (c: Node, from: Node, d: Node, far: Node) => Node,
  ) {
    this.reads = this.views.map((_, i) =>
      texture(this.sheets[i].texture, vec2(0)),
    );
    const mat = new THREE.NodeMaterial();
    mat.blending = THREE.NoBlending;
    mat.fragmentNode = Fn(() => {
      const v = this.next;
      // The way out from a place in the square: an octahedron's upper half, laid flat, and sunk by DIP.
      const at = screenCoordinate.xy
        .div(this.drawn)
        .mul(2)
        .sub(1)
        .toVar() as Node;
      const x = at.x.add(at.y).mul(0.5);
      const z = at.x.sub(at.y).mul(0.5);
      const n = vec3(x, float(1).sub(abs(x)).sub(abs(z)), z).toVar();
      // (All round: the whole octahedron, its lower half folded out to the corners.)
      const y = float(1).sub(abs(at.x)).sub(abs(at.y));
      const under = max(y.negate(), 0);
      const ball = vec3(
        at.x.sub(select(at.x.lessThan(0), under.negate(), under)),
        y,
        at.y.sub(select(at.y.lessThan(0), under.negate(), under)),
      );
      const l = dot(n, n);
      const b = n.y.mul(DIP);
      const k = b.add(sqrt(b.mul(b).add(l.mul(1 - DIP * DIP)))).div(l);
      const round = (v.uRound as Node).greaterThan(0.5);
      const own = select(round, ball, n.mul(k).sub(vec3(0, DIP, 0))).toVar();
      const d = normalize(
        (v.uX as Node)
          .mul(own.x)
          .add((v.uUp as Node).mul(own.y))
          .add((v.uZ as Node).mul(own.z)),
      ).toVar();
      const bit = fract(
        interleavedGradientNoise(screenCoordinate.xy).add(this.uShift),
      );
      const got = vec4(0).toVar();
      const big = air.big(v.uEye, d, bit, this.uSteps, this.uLights, {
        from: select(round, float(NEAR[0]), float(0)),
        to: float(1e12),
        share: (t) =>
          select(round, smoothstep(NEAR[0], NEAR[1], t), float(1)) as Node,
      });
      got.assign(big.seen);
      // (Hung close by, the air before it would be left out.)
      got.assign(select(round, haze(got, v.uEye, d, big.far), got));
      // Some of the last one, where this looks: the grain of so few steps goes, and no picture differs much from the next.
      const { q, there } = this.reach(v.uEye, d);
      return mix(
        got,
        this.read(1, q),
        select(there.or(round), this.uKeep, float(0)),
      );
    })();
    this.quad = new THREE.QuadMesh(mat);
  }

  /**
   * What there is toward a place q (from the planet's middle): light in rgb, how much is stopped in a. round: of the
   * pictures from among the clouds (q: by reach); or of the others (q: at the clouds' own height).
   */
  seen(q: Node, round: boolean): Node {
    const of = (i: number) => {
      const is: Node = this.views[i].uRound;
      return this.read(i, q).mul(round ? is.mul(this.uShut.y) : is.oneMinus());
    };
    // (From one kind to the other, each on a surface of its own: the new one is all there before the old one goes.)
    const much = (x: Node): Node => min(x.mul(this.uTurns), 1);
    const fade: Node = this.uFade;
    return of(0)
      .mul(much(fade.oneMinus()))
      .add(of(1).mul(much(fade)));
  }
  /** About where the clouds are that an eye at o sees along d: at their own height, and whether they are there at all; else far off. */
  reach(o: Node, d: Node): { q: Node; there: Node } {
    const { uRb, uThick } = this.air;
    const R = uRb.add(uThick.mul(0.35));
    const mid = dot(o, d).negate().toVar();
    const half = R.mul(R).sub(dot(o, o)).add(mid.mul(mid)).toVar();
    const root = sqrt(max(half, 0)).toVar();
    const t = select(
      dot(o, o).lessThan(R.mul(R)),
      mid.add(root),
      mid.sub(root),
    ).toVar();
    const there = half.greaterThan(0).and(t.greaterThan(0));
    return {
      q: o.add(d.mul(select(there, clamp(t, HANGS, 60_000), float(60_000)))),
      there,
    };
  }
  /** What of the clouds is near by along d, from the eye o: the same. For the corners of a ball about it. */
  near(o: Node, d: Node): Node {
    const { seen } = this.air.big(o, d, float(0.5), int(12), int(3), {
      from: float(0),
      to: float(NEAR[1]),
      share: (t) => smoothstep(NEAR[1], NEAR[0], t) as Node,
    });
    return seen.mul(this.uShut.x);
  }
  /** Of one of the two. */
  private read(i: number, q: Node): Node {
    const v = this.views[i];
    const way = normalize(q.sub(v.uEye)).toVar();
    const round = (v.uRound as Node).greaterThan(0.5);
    const own = vec3(
      dot(way, v.uX),
      dot(way, v.uUp).add(select(round, float(0), float(DIP))),
      dot(way, v.uZ),
    ).toVar();
    const n = own.div(abs(own.x).add(abs(own.y)).add(abs(own.z))).toVar();
    const less = (a: Node, b: Node): Node =>
      abs(b)
        .oneMinus()
        .mul(select(a.lessThan(0), float(-1), float(1)));
    const ball = select(
      n.y.lessThan(0),
      vec2(less(n.x, n.z), less(n.z, n.x)),
      n.xz,
    );
    const at = select(round, ball, vec2(n.x.add(n.z), n.x.sub(n.z)))
      .mul(0.5)
      .add(0.5);
    // (Past its edge there is nothing.)
    return this.reads[i]
      .sample(at)
      .mul(select(own.y.greaterThan(0).or(round), float(1), float(0)));
  }

  /** eye: the camera from the planet's middle (scene axes); foot, top: of the clouds, m from there too. */
  update(
    renderer: THREE.WebGPURenderer,
    b: Body,
    t: number,
    eye: THREE.Vector3,
    foot: number,
    top: number,
    on: boolean,
  ) {
    const { cloudDome: size, cloudTiles: tiles } = Q();
    const r = eye.length();
    const { smoothstep: ease } = THREE.MathUtils;
    const near = 1 - ease(r, top + AWAY * 0.6, top + AWAY);
    const want = on && size > 0 && near > 0;
    if (!want) this.have = this.row = 0;
    const at: At = r < foot - 60 ? "under" : r > top + 200 ? "over" : "among";
    this.uOn.value = want && this.have ? near : 0;
    this.round = want && this.views.some((v) => v.uRound.value > 0);
    const deep =
      ease(r, foot, foot + 500) * (1 - ease(r, top - 1_300, top - 500));
    this.uShut.value.set(1 - (1 - SHUT[0]) * deep, 1 - (1 - SHUT[1]) * deep);
    if (!want) return;
    if (size !== this.size) {
      for (const s of this.sheets) s.setSize(size, size);
      this.size = size;
      this.drawn.value = size;
      this.have = this.row = 0;
    }
    if (!this.row) {
      this.next.look(atBody(b, t, [eye.x, eye.y, eye.z]), at);
      this.uShift.value = (this.uShift.value + 0.618) % 1;
      const q = Q();
      this.uSteps.value = q.domeSteps;
      this.uLights.value = Math.min(5, q.cloudLight);
      // (Gone far since the last, for how near they are, that one shows them out of place.)
      const moved = len(sub(this.next.eye, this.views[1].eye));
      const off =
        at === "among" ? HANGS : Math.abs(r - foot - 0.35 * (top - foot));
      const same = this.next.uRound.value === this.views[1].uRound.value;
      this.uKeep.value =
        this.have && same
          ? 0.55 * Math.max(0, 1 - (8 * moved) / Math.max(off, 1))
          : 0;
    }
    this.next.turn(b, t);
    for (const v of this.views) v.turn(b, t);
    // (The first is wanted at once: in a few frames, not in a second.)
    // (So is one that is all round, or no longer.)
    const soon =
      !this.have || this.next.uRound.value !== this.views[1].uRound.value;
    for (let k = soon ? 4 : 1; k > 0 && this.row < tiles * tiles; k--)
      this.draw(renderer, tiles);
    if (this.row === tiles * tiles) this.turnOver();
    this.uFade.value =
      this.have > 1 ? Math.min(1, (this.row / tiles / tiles) * 1.5) : 1;
    this.views[1].turn(b, t);
    this.uTurns.value =
      this.views[0].uRound.value === this.views[1].uRound.value ? 1 : 2;
  }
  /** The one just drawn is shown, and the one shown fades from it. */
  private turnOver() {
    const [was, now, next] = this.sheets;
    this.sheets.splice(0, 3, now, next, was);
    this.views[0].copy(this.views[1]);
    this.views[1].copy(this.next);
    this.reads.forEach((x, i) => (x.value = this.sheets[i].texture));
    this.row = 0;
    this.have++;
  }
  private draw(renderer: THREE.WebGPURenderer, tiles: number) {
    const rt = this.sheets[2];
    const n = Math.ceil(this.size / tiles);
    rt.scissor.set(
      (this.row % tiles) * n,
      Math.floor(this.row / tiles) * n,
      n,
      n,
    );
    rt.scissorTest = true;
    this.row++;
    const before = renderer.getRenderTarget();
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(rt);
    this.quad.render(renderer);
    renderer.setRenderTarget(before);
    renderer.autoClear = clear;
  }
}
