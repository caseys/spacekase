import * as THREE from "three/webgpu";
import { studio } from "../editor/thumbs";
import { launchModules, modulePose, moduleStates } from "../modules";
import { freeObjects } from "../render/free";
import { settings } from "../quality";
import { haveModels, poseModel, restWheel } from "../render/models";
import { buildFairing, buildPart, buildShroud } from "../render/partmesh";
import { partDef } from "../vessel/catalog";
import { compile, type Craft } from "../vessel/craft";
import { Pace } from "./pace";

/** Buffer size of every picture, px. */
export const SHOT = { w: 360, h: 480 };
const TURN = 0.7; // rad/s
const FOV = 20;

/** A whole ship as it stands on the pad, its axis at the origin; fairings see-through, so what they hold shows. */
export function shipModel(c: Craft): THREE.Group {
  const g = new THREE.Group();
  const k = compile(c);
  for (const p of k.parts) {
    const d = partDef(p.def);
    const m = buildPart(d, p.paint, p);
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
  for (const f of k.fairings) g.add(buildFairing(f, 0.35));
  for (const s of k.shrouds) g.add(buildShroud(s));
  g.traverse((o) => {
    o.castShadow = o.receiveShadow = false;
  });
  return g;
}

interface Shown {
  craft: Craft;
  to: CanvasRenderingContext2D;
  model: THREE.Group | null;
  angle: number;
  y: number;
  dist: number;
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
        to: canvas.getContext("2d")!,
        model: null,
        angle: Math.PI + 0.5,
        y: 0,
        dist: 1,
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
      if (!this.pace.due(settings.fps)) return;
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
      s.model = shipModel(s.craft);
      const b = new THREE.Box3().setFromObject(s.model);
      const half = (b.max.y - b.min.y) / 2;
      const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      const wide = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z); // it turns about its axis
      s.y = (b.max.y + b.min.y) / 2;
      s.dist = Math.max(half / t, wide / (t * (SHOT.w / SHOT.h))) * 1.06 + wide;
    }
    s.model.rotation.y = s.angle;
    cam.position.set(0, s.y + s.dist * 0.12, s.dist);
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
