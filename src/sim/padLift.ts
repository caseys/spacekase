import type { Box } from "./surroundings";
import type { Vec3 } from "./vec";

type Span = [number, number];
/**
 * A tower's lift for whoever is outside on foot (eva.ts), in the gear's frame (surroundings.ts). It goes to whoever walks up
 * to its way in at the bottom or its way out at the top, and opens there; whoever steps in is taken to the other end. Only at
 * the pad of a ship about to go does a player in VR work it by hand instead (render/vrWalk.ts).
 */
export interface LiftShaft {
  /** Its floor at the bottom and at the top. */
  y0: number;
  y1: number;
  /** The car's floor. */
  x: Span;
  z: Span;
  /** Its walls, from its floor up. */
  car: Box[];
  /** The car's side toward the way in at the bottom and the way out at the top, up from its floor: gone while open there. */
  doors: [Box | null, Box | null];
  /** Across those ways into the shaft, as they stand: there unless the car is there and open. */
  shut: [Box, Box];
  /** Where one stands to call it, at the bottom and at the top. */
  calls: [{ x: number; z: number }, { x: number; z: number }];
}
const V = 8; // m/s, which only a long way gets it to
const A = 1.4; // m/s²
const SOFT = 0.8; // m/s: about where it begins to ease off its braking
const DOOR_T = 1.1; // s for its doors to open or shut
const CALL = 3; // m from where it is called
const WAIT = 0.5; // s from stepping in to its doors shutting
const STAY = 5; // s it stands open for whoever is there, before it goes to one who calls it from the other end

const lifted = (b: Box, y: number): Box => ({
  ...b,
  y: [b.y[0] + y, b.y[1] + y],
});
/** The car's floor and walls, and what shuts the shaft, with the car so far up and open (or not) where it is. */
export function liftBoxes(L: LiftShaft, at: number, open: boolean) {
  const y = L.y0 + at * (L.y1 - L.y0);
  const here = (k: 0 | 1) => open && at === k;
  const walls = L.car.map((b) => lifted(b, y));
  ([0, 1] as const).forEach((k) => {
    const d = L.doors[k];
    if (d && !here(k)) walls.push(lifted(d, y));
    if (!here(k)) walls.push(L.shut[k]);
  });
  const floors: Box[] = [
    { x: L.x, y: [y - 0.12, y], z: L.z, px: 0, pz: 0, yaw: 0, arm: false },
  ];
  return { walls, floors };
}

/** How fast a lift goes (m/s) dt s after it went v, with so far left (m): it draws away gently, and comes in softly. */
export const liftSpeed = (v: number, left: number, dt: number) =>
  Math.max(
    0.15,
    Math.min(
      V,
      v + A * Math.min(1, 0.3 + v) * dt,
      Math.sqrt(SOFT * SOFT + 2 * A * left) - SOFT, // (never braking harder than A, and less and less at the end)
    ),
  );

export class PadLift {
  /** 0 at the bottom .. 1 at the top, and how far its doors are open. */
  at = 1;
  door = 0;
  /** How much of its way it goes each second, + up. */
  rate = 0;
  private to = 1;
  private v = 0;
  /** Its rider has stepped out since it last came: whoever steps in now is taken. */
  private armed = true;
  private inT = 0;
  /** How long it has stood open. */
  private openT = 0;
  /** It has only just been made (a world loaded, another pad): whoever is in its shaft is where it is. */
  private fresh = true;
  walls: Box[] = [];
  floors: Box[] = [];

  get moving() {
    return this.v > 0 || this.at !== this.to;
  }
  /** feet: where those on foot stand, in the gear's frame. What the car rose, and who is in it. */
  step(dt: number, L: LiftShaft, people: { feet: Vec3 }[]) {
    const y = L.y0 + this.at * (L.y1 - L.y0);
    const inCar = ([x, fy, z]: Vec3, by: number) =>
      Math.abs(fy - y) < 0.6 &&
      x > L.x[0] + by &&
      x < L.x[1] - by &&
      z > L.z[0] + by &&
      z < L.z[1] - by;
    const aboard = people.map((q) => inCar(q.feet, -0.1));
    const anyIn = aboard.includes(true);
    const was = this.at;
    const rider = people.some((q) => inCar(q.feet, 0.3));
    if (!this.moving) {
      const end = this.at as 0 | 1;
      if (!anyIn) this.armed = true;
      if (rider && this.armed && this.door >= 1) {
        this.inT += dt;
        if (this.inT > WAIT) {
          this.to = 1 - end;
          this.armed = false;
        }
      } else this.inT = 0;
      this.openT = this.door >= 1 ? this.openT + dt : 0;
      const waits = (k: 0 | 1) =>
        people.some(
          ({ feet: [x, fy, z] }) =>
            Math.abs(fy - (k ? L.y1 : L.y0)) < 1.2 &&
            Math.hypot(x - L.calls[k].x, z - L.calls[k].z) < CALL,
        );
      const other = (1 - end) as 0 | 1;
      if (
        !anyIn &&
        this.openT > 0 &&
        waits(other) &&
        (this.openT > STAY || !waits(end))
      )
        this.to = other;
    } else this.openT = 0;
    const long = Math.max(0.1, L.y1 - L.y0);
    const left = Math.abs(this.to - this.at) * long;
    if (left > 0) {
      if (this.door > 0) this.door = Math.max(0, this.door - dt / DOOR_T);
      else {
        this.v = liftSpeed(this.v, left, dt);
        const d = this.v * dt;
        if (d < left) this.at += (Math.sign(this.to - this.at) * d) / long;
        else {
          this.at = this.to;
          this.v = 0;
        }
      }
    } else this.door = Math.min(1, this.door + dt / DOOR_T);
    ({ walls: this.walls, floors: this.floors } = liftBoxes(
      L,
      this.at,
      !this.moving && this.door >= 0.8,
    ));
    this.rate = dt > 0 ? (this.at - was) / dt : 0;
    return { dy: (this.at - was) * long, aboard };
  }
  /** Someone saved in the car or the shaft (or by its rails): it is where they are, open if that is an end, else it takes them on to the nearer one. Which of them that is (-1: nobody); they are to stand in its middle. */
  find(L: LiftShaft, people: { feet: Vec3 }[]): number {
    if (!this.fresh) return -1;
    this.fresh = false;
    const long = Math.max(0.1, L.y1 - L.y0);
    const by = 0.45;
    const i = people.findIndex(
      ({ feet: [x, y, z] }) =>
        x > L.x[0] - by &&
        x < L.x[1] + by &&
        z > L.z[0] - by &&
        z < L.z[1] + by &&
        y > L.y0 - 0.4 &&
        y < L.y1 + 0.4,
    );
    if (i < 0) return i;
    this.at = Math.max(0, Math.min(1, (people[i].feet[1] - L.y0) / long));
    if (this.at < 0.03 || this.at > 0.97) this.at = Math.round(this.at);
    this.to = Math.round(this.at);
    this.door = this.at === this.to ? 1 : 0;
    this.armed = false;
    return i;
  }
}
