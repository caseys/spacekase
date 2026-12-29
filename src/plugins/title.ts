import * as THREE from "three/webgpu";
import { studio } from "../editor/thumbs";
import { pictureContext } from "../render/vivid";
import { freeObjects } from "../render/free";

/** A 3D object drawn on a canvas of its own, with a see-through background. */
export interface Picture {
  /** Put it on the page and size it with CSS. It stays empty for a moment, until the first drawing is ready. */
  readonly canvas: HTMLCanvasElement;
  /** Draw it again, after moving the object's pieces. */
  draw(): void;
}
export interface PictureOpts {
  /** The canvas, in pixels. The object as it is now is made to fit. */
  width: number;
  height: number;
  /** Where it is seen from, as a direction from the object (default: front right, a little above). */
  from?: [number, number, number];
}
/** The title screen, as one plugin sees it. Everything a plugin puts here goes when the title does, or when the plugin is switched off. */
export interface TitleView {
  /** A layer over the whole screen, behind the words and buttons. */
  readonly behind: HTMLElement;
  /** A layer over everything. Clicks go through both. */
  readonly front: HTMLElement;
  /** A layer exactly over the logo, for things hung on it. Sizes in em follow the logo's on every screen. */
  readonly logo: HTMLElement;
  /** The logo's own words, to restyle or change. Shared with other plugins, and not put back. */
  readonly words: HTMLElement;
  /** The player asked their device for less motion: keep things still. */
  readonly still: boolean;
  picture(object: THREE.Object3D, opts: PictureOpts): Picture;
}

type Studio = Awaited<ReturnType<typeof studio>>;
interface Shot {
  object: THREE.Object3D;
  cam: THREE.PerspectiveCamera;
  to: CanvasRenderingContext2D;
}

class TitleScreen {
  private root: HTMLElement | null = null;
  private views = new Map<string, TitleView>();
  private shots: Shot[] = [];
  private st: Studio | null = null;
  private starting: Promise<void> | null = null;

  open(root: HTMLElement) {
    this.root = root;
  }
  /** It is there, or fading. */
  get up() {
    return !!this.root;
  }
  /** It covers everything behind it (once it fades, what is there shows). */
  get covers() {
    return !!this.root && !this.root.classList.contains("gone");
  }
  /** For ctx.title: made when a plugin first asks. */
  of(plugin: string): TitleView | null {
    const root = this.root;
    if (!root) return null;
    let v = this.views.get(plugin);
    if (!v) {
      const layer = (cls: string) => {
        const e = document.createElement("div");
        e.className = cls;
        e.setAttribute("aria-hidden", "true");
        return e;
      };
      v = {
        behind: layer("sp-layer"),
        front: layer("sp-layer"),
        logo: layer("sp-layer"),
        words: root.querySelector<HTMLElement>(".sp-words")!,
        still: matchMedia("(prefers-reduced-motion: reduce)").matches,
        picture: (o, opts) => this.picture(o, opts),
      };
      root.querySelector(".sp-planet")!.after(v.behind);
      root.append(v.front);
      root.querySelector(".sp-title")!.append(v.logo);
      this.views.set(plugin, v);
    }
    return v;
  }
  drop(plugin: string) {
    const v = this.views.get(plugin);
    for (const e of v ? [v.behind, v.front, v.logo] : []) e.remove();
  }
  /** The title is gone, and the small renderer with it. */
  close() {
    this.root = null;
    this.views.clear();
    freeObjects(...this.shots.map((s) => s.object));
    this.shots = [];
    this.st?.scene.environment?.dispose();
    void this.st?.r.dispose();
    this.st = null;
  }

  private picture(
    object: THREE.Object3D,
    { width, height, from = [0.62, 0.38, 0.78] }: PictureOpts,
  ): Picture {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    object.traverse((o) => {
      o.castShadow = o.receiveShadow = false;
    });
    // As near as its box, seen from there, still fits.
    const cam = new THREE.PerspectiveCamera(20, width / height, 0.01, 1000);
    const t = Math.tan(THREE.MathUtils.degToRad(10));
    const box = new THREE.Box3().setFromObject(object);
    const c = box.getCenter(new THREE.Vector3());
    cam.position.set(...from).normalize();
    cam.lookAt(0, 0, 0);
    const turn = cam.quaternion.clone().invert();
    const p = new THREE.Vector3();
    let dist = 0.1;
    for (let i = 0; i < 8; i++) {
      p.set(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      )
        .sub(c)
        .applyQuaternion(turn);
      dist = Math.max(
        dist,
        p.z + Math.abs(p.y) / t,
        p.z + Math.abs(p.x) / (t * cam.aspect),
      );
    }
    cam.position.multiplyScalar(dist * 1.04).add(c);
    const shot: Shot = { object, cam, to: pictureContext(canvas) };
    this.shots.push(shot);
    this.starting ??= this.start(width, height);
    void this.starting.then(async () => {
      await this.st?.ahead.build(() => this.look(shot)); // its shaders, side by side
      this.draw(shot);
    });
    return { canvas, draw: () => this.draw(shot) };
  }
  private async start(w: number, h: number) {
    try {
      const st = await studio(w, h);
      if (this.root) this.st = st;
      else void st.r.dispose();
    } catch (e) {
      console.warn("No pictures on the title screen", e);
    }
  }
  private look({ object, cam, to }: Shot) {
    if (!this.st) return;
    const { r, scene } = this.st;
    const { width: w, height: h } = to.canvas;
    if (r.domElement.width !== w || r.domElement.height !== h)
      r.setSize(w, h, false);
    scene.add(object);
    r.render(scene, cam);
    scene.remove(object);
  }
  private draw(shot: Shot) {
    if (!this.st) return;
    this.look(shot);
    const { to } = shot;
    const { r } = this.st;
    const { width: w, height: h } = to.canvas;
    // In the same task as the render: after it the renderer's canvas may be empty again.
    to.clearRect(0, 0, w, h);
    to.drawImage(r.domElement, 0, 0);
  }
}
export const titleScreen = new TitleScreen();
