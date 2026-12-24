import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { pluginImage } from "../plugins/files";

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

async function load(ref: string): Promise<ImageBitmap> {
  const [mod, file] = ref.split("/");
  const url = await pluginImage(mod, `worlds/${file}`);
  if (!url) throw new Error(`there is no ${file} in "${mod}"`);
  const blob = await (await fetch(url)).blob();
  URL.revokeObjectURL(url);
  return createImageBitmap(blob, {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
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
  private asked = false;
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
      this.asked = false; // (a read still on its way is dropped when it arrives)
      return;
    }
    if (this.asked || this.gone) return;
    this.asked = true;
    load(this.ref).then(
      (pic) => {
        if (this.gone || !this.asked || this.full) return pic.close();
        const t = new THREE.Texture(pic);
        t.colorSpace = THREE.NoColorSpace;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = this.tiled ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.anisotropy = 2;
        t.flipY = false;
        t.needsUpdate = true;
        t.onUpdate = () => pic.close();
        this.full = t;
        this.node.value = t;
      },
      (e) => {
        this.asked = false;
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
