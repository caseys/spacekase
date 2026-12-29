import * as THREE from "three/webgpu";
import { BODIES, bodyPos } from "../sim/bodies";
import { Vec3, add, dot, scale, sub } from "../sim/vec";
import { padKey, sitesOn, toPad, type Placed } from "../terrain/sites";
import { PadGear } from "./padGear";
import type { LiftsView } from "../sim/surroundings";
import type { TowerPlan } from "../sim/tower";
import { BaseView } from "./base";
import { createLaunchPad } from "./planet";
import { atWorld } from "../sim/axis";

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
/** The site nearest to a planet-fixed point. */
export function nearestSite(body: number, pf: Vec3): Placed | null {
  let best: Placed | null = null;
  let most = -Infinity;
  for (const s of sitesOn(body)) {
    const m = dot(pf, s.up);
    if (m > most) {
      most = m;
      best = s;
    }
  }
  return best;
}
/** A point near a pad, in metres along its axes from the middle of the deck: up, north, west. */
export function fromDeck(s: Placed, pf: Vec3): Vec3 {
  const q = sub(pf, scale(s.up, BODIES[s.body].radius + s.deck));
  return [dot(s.up, q), dot(s.north, q), dot(s.z, q)];
}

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
    /** Where the ship is, planet-fixed. */ pf: Vec3,
    t: number,
    plan: TowerPlan,
    place: (o: THREE.Object3D, world: Vec3) => unknown,
    lifts?: LiftsView,
  ) {
    for (const m of this.made) m.pad.visible = false;
    const all: { s: Placed; m: number }[] = [];
    const R = BODIES[body].radius;
    const see = (s: Placed) => {
      if (s === but || (lifted && s.own === lifted)) return;
      const k = R + s.deck;
      const [x, y, z] = s.up;
      const m = Math.hypot(pf[0] - x * k, pf[1] - y * k, pf[2] - z * k);
      if (m < PAD_SIGHT) all.push({ s, m });
    };
    for (const s of sitesOn(body)) {
      see(s);
      for (const p of s.pads) see(p);
    }
    if (!all.length) return;
    const list = all.sort((a, b) => a.m - b.m).slice(0, 10);
    const wanted = new Set(list.map((x) => padKey(x.s)));
    let built = false;
    for (const { s, m: far } of list) {
      const key = padKey(s);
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
      const whole = !s.own && s !== site;
      m.base.group.visible = whole;
      if (whole) {
        m.base.site = s;
        m.base.set(s.built ?? []);
        m.base.from(far);
      }
      m.deck.visible = whole && s.pad.level === 2; // (a smaller one is drawn with the buildings)
      m.gear.setVehicle(plan, s.pad);
      m.gear.follow(lifts?.[key] ?? { at: 1, door: 0 }, true);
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
