/**
 * What shows past the edge of a headset's picture. As the head turns, the last picture is slid along until the next is there,
 * and beyond its edge there was black. Here lies a very small picture of what is all around, behind the game's own: a few
 * times a second some dots of what was just drawn are kept by the way they lie in, and the headset lays them out as a sky.
 */
import * as THREE from "three/webgpu";

/** Dots taken from an eye's picture, each way, and those kept: all the way round, and from straight down to straight up. */
const TAKEN = 16;
const WIDE = 24;
const HIGH = 12;
/** ms from one look to the next. */
const EVERY = 300;
/** How much of a dot a new look at it is. */
const FRESH = 0.6;

/** As a cosine, how far its up may lean from the player's before it is laid anew: 8 degrees. */
const LEANS = 0.99;

const gauge = new THREE.Vector3();
const other = new THREE.Vector3();
const spare = new THREE.Quaternion();
/** The dot that way. (Ahead, down -z, is the middle of it, and to the right of that is right.) */
function dotAt(d: THREE.Vector3) {
  const across = 0.5 + Math.atan2(d.x, -d.z) / (2 * Math.PI);
  const up = 0.5 + Math.asin(Math.max(-1, Math.min(1, d.y))) / Math.PI;
  return (
    Math.min(HIGH - 1, Math.floor(up * HIGH)) * WIDE +
    (Math.floor(across * WIDE) % WIDE)
  );
}

export class VrAround {
  /** The colors, from the bottom row up, and how surely each is known (0: not looked at yet). */
  private rgb = new Float32Array(WIDE * HIGH * 3);
  private known = new Float32Array(WIDE * HIGH);
  readonly dots = new Uint8Array(WIDE * HIGH * 4);
  /** How it stands in the scene: its up is the player's. It stays as the head turns, or the player does. */
  private readonly stands = new THREE.Quaternion();
  private changed = false;
  private last = 0;
  private of: unknown = null;
  private gpu: {
    small: WebGLFramebuffer;
    from: WebGLFramebuffer;
    dots: WebGLTexture;
    pack: WebGLBuffer;
  } | null = null;
  /** A look whose dots are on their way: how the eye stood and what it saw of the world, then. */
  private asked: {
    done: WebGLSync;
    turn: THREE.Quaternion;
    lens: [number, number, number, number];
  } | null = null;
  private layer: XREquirectLayer | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** The layer it is shown on, to lie behind all others. */
  behind(binding: XRWebGLBinding, space: XRReferenceSpace) {
    return (this.layer ??= binding.createEquirectLayer({
      space,
      viewPixelWidth: WIDE,
      viewPixelHeight: HIGH,
      colorFormat: this.gl.RGBA8,
      layout: "mono",
    }));
  }

  /** Each frame. rig: how the headset's space is turned in the scene. */
  show(binding: XRWebGLBinding, frame: XRFrame, rig: THREE.Quaternion) {
    const { layer, gl } = this;
    if (!layer) return;
    this.stand(rig);
    const { x, y, z, w } = spare.copy(rig).invert().multiply(this.stands);
    layer.transform = new XRRigidTransform(undefined, { x, y, z, w });
    if (!this.changed && !layer.needsRedraw) return;
    this.changed = false;
    const { colorTexture } = binding.getSubImage(layer, frame);
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture;
    const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) as boolean;
    gl.bindTexture(gl.TEXTURE_2D, colorTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      WIDE,
      HIGH,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.dots,
    );
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.bindTexture(gl.TEXTURE_2D, bound);
  }

  /** Laid anew when another way is up: under a ship that has turned over, or farther round the planet. */
  stand(rig: THREE.Quaternion) {
    const { stands, rgb, known } = this;
    const up = gauge.set(0, 1, 0).applyQuaternion(rig);
    if (up.dot(other.set(0, 1, 0).applyQuaternion(stands)) > LEANS) return;
    const back = spare.copy(stands).invert().multiply(rig);
    this.rgb = new Float32Array(rgb.length);
    this.known = new Float32Array(known.length);
    for (let y = 0; y < HIGH; y++)
      for (let x = 0; x < WIDE; x++) {
        const lat = ((y + 0.5) / HIGH - 0.5) * Math.PI;
        const lon = ((x + 0.5) / WIDE - 0.5) * 2 * Math.PI;
        const c = Math.cos(lat);
        gauge.set(Math.sin(lon) * c, Math.sin(lat), -Math.cos(lon) * c);
        const from = dotAt(gauge.applyQuaternion(back));
        const to = y * WIDE + x;
        this.known[to] = known[from];
        for (let k = 0; k < 3; k++) this.rgb[to * 3 + k] = rgb[from * 3 + k];
      }
    stands.copy(rig);
  }

  /**
   * After an eye's picture is drawn. of: the scene it is of (another one is another place); eye: its camera; attach: puts the
   * picture on the framebuffer that is bound for reading, and says which part of it is the eye's.
   */
  look(
    of: unknown,
    eye: THREE.Camera,
    attach: () => { x: number; y: number; width: number; height: number },
  ) {
    this.take();
    if (of !== this.of) {
      this.of = of;
      this.known.fill(0);
      this.last = 0;
    }
    const now = performance.now();
    if (this.asked || now - this.last < EVERY) return;
    this.last = now;
    const { gl } = this;
    const g = (this.gpu ??= this.make());
    const read = gl.getParameter(
      gl.READ_FRAMEBUFFER_BINDING,
    ) as WebGLFramebuffer;
    const draw = gl.getParameter(
      gl.DRAW_FRAMEBUFFER_BINDING,
    ) as WebGLFramebuffer;
    const cut = gl.isEnabled(gl.SCISSOR_TEST);
    if (cut) gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, g.from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, g.small);
    const { x, y, width, height } = attach();
    gl.blitFramebuffer(
      x,
      y,
      x + width,
      y + height,
      0,
      0,
      TAKEN,
      TAKEN,
      gl.COLOR_BUFFER_BIT,
      gl.LINEAR,
    );
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, g.small);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, g.pack);
    gl.readPixels(0, 0, TAKEN, TAKEN, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    if (cut) gl.enable(gl.SCISSOR_TEST);
    const m = eye.projectionMatrix.elements;
    this.asked = {
      done: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!,
      turn: new THREE.Quaternion().setFromRotationMatrix(eye.matrixWorld),
      lens: [m[0], m[5], m[8], m[9]],
    };
  }

  private make() {
    const { gl } = this;
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture;
    const was = gl.getParameter(
      gl.DRAW_FRAMEBUFFER_BINDING,
    ) as WebGLFramebuffer;
    const dots = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, dots);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, TAKEN, TAKEN);
    gl.bindTexture(gl.TEXTURE_2D, bound);
    const small = gl.createFramebuffer();
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small);
    gl.framebufferTexture2D(
      gl.DRAW_FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      dots,
      0,
    );
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, was);
    const pack = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, TAKEN * TAKEN * 4, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return { small, from: gl.createFramebuffer(), dots, pack };
  }

  /** The dots asked for, if they have come: nothing waits for them. */
  private take() {
    const { gl, asked, gpu } = this;
    if (!asked || !gpu) return;
    if (gl.getSyncParameter(asked.done, gl.SYNC_STATUS) !== gl.SIGNALED) return;
    gl.deleteSync(asked.done);
    this.asked = null;
    const got = new Uint8Array(TAKEN * TAKEN * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, gpu.pack);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, got);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.keep(got, asked.turn, asked.lens);
  }

  private keep(
    got: Uint8Array,
    turn: THREE.Quaternion,
    [px, py, ox, oy]: [number, number, number, number],
  ) {
    const { rgb, known } = this;
    const sum = new Float32Array(WIDE * HIGH * 4);
    turn.premultiply(spare.copy(this.stands).invert());
    for (let j = 0; j < TAKEN; j++)
      for (let i = 0; i < TAKEN; i++) {
        const o = (j * TAKEN + i) * 4;
        if (got[o + 3] < 128) continue; // a hole, with a screen of words behind it (vrLayers.ts)
        const [u, v] = [i, j].map((k) => ((k + 0.5) / TAKEN) * 2 - 1);
        gauge.set((u + ox) / px, (v + oy) / py, -1).normalize();
        const k = dotAt(gauge.applyQuaternion(turn));
        for (let c = 0; c < 3; c++) sum[k * 4 + c] += got[o + c];
        sum[k * 4 + 3]++;
      }
    for (let k = 0; k < WIDE * HIGH; k++) {
      const n = sum[k * 4 + 3];
      if (!n) continue;
      const much = known[k] ? FRESH : 1;
      for (let c = 0; c < 3; c++)
        rgb[k * 3 + c] += (sum[k * 4 + c] / n - rgb[k * 3 + c]) * much;
      known[k] = 1;
    }
    this.fill();
  }

  /** All of it, for the layer: where nobody has looked yet, what is next to it, spread from dot to dot. */
  private fill() {
    const { rgb, known, dots } = this;
    const all = Float32Array.from(rgb);
    const has = Float32Array.from(known);
    // (Along the rows first: what is as high up is most like it.)
    for (let y = 0; y < HIGH; y++) {
      const row = Array.from({ length: WIDE }, (_, x) => y * WIDE + x);
      const seen = row.filter((k) => known[k]);
      if (!seen.length) continue;
      for (const k of row) {
        if (known[k]) continue;
        const far = (o: number) =>
          Math.min(Math.abs(o - k), WIDE - Math.abs(o - k));
        const near = seen.reduce((a, b) => (far(b) < far(a) ? b : a));
        for (let c = 0; c < 3; c++) all[k * 3 + c] = rgb[near * 3 + c];
        has[k] = 1;
      }
    }
    const rows = Array.from({ length: HIGH }, (_, y) => y);
    const told = rows.filter((y) => has[y * WIDE]);
    if (!told.length) return;
    for (const y of rows) {
      const from = told.reduce((a, b) =>
        Math.abs(b - y) < Math.abs(a - y) ? b : a,
      );
      for (let x = 0; x < WIDE; x++) {
        const k = y * WIDE + x;
        const o = from * WIDE + x;
        for (let c = 0; c < 3; c++) dots[k * 4 + c] = all[o * 3 + c];
        dots[k * 4 + 3] = 255;
      }
    }
    this.changed = true;
  }

  /** The session is over, and its layer with it. */
  end() {
    this.layer = null;
    this.of = null;
    if (this.asked) this.gl.deleteSync(this.asked.done);
    this.asked = null;
  }
}
