import * as THREE from "three/webgpu";
import { len, norm, sub, type Vec3 } from "../sim/vec";
import { partDef } from "../vessel/catalog";
import { anyLying, lyingOn } from "../world/lying";
import { buildPart } from "./partmesh";
import { freeObjects } from "./free";
import { fixedToWorld } from "../sim/axis";
import { BODIES } from "../sim/bodies";

/** Things that lie within this many m are drawn, and no more than this many. */
// Used again and again: nothing is made for each thing each frame.
const Y = new THREE.Vector3(0, 1, 0);
const UP_NOW = new THREE.Vector3();
const TURN = new THREE.Quaternion();
const SEEN = 120;
const MOST = 40;

/** What lies on the ground, drawn with the part's own model, upright on the ground and turned the way it fell. Made when near. */
export class LyingView {
  readonly group = new THREE.Group();
  private readonly shown = new Map<string, THREE.Object3D>();
  /** One model for each kind, made once; what lies is a copy that shares its shapes. */
  private readonly models = new Map<string, THREE.Object3D | null>();
  private model(thing: string) {
    let m = this.models.get(thing);
    if (m === undefined) {
      try {
        m = buildPart(partDef(thing));
      } catch {
        m = null; // from a mod that isn't here
      }
      this.models.set(thing, m);
    }
    return m;
  }
  /** view: where the camera is, fixed to the planet. rel: a place in the body's frame, relative to the view's centre. */
  draw(
    body: number,
    view: Vec3,
    spinNow: number,
    rel: (r: Vec3) => Vec3,
    mapMode: boolean,
  ) {
    if ((mapMode || !anyLying(body)) && !this.shown.size) return;
    const near =
      mapMode || !anyLying(body)
        ? []
        : lyingOn(body)
            .map((x) => ({ x, d: len(sub(x.at, view)) }))
            .filter((c) => c.d < SEEN)
            .sort((a, b) => a.d - b.d)
            .slice(0, MOST);
    const ids = new Set(near.map((c) => c.x.id));
    for (const [id, g] of this.shown)
      if (!ids.has(id)) {
        this.group.remove(g);
        freeObjects(g); // (the model's materials live on, and would hold on to the copy)
        this.shown.delete(id);
      }
    for (const { x } of near) {
      let g = this.shown.get(x.id);
      if (!g) {
        const m = this.model(x.thing);
        if (!m) continue;
        g = m.clone(true);
        // Turned the way it fell: one way for each, from its name.
        const turn =
          [...x.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 628;
        g.userData.turn = turn / 100;
        this.shown.set(x.id, g);
        this.group.add(g);
      }
      UP_NOW.set(...fixedToWorld(BODIES[body], norm(x.at), spinNow));
      g.position.set(...rel(fixedToWorld(BODIES[body], x.at, spinNow)));
      g.quaternion
        .setFromUnitVectors(Y, UP_NOW)
        .multiply(TURN.setFromAxisAngle(Y, g.userData.turn));
    }
  }
}
