import * as THREE from "three/webgpu";
import { BODIES, bodyPos } from "../sim/bodies";
import { Vec3, add, len, scale, sub } from "../sim/vec";
import { padsOf, sitesOn, toPad, type Placed } from "../terrain/sites";
import { PadGear } from "./padGear";
import type { TowerPlan } from "../sim/tower";
import { BaseView } from "./base";
import { createLaunchPad } from "./planet";
import { atBody, atWorld } from "../sim/axis";

/** Farthest a pad is drawn, m. */
export const PAD_SIGHT = 200_000;
/** The same in a headset, which shows it smaller and has less time to draw: there it is a speck by then. */
export const VR_PAD_SIGHT = 40_000;
/** The middle of a site's deck, in the root frame. */
export const deckAt = (s: Placed, t: number): Vec3 => {
  const B = BODIES[s.body];
  return add(bodyPos(B, t), atWorld(B, t, scale(s.up, B.radius + s.deck)));
};

const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Z = new THREE.Vector3();
const M = new THREE.Matrix4();
/** Turn something built in the pad's frame (+X up, +Y north) to stand at site s. */
export function turnToSite(o: THREE.Object3D, s: Placed, t: number) {
  o.quaternion.setFromRotationMatrix(
    M.makeBasis(
      X.set(...atWorld(BODIES[s.body], t, s.up)),
      Y.set(...atWorld(BODIES[s.body], t, s.north)),
      Z.set(...atWorld(BODIES[s.body], t, s.z)),
    ),
  );
}
/** Where another pad of a site is from the middle of its own deck, in that one's axes. */
export function beside(s: Placed, at: Placed, to: THREE.Matrix4) {
  const R = BODIES[s.body].radius;
  return to
    .makeBasis(
      X.set(...toPad(s, at.up)),
      Y.set(...toPad(s, at.north)),
      Z.set(...toPad(s, at.z)),
    )
    .setPosition(...fromDeck(s, scale(at.up, R + at.deck)));
}
/** The site nearest to a place in a body's inertial frame. */
export function nearestSite(body: number, r: Vec3, t: number): Placed | null {
  const pf = atBody(BODIES[body], t, r);
  const d = scale(pf, 1 / len(pf));
  let best: Placed | null = null;
  let far = Infinity;
  for (const s of sitesOn(body)) {
    const m = Math.hypot(d[0] - s.up[0], d[1] - s.up[1], d[2] - s.up[2]);
    if (m < far) {
      far = m;
      best = s;
    }
  }
  return best;
}
/** A point near a pad, in metres along its axes from the middle of the deck: up, north, west. */
export function fromDeck(s: Placed, pf: Vec3): Vec3 {
  const q = sub(pf, scale(s.up, BODIES[s.body].radius + s.deck));
  const dot = (a: Vec3) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
  return [dot(s.up), dot(s.north), dot(s.z)];
}

/** (Its site is made anew with every change there: this stays.) */
const keyOf = (s: Placed) => `${s.body} ${s.id} ${s.own ?? ""}`;
/** The pads nobody is at: deck and tower, without the lights and the water. The one in use is main.ts's own, as is what stands round the pads of its site. */
export class SparePads {
  readonly group = new THREE.Group();
  private readonly made: {
    /** Whose it is, also while hidden. */ key: string;
    pad: THREE.Group;
    deck: THREE.Object3D;
    gear: PadGear;
    base: BaseView;
  }[] = [];
  constructor(
    private readonly stand: (gear: { group: THREE.Group }) => THREE.Object3D,
  ) {}
  update(
    body: number,
    site: Placed,
    but: Placed,
    /** The id of a heavy pad being moved. */ lifted: string | undefined,
    r: Vec3,
    t: number,
    plan: TowerPlan,
    place: (o: THREE.Object3D, world: Vec3) => unknown,
  ) {
    const eye = add(bodyPos(BODIES[body], t), r);
    const list = sitesOn(body)
      .flatMap(padsOf)
      .filter((s) => s !== but && !(lifted && s.own === lifted))
      .map((s) => ({ s, m: len(sub(deckAt(s, t), eye)) }))
      .filter((x) => x.m < PAD_SIGHT)
      .sort((a, b) => a.m - b.m)
      .slice(0, 10);
    const wanted = new Set(list.map((x) => keyOf(x.s)));
    for (const m of this.made) m.pad.visible = false;
    let built = false;
    for (const { s, m: far } of list) {
      const key = keyOf(s);
      let m = this.made.find((x) => x.key === key);
      if (!m) {
        // One a frame, the nearest first: each takes long to build.
        if (built) continue;
        built = true;
        m = this.made.find((x) => !wanted.has(x.key)) ?? this.make();
        m.key = key;
      }
      m.pad.visible = true;
      // A heavy pad beside another is drawn with that one's buildings: only its tower is missing.
      const all = !s.own && s !== site;
      m.base.group.visible = all;
      if (all) {
        m.base.site = s;
        m.base.set(s.built ?? []);
        m.base.from(far);
      }
      m.deck.visible = all && s.pad.level === 2; // (a smaller one is drawn with the buildings)
      m.gear.setVehicle(plan, s.pad);
      m.gear.from(far);
      place(m.pad, deckAt(s, t));
      turnToSite(m.pad, s, t);
    }
  }
  private make() {
    const deck = createLaunchPad();
    const pad = new THREE.Group();
    const gear = new PadGear();
    const base = new BaseView(true);
    pad.add(deck, this.stand(gear), this.stand(base));
    gear.update(null, 10); // arms away, clamps open
    const m = { key: "", pad, deck, gear, base };
    this.made.push(m);
    this.group.add(pad);
    return m;
  }
}
