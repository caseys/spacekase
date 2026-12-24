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
import { farColor } from "./worldColors";

/** The picture laid round a world from a mod (Body.paint.picture): as its height picture, north up and longitude 0 in the middle. */
type Node = any;
const WIDEST = 4096;

async function load(b: Body, widest: number): Promise<ImageBitmap> {
  const [mod, file] = b.paint!.picture!.split("/");
  const url = await pluginImage(mod, `worlds/${file}`);
  if (!url) throw new Error(`there is no ${file} in "${mod}"`);
  const blob = await (await fetch(url)).blob();
  URL.revokeObjectURL(url); // a mod you added: made for this call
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

/** Its color all over, for when it is too small to see more. */
export async function averageOf(b: Body): Promise<THREE.Color> {
  const pic = await load(b, WIDEST);
  const c = new OffscreenCanvas(16, 8);
  const g = c.getContext("2d")!;
  g.drawImage(pic, 0, 0, 16, 8);
  pic.close();
  const px = g.getImageData(0, 0, 16, 8).data;
  const sum = [0, 0, 0];
  let all = 0;
  for (let y = 0; y < 8; y++) {
    const w = Math.cos(((y + 0.5) / 8 - 0.5) * Math.PI); // less of the world near the poles
    for (let x = 0; x < 16; x++) {
      all += w;
      for (let k = 0; k < 3; k++) sum[k] += w * px[(y * 16 + x) * 4 + k];
    }
  }
  const [r, gr, bl] = sum.map((s) => s / all / 255);
  return new THREE.Color().setRGB(r, gr, bl, THREE.SRGBColorSpace);
}

export class WorldPicture {
  private readonly blank: THREE.DataTexture;
  private full: THREE.Texture | null = null;
  private readonly node: Node;
  private pic: ImageBitmap | null = null;
  private gone = false;
  /** widest: what the quality allows. */
  constructor(b: Body, widest: number) {
    const c = farColor(b).getHex(THREE.SRGBColorSpace);
    this.blank = new THREE.DataTexture(
      new Uint8Array([c >> 16, (c >> 8) & 255, c & 255, 255]),
      1,
      1,
    );
    this.blank.colorSpace = THREE.SRGBColorSpace;
    this.blank.needsUpdate = true;
    this.node = texture(this.blank);
    load(b, Math.min(WIDEST, widest)).then(
      (pic) => {
        if (this.gone) return pic.close();
        const t = new THREE.Texture(pic);
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.anisotropy = 4;
        t.flipY = false;
        t.needsUpdate = true;
        t.onUpdate = () => pic.close(); // on the GPU now
        this.full = t;
        this.pic = pic;
        this.node.value = t;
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
    this.full?.dispose();
    this.pic?.close(); // if it was never shown
  }
}
