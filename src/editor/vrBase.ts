import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import type { Work } from "../progress/steps";
import {
  BaseView,
  boxesOf,
  buildBuilding,
  lightBase,
  nameOf,
} from "../render/base";
import { freeObjects } from "../render/free";
import { PadGear } from "../render/padGear";
import { createLaunchPad } from "../render/planet";
import type { VrView } from "../render/vr";
import { Glass, INK } from "../render/vrGlass";
import { palmOf, pulse, type Hold } from "../render/vrHold";
import type { Aim, Target } from "../render/vrPanel";
import type { TowerPlan } from "../sim/tower";
import { plot, type Built, type BuildingKind } from "../terrain/base";
import { OUT, padFor, type Placed } from "../terrain/sites";
import { BaseGround } from "./baseGround";
import { BaseRules, type BaseHost } from "./baseRules";
import { VrBasePalette } from "./vrBasePalette";
import type { Shell } from "./vrDrum";

/** The table: half of it along and across, its top and how deep its tray is, m. As large as one for ping-pong. */
const ALONG = 1.37;
const ACROSS = 0.7625;
const HIGH = 0.86;
const DEEP = 0.09;
/** Ground shown round what stands there, m, and how near it can be seen: half the table is this much. */
const ROUND = 30;
const LEAST = 60;
const CLOSEST = 55;
/** The ground reaches this much past the table, so that there is some to slide. */
const SPARE = 1.25;
/** How near a hand that closes has to be to a building to take it, m. */
const NEAR = 0.1;
type Side = "left" | "right";

export interface VrBaseHost extends BaseHost {
  /** null: no site is chosen yet. */
  site(): Placed | null;
  /** The ship, to stand on the pad (null: none, or too much of one), its floor at y 0. */
  ship(): THREE.Object3D | null;
  /** The tower that fits the ship. */
  tower(): TowerPlan;
  /** Back to the ship. */
  leave(): void;
}
/** What the table shows: the place in the middle, m north and east of the pad, how it is turned, and m of the table to one there. */
interface Look {
  n: number;
  e: number;
  yaw: number;
  k: number;
}

/**
 * The base as a model on a table, in the headset's builder (vrBuilder.ts): its buildings and a piece of the ground, nothing
 * else of the world. The beam picks buildings up, off the palette or the table, and puts them down; a hand that closes on
 * nothing slides the map, both turn it and bring it nearer. The rules are the page's (baseRules.ts).
 */
export class VrBase {
  readonly group = new THREE.Group();
  readonly palette: VrBasePalette;
  /** It has changed: its shadows are to be drawn again. */
  stale = true;
  private readonly rules: BaseRules;
  private readonly clip = new THREE.ClippingGroup();
  /** x north, y up from the pad's deck, z east, m: as BaseView has it. */
  private readonly map = new THREE.Group();
  private readonly view = new BaseView(true);
  private readonly ground = new BaseGround();
  private readonly deck = new THREE.Group();
  private readonly gear = new PadGear();
  private ship: THREE.Object3D | null = null;
  private geared = "";
  private readonly box: THREE.LineSegments;
  private readonly sign = new Glass(0.3, 0.062, 860);
  private look: Look = { n: 0, e: 0, yaw: 0, k: 0.005 };
  /** What the ground was made for. */
  private laid = "";
  private readonly grips = new Map<Side, THREE.Vector3>();
  private from: (Look & { hands: THREE.Vector3[] }) | null = null;
  private held: {
    b: Built;
    was: Built | null;
    grip: [n: number, e: number];
    free: boolean;
    over: boolean;
    since: number;
    /** What the hand has of it while it isn't over the table. */
    toy: THREE.Group;
  } | null = null;
  private turned = 0;
  private sel: string | null = null;
  private aimed: string | null = null;
  private seen = false;

  constructor(
    shell: Shell,
    private readonly vr: VrView,
    private readonly host: VrBaseHost,
    private readonly busy: () => Side,
  ) {
    this.rules = new BaseRules(host);
    this.palette = new VrBasePalette(
      shell,
      {
        ...host,
        take: (kind) => this.fresh(kind),
        release: () => this.release(),
        picked: () => this.rules.find(this.sel),
        turn: () => this.rotate(1),
        remove: () => this.remove(this.rules.find(this.sel)),
        doors: () => {
          const b = this.rules.find(this.sel);
          if (b) this.did(() => this.rules.doors(b));
        },
        undo: () => this.undo(),
        whole: () => this.whole(),
        upgrade: (work) => this.upgrade(work),
        ship: () => host.leave(),
      },
      this.rules,
    );
    this.box = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0xffd23a }),
    );
    this.clip.clipShadows = true;
    const pad = createLaunchPad();
    pad.rotation.z = Math.PI / 2;
    this.deck.add(pad);
    this.map.matrixAutoUpdate = false;
    this.map.add(
      this.view.group,
      this.ground.group,
      this.deck,
      this.gear.group,
      this.box,
    );
    this.clip.add(this.map);
    this.group.add(this.clip, this.sign.group, ...tableOf());
  }

  // ---- In and out ------------------------------------------------------------------------------------------------
  /** Put it before the player: place is where their room is. */
  open(place: THREE.Matrix4) {
    this.group.position.set(0, HIGH, -ACROSS - 0.42).applyMatrix4(place);
    this.group.quaternion.setFromRotationMatrix(place);
    this.group.updateMatrixWorld(true);
    // What reaches past the edge isn't seen.
    this.clip.clippingPlanes = [
      [1, 0, ALONG],
      [-1, 0, ALONG],
      [0, 1, ACROSS],
      [0, -1, ACROSS],
    ].map(([x, z, d]) =>
      new THREE.Plane(new THREE.Vector3(x, 0, z), d).applyMatrix4(
        this.group.matrixWorld,
      ),
    );
    this.ship?.removeFromParent();
    this.ship = this.host.ship();
    if (this.ship) this.map.add(this.ship);
    this.rules.forget();
    this.sel = null;
    this.laid = "";
    lightBase(0, 0);
    this.whole();
    this.show();
  }
  close() {
    this.letGo();
    this.grips.clear();
    this.from = null;
    this.group.removeFromParent();
  }
  /** The ground is there. The first piece is worked out while the loading view is up. */
  get ready() {
    this.lay();
    this.ground.step(10);
    return !this.ground.busy;
  }

  // ---- The map ---------------------------------------------------------------------------------------------------
  /** All of the base, as large as the table allows. */
  private whole() {
    const lo = [-LEAST, -LEAST];
    const hi = [LEAST, LEAST];
    for (const b of this.host.built()) {
      const half = plot(b);
      [b.n, b.e].forEach((at, i) => {
        lo[i] = Math.min(lo[i], at - half[i]);
        hi[i] = Math.max(hi[i], at + half[i]);
      });
    }
    const [n, e] = [0, 1].map((i) => (hi[i] - lo[i]) / 2 + ROUND);
    const fits = (x: number, z: number) => Math.min(ALONG / x, ACROSS / z);
    const across = fits(e, n) > fits(n, e) * 1.05; // its long side goes along the table's
    this.look = {
      n: (hi[0] + lo[0]) / 2,
      e: (hi[1] + lo[1]) / 2,
      yaw: across ? Math.PI / 2 : 0,
      k: Math.max(fits(n, e), fits(e, n)),
    };
    this.least = Math.min(this.look.k, ALONG / (OUT + ROUND));
    this.put();
  }
  private least = 0;
  /** A place on the table, m from its middle, on the map: north and east. */
  private there(
    x: number,
    z: number,
    { n, e, yaw, k } = this.look,
  ): [number, number] {
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    return [n + (x * c - z * s) / k, e + (x * s + z * c) / k];
  }
  private get raise() {
    return this.pad.raise;
  }
  private get pad() {
    const b = this.held?.over ? [this.held.b] : [];
    return padFor([...b, ...this.host.built()]); // (a pad in hand before the one it replaces)
  }
  private put() {
    const { n, e, yaw, k } = this.look;
    this.map.matrix
      .makeRotationY(yaw)
      .scale(new THREE.Vector3(k, k, k))
      .multiply(new THREE.Matrix4().makeTranslation(-n, this.raise, -e));
    this.ground.group.position.y = -this.raise;
    this.map.updateMatrixWorld(true);
    this.stale = true;
  }
  /** The ground for what the table shows now, unless that is what there is. */
  private lay() {
    const site = this.host.site();
    if (!site || this.grips.size || this.ground.busy) return;
    const { n, e, yaw, k } = this.look;
    const key = JSON.stringify([site.id, site.built, n, e, yaw, k]);
    if (key === this.laid) return;
    this.laid = key;
    const look = { ...this.look };
    this.ground.make(site, (u, v) =>
      this.there(u * ALONG * SPARE, v * ACROSS * SPARE, look),
    );
  }
  /** One hand slides the map, two also turn it and bring it nearer: what they took hold of stays under them. */
  private pull() {
    const hands = [...this.grips.values()].map((p) =>
      this.group.worldToLocal(p.clone()),
    );
    if (!hands.length) return;
    this.from ??= { ...this.look, hands };
    const { from } = this;
    const mid = ([a, b = a]: THREE.Vector3[]) => [
      (a.x + b.x) / 2,
      (a.z + b.z) / 2,
    ];
    const to = { ...this.look, k: from.k, yaw: from.yaw };
    if (hands.length > 1) {
      const span = ([a, b]: THREE.Vector3[]) => {
        const [x, z] = [b.x - a.x, b.z - a.z];
        return {
          far: Math.max(0.05, Math.hypot(x, z)),
          turn: Math.atan2(-z, x),
        };
      };
      const [a, b] = [span(from.hands), span(hands)];
      to.k = Math.max(
        this.least,
        Math.min(ALONG / CLOSEST, (from.k * b.far) / a.far),
      );
      to.yaw = from.yaw + b.turn - a.turn;
    }
    const [ax, az] = mid(from.hands);
    const [bx, bz] = mid(hands);
    const [n0, e0] = this.there(ax, az, from);
    const [n1, e1] = this.there(bx, bz, { ...to, n: 0, e: 0 });
    this.look = { ...to, ...this.within(n0 - n1, e0 - e1) };
    this.put();
  }
  /** The middle of the table stays on ground there is something to do on. */
  private within(n: number, e: number) {
    const far = this.host
      .built()
      .reduce(
        (m, b) => Math.max(m, Math.hypot(b.n, b.e) + Math.max(...plot(b))),
        OUT,
      );
    const k = Math.min(1, far / Math.hypot(n, e));
    return { n: n * k, e: e * k };
  }

  // ---- Pointing --------------------------------------------------------------------------------------------------
  /** The ray on the map, its origin and way in m there, up from the ground. */
  private onMap(ray: THREE.Ray) {
    const to = new THREE.Matrix4()
      .makeTranslation(0, this.raise, 0)
      .multiply(this.map.matrixWorld.clone().invert());
    return ray.clone().applyMatrix4(to);
  }
  /** Where a ray meets the table: m from its middle, and how far off. */
  private onTable(ray: THREE.Ray) {
    const r = ray.clone().applyMatrix4(this.group.matrixWorld.clone().invert());
    if (r.direction.y > -1e-3) return null;
    const far = -r.origin.y / r.direction.y;
    const { x, z } = r.at(far, new THREE.Vector3());
    return far >= 0 && Math.abs(x) < ALONG && Math.abs(z) < ACROSS
      ? { x, z, far }
      : null;
  }
  /** The building a ray meets first, and how far off, m of the room. */
  private pick(ray: THREE.Ray) {
    const r = this.onMap(ray);
    const at = new THREE.Vector3();
    let best: { b: Built; far: number } | null = null;
    for (const b of this.host.built()) {
      for (const box of boxesOf(b)) {
        const inside = box.containsPoint(r.origin);
        if (!inside && !r.intersectBox(box, at)) continue;
        const far = inside ? 0 : at.distanceTo(r.origin) * this.look.k;
        if (far >= (best?.far ?? Infinity)) continue;
        // (past the edge it isn't there)
        const p = this.group.worldToLocal(ray.at(far, new THREE.Vector3()));
        if (Math.abs(p.x) > ALONG || Math.abs(p.z) > ACROSS) continue;
        best = { b, far };
      }
    }
    return best;
  }
  private readonly tableAim: Target = (ray): Aim | null => {
    const top = this.onTable(ray.ray);
    if (this.held) return top && { far: top.far, press: () => {} };
    const hit = this.pick(ray.ray);
    if (hit) {
      this.aimed = hit.b.id;
      this.seen = true;
      return {
        far: hit.far,
        press: () => this.lift(hit.b, ray.ray),
        drag: () => {},
        drop: () => this.release(),
      };
    }
    return (
      top && {
        far: top.far,
        press: () => {
          this.sel = null;
        },
      }
    );
  };
  get targets(): Target[] {
    return this.held ? [this.tableAim] : [this.palette.aim, this.tableAim];
  }
  private rayOf(at: THREE.Matrix4) {
    return new THREE.Ray(
      new THREE.Vector3().setFromMatrixPosition(at),
      new THREE.Vector3(0, 0, -1).transformDirection(at),
    );
  }

  // ---- In hand ---------------------------------------------------------------------------------------------------
  private say(text: string) {
    this.palette.say(text);
  }
  private fresh(kind: BuildingKind) {
    const why = this.rules.early(kind);
    if (why) return this.say(`${nameOf(kind)}: ${why.toLowerCase()}`);
    this.hold(this.rules.fresh(kind, this.turned), null, [0, 0]);
  }
  /** Where the ray is at the ground is where it has been taken, so that it doesn't jump. */
  private lift(b: Built, ray: THREE.Ray) {
    const top = this.onTable(ray);
    const [n, e] = top ? this.there(top.x, top.z) : [b.n, b.e];
    this.sel = b.id;
    this.hold({ ...b }, b, [n - b.n, e - b.e]);
  }
  private hold(b: Built, was: Built | null, grip: [number, number]) {
    const toy = new THREE.Group();
    const m = buildBuilding(b.kind);
    const box = new THREE.Box3().setFromObject(m);
    m.position.sub(box.getCenter(new THREE.Vector3()));
    toy.add(m);
    toy.scale.setScalar(
      0.12 / (box.getSize(new THREE.Vector3()).length() || 1),
    );
    this.group.add(toy);
    this.held = {
      b,
      was,
      grip,
      free: false,
      over: false,
      since: performance.now(),
      toy,
    };
    audio.play("ed_pick", { bus: "ui" });
  }
  private letGo() {
    const h = this.held;
    if (!h) return;
    this.held = null;
    h.toy.removeFromParent();
    freeObjects(h.toy);
    this.stale = true;
  }
  private release() {
    const h = this.held;
    if (!h) return;
    const hand = this.vr.hand(this.busy());
    const binned = !!hand && this.palette.holds(palmOf(hand.at));
    const why = h.over ? this.rules.check(h.b) : null;
    this.letGo();
    if (binned && h.was) return this.remove(h.was);
    if (!h.over) {
      if (!h.was && performance.now() - h.since < 250)
        this.say("Hold on to it, and let go over the table");
      audio.play("ed_drop", { bus: "ui" });
      return;
    }
    const { was, b } = h;
    if (was?.n === b.n && was.e === b.e && was.turn === b.turn) return; // only picked
    if (why) {
      this.say(why);
      audio.play("ed_drop", { bus: "ui" });
      return;
    }
    this.sel = b.id;
    this.did(() => this.rules.change(this.rules.with(b)));
  }
  /** Each frame: what is in hand goes to where the beam meets the table. */
  private carry() {
    const h = this.held;
    const hand = this.vr.hand(this.busy());
    if (!h || !hand) return;
    const ray = this.rayOf(hand.at);
    const top = this.onTable(ray);
    h.over = !!top && !this.palette.holds(palmOf(hand.at));
    h.toy.visible = !h.over;
    if (!top || !h.over) {
      h.toy.position.copy(
        this.group.worldToLocal(ray.at(0.16, new THREE.Vector3())),
      );
      return;
    }
    const [n, e] = this.there(top.x, top.z);
    const was = `${h.b.n} ${h.b.e} ${h.b.turn}`;
    this.rules.aim(h.b, n - h.grip[0], e - h.grip[1], h.free);
    if (was === `${h.b.n} ${h.b.e} ${h.b.turn}`) return;
    pulse(hand.pad, 0.2, 12);
    this.stale = true;
  }

  // ---- What stands -----------------------------------------------------------------------------------------------
  private did(what: () => void) {
    what();
    audio.play("ed_attach", { bus: "ui" });
    this.stale = true;
  }
  undo() {
    if (this.held) return;
    if (this.rules.undo()) this.did(() => {});
    else this.say("Nothing to undo");
  }
  /** One of the lower buttons. */
  press(key: string) {
    if (key === "a") this.undo();
    else this.whole();
  }
  private remove(b: Built | null) {
    if (!b) return;
    const why = this.rules.remove(b);
    if (why) return this.say(why);
    this.sel = null;
    this.did(() => this.say(`${nameOf(b.kind)} removed. A brings it back`));
  }
  private rotate(by: number) {
    const turned = (b: Built) => (b.turn + by + 4) % 4;
    const h = this.held;
    if (h) {
      h.b.turn = this.turned = turned(h.b);
      h.grip = [0, 0];
      h.free = true;
      this.stale = true;
      return;
    }
    const s = this.rules.find(this.sel);
    if (!s) return;
    const b = { ...s, turn: turned(s) };
    const why = this.rules.cant(b);
    if (why) return this.say(why);
    this.did(() => this.rules.change(this.rules.with(b)));
  }
  private upgrade(work: Work) {
    const done = this.rules.raise(work);
    if ("why" in done) return this.say(done.why);
    this.sel = null;
    this.did(() => this.say(done.say));
    this.whole();
  }

  // ---- The hands -------------------------------------------------------------------------------------------------
  grab(side: Side, at: THREE.Matrix4): Hold | null {
    const works = side === this.busy();
    if (works && this.held) return null;
    if (works) {
      const ray = this.rayOf(at);
      const kind = this.palette.kindAt(
        new THREE.Raycaster(ray.origin, ray.direction),
      );
      const hit = kind ? null : this.pick(ray);
      if (kind) this.fresh(kind);
      else if (hit && hit.far < NEAR) this.lift(hit.b, ray);
      if (this.held) return { move: () => {}, drop: () => this.release() };
      if (kind) return null;
    }
    this.grips.set(side, palmOf(at));
    this.from = null;
    return {
      move: (m) => void this.grips.set(side, palmOf(m)),
      drop: () => {
        this.grips.delete(side);
        this.from = null;
      },
    };
  }
  /** The working hand's stick: a push (step) turns what is in hand, else it turns the map. */
  stick(turn: number, step: number, dt: number) {
    if (this.held) {
      if (step) this.rotate(-step);
    } else if (turn && !this.grips.size) {
      this.look.yaw += turn * dt * 1.4;
      this.put();
    }
  }

  // ---- Each frame ------------------------------------------------------------------------------------------------
  update(dt: number, eyes: THREE.Vector3) {
    this.pull();
    this.carry();
    this.lay();
    if (this.ground.step(2)) this.stale = true;
    this.show();
    this.mark(eyes);
    this.palette.update(dt);
  }
  /** The buildings, the pad and what is in hand, as they are now. */
  private show() {
    const site = this.host.site();
    if (!site) return;
    const list = this.host.built();
    const h = this.held;
    this.view.site = site;
    this.view.set(
      h?.over && h.was
        ? this.rules.with(h.b).filter((b) => b.id !== h.b.id)
        : list,
      h?.over ? { b: h.b, ok: !this.rules.check(h.b) } : null,
    );
    this.view.from(0);
    const { pad } = this;
    this.deck.visible = pad.level === 2;
    const plan = this.host.tower();
    const key = JSON.stringify([plan, pad.level]);
    if (key === this.geared) return;
    this.geared = key;
    this.gear.setVehicle(plan, pad);
    this.gear.update(null, 10); // arms away, clamps open
    this.put();
  }
  /** A box round what the beam is at or is picked, and a sign over it. */
  private mark(eyes: THREE.Vector3) {
    const h = this.held;
    const b = h
      ? h.over
        ? h.b
        : null
      : this.rules.find(this.seen ? this.aimed : this.sel);
    const named = h ? !!b : this.seen && !!b;
    this.seen = false;
    this.box.visible = !!b && !h;
    this.sign.group.visible = named;
    if (!b) return;
    const box = boxesOf(b).reduce((all, x) => all.union(x), new THREE.Box3());
    box.min.y = 0;
    box.translate(new THREE.Vector3(0, -this.raise, 0));
    box.getCenter(this.box.position);
    box.getSize(this.box.scale);
    if (!named) return;
    const why = h && this.rules.check(b);
    const under =
      why ?? (h ? "Let go to place it" : "Hold the trigger to move it");
    const { sign } = this;
    sign.paint(`${b.kind} ${under}`, () => {
      sign.text(nameOf(b.kind), 40, 58, 54, INK, "left", true, 780);
      const c = why ? "#ff9a7a" : h ? "#8ff0b0" : "#93a1b1";
      sign.text(under, 40, 128, 44, c, "left", false, 780);
    });
    const top = new THREE.Vector3(
      this.box.position.x,
      box.max.y,
      this.box.position.z,
    ).applyMatrix4(this.map.matrix);
    sign.group.position.copy(top.setY(top.y + 0.07));
    // (as easy to read across the table as close by)
    const far = this.group.localToWorld(top).distanceTo(eyes);
    sign.group.scale.setScalar(Math.max(0.6, far));
    sign.group.updateMatrixWorld(true);
    sign.group.lookAt(eyes);
  }
}

/** A tray in a bright rim, on two feet: what is under the model. */
function tableOf() {
  const steel = new THREE.MeshStandardMaterial({
    color: 0xc9d2dc,
    metalness: 0.9,
    roughness: 0.3,
  });
  const dark = new THREE.MeshStandardMaterial({
    color: 0x323a44,
    roughness: 0.5,
    metalness: 0.5,
  });
  const out: THREE.Mesh[] = [];
  const add = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const o = new THREE.Mesh(g, m);
    o.castShadow = o.receiveShadow = true;
    out.push(o);
  };
  const T = 0.02;
  for (const s of [-1, 1]) {
    add(
      new THREE.BoxGeometry(2 * (ALONG + T), DEEP, T).translate(
        0,
        0.004 - DEEP / 2,
        s * (ACROSS + T / 2 + 0.001),
      ),
      steel,
    );
    add(
      new THREE.BoxGeometry(T, DEEP, 2 * ACROSS + 0.002).translate(
        s * (ALONG + T / 2 + 0.001),
        0.004 - DEEP / 2,
        0,
      ),
      steel,
    );
    const leg = HIGH - DEEP;
    add(
      new THREE.CylinderGeometry(0.05, 0.17, leg, 32).translate(
        s * ALONG * 0.55,
        -DEEP - leg / 2,
        0,
      ),
      dark,
    );
  }
  add(
    new THREE.BoxGeometry(2 * ALONG, 0.02, 2 * ACROSS).translate(
      0,
      -DEEP + 0.01,
      0,
    ),
    dark,
  );
  return out;
}
