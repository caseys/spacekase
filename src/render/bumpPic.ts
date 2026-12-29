import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { pluginImage } from "../plugins/files";
import { Q, onPreset } from "../quality";
import { packedMap } from "./models";

type Node = any;

/** How much of a world's normal maps show: off, a little, as the pack made it. Live: one number all the maps read. */
export const NORMAL_LEVELS = ["off", "low", "full"] as const;
export type NormalLevel = (typeof NORMAL_LEVELS)[number];
const KEY = "spacerace.normals.v1";
const saved = (): NormalLevel => {
  try {
    const v = localStorage.getItem(KEY);
    return NORMAL_LEVELS.find((l) => l === v) ?? "full";
  } catch {
    return "full";
  }
};
let level: NormalLevel = saved();
const amount = (l: NormalLevel) => (l === "off" ? 0 : l === "low" ? 0.5 : 1);
export const bumpStrength = uniform(amount(level));
export const normalLevel = () => level;
const hearers = new Set<() => void>();
onPreset(() => hearers.forEach((f) => f())); // (another level may keep them finer or coarser)
export function setNormalLevel(l: NormalLevel) {
  level = l;
  bumpStrength.value = amount(l);
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* private mode: it just isn't kept */
  }
  hearers.forEach((f) => f());
}

/** As a texture, packed for the chip (.ktx2) or a plain one. widest: the most dots its longer side may have. */
async function load(ref: string, widest: number): Promise<THREE.Texture> {
  const [mod, file] = ref.split("/");
  const url = await pluginImage(mod, `worlds/${file}`);
  if (!url) throw new Error(`there is no ${file} in "${mod}"`);
  if (file.endsWith(".ktx2"))
    return packedMap(url, widest).finally(() => URL.revokeObjectURL(url));
  const blob = await (await fetch(url)).blob();
  URL.revokeObjectURL(url);
  const pic = await plain(blob, widest);
  const t = new THREE.Texture(pic);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.flipY = false;
  t.needsUpdate = true;
  t.onUpdate = () => pic.close();
  return t;
}

async function plain(blob: Blob, widest: number): Promise<ImageBitmap> {
  const asIs: ImageBitmapOptions = {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  };
  const whole = await createImageBitmap(blob, asIs);
  const k = widest / Math.max(whole.width, whole.height);
  if (k >= 1) return whole;
  const small = await createImageBitmap(whole, {
    ...asIs,
    resizeWidth: Math.max(1, Math.round(whole.width * k)),
    resizeHeight: Math.max(1, Math.round(whole.height * k)),
    resizeQuality: "high",
  });
  whole.close();
  return small;
}

/** A normal map's picture: read only while Bumps is on, freed when it goes off, read again when it comes back. A flat one stands in. */
export class BumpPic {
  readonly node: Node;
  private readonly blank = new THREE.DataTexture(
    new Uint8Array([128, 128, 255, 255]),
    1,
    1,
  );
  private full: THREE.Texture | null = null;
  /** The widest last asked for (0: none). */
  private asked = 0;
  private gone = false;
  private readonly hear = () => this.sync();
  constructor(
    private readonly ref: string,
    private readonly tiled: boolean,
  ) {
    this.blank.needsUpdate = true;
    this.node = texture(this.blank);
    hearers.add(this.hear);
    this.sync();
  }
  private sync() {
    if (level === "off") {
      this.node.value = this.blank;
      this.full?.dispose();
      this.full = null;
      this.asked = 0; // (a read still on its way is dropped when it arrives)
      return;
    }
    const widest = Q().bumpWidest;
    if (this.asked === widest || this.gone) return;
    this.asked = widest;
    load(this.ref, widest).then(
      (t) => {
        if (this.gone || this.asked !== widest) {
          (t.image as Partial<ImageBitmap>).close?.();
          return t.dispose();
        }
        t.colorSpace = THREE.NoColorSpace; // numbers, whatever a packed file says
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = this.tiled ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        t.anisotropy = 2;
        const was = this.full;
        this.full = t;
        this.node.value = t; // (what was there is shown until now)
        was?.dispose();
      },
      (e) => {
        if (this.asked === widest) this.asked = 0;
        console.warn("A normal map could not be shown", e);
      },
    );
  }
  dispose() {
    this.gone = true;
    hearers.delete(this.hear);
    this.blank.dispose();
    this.full?.dispose();
  }
}
