import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { burst } from "../audio/suit";
import { bagsOf, blownUp, type Bag } from "../sim/bags";
import type { Compiled } from "../vessel/craft";
import { glossy } from "./shine";

/** A ball of twelve gores under pale webbing: the straps lie a little in, and the cloth stands out between them. One more strap goes round the middle. */
let ball: THREE.BufferGeometry | null = null;
function gored() {
  if (ball) return ball;
  const g = new THREE.SphereGeometry(1, 96, 40);
  const p = g.getAttribute("position");
  const colors = new Float32Array(p.count * 3);
  const cloth = new THREE.Color("#f39a1e");
  const seam = new THREE.Color("#f4ead2");
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const flat = Math.hypot(v.x, v.z);
    const out = Math.min(
      Math.abs(Math.sin(6 * Math.atan2(v.z, v.x))) + (0.12 * (1 - flat)) / 0.4,
      Math.abs(v.y) * 7,
    );
    v.multiplyScalar(1 - 0.04 * Math.max(0, 1 - out) ** 2);
    p.setXYZ(i, v.x, v.y, v.z);
    c.copy(seam).lerp(cloth, Math.min(1, Math.max(0, out * 6 - 0.6)));
    c.toArray(colors, i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return (ball = g);
}

/** One for all of them. */
let cloth: THREE.MeshStandardNodeMaterial | null = null;
function clothOf() {
  if (cloth) return cloth;
  cloth = new THREE.MeshStandardNodeMaterial({ vertexColors: true });
  glossy(cloth as unknown as THREE.MeshStandardMaterial, 0.45, 0);
  return cloth;
}

/** The balls round a capsule's nose that turn it upright in the water (sim/bags.ts), as they blow up. */
export class FloatBags {
  private balls: { b: Bag; o: THREE.Mesh; full: number }[] | null = null;
  constructor(
    private readonly c: Compiled,
    private readonly group: THREE.Object3D,
    /** Is this part still there? */
    private readonly there: (part: number) => boolean,
  ) {}
  /** wet: s in the water (none: they are packed away, or gone). */
  show(wet?: number) {
    if (!wet && !this.balls) return;
    this.balls ??= this.make();
    for (const x of this.balls) {
      const full = this.there(x.b.part) ? blownUp(x.b.n, wet ?? 0) : 0;
      x.o.visible = full > 0;
      if (!full) {
        x.full = 0;
        continue;
      }
      if (!x.full && full < 0.2) puff(x.o);
      x.full = full;
      // Slack at first and longer than wide, it shivers as it fills, and ends round and taut.
      const loose = 1 - full;
      const size = x.b.r * Math.cbrt(full);
      const shiver = 0.09 * loose * Math.sin((wet ?? 0) * 31 + x.b.n * 2);
      const wide = size * (1 - 0.3 * loose + shiver);
      x.o.scale.set(wide, size * (1 + 0.25 * loose - shiver), wide);
    }
  }
  private make() {
    const m = clothOf();
    return bagsOf(this.c, () => true).map((b) => {
      const o = new THREE.Mesh(gored().clone(), m);
      o.position.set(...b.c);
      // Its pole leans out, away from the nose.
      o.rotation.set(0, (b.n * 2 * Math.PI) / 3, 0);
      o.rotateX(0.7);
      o.castShadow = o.receiveShadow = true;
      this.group.add(o);
      return { b, o, full: 0 };
    });
  }
}

const _at = new THREE.Vector3();
/** How long the gas is heard, s. */
const FILL = 1.6;

/** Gas into a bag, heard from where it is. */
function puff(bag: THREE.Object3D) {
  if (!audio.ready || audio.isPaused) return;
  const out = audio.dest("ship", "hull", bag.getWorldPosition(_at), FILL);
  setTimeout(() => audio.done(out), FILL * 1000 + 100);
  burst({
    type: "bandpass",
    freq: 900,
    to: 2600,
    q: 0.7,
    gain: 0.22,
    attack: 0.04,
    len: FILL,
    out,
  });
}
