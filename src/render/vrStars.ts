import * as THREE from "three/webgpu";
import {
  betweenStars,
  bodyPos,
  HOLE,
  systemOf,
  type Body,
} from "../sim/bodies";
import { add, len, sub, type Vec3 } from "../sim/vec";
import { inRing, paintStars, RING } from "./galaxyPaint";
import { holePicture, LIGHT, lookAt, REACH, Tag } from "./vrMap";
import { dotOf } from "./worldColors";

/** Dots across the picture on the table. */
const DOTS = 1280;
/** The painted arms go this far out, against where Helios is. */
const ARMS = 1.3;
const spot = (b: Body) => bodyPos(b, 0);
const ball = (color: string, r: number) =>
  new THREE.Mesh(
    new THREE.SphereGeometry(r, 20, 14),
    new THREE.MeshBasicMaterial({ color, toneMapped: false }),
  );
/**
 * All the stars on the round table of the headset's map: the same picture as on the page (ui/galaxyView.ts), lying flat, with
 * the black hole upright in the middle and the stars one can go to over it. It is one picture and a few balls: next to nothing
 * to draw.
 */
export class VrStars {
  readonly group = new THREE.Group();
  on = false;
  /** The one pointed at. */
  at: Body | null = null;
  private readonly stars: { body: Body; mesh: THREE.Mesh; tag: Tag }[];
  private readonly middle = holePicture();
  /** Where one is: round a star, or a place between them. */
  private readonly here: THREE.Mesh;
  private readonly ship = ball("#ffffff", 0.006);
  private readonly shipTag = new Tag();
  private readonly k: number;
  private home: Body | null = null;
  private me: Vec3 = [0, 0, 0];

  /** far: a distance, m, in words. */
  constructor(
    systems: Body[],
    private readonly far: (m: number) => string,
  ) {
    const out = systems.map((b) => {
      const [x, , z] = inRing(spot(b));
      return Math.hypot(x, z);
    });
    this.k = Math.min(REACH / ARMS / RING, (REACH * 0.95) / Math.max(...out));
    const c = document.createElement("canvas");
    paintStars(c, DOTS, DOTS, DOTS / 2 / ARMS, 1, systems.map(spot), "#000");
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const arms = new THREE.Mesh(
      new THREE.CircleGeometry(ARMS * RING * this.k, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, ...LIGHT }),
    );
    this.middle.scale.setScalar(0.25 * RING * this.k);
    this.here = new THREE.Mesh(
      new THREE.TorusGeometry(0.02, 0.0014, 8, 40).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
    );
    this.stars = systems.map((body) => {
      const mesh = ball(body.hole ? "#000000" : dotOf(body), 0.009);
      if (body.hole)
        mesh.add(
          new THREE.Mesh(
            new THREE.TorusGeometry(0.012, 0.0016, 8, 32).rotateX(Math.PI / 2),
            new THREE.MeshBasicMaterial({
              color: "#cdd8ff",
              toneMapped: false,
            }),
          ),
        );
      if (body === HOLE) mesh.visible = false; // (its picture is there)
      return { body, mesh, tag: new Tag() };
    });
    this.group.add(
      arms,
      this.middle,
      this.here,
      this.ship,
      this.shipTag.mesh,
      ...this.stars.flatMap(({ mesh, tag }) => [mesh, tag.mesh]),
    );
    this.group.visible = false;
  }
  /** Where a place is over the table, before it is turned. */
  private place(p: Vec3) {
    const [x, up, z] = inRing(p);
    return new THREE.Vector3(x, up, z).multiplyScalar(this.k);
  }
  /** body, r: where the ship is, round which world. */
  show(body: Body, r: Vec3, t: number) {
    this.on = this.group.visible = true;
    this.me = add(bodyPos(body, t), r);
    this.home = betweenStars(body, r) ? null : systemOf(body);
  }
  hide() {
    this.on = this.group.visible = false;
    this.at = null;
  }
  /** What a ray (in the table's axes) goes by, if anything: where that is. */
  find(ray: THREE.Ray, near: number) {
    this.at = null;
    let best: THREE.Vector3 | null = null;
    for (const { body, mesh } of this.stars) {
      const r = body === HOLE ? 0.12 * RING * this.k : 0;
      const d = Math.max(0, ray.distanceToPoint(mesh.position) - r);
      if (d >= near) continue;
      near = d;
      best = mesh.position.clone();
      this.at = body;
    }
    return best;
  }
  /** Each frame. yaw: how far the table is turned; head: the eyes, world. */
  frame(yaw: number, head: THREE.Vector3, table: THREE.Object3D) {
    if (!this.on) return;
    const { look, upright } = lookAt(table, head);
    const up = new THREE.Vector3(0, 1, 0);
    this.group.children[0].rotation.y = yaw;
    this.middle.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().lookAt(look, new THREE.Vector3(), upright),
    );
    const { home, me } = this;
    for (const { body, mesh, tag } of this.stars) {
      mesh.position.copy(this.place(spot(body))).applyAxisAngle(up, yaw);
      const is = body === home;
      tag.say(
        body === this.at
          ? is
            ? "You are here"
            : `${body.name} · ${this.far(len(sub(spot(body), me)))}`
          : body.name,
        is ? "#ffb44d" : "#e8eef6",
      );
      tag.hang(
        mesh.position,
        body === HOLE ? 0.16 * RING * this.k : 0.006,
        look,
        upright,
      );
      if (is) this.here.position.copy(mesh.position);
    }
    this.here.visible = !!home;
    this.ship.visible = this.shipTag.mesh.visible = !home;
    if (home) return;
    this.ship.position.copy(this.place(me)).applyAxisAngle(up, yaw);
    this.shipTag.say("You are here", "#ffb44d");
    this.shipTag.hang(this.ship.position, 0.004, look, upright);
  }
}
