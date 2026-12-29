import * as THREE from "three/webgpu";
import {
  asin,
  atan,
  clamp,
  fract,
  fwidth,
  select,
  texture,
  vec2,
} from "three/tsl";
import { pluginImage } from "../plugins/files";
import type { Body } from "../sim/bodies";
import { packedMap } from "./models";
import { farColor } from "./worldColors";

/** The picture laid round a world from a mod (Body.paint.picture): as its height picture, north up and longitude 0 in the middle. */
type Node = any;
const WIDEST = 4096;

/** The picture as a texture: packed for the chip (.ktx2) or a plain one, at most widest across. */
async function load(b: Body, widest: number): Promise<THREE.Texture> {
  const [mod, file] = b.paint!.picture!.split("/");
  const url = await pluginImage(mod, `worlds/${file}`);
  if (!url) throw new Error(`there is no ${file} in "${mod}"`);
  let t: THREE.Texture;
  if (file.endsWith(".ktx2")) {
    t = await packedMap(url, widest).finally(() => URL.revokeObjectURL(url));
  } else {
    const blob = await (await fetch(url)).blob();
    URL.revokeObjectURL(url); // a mod you added: made for this call
    const pic = await plain(blob, widest);
    t = new THREE.Texture(pic);
    t.flipY = false;
    t.needsUpdate = true;
    t.onUpdate = () => pic.close(); // on the GPU now
  }
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

async function plain(blob: Blob, widest: number): Promise<ImageBitmap> {
  const whole = await createImageBitmap(blob);
  if (whole.width <= widest) return whole;
  const small = await createImageBitmap(whole, {
    resizeWidth: widest,
    resizeHeight: Math.max(
      1,
      Math.round((widest * whole.height) / whole.width),
    ),
    resizeQuality: "high",
  });
  whole.close();
  return small;
}

/** Gone, with its plain picture if that never reached the GPU. */
function drop(t: THREE.Texture) {
  (t.image as Partial<ImageBitmap>).close?.();
  t.dispose();
}

/** All of it, small (widest points across), for when it is too small to see more: no mipmaps, so its two ends meet without a seam. */
export async function smallOf(b: Body, widest: number): Promise<THREE.Texture> {
  const t = await load(b, widest);
  t.mipmaps.length = Math.min(t.mipmaps.length, 1); // (a packed one brings its own)
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  return t;
}

export class WorldPicture {
  private readonly blank: THREE.DataTexture;
  private full: THREE.Texture | null = null;
  private readonly node: Node;
  private gone = false;
  /** widest: what the quality allows. */
  constructor(
    private readonly b: Body,
    widest: number,
  ) {
    const c = farColor(b).getHex(THREE.SRGBColorSpace);
    this.blank = new THREE.DataTexture(
      new Uint8Array([c >> 16, (c >> 8) & 255, c & 255, 255]),
      1,
      1,
    );
    this.blank.colorSpace = THREE.SRGBColorSpace;
    this.blank.needsUpdate = true;
    this.node = texture(this.blank);
    this.resize(widest);
  }
  private widest = 0;
  /** As fine as another level has it: what is there is shown until the new one is. */
  resize(widest: number) {
    widest = Math.min(WIDEST, widest);
    if (widest === this.widest) return;
    this.widest = widest;
    const { b } = this;
    load(b, widest).then(
      (t) => {
        if (this.gone || widest !== this.widest) return drop(t);
        // A packed one has its copies with it: none can be made of it.
        if (!(t as THREE.CompressedTexture).isCompressedTexture) {
          t.generateMipmaps = true;
          t.minFilter = THREE.LinearMipmapLinearFilter;
        }
        t.anisotropy = 4;
        const was = this.full;
        this.full = t;
        this.node.value = t;
        was?.dispose();
      },
      (e) => console.warn(`The picture of ${b.name} could not be shown`, e),
    );
  }
  /** Its color at a planet-fixed unit direction. */
  at(dir: Node): Node {
    const u = atan(dir.z.negate(), dir.x)
      .div(2 * Math.PI)
      .add(0.5)
      .toVar();
    const v = asin(clamp(dir.y, -1, 1))
      .div(-Math.PI)
      .add(0.5);
    // Where the picture's two ends meet, u jumps, and the GPU would take the smallest of its copies: there, a u that jumps elsewhere.
    const other = fract(u.add(0.5)).sub(0.5).toVar();
    const way = select(fwidth(u).lessThan(fwidth(other).add(1e-4)), u, other);
    return this.node.sample(vec2(way, v)).rgb;
  }
  dispose() {
    this.gone = true;
    this.blank.dispose();
    if (this.full) drop(this.full);
  }
}
