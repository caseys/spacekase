/**
 * Out of the seat: floating through the modules of a ship, seen through your own eyes. The body moves in the
 * ship's axes against the simple shapes of the rooms, not in the simulation, which only hears of a change of
 * module (or seat). Drag or the arrow keys to look; keys, or on touch screens the stick, to move.
 */
import { docks } from "../vessel/pointSize";
import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { floatSound } from "../audio/float";
import {
  buildInside,
  dropInside,
  hasInside,
  hasWindows,
  roomOf,
  LOCK,
  SKIN,
  type End,
  type Side,
} from "../render/interiors";
import { partDef, type PartDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import {
  contact,
  interior,
  type Hatchway,
  type Interior,
} from "../vessel/interior";
import { wearer } from "../render/airlockAlarm";
import { faceAt, inBerths, racked } from "../render/racks";
import { AirLock } from "./airlock";
import { placeOf, type Place } from "../render/signs";
import { Loose } from "./loose";
import { isMobile } from "./mobile";
import { ArrowTurn, dragged } from "./keys";
import { padSticks } from "./gamepad";
import { down, type ActionId } from "./bindings";
import { Hatches, passable, type Door } from "./hatches";
import { against, level, pace, walker, wish, WEIGHT } from "./floatWalk";
import { touchStick } from "./eva";

/** How near the eye comes to a wall, m, and how fast one drifts. */
const BODY = 0.19;
export const SPEED = 0.9;
/** How far off a wall a hand still finds something to hold, m: rails and lockers stand out from it. */
const REACH = 0.25;
/** What it needs of the drawn ship: each part's mesh, and the group that moves with its stage. */
export interface ShipView {
  fitted(i: number): boolean;
  part(i: number): { mesh: THREE.Object3D; seg: THREE.Object3D };
}

/** A way out of a room. door: what closes it (none: it always stands open). */
interface Way {
  door?: Door;
  /** The door is at this end of the tunnel, not at the other. */
  mine?: boolean;
  /** The room it leads to (none: a capsule with nothing but seats). */
  to?: number;
}
/** How far beyond the room's own hatch the eyes can go, m. null: no way there now. legs: theirs may still be in a capsule. */
function beyond(e: Way & { far?: number }, legs = false): number | null {
  const far = e.far ?? 0;
  if (legs && e.door?.seat !== undefined) return far + 1.5;
  if (!e.door || passable(e.door)) return far + BODY;
  return e.mine || far < 2 * BODY ? null : far - BODY;
}
type Port = End & Way;
interface Room {
  part: number;
  d: PartDef;
  r: number;
  h: number;
  /** Where its walls end, along it. */
  lo: number;
  hi: number;
  sides: (Side & Way)[];
  at: THREE.Matrix4;
  back: THREE.Matrix4;
  bottom: Port;
  top: Port;
  /** What its sides' hatches lead to, by number. */
  flanks: (Place[] | undefined)[];
  /** Parts its tunnels go through. */
  via: number[];
  lock?: AirLock;
  loose?: Loose;
  group?: THREE.Group;
}

/** How far out along a side hatch's line a point is, and how far off it. */
function radial(l: THREE.Vector3, s: Side) {
  const u = new THREE.Vector3(Math.cos(s.a), 0, -Math.sin(s.a));
  const rel = l.clone().setY(l.y - s.y);
  const along = rel.dot(u);
  return { along, off: rel.addScaledVector(u, -along) };
}

/** Where a hatch of a part is, and the way out through it (ship's axes). next: the part fixed there. */
function mouth(craft: Compiled, i: number, at: string, next: number) {
  const p = craft.parts[i];
  const turn = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(p.pitch, p.rot, p.roll, "YXZ"),
  );
  let a = new THREE.Vector3(0, 0, 0);
  let out = new THREE.Vector3(0, at === "top" ? 1 : -1, 0);
  if (at === "top") a.y = partDef(p.def).h;
  else if (at.startsWith("flank")) {
    a = new THREE.Vector3(...contact(p, craft.parts[next]));
    out = a.clone().setY(0).normalize();
  } else if (at === "surface") {
    const { frame } = roomOf(partDef(p.def)); // (a cupola's floor)
    a.applyMatrix4(frame);
    out.transformDirection(frame);
  }
  return {
    at: a.applyQuaternion(turn).add(new THREE.Vector3(...p.pos)),
    out: out.applyQuaternion(turn),
  };
}
/** What lies behind a hatch: the room there, and behind a node, what is worth going on to; or the port it ends in. */
function beyondIt(
  craft: Compiled,
  g: Interior,
  from: number,
  h: Hatchway,
): Place[] | undefined {
  const defAt = (i: number) => partDef(craft.parts[i].def);
  if (h.to === undefined) {
    const dock = [...h.via, ...(h.by === undefined ? [] : [h.by])]
      .map(defAt)
      .find(docks);
    const place = dock && placeOf(dock);
    return place && [place];
  }
  const first = placeOf(defAt(h.to));
  if (!first) return;
  const more =
    defAt(h.to).shape === "node"
      ? (g.modules.get(h.to) ?? []).flatMap((n) =>
          n.to === undefined || n.to === from ? [] : [defAt(n.to)],
        )
      : [];
  return [
    first,
    ...more
      .filter((d) => d.shape === "cupola" || !!d.airlock)
      .map((d) => placeOf(d)!),
  ];
}
/** How long the way is from a hatch of a part, through others, to that of the next. null: it isn't straight. */
function tunnel(craft: Compiled, from: number, h: Hatchway): number | null {
  if (h.to === undefined || !h.far) return null;
  if (!h.via.length) return 0;
  const a = mouth(craft, from, h.at, h.via[0]);
  const b = mouth(craft, h.to, h.far, h.via.at(-1)!);
  const way = b.at.clone().sub(a.at);
  const far = way.length();
  way.normalize();
  return way.dot(a.out) > 0.995 && way.dot(b.out) < -0.995 ? far : null;
}

export class Float {
  id: string | null = null;
  /** Says why something didn't happen. */
  tell: (text: string) => void = () => {};
  /** How many times somebody has got up: a new number, a new beginning. */
  times = 0;
  /** The module they are in. */
  part = -1;
  private readonly rooms = new Map<number, Room>();
  readonly hatches: Hatches;
  private craft: Compiled | null = null;
  private last: Compiled | null = null;
  /** Parts that are not drawn for now. */
  private readonly dark = new Set<number>();
  /** Looking this way at first, if they came in by a hatch. */
  private facing: THREE.Quaternion | null = null;
  private ship: ShipView | null = null;
  private shape = "";
  private readonly pos = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly vel = new THREE.Vector3();
  private readonly stick = { x: 0, y: 0, up: 0 };
  private moving = false;
  private touching = false;
  /** What presses them to the floor, m/s² in the ship's axes (weight.ts); none: they drift. */
  readonly push = new THREE.Vector3();
  private readonly body = walker();
  private pressed = false;
  private readonly root = document.createElement("div");
  private readonly who = document.createElement("b");
  private readonly where = document.createElement("span");
  private readonly exit = document.createElement("button");

  constructor(
    readonly on: {
      enter(part: number): void;
      done(): void;
      out(): void;
      /** Into a seat of the capsule they have come to. */
      sit(part: number): void;
      switches(part: number): { lights: number; shut: boolean };
    },
  ) {
    this.hatches = new Hatches({
      sit: (part) => on.sit(part),
      bars: (d) => this.bars(d),
      refused: (why) => this.tell(why),
    });
    const el = (tag: string, cls = "", text = "") => {
      const e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      return e;
    };
    this.root.id = "float";
    this.root.hidden = true;
    const look = el("div", "fl-look");
    const bar = el("div", "fl-bar pal");
    const help = el(
      "div",
      "fl-help",
      isMobile()
        ? "Drag to look. The stick moves you, ▲ and ▼ go up and down. Tap a hatch to open it."
        : "Drag or arrow keys to look. W A S D move, F opens the hatch ahead. Weightless: Shift up, Ctrl down, Q E roll. With weight: Space jumps, Ctrl crouches, Shift climbs a hatch. P or Take a seat to finish.",
    );
    const info = el("button", "fl-info", "i");
    const seat = el("button", "", "Take a seat");
    info.setAttribute("aria-label", "How to move");
    help.hidden = true;
    info.onclick = () => {
      info.blur();
      help.hidden = !help.hidden;
    };
    seat.onclick = () => {
      seat.blur();
      this.on.done();
    };
    this.exit.textContent = "Go outside";
    this.exit.onclick = () => {
      this.exit.blur();
      this.goOut();
    };
    bar.append(this.who, this.where, this.exit, seat, info, help);
    let from: { x: number; y: number; id: number } | null = null;
    let tap: { x: number; y: number; at: number } | null = null;
    look.addEventListener("pointerup", (e) => {
      // A click or tap that didn't drag: a button, or a hatch.
      if (!tap || performance.now() - tap.at > 500) return;
      if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8)
        this.click(e.clientX, e.clientY);
    });
    look.addEventListener("pointerdown", (e) => {
      tap = { x: e.clientX, y: e.clientY, at: performance.now() };
      e.preventDefault();
      look.setPointerCapture(e.pointerId);
      from = { x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    look.addEventListener("pointermove", (e) => {
      if (e.pointerId !== from?.id) return;
      const k = 3 / Math.max(500, innerHeight);
      const [dx, dy] = dragged(e, e.clientX - from.x, e.clientY - from.y);
      this.rotate(dx * k, 0, 1, 0);
      this.rotate(dy * k, 1, 0, 0);
      from = { x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    for (const ev of ["pointerup", "pointercancel"]) {
      look.addEventListener(ev, () => {
        from = null;
      });
    }
    this.root.append(look, bar);
    if (isMobile()) this.root.append(...touchStick(this.stick));
    document.body.append(this.root);
  }

  private camera: THREE.PerspectiveCamera | null = null;
  private click(x: number, y: number) {
    if (!this.camera || !this.id) return;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2),
      this.camera,
    );
    const to = this.aim(ray, 0);
    if (to) to.press();
    else this.flick(ray.ray);
  }
  /** A click on something loose sends it off. */
  private flick(ray: THREE.Ray) {
    const local = ray.clone().applyMatrix4(this.axes().clone().invert());
    for (const r of this.rooms.values()) {
      const own = local.clone().applyMatrix4(r.back);
      const t = r.loose?.list.find((t) => own.distanceToPoint(t.pos) < 0.1);
      if (t) return void t.vel.addScaledVector(own.direction, 0.6);
    }
  }
  /** Something loose within a palm's reach of p (ship's axes), taken hold of. */
  catch(p: THREE.Vector3) {
    for (const r of this.rooms.values()) {
      const t = r.loose?.near(p.clone().applyMatrix4(r.back));
      if (!t) continue;
      const held = r.loose!.hold(t);
      return {
        at: () => t.pos.clone().applyMatrix4(r.at),
        move: (q: THREE.Vector3) => held.move(q.clone().applyMatrix4(r.back)),
        drop: held.drop,
      };
    }
    return null;
  }
  /** What a ray in the world points at: the airlock's panel, or a hatch. */
  aim(ray: THREE.Raycaster, near: number) {
    const panel = this.rooms.get(this.part)?.lock?.aim(ray);
    const local = ray.ray.clone().applyMatrix4(this.axes().clone().invert());
    const door = this.hatches.aim(local, near);
    return panel && !(door && door.far < panel.far) ? panel : door;
  }
  /** Out by the airlock, the lock cycled on the way. */
  goOut() {
    const lock = this.rooms.get(this.part)?.lock;
    if (lock) lock.leave();
    else this.on.out();
  }
  /** Why a door may not move: some lock's reason. */
  private bars(d: Door) {
    for (const r of this.rooms.values()) {
      const why = r.lock?.bars(d);
      if (why) return why;
    }
    return "";
  }
  /** In from outside, by the airlock they are now in. */
  cameIn() {
    const r = this.rooms.get(this.part)!;
    if (!r.lock) return;
    r.lock.arrive();
    this.pos.set(0.25, LOCK.y, 0.25).applyMatrix4(r.at);
    const to = new THREE.Vector3(-0.35, LOCK.y, -0.55).applyMatrix4(r.at);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(r.at);
    this.turn.setFromRotationMatrix(
      new THREE.Matrix4().lookAt(this.pos, to, up),
    );
    this.facing = this.turn.clone();
  }
  private readonly arrows = new ArrowTurn();
  private rotate(a: number, x: number, y: number, z: number) {
    this.turn.multiply(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(x, y, z), a),
    );
  }

  /** Get up in the module at `part`. from: the capsule they come out of, beside it. False if it has no inside to be in. */
  start(
    craft: Compiled,
    ship: ShipView,
    id: string,
    name: string,
    part: number,
    from?: number,
  ): boolean {
    if (!hasInside(partDef(craft.parts[part].def)) || !ship.fitted(part))
      return false;
    this.stop();
    this.craft = craft;
    this.ship = ship;
    this.id = id;
    this.times++;
    this.part = part;
    this.shape = "";
    this.facing = null;
    if (craft !== this.last) this.hatches.forget();
    this.last = craft;
    this.who.textContent = name;
    this.left = 0;
    this.build();
    const r = this.rooms.get(part)!;
    // In an airlock, come in from outside or about to go: nothing else stands open.
    if (r.d.airlock)
      this.hatches.close((key) => key.split(" ").includes(`${part}`));
    // Head toward the nose end of the module, a little below the middle, looking across to the far end.
    this.pos.set(0, r.h * 0.3, 0.25).applyMatrix4(r.at);
    this.turn
      .setFromRotationMatrix(r.at)
      .multiply(
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, -1),
          new THREE.Vector3(0, 0.75, -0.66).normalize(),
        ),
      );
    const door = this.hatches.list.find(
      (d) => from !== undefined && d.seat === from,
    );
    if (door) {
      // Out of the capsule's hatch, the way ahead in front of them.
      this.pos.copy(door.at).addScaledVector(door.through, 0.3);
      this.pos.copy(this.fit(this.pos));
      this.turn.setFromRotationMatrix(
        new THREE.Matrix4().lookAt(
          new THREE.Vector3(),
          door.through,
          door.aside,
        ),
      );
      this.facing = this.turn.clone();
      this.hatches.leave(door);
    }
    this.vel.set(0, 0, 0);
    this.moving = this.touching = false;
    floatSound("unbuckle");
    this.root.hidden = false;
    document.body.classList.add("floating");
    this.label();
    return true;
  }
  stop() {
    if (!this.id) return;
    this.outside(true);
    for (const r of this.rooms.values()) this.clear(r);
    this.rooms.clear();
    this.hatches.clear();
    this.id = null;
    this.craft = null;
    this.ship = null;
    this.stick.x = this.stick.y = this.stick.up = 0;
    this.root.hidden = true;
    document.body.classList.remove("floating");
  }
  private clear(r: Room) {
    r.lock?.dispose();
    r.lock = undefined;
    if (!r.group) return;
    dropInside(r.group);
    r.group = undefined;
    for (const i of [r.part, ...r.via]) this.ship!.part(i).mesh.visible = true;
  }
  private label() {
    const d = this.rooms.get(this.part)!.d;
    this.where.textContent = d.name;
    this.exit.hidden = !d.airlock;
  }

  /** The rooms one can get to from here through open hatches, drawn where their parts are. */
  private build() {
    const craft = this.craft!;
    const ship = this.ship!;
    const shape = craft.parts.map((_, i) => (ship.fitted(i) ? 1 : 0)).join("");
    if (shape === this.shape) return;
    this.shape = shape;
    for (const r of this.rooms.values()) this.clear(r);
    this.rooms.clear();
    this.hatches.clear();
    const g = interior(craft, (i) => ship.fitted(i));
    const todo = [this.part];
    for (const i of todo) {
      if (this.rooms.has(i)) continue;
      const p = craft.parts[i];
      const d = partDef(p.def);
      const room = roomOf(d);
      const at = new THREE.Matrix4()
        .compose(
          new THREE.Vector3(...p.pos),
          new THREE.Quaternion().setFromEuler(
            new THREE.Euler(p.pitch, p.rot, p.roll, "YXZ"),
          ),
          new THREE.Vector3(1, 1, 1),
        )
        .multiply(room.frame);
      const r: Room = {
        part: i,
        d,
        r: room.r,
        h: room.h,
        lo: Math.max(SKIN, d.inside?.low ?? 0),
        hi: Math.min(room.h - SKIN, d.inside?.high ?? Infinity),
        sides: [],
        at,
        back: at.clone().invert(),
        bottom: { size: 0, open: false },
        top: { size: 0, open: false },
        via: [],
        flanks: [],
      };
      for (const h of g.modules.get(i) ?? []) {
        // Open: into another room with an inside, or a capsule to sit in, straight or through adapters and ports.
        const far = tunnel(craft, i, h);
        const next = h.to === undefined ? null : partDef(craft.parts[h.to].def);
        const room = !!next && hasInside(next);
        const open = far !== null && !!next && (room || !!next.crew);
        const way: Way = {};
        if (open) {
          r.via.push(...h.via);
          if (room) {
            todo.push(h.to!);
            way.to = h.to!;
          }
          // It swings into the room it is at the end of; never into a cupola, which it would fill.
          way.mine =
            room &&
            d.shape !== "cupola" &&
            (next.shape === "cupola" || i < h.to!);
          way.door = this.door(i, h, way.mine, room);
        }
        const to = beyondIt(craft, g, i, h);
        if (h.at.startsWith("flank")) r.flanks[+h.at.slice(5)] = to;
        const end = {
          size: h.size,
          open,
          far: far ?? 0,
          whole: open && !room,
          says: to,
          ...way,
        };
        if (h.at === "top") r.top = end;
        else if (h.at === "bottom" || h.at === "surface") {
          r.bottom = end; // (a cupola's hatch is its floor)
        } else if (open && h.at.startsWith("flank")) {
          // Where the part fixed there touches the hull, near enough to the hatch face.
          const c = contact(p, craft.parts[h.via[0] ?? h.to!]);
          const half = h.size / 2;
          r.sides.push({
            ...end,
            a: Math.atan2(-c[2], c[0]),
            y: Math.min(r.h - SKIN - half, Math.max(SKIN + half, c[1])),
          });
        }
      }
      // The way outside: a side hatch that leads to no room.
      if (d.airlock) {
        const { a, y, size } = LOCK;
        const x = Math.sqrt((r.r - SKIN) ** 2 - (size / 2) ** 2) - 0.035;
        const out = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
        const door = this.hatches.add(
          {
            key: `${i} out`,
            size,
            at: out.clone().multiplyScalar(x).setY(y).applyMatrix4(at),
            through: out.clone().transformDirection(at),
            aside: new THREE.Vector3(1, 0, 0).transformDirection(at),
            into: 1, // outward: the lock is small
            outer: true,
          },
          true,
          this.ship!.part(i).seg,
        );
        r.sides.push({ a, y, size, far: 0.35, door });
        r.lock = new AirLock(i, door, r.r, {
          inner: () =>
            this.hatches.list.filter(
              (x) => !x.outer && x.key.split(" ").includes(`${i}`),
            ),
          out: () => this.stepOut(),
        });
      }
      this.rooms.set(i, r);
    }
    for (const r of this.rooms.values()) {
      const view = ship.part(r.part);
      const group = buildInside(r.d, r.bottom, r.top, r.sides, r.flanks);
      if (r.lock) group.add(r.lock.mesh);
      group.position.copy(view.mesh.position);
      group.quaternion.copy(view.mesh.quaternion);
      view.seg.add(group);
      r.group = group;
      r.loose = new Loose(r.d, r.r, r.h, roomOf(r.d).frame, group);
    }
    this.show();
  }
  /** The door of a way out of a part: one for both the rooms it is between, at the end of the tunnel where the first of them is. */
  private door(i: number, h: Hatchway, mine: boolean, room: boolean): Door {
    const craft = this.craft!;
    const key = [i, h.to!].sort((a, b) => a - b).join(" ");
    const there = this.hatches.list.find((d) => d.key === key);
    if (there) return there;
    const { at, out } = mine
      ? mouth(craft, i, h.at, h.via[0] ?? h.to!)
      : mouth(craft, h.to!, h.far!, h.via.at(-1) ?? i);
    // Hinged at a side, clear of the signs.
    const aside = new THREE.Vector3(0, 1, 0).cross(out);
    if (Math.abs(out.y) > 0.7) aside.set(1, 0, 0);
    aside.addScaledVector(out, -aside.dot(out)).normalize();
    // On the face of the wall in the room it swings into (a capsule's: the room this side of it).
    const owner = partDef(craft.parts[mine || !room ? i : h.to!].def);
    const wall = roomOf(owner).r - SKIN;
    const inset =
      Math.abs(out.y) > 0.7
        ? SKIN
        : roomOf(owner).r - Math.sqrt(wall ** 2 - (h.size / 2) ** 2);
    at.addScaledVector(out, (room ? -1 : 1) * (inset + 0.035));
    const defs = [i, ...h.via, h.to!].map((x) => partDef(craft.parts[x].def));
    return this.hatches.add(
      {
        key,
        size: h.size,
        at,
        through: out,
        aside,
        into: room ? -1 : 1,
        seat: room ? undefined : h.to!,
        color: placeOf(defs.at(-1)!)?.color,
      },
      defs.some((d) => !!d.airlock || d.shape === "cupola" || docks(d)),
      this.ship!.part(i).seg,
    );
  }
  /** The rooms that can be seen from here are drawn inside, the others as they are from outside: nobody sees through a shut door. */
  private show() {
    const here = this.rooms.get(this.part)!;
    const l = this.pos.clone().applyMatrix4(here.back);
    const within = l.y > 0 && l.y < here.h && Math.hypot(l.x, l.z) < here.r;
    const seen = new Set(within ? [here] : this.rooms.values());
    for (const r of within && this.gazes(here) ? [] : seen) {
      for (const w of [r.bottom, r.top, ...r.sides]) {
        const next = w.to !== undefined && this.rooms.get(w.to);
        if (next && (w.door?.swung ?? 1) > 0) seen.add(next);
      }
    }
    for (const r of this.rooms.values()) this.hull(r, !seen.has(r));
    for (const r of seen) this.hull(r, false); // (a tunnel belongs to both its rooms)
    this.outside(hasWindows(here.d) || !within || !!here.lock?.door.swung);
  }
  /** Which way they look (ship's axes). */
  readonly look = new THREE.Vector3(0, 0, -1);
  private gazing = false;
  /** Looking out of a cupola: the ship is seen from outside then, not back through its hatch. */
  private gazes({ d, at }: Room) {
    const out = new THREE.Vector3(0, 1, 0).transformDirection(at);
    const most = this.gazing ? -0.5 : -0.3;
    return (this.gazing = d.shape === "cupola" && this.look.dot(out) > most);
  }
  /** What else the ship is made of, drawn only for who is at a window. */
  private outside(on: boolean) {
    const ship = this.ship!;
    if (on) {
      for (const i of this.dark) ship.part(i).mesh.visible = ship.fitted(i);
      this.dark.clear();
      return;
    }
    const rooms = new Set(
      [...this.rooms.values()].flatMap((r) => [r.part, ...r.via]),
    );
    this.craft!.parts.forEach((p, i) => {
      const { mesh } = ship.part(i);
      if (rooms.has(i) || !mesh.visible || partDef(p.def).crew) return; // (a capsule that is hidden counts as gone)
      mesh.visible = false;
      this.dark.add(i);
    });
  }
  private hull(r: Room, on: boolean) {
    if (r.group) r.group.visible = !on;
    for (const i of [r.part, ...r.via]) this.ship!.part(i).mesh.visible = on;
  }

  /** The nearest place to p (ship's axes) where a body fits. legs: what comes after the head. */
  fit(p: THREE.Vector3, legs = false): THREE.Vector3 {
    let best = p;
    let near = Infinity;
    for (const r of this.rooms.values()) {
      const l = p.clone().applyMatrix4(r.back);
      const across = Math.hypot(l.x, l.z);
      // Between racks the way is square: only the room itself, not the tunnels.
      const face = racked(r.d) ? faceAt(r.r - SKIN) : 0;
      const into = (radius: number, lo: number, hi: number, square = 0) => {
        const k = across > radius ? radius / across : 1;
        const q = new THREE.Vector3(
          l.x * k,
          Math.min(hi, Math.max(lo, l.y)),
          l.z * k,
        );
        if (square) {
          q.x = Math.max(-square, Math.min(square, q.x));
          q.z = Math.max(-square, Math.min(square, q.z));
        }
        const gap = q.distanceTo(l);
        if (gap < near) {
          near = gap;
          best = q.applyMatrix4(r.at);
        }
      };
      const lo = r.lo + BODY;
      const hi = Math.max(lo, r.hi - BODY);
      const wide = Math.max(0.05, r.r - SKIN - BODY);
      into(wide, lo, hi, face && face - BODY);
      const ways = r.sides.map((s) => s.a);
      for (const q of inBerths(r.d, r.r - SKIN, r.h, l, BODY, ways)) {
        const gap = q.distanceTo(l);
        if (gap < near) {
          near = gap;
          best = q.applyMatrix4(r.at);
        }
      }
      // Through an open hatch: a tube that reaches into both rooms.
      for (const e of [r.bottom, r.top]) {
        const far = e.open ? beyond(e, legs) : null;
        if (far === null) continue;
        const wide = Math.max(0.05, e.size / 2 - 0.17);
        if (e === r.bottom) into(wide, -far, lo + 0.02);
        else into(wide, hi - 0.02, r.h + far);
      }
      for (const s of r.sides) {
        const far = beyond(s, legs);
        if (far === null) continue;
        const { along, off } = radial(l, s);
        const x = Math.min(
          r.r + far,
          Math.max((face || r.r - SKIN) - BODY - 0.02, along),
        );
        off
          .clampLength(0, Math.max(0.05, s.size / 2 - 0.17))
          .add(new THREE.Vector3(Math.cos(s.a) * x, s.y, -Math.sin(s.a) * x));
        const gap = off.distanceTo(l);
        if (gap < near) {
          near = gap;
          best = off.applyMatrix4(r.at);
        }
      }
    }
    return best;
  }

  /** Out of the outer door: once, and again only if that came to nothing. */
  private left = 0;
  private stepOut() {
    const now = performance.now();
    if (now - this.left < 2000) return;
    this.left = now;
    this.on.out();
  }
  /** Gone far enough into the open doorway to be outside. */
  private through() {
    const r = this.rooms.get(this.part);
    if (!r?.lock || !passable(r.lock.door)) return;
    const l = this.pos.clone().applyMatrix4(r.back);
    const { a, y, size } = LOCK;
    const { along, off } = radial(l, { a, y, size });
    if (along > r.r + 0.2 && off.length() < size / 2) this.stepOut();
  }

  /** The ship's axes, as they are in the world. */
  axes() {
    const { seg } = this.ship!.part(this.part);
    seg.updateWorldMatrix(true, false);
    return seg.matrixWorld;
  }
  /** Where the eyes are, in the ship's axes. */
  get at(): Readonly<THREE.Vector3> {
    return this.pos;
  }
  /** How bright it is in here, 0..1. */
  get lamp() {
    const alarm = this.rooms.get(this.part)?.lock?.alarm ?? 0;
    wearer.alarm = alarm;
    return this.on.switches(this.part).lights * (1 - 0.6 * alarm);
  }
  /** They have just come out of a capsule: the rest of them is still in its hatch. */
  get came() {
    return !!this.facing;
  }
  /** Looking along the room (−Z) to a way out of it, if there is one. */
  ahead() {
    if (this.facing) return this.facing;
    const { at, top, bottom } = this.rooms.get(this.part)!;
    const way = bottom.open && !top.open ? -1 : 1;
    return new THREE.Quaternion()
      .setFromRotationMatrix(at)
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(1, 0, 0),
          (way * Math.PI) / 2,
        ),
      );
  }
  /** Is there something at p to hold on to: a wall, an end, the rim of a hatch, or what stands there? */
  solidAt(p: THREE.Vector3) {
    for (const r of this.rooms.values()) {
      const l = p.clone().applyMatrix4(r.back);
      const across = Math.hypot(l.x, l.z);
      const along = (e: End, y: number) =>
        y > 0 && y < (e.far ?? 0) && across < e.size;
      const aside = r.sides.some((s) => {
        const { along, off } = radial(l, s);
        return (
          along > r.r && along < r.r + (s.far ?? 0) && off.length() < s.size
        );
      });
      if (along(r.bottom, -l.y) || along(r.top, l.y - r.h) || aside)
        return true; // in a tunnel everything is near
      if (l.y < -0.1 || l.y > r.h + 0.1 || across > r.r + 0.15) continue;
      const inHole = (off: number, size: number) => off < size / 2 - 0.12;
      const clear = (w: Way) => beyond(w) !== null;
      const way = (e: Port) => e.open && clear(e) && inHole(across, e.size);
      const gaps = [
        r.sides.some((s) => {
          const { along, off } = radial(l, s);
          return along > 0 && clear(s) && inHole(off.length(), s.size);
        })
          ? Infinity
          : racked(r.d)
            ? faceAt(r.r - SKIN) - Math.max(Math.abs(l.x), Math.abs(l.z))
            : r.r - across,
        way(r.bottom) ? Infinity : l.y,
        way(r.top) ? Infinity : r.h - l.y,
      ];
      if (Math.min(...gaps) < SKIN + REACH) return true;
    }
    return false;
  }

  /** The rooms as the ship now is: their lamps and shutters, and what has gone. */
  refresh() {
    this.build();
    for (const r of this.rooms.values()) {
      r.lock?.update(r.part === this.part);
      r.loose?.update();
    }
    this.hatches.update(this.lamp);
    this.show();
    for (const r of this.rooms.values()) {
      const s = this.on.switches(r.part);
      for (const m of r.group?.children ?? []) {
        m.userData.lamp = s.lights;
        if (m.name === "shut") m.visible = s.shut;
      }
      // Everything in there, what floats about too.
      r.group?.traverse((m) => (m.userData.alarm = r.lock?.alarm ?? 0));
    }
  }
  /** One frame: drift, and the camera where the eyes are. keys: which are held. */
  update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    keys: ReadonlySet<string>,
  ) {
    this.camera = camera;
    if (this.arrows.step(keys, dt)) {
      this.rotate(this.arrows.x, 0, 1, 0);
      this.rotate(this.arrows.y, 1, 0, 0);
    }
    this.look.set(0, 0, -1).applyQuaternion(this.turn);
    this.refresh();
    const k = (id: ActionId) => down(keys, id);
    this.useF(!!k("grab"));
    const up = this.id ? this.floor : null;
    if (up) return this.walk(dt, up, camera, k);
    this.adrift();
    const clamp = (x: number) => Math.max(-1, Math.min(1, x));
    const want = new THREE.Vector3(
      clamp(k("right") - k("left") + this.stick.x + padSticks.moveX),
      clamp(k("up") - k("down") + this.stick.up),
      -clamp(k("forward") - k("back") + this.stick.y + padSticks.moveY),
    )
      .clampLength(0, 1)
      .multiplyScalar(SPEED)
      .applyQuaternion(this.turn);
    if (want.lengthSq() > 0 && !this.moving) floatSound("push", 0.8);
    this.moving = want.lengthSq() > 0;
    this.rotate((k("leanLeft") - k("leanRight")) * dt * 1.4, 0, 0, 1);
    this.vel.lerp(want, 1 - Math.exp(-dt * 6));
    this.hatches.body = [this.pos];
    this.hatches.open(this.pos, want);
    if (!this.id) return; // (that was a capsule's)
    this.settle(
      this.pos.clone().addScaledVector(this.vel, dt),
      this.vel,
      dt,
      true,
    );
    const ship = this.axes();
    camera.position.copy(this.pos).applyMatrix4(ship);
    camera.quaternion.setFromRotationMatrix(ship).multiply(this.turn);
  }
  /** F opens or shuts the hatch straight ahead, once for each press. */
  private useF(down: boolean) {
    const was = this.pressed;
    this.pressed = down;
    if (!down || was || !this.camera) return;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    this.aim(ray, 0)?.press();
  }
  /** Is this place in a hatch's tunnel, where there is something to climb by? */
  private inTunnel(p: THREE.Vector3) {
    return [...this.rooms.values()].some((r) => {
      const l = p.clone().applyMatrix4(r.back);
      const ends =
        (l.y < r.lo + 0.05 || l.y > r.hi - 0.05) && Math.hypot(l.x, l.z) < 0.5;
      return (
        ends ||
        r.sides.some((s) => {
          const { along, off } = radial(l, s);
          return along > r.r - 0.1 && off.length() < s.size / 2;
        })
      );
    });
  }
  /** Which way is up for whoever has weight; null: they drift. */
  get floor() {
    const g = this.push.length();
    return g > WEIGHT ? this.push.clone().divideScalar(g) : null;
  }
  /** With no weight: they get up from where they are when there is some again. */
  adrift() {
    this.body.grounded = false;
    this.body.eye = 0;
  }
  /** One frame with weight: upright, on their feet, walking against the floor. */
  private walk(
    dt: number,
    up: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    k: (id: ActionId) => number,
  ) {
    level(this.turn, up, dt);
    const got = this.stride(
      dt,
      up,
      this.pos,
      this.turn,
      {
        ahead: k("forward") - k("back") + this.stick.y + padSticks.moveY,
        aside: k("right") - k("left") + this.stick.x + padSticks.moveX,
        up: !!k("up"),
        down: !!k("down"),
        jump: !!k("jump"),
      },
      0,
      (feet, want) => {
        this.hatches.body = [feet, this.pos];
        this.hatches.open(this.pos, want);
      },
    );
    if (!got) return; // (that was a capsule's)
    this.vel.copy(got);
    const ship = this.axes();
    camera.position.copy(this.pos).applyMatrix4(ship);
    camera.quaternion.setFromRotationMatrix(ship).multiply(this.turn);
  }
  /**
   * One step with weight, on either screen. eyes: where they are now. view: the way they look. tall: how much higher
   * than a walker's their own head is (in a headset). first: before they move. Puts the eyes (`at`) where they have got
   * to and gives back their speed; null: they are not aboard any more.
   */
  stride(
    dt: number,
    up: THREE.Vector3,
    eyes: Readonly<THREE.Vector3>,
    view: THREE.Quaternion,
    how: {
      ahead: number;
      aside: number;
      up: boolean;
      down: boolean;
      jump: boolean;
    },
    tall = 0,
    first?: (feet: THREE.Vector3, want: THREE.Vector3) => void,
  ) {
    const b = this.body;
    const want = wish(view, up, how.ahead, how.aside, how.down);
    const feet = eyes.clone().addScaledVector(up, -Math.max(0, b.eye + tall));
    first?.(feet, want);
    if (!this.id) return null;
    const climb = how.up && this.inTunnel(feet);
    const g = this.push.length();
    pace(b, up, g, want, { jump: how.jump, climb, crouch: how.down }, dt);
    this.moving = want.lengthSq() > 0;
    const hit = this.settle(feet.addScaledVector(b.vel, dt), b.vel, dt, true);
    b.grounded = !!hit && hit.dot(up) > 0.5;
    if (hit) against(b.vel, hit);
    const high = this.stoop(up, Math.max(0, b.eye + tall));
    this.pos.addScaledVector(up, high);
    b.eye = high - tall;
    return b.vel;
  }
  /** How high over their feet (pos) the eyes can be, up to `want`, with a ceiling or a round wall over them. */
  private stoop(up: THREE.Vector3, want: number) {
    const fits = (eye: number) => {
      const p = this.pos.clone().addScaledVector(up, eye);
      return this.fit(p).distanceTo(p) < 0.01;
    };
    if (fits(want)) return want;
    let lo = 0;
    let hi = want;
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  /**
   * The eyes would be at next, going at vel: put them at the nearest place they can be, through a hatch if that is the
   * way. drawn: an open hatch draws them in. Gives back which way a wall in their way pushed them.
   */
  settle(
    next: THREE.Vector3,
    vel: THREE.Vector3,
    dt: number,
    drawn: boolean,
  ): THREE.Vector3 | null {
    next = next.clone();
    if (drawn) this.draw(next, vel, dt);
    const held = this.fit(next);
    const off = held.clone().sub(next);
    const touching = off.length() > 1e-4;
    off.normalize();
    // Arriving at a wall: as loud as they were closing on it.
    const closing = touching ? -vel.dot(off) : 0;
    if (touching && !this.touching && closing > 0.2)
      floatSound("bump", Math.min(1, closing / SPEED));
    this.touching = touching;
    this.pos.copy(held);
    this.enter();
    this.through();
    return touching ? off : null;
  }
  /** Coming up to an open hatch, one is drawn in to the middle of it, so it needs no aiming. */
  private draw(next: THREE.Vector3, vel: THREE.Vector3, dt: number) {
    const room = this.rooms.get(this.part)!;
    const l = next.clone().applyMatrix4(room.back);
    const v = vel.clone().transformDirection(room.back);
    for (const [e, y, way] of [
      [room.bottom, 0, -1],
      [room.top, room.h, 1],
    ] as const) {
      const off = Math.hypot(l.x, l.z);
      if (
        e.open &&
        beyond(e) !== null &&
        v.y * way > 0.5 &&
        Math.abs(l.y - y) < 0.6 &&
        off < 0.5
      ) {
        const pull = Math.exp(-dt * 4);
        next.set(l.x * pull, l.y, l.z * pull).applyMatrix4(room.at);
      }
    }
    for (const s of room.sides) {
      const { along, off } = radial(l, s);
      const out = v.x * Math.cos(s.a) - v.z * Math.sin(s.a);
      if (
        out > 0.5 &&
        beyond(s) !== null &&
        Math.abs(along - room.r) < 0.6 &&
        off.length() < 0.5
      ) {
        off
          .multiplyScalar(Math.exp(-dt * 4))
          .add(
            new THREE.Vector3(
              Math.cos(s.a) * along,
              s.y,
              -Math.sin(s.a) * along,
            ),
          );
        next.copy(off.applyMatrix4(room.at));
      }
    }
  }
  /** Have they drifted into the next room? */
  private enter() {
    // Not while still inside this one: where two rooms overlap it would change every frame.
    const here = this.rooms.get(this.part)!;
    const at = this.pos.clone().applyMatrix4(here.back);
    if (at.y > 0 && at.y < here.h && Math.hypot(at.x, at.z) < here.r) return;
    for (const r of this.rooms.values()) {
      if (r.part === this.part) continue;
      const l = this.pos.clone().applyMatrix4(r.back);
      if (l.y > 0 && l.y < r.h && Math.hypot(l.x, l.z) < r.r) {
        const key = [this.part, r.part].sort((a, b) => a - b).join(" ");
        const door = this.hatches.list.find((d) => d.key === key);
        this.part = r.part;
        this.label();
        this.on.enter(r.part);
        const at = door?.mesh!.children[0].getWorldPosition(
          new THREE.Vector3(),
        );
        if (at) audio.from(at, () => floatSound("hatch"));
        else floatSound("hatch");
        return;
      }
    }
  }
}
