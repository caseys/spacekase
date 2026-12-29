import * as THREE from "three/webgpu";
import { signal } from "../render/vivid";
import { moduleStates } from "../modules";
import { jetShare } from "../modules/tuning";
import {
  LISTED,
  WAYS,
  balanceJets,
  jetDirs,
  jetSums,
  unwanted,
  type JetSums,
} from "../sim/jets";
import { wheelsOf } from "../sim/reactionWheels";
import { partDef, type PartDef } from "../vessel/catalog";
import { compile, orient, type Craft, type CraftPart } from "../vessel/craft";
import type { Vec3 } from "../sim/vec";
import { outlined } from "./drainShow";

/** The straight arrows, the rings, and the curved arrows by how much of the turning there is on hand they ask for. */
const PUSH = 0x8fe6ff;
const RING = 0xd6e6f5;
const LEFT = [0x5fe38a, 0xffb02e, 0xff5f56] as const;
/** Parts that steer are outlined. */
const CONTROL = 0x7fe7ff;
/** Below this share of the turning on hand, a turn is none; then green to GREEN, amber to AMBER, red past it. */
const NONE = 0.01;
const GREEN = 0.1;
const AMBER = 0.5;
/** rad/s² from which a ring is thick, and from which it is whole. */
const STRONG = 0.3;
const WEAK = 0.05;

const looks = new Map<string, THREE.Material>();
const look = (color: number, opacity = 1) => {
  let m = looks.get(`${color} ${opacity}`);
  if (!m)
    looks.set(
      `${color} ${opacity}`,
      (m = signal(
        new THREE.MeshBasicMaterial({
          color,
          opacity,
          depthTest: false,
          transparent: true,
        }),
      )),
    );
  return m;
};
/** Unit shapes, made at the first showing. */
let shapes: ReturnType<typeof made> | undefined;
const made = () => ({
  shaft: new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0),
  head: new THREE.ConeGeometry(1, 1, 12).translate(0, 0.5, 0),
  turn: new THREE.TorusGeometry(1, 0.14, 8, 24, Math.PI * 1.5),
  thick: new THREE.TorusGeometry(1, 0.05, 8, 48),
  thin: new THREE.TorusGeometry(1, 0.015, 6, 48),
  dash: new THREE.TorusGeometry(1, 0.015, 6, 6, Math.PI / 8),
  mark: new THREE.OctahedronGeometry(1),
});
const UP = new THREE.Vector3(0, 1, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);

const control = (d: PartDef) =>
  !!d.rcs || !!d.wheel || !!d.fin?.steer || !!d.fin?.flap;
const newtons = (n: number) => `${Math.round(n)} N`;
const torque = (n: number) => `${+(n / 1000).toFixed(1)} kN·m`;

/**
 * What the ship's thrusters and wheels can do, in the builder (switched on with the other markers): from the middle of the
 * stage that carries the thrusters, an arrow each way it can push, as long as the push; at its tip a curved arrow where that
 * push turns the ship too; round it a ring for pitch, yaw and roll, as thick as the turning is strong. The sums: sim/jets.ts.
 */
export class BalanceShow {
  on = false;
  private readonly group = new THREE.Group();
  private sums: JetSums | null = null;
  private readonly spare = new Map<THREE.Material, THREE.Mesh[]>();
  private readonly outlines = new THREE.Group();

  constructor(
    model: THREE.Object3D,
    private readonly parts: THREE.Object3D,
    private readonly craft: () => Craft,
  ) {
    model.add(this.group, this.outlines);
  }

  /** The ship, or the choice, may have changed. lift: how high the builder shows it above where it is in its own space. */
  show(lift: number) {
    this.clear();
    const craft = this.craft();
    this.sums = null;
    if (!this.on || !craft.parts.length) return;
    this.outline(craft);
    const c = compile(craft);
    const s = (this.sums = jetSums(c));
    if (!s) return;
    const size = Math.max(
      1,
      Math.min(4, (c.top[s.k] - c.bottom[s.k]) * 0.22 || 1),
    );
    const at = new THREE.Vector3(s.com[0], s.com[1] + lift, s.com[2]);
    const g = (shapes ??= made());
    const mesh = (shape: THREE.BufferGeometry, m: THREE.Material) => {
      const x = new THREE.Mesh(shape, m);
      x.renderOrder = 10;
      return x;
    };
    // (not a ball: that is the builder's own center of mass, of the whole ship)
    const mark = mesh(g.mark, look(0xffffff));
    mark.scale.setScalar(size * 0.13);
    mark.renderOrder = 11; // (over the arrows that start from it)
    mark.position.copy(at);
    this.group.add(mark);
    s.accel.forEach((a, axis) => {
      const ring = new THREE.Group();
      ring.position.copy(at);
      ring.scale.setScalar(size * 0.9);
      ring.quaternion.setFromUnitVectors(
        AHEAD,
        new THREE.Vector3().setComponent(axis, 1),
      );
      if (a >= WEAK)
        ring.add(mesh(a >= STRONG ? g.thick : g.thin, look(RING, 0.5)));
      else
        for (let i = 0; i < 8; i++) {
          const dash = mesh(g.dash, look(RING, 0.5));
          dash.rotation.z = (i * Math.PI) / 4;
          ring.add(dash);
        }
      this.group.add(ring);
    });
    const most = Math.max(...s.push, 1);
    s.push.forEach((push, way) => {
      if (push < 1) return;
      const long = size * Math.max(0.35, (1.6 * push) / most);
      const dir = new THREE.Vector3().setComponent(way >> 1, way % 2 ? -1 : 1);
      const arrow = new THREE.Group();
      arrow.position.copy(at);
      arrow.quaternion.setFromUnitVectors(UP, dir);
      const head = size * 0.22;
      const shaft = mesh(g.shaft, look(PUSH));
      shaft.scale.set(size * 0.028, long - head, size * 0.028);
      const tip = mesh(g.head, look(PUSH));
      tip.position.y = long - head;
      tip.scale.set(size * 0.085, head, size * 0.085);
      arrow.add(shaft, tip);
      this.group.add(arrow);
      this.curl(
        s,
        way,
        dir.multiplyScalar(long + size * 0.12).add(at),
        size,
        mesh,
      );
    });
  }
  /** The curved arrow at a push's tip: round the axis it turns the ship about, the way it turns it. */
  private curl(
    s: JetSums,
    way: number,
    tip: THREE.Vector3,
    size: number,
    mesh: (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Mesh,
  ) {
    const share = unwanted(s, way);
    if (share < NONE) return;
    const g = shapes!;
    const color = look(LEFT[share < GREEN ? 0 : share < AMBER ? 1 : 2]);
    const curl = new THREE.Group();
    curl.position.copy(tip);
    curl.scale.setScalar(size * (0.1 + 0.18 * Math.min(1, share)));
    curl.quaternion.setFromUnitVectors(
      AHEAD,
      new THREE.Vector3(...s.turn[way]).normalize(),
    );
    const head = mesh(g.head, color);
    head.position.set(0, -1, 0);
    head.quaternion.setFromUnitVectors(UP, new THREE.Vector3(1, 0, 0));
    head.scale.set(0.34, 0.6, 0.34);
    curl.add(mesh(g.turn, color), head);
    this.group.add(curl);
  }
  private outline(craft: Craft) {
    this.parts.updateWorldMatrix(true, true);
    const inv = this.parts.parent!.matrixWorld.clone().invert();
    for (const p of craft.parts) {
      if (!control(partDef(p.part))) continue;
      const g = this.parts.children.find((o) => o.userData.pid === p.id);
      if (g) outlined(g, this.outlines, inv, CONTROL, this.spare);
    }
  }
  private clear() {
    this.group.clear();
    for (const x of this.outlines.children as THREE.Mesh[]) {
      const m = x.material as THREE.Material;
      const list = this.spare.get(m);
      if (list) list.push(x);
      else this.spare.set(m, [x]);
    }
    this.outlines.clear();
  }

  /** Sets every thruster block's limits so that translating turns the ship as little as can be. before: called if there is something to set. false: there is nothing. */
  apply(before: () => void): boolean {
    const craft = this.craft();
    const limits = balanceJets(compile(craft));
    if (limits.size) before();
    for (const [i, own] of limits) {
      const p = craft.parts[i];
      p.mod = moduleStates(partDef(p.part), p.mod)!;
      own.forEach((v, k) => (p.mod!.thrusters[`n${k}`] = v));
    }
    return limits.size > 0;
  }
  /** What is left to say under the view (and on the headset's pane); "" while it is off. */
  says() {
    if (!this.on) return "";
    const s = this.sums;
    if (!s || !this.craft().parts.some((p) => partDef(p.part).rcs))
      return "No thrusters to balance";
    const left = LISTED.filter((way) => unwanted(s, way) >= NONE).map(
      (way) => WAYS[way].name,
    );
    return left.length
      ? `Still turns the ship when pushing: ${left.join(", ")}`
      : "No push turns the ship";
  }
  /** What one part adds, while this is on. Nothing for a part that doesn't steer. */
  lines(p: CraftPart): string[] {
    const s = this.sums;
    const d = partDef(p.part);
    if (!this.on || !control(d)) return [];
    const out: string[] = [];
    const about = (t: Vec3) =>
      `Steering strength: pitch ${torque(t[0])}, yaw ${torque(t[2])}, roll ${torque(t[1])}`;
    if (d.rcs) {
      const dirs = jetDirs(p.part, p);
      const force = (k: number) => d.rcs!.F * jetShare(p.mod, k);
      // (each of the six ways: the two along an axis can differ)
      const pushes = LISTED.flatMap((way) => {
        const { axis, sign, name } = WAYS[way];
        const f = dirs.reduce(
          (sum, u, k) => sum + force(k) * Math.max(0, sign * u[axis]),
          0,
        );
        return f >= 1 ? [`${name} ${newtons(f)}`] : [];
      });
      out.push(`Pushes: ${pushes.join(", ")}`);
      if (s) {
        const mouth = orient(
          { rot: p.rot, pitch: p.pitch ?? 0, roll: p.roll ?? 0 },
          [0, d.h / 2, 0],
        );
        const r = new THREE.Vector3(...p.pos)
          .add(new THREE.Vector3(...mouth))
          .sub(new THREE.Vector3(...s.com));
        const each = dirs.map((u, k) =>
          r
            .clone()
            .cross(new THREE.Vector3(...u))
            .multiplyScalar(force(k))
            .toArray(),
        );
        out.push(
          about(
            [0, 1, 2].map((a) =>
              Math.max(
                ...[1, -1].map((sign) =>
                  each.reduce((t, x) => t + Math.max(0, sign * x[a]), 0),
                ),
              ),
            ) as Vec3,
          ),
        );
      }
    }
    if (d.wheel)
      out.push(
        about(
          wheelsOf(
            [{ def: p.part }],
            () => true,
            new Map(p.mod ? [[0, p.mod]] : []),
          ).wheel,
        ),
      );
    if (d.fin) {
      const on = p.mod?.flap;
      const [pitch, roll, yaw] = d.fin.axes ?? [1, 1, 1];
      const ways = [
        (on?.pitch ?? pitch > 0) && "pitch",
        (on?.yaw ?? yaw > 0) && "yaw",
        (on?.roll ?? roll > 0) && "roll",
      ].filter(Boolean);
      out.push(ways.length ? `Steers: ${ways.join(", ")}` : "No steering");
    }
    return out;
  }
}
