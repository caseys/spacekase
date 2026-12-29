import * as THREE from "three/webgpu";
import { mirrorsCrew } from "./crewMirror";
import type { PartDef, Tire } from "../vessel/catalog";
import { setPoser, setWheel } from "./models";

/**
 * The big retractable legs (shape bogie, twin and twinnose): a light-grey leg with a chrome piston, black well doors,
 * folding with G. Drawn in the leg's own frame: x along the axles, y up into the hull (the skin at 0), z forward;
 * the pivot is B above the skin, and the axle as deep below it as the tire's hub says. On a round belly the whole leg hangs
 * upright from the pivot (the tire's `knee`).
 */
type Mats = Record<"dark" | "metal" | "accent", THREE.Material>;

let LOOK: { grey: THREE.Material; chrome: THREE.Material } | null = null;
const look = () =>
  (LOOK ??= {
    grey: mirrorsCrew(
      new THREE.MeshStandardMaterial({
        color: 0xd9dadc,
        roughness: 0.4,
        metalness: 0.35,
      }),
    ),
    chrome: mirrorsCrew(
      new THREE.MeshStandardMaterial({
        color: 0xe8ecf2,
        roughness: 0.12,
        metalness: 1,
      }),
    ),
  });

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const ease = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

function put(
  to: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
) {
  const o = new THREE.Mesh(geo, mat);
  o.castShadow = o.receiveShadow = true;
  to.add(o);
  return o;
}
/** A round bar from a to b. */
function rod(
  to: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  r: number,
  mat: THREE.Material,
) {
  const d = b.clone().sub(a);
  const o = put(to, new THREE.CylinderGeometry(r, r, d.length(), 12), mat);
  o.position.copy(a).addScaledVector(d, 0.5);
  o.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
}
const at = (geo: THREE.BufferGeometry, x: number, y: number, z: number) =>
  geo.translate(x, y, z);
/** A tyre on a bolted hub, its axle along x, in a group of its own (that is what spins). */
function wheel(to: THREE.Object3D, R: number, w: number, m: Mats) {
  const spin = new THREE.Group();
  to.add(spin);
  const ri = R * 0.6;
  const side = [] as THREE.Vector2[];
  for (let i = 0; i <= 16; i++) {
    const a = -Math.PI / 2 + (i / 16) * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    side.push(
      new THREE.Vector2(
        ri + (R - ri) * (0.55 + 0.45 * Math.sqrt(Math.abs(c))),
        (w / 2) * Math.sign(s) * Math.abs(s) ** 0.4,
      ),
    );
  }
  const lie = (g: THREE.BufferGeometry) => g.rotateZ(Math.PI / 2);
  put(
    spin,
    lie(
      new THREE.LatheGeometry(
        [new THREE.Vector2(ri, -w / 2), ...side, new THREE.Vector2(ri, w / 2)],
        40,
      ),
    ),
    m.dark,
  );
  put(spin, lie(new THREE.CylinderGeometry(ri, ri, w * 0.92, 32)), m.metal);
  put(
    spin,
    lie(new THREE.CylinderGeometry(ri * 0.42, ri * 0.42, w * 0.98, 20)),
    look().chrome,
  );
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    put(
      spin,
      at(
        lie(new THREE.CylinderGeometry(ri * 0.06, ri * 0.06, w, 8)),
        0,
        Math.cos(a) * ri * 0.62,
        Math.sin(a) * ri * 0.62,
      ),
      m.dark,
    );
  }
  return spin;
}
/** A black door flush with the skin, w across (x), l long (z), hinged along its edge at x = hinge; it opens to the side `way`. */
function door(
  to: THREE.Object3D,
  hinge: number,
  w: number,
  l: number,
  z: number,
  way: 1 | -1,
  m: Mats,
) {
  const o = new THREE.Group();
  o.position.set(hinge, 0, z);
  to.add(o);
  const mesh = put(
    o,
    at(new THREE.BoxGeometry(w, 0.04, l), (way * w) / 2, -0.02, 0),
    m.dark,
  );
  // opens: the free edge swings down
  return Object.assign(
    (a: number) => {
      o.rotation.z = -way * a;
    },
    { mesh },
  );
}
/** How round a belly the well doors are bent to, m: most hulls are round, and flat doors would stand off one. */
const BELLY_R = 2.4;
/** Two doors that close round the leg once it is down, each with a strip that closes the leg's slot only when it is up. */
function wellDoors(
  root: THREE.Object3D,
  slot: number,
  outer: number,
  l: number,
  z: number,
  m: Mats,
) {
  const moves = [-1, 1].map((s) => {
    const way = -s as 1 | -1;
    const main = new THREE.Group();
    main.position.set(s * outer, (outer * outer) / (2 * BELLY_R), z);
    root.add(main);
    const w = outer - slot;
    put(
      main,
      at(new THREE.BoxGeometry(w, 0.04, l), (way * w) / 2, -0.02, 0),
      m.dark,
    );
    const strip = door(main, way * w, slot - 0.01, l, 0, way, m);
    const lie = Math.atan((outer + slot) / (2 * BELLY_R)); // closed, along the belly
    return (open: number) => {
      // all the way open while the leg goes through; the strips fold back onto them (inside) once it is on its way down
      main.rotation.z = -way * (lie + Math.sin(Math.PI * open) * 1.45);
      strip(-ease(clamp01(open / 0.2)) * Math.PI - outer / (2 * BELLY_R));
    };
  });
  return (open: number) => moves.forEach((f) => f(open));
}

interface Gear extends Leg {
  spins: THREE.Object3D[];
  pose: (open: number) => void;
  /** Turns it to suit where the part is (this group), and the mesh whose drawing calls for that. */
  side?: { to: (part: THREE.Object3D) => void; probe: THREE.Object3D };
}
interface Leg {
  root: THREE.Group;
  lean: THREE.Group;
  leg: THREE.Group;
  turn: THREE.Group;
  rise: THREE.Group;
  L: number;
  B: number;
}
/** The leg: a trunnion at the pivot along `axle` (the way it folds about), the grey cylinder, the chrome piston in it. */
function legOf(
  t: Tire,
  d: PartDef,
  B: number,
  upper: number,
  r: number,
  fold: "x" | "z",
): Leg {
  const { grey, chrome } = look();
  const root = new THREE.Group();
  const lean = new THREE.Group();
  const leg = new THREE.Group();
  lean.position.y = B;
  root.add(lean);
  lean.add(leg);
  const L = B + t.hub[0] + d.srfR;
  const trunnion = fold === "x" ? 0.42 * (r / 0.15) : 0.3;
  rod(
    leg,
    fold === "x" ? V(-trunnion, 0, 0) : V(0, 0, -trunnion),
    fold === "x" ? V(trunnion, 0, 0) : V(0, 0, trunnion),
    r * 0.8,
    grey,
  );
  rod(leg, V(0, 0.04, 0), V(0, -upper, 0), r, grey);
  put(
    leg,
    at(new THREE.CylinderGeometry(r * 1.2, r * 1.2, 0.1, 24), 0, -upper, 0),
    grey,
  );
  const turn = new THREE.Group();
  const rise = new THREE.Group();
  leg.add(turn);
  turn.add(rise);
  // A wheel rolls along the part's Z unturned and is turned to the ship's way (models.ts, wheels.ts); this leg's forward is the part's Y.
  rise.rotation.y = -Math.PI / 2;
  // the piston reaches up into the cylinder far enough to be pressed all the way in
  rod(
    rise,
    V(0, -upper + t.travel + 0.1, 0),
    V(0, -L + 0.05, 0),
    r * 0.66,
    chrome,
  );
  return { root, lean, leg, turn, rise, L, B };
}
/** A scissor link from the cylinder to the piston, on the side `z`. */
function link(
  to: THREE.Object3D,
  y0: number,
  y1: number,
  z: number,
  r: number,
) {
  const { grey } = look();
  const mid = V(0, (y0 + y1) / 2, z * 2.4);
  rod(to, V(0, y0, z), mid, r, grey);
  rod(to, mid, V(0, y1, z * 0.8), r, grey);
}

/** Heavy main: a four-wheel bogie on one leg, braced; it swings forward into a long well. */
function bogie(t: Tire, d: PartDef, m: Mats): Gear {
  const { grey, chrome } = look();
  const g = legOf(t, d, 0.75, 1.25, 0.15, "x");
  const { leg, rise, L } = g;
  link(leg, -1.05, -1.66, 0.17, 0.035);
  const bog = new THREE.Group();
  bog.position.y = -L;
  rise.add(bog);
  put(bog, new THREE.BoxGeometry(0.17, 0.2, 1.5), grey);
  rod(bog, V(-0.16, 0, 0), V(0.16, 0, 0), 0.11, m.metal);
  rod(bog, V(0, 0.1, -0.55), V(0, 0.55, -0.2), 0.04, chrome);
  const spins: THREE.Object3D[] = [];
  for (const z of [-0.65, 0.65]) {
    rod(bog, V(-0.5, 0, z), V(0.5, 0, z), 0.07, m.metal);
    for (const x of [-1, 1]) {
      const s = wheel(bog, t.radius, t.width, m);
      s.position.set(x * (0.18 + t.width / 2), 0, z);
      spins.push(s);
    }
  }
  // the drag brace forward, with its knee, and the side brace
  const knee = V(0, -0.3, 0.95);
  rod(leg, V(0, -0.85, 0.14), knee, 0.06, grey);
  rod(leg, knee, V(0, 0.15, 1.5), 0.06, grey);
  put(leg, at(new THREE.SphereGeometry(0.09, 12, 8), 0, -0.3, 0.95), m.metal);
  rod(leg, V(-0.1, -0.8, 0), V(-0.95, 0.05, 0), 0.055, grey);
  // the ram pulls from the airframe, behind the pivot, on a lug at the back of the leg
  const ram = put(
    g.root,
    new THREE.CylinderGeometry(0.05, 0.05, 1, 12),
    chrome,
  );
  const lug = V(0, -0.3, -0.16);
  const seat = V(0, g.B + 0.3, -1.1);
  const doors = wellDoors(g.root, 0.3, 0.8, 3.6, 0.95, m);
  return {
    ...g,
    spins,
    pose: (open: number) => {
      const f = 1 - open;
      leg.rotation.x = (-Math.PI / 2) * f;
      bog.rotation.x = (Math.PI / 2) * f; // the bogie lies flat in the well
      doors(open);
      leg.updateMatrix();
      g.lean.updateMatrix();
      const end = lug
        .clone()
        .applyMatrix4(leg.matrix)
        .applyMatrix4(g.lean.matrix);
      const d = end.clone().sub(seat);
      ram.position.copy(seat).addScaledVector(d, 0.5);
      ram.scale.set(1, d.length(), 1);
      ram.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
    },
  };
}
/** Medium main: two wheels side by side; it folds inboard (to -x) and lies flat, a door on the leg closing its slot. */
function twin(t: Tire, d: PartDef, m: Mats): Gear {
  const { grey } = look();
  const g = legOf(t, d, 0.45, 0.85, 0.1, "z");
  const { leg, rise, L } = g;
  link(leg, -0.7, -1.2, 0.11, 0.025);
  rod(rise, V(-0.36, -L, 0), V(0.36, -L, 0), 0.05, m.metal);
  const spins = [-1, 1].map((x) => {
    const s = wheel(rise, t.radius, t.width, m);
    s.position.set(x * (0.09 + t.width / 2), -L, 0);
    return s;
  });
  put(leg, at(new THREE.BoxGeometry(0.035, 0.95, 0.62), 0.45, -0.6, 0), m.dark);
  rod(leg, V(0, -0.55, 0), V(-0.75, 0.02, 0), 0.045, grey);
  rod(leg, V(0, -0.55, -0.08), V(0, 0.05, -0.7), 0.04, grey);
  const well = door(g.root, -1.8, 0.72, 1.1, 0, 1, m);
  return {
    ...g,
    spins,
    /** Inboard is toward the craft's middle, across X, where a pair mirrors (the left and right of a plane): turned half round the leg if this one's -x (the part's +Z) is outboard. */
    side: {
      to: (part: THREE.Object3D) => {
        const z = V(0, 0, 1).applyQuaternion(part.quaternion);
        const out = z.x * part.position.x > 0;
        g.root.rotation.y = out ? Math.PI : 0;
        rise.rotation.y = out ? Math.PI / 2 : -Math.PI / 2; // still rolling the ship's way
      },
      probe: well.mesh, // alone in its group, so never merged away
    },
    pose: (open: number) => {
      leg.rotation.z = (-Math.PI / 2) * (1 - open);
      well(ease(open) * (Math.PI / 2));
    },
  };
}
/** Heavy nose: two steering wheels on one axle under a steering collar; it swings back. */
function twinnose(t: Tire, d: PartDef, m: Mats): Gear {
  const { grey } = look();
  const g = legOf(t, d, 0.55, 1.4, 0.11, "x");
  const { leg, rise, L } = g;
  put(
    leg,
    at(new THREE.CylinderGeometry(0.17, 0.17, 0.2, 20), 0, -0.5, 0),
    m.metal,
  );
  link(rise, -1.2, -1.85, -0.12, 0.03);
  rod(rise, V(-0.38, -L, 0), V(0.38, -L, 0), 0.055, m.metal);
  put(
    rise,
    new THREE.BoxGeometry(0.3, 0.06, 0.1).translate(0, -L + 0.35, 0.12),
    m.accent,
  );
  const spins = [-1, 1].map((x) => {
    const s = wheel(rise, t.radius, t.width, m);
    s.position.set(x * (0.11 + t.width / 2), -L, 0);
    return s;
  });
  rod(leg, V(0, -1.0, -0.1), V(0, -0.4, -0.9), 0.05, grey);
  rod(leg, V(0, -0.4, -0.9), V(0, 0.1, -1.6), 0.05, grey);
  const doors = wellDoors(g.root, 0.14, 0.46, 2.5, -0.95, m);
  return {
    ...g,
    spins,
    pose: (open: number) => {
      leg.rotation.x = (Math.PI / 2) * (1 - open);
      doors(open);
    },
  };
}
const GEAR = { bogie, twin, twinnose };

/** A big leg, if the part has one of these shapes. */
export function buildBigGear(g: THREE.Group, d: PartDef, t: Tire, m: Mats) {
  const make = GEAR[d.shape as keyof typeof GEAR];
  if (!make) return false;
  const gear: Gear = make(t, d, m);
  // Its frame stood in the part's: y up the suspension (the part's -X, its tire's up), z forward (the part's Y, along the hull), x the part's -Z.
  const mount = new THREE.Group();
  mount.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(V(0, 0, -1), V(-1, 0, 0), V(0, 1, 0)),
  );
  mount.position.set(-d.srfR, t.hub[1], 0);
  mount.add(gear.root);
  g.add(mount);
  const up = V(-1, 0, 0); // the part's axes
  let open = 0;
  const pose = () => {
    const to = up
      .clone()
      .applyQuaternion(mount.quaternion.clone().invert())
      .applyQuaternion(gear.root.quaternion.clone().invert());
    gear.lean.quaternion
      .setFromUnitVectors(V(0, 1, 0), to)
      .slerp(new THREE.Quaternion(), 1 - open); // folded, it lies in its well
    gear.pose(open);
  };
  setWheel(g, {
    turn: gear.turn,
    rise: gear.rise,
    spin: gear.spins,
    lean: ([x, y, z]) => {
      if (up.x === x && up.y === y && up.z === z) return;
      up.set(x, y, z);
      pose();
    },
  });
  setPoser(g, {
    deploy: (at) => {
      open = at;
      pose();
    },
  });
  pose();
  // Which way is inboard is known only once the part is placed: looked at as it is drawn (it takes from the next frame).
  const side = gear.side;
  if (side) {
    let was = gear.root.rotation.y;
    side.probe.onBeforeRender = () => {
      side.to(g);
      if (gear.root.rotation.y === was) return;
      was = gear.root.rotation.y;
      pose();
    };
  }
  return true;
}
