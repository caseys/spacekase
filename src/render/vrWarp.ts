/**
 * Space Warp, an experiment: the headset shows every second picture of its own making, so the game has twice as long for each
 * of its own (the headset sees to it that it asks for half as many). For that it wants to know with every picture how each
 * dot has moved since the last one: all that is solid is drawn once more, very small, with its way across the picture for a
 * color. What can be seen through has no say in that, so smoke, flames and glass go with what is behind them.
 * It takes a browser in which "WebXR Space Warp" is switched on (chrome://flags), and both eyes drawn at once.
 */
import * as THREE from "three/webgpu";
import {
  builtin,
  equal,
  positionLocal,
  select,
  uint,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { vrFault, vrStep } from "./vrLog";
import { chose, keepVr, wantsWarp } from "./vrPrefs";

const FEATURE = "space-warp";
/**
 * What a session is asked for, besides. both: both eyes are drawn at once. Without that a session that has it can't be
 * given a picture at all: the browser refuses ("Application SpaceWarp must be used with texture-array").
 */
export const warpFeature = (both: boolean) =>
  wantsWarp() && both ? [FEATURE] : [];

/** What the browser adds with it (WebXR Layers, a draft). */
type Moved = XRWebGLSubImage & {
  motionVectorTexture?: WebGLTexture | null;
  motionVectorTextureWidth?: number;
  motionVectorTextureHeight?: number;
  depthStencilTextureWidth?: number;
  depthStencilTextureHeight?: number;
};
type Going = XRProjectionLayer & { deltaPose?: XRRigidTransform | null };
interface Backend {
  gl: WebGL2RenderingContext;
  state: { setReversedDepth(on: boolean): void };
  setXRRenderTargetTextures(
    target: THREE.RenderTarget,
    color: WebGLTexture,
    depth?: WebGLTexture,
  ): void;
}
/** A target whose pictures are the headset's own. */
type Theirs = THREE.RenderTarget & {
  isXRRenderTarget: boolean;
  _hasExternalTextures: boolean;
  _autoAllocateDepthBuffer: boolean;
};

/** m or so from one picture to the next past which it was no walk but a jump. */
const JUMP = 3;
const EYES = [0, 1] as const;
const pair = () => EYES.map(() => new THREE.Matrix4());

export class VrWarp {
  /** Asked for and had, in this session. */
  on = false;
  /** Set aside for a while (the graphics test): the session keeps it, but no ways are drawn. */
  private aside = false;
  get drawing() {
    return this.on && !this.aside;
  }
  set paused(is: boolean) {
    if (this.aside && !is) this.n++; // (what was seen before is no last picture)
    this.aside = is;
  }
  private readonly gl: WebGL2RenderingContext;
  private readonly backend: Backend;
  private target: Theirs | null = null;
  /** The game's own depth in the headset's picture: with Space Warp the headset's is as small as the picture of ways. */
  private depth: { tex: WebGLTexture; w: number; h: number } | null = null;
  private n = 0;
  /** From the scene to each eye's picture, now and at the last one, with depth as the headset has it. */
  private readonly lens = pair();
  private now = pair();
  private was = pair();
  private readonly spare = new THREE.Matrix4();
  private readonly rig = new THREE.Matrix4();
  private readonly seen = new WeakMap<
    THREE.Object3D,
    { at: THREE.Matrix4; was: THREE.Matrix4; n: number }
  >();
  private readonly mat: THREE.NodeMaterial;

  constructor(private readonly renderer: THREE.WebGPURenderer) {
    this.backend = renderer.backend as unknown as Backend;
    this.gl = this.backend.gl;
    const eye = uint(builtin("gl_ViewID_OVR") as unknown as THREE.Node<"uint">);
    const at = (of: () => THREE.Matrix4[], when: "at" | "was") => {
      const [left, right] = EYES.map((i) =>
        uniform(new THREE.Matrix4()).onObjectUpdate(({ object }, self) => {
          self.value.multiplyMatrices(of()[i], this.place(object!)[when]);
        }),
      );
      const p = vec4(positionLocal, 1);
      return select(equal(eye, 0), left.mul(p), right.mul(p));
    };
    const to = at(() => this.now, "at");
    const from = at(() => this.was, "was");
    this.mat = new THREE.NodeMaterial();
    this.mat.name = "way across the picture";
    this.mat.fragmentNode = vec4(
      vec3(to.xyz.div(to.w).sub(from.xyz.div(from.w))),
      1,
    );
  }

  /** Where a thing is and was. */
  private place(o: THREE.Object3D) {
    let p = this.seen.get(o);
    if (!p)
      this.seen.set(
        o,
        (p = { at: new THREE.Matrix4(), was: new THREE.Matrix4(), n: -1 }),
      );
    if (p.n === this.n) return p;
    // (one that wasn't in the last picture stands still)
    p.was.copy(p.n === this.n - 1 ? p.at : o.matrixWorld);
    p.at.copy(o.matrixWorld);
    p.n = this.n;
    return p;
  }

  /** With a session set up. What to tell the player, if anything. */
  start(s: XRSession): string | null {
    this.on = false;
    if (!wantsWarp()) return null;
    const has = !!s.enabledFeatures?.includes(FEATURE);
    const both = this.renderer.xr.useMultiview();
    vrStep("space warp", `${has ? "had" : "not had"}, both eyes ${both}`);
    // (not asked for then, and nothing to say: VR goes on without it)
    if (!both) return null;
    if (!has) {
      if (chose("drawing"))
        return 'Space Warp: open chrome://flags, switch "WebXR Space Warp" on';
      // (only the level wanted it: nothing is said, and it isn't asked for again)
      vrStep("space warp not had, WebGL single pass now", "", true);
      keepVr({ drawing: "single", warp: false });
      return null;
    }
    this.on = true;
    this.n = 0;
    const set = this.backend.setXRRenderTargetTextures.bind(this.backend);
    this.undo = () => {
      this.backend.setXRRenderTargetTextures = set;
    };
    this.backend.setXRRenderTargetTextures = (target, color, depth) => {
      if (target === this.target) return set(target, color, depth);
      // (the stand-in is read by nobody: it need not reach memory)
      target.storeMultisampledDepthBuffer = false;
      set(target, color, this.own(target.width, target.height));
    };
    return "Space Warp is on";
  }
  private undo = () => {};
  end() {
    this.undo();
    this.undo = () => {};
    this.on = false;
    this.target?.dispose();
    this.target = null;
    if (this.depth) this.gl.deleteTexture(this.depth.tex);
    this.depth = null;
  }
  private own(w: number, h: number) {
    const { gl, depth } = this;
    if (depth?.w === w && depth.h === h) return depth.tex;
    if (depth) gl.deleteTexture(depth.tex);
    const tex = gl.createTexture();
    const bound = gl.getParameter(
      gl.TEXTURE_BINDING_2D_ARRAY,
    ) as WebGLTexture | null;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT24, w, h, 2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, bound);
    this.depth = { tex, w, h };
    return tex;
  }

  /** Each frame, with the eyes where they are but their depth still as the headset gave it (vrDepth.ts turns it round). */
  look(eyes: THREE.ArrayCamera) {
    if (!this.drawing) return;
    eyes.cameras.forEach((c, i) => this.lens[i].copy(c.projectionMatrix));
  }

  /** The picture is drawn: now the ways of all that is solid in it. rig: the headset's space in the scene. */
  draw(scene: THREE.Scene, eyes: THREE.ArrayCamera, rig: THREE.Matrix4) {
    if (!this.drawing) return;
    try {
      this.ways(scene, eyes, rig);
      const first = this.n < 4 || this.n === 100;
      const err = first ? this.gl.getError() : 0;
      // (the first is not judged by, as after a switch it may not be its own: what lasts is there at the next)
      if (err && this.n > 1) throw new Error(`gl error ${err}`);
    } catch (e) {
      this.fail((e as Error).message);
    }
  }
  /** Told when it stopped by itself. */
  onFail: (picked: boolean) => void = () => {};
  private fail(why: string) {
    const picked = chose("drawing"); // (else only the level wanted it: nothing is said)
    vrStep("space warp off", why, !picked);
    vrFault("Space Warp", why);
    keepVr({ drawing: "single", warp: false });
    this.on = false; // (what it lent the picture stays till the session's end)
    this.onFail(picked);
  }

  private ways(
    scene: THREE.Scene,
    eyes: THREE.ArrayCamera,
    rig: THREE.Matrix4,
  ) {
    const { backend } = this;
    const r = this.renderer as Omit<
      THREE.WebGPURenderer,
      "reversedDepthBuffer"
    > & { reversedDepthBuffer: boolean };
    const { xr } = r;
    const layer = xr.getBaseLayer() as Going;
    const space = xr.getReferenceSpace();
    const view = space && xr.getFrame()?.getViewerPose(space)?.views[0];
    if (!view) return;
    const sub = (xr as unknown as { getBinding(): XRWebGLBinding })
      .getBinding()
      .getViewSubImage(layer, view) as Moved;
    const { motionVectorTexture: color, depthStencilTexture: depth } = sub;
    const w = sub.motionVectorTextureWidth ?? sub.depthStencilTextureWidth;
    const h = sub.motionVectorTextureHeight ?? sub.depthStencilTextureHeight;
    if (!color || !depth || !w || !h)
      throw new Error(`no picture for it (${!!color} ${!!depth} ${w}x${h})`);
    if (!this.n) vrStep("space warp draws", `${w}x${h}`);

    this.n++;
    [this.now, this.was] = [this.was, this.now];
    eyes.cameras.forEach((c, i) => {
      this.now[i].multiplyMatrices(this.lens[i], c.matrixWorldInverse);
      if (this.n === 1) this.was[i].copy(this.now[i]);
    });
    this.goes(layer, rig);

    const target = this.fit(w, h);
    backend.setXRRenderTargetTextures(target, color, depth);
    // Depth has to be as the headset reads it, not turned round.
    const turned = r.reversedDepthBuffer;
    const lens = eyes.cameras.map((c) => c.projectionMatrix.clone());
    eyes.cameras.forEach((c, i) => c.projectionMatrix.copy(this.lens[i]));
    const was = {
      over: scene.overrideMaterial,
      back: scene.background,
      node: scene.backgroundNode,
      auto: scene.matrixWorldAutoUpdate,
      to: r.getRenderTarget(),
      fn: r.getRenderObjectFunction(),
      glass: r.transparent,
    };
    try {
      r.reversedDepthBuffer = false;
      backend.state.setReversedDepth(false);
      scene.overrideMaterial = this.mat;
      scene.background = scene.backgroundNode = null;
      scene.matrixWorldAutoUpdate = false;
      r.transparent = false;
      r.setRenderObjectFunction((o, s, c, g, m, ...rest) => {
        const own = m as THREE.NodeMaterial;
        if (
          !(o as THREE.Mesh).isMesh ||
          !m.depthWrite ||
          !own.allowOverride ||
          own.vertexNode
        )
          return;
        r.renderObject(o, s, c, g, m, ...rest);
      });
      r.setRenderTarget(target);
      r.render(scene, eyes);
    } finally {
      r.setRenderTarget(was.to);
      r.setRenderObjectFunction(was.fn);
      r.transparent = was.glass;
      scene.matrixWorldAutoUpdate = was.auto;
      scene.background = was.back;
      scene.backgroundNode = was.node;
      scene.overrideMaterial = was.over;
      eyes.cameras.forEach((c, i) => c.projectionMatrix.copy(lens[i]));
      r.reversedDepthBuffer = turned;
      backend.state.setReversedDepth(turned);
    }
  }

  /** How the player has been taken along since the last picture (by a stick, not by their own steps). */
  private goes(layer: Going, rig: THREE.Matrix4) {
    if (!("deltaPose" in layer)) return;
    const by = this.spare.copy(this.rig).invert().multiply(rig);
    this.rig.copy(rig);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    by.decompose(p, q, new THREE.Vector3());
    const far = p.length();
    const still = far < 1e-5 && Math.abs(q.w) > 1 - 1e-9;
    layer.deltaPose =
      this.n === 1 || still || far > JUMP ? null : new XRRigidTransform(p, q);
  }

  private fit(w: number, h: number) {
    if (this.target?.width === w && this.target.height === h)
      return this.target;
    this.target?.dispose();
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    depthTexture.image.depth = 2;
    depthTexture.isArrayTexture = true;
    const t = new THREE.RenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: 0,
      depth: 2,
      multiview: true,
      resolveDepthBuffer: true,
      depthTexture,
    }) as Theirs;
    t.isXRRenderTarget = t._hasExternalTextures = true;
    t._autoAllocateDepthBuffer = false;
    return (this.target = t);
  }
}
