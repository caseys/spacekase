/**
 * Screens with words on them, sharp in VR: where the headset has WebXR layers, its compositor draws each one from its
 * canvas, as a quad behind the game's picture, and the mesh only punches a hole there for it to show through (as three.js's
 * own layers do). What is in front of a screen is drawn over the hole, so a hand or a stick still hides it. three.js's
 * createQuadLayer draws every layer every frame and can't take one away, so this is done here.
 */
import * as THREE from "three/webgpu";
import { VrAround } from "./vrAround";
import { vrStep } from "./vrLog";
import { MULTIPASS } from "./vrPrefs";

/** What a session is asked for, besides. */
export const LAYERS = MULTIPASS ? [] : ["layers"];

const screens = new Set<THREE.Mesh>();
/** The meshes that are holes just now, with what they are drawn with otherwise. */
const holed = new Map<THREE.Mesh, THREE.Material>();
function mend(mesh: THREE.Mesh) {
  const own = holed.get(mesh);
  if (own) mesh.material = own;
  holed.delete(mesh);
}

/**
 * A screen to show this way (a plane with a canvas as its map). userData.seeThrough: the canvas is left clear somewhere
 * for now, so it is drawn as ever.
 */
export function asLayer(mesh: THREE.Mesh) {
  screens.add(mesh);
  // (before its material is disposed of too)
  mesh.geometry.addEventListener("dispose", () => {
    screens.delete(mesh);
    mend(mesh);
  });
}

const punches = new Map<string, THREE.Material>();
/** Writes nothing, colour and alpha, over what its own material would: tested for depth and ordered as that is. */
function punch(own: THREE.Material) {
  const { side, depthTest, depthWrite, transparent } = own;
  const key = `${side}${depthTest}${depthWrite}${transparent}`;
  let m = punches.get(key);
  if (!m)
    punches.set(
      key,
      (m = new THREE.MeshBasicMaterial({
        side,
        depthTest,
        depthWrite,
        transparent,
        blending: THREE.CustomBlending,
        blendSrc: THREE.ZeroFactor,
        blendDst: THREE.ZeroFactor,
      })),
    );
  m.name = "hole for a layer";
  return m;
}

function shownIn(o: THREE.Object3D | null, scene: THREE.Object3D) {
  for (; o?.visible; o = o.parent) if (o === scene) return true;
  return false;
}

/** The canvas's version that is on the layer. */
interface Quad {
  layer: XRQuadLayer;
  version: number;
}

export class VrLayers {
  private readonly quads = new Map<THREE.Mesh, Quad>();
  private list: XRLayer[] = [];
  private failed = false;
  private readonly at = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly back = new THREE.Quaternion(0, 1, 0, 0);

  /** What is all around, behind everything; null: this headset can't. */
  private around: VrAround | null | undefined;
  private readonly turn = new THREE.Quaternion();

  constructor(private readonly renderer: THREE.WebGPURenderer) {}

  /** The headset's own layer, where quads can go behind it. */
  private base() {
    const { xr } = this.renderer;
    const has = xr.getSession()?.enabledFeatures?.includes("layers");
    const base = has ? xr.getBaseLayer() : null;
    const gl = !(this.renderer.backend as { isWebGPUBackend?: boolean })
      .isWebGPUBackend;
    return gl && base && "textureWidth" in base ? base : null;
  }

  /** What the screens and these boards are drawn as once they are on layers, one of each kind: to have its shader built before. */
  holes(boards: THREE.Mesh[]) {
    if (this.failed || !this.base()) return [];
    const all = new Map<THREE.Material, THREE.Mesh>();
    for (const mesh of [...screens, ...boards]) {
      const m = punch(holed.get(mesh) ?? (mesh.material as THREE.Material));
      if (!all.has(m)) all.set(m, new THREE.Mesh(mesh.geometry, m));
    }
    return [...all.values()];
  }

  /** Each frame, before the eyes are drawn. rig: the headset's space in the scene. boards: over the screens, last on top. */
  update(
    scene: THREE.Object3D,
    rig: THREE.Object3D,
    boards: (THREE.Mesh | undefined)[],
  ) {
    const base = this.failed ? null : this.base();
    if (!base) return;
    try {
      this.show(base, scene, rig, boards);
    } catch (e) {
      this.failed = true;
      vrStep("layers off", (e as Error).message);
      void this.renderer.xr.getSession()?.updateRenderState({ layers: [base] });
      this.end();
    }
  }

  private show(
    base: XRProjectionLayer,
    scene: THREE.Object3D,
    rig: THREE.Object3D,
    boards: (THREE.Mesh | undefined)[],
  ) {
    const xr = this.renderer.xr;
    const session = xr.getSession()!;
    const frame = xr.getFrame();
    const binding = (
      xr as unknown as { getBinding(): XRWebGLBinding }
    ).getBinding();
    const space = xr.getReferenceSpace();
    if (!frame || !space) return;
    const want = [...screens, ...boards].filter(
      (m): m is THREE.Mesh =>
        !!m && !m.userData.seeThrough && shownIn(m, scene),
    );
    for (const [mesh, quad] of this.quads) {
      if (want.includes(mesh)) continue;
      mend(mesh);
      quad.layer.destroy();
      this.quads.delete(mesh);
    }
    const back = this.behind(binding, space);
    const list: XRLayer[] = want.map(
      (mesh) => this.quad(binding, space, mesh).layer,
    );
    if (back) list.unshift(back);
    if (
      list.length !== this.list.length ||
      list.some((l, i) => l !== this.list[i])
    ) {
      this.list = list;
      void session.updateRenderState({ layers: [...list, base] });
    }
    if (back && session.renderState.layers?.includes(back)) {
      rig.matrixWorld.decompose(this.p, this.turn, this.s);
      this.around!.show(binding, frame, this.turn);
    }
    for (const mesh of want) {
      const quad = this.quads.get(mesh)!;
      // (a new one is in from the next frame: until then the mesh is drawn)
      if (!session.renderState.layers?.includes(quad.layer)) continue;
      this.place(quad.layer, mesh, rig);
      this.paint(binding, frame, quad, mesh);
    }
  }

  private behind(binding: XRWebGLBinding, space: XRReferenceSpace) {
    if (this.around === undefined)
      this.around = new VrAround(
        (this.renderer.backend as unknown as { gl: WebGL2RenderingContext }).gl,
      );
    try {
      return this.around?.behind(binding, space) ?? null;
    } catch (e) {
      vrStep("nothing behind the picture", (e as Error).message);
      this.around = null;
      return null;
    }
  }

  /** Once the eyes are drawn, before anything else is: what they saw is kept for what lies behind. */
  look(scene: THREE.Scene) {
    const { around } = this;
    const base = this.failed || !around ? null : this.base();
    if (!base || !around) return;
    const { xr } = this.renderer;
    const space = xr.getReferenceSpace();
    const view = space && xr.getFrame()?.getViewerPose(space)?.views[0];
    if (!view) return;
    const { gl } = this.renderer.backend as unknown as {
      gl: WebGL2RenderingContext;
    };
    around.look(scene, xr.getCamera().cameras[0], () => {
      const { colorTexture, viewport } = (
        xr as unknown as { getBinding(): XRWebGLBinding }
      )
        .getBinding()
        .getViewSubImage(base, view);
      const at = [gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0] as const;
      if (xr.useMultiview())
        gl.framebufferTextureLayer(...at, colorTexture, 0, 0);
      else gl.framebufferTexture2D(...at, gl.TEXTURE_2D, colorTexture, 0);
      return viewport;
    });
  }

  private quad(
    binding: XRWebGLBinding,
    space: XRReferenceSpace,
    mesh: THREE.Mesh,
  ) {
    let quad = this.quads.get(mesh);
    if (quad) return quad;
    const c = this.map(mesh).image as HTMLCanvasElement;
    const layer = binding.createQuadLayer({
      space,
      viewPixelWidth: c.width,
      viewPixelHeight: c.height,
      colorFormat: WebGL2RenderingContext.RGBA8,
    });
    if ("quality" in layer) layer.quality = "text-optimized";
    this.quads.set(mesh, (quad = { layer, version: -1 }));
    return quad;
  }

  private map(mesh: THREE.Mesh) {
    const own = holed.get(mesh) ?? mesh.material;
    return (own as THREE.MeshBasicMaterial).map!;
  }

  /** Where the mesh is, in the headset's space. A layer faces its +Z, and its width and height are from the middle. */
  private place(layer: XRQuadLayer, mesh: THREE.Mesh, rig: THREE.Object3D) {
    mesh.updateWorldMatrix(true, false);
    this.at.copy(rig.matrixWorld).invert().multiply(mesh.matrixWorld);
    this.at.decompose(this.p, this.q, this.s);
    if (mesh.geometry.getAttribute("normal").getZ(0) < 0)
      this.q.multiply(this.back);
    const { width, height } = (mesh.geometry as THREE.PlaneGeometry).parameters;
    layer.width = (width * this.s.x) / 2;
    layer.height = (height * this.s.y) / 2;
    layer.transform = new XRRigidTransform(this.p, this.q);
  }

  /** The canvas onto the layer, when it has changed; then the hole for it. */
  private paint(
    binding: XRWebGLBinding,
    frame: XRFrame,
    quad: Quad,
    mesh: THREE.Mesh,
  ) {
    const map = this.map(mesh);
    if (quad.version !== map.version || quad.layer.needsRedraw) {
      const gl = (
        this.renderer.backend as unknown as { gl: WebGL2RenderingContext }
      ).gl;
      const { colorTexture } = binding.getSubImage(quad.layer, frame);
      // (three.js keeps count of what is set, so it is all put back)
      const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture;
      const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) as boolean;
      const pre = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) as boolean;
      gl.bindTexture(gl.TEXTURE_2D, colorTexture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        map.image as HTMLCanvasElement,
      );
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pre);
      gl.bindTexture(gl.TEXTURE_2D, bound);
      quad.version = map.version;
    }
    if (holed.has(mesh)) return;
    const own = mesh.material as THREE.Material;
    holed.set(mesh, own);
    mesh.material = punch(own);
  }

  /** The session is over, and its layers with it. */
  end() {
    for (const mesh of this.quads.keys()) mend(mesh);
    this.quads.clear();
    this.around?.end();
    this.list = [];
  }
}
