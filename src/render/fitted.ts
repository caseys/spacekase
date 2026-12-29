import * as THREE from "three/webgpu";
import { addSettings, onOff } from "../ui/quickSettings";
import type { CockpitPanel } from "./cockpitPanel";
import type { Readings, View } from "./cockpitPages";
import type { Look } from "./formula";
import type { Instruments } from "./instruments";
import { toldBy } from "./told";

/** The player had our instruments put in everywhere, or taken out: "1" or "0". */
const LS = "spacerace.rasterControls.v1";

/** It is in the cabin, and shown. */
export const standing = (o: THREE.Object3D) => {
  for (let p: THREE.Object3D | null = o; p; p = p.parent)
    if (!p.visible) return false;
  return !!o.parent;
};

/** Which instruments a cabin has: ours, those its model brings, or both. Ours can be taken out, of every cabin at once. */
export class Fitted {
  /** Those of the cabin's own, from a mod. */
  live: Instruments | null = null;
  /** All that ours are made of, and what holds it. */
  ours = new THREE.Group();
  private chosen = localStorage.getItem(LS);

  constructor(
    private readonly panel: () => CockpitPanel,
    private readonly look: { sitBack(): void },
  ) {
    addSettings(() => [
      {
        ...onOff(
          "raster",
          "Game",
          "Raster controls",
          () => this.on,
          (on) => this.put(on),
        ),
        about: [
          "The screens, switches and throttle in front of the pilot, in every ship. Until you choose, they are left out only where a mod's cabin has enough of its own.",
        ],
      },
    ]);
  }
  /** For another cabin. shell: its model, if a part brings it. */
  renew(cabin: THREE.Object3D, shell: THREE.Object3D | null) {
    this.live = shell?.userData.live ?? null;
    this.ours = new THREE.Group();
    this.ours.visible = this.on;
    cabin.add(this.ours);
  }
  /** Ours are in: as the player had it, or else unless the cabin has all one needs. */
  get on(): boolean {
    return this.chosen ? this.chosen === "1" : !this.live?.complete;
  }
  /** Our panel, while it is in. */
  get seen() {
    return this.on ? this.panel() : null;
  }
  private put(on: boolean) {
    localStorage.setItem(LS, (this.chosen = on ? "1" : "0"));
    this.ours.visible = on;
    this.look.sitBack(); // (from one that may be gone)
  }
  /** Once a frame. Whether ours are to be told too. */
  update(dt: number, r: Readings, look: Look) {
    this.live?.update(dt, toldBy(r, look));
    return this.on;
  }
  /** The views the ship's two cameras take: those of our screens, then those the cabin's own show. */
  views(ours: (View | null)[]) {
    const theirs = [
      ...new Set(this.live?.cameras().map((g) => g.page.camera!)),
    ].filter((v) => !ours.includes(v));
    return ours.map((v) => v ?? theirs.shift() ?? null);
  }
  /** The cameras' pictures, onto the cabin's own screens that show them. */
  feed(views: (View | null)[], pictures: THREE.Texture[]) {
    for (const g of this.live?.cameras() ?? []) {
      const i = views.indexOf(g.page.camera!);
      g.show(i < 0 ? null : pictures[i]);
    }
  }
  /** What a ray meets first of all there are. */
  hit(ray: THREE.Raycaster) {
    const a = this.live?.hit(ray) ?? null;
    const b = this.seen?.hit(ray) ?? null;
    return a && (!b || a.far < b.far) ? a : b;
  }
}
