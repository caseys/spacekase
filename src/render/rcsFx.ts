import * as THREE from "three/webgpu";
import type { Firing } from "./gasHaze";
import type { Fire, Flames } from "./flames";
import type { Followers } from "./followers";
import { partDef } from "../vessel/catalog";
import { orient, type CPart } from "../vessel/craft";
import type { Flame } from "../vessel/flames";
import { drive, type Glower } from "./glow";
import { jetShare } from "../modules/tuning";
import type { ModuleStates } from "../modules/types";

/** The part it is on, which a joint may move. */
interface Along {
  on: Followers;
  part: number;
}
interface Jet {
  /** Its mouth. */ at: THREE.Vector3;
  /** Which way the gas goes. */ out: THREE.Vector3;
  /** Which way it turns the ship, if it does. */ turns: THREE.Vector3;
  on: () => boolean;
  fire: Fire;
  /** The part it is on (its index), for the glow that follows its thrusters. */
  part?: number;
  /** Which of its part's nozzles it is, where it has a limit of its own. */
  nozzle?: number;
  /** How much of a burst it owes, 0..1, and until when it is open (s). */
  owed: number;
  until: number;
}
/** s a burst lasts. A valve is open or shut: a gentle turn is a burst now and then, not a faint flame nobody sees. */
const BURST = 0.12;
/** What the sim calls a turn of 1 is far more than a ship of some size gets from its thrusters: from here on they stay open. */
const HARD_TURN = 0.2;
/** A turn gentler than this is only the ship being held still. */
const HELD = 0.015;
const DOWN = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3();
const jetOf = (
  fires: Flames,
  flames: Flame[],
  at: THREE.Vector3,
  out: THREE.Vector3,
) =>
  fires.put(flames, at, new THREE.Quaternion().setFromUnitVectors(DOWN, out));
/** A capsule's own quads are the ones that are a part too. */
const quadFlames = () => partDef("rcs.quad").rcs!.flames ?? [];

/**
 * The jets of RCS thrusters, in the vessel's stack frame (+Y nose, +Z belly): a flame at each nozzle. Which
 * ones fire follows from the sim's firing state: those that push or turn the ship the way it is asked to go.
 */
export class RcsFx {
  private readonly jets: Jet[] = [];
  /** Parts whose glow follows how hard their thrusters fire, by part index. */
  private readonly glowing = new Map<number, Glower>();
  private readonly level = new Map<number, number>();
  private last = 0;
  /** Those firing now, for the gas they leave behind (render/gasHaze.ts). */
  readonly firing: Firing[] = [];

  /** One nozzle: its mouth at p, its gas going along out. middle: how far up the ship's middle is. */
  private add(
    p: THREE.Vector3,
    out: THREE.Vector3,
    middle: number,
    on: () => boolean,
    fire: Fire,
    along?: Along,
    nozzle?: number,
  ) {
    const jet: Jet = {
      nozzle,
      at: p,
      out,
      turns: new THREE.Vector3(),
      on,
      fire,
      part: along?.part,
      owed: 1,
      until: 0,
    };
    const aim = () => {
      const arm = jet.turns.set(p.x, p.y - middle, p.z);
      arm.cross(out).negate();
      if (arm.length() < 0.15) arm.set(0, 0, 0);
      arm.normalize();
    };
    aim();
    this.jets.push(jet);
    if (!along) return;
    along.on.point(along.part, p);
    along.on.way(along.part, out);
    along.on.place(along.part, fire.place);
    along.on.then(along.part, aim);
  }
  /** A nozzle that is on no part: a jetpack's. */
  addNozzle(
    mouth: THREE.Vector3,
    out: THREE.Vector3,
    fires: Flames,
    flames: Flame[],
  ) {
    this.add(mouth, out, 0, () => true, jetOf(fires, flames, mouth, out));
  }
  /** The thrusters of a part. */
  addPart(
    p: CPart,
    middle: number,
    fires: Flames,
    on: () => boolean,
    along: Along,
    /** Its glow, if something of it follows how hard the thrusters fire. */ gl?: Glower | null,
  ) {
    if (gl?.drives.has("rcs")) this.glowing.set(along.part, gl);
    const d = partDef(p.def);
    const { dirs, at, flames } = d.rcs!;
    dirs.forEach((u, i) => {
      const out = new THREE.Vector3(...orient(p, u)).negate().normalize();
      const own = at?.[i] ?? [0.02, d.h / 2, 0];
      const mouth = new THREE.Vector3(...orient(p, own)).add(
        _v.set(p.pos[0], p.pos[1], p.pos[2]),
      );
      if (!at) mouth.addScaledVector(out, 0.13);
      this.add(
        mouth,
        out,
        middle,
        on,
        jetOf(fires, flames ?? [], mouth, out),
        along,
        i,
      );
    });
  }
  /**
   * A quad on a capsule's side, turned as its housing is (+X out of the hull): up, down and both ways round. It leans with the
   * wall, and so do its jets: one going straight down would go into the cone, which widens below it.
   */
  addQuad(
    p: THREE.Vector3,
    turn: THREE.Quaternion,
    middle: number,
    fires: Flames,
    on: () => boolean,
    along: Along,
  ) {
    for (const [y, z] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const out = new THREE.Vector3(0, y, z).applyQuaternion(turn);
      // (the nozzles stand a little off the plate: partmesh.ts rcsQuad)
      const mouth = new THREE.Vector3(0.02, 0.13 * y, 0.13 * z)
        .applyQuaternion(turn)
        .add(p);
      this.add(
        mouth,
        out,
        middle,
        on,
        jetOf(fires, quadFlames(), mouth, out),
        along,
      );
    }
  }

  /** fire: the turns asked for about X, Y and Z, and the pushes along them, -1..1, from the sim (null: no RCS / off). */
  update(fire: readonly number[] | null, mods?: Record<number, ModuleStates>) {
    this.level.clear();
    this.firing.length = 0;
    this.fires(fire, mods);
    for (const [part, gl] of this.glowing)
      drive(gl, "rcs", this.level.get(part) ?? 0);
  }
  private fires(
    fire: readonly number[] | null,
    mods?: Record<number, ModuleStates>,
  ) {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - this.last);
    this.last = now;
    if (!fire) return;
    const [pi, ro, ya, x, y, z] = fire;
    const turn = Math.hypot(pi, ro, ya);
    const push = Math.hypot(x, y, z);
    const turns = turn > HELD;
    if (!turns) for (const j of this.jets) j.owed = Math.min(1, j.owed + dt);
    if (!turns && push < 0.05) return;
    for (const j of this.jets) {
      // Those that are well on the way of it; the others stay shut.
      const round = j.turns.x * pi + j.turns.y * ro + j.turns.z * ya;
      const along = -(j.out.x * x + j.out.y * y + j.out.z * z);
      const pushes = along > 0.5 * push ? along : 0;
      const open =
        turns && round > 0.5 * turn ? Math.min(1, round / HARD_TURN) : 0;
      if (open > 0) {
        // (the first burst comes at once)
        j.owed = Math.min(1, j.owed + (open * dt) / BURST);
        if (j.owed >= 1 && now >= j.until) {
          j.owed = 0;
          j.until = now + BURST;
        }
      }
      const let_ =
        j.nozzle === undefined ? 1 : jetShare(mods?.[j.part!], j.nozzle);
      const k = let_ * Math.max(pushes, open > 0 && now < j.until ? 1 : 0);
      if (k < 0.05 || !j.on()) continue;
      j.fire.on = true;
      j.fire.throttle = Math.min(1, k);
      this.firing.push({ at: j.at, out: j.out, k: j.fire.throttle });
      if (j.part !== undefined)
        this.level.set(
          j.part,
          Math.max(this.level.get(j.part) ?? 0, Math.min(1, k)),
        );
    }
  }
}
