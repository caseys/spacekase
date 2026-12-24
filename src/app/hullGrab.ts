import { cap } from "../ui/bindings";
import * as THREE from "three/webgpu";
import { bodyPos, type BODIES } from "../sim/bodies";
import type { EvaSnap } from "../sim/protocol";
import { add, type Vec3 } from "../sim/vec";
import type { EvaButton } from "../ui/eva";
import type { Shown } from "../render/crewView";

/** How far off a hull a hand finds it, m. */
const REACH = 1;
/** How far out of the hull the grip is held; the sim pushes them clear of it anyway. */
const OUT = 0.12;
/** Hand over hand along the hull, m/s. */
const CRAWL = 0.6;
const WAYS = [-1, 0, 1]
  .flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z])))
  .filter((d) => d.some(Boolean))
  .map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());

/** What a frame says about where the ship and the astronaut are (main's `theFrame`). */
interface Where {
  t: number;
  evaB: (typeof BODIES)[number];
  evaS: Shown | undefined;
  vesselRoot: Vec3;
  rel: (world: Vec3) => Vec3;
}
interface Spot {
  at: THREE.Vector3;
  n: THREE.Vector3;
}

/**
 * Grabbing the hull with the keyboard or a touch screen: the same `hold` a VR hand sends. The grip starts at the hull
 * nearest the astronaut and the move keys slide it along the surface, so they pull themselves along the ship.
 */
export class HullGrab {
  /** Holding on. */
  on = false;
  /** A hull is within reach. */
  can = false;
  private asked = false;
  private id = "";
  /** The grip and the way out of the hull there, in the ship's axes. */
  private readonly to = new THREE.Vector3();
  private readonly out = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private looked = 0;
  /** Which way round the ship is the camera's right, while that is plain. */
  private turn = 1;
  private solid: THREE.Object3D[] = [];
  private listed = 0;
  private told = false;
  /** Who was outside at the last frame and how ("" none): out just now or off the ladder, they take hold of the ship. */
  private was = "";
  /** No air here: whoever comes out holds on, rather than drifting off (a bail out in the air is to get clear). */
  space = false;
  private readonly ray = new THREE.Raycaster();
  constructor(private readonly tell: (s: string) => void) {}

  /** The button, when there is something to hold or it is held. */
  buttons(): EvaButton[] {
    if (!this.can && !this.on) return [];
    const label = this.on ? "Let go" : "Grab hull";
    return [{ key: "F", label, act: () => this.toggle(), on: this.on }];
  }

  /** The key or button: take hold if a hull is near, or let go. */
  toggle() {
    if (this.on) this.on = false;
    else this.asked = this.can;
  }

  /** The surface nearest p (world) in any way, or along `dir`. */
  private probe(
    hull: THREE.Object3D,
    p: THREE.Vector3,
    dir?: THREE.Vector3,
  ): Spot | null {
    const now = performance.now();
    if (now - this.listed > 1000) {
      this.listed = now;
      this.solid = [];
      hull.traverseVisible((x) => {
        const m = x instanceof THREE.Mesh && (x.material as THREE.Material);
        if (m && !Array.isArray(m) && m.depthWrite !== false)
          this.solid.push(x);
      });
    }
    this.ray.far = REACH;
    let best: THREE.Intersection | null = null;
    for (const d of dir ? [dir] : WAYS) {
      this.ray.set(p, d);
      const h = this.ray.intersectObjects(this.solid, false)[0];
      if (h?.face && (!best || h.distance < best.distance)) best = h;
    }
    if (!best?.face) return null;
    const n = best.face.normal
      .clone()
      .transformDirection(best.object.matrixWorld);
    // Out is towards where the search began (a back face points the other way).
    if (n.dot(p.clone().sub(best.point)) < 0) n.negate();
    return { at: best.point, n };
  }

  /**
   * Once a frame for whoever is outside. want: the way to slide, world axes, length up to 1. side: the left and right
   * keys (-1 to 1), and right: what want had them push along, which round the ship becomes round its long axis.
   * Returns what to send as `hold` (null: free).
   */
  step(
    dt: number,
    o: EvaSnap,
    want: Vec3,
    side: number,
    right: Vec3,
    f: Where,
    hull: THREE.Object3D,
  ): { to: Vec3; v: Vec3 } | null {
    const was = this.was;
    this.was = o.id + o.mode;
    if (!f.evaS || o.mode === "ladder" || o.mode === "swim") {
      this.on = this.asked = this.can = false;
      return null;
    }
    if (o.mode === "tumble" || o.id !== this.id) this.on = this.asked = false;
    // Just out of the hatch into space: a hand on the hull, as one would. Not once they have let go of it.
    const fresh = !was.startsWith(o.id) || was === o.id + "ladder";
    if (fresh && o.mode === "free" && this.space) this.asked = true;
    this.id = o.id;
    const centre = f.rel(f.vesselRoot);
    const ship = new THREE.Matrix4().compose(
      new THREE.Vector3(...centre),
      hull.quaternion,
      new THREE.Vector3(1, 1, 1),
    );
    const back = ship.clone().invert();
    const mid = new THREE.Vector3(
      ...f.rel(add(bodyPos(f.evaB, f.t), f.evaS.r)),
    );
    const now = performance.now();
    if (!this.on) {
      if (now - this.looked > 250 || this.asked) {
        this.looked = now;
        this.can = !!this.probe(hull, mid);
      }
      const at = this.asked && this.probe(hull, mid);
      this.asked = false;
      if (!at) return null;
      this.to.copy(at.at).addScaledVector(at.n, OUT).applyMatrix4(back);
      this.out.copy(at.n).transformDirection(back);
      this.v.set(0, 0, 0);
      this.on = this.can = true;
      if (!this.told)
        this.tell(
          `${cap("grab")}: let go · ${cap("forward")} ${cap("left")} ${cap("back")} ${cap("right")} crawl`,
        );
      this.told = true;
    } else {
      this.can = true;
      // Slide along the surface: the wanted way less what points into or out of it.
      const w = new THREE.Vector3(...want).transformDirection(back);
      const k = Math.min(1, new THREE.Vector3(...want).length());
      // Left and right go round the ship, the way the camera's right is nearest; not at its nose or tail.
      const round = new THREE.Vector3(0, 1, 0).cross(this.out);
      if (side && round.lengthSq() > 0.1) {
        const r = new THREE.Vector3(...right).transformDirection(back);
        round.normalize();
        // With the ship lying across the screen, round is up or down it: keep the way it was, not flip back and forth.
        const d = round.dot(r);
        if (Math.abs(d) > 0.3) this.turn = Math.sign(d);
        round.multiplyScalar(this.turn * side);
        w.addScaledVector(r, -w.dot(r)).add(round);
      }
      w.addScaledVector(this.out, -w.dot(this.out));
      const goal =
        w.lengthSq() > 1e-6
          ? w.normalize().multiplyScalar(CRAWL * k)
          : w.set(0, 0, 0);
      this.v.lerp(goal, 1 - Math.exp(-dt * 10));
      const next = this.to.clone().addScaledVector(this.v, dt);
      // Back onto the hull: straight down at it, or else round the corner to whatever is nearest.
      const p = next.clone().applyMatrix4(ship);
      const down = this.out.clone().transformDirection(ship).negate();
      const over = p.clone().addScaledVector(down, -0.4);
      const to = this.probe(hull, over, down) ?? this.probe(hull, p);
      if (to) {
        this.to.copy(to.at).addScaledVector(to.n, OUT).applyMatrix4(back);
        this.out.copy(to.n).transformDirection(back);
      } else this.v.set(0, 0, 0); // the end of the ship: stay where they are
    }
    return { to: this.to.toArray(), v: this.v.toArray() };
  }
}
