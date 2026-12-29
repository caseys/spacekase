import * as THREE from "three/webgpu";
import {
  clamp,
  float,
  floor,
  fract,
  getScreenPosition,
  max,
  min,
  mix,
  rtt,
  screenUV,
  select,
  texture,
  uniform,
  vec2,
  vec4,
  Fn,
} from "three/tsl";

type Node = any;

/** Which quarter of each 2x2 block of cloud pixels is marched in a frame (a spread-out order). */
const PHASES = [
  [0, 0],
  [1, 1],
  [1, 0],
  [0, 1],
];
const GOLDEN = 0.6180339887;
const _m = new THREE.Matrix4();
const _fwd = new THREE.Vector3();

interface Drawn {
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  view: THREE.Matrix4;
  spin: number;
  key: string;
}
const blank = (): Drawn => ({
  pos: new THREE.Vector3(),
  fwd: new THREE.Vector3(0, 0, -1),
  view: new THREE.Matrix4(),
  spin: 0,
  key: "",
});

/**
 * Temporal build-up of the cloud picture, as in Horizon Zero Dawn: each frame only a quarter of the cloud pixels
 * are ray-marched (a 2x2 pattern over four frames, a low-resolution pass shifted half a pixel each time), and the
 * rest come from last frame's picture, moved to where its cloud point now is and kept within the range of what
 * was marched this frame. After a cut, off screen or a clamp it falls back to the fresh, soft picture.
 */
export class CloudHistory {
  /** The march pass is drawn from this offset (uv) and starts its steps this far along (0..1). */
  readonly uJit = uniform(new THREE.Vector2());
  readonly uOff = uniform(0);
  private readonly uPhase = uniform(new THREE.Vector2());
  private readonly uRes = uniform(new THREE.Vector2(960, 540));
  private readonly uMarch = uniform(new THREE.Vector2(480, 270));
  private readonly uHave = uniform(0);
  private readonly uSpin = uniform(new THREE.Vector2(1, 0));
  private readonly uPrevCam = uniform(new THREE.Vector3());
  private readonly uPrevView = uniform(new THREE.Matrix4());
  private readonly uProj = uniform(new THREE.Matrix4());
  private readonly history = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });
  private march: Node;
  private resolved: Node;
  private scale = 0.5;
  private frame = 0;
  private drawn = false;
  private on = true;
  private good = false;
  private stamp = 0;
  private prev = blank();
  private cur = blank();

  /** The ray-march pass node (drawn at a quarter of the pixels) and the cloud-space point of a screen uv. */
  build(
    pass: Node,
    point: (uv: Node) => Node,
    spinRot: (p: Node, by: Node) => Node,
  ): { march: Node; resolved: Node } {
    this.march = rtt(pass, null, null, {
      resolutionScale: this.scale * 0.5,
      depthBuffer: false,
    });
    const hist: Node = texture(this.history.texture);
    this.resolved = rtt(
      Fn(() => {
        const uv = screenUV;
        // Where the march texel that stands for this pixel (this frame's shift) lies, and its four neighbours.
        const uvM = uv.sub(this.uJit);
        const cur = this.march.sample(uvM);
        const b = floor(uvM.mul(this.uMarch).sub(0.5));
        const at = (x: number, y: number) =>
          this.march.sample(b.add(vec2(x + 0.5, y + 0.5)).div(this.uMarch));
        const [a0, a1, a2, a3] = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
        const lo = min(min(a0, a1), min(a2, a3));
        const hi = max(max(a0, a1), max(a2, a3));
        const pad = hi.sub(lo).mul(0.1);
        // Last frame's place of this pixel's cloud point: the planet has turned and the camera moved.
        const p = spinRot(point(uv), this.uSpin).sub(this.uPrevCam);
        const v = this.uPrevView.mul(vec4(p, 0)).xyz;
        const huv = getScreenPosition(v, this.uProj);
        const ok = this.uHave
          .greaterThan(0.5)
          .and(v.z.lessThan(-1))
          .and(huv.x.greaterThan(0.002))
          .and(huv.x.lessThan(0.998))
          .and(huv.y.greaterThan(0.002))
          .and(huv.y.lessThan(0.998));
        const old = clamp(hist.sample(huv), lo.sub(pad), hi.add(pad));
        const px = floor(uv.mul(this.uRes));
        const odd = (x: Node) =>
          select(fract(x.mul(0.5)).greaterThan(0.25), float(1), float(0));
        const fresh = odd(px.x)
          .equal(this.uPhase.x)
          .and(odd(px.y).equal(this.uPhase.y));
        // Old frames are read again and again, each read a little soft: lean on new ones enough to stay sharp.
        const w = select(ok, select(fresh, float(0.4), float(0.12)), float(1));
        return mix(old, cur, w);
      })(),
      null,
      null,
      { resolutionScale: this.scale, depthBuffer: false },
    );
    return { march: this.march, resolved: this.resolved };
  }

  /** Give back the targets (they are made again when drawn once more). */
  dispose() {
    this.march?.renderTarget.dispose();
    this.resolved?.renderTarget.dispose();
    this.history.dispose();
    this.drawn = this.good = false;
  }

  setScale(s: number) {
    if (s === this.scale) return;
    this.scale = s;
    this.march?.setResolutionScale(s * 0.5);
    this.resolved?.setResolutionScale(s);
  }

  /** Off: neither pass is drawn (something else draws the clouds), and the picture starts afresh after. */
  setOn(on: boolean) {
    this.on = on;
    this.march.autoUpdate = on;
    this.resolved.autoUpdate = on;
    if (!on) this.drawn = this.good = false;
  }

  /** Call after the pipeline has drawn the clouds: the picture in the resolve target is then new. */
  markDrawn() {
    this.drawn = this.on;
  }

  /**
   * Before drawing: file away the last picture and set this frame's shift, pattern and reprojection.
   * pos: camera from the planet's centre; spin: how far the planet and its cloud layer have turned; key changes
   * for anything that makes the last picture no use (other body, map view); alt: height above the ground.
   */
  update(
    renderer: THREE.WebGPURenderer,
    camera: THREE.Camera,
    pos: THREE.Vector3,
    spin: number,
    key: string,
    alt: number,
  ) {
    const now = performance.now();
    const rt = this.resolved?.renderTarget as THREE.RenderTarget | undefined;
    if (this.drawn && rt) {
      this.drawn = false;
      if (this.history.width !== rt.width || this.history.height !== rt.height)
        this.history.setSize(rt.width, rt.height);
      renderer.copyTextureToTexture(rt.texture, this.history.texture);
      this.good = true;
      this.stamp = now;
      this.frame++;
      this.prev = this.cur;
      this.cur = blank();
    }
    const c = this.cur;
    c.pos.copy(pos);
    camera.getWorldDirection(c.fwd);
    // Rotation only: the position is taken off separately, in the planet's frame.
    c.view.copy(_m.copy(camera.matrixWorld).setPosition(0, 0, 0).invert());
    c.spin = spin;
    c.key = key;
    const p = this.prev;
    const turn = spin - p.spin;
    const cut =
      c.key !== p.key ||
      c.pos.distanceTo(p.pos) > Math.max(2000, 0.5 * alt) ||
      _fwd.copy(c.fwd).dot(p.fwd) < 0.8 ||
      Math.abs(turn) > 0.01 ||
      now - this.stamp > 300;
    this.uHave.value = this.good && !cut ? 1 : 0;
    this.uSpin.value.set(Math.cos(turn), Math.sin(turn));
    this.uPrevCam.value.copy(p.pos);
    this.uPrevView.value.copy(p.view);
    this.uProj.value.copy((camera as THREE.PerspectiveCamera).projectionMatrix);
    const db = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.uRes.value.set(
      Math.max(1, Math.floor(db.x * this.scale)),
      Math.max(1, Math.floor(db.y * this.scale)),
    );
    this.uMarch.value.set(
      Math.max(1, Math.floor(db.x * this.scale * 0.5)),
      Math.max(1, Math.floor(db.y * this.scale * 0.5)),
    );
    const [ox, oy] = PHASES[this.frame & 3];
    this.uPhase.value.set(ox, oy);
    this.uJit.value.set(
      (ox - 0.5) / this.uRes.value.x,
      (oy - 0.5) / this.uRes.value.y,
    );
    this.uOff.value = (this.frame * GOLDEN) % 1;
  }
}
