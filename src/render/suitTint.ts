/**
 * An astronaut's surfaces taking a color: red from suit heat, green from radiation, purple for illness. The
 * materials are shared by everybody, so a tinted one gets copies of its own, made the first time and kept.
 */
import * as THREE from "three/webgpu";
import { mix, uniform } from "three/tsl";
import { shineAs } from "./shine";

/** How much of the color shows at its most, and how much of it lights itself (so it reads in shadow). */
const MOST = 0.75;
const OWN = 0.12;
/** The same light on the sick person's own hands and arms, as they see them: more than anything natural. */
export const UNCANNY = 0.8;

/** As indoors() leaves them (sharedLights.ts). */
type Lit = THREE.MeshStandardMaterial & {
  lightsNode?: THREE.NodeMaterial["lightsNode"];
};

export class SuitTint {
  private readonly copies = new Map<THREE.Material, THREE.Material>();
  private readonly color = new THREE.Color();
  private readonly share = uniform(0);
  private on = false;

  /** amount 0..1. made: copies are added here, to be disposed with the rest. */
  apply(
    group: THREE.Object3D,
    hex: number,
    amount: number,
    made: THREE.Material[],
    glow = OWN,
  ) {
    if (!amount && !this.on) return;
    this.on = amount > 0;
    this.color.setHex(hex);
    const k = (this.share.value = MOST * amount);
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const own = (m.userData.plain ?? m.material) as
        THREE.Material | THREE.Material[];
      const next = !amount
        ? own
        : Array.isArray(own)
          ? own.map((x) => this.tinted(x, k, glow, made))
          : this.tinted(own, k, glow, made);
      m.userData.plain = own;
      m.material = next;
    });
  }

  private tinted(
    own: THREE.Material,
    k: number,
    glow: number,
    made: THREE.Material[],
  ) {
    // (bare hands are a node material and marked for it; faces are not: vrBody.ts)
    const lit =
      own instanceof THREE.MeshStandardMaterial || !!own.userData.tinted;
    // (afloat in a room, a body is drawn without lights: interiors.ts afloatMaterial)
    const flat =
      own instanceof THREE.MeshBasicNodeMaterial ? own.colorNode : null;
    if (own.transparent || !(lit || flat)) return own;
    let copy = this.copies.get(own);
    if (!copy) {
      this.copies.set(own, (copy = shineAs(own.clone(), own)));
      made.push(copy);
      if (flat) {
        (copy as THREE.MeshBasicNodeMaterial).colorNode = mix(
          flat as THREE.Node<"vec3">,
          uniform(this.color),
          this.share,
        );
      }
    }
    if (lit) {
      const c = copy as Lit;
      const by = (own as Lit).lightsNode ?? null;
      if ((c.lightsNode ?? null) !== by) {
        c.lightsNode = by; // (a clone doesn't carry a room's lamps)
        c.needsUpdate = true;
      }
      c.color.copy((own as Lit).color).lerp(this.color, k);
      c.emissive.copy((own as Lit).emissive).lerp(this.color, glow * k);
    }
    return copy;
  }
}
