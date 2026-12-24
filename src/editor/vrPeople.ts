import * as THREE from "three/webgpu";
import { crewMember } from "../crew/roster";
import { BODY, CrewModel } from "../render/crewModel";
import { freeObjects } from "../render/free";

/** At most so many of them: each is as much to draw as a good part of a ship. */
const MOST = 4;
/** From how far off they come, and how fast, m and m/s. */
const DOOR = 9;
const PACE = 1.5;
/** How high the eyes are of one of the usual size, m: as tall beside the player as somebody would be. */
const EYES = 1.5;
/** Nobody stands nearer to the player than this, m. */
const SPACE = 0.85;
/** The places round the stand, rad from its far side. */
const PLACES = [0.45, -0.45, 1.15, -1.15, 1.8, -1.8, 0, Math.PI];

interface Person {
  key: string;
  m: CrewModel;
  /** Where they are round the stand: rad from its far side, and m from its middle. */
  turn: number;
  far: number;
  yaw: number;
  place: number;
  /** s until they set out; and whether they are on their way out. */
  wait: number;
  leaves: boolean;
  shade: THREE.Mesh;
}
const near = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const towards = (now: number, to: number, by: number) =>
  now + Math.max(-by, Math.min(by, to - now));

/** Those who come along, in the headset's builder: they walk in, stand round the ship and look at it, or at whoever comes near. */
export class VrPeople {
  readonly group = new THREE.Group();
  private readonly all = new Map<string, Person>();
  private readonly dark = new THREE.MeshBasicMaterial({
    color: 0,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });

  /** ids: who comes. at: the middle of what they stand round, and how far from it, m. eyes: the player's. see: what they look at. */
  update(
    dt: number,
    ids: string[],
    at: THREE.Vector3,
    round: number,
    eyes: THREE.Vector3,
    see: THREE.Vector3,
  ) {
    const come = ids.slice(0, MOST);
    for (const [id, p] of this.all) {
      if (!p.leaves && !come.includes(id)) {
        p.leaves = true;
        if (p.far < DOOR - 1) p.m.play("wave");
        p.wait = p.far < DOOR - 1 ? 1.6 : 0;
      }
      if (p.leaves && p.far >= DOOR) this.drop(id);
    }
    come.forEach((id, i) => this.meet(id, i));
    for (const p of this.all.values()) {
      this.walk(p, dt, at, round, eyes);
      this.gaze(p, dt, eyes, see);
    }
  }
  /** Who a ray is at, and how far off. */
  pick(ray: THREE.Ray) {
    let best: { id: string; far: number } | null = null;
    const p = new THREE.Vector3();
    for (const [id, { m, leaves }] of this.all) {
      if (leaves) continue;
      const { x, z } = m.group.position;
      const box = new THREE.Box3(
        new THREE.Vector3(x - 0.28, 0, z - 0.28),
        new THREE.Vector3(x + 0.28, m.group.scale.y * BODY.eye * 1.2, z + 0.28),
      );
      if (!ray.intersectBox(box, p)) continue;
      const far = p.distanceTo(ray.origin);
      if (far < (best?.far ?? Infinity)) best = { id, far };
    }
    return best;
  }
  clear() {
    for (const id of [...this.all.keys()]) this.drop(id);
  }
  private drop(id: string) {
    const p = this.all.get(id)!;
    this.all.delete(id);
    p.shade.removeFromParent();
    freeObjects(p.m.group);
    p.m.dispose();
  }

  /** They are there, as they look now. */
  private meet(id: string, i: number) {
    const who = crewMember(id);
    if (!who) return;
    const key = JSON.stringify(who);
    const was = this.all.get(id);
    if (was) was.leaves = false;
    if (was?.key === key) return;
    const m = new CrewModel(who, "live");
    m.helmetOn = m.jetOn = m.packOn = m.lampOn = false;
    m.fine = false;
    m.group.scale.setScalar((who.size * EYES) / BODY.eye);
    // The lamp's box is no larger than the ship: under them is a shade of their own.
    m.group.traverse((o) => {
      o.castShadow = false;
    });
    this.group.add(m.group);
    if (was) {
      // In other clothes.
      freeObjects(was.m.group);
      was.m.dispose();
      Object.assign(was, { m, key });
      return;
    }
    const shade = new THREE.Mesh(
      new THREE.CircleGeometry(0.26, 24).rotateX(-Math.PI / 2),
      this.dark,
    );
    this.group.add(shade);
    const place = this.free();
    const turn = PLACES[place];
    this.all.set(id, {
      key,
      m,
      turn,
      far: DOOR,
      yaw: turn,
      place,
      wait: i * 0.7,
      leaves: false,
      shade,
    });
  }
  /** A place nobody has, and which is well away from there. */
  private free(ok = (_place: number) => true) {
    const used = new Set([...this.all.values()].map((p) => p.place));
    const i = PLACES.findIndex((_, n) => !used.has(n) && ok(n));
    return Math.max(0, i);
  }
  private spot(turn: number, far: number, at: THREE.Vector3) {
    return new THREE.Vector3(
      at.x + Math.sin(turn) * far,
      0,
      at.z - Math.cos(turn) * far,
    );
  }
  private walk(
    p: Person,
    dt: number,
    at: THREE.Vector3,
    round: number,
    eyes: THREE.Vector3,
  ) {
    const gap = (place: number) => {
      const s = this.spot(PLACES[place], round, at);
      return Math.hypot(s.x - eyes.x, s.z - eyes.z);
    };
    if (!p.leaves && gap(p.place) < SPACE)
      p.place = this.free((n) => gap(n) > SPACE + 0.4);
    p.wait -= dt;
    const was = this.spot(p.turn, p.far, at);
    if (p.wait <= 0) {
      const step = PACE * dt;
      const to = p.leaves ? DOOR + 0.1 : round;
      const left = near(PLACES[p.place] - p.turn);
      // In from the dark first, then round; nobody walks through the ship.
      if (Math.abs(p.far - to) > 0.02 || p.leaves)
        p.far = towards(p.far, to, step);
      else p.turn += towards(0, left, step / Math.max(0.5, p.far));
    }
    const now = this.spot(p.turn, p.far, at);
    const [x, z] = [now.x - was.x, now.z - was.z];
    const speed = dt > 0 ? Math.hypot(x, z) / dt : 0;
    const goes = speed > 0.2;
    const face = goes
      ? Math.atan2(x, z)
      : p.leaves
        ? Math.atan2(eyes.x - now.x, eyes.z - now.z)
        : Math.atan2(at.x - now.x, at.z - now.z);
    p.yaw += near(face - p.yaw) * (1 - Math.exp(-dt * 7));
    const { group } = p.m;
    group.position.copy(now);
    group.rotation.y = p.yaw;
    p.shade.position.set(now.x, 0.008, now.z);
    p.m.fine = now.distanceTo(eyes.clone().setY(0)) < (p.m.fine ? 2.6 : 2.2);
    p.m.pose(dt, {
      move: goes ? "walk" : "stand",
      speed: goes ? speed / group.scale.x : 0,
      mood: p.m.busy || p.m.fine ? "happy" : "calm",
      still: true,
    });
  }
  /** The head turns to the player when they are near or before them, else to the ship. */
  private gaze(p: Person, dt: number, eyes: THREE.Vector3, see: THREE.Vector3) {
    const { group, head } = p.m;
    const at = group.position.clone();
    at.y += group.scale.y * BODY.eye;
    const to = (at.distanceTo(eyes) < 1.5 || p.leaves ? eyes : see)
      .clone()
      .sub(at);
    const side = near(Math.atan2(to.x, to.z) - p.yaw);
    const down = Math.atan2(-to.y, Math.hypot(to.x, to.z));
    const k = 1 - Math.exp(-dt * 5);
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    const seen = Math.abs(side) < 1.9 && !(p.far > DOOR - 2);
    head.rotation.y += ((seen ? clamp(side, 1.1) : 0) - head.rotation.y) * k;
    head.rotation.x += ((seen ? clamp(down, 0.5) : 0) - head.rotation.x) * k;
  }
}
