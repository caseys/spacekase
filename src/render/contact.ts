import * as THREE from "three";
import type { Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { Wake } from "./hullWash";
import { CONTACT, CONTACT_CREW } from "./terrain";

type Target = typeof CONTACT;

const into = new THREE.Matrix4();
const one = new THREE.Box3();

/** The thing's box along its own axes, in metres, without what isn't showing (flames, chutes put away). */
function ownBox(group: THREE.Object3D, box: THREE.Box3) {
  box.makeEmpty();
  group.updateWorldMatrix(true, true);
  into.copy(group.matrixWorld).invert();
  group.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const many = m as THREE.InstancedMesh;
    if (many.isInstancedMesh && !many.boundingBox) many.computeBoundingBox();
    one.copy(many.isInstancedMesh ? many.boundingBox! : g.boundingBox!);
    box.union(one.applyMatrix4(m.matrixWorld).applyMatrix4(into));
  });
}

/** One thing as a capsule for the water's dark streak and foam: its size is looked at twice a second, its place every frame. */
class Follow {
  private box = new THREE.Box3();
  private size = new THREE.Vector3();
  private off = new THREE.Vector3();
  private at = new THREE.Vector3();
  private again = 0;
  private wake: Wake;
  constructor(private t: Target) {
    this.wake = new Wake(t);
  }
  frame(group: THREE.Object3D, wanted: boolean, sea: Sea, r?: number) {
    const { t, size, off, at } = this;
    if (wanted && --this.again <= 0) {
      this.again = 30;
      ownBox(group, this.box);
      this.box.getSize(size);
      this.box.getCenter(off);
      if (r) off.setX(0).setZ(0); // a ship's hull stands on its axis, whatever sticks out of it on one side
      t.r.value = Math.max(0.3, r ?? Math.min(size.x, size.z) / 2);
    }
    const on = wanted && !this.box.isEmpty();
    t.on.value = on ? 1 : 0;
    if (on) {
      const half = Math.max(0, size.y / 2 - t.r.value);
      group.updateWorldMatrix(true, false);
      t.a.value
        .copy(at.copy(off).setY(off.y - half))
        .applyMatrix4(group.matrixWorld);
      t.b.value
        .copy(at.copy(off).setY(off.y + half))
        .applyMatrix4(group.matrixWorld);
    }
    this.wake.frame(on, sea.body, sea.centre, sea.t);
  }
}
interface Sea {
  body: Body;
  /** The world's centre in the scene. */
  centre: Vec3;
  t: number;
}
const ship = new Follow(CONTACT);
const crew = new Follow(CONTACT_CREW);

/** Ship and character outside as capsules; on unless localStorage spacerace.contact is "0". */
export function contactFrame(
  rocket: THREE.Object3D,
  people: THREE.Object3D,
  sea: Sea,
  /** The hull seen end on, m²: what sticks out of it doesn't count. */
  area: number,
) {
  const on = localStorage.getItem("spacerace.contact") !== "0";
  ship.frame(rocket, on && rocket.visible, sea, Math.sqrt(area / Math.PI));
  crew.frame(people, on && people.visible, sea);
}
