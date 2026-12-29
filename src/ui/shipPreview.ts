import * as THREE from "three/webgpu";
import { studio } from "../editor/thumbs";
import { launchModules, modulePose, moduleStates } from "../modules";
import { freeObjects } from "../render/free";
import { frameLimit } from "../quality";
import { haveModels, poseModel, restWheel } from "../render/models";
import { wornBy } from "../render/paints";
import { buildFairing, buildPart, buildShroud } from "../render/partmesh";
import { pictureContext } from "../render/vivid";
import { partDef } from "../vessel/catalog";
import { compile, type Compiled, type Craft } from "../vessel/craft";
import { standsOn, wheelsOf } from "../sim/wheels";
import { Pace } from "./pace";

/** Buffer size of every picture, px. */
export const SHOT = { w: 360, h: 480 };
const TURN = 0.7; // rad/s
const FOV = 20;

/** A whole ship: a rocket as it stands on the pad, its axis at the origin, and what goes on wheels standing on them, its nose to +Z and its middle at the origin (wheels: true). */
export function shipModel(
  k: Compiled,
  has: (seg: number, part?: number) => boolean = () => true,
) {
  const g = new THREE.Group();
  const wears = wornBy(k);
  for (const [i, p] of k.parts.entries()) {
    if (!has(p.seg, i)) continue;
    const d = partDef(p.def);
    const m = buildPart(d, wears(p), p);
    const states = moduleStates(d, p.mod);
    if (states) {
      launchModules(d, states);
      poseModel(m, modulePose(d, states));
    }
    restWheel(m, p);
    m.position.set(...p.pos);
    m.rotation.set(p.pitch, p.rot, p.roll, "YXZ");
    g.add(m);
  }
  for (const f of k.fairings) if (has(f.seg)) g.add(buildFairing(f));
  for (const s of k.shrouds) if (has(s.seg)) g.add(buildShroud(s));
  g.traverse((o) => {
    o.castShadow = o.receiveShadow = false;
  });
  const model = new THREE.Group().add(g);
  const W = wheelsOf(k.parts);
  const wheels =
    !!W &&
    W.list.length > 2 &&
    (W.up[1] > 0.5 || standsOn(W, k.parts, () => true));
  if (wheels) {
    const [right, up, ahead] = [W.right, W.up, W.fwd].map(
      (v) => new THREE.Vector3(...v),
    );
    g.quaternion
      .setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(right.negate(), up, ahead),
      )
      .invert();
    const mid = new THREE.Box3()
      .setFromObject(g)
      .getCenter(new THREE.Vector3());
    g.position.set(-mid.x, 0, -mid.z);
  }
  return { model, wheels };
}

/** How far off (level) a camera this much over it sees all of it, however it is turned: from the corners of its pieces. */
function roundFit(model: THREE.Group, y: number, over: number) {
  const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const long = Math.hypot(1, over);
  let far = 1;
  const p = new THREE.Vector3();
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    for (let i = 0; i < 8; i++) {
      p.set(
        i & 1 ? max.x : min.x,
        i & 2 ? max.y : min.y,
        i & 4 ? max.z : min.z,
      ).applyMatrix4(o.matrixWorld);
      const r = Math.hypot(p.x, p.z);
      const up = p.y - y;
      for (let a = 0; a < Math.PI * 2; a += 0.2) {
        const near = r * Math.cos(a);
        far = Math.max(
          far,
          (near + up * over) / long +
            Math.max(
              Math.abs(r * Math.sin(a)) / (t * (SHOT.w / SHOT.h)),
              Math.abs(up - near * over) / long / t,
            ),
        );
      }
    }
  });
  return (far * 1.04) / long;
}

interface Shown {
  craft: Craft;
  to: CanvasRenderingContext2D;
  model: THREE.Group | null;
  angle: number;
  y: number;
  dist: number;
  /** How far the camera is over its middle, of how far it is away. */ over: number;
  drawn: boolean;
}

/** The one in view, or the least far from it. */
function nearest(all: Iterable<Shown>): Shown {
  const off = ({ to }: Shown) => {
    const { top, bottom } = to.canvas.getBoundingClientRect();
    return Math.max(0, top - innerHeight, -bottom);
  };
  return [...all].reduce((a, b) => (off(b) < off(a) ? b : a));
}
/** Until the next frame, or a little longer where a page out of sight gets hardly any. */
const breath = () =>
  new Promise<void>((ok) => {
    requestAnimationFrame(() => ok());
    setTimeout(ok, 50);
  });

/**
 * Pictures of ships, each on its own 2D canvas, all drawn by one small renderer that lives only as long as they are
 * on screen. A ship stands still until it is told to turn.
 */
export class ShipPreviews {
  private readonly all: Shown[];
  private readonly turning = new Set<number>();
  private st: Awaited<ReturnType<typeof studio>> | null = null;
  private raf = 0;
  private readonly pace = new Pace();
  private last = 0;
  private over = false;
  private stale = false;
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)")
    .matches;

  constructor(ships: { craft: Craft; canvas: HTMLCanvasElement }[]) {
    this.all = ships.map(({ craft, canvas }) => {
      canvas.width = SHOT.w;
      canvas.height = SHOT.h;
      return {
        craft,
        to: pictureContext(canvas),
        model: null,
        angle: Math.PI + 0.5,
        y: 0,
        dist: 1,
        over: 0.12,
        drawn: false,
      };
    });
    void this.start().catch((e) => console.warn("No ship previews", e));
  }
  /** Which ships turn, from now on. */
  turn(which: number[]) {
    this.turning.clear();
    if (!this.still) for (const i of which) this.turning.add(i);
  }
  /** The livery changed: every picture again, once a frame at most. */
  repaint() {
    this.stale = true;
  }
  private async start() {
    const st = await studio(SHOT.w, SHOT.h);
    if (this.over) return void st.r.dispose();
    this.st = st;
    st.cam.fov = FOV;
    st.cam.near = 1;
    st.cam.far = 1000;
    // One at a time: each builds its meshes and shaders, and the page stays alive in between. Those in view come first.
    const left = new Set(this.all);
    while (left.size) {
      const s = nearest(left);
      left.delete(s);
      await haveModels(s.craft.parts.map((p) => p.part));
      if (this.over) return;
      try {
        await st.ahead.build(() => this.look(s)); // its shaders, side by side
        if (this.over) return;
        this.draw(s);
      } catch (e) {
        console.warn(`No preview of ${s.craft.name}`, e); // the others may be fine
      }
      await breath();
    }
    this.last = performance.now();
    const loop = (now: number) => {
      if (this.over) return;
      this.raf = requestAnimationFrame(loop);
      if (!this.pace.due(frameLimit())) return;
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      for (const i of this.turning) this.all[i].angle += TURN * dt;
      for (const [i, s] of this.all.entries())
        if (this.stale || this.turning.has(i)) this.draw(s);
      this.stale = false;
    };
    this.raf = requestAnimationFrame(loop);
  }
  private look(s: Shown) {
    const { r, scene, cam } = this.st!;
    if (!s.model) {
      const { model, wheels } = shipModel(compile(s.craft));
      s.model = model;
      const b = new THREE.Box3().setFromObject(s.model);
      const half = (b.max.y - b.min.y) / 2;
      const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      const wide = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z); // it turns about its axis
      s.y = (b.max.y + b.min.y) / 2;
      s.dist = Math.max(half / t, wide / (t * (SHOT.w / SHOT.h))) * 1.06 + wide;
      if (wheels) {
        s.angle = 0.7; // nose to us, and to the right as in the builder
        s.over = 0.3;
        s.dist = roundFit(model, s.y, s.over);
      }
    }
    s.model.rotation.y = s.angle;
    cam.position.set(0, s.y + s.dist * s.over, s.dist);
    cam.lookAt(0, s.y, 0);
    cam.updateProjectionMatrix();
    scene.add(s.model);
    r.render(scene, cam);
    scene.remove(s.model);
  }
  private draw(s: Shown) {
    this.look(s);
    const { r } = this.st!;
    // In the same task as the render: after it the renderer's canvas may be empty again.
    s.to.clearRect(0, 0, SHOT.w, SHOT.h);
    s.to.drawImage(r.domElement, 0, 0, SHOT.w, SHOT.h);
    if (!s.drawn) {
      s.drawn = true;
      s.to.canvas.classList.add("ready");
    }
  }
  dispose() {
    this.over = true;
    cancelAnimationFrame(this.raf);
    for (const s of this.all) {
      if (s.model) {
        s.model.traverse((o) => {
          if (o instanceof THREE.Mesh) o.geometry.dispose();
        });
        freeObjects(s.model);
        s.model = null;
      }
    }
    this.st?.scene.environment?.dispose();
    void this.st?.r.dispose();
    this.st = null;
  }
}
