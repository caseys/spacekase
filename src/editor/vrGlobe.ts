import * as THREE from "three/webgpu";
import {
  cameraPosition,
  dot,
  float,
  mix,
  normalWorld,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  vec3,
} from "three/tsl";
import { freeObjects } from "../render/free";
import { Glass, INK, LIT } from "../render/vrGlass";
import { Ground, Tag } from "../render/vrMap";
import { BODIES, WORLDS } from "../sim/bodies";
import { len, norm, sub, type Vec3 } from "../sim/vec";
import { sampleTerrain } from "../terrain/height";
import { HOME, PAD_RAISE, type Site } from "../terrain/sites";
import {
  findRoom,
  firstRoom,
  hasGround,
  nextName,
  ridgeAhead,
  trouble,
} from "../world/sites";

/** Half the globe across, m: to begin with, and the least and most that two hands make it. */
const RADIUS = 0.27;
const SMALLEST = 0.2;
const LARGEST = 0.5;
/** How near its surface a hand that closes has to be to take hold, m. */
const REACH = 0.15;
/** How far its middle may be tipped, so that north stays up, rad. */
const TIPPED = 1.4;
/** How near the beam has to be to a site's dot, rad round the globe. */
const DOT = 0.08;
/** Sites nearer each other than this, rad round the globe, show one name: the other's when it is pointed at. */
const APART = 0.14;
/** Ms a frame for the world's picture. */
const PICTURE = 3;
export const GOOD = "#8ff0b0";
export const BAD = "#ff7a6a";
/** As the page says it. */
export const RIDGE = "Mountains: hard for gliders";

/** What it takes of the game. */
export interface GlobeHost {
  /** The player's own launch sites. */
  ownSites(): Site[];
  /** A friend's base, offered first (null: none). */
  friend(): { body: number; dir: Vec3; name: string } | null;
  /** Why no more sites can be made (null: they can). */
  full(): string | null;
  /** It is the first one of a new player, who begins with a glider: no mountains in its way. */
  newcomer(): boolean;
  /** Why none can be put on that world (null: it can). */
  barred(body: number): string | null;
}
/** A place picked on a world, and why nothing can stand there (null: it can). */
export interface Picked {
  body: number;
  dir: Vec3;
  height: number;
  why: string | null;
}
type Side = "left" | "right";
interface World {
  ground: Ground;
  material: THREE.MeshBasicNodeMaterial;
}
interface Dot {
  site: Site;
  dir: THREE.Vector3;
  mesh: THREE.Mesh;
  tag: Tag;
  /** Another's name is where its own would be. */
  crowded: boolean;
}

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
/** Scratch, for what runs each frame. */
const V = new THREE.Vector3();
const W = new THREE.Vector3();
const EYE = new THREE.Vector3();
const Q = new THREE.Quaternion();
const INV = new THREE.Matrix4();
const RAY = new THREE.Ray();
const vecOf = (d: Vec3, to: THREE.Vector3) => to.set(d[0], d[1], d[2]);

/**
 * The world as a globe over the base table (vrBase.ts), for choosing where a launch site goes: what is picked on it, the
 * worlds there are to pick from, and one's own sites as dots. Its pane is drawn by vrBasePalette.ts.
 */
export class VrGlobe {
  readonly group = new THREE.Group();
  picked: Picked;
  /** Its worlds are up in place of the spot (a page of them). */
  worlds: number | null = null;
  /** The name the player gave it. */
  custom = "";
  /** It can stand there, but mountains are in a glider's way. */
  ridge = false;
  /** Something has changed that the pane says. */
  version = 0;
  /** The color of the spot's marks: whether something can stand there. */
  readonly mark = new THREE.Color();
  private body = -1;
  private readonly ball = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64));
  private readonly made = new Map<number, World>();
  private readonly sun = uniform(new THREE.Vector3(0, 1, 0));
  private readonly ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.02, 0.0022, 8, 48),
    new THREE.MeshBasicMaterial({ toneMapped: false }),
  );
  private readonly dotGeo = new THREE.SphereGeometry(1, 12, 8);
  private readonly dotPaint = new THREE.MeshBasicMaterial({
    color: 0xffd23a,
    toneMapped: false,
  });
  private dots: Dot[] = [];
  private readonly spare: THREE.Mesh[] = [];
  /** The site whose dot the beam is at. */
  private aimed: Site | null = null;
  private readonly sign = new Glass(0.34, 0.096, 974);
  private r = RADIUS;
  private yaw = 0;
  private tilt = 0;
  /** The axis it is tipped round: across the eyes, as they were when it was last turned to them. */
  private readonly across = new THREE.Vector3(1, 0, 0);
  /** It is to be turned to the spot, once it is known where the eyes are. */
  private turn = true;
  private readonly grips = new Map<Side, THREE.Vector3>();
  private skip = 0;
  private near = "";

  constructor(
    readonly host: GlobeHost,
    /** There is no site of one's own yet. */
    readonly first: boolean,
    /** Where it opens (null: where a first one would go by itself). */
    from: Site | null,
  ) {
    this.ring.renderOrder = 2;
    this.group.add(this.ball, this.ring, this.sign.group);
    const friend = host.friend();
    const room = from ? null : firstRoom(friend, 0);
    if (room) {
      this.picked = {
        body: room.body,
        ...room.at,
        why: host.barred(room.body),
      };
      if (friend?.body === room.body) this.near = friend.name;
    } else {
      const at = from ?? HOME;
      this.picked = this.spotOf(at.body, norm(at.dir), true);
    }
    this.show();
  }

  get name() {
    const { body, dir } = this.picked;
    if (this.custom) return this.custom;
    if (body === HOME.body && len(sub(dir, norm(HOME.dir))) < 1e-9)
      return HOME.name;
    return nextName(this.host.ownSites(), body);
  }
  /** Why it can't be built there (null: it can). */
  get why() {
    return this.host.full() ?? this.picked.why;
  }
  /** What is good about it, said when it is. */
  get good() {
    if (this.ridge) return RIDGE;
    return this.near
      ? `Near ${this.near}`
      : this.first
        ? "A good first site"
        : "A good site";
  }
  /** The worlds with ground, home first. */
  get choices() {
    return WORLDS.filter((b) => hasGround(b.id)).sort(
      (a, b) => +(b.id === HOME.body) - +(a.id === HOME.body),
    );
  }

  // ---- The spot -----------------------------------------------------------------------------------------------
  /** The place at unit direction d. snap: as a finger on the globe, to the nearest room there is; without, just there. */
  private spotOf(body: number, d: Vec3, snap: boolean): Picked {
    const B = BODIES[body];
    const barred = this.host.barred(body);
    const bare = () => {
      const h = hasGround(body) ? sampleTerrain(body, d, B.radius).h : 0;
      return (B.ocean ? Math.max(h, 0) : h) + PAD_RAISE;
    };
    if (!snap) {
      const why = barred ?? trouble(body, d, this.host.newcomer());
      return { body, dir: d, height: bare(), why };
    }
    const room = findRoom(body, d, this.host.newcomer());
    return typeof room === "string"
      ? { body, dir: d, height: bare(), why: barred ?? room }
      : { body, ...room, why: barred };
  }
  private take(p: Picked) {
    this.picked = p;
    this.near = "";
    this.worlds = null;
    this.changed();
  }
  /** Picked on the globe, or the pad slid to. */
  pick(d: Vec3, snap: boolean) {
    this.take(this.spotOf(this.body, d, snap));
  }
  /** The next place that is known to do. */
  next() {
    const friend = this.host.friend();
    let room = firstRoom(friend, ++this.skip);
    room ??= firstRoom(friend, (this.skip = 0));
    if (!room) return;
    this.picked = { body: room.body, ...room.at, why: null };
    this.picked.why = this.host.barred(room.body);
    this.near = friend && !this.skip ? friend.name : "";
    this.turn = true;
    this.show();
  }
  /** To another world: near its equator, where there is room. */
  world(body: number) {
    let spot: Picked | null = null;
    for (let i = 0; i < 6 && (!spot || spot.why); i++) {
      const lon = (i * Math.PI) / 3;
      const s = this.spotOf(body, [Math.cos(lon), 0, -Math.sin(lon)], true);
      if (!spot || !s.why) spot = s;
      if (this.host.barred(body)) break;
    }
    this.custom = "";
    this.take(spot!);
    this.turn = true;
    this.show();
  }
  openWorlds(page: number | null) {
    this.worlds = page;
    this.changed();
  }
  rename(name: string) {
    this.custom = name;
    this.changed();
  }

  // ---- What is seen -------------------------------------------------------------------------------------------
  /** The world of the spot is on the globe, and one's sites there. */
  private show() {
    const { body } = this.picked;
    if (body !== this.body) {
      this.body = body;
      this.ball.material = this.worldOf(body).material;
      this.dropDots();
      for (const site of this.host.ownSites()) {
        if (this.first || site.body !== body) continue;
        const mesh =
          this.spare.pop() ?? new THREE.Mesh(this.dotGeo, this.dotPaint);
        const dir = vecOf(norm(site.dir), new THREE.Vector3());
        mesh.position.copy(dir).multiplyScalar(1.004);
        this.ball.add(mesh);
        const tag = new Tag();
        tag.say(site.name, INK);
        this.group.add(tag.mesh);
        const crowded = this.dots.some((d) => d.dir.angleTo(dir) < APART);
        this.dots.push({ site, dir, mesh, tag, crowded });
      }
    }
    this.changed();
  }
  private worldOf(body: number): World {
    let w = this.made.get(body);
    if (w) return w;
    const ground = new Ground(body);
    const material = new THREE.MeshBasicNodeMaterial();
    material.toneMapped = false;
    const base = texture(ground.tex).rgb;
    const day = smoothstep(-0.3, 0.6, dot(normalWorld, this.sun));
    const air = BODIES[body].atmosphere ? 0.8 : 0;
    const edge = float(1)
      .sub(
        dot(normalWorld, cameraPosition.sub(positionWorld).normalize()).abs(),
      )
      .pow(3);
    material.colorNode = mix(base.mul(0.45), base.mul(1.05), day).add(
      vec3(0.25, 0.55, 1).mul(edge).mul(air),
    );
    w = { ground, material };
    this.made.set(body, w);
    return w;
  }
  /** The ring goes red or green, and the sign says what the pane does. */
  private changed() {
    this.version++;
    const why = this.why;
    const { body, dir } = this.picked;
    this.ridge = !why && ridgeAhead(body, dir);
    this.ring.material.color.copy(this.mark.set(why ? BAD : GOOD));
    const c = why ? BAD : this.ridge ? LIT : GOOD;
    const under = why ?? this.good;
    const { sign, name } = this;
    sign.paint(`${name} ${under}`, () => {
      sign.text(name, 36, 82, 82, INK, "left", true, 902);
      sign.text(under, 36, 196, 70, c, "left", true, 902);
    });
  }

  /** Each frame. eyes: world. */
  update(eyes: THREE.Vector3) {
    this.made.get(this.body)?.ground.work(PICTURE);
    this.group.worldToLocal(EYE.copy(eyes));
    if (this.turn) this.face();
    const { ball, r } = this;
    ball.scale.setScalar(r);
    ball.quaternion
      .setFromAxisAngle(this.across, this.tilt)
      .multiply(Q.setFromAxisAngle(Y, this.yaw));
    vecOf(this.picked.dir, V).applyQuaternion(ball.quaternion).normalize();
    this.ring.position.copy(V).multiplyScalar(r * 1.006);
    this.ring.quaternion.setFromUnitVectors(Z, V);
    this.ring.visible = this.picked.body === this.body;
    for (const d of this.dots) {
      d.mesh.scale.setScalar(0.007 / r);
      V.copy(d.dir)
        .applyQuaternion(ball.quaternion)
        .multiplyScalar(r * 1.01);
      d.tag.hang(V, 0, EYE, Y);
      const named = d.site === this.aimed || !d.crowded;
      d.tag.mesh.visible = named && V.dot(W.copy(EYE).sub(V)) > 0;
    }
    const { group } = this.sign;
    const far = Math.max(0.6, EYE.length());
    group.position.set(0, r + 0.015 + 0.048 * far, 0);
    group.scale.setScalar(far);
    group.updateMatrixWorld(true);
    group.lookAt(eyes);
    this.group.updateMatrixWorld(true);
  }
  /** Turn the spot to the eyes, north up, and light it from their side. */
  private face() {
    this.turn = false;
    const [x, y, z] = this.picked.dir;
    this.yaw = Math.atan2(EYE.x, EYE.z) - Math.atan2(x, z);
    const tilt =
      Math.asin(Math.max(-1, Math.min(1, y))) - Math.asin(EYE.y / EYE.length());
    this.tilt = Math.max(-TIPPED, Math.min(TIPPED, tilt));
    this.across.set(EYE.z, 0, -EYE.x).normalize();
    V.copy(EYE).normalize();
    V.x -= 0.35 * this.across.x;
    V.z -= 0.35 * this.across.z;
    V.y += 0.5;
    this.sun.value
      .copy(V.normalize())
      .transformDirection(this.group.matrixWorld);
  }

  // ---- The hands ----------------------------------------------------------------------------------------------
  /** Where a ray meets it: how far off (m), the direction of the world there, and one's site there. */
  hit(ray: THREE.Ray) {
    RAY.copy(ray).applyMatrix4(INV.copy(this.ball.matrixWorld).invert());
    const b = RAY.origin.dot(RAY.direction);
    const c = RAY.origin.lengthSq() - 1;
    const t = -b - Math.sqrt(b * b - c);
    if (!(t > 0)) return null;
    const at = RAY.at(t, new THREE.Vector3()).normalize();
    let site: Site | null = null;
    let least = DOT;
    for (const d of this.dots) {
      const off = d.dir.angleTo(at);
      if (off < least) [least, site] = [off, d.site];
    }
    this.aimed = site;
    return { far: t * this.r, dir: at.toArray(), site };
  }
  /** A hand closes there (world): true if it has hold of the globe now. */
  grab(side: Side, palm: THREE.Vector3) {
    const p = this.group.worldToLocal(palm.clone());
    if (p.length() > this.r + REACH) return false;
    this.grips.set(side, p);
    return true;
  }
  drag(side: Side, palm: THREE.Vector3) {
    const was = this.grips.get(side);
    if (!was) return;
    const p = this.group.worldToLocal(V.copy(palm));
    const other = this.grips.get(side === "left" ? "right" : "left");
    let [dx, dy, dz] = [p.x - was.x, p.y - was.y, p.z - was.z];
    if (other) {
      const before = was.distanceTo(other);
      if (before > 0.02) {
        const r = (this.r * p.distanceTo(other)) / before;
        this.r = Math.max(SMALLEST, Math.min(LARGEST, r));
      }
      [dx, dy, dz] = [dx / 2, dy / 2, dz / 2];
    }
    this.yaw += (dx * this.across.x + dz * this.across.z) / this.r;
    this.tilt = Math.max(-TIPPED, Math.min(TIPPED, this.tilt - dy / this.r));
    was.copy(p);
  }
  release(side: Side) {
    this.grips.delete(side);
  }
  /** The stick, -1..1. */
  spin(by: number, dt: number) {
    this.yaw += by * dt * 1.8;
  }
  letGo() {
    this.grips.clear();
  }

  private dropDots() {
    for (const { mesh, tag } of this.dots) {
      mesh.removeFromParent();
      this.spare.push(mesh); // (used again: the dots' paint holds on to each one it has drawn)
      tag.mesh.removeFromParent();
      tag.mesh.geometry.dispose();
      const m = tag.mesh.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
    }
    this.dots = [];
  }
  /** It has gone for good. */
  dispose() {
    this.group.removeFromParent();
    this.dropDots();
    for (const { ground, material } of this.made.values()) {
      ground.tex.dispose();
      material.dispose();
    }
    this.made.clear();
    const face = this.sign.face;
    const map = (face.material as THREE.MeshBasicMaterial).map;
    map?.dispose();
    face.geometry.dispose();
    (face.material as THREE.Material).dispose();
    for (const o of [this.ball, this.ring]) o.geometry.dispose();
    (this.ring.material as THREE.Material).dispose();
    this.dotGeo.dispose();
    this.dotPaint.dispose();
    freeObjects(this.group);
  }
}
