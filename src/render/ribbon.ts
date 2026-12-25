import * as THREE from "three/webgpu";
import {
  attribute,
  cameraProjectionMatrix,
  float,
  fwidth,
  materialOpacity,
  modelViewMatrix,
  positionLocal,
  smoothstep,
  uniform,
  varying,
  vec2,
  vec4,
} from "three/tsl";

/** Width of the map's lines, in CSS pixels: the same on every screen and quality setting. */
const WIDTH = 2;
/** How much of its opacity a hidden part keeps (showHidden). */
const HIDDEN = 0.55;
/** The view in CSS pixels, kept current by setRibbonView(). */
const view = uniform(new THREE.Vector2(1, 1));
export function setRibbonView(w: number, h: number) {
  view.value.set(w, h);
}

// The GPU draws its own lines one pixel wide and no more, so a wider one is a strip: every point twice, pushed
// apart across the line's direction on screen. That direction comes from the tangent rather than the next point,
// so it stays right where the line runs past the camera, and the strip never overlaps itself (no beads).

const side: any = attribute("side", "float");
const P: any = cameraProjectionMatrix
  .mul(modelViewMatrix)
  .mul(vec4(positionLocal, 1));
const T: any = cameraProjectionMatrix
  .mul(modelViewMatrix)
  .mul(vec4(attribute("tangent3", "vec3") as any, 0));
const along: any = T.xy.mul(P.w).sub(P.xy.mul(T.w)).mul(view);
const dir: any = along.div(along.length().max(1e-20));
/** Where two lines coincide, the one lifted more is on top, instead of the two flickering through each other. */
const lift: any = uniform(0).onObjectUpdate(
  ({ object }: any) => (object as Ribbon).lift,
);
// Half a pixel more each side, for the soft edge.
const vertex: any = vec4(
  P.xy.add(
    vec2(dir.y.negate(), dir.x)
      .div(view)
      .mul(side.mul(WIDTH + 1))
      .mul(P.w),
  ),
  P.z.mul(lift.add(1)),
  P.w,
);
const across: any = (varying(side) as any).abs();
const edge: any = float(1).sub(
  smoothstep(float(1).sub(fwidth(across).mul(1.5)), float(1), across),
);

/**
 * A soft-edged line of constant width on screen. Fill pts (xyz per point) and cols (rgb, or rgba with
 * alpha on), then commit. pairs: separate segments, two points each, instead of one path.
 */
export class Ribbon extends THREE.Mesh<
  THREE.BufferGeometry,
  THREE.MeshBasicNodeMaterial
> {
  readonly pts: Float32Array;
  readonly cols: Float32Array;
  /** Drawn as if this much nearer the camera (a fraction of its distance). */
  lift = 0;
  constructor(
    /** (not `count`: three.js draws anything that has one so many times over) */
    readonly points: number,
    private readonly pairs = false,
    private readonly alpha = false,
    depthWrite = true,
  ) {
    const count = points;
    const g = new THREE.BufferGeometry();
    const comps = alpha ? 4 : 3;
    const sides = new Float32Array(count * 2);
    const index: number[] = [];
    for (let i = 0; i < count; i++) {
      sides[i * 2] = -1;
      sides[i * 2 + 1] = 1;
      if (i + 1 < count && !(pairs && i % 2))
        index.push(
          i * 2,
          i * 2 + 1,
          i * 2 + 2,
          i * 2 + 2,
          i * 2 + 1,
          i * 2 + 3,
        );
    }
    g.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(count * 6), 3),
    );
    g.setAttribute(
      "tangent3",
      new THREE.BufferAttribute(new Float32Array(count * 6), 3),
    );
    g.setAttribute(
      "color",
      new THREE.BufferAttribute(
        new Float32Array(count * 2 * comps).fill(1),
        comps,
      ),
    );
    g.setAttribute("side", new THREE.BufferAttribute(sides, 1));
    g.setIndex(index);
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      vertexColors: true,
      depthWrite,
      side: THREE.DoubleSide,
    });
    m.vertexNode = vertex;
    m.opacityNode = materialOpacity.mul(edge);
    if (depthWrite) m.maskNode = edge.greaterThan(0.4); // where it writes depth, the air and clouds behind it are left out: not through its faint edge
    super(g, m);
    this.pts = new Float32Array(count * 3);
    this.cols = new Float32Array(count * comps).fill(1);
    this.frustumCulled = false;
  }
  private behind: THREE.Mesh | null = null;
  /** Faintly, the parts something stands in front of as well: in the map, an orbit behind its world. */
  showHidden(on: boolean) {
    if (!this.behind) {
      if (!on) return;
      const m = this.material.clone();
      m.depthFunc = THREE.GreaterDepth;
      m.depthWrite = false;
      m.maskNode = null;
      m.opacity = this.material.opacity * HIDDEN;
      this.behind = new THREE.Mesh(this.geometry, m);
      this.behind.frustumCulled = false;
      this.add(this.behind);
    }
    this.behind.visible = on;
    this.behind.layers.mask = this.layers.mask;
    this.behind.renderOrder = this.lift; // (the later path on top here as well)
    Object.assign(this.behind, { lift: this.lift }); // (the vertices read it off what is drawn)
  }
  commitPoints() {
    const { pts, points: count } = this;
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    const tan = this.geometry.attributes.tangent3 as THREE.BufferAttribute;
    const p = pos.array as Float32Array;
    const q = tan.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const a = (this.pairs ? i - (i % 2) : Math.max(0, i - 1)) * 3;
      const b = (this.pairs ? i - (i % 2) + 1 : Math.min(count - 1, i + 1)) * 3;
      const x = pts[b] - pts[a];
      const y = pts[b + 1] - pts[a + 1];
      const z = pts[b + 2] - pts[a + 2];
      const l = Math.hypot(x, y, z) || 1;
      for (let k = i * 6; k <= i * 6 + 3; k += 3) {
        p[k] = pts[i * 3];
        p[k + 1] = pts[i * 3 + 1];
        p[k + 2] = pts[i * 3 + 2];
        q[k] = x / l;
        q[k + 1] = y / l;
        q[k + 2] = z / l;
      }
    }
    pos.needsUpdate = tan.needsUpdate = true;
  }
  commitColors() {
    const n = this.alpha ? 4 : 3;
    const at = this.geometry.attributes.color as THREE.BufferAttribute;
    const c = at.array as Float32Array;
    for (let i = 0; i < this.points; i++) {
      for (let k = 0; k < n; k++)
        c[i * 2 * n + k] = c[(i * 2 + 1) * n + k] = this.cols[i * n + k];
    }
    at.needsUpdate = true;
  }
  dispose() {
    this.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
