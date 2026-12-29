import { STUMP } from "../world/padHurt";
import { breakOff } from "./padWreck";
import { freeObjects } from "./free";
import { glossy } from "./shine";
import * as THREE from "three/webgpu";
import {
  attribute,
  exp,
  float,
  length,
  mix,
  smoothstep,
  uniform,
  uv,
} from "three/tsl";
import { fxMaterial, toFx } from "./fx";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PadState } from "../sim/protocol";
import {
  ARM_W,
  CAR,
  CLAMP_OUT,
  DOOR,
  ROOM_H,
  armSize,
  bridgeOf,
  crewRoute,
  heavyFrame,
  hullAt,
  landing,
  poleAt,
  type TowerPlan,
} from "../sim/tower";
import { HILL } from "../terrain/hill";
import { RING } from "../terrain/ring";
import { PAD_KINDS, TRENCH_HALF, type PadKind } from "../terrain/ground";
import { Q } from "../quality";
import { Kit, LIGHT, coarsely, solid } from "./buildings";
import {
  apart,
  castAsOne,
  counted,
  drawAsOne,
  isJoined,
  keptAsOne,
} from "./merge";
import { heavyTower, type Tower } from "./launchTowers";
import { getAccent, onAccent } from "./partmesh";

/**
 * Launch gear sized to the vehicle: one slim lattice service mast a little taller than the
 * vehicle, two swing arms (one for the crew, round to the hatch; one with the fuel lines), and a launch
 * table with four hold-down clamps that grip the rim of its hull. Laid out by sim/tower.ts. Built Y-up with the vehicle on the Y axis from y = 0 (the deck) and the mast on −Z; the pad
 * turns it to its own frame, the hangar shows it as is.
 */
/** A square beam of thickness t from a to b. */
export function beam(a: THREE.Vector3, b: THREE.Vector3, t: number) {
  const d = b.clone().sub(a);
  const g = new THREE.BoxGeometry(t, d.length(), t);
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      d.normalize(),
    ),
  );
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

/** An additive glow sprite (lamp glare) of colour c; returns it with its intensity uniform. */
export function glare(c: number, size: number, uI = uniform(0)) {
  const m = fxMaterial(new THREE.SpriteNodeMaterial(), "add");
  const r = length(uv().sub(0.5)).mul(2);
  m.colorNode = uniform(new THREE.Color(c)).mul(uI);
  m.opacityNode = exp(r.mul(r).mul(-40))
    .add(exp(r.mul(r).mul(-6)).mul(0.25))
    .mul(smoothstep(1, 0.8, r));
  const sp = new THREE.Sprite(m);
  sp.scale.setScalar(size);
  toFx(sp);
  return { sp, uI };
}

/** A faint additive light cone of length L along +Z from the origin (a lamp's beam in the night air). */
function beamCone(L: number, spread: number) {
  const uI = uniform(0);
  const g = new THREE.CylinderGeometry(
    0.35,
    L * Math.tan(spread),
    L,
    20,
    1,
    true,
  );
  g.translate(0, -L / 2, 0); // top (the lamp) at the origin, opening along −Y
  g.rotateX(Math.PI / 2); // −Y → +Z
  const m = fxMaterial(
    new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
    "add",
  );
  const v = uv().y; // 1 at the lamp, 0 at the far end
  m.colorNode = uniform(new THREE.Color(0xfff1d6)).mul(uI);
  m.opacityNode = v.mul(v).mul(float(0.05));
  const mesh = new THREE.Mesh(g, m);
  toFx(mesh);
  return { mesh, uI };
}

/** The tower steel: the livery accent, a little darker, but never so dark that the lattice is one black shape. */
const tint = (hex: string) => {
  const c = new THREE.Color(hex).multiplyScalar(0.7);
  const short = 0.1 - (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
  return c.addScalar(Math.max(0, short)).getHex();
};
const LIVERY = uniform(new THREE.Color(tint(getAccent())));
const PADS = new Set<PadGear>();
onAccent(() => {
  LIVERY.value.setHex(tint(getAccent()));
  for (const p of PADS) p.steel.color.setHex(tint(getAccent()));
});
/** Paint kept in the points of a shape: its color, and how rough, how much metal, and whether it is the livery's. */
function coat() {
  const m = new THREE.MeshStandardNodeMaterial();
  const f = attribute("coat", "vec3") as any;
  m.colorNode = mix(attribute("paint", "vec3") as any, LIVERY as any, f.z);
  m.roughnessNode = f.x;
  m.metalnessNode = f.y;
  return m;
}
/** What mirrors the sky, and what doesn't. */
let coats: { shiny: THREE.Material; matt: THREE.Material } | undefined;
function coatFor(m: THREE.MeshStandardMaterial) {
  if (!coats) {
    const shiny = coat();
    glossy(shiny as unknown as THREE.MeshStandardMaterial, 0.28, 0.45);
    coats = { shiny, matt: coat() };
  }
  return m.envMap ? coats.shiny : coats.matt;
}
/**
 * In each group of it, all that lies side by side in plain paints as one shape, or two: each paint cost a draw for each
 * thing that moves. Left alone: what has a name (it moves by itself), and what `not` says.
 */
function inOneCoat(
  root: THREE.Object3D,
  livery: THREE.Material,
  not: (m: THREE.Material) => boolean,
) {
  const groups: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.children.length) groups.push(o);
  });
  for (const g of groups) {
    const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
    for (const o of [...g.children]) {
      if (!(o instanceof THREE.Mesh) || o.name || o.children.length) continue;
      const m = o.material as THREE.MeshStandardMaterial;
      if (!m.isMeshStandardMaterial || m.side || not(m)) continue;
      const s = counted(o.geometry as THREE.BufferGeometry);
      for (const k of Object.keys(s.attributes))
        if (k !== "position" && k !== "normal") s.deleteAttribute(k);
      o.updateMatrix();
      s.applyMatrix4(o.matrix);
      const n = s.attributes.position.count;
      const { r, g: gr, b } = m.color;
      for (const [k, v] of [
        ["paint", [r, gr, b]],
        ["coat", [m.roughness, m.metalness, +(m === livery)]],
      ] as const)
        s.setAttribute(
          k,
          new THREE.BufferAttribute(
            new Float32Array(n * 3).map((_, i) => v[i % 3]),
            3,
          ),
        );
      const c = coatFor(m);
      by.set(c, [...(by.get(c) ?? []), s]);
      g.remove(o);
    }
    for (const [c, all] of by) {
      g.add(new THREE.Mesh(mergeGeometries(all), c));
      for (const s of all) s.dispose();
    }
  }
}

/** Frames the gear has to stand still before it is drawn as one. */
const STILL = 30;
/** All that is seen of a group as one mesh that doesn't move. */
function asOne(of: THREE.Group): THREE.Group {
  of.updateMatrixWorld(true);
  const all: THREE.BufferGeometry[] = [];
  of.traverseVisible((o) => {
    if (o instanceof THREE.Mesh)
      all.push(
        (o.geometry as THREE.BufferGeometry).applyMatrix4(o.matrixWorld),
      );
  });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries(all), solid));
  for (const a of all) a.dispose();
  return g;
}
export class PadGear {
  readonly group = new THREE.Group();
  private mast: THREE.Mesh | null = null;
  private arms: THREE.Group[] = [];
  /** The end of the crew arm that slides out, and the lip that bridges the gap to the hatch. */
  private slide: {
    o: THREE.Object3D;
    by: THREE.Vector3;
    /** It draws in like a telescope instead. */ folds?: THREE.Object3D;
  }[] = [];
  private clamps: {
    arm: THREE.Group;
    foot: THREE.Vector2;
    grip: THREE.Vector2;
    hinge: THREE.Vector2;
    ram: THREE.Object3D;
    rod: THREE.Object3D;
  }[] = [];
  /** The lift: the car, the two leaves of its back door, and the cables it hangs on. */
  private car: {
    o: THREE.Group;
    leaves: THREE.Mesh[];
    cables: THREE.Mesh;
  } | null = null;
  private bridge: THREE.Group | null = null;
  /** Where the car is (0 at the bottom, 1 at the walkway) and how far its back door is open. Whoever rides it says. */
  lift = { at: 1, door: 0 };
  private armT = 0; // 0 connected .. 1 swung away
  /** How far open clamps tip back (rad): a little on the pad, laid right back in the hangar so the engines show. */
  clampOpen = 0.6;
  private clampT = 0; // 0 holding .. 1 open
  readonly steel = new THREE.MeshStandardMaterial({
    color: tint(getAccent()),
    roughness: 0.6,
    metalness: 0.4,
  }); // service steel in the livery colour
  private readonly grey = new THREE.MeshStandardMaterial({
    color: 0x4d5257,
    roughness: 0.55,
    metalness: 0.6,
  });
  private readonly hose = new THREE.MeshStandardMaterial({
    color: 0x1d1f22,
    roughness: 0.8,
  });
  private readonly rail = new THREE.MeshStandardMaterial({
    color: 0xe0b23a,
    roughness: 0.5,
    metalness: 0.3,
  }); // safety-yellow handrails
  private readonly room = new THREE.MeshStandardMaterial({
    color: 0xd9dcdf,
    roughness: 0.7,
    metalness: 0.1,
  }); // white room panels
  private readonly paint = new THREE.MeshStandardMaterial({
    color: 0x9aa0a6,
    roughness: 0.6,
    metalness: 0.15,
  }); // painted steel of the clamps and their table
  private readonly bright = new THREE.MeshStandardMaterial({
    color: 0xc9ced4,
    roughness: 0.25,
    metalness: 0.9,
  }); // pins and hydraulic rods
  private readonly soot = new THREE.MeshStandardMaterial({
    color: 0x3d3a36,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });
  private readonly wood = new THREE.MeshStandardMaterial({
    color: 0x7a5c3d,
    roughness: 0.95,
  });
  private plan: TowerPlan | null = null;
  /** The heavy tower is drawn for a slow computer. */
  private light = false;
  /** The pad it stands on. */
  private pad: PadKind = PAD_KINDS[2];
  private readonly _gloss = [this.steel, this.rail, this.paint].forEach((m) =>
    glossy(m, 0.28, 0.45),
  );
  private readonly _metal = [this.grey, this.bright].forEach((m) =>
    glossy(m, 0.24, 0.8),
  );
  private readonly _reg = PADS.add(this);
  /**
   * Night lighting (pad only, see enableLights): a red aviation beacon atop the mast and small red
   * flashers at its top corners, a floodlight on the mast shining down on the vehicle, and lamps
   * at the four deck corners with one floodlight from the camera-side corner up the vehicle.
   * The lights always exist (dark by day): adding/removing lights recompiles every lit shader.
   */
  private rig: {
    group: THREE.Group;
    beacon: { sp: THREE.Sprite; uI: { value: number } };
    flashers: { sp: THREE.Sprite; uI: { value: number } }[];
    lamps: { sp: THREE.Sprite; uI: { value: number } }[];
    posts: THREE.Object3D[];
    heads: THREE.Group[];
    fixtures: Record<"post" | "box" | "face", THREE.InstancedMesh>;
    cones: { mesh: THREE.Mesh; uI: { value: number } }[];
    spots: THREE.SpotLight[];
  } | null = null;
  /** The heavy tower, on a heavy pad. */
  private big: {
    make: (() => Tower | THREE.Group)[];
    made: THREE.Object3D[];
    fuel: Tower["fuel"];
    way: Tower["way"] | null;
  } | null = null;
  private t = 0;
  readonly lightRoot = new THREE.Group();
  /** Its floodlights. */
  get floods(): readonly THREE.SpotLight[] {
    return this.rig?.spots ?? [];
  }

  enableLights() {
    const group = new THREE.Group();
    const beacon = glare(0xff2a1a, 2.2);
    const flashers = [0, 1, 2, 3].map(() => glare(0xff3020, 1.1));
    const lamps = [0, 1, 2, 3, 4].map(() => glare(0xfff1d6, 2.8));
    // Spot 0: the mast flood; 1–4: the deck-corner floods (most of the light).
    const spots = [0, 1, 2, 3, 4].map(
      () => new THREE.SpotLight(0xfff1d6, 0, 160, 0.4, 0.5, 1.6),
    );
    group.add(beacon.sp, ...flashers.map((f) => f.sp), lamps[4].sp);
    // Deck-corner floodlight fixtures: a short post with a lamp head that turns to face the vehicle,
    // its glare on the lens and a faint beam cone in front.
    const posts: THREE.Object3D[] = [];
    const heads: THREE.Group[] = [];
    const cones: { mesh: THREE.Mesh; uI: { value: number } }[] = [];
    const postGeo = new THREE.CylinderGeometry(0.12, 0.16, 1.1, 8).translate(
      0,
      0.55,
      0,
    );
    const headGeo = new THREE.BoxGeometry(1.1, 0.8, 0.5);
    const lens = new THREE.MeshBasicMaterial({ color: 0xc8c2b0 });
    const lensGeo = new THREE.PlaneGeometry(0.9, 0.6).translate(0, 0, 0.26);
    // One draw for the four of each.
    const fixtures = {
      post: new THREE.InstancedMesh(postGeo, this.grey, 4),
      box: new THREE.InstancedMesh(headGeo, this.grey, 4),
      face: new THREE.InstancedMesh(lensGeo, lens, 4),
    };
    for (const o of Object.values(fixtures)) {
      o.castShadow = o !== fixtures.face;
      o.receiveShadow = true;
      o.frustumCulled = false; // (they stand all round)
      group.add(o);
    }
    [
      [19, 19],
      [-19, 19],
      [19, -19],
      [-19, -19],
    ].forEach(([x, z], i) => {
      const post = new THREE.Object3D();
      post.position.set(x, 0, z);
      const head = new THREE.Group();
      head.position.set(x, 1.3, z);
      lamps[i].sp.position.z = 0.4;
      lamps[i].sp.scale.setScalar(1.6);
      const cone = beamCone(14, 0.22);
      cone.mesh.position.z = 0.3;
      head.add(lamps[i].sp, cone.mesh);
      group.add(head);
      posts.push(post);
      heads.push(head);
      cones.push(cone);
    });
    // The floodlights live in lightRoot, which the scene keeps (never hidden with the pad: a light
    // appearing or vanishing recompiles every lit shader). main.ts makes it follow the pad.
    this.lightRoot.matrixAutoUpdate = false;
    for (const s of spots) this.lightRoot.add(s, s.target);
    this.rig = {
      group,
      beacon,
      flashers,
      lamps,
      posts,
      heads,
      fixtures,
      cones,
      spots,
    };
    this.group.add(group);
    if (this.plan) {
      const p = this.plan;
      this.plan = null;
      this.setVehicle(p);
    }
  }

  /** How badly the tower is broken (world/padHurt.ts). */
  private hurt = 0;
  /** Break it, or have it whole again (0). Returns the pieces that came off, where they were (world axes). */
  damage(level: number): THREE.Mesh[] {
    if (level === this.hurt || !this.plan) return [];
    const { plan, pad } = this;
    const worse = level > this.hurt;
    this.hurt = level;
    if (!worse) {
      this.plan = null;
      this.setVehicle(plan, pad);
      return [];
    }
    return this.ruin();
  }
  private ruin(): THREE.Mesh[] {
    const { hurt, plan, pad } = this;
    if (!hurt || !plan) return [];
    this.apart();
    const top = pad.slab
      ? poleAt(plan).h
      : pad.heavy
        ? heavyFrame(plan).top
        : plan.H + 6;
    const y = top * STUMP[hurt];
    const out: THREE.Mesh[] = [];
    // The arms go first, then the lift.
    for (const o of [
      ...this.arms,
      ...(this.bridge ? [this.bridge] : []),
      ...(this.big?.way?.moving ?? []),
    ])
      o.visible = false;
    if (this.car && hurt > 1)
      this.car.o.visible = this.car.cables.visible = false;
    for (const o of this.group.children) {
      if (o === this.rig?.group || !o.visible) continue;
      // (A camp's thin lines cut through leave their middles hanging on nothing: they go whole.)
      if (pad.slab && (o as THREE.Mesh).material === this.hose) {
        o.visible = false;
        continue;
      }
      out.push(...breakOff(o, this.group, y));
    }
    return out;
  }

  setVehicle(plan: TowerPlan, pad: PadKind = PAD_KINDS[2]) {
    const light = Q().pads === "light";
    if (
      this.pad === pad &&
      (this.light === light || !pad.heavy) &&
      (this.plan === plan || JSON.stringify(plan) === JSON.stringify(this.plan))
    ) {
      // (asked every frame: the same design built anew has a plan of its own, and is written out just once)
      this.plan = plan;
      return;
    }
    this.apart();
    this.plan = plan;
    this.pad = pad;
    this.light = light;
    const { h, S, zc, H } = plan;
    const pole = poleAt(plan);
    for (const o of [...this.group.children]) {
      if (o === this.rig?.group) continue;
      this.group.remove(o);
      o.traverse((m) => {
        if (m instanceof THREE.Mesh) m.geometry.dispose();
      });
      freeObjects(o); // (the gear's paints live on, and would hold on to it)
    }
    this.arms = [];
    this.slide = [];
    this.clamps = [];
    this.car = this.bridge = this.big = null;
    this.lift = { at: 1, door: 0 };
    this.shown.arm = -1; // (what is built anew is put as it stands)
    if (pad.slab) this.stand(plan, pad.raise - pad.slab);
    else if (pad.heavy) this.heavy(plan);
    else this.tower(plan);
    if (this.rig) this.gangway(pad);
    this.table(plan);
    if (pad.slab)
      for (let i = 0; i < 4; i++)
        this.prop(plan, Math.PI / 4 + (i * Math.PI) / 2);
    else for (const a of plan.hold.at) this.clamp(plan, a);
    if (this.rig) {
      const g = this.rig;
      const way = crewRoute(plan, pad);
      if (pad.slab) g.beacon.sp.position.set(0, pole.h + 0.5, pole.z);
      else if (pad.heavy) {
        const t = heavyFrame(plan);
        g.beacon.sp.position.set(0, t.top, t.zc); // on the crane
      } else g.beacon.sp.position.set(0, H + 6.3, zc);
      [
        [-S, -S],
        [S, -S],
        [S, S],
        [-S, S],
      ].forEach(([x, z], i) => {
        if (way) {
          // on the corners of the heavy tower's roof
          const t = heavyFrame(plan);
          const k = (t.half + 0.6) / S;
          g.flashers[i].sp.position.set(x * k, t.H + 1.5, t.zc + z * k);
        } else g.flashers[i].sp.position.set(x, H + 0.3, zc + z);
      });
      // Mast flood: from high on the mast, steeply down onto the vehicle's base and the deck.
      if (pad.slab) g.lamps[4].sp.position.set(0.2, pole.h - 0.4, pole.z + 0.5);
      else if (way) g.lamps[4].sp.position.set(0, H * 0.8, -(plan.r + 8));
      else g.lamps[4].sp.position.set(S + 0.3, H * 0.8, zc + S + 0.3);
      g.spots[0].position.copy(g.lamps[4].sp.position);
      g.spots[0].target.position.set(0, 0, 0);
      g.spots[0].angle = 0.5;
      // Corner floods, near the corners of the deck: each head turns to the vehicle's middle.
      const out = pad.half - 3 + (pad.slab ? 2.2 : 0);
      const low = pad.slab
        ? pad.slab - pad.raise
        : pad.heavy === "ring"
          ? RING.apron.y - pad.raise
          : 0;
      g.posts.forEach((o, i) => {
        const x = i % 2 ? -out : out;
        const z = i < 2 ? out : -out;
        o.position.set(x, low, z);
        g.heads[i].position.set(x, low + (pad.slab ? 0.95 : 1.3), z);
        o.scale.setScalar(pad.slab ? 0.7 : 1);
        g.heads[i].scale.setScalar(pad.slab ? 0.6 : 1);
      });
      const aim = new THREE.Vector3(0, h * 0.4, 0);
      const Z = new THREE.Vector3(0, 0, 1);
      g.heads.forEach((hd, i) => {
        hd.quaternion.setFromUnitVectors(
          Z,
          aim.clone().sub(hd.position).normalize(),
        );
        const sp = g.spots[i + 1];
        sp.position.copy(hd.position);
        sp.target.position.copy(aim);
        sp.angle = Math.min(
          0.6,
          Math.atan2(Math.max(h, 12) * 0.6, hd.position.distanceTo(aim)),
        );
        for (const [o, to] of [
          [g.posts[i], [g.fixtures.post]],
          [hd, [g.fixtures.box, g.fixtures.face]],
        ] as const) {
          o.updateMatrix();
          for (const m of to) {
            m.setMatrixAt(i, o.matrix);
            m.instanceMatrix.needsUpdate = true;
          }
        }
      });
    }
    // What moves by itself keeps its own shape.
    const car = this.car as { leaves: THREE.Mesh[]; cables: THREE.Mesh } | null;
    for (const o of [
      ...(car ? [...car.leaves, car.cables] : []),
      ...this.clamps.flatMap((c) => [c.ram, c.rod]),
    ])
      o.name = "moves";
    const { rig } = this;
    if (rig) this.group.remove(rig.group);
    // (a camp's lines go by themselves when it is broken: ruin)
    if (!pad.heavy)
      inOneCoat(this.group, this.steel, (m) => !!pad.slab && m === this.hose);
    this.group.traverse((o) => {
      if (
        o instanceof THREE.Mesh &&
        !(o.material as THREE.Material).transparent
      ) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    if (!pad.heavy) castAsOne(this.group);
    // (too small, and too low, for a shadow anybody sees)
    for (const c of this.clamps) c.ram.castShadow = c.rod.castShadow = false;
    if (rig) this.group.add(rig.group);
    this.ruin();
    this.apply();
  }

  /** The heavy tower, with a fuel arm to the lowest and the highest tank. Its crane waits over the transport's bay. */
  private heavy(plan: TowerPlan) {
    const { r, fuel } = plan;
    const { H, half, zc, mast } = heavyFrame(plan);
    const below = this.pad.heavy === "ring" ? RING.y - RING.apron.y : 0;
    const full = () => {
      const t = heavyTower({
        height: H,
        mast,
        r,
        fuel,
        arm: armSize(r),
        crew: 0,
        hull: (y) =>
          Math.max(
            ...[-1.5, -0.7, 0, 0.8, 1.6].map((d) => hullAt(plan, y + d)),
          ),
        route: crewRoute(plan, this.pad) ?? undefined,
        below,
      });
      t.crane.turn(0.8);
      return t;
    };
    const far = () => {
      // Four columns, its roof, and the crane's mast and jib.
      const k = new Kit();
      for (const x of [-half, half])
        for (const z of [zc - half, zc + half])
          k.box(1, H + below, 1, x, -below, z, 0xdfe1df);
      k.box(2 * half + 1, 1, 2 * half + 1, 0, H, zc, 0xd9602e);
      k.box(2, mast + 2, 2, 0, H, zc, 0xe0b021);
      k.box(46, 1.6, 1.6, -12, H + mast + 1, zc, 0xe0b021);
      const g = new THREE.Group();
      g.add(new THREE.Mesh(k.done([]), solid));
      return g;
    };
    this.big = {
      make: [
        this.light ? () => coarsely(full, LIGHT) : full,
        () => asOne(coarsely(full).group),
        far,
      ],
      made: [],
      fuel: [],
      way: null,
    };
    this.showBig(this.level);
  }
  /** How plainly the heavy tower is drawn: 0 all of it, 1 without what is too small to see, 2 a few boxes. Each is made when first seen so. */
  private level = 0;
  private showBig(level: number) {
    this.level = level;
    const { big } = this;
    if (!big) return;
    if (!big.made[level]) {
      const t = big.make[level]();
      const g = t instanceof THREE.Object3D ? t : t.group;
      if (!(t instanceof THREE.Object3D)) {
        big.fuel.push(...t.fuel);
        big.way = t.way ?? null;
      }
      big.made[level] = g;
      g.traverse((o) => {
        const see =
          o instanceof THREE.Mesh && (o.material as THREE.Material).transparent;
        o.castShadow = o.receiveShadow = level < 2 && !see;
      });
      this.group.add(g);
      if (this.hurt)
        breakOff(g, this.group, heavyFrame(this.plan!).top * STUMP[this.hurt]);
    }
    big.made.forEach((g, i) => (g.visible = i === level));
  }
  /** Frames it has to stand still before it is drawn as one, and what it stood like the frame before. */
  private wait = STILL;
  private stood = "";
  private one = false;
  /**
   * Once a frame: while nothing of it moves, tower, arms, lift and clamps are drawn as one for each material. The meshes
   * stay, unseen, and are drawn by themselves again as soon as one of them moves.
   */
  private together() {
    const now = [this.armT, this.clampT, this.lift.at, this.lift.door].join();
    const moved = now !== this.stood;
    this.stood = now;
    if (moved) this.apart();
    if (this.one) {
      this.group.updateMatrixWorld();
      if (keptAsOne(this.group)) this.apart(); // (hidden, shown, or painted anew)
    } else if (this.wait > 0) this.wait--;
    else {
      drawAsOne(this.group, undefined, true);
      this.one = true;
    }
  }
  private apart() {
    apart(this.group);
    this.one = false;
    this.wait = STILL;
  }
  /** Seen from this far, m. */
  from(m: number) {
    this.plainer(m);
    this.together();
  }
  private plainer(m: number) {
    const near = this.level === 0 ? 660 : 600; // (not to and fro at the edge)
    const mid = this.level === 2 ? 3000 : 3300;
    const level = m < near ? 0 : m < mid ? 1 : 2;
    if (level === this.level) return;
    this.showBig(level);
    this.apply();
  }

  /** The service tower: its mast, arms and lift. */
  private tower({ h, r, S, zc, H, walk: crew }: TowerPlan) {
    // Mast: 2.4 m square lattice, standing clear of the vehicle on −Z.
    const parts: THREE.BufferGeometry[] = [];
    const bar = (a: THREE.Vector3, b: THREE.Vector3, t: number) =>
      parts.push(beam(a, b, t));
    const corners = [
      [-S, -S],
      [S, -S],
      [S, S],
      [-S, S],
    ].map(([x, z]) => [x, zc + z] as const);
    for (const [x, z] of corners)
      bar(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, H, z), 0.22);
    // Bays of equal height that end exactly at the top, each with a ring and a diagonal per face.
    const bays = Math.max(2, Math.round(H / 3));
    const step = H / bays;
    // The way out of the lift at the top, in the front: what would cross it is left out.
    const sill = crew.y - 0.1;
    const head = crew.y + DOOR.h;
    const crosses = (lo: number, hi: number) => hi > sill && lo < head;
    for (let b = 0; b <= bays; b++) {
      const y = b * step;
      for (let i = 0; i < 4; i++) {
        const [x0, z0] = corners[i];
        const [x1, z1] = corners[(i + 1) % 4];
        if (!b && !i) continue; // the back of the bottom bay is open: the way in to the lift
        const front = i === 2;
        if (!front || !crosses(y - 0.06, y + 0.06))
          bar(new THREE.Vector3(x0, y, z0), new THREE.Vector3(x1, y, z1), 0.12);
        if (b < bays && !(front && crosses(y, y + step)))
          bar(
            new THREE.Vector3(x0, y, z0),
            new THREE.Vector3(x1, y + step, z1),
            0.08,
          );
      }
    }
    // That way in: a portal with braced jambs under a header.
    {
      const z = zc - S;
      const V = (x: number, y: number) => new THREE.Vector3(x, y, z);
      const D = DOOR.w;
      const T = DOOR.h;
      bar(V(-S, T), V(S, T), 0.16);
      for (const s of [-1, 1]) {
        bar(V(s * D, 0), V(s * D, T), 0.12);
        bar(V(s * D, 0.7), V(s * S, 1.5), 0.06);
        bar(V(s * S, T), V(s * S * 0.4, step), 0.07);
      }
    }
    // The way out at the top, likewise, braced to the rings over and under it.
    {
      const z = zc + S;
      const V = (x: number, y: number) => new THREE.Vector3(x, y, z);
      const D = DOOR.w;
      const under = Math.floor(sill / step) * step;
      const over = Math.ceil(head / step) * step;
      bar(V(-S, head), V(S, head), 0.16);
      bar(V(-S, sill - 0.06), V(S, sill - 0.06), 0.12);
      for (const s of [-1, 1]) {
        bar(V(s * D, sill), V(s * D, head), 0.12);
        bar(V(s * D, crew.y + 0.7), V(s * S, crew.y + 1.5), 0.06);
        if (over - head > 0.3) bar(V(s * S, head), V(s * S * 0.4, over), 0.07);
        if (sill - under > 0.3)
          bar(V(s * S, under), V(s * S * 0.4, sill), 0.07);
      }
    }
    // Top: a cross of beams under a grated deck with a yellow handrail, and the lightning rod
    // standing on the cross, since the top is open.
    bar(
      new THREE.Vector3(-S, H, zc - S),
      new THREE.Vector3(S, H, zc + S),
      0.14,
    );
    bar(
      new THREE.Vector3(S, H, zc - S),
      new THREE.Vector3(-S, H, zc + S),
      0.14,
    );
    bar(new THREE.Vector3(0, H, zc), new THREE.Vector3(0, H + 6, zc), 0.12);
    // Rod guy struts from the deck corners.
    for (const [x, z] of [
      [-S, -S],
      [S, -S],
      [S, S],
      [-S, S],
    ]) {
      bar(
        new THREE.Vector3(x, H, zc + z),
        new THREE.Vector3(0, H + 2.4, zc),
        0.06,
      );
    }
    this.mast = new THREE.Mesh(mergeGeometries(parts), this.steel);
    const topParts: THREE.BufferGeometry[] = [];
    const deck = new THREE.BoxGeometry(2 * S + 0.5, 0.1, 2 * S + 0.5).translate(
      0,
      H + 0.1,
      zc,
    );
    const railParts: THREE.BufferGeometry[] = [];
    const rs = S + 0.2;
    const rc = [
      [-rs, -rs],
      [rs, -rs],
      [rs, rs],
      [-rs, rs],
    ];
    for (let i = 0; i < 4; i++) {
      const [x0, z0] = rc[i];
      const [x1, z1] = rc[(i + 1) % 4];
      railParts.push(
        beam(
          new THREE.Vector3(x0, H + 0.15, zc + z0),
          new THREE.Vector3(x0, H + 1.2, zc + z0),
          0.06,
        ),
      );
      for (const y of [H + 0.65, H + 1.15]) {
        railParts.push(
          beam(
            new THREE.Vector3(x0, y, zc + z0),
            new THREE.Vector3(x1, y, zc + z1),
            0.05,
          ),
        );
      }
    }
    topParts.push(deck);
    this.group.add(
      this.mast,
      new THREE.Mesh(mergeGeometries(topParts), this.grey),
      new THREE.Mesh(mergeGeometries(railParts), this.rail),
    );

    // Swing arms, each on a hinge pin at the mast's vehicle-side corner, so they visibly pivot there
    // when they swing clear. The top one is the crew access arm: a railed walkway ending in a small
    // white room at the hatch. The others are umbilical arms: a box truss carrying lines to a hose.
    // A short vehicle gets just the walkway, near its top.
    const pinZ = crew.pz;
    const levels = [crew.y, ...(h < 16 ? [] : [h * 0.45])];
    const pins: THREE.BufferGeometry[] = [];
    levels.forEach((y, li) => {
      const walk = li === 0;
      const pinX = walk ? crew.px : S + 0.3;
      // Hinge: a vertical pin with brackets back to the mast column, top and bottom.
      const pinTop = y + (walk ? 0 : 1.5); // (the walkway's is under its floor: one walks over it)
      const pinBot = y - (walk ? 0.7 : 0.3);
      const col = Math.sign(pinX) * S;
      pins.push(
        new THREE.CylinderGeometry(0.13, 0.13, pinTop - pinBot, 10).translate(
          pinX,
          (pinTop + pinBot) / 2,
          pinZ,
        ),
      );
      for (const yy of walk
        ? [pinBot + 0.1, y - 0.25]
        : [pinBot + 0.15, pinTop - 0.15]) {
        pins.push(
          beam(
            new THREE.Vector3(col, yy, zc + S),
            new THREE.Vector3(pinX, yy, pinZ),
            0.18,
          ),
        );
      }
      // The fuel lines' arm runs from the pin to the vehicle's side; its base yaw aims it there.
      const tz = -(r + 0.15);
      const L = walk ? crew.L : Math.hypot(pinX, tz - pinZ) - 0.05;
      const pivot = new THREE.Group();
      pivot.position.set(pinX, y, pinZ);
      pivot.userData.yaw0 = walk ? crew.yaw : Math.atan2(-pinX, tz - pinZ);
      pivot.userData.swing = walk ? crew.swing : 1;
      const frame: THREE.BufferGeometry[] = [];
      const rails: THREE.BufferGeometry[] = [];
      const panels: THREE.BufferGeometry[] = [];
      const floor: THREE.BufferGeometry[] = [];
      const V = (x: number, yy: number, z: number) =>
        new THREE.Vector3(x, yy, z);
      const z0 = 0.25; // clear of the pin
      if (walk) {
        const W = ARM_W;
        const zr = crew.zr;
        const roomD = L - zr;
        const r0 = 0.55; // the rails, from the landing's edge: room to turn the corner from the lift
        // Deck on two side stringers, with a shallow truss underneath.
        floor.push(
          new THREE.BoxGeometry(2 * W, 0.08, L - z0).translate(
            0,
            0,
            (L + z0) / 2,
          ),
        );
        for (const x of [-W, W]) {
          frame.push(beam(V(x, -0.05, z0), V(x, -0.05, L), 0.16));
          frame.push(beam(V(x, -0.7, z0), V(x, -0.7, zr), 0.1));
        }
        const n = Math.max(2, Math.round((zr - z0) / 1.5));
        for (let i = 0; i <= n; i++) {
          const z = z0 + ((zr - z0) * i) / n;
          frame.push(beam(V(-W, -0.7, z), V(W, -0.7, z), 0.07));
          for (const x of [-W, W]) {
            frame.push(beam(V(x, -0.7, z), V(x, -0.05, z), 0.07));
            if (i < n)
              frame.push(
                beam(
                  V(x, -0.7, z),
                  V(x, -0.05, z0 + ((zr - z0) * (i + 1)) / n),
                  0.05,
                ),
              );
            // Handrail posts and two rails, up to the white room.
            rails.push(
              beam(V(x, 0, Math.max(z, r0)), V(x, 1.1, Math.max(z, r0)), 0.05),
            );
          }
        }
        for (const x of [-W, W])
          for (const yy of [0.55, 1.1])
            rails.push(beam(V(x, yy, r0), V(x, yy, zr), 0.045));
        // White room: walls and roof round the end of the walkway, open at the far end.
        const RH = ROOM_H;
        for (const x of [-W - 0.05, W + 0.05]) {
          panels.push(
            new THREE.BoxGeometry(0.06, RH, roomD).translate(
              x,
              RH / 2,
              zr + roomD / 2,
            ),
          );
        }
        panels.push(
          new THREE.BoxGeometry(2 * W + 0.2, 0.08, roomD + 0.1).translate(
            0,
            RH,
            zr + roomD / 2,
          ),
        );
        // Back wall with a doorway from the walkway: two side pieces and a lintel.
        const side = W + 0.1 - 0.45;
        for (const sx of [-1, 1]) {
          panels.push(
            new THREE.BoxGeometry(side, RH, 0.06).translate(
              sx * (0.45 + side / 2),
              RH / 2,
              zr,
            ),
          );
        }
        panels.push(
          new THREE.BoxGeometry(0.9, RH - 2, 0.06).translate(
            0,
            2 + (RH - 2) / 2,
            zr,
          ),
        );
        for (const x of [-W, W])
          frame.push(beam(V(x, -0.7, zr), V(x, -0.05, L), 0.09));
        if (crew.ext) this.extension(pivot, crew.ext, L);
      } else {
        // Umbilical arm: a 0.8 m box truss, a bundle of lines along it, and a hose dropping at the tip.
        const w = 0.4;
        const ht = 1.1;
        for (const x of [-w, w])
          for (const yy of [0, ht])
            frame.push(beam(V(x, yy, z0), V(x, yy, L), 0.14));
        const n = Math.max(2, Math.round((L - z0) / 1.6));
        for (let i = 0; i <= n; i++) {
          const z = z0 + ((L - z0) * i) / n;
          const zn = z0 + ((L - z0) * (i + 1)) / n;
          for (const x of [-w, w]) {
            frame.push(beam(V(x, 0, z), V(x, ht, z), 0.08));
            if (i < n) frame.push(beam(V(x, 0, z), V(x, ht, zn), 0.06));
          }
          frame.push(beam(V(-w, 0, z), V(w, 0, z), 0.07));
          frame.push(beam(V(-w, ht, z), V(w, ht, z), 0.07));
        }
        for (const x of [-0.15, 0.15]) {
          panels.push(
            new THREE.CylinderGeometry(0.07, 0.07, L - z0, 8)
              .rotateX(Math.PI / 2)
              .translate(x, ht + 0.15, (L + z0) / 2),
          );
        }
        panels.push(
          new THREE.CylinderGeometry(0.13, 0.13, 1.6, 8).translate(
            0,
            -0.6,
            L - 0.25,
          ),
        );
      }
      pivot.add(new THREE.Mesh(mergeGeometries(frame), this.steel));
      if (rails.length)
        pivot.add(new THREE.Mesh(mergeGeometries(rails), this.rail));
      if (floor.length)
        pivot.add(new THREE.Mesh(mergeGeometries(floor), this.grey));
      if (panels.length)
        pivot.add(
          new THREE.Mesh(mergeGeometries(panels), walk ? this.room : this.hose),
        );
      this.group.add(pivot);
      this.arms.push(pivot);
    });
    this.group.add(new THREE.Mesh(mergeGeometries(pins), this.grey));

    // Elevator: guide rails up the inside of the mast, the car parked at the crew walkway's level
    // with its door toward the vehicle, hoist cables to a machine house on the top deck, and a
    // railed landing from the car door out to the walkway's hinge.
    {
      const yW = crew.y;
      const pinX = crew.px;
      const el: THREE.BufferGeometry[] = [];
      const grey: THREE.BufferGeometry[] = [];
      const rails: THREE.BufferGeometry[] = [];
      const V = (x: number, yy: number, z: number) =>
        new THREE.Vector3(x, yy, z);
      for (const x of [-0.95, 0.95])
        grey.push(beam(V(x, 0, zc), V(x, H, zc), 0.1)); // beside the car
      // Car: walls on three sides and a roof, open (doorway) on +Z. Built round its own floor.
      const car = {
        el: [] as THREE.BufferGeometry[],
        grey: [] as THREE.BufferGeometry[],
      };
      const cw = 1.7;
      const ch = 2.3;
      const cz0 = zc - 0.85;
      const cz1 = zc + 0.85;
      for (const sx of [-1, 1]) {
        car.el.push(
          new THREE.BoxGeometry(0.06, ch, cz1 - cz0).translate(
            (sx * cw) / 2,
            ch / 2,
            (cz0 + cz1) / 2,
          ),
        );
      }
      // Its back: two sliding doors between side panels, for the way in at the bottom.
      for (const sx of [-1, 1]) {
        car.el.push(
          new THREE.BoxGeometry(cw / 2 - DOOR.w, ch, 0.06).translate(
            (sx * (cw / 2 + DOOR.w)) / 2,
            ch / 2,
            cz0,
          ),
        );
      }
      const leaves = [-1, 1].map(
        (sx) =>
          new THREE.Mesh(
            new THREE.BoxGeometry(DOOR.w - 0.015, 2.1, 0.04).translate(
              (sx * (DOOR.w + 0.015)) / 2,
              1.05,
              cz0,
            ),
            this.grey,
          ),
      );
      car.el.push(
        new THREE.BoxGeometry(2 * DOOR.w, ch - 2.1, 0.06).translate(
          0,
          (ch + 2.1) / 2,
          cz0,
        ),
      );
      // Downstairs: the floor the car comes down to, with a step in from the back, and yellow posts either side.
      grey.push(
        new THREE.BoxGeometry(2 * S - 0.2, 0.1, 2 * S - 0.2).translate(
          0,
          0.05,
          zc,
        ),
        new THREE.BoxGeometry(2 * DOOR.w + 0.3, 0.08, 0.6).translate(
          0,
          0.04,
          zc - S - 0.2,
        ),
      );
      for (const x of [-S, S]) {
        rails.push(
          beam(V(x, 0, zc - S - 1), V(x, 1.1, zc - S - 1), 0.06),
          beam(V(x, 1.1, zc - S - 1), V(x, 1.1, zc - S), 0.05),
          beam(V(x, 0.55, zc - S - 1), V(x, 0.55, zc - S), 0.045),
        );
      }
      car.el.push(
        new THREE.BoxGeometry(cw + 0.1, 0.12, cz1 - cz0 + 0.1).translate(
          0,
          ch,
          (cz0 + cz1) / 2,
        ),
      );
      car.grey.push(
        new THREE.BoxGeometry(cw, 0.12, cz1 - cz0).translate(
          0,
          -0.06,
          (cz0 + cz1) / 2,
        ),
      );
      // Door frame on the open side.
      for (const sx of [-1, 1])
        car.grey.push(beam(V(sx * 0.55, 0, cz1), V(sx * 0.55, 2.1, cz1), 0.08));
      car.grey.push(beam(V(-0.55, 2.1, cz1), V(0.55, 2.1, cz1), 0.08));
      // Hoist cables and the machine house on the top deck.
      const cables = new THREE.Mesh(
        mergeGeometries(
          [-0.2, 0.2].map((x) =>
            new THREE.BoxGeometry(0.03, 1, 0.03).translate(x, -0.5, zc),
          ),
        ),
        this.grey,
      );
      cables.position.y = H + 0.15;
      const o = new THREE.Group();
      o.add(
        new THREE.Mesh(mergeGeometries(car.el), this.room),
        new THREE.Mesh(mergeGeometries(car.grey), this.grey),
        ...leaves,
      );
      this.group.add(o, cables);
      this.car = { o, leaves, cables };
      el.push(
        new THREE.BoxGeometry(1.6, 1.1, 1.4).translate(0, H + 0.7, zc - 0.2),
      );
      // Landing: a grated floor from the car door, through the mast face, out round the hinge pin.
      const [lx0, lx1] = landing(crew, S);
      const lz0 = zc + 0.85;
      const lz1 = pinZ + 0.55;
      grey.push(
        new THREE.BoxGeometry(lx1 - lx0, 0.1, lz1 - lz0).translate(
          (lx0 + lx1) / 2,
          yW - 0.05,
          (lz0 + lz1) / 2,
        ),
      );
      grey.push(beam(V(lx0, yW - 0.25, lz1), V(lx1, yW - 0.25, lz1), 0.14));
      for (const x of [lx0, lx1]) {
        grey.push(beam(V(x, yW - 0.25, lz0), V(x, yW - 0.25, lz1), 0.14));
        if (Math.abs(x) > S + 0.3)
          grey.push(
            beam(
              V(x, yW - 0.25, lz1),
              V(Math.sign(x) * S, yW - 1.6, zc + S),
              0.1,
            ),
          );
      }
      // Handrails on the landing's open edges (the walkway leaves from the pin corner).
      const railRun = (a: THREE.Vector3, b: THREE.Vector3) => {
        for (const yy of [0.55, 1.1])
          rails.push(
            beam(a.clone().setY(yW + yy), b.clone().setY(yW + yy), 0.045),
          );
        for (const q of [a, b])
          rails.push(beam(q.clone().setY(yW), q.clone().setY(yW + 1.1), 0.05));
      };
      for (const [a, b] of [
        [lx0, pinX - 0.9],
        [pinX + 0.9, lx1],
      ]) {
        if (b - a > 0.1) railRun(V(a, 0, lz1), V(b, 0, lz1));
      }
      for (const x of [lx0, lx1]) railRun(V(x, 0, lz0), V(x, 0, lz1));
      this.group.add(
        new THREE.Mesh(mergeGeometries(el), this.room),
        new THREE.Mesh(mergeGeometries(grey), this.grey),
        new THREE.Mesh(mergeGeometries(rails), this.rail),
      );
    }
  }

  /** The gangway over the flame trench: a grated floor between two railed girders, hinged on the tower's side, so that it can swing out of the fire. */
  private gangway(pad: PadKind) {
    const b = bridgeOf(pad);
    if (!b) return;
    const L = 2 * (pad.trench + b.on);
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const frame: THREE.BufferGeometry[] = [];
    const rails: THREE.BufferGeometry[] = [];
    const floor = [
      new THREE.BoxGeometry(2 * b.w, 0.06, L).translate(0, b.y - 0.03, L / 2),
    ];
    const n = Math.max(3, Math.round(L / 1.4));
    for (const x of [-b.w, b.w]) {
      frame.push(
        beam(V(x, 0.07, 0), V(x, 0.07, L), 0.14),
        beam(V(x, 0.5, 0), V(x, 0.5, L), 0.07),
      );
      rails.push(beam(V(x, 1.1, 0), V(x, 1.1, L), 0.05));
      for (let i = 0; i <= n; i++) {
        const z = (L * i) / n;
        rails.push(beam(V(x, 0.07, z), V(x, 1.1, z), 0.05));
        if (i < n)
          frame.push(beam(V(x, 0.07, z), V(x, 0.5, (L * (i + 1)) / n), 0.05));
      }
    }
    for (let i = 0; i <= n; i++)
      floor.push(
        new THREE.BoxGeometry(2 * b.w, 0.02, 0.06).translate(
          0,
          b.y,
          (L * i) / n,
        ),
      );
    const o = new THREE.Group();
    o.position.set(b.x, 0, -L / 2);
    o.add(
      new THREE.Mesh(mergeGeometries(frame), this.steel),
      new THREE.Mesh(mergeGeometries(rails), this.rail),
      new THREE.Mesh(mergeGeometries(floor), this.grey),
    );
    this.group.add(o);
    this.bridge = o;
  }

  /** Where the sim has the lift, for those outside (sim/padLift.ts). */
  follow(lift?: { at: number; door: number }, now = false) {
    if (!lift || (lift.at === this.lift.at && lift.door === this.lift.door))
      return;
    this.lift = { ...lift };
    if (now) this.apply(); // (nothing else moves there)
  }
  /** How high the car's floor is when it is so far up (lift.at). */
  carFloor(at = this.lift.at) {
    return CAR.floor + at * ((this.plan?.walk.y ?? CAR.floor) - CAR.floor);
  }
  /** How far a fairing's door stands open for the crew arm, 0..1: shut once the lip has drawn back out of it, before the arm swings. */
  get doorway() {
    return Math.max(0, Math.min(1, 1 - (this.armT - 0.12) / 0.14));
  }
  /** The walkway and the gangway are in place. */
  get inPlace() {
    return this.armT === 0;
  }

  /** The end of the crew arm: an open platform that slides out of the white room past the hatch, and a lip to its sill. */
  private extension(
    pivot: THREE.Group,
    e: NonNullable<TowerPlan["walk"]["ext"]>,
    L: number,
  ) {
    const W = ARM_W - 0.1;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const len = e.end - L;
    const z0 = L - 0.3;
    const out = new THREE.Group();
    const lip = new THREE.Group();
    const grey: THREE.BufferGeometry[] = [];
    const frame: THREE.BufferGeometry[] = [];
    const rails: THREE.BufferGeometry[] = [];
    grey.push(
      new THREE.BoxGeometry(2 * W, 0.06, e.end - z0).translate(
        0,
        0.03,
        (e.end + z0) / 2,
      ),
    );
    for (const x of [-W + 0.06, W - 0.06])
      frame.push(beam(V(x, -0.09, z0), V(x, -0.09, e.end), 0.12));
    for (let i = 0; i <= 3; i++) {
      frame.push(
        beam(
          V(-W, -0.09, L + 0.1 + (i * (len - 0.15)) / 3),
          V(W, -0.09, L + 0.1 + (i * (len - 0.15)) / 3),
          0.07,
        ),
      );
    }
    // Rails on the far side and across the end; the ship's side is open at the hatch.
    const far = -e.to * (W - 0.03);
    const near = e.to * (W - 0.03);
    const gate = e.hz - 0.55;
    const run = (a: THREE.Vector3, b: THREE.Vector3) => {
      for (const y of [0.55, 1.1])
        rails.push(beam(a.clone().setY(y), b.clone().setY(y), 0.045));
      for (const q of [a, b])
        rails.push(beam(q.clone().setY(0), q.clone().setY(1.12), 0.05));
    };
    run(V(far, 0, L + 0.05), V(far, 0, e.end - 0.03));
    run(V(far, 0, e.end - 0.03), V(near, 0, e.end - 0.03));
    if (gate > L + 0.3) run(V(near, 0, L + 0.05), V(near, 0, gate));
    out.add(
      new THREE.Mesh(mergeGeometries(grey), this.grey),
      new THREE.Mesh(mergeGeometries(frame), this.steel),
      new THREE.Mesh(mergeGeometries(rails), this.rail),
    );
    // The lip: a plate with side curbs and a soft seal against the hull.
    const reach = e.lip + 0.1;
    const mid = e.to * (W + reach / 2);
    lip.add(
      new THREE.Mesh(
        mergeGeometries([
          new THREE.BoxGeometry(reach + 0.15, 0.05, 0.94).translate(
            mid - e.to * 0.07,
            0.075,
            e.hz,
          ),
          ...[-0.47, 0.47].map((z) =>
            new THREE.BoxGeometry(reach, 0.14, 0.05).translate(
              mid,
              0.1,
              e.hz + z,
            ),
          ),
        ]),
        this.rail,
      ),
      new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.12, 0.98).translate(
          e.to * (W + reach - 0.03),
          0.07,
          e.hz,
        ),
        this.hose,
      ),
    );
    // In through a fairing's door: rails along it, but for where the hatch swings, and it draws in like a telescope.
    const deep = reach > 0.4;
    if (reach > 1) {
      const [x0, x1] = [e.to * (W + 0.02), e.to * (W + reach - 0.85)];
      const rail = [-0.45, 0.45].flatMap((z) => [
        beam(V(x0, 1, e.hz + z), V(x1, 1, e.hz + z), 0.04),
        beam(V(x0, 0.55, e.hz + z), V(x1, 0.55, e.hz + z), 0.03),
        beam(V(x0, 0, e.hz + z), V(x0, 1, e.hz + z), 0.04),
        beam(V(x1, 0, e.hz + z), V(x1, 1, e.hz + z), 0.04),
      ]);
      lip.add(new THREE.Mesh(mergeGeometries(rail), this.rail));
    }
    if (deep) {
      for (const o of lip.children) o.position.x = -e.to * W;
      lip.position.x = e.to * W;
    }
    const draws = new THREE.Group().add(lip);
    out.add(draws);
    pivot.add(out);
    this.slide = [
      deep
        ? { o: draws, by: new THREE.Vector3(), folds: lip }
        : { o: draws, by: new THREE.Vector3(-e.to * (reach + 0.05), 0, 0) },
      { o: out, by: new THREE.Vector3(0, 0, -len) },
    ];
  }

  /** What a camp has instead: legs under the table, a bent plate that turns the flame, and a pole for the lines, with a ladder. down: how far the slab is under the table. */
  private stand(plan: TowerPlan, down: number) {
    const { open, h } = plan;
    const { z, h: H } = poleAt(plan);
    const V = (x: number, y: number, q: number) => new THREE.Vector3(x, y, q);
    const X = open.x + 0.16;
    const Z = open.z + 0.16;
    const legs: THREE.BufferGeometry[] = [];
    const wood: THREE.BufferGeometry[] = [];
    const lines: THREE.BufferGeometry[] = [];
    const rungs: THREE.BufferGeometry[] = [];
    const at = [
      [-X, -Z],
      [X, -Z],
      [X, Z],
      [-X, Z],
    ];
    at.forEach(([x, q], i) => {
      const [u, w] = at[(i + 1) % 4];
      legs.push(
        beam(V(x, -down, q), V(x, -0.3, q), 0.14),
        beam(V(x, 0.08 - down, q), V(u, -0.4, w), 0.05),
        beam(V(u, 0.08 - down, w), V(x, -0.4, q), 0.05),
        new THREE.BoxGeometry(0.4, 0.05, 0.4).translate(x, 0.025 - down, q),
      );
    });
    const k = down - 0.2;
    const half = (from: number, x: number) =>
      new THREE.CylinderGeometry(
        k,
        k,
        2 * open.z + 0.5,
        20,
        1,
        true,
        from,
        Math.PI / 2,
      )
        .rotateX(Math.PI / 2)
        .translate(x, k - down + 0.02, 0);
    const bent = [half(-Math.PI / 2, k), half(0, -k)]; // two quarter rounds, back to back
    const soot = new THREE.Mesh(mergeGeometries(bent), this.soot);
    // The pole, its lines and the ladder.
    wood.push(
      new THREE.CylinderGeometry(0.1, 0.14, H + down, 12).translate(
        0,
        (H - down) / 2,
        z,
      ),
      beam(V(-0.8, H - 0.5, z), V(0.8, H - 0.5, z), 0.1),
    );
    const hang = (
      a: THREE.Vector3,
      b: THREE.Vector3,
      drop: number,
      t: number,
    ) =>
      new THREE.TubeGeometry(
        new THREE.QuadraticBezierCurve3(
          a,
          a
            .clone()
            .lerp(b, 0.5)
            .add(V(0, -drop, 0)),
          b,
        ),
        14,
        t,
        8,
      );
    const side = -(Math.max(0.3, plan.hold.r) + 0.02);
    lines.push(
      hang(
        V(-0.6, H - 0.5, z),
        V(-0.1, Math.min(h * 0.6, H - 0.8), side),
        0.9,
        0.035,
      ),
      hang(
        V(0.6, H - 0.5, z),
        V(0.1, Math.min(h * 0.35, H - 1.2), side),
        1.1,
        0.05,
      ),
      hang(V(0.6, H - 0.5, z), V(0.5, 0.1 - down, z - 0.9), 0.2, 0.05),
    );
    const top = Math.min(H - 0.6, 2.6);
    const foot = 1.1;
    for (const x of [-0.24, 0.24])
      rungs.push(beam(V(x, -down, z - foot), V(x * 0.8, top, z - 0.15), 0.06));
    for (let y = 0.35 - down; y < top - 0.1; y += 0.32) {
      const k = (y + down) / (top + down);
      rungs.push(
        beam(
          V(-0.24, y, z - foot + (foot - 0.15) * k),
          V(0.24, y, z - foot + (foot - 0.15) * k),
          0.05,
        ),
      );
    }
    this.group.add(
      new THREE.Mesh(mergeGeometries(legs), this.paint),
      soot,
      new THREE.Mesh(mergeGeometries(wood), this.wood),
      new THREE.Mesh(mergeGeometries(lines), this.hose),
      new THREE.Mesh(mergeGeometries(rungs), this.rail),
    );
  }

  /** The launch table: a steel frame round the engines' opening, on two girders that span the trench. */
  private table({ open: hole, hold }: TowerPlan) {
    // (over a chute, which runs east, it lies the other way)
    const { heavy } = this.pad;
    const open = heavy
      ? {
          x: hole.z < TRENCH_HALF - 0.1 ? hole.z : Math.max(hole.x, hole.z),
          z: Math.min(HILL.plate.hole, hole.x),
        }
      : hole;
    const grey: THREE.BufferGeometry[] = [];
    const yellow: THREE.BufferGeometry[] = [];
    const small = !!this.pad.slab;
    const BW = small ? 0.3 : 0.9;
    const TOP = -0.04;
    const D = small ? 0.3 : 0.95;
    const box = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      to = grey,
    ) => to.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
    /** An I-beam along z (or x) with stiffeners. */
    const girder = (at: number, half: number, alongX: boolean) => {
      const put = (
        across: number,
        h: number,
        l: number,
        off: number,
        y: number,
        p = 0,
      ) =>
        alongX
          ? box(l, h, across, p, y, at + off)
          : box(across, h, l, at + off, y, p);
      put(BW, 0.09, 2 * half, 0, TOP - 0.045);
      put(BW, 0.09, 2 * half, 0, TOP - D);
      put(0.1, D, 2 * half, 0, TOP - D / 2);
      const n = Math.max(2, Math.round(half / 0.6));
      for (let i = 0; i <= n; i++)
        put(
          BW * 0.9,
          D,
          0.05,
          0,
          TOP - D / 2,
          -half + 0.03 + ((2 * half - 0.06) * i) / n,
        );
    };
    const gx = open.x + BW / 2;
    const gz = open.z + BW / 2;
    const span = Math.max(
      heavy ? HILL.plate.hole + 0.6 : this.pad.trench + 1.2,
      gz + BW / 2,
    );
    for (const s of [-1, 1]) {
      girder(s * gx, span, false);
      girder(s * gz, gx, true);
    }
    // A lip round the opening, scorched side in, and grab rails of bright paint on the outer flanges.
    for (const s of [-1, 1]) {
      box(0.06, 0.16, 2 * open.z + 0.12, s * (open.x + 0.03), TOP + 0.02, 0);
      box(2 * open.x + 0.12, 0.16, 0.06, 0, TOP + 0.02, s * (open.z + 0.03));
      box(0.08, 0.02, 2 * gz, s * (gx + BW / 2 - 0.06), TOP + 0.01, 0, yellow);
    }
    // Under each clamp a thick plate, out to the girder.
    const R = hold.r + CLAMP_OUT;
    if (!small) {
      for (const a of hold.at) {
        grey.push(
          new THREE.BoxGeometry(2, 0.3, 1.25)
            .translate(R + 0.2, TOP - 0.14, 0)
            .rotateY(-a),
        );
      }
    }
    if (!small) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          box(
            Math.max(0.5, gx - R * 0.7 + 0.5),
            0.3,
            1,
            (sx * (gx + R * 0.7)) / 2,
            TOP - 0.15,
            sz * R * 0.71,
          );
        }
      }
    }
    for (const [all, m] of [
      [grey, this.paint],
      [yellow, this.rail],
    ] as const) {
      const g = mergeGeometries(all);
      if (heavy) g.rotateY(Math.PI / 2);
      this.group.add(new THREE.Mesh(g, m));
    }
  }

  /** What holds a ship at a camp: a light prop at angle a, with a rubber foot against its side, that falls back when it goes. */
  private prop({ hold, open }: TowerPlan, a: number) {
    const g = new THREE.Group();
    const arm = new THREE.Group();
    const out = (Math.min(open.x, open.z) + 0.15) * 1.3;
    const y = hold.y * 0.95;
    const V = (x: number, h: number, z: number) => new THREE.Vector3(x, h, z);
    const tip = hold.r + 0.05 - out;
    g.position.set(Math.cos(a) * out, 0, Math.sin(a) * out);
    g.rotation.y = -a; // its +X points away from the ship
    arm.add(
      new THREE.Mesh(
        mergeGeometries([
          beam(V(0, 0, -0.14), V(tip, y, 0), 0.05),
          beam(V(0, 0, 0.14), V(tip, y, 0), 0.05),
          beam(V(tip * 0.5, y * 0.5, -0.07), V(tip * 0.5, y * 0.5, 0.07), 0.04),
        ]),
        this.rail,
      ),
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.07, 0.07, 0.06, 16)
          .rotateZ(Math.PI / 2)
          .translate(tip - 0.03, y, 0),
        this.hose,
      ),
    );
    g.add(
      arm,
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 0.42, 14).rotateX(Math.PI / 2),
        this.bright,
      ),
    );
    this.group.add(g);
    this.clamps.push({
      arm,
      foot: new THREE.Vector2(),
      grip: new THREE.Vector2(),
      hinge: new THREE.Vector2(),
      ram: new THREE.Object3D(),
      rod: new THREE.Object3D(),
    });
  }

  /**
   * A hold-down clamp at angle a: a braced pedestal bolted to the table, and on its hinge a heavy forked arm that reaches
   * in to the hull, its shoe under the rim (or against the side) and two claws over it. A hydraulic ram throws it back.
   */
  private clamp({ hold }: TowerPlan, a: number) {
    const g = new THREE.Group();
    const Rb = hold.r + CLAMP_OUT;
    const hy = Math.max(0.3, hold.y - 1.25);
    const hx = 0.15;
    const A = hold.y - hy;
    const hull = -(CLAMP_OUT + hx); // the hull, seen from the hinge
    g.position.set(Math.cos(a) * Rb, 0, Math.sin(a) * Rb);
    g.rotation.y = -a; // its +X points away from the ship
    const plate = (pts: [number, number][], t: number, z: number) =>
      new THREE.ExtrudeGeometry(
        new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))),
        {
          depth: t,
          bevelEnabled: true,
          bevelThickness: 0.012,
          bevelSize: 0.012,
          bevelSegments: 1,
        },
      ).translate(0, 0, z - t / 2);
    const bx = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
    ) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
    const cyl = (r: number, l: number, x: number, y: number, z = 0) =>
      new THREE.CylinderGeometry(r, r, l, 14)
        .rotateX(Math.PI / 2)
        .translate(x, y, z)
        .toNonIndexed();
    // Pedestal: base plate with bolts, two cheeks up to the hinge, a web and gussets.
    const base: THREE.BufferGeometry[] = [bx(1.75, 0.1, 1.1, 0.25, 0.01, 0)];
    const pins: THREE.BufferGeometry[] = [cyl(0.11, 0.96, hx, hy)];
    for (const z of [-0.36, 0.36]) {
      base.push(
        plate(
          [
            [-0.5, 0.05],
            [0.85, 0.05],
            [hx + 0.24, hy + 0.05],
            [hx + 0.12, hy + 0.24],
            [hx - 0.14, hy + 0.24],
            [hx - 0.24, hy + 0.05],
          ],
          0.07,
          z,
        ),
        cyl(0.2, 0.06, hx, hy, z + Math.sign(z) * 0.06),
      );
      for (const x of [-0.35, 0.2, 0.7]) {
        base.push(
          bx(
            0.05,
            Math.min(0.4, hy * 0.6 + 0.1),
            0.16,
            x,
            0.05 + Math.min(0.4, hy * 0.6 + 0.1) / 2,
            z + Math.sign(z) * 0.1,
          ),
        );
      }
    }
    if (hy > 0.7)
      base.push(
        bx(0.07, hy - 0.45, 0.66, hx + 0.02, (hy - 0.45) / 2 + 0.05, 0),
      );
    for (const x of [-0.5, -0.1, 0.45, 0.95]) {
      for (const z of [-0.47, 0.47]) {
        pins.push(
          new THREE.CylinderGeometry(0.045, 0.045, 0.1, 6)
            .translate(x, 0.1, z)
            .toNonIndexed(),
        );
      }
    }
    // Arm, from its hinge.
    const arm = new THREE.Group();
    arm.position.set(hx, hy, 0);
    const steel: THREE.BufferGeometry[] = [];
    const dark: THREE.BufferGeometry[] = [];
    const yellow: THREE.BufferGeometry[] = [];
    const goose: [number, number][] = [
      [0.2, -0.16],
      [0.27, 0.12],
      [0.16, A - 0.02],
      [-0.1, A + 0.22],
      [hull + 0.3, A + 0.2],
      [hull + 0.16, A + 0.08],
      [hull + 0.16, A - 0.3],
      [hull + 0.5, A - 0.36],
      [-0.3, A - 0.3],
      [-0.24, 0.1],
      [-0.16, -0.16],
    ];
    for (const z of [-0.2, 0.2]) steel.push(plate(goose, 0.07, z));
    steel.push(
      beam(
        new THREE.Vector3(0, 0.15, 0),
        new THREE.Vector3(-0.05, A - 0.1, 0),
        0.3,
      ).toNonIndexed(),
      bx(-hull - 0.5, 0.3, 0.33, hull / 2 + 0.05, A - 0.06, 0),
    );
    pins.push(cyl(0.06, 0.52, 0.04, A).translate(hx, hy, 0));
    const face = hold.under ? hull - 0.16 : hull; // the shoe's inner end
    steel.push(
      bx(
        hull + 0.32 - face,
        0.24,
        0.56,
        (face + hull + 0.32) / 2,
        A - (hold.under ? 0.17 : 0.1),
        0,
      ),
    );
    dark.push(
      hold.under
        ? bx(0.2, 0.05, 0.5, hull - 0.05, A - 0.025, 0)
        : bx(0.05, 0.22, 0.5, hull + 0.02, A - 0.1, 0),
    );
    // Two claws, with room between them for a fin's root.
    for (const z of [-0.2, 0.2]) {
      yellow.push(
        plate(
          [
            [hull + 0.03, A],
            [hull + 0.03, A + 0.26],
            [hull + 0.1, A + 0.3],
            [hull + 0.34, A + 0.17],
            [hull + 0.34, A - 0.1],
            [hull + 0.12, A - 0.1],
          ],
          0.13,
          z,
        ),
      );
    }
    arm.add(
      new THREE.Mesh(mergeGeometries(steel), this.steel),
      new THREE.Mesh(mergeGeometries(dark), this.hose),
      new THREE.Mesh(mergeGeometries(yellow), this.rail),
    );
    // The ram: its barrel on the base, its rod on the arm (aimed in apply()).
    const foot = new THREE.Vector2(0.95, 0.2);
    const hinge = new THREE.Vector2(hx, hy);
    const grip = new THREE.Vector2(0.19, A * 0.55);
    const len = foot.distanceTo(hinge.clone().add(grip));
    base.push(bx(0.2, 0.2, 0.24, foot.x, 0.13, 0));
    const ram = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.085, len * 0.62, 12).translate(
        0,
        len * 0.31,
        0,
      ),
      this.hose,
    );
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, len * 0.6, 10).translate(
        0,
        -len * 0.3,
        0,
      ),
      this.bright,
    );
    g.add(
      new THREE.Mesh(mergeGeometries(base), this.paint),
      new THREE.Mesh(mergeGeometries(pins), this.bright),
      arm,
      ram,
      rod,
    );
    this.group.add(g);
    this.clamps.push({ arm, foot, grip, hinge, ram, rod });
  }

  /** Follow the sim's pad state (null: no vehicle on the pad, so arms away and clamps open). */
  update(pad: PadState | null, dt: number, night = 0) {
    this.t += dt;
    // (by day its lamps are dark and stay so; at first they are drawn all the same)
    if (this.rig && (night > 0 || this.lit)) {
      this.lit = night > 0 || this.t < 3;
      const g = this.rig;
      const on = night > 0.02;
      // Aviation beacon: a slow red pulse; the corner flashers blink in turn, briefly.
      const ph = this.t % 1.6;
      g.beacon.uI.value = on
        ? 6 * Math.max(0, Math.sin((ph / 1.6) * Math.PI)) ** 2 * night
        : 0;
      g.flashers.forEach((f, i) => {
        const q = (this.t + i * 0.15) % 1.2;
        f.uI.value = on && q < 0.08 ? 4 * night : 0;
      });
      g.lamps.forEach((l, i) => {
        l.uI.value = on ? (i === 4 ? 1.4 : 3) * night : 0;
      });
      for (const c of g.cones) c.uI.value = on ? night : 0;
      // Dark, they cost a draw each all day. (At first they are drawn, so that dusk has no shaders to make.)
      const first = this.t < 3;
      for (const { sp, uI } of [g.beacon, ...g.lamps])
        sp.visible = first || uI.value > 0;
      for (const { sp, uI } of g.flashers)
        sp.visible = !this.pad.slab && (first || uI.value > 0);
      for (const { mesh, uI } of g.cones) mesh.visible = first || uI.value > 0;
      g.spots[0].intensity = (this.pad.slab ? 30 : 110) * night;
      for (let i = 1; i < 5; i++)
        g.spots[i].intensity = 330 * ((this.pad.half - 3) / 19) ** 1.6 * night; // (as bright on the ship from closer by)
    }
    const armTo = pad ? (pad.armsAway ? 1 : 0) : 1;
    const clampTo = pad ? (pad.held ? 0 : 1) : 1;
    this.armT +=
      Math.sign(armTo - this.armT) *
      Math.min(Math.abs(armTo - this.armT), dt / 2.2);
    this.clampT +=
      Math.sign(clampTo - this.clampT) *
      Math.min(Math.abs(clampTo - this.clampT), dt / 0.5);
    const { shown } = this;
    if (
      this.armT !== shown.arm ||
      this.clampT !== shown.clamp ||
      this.clampOpen !== shown.open ||
      this.lift.at !== shown.at ||
      this.lift.door !== shown.door
    )
      this.apply();
  }
  /** Its lamps may be on: they are gone over each frame. */
  private lit = true;
  /** How it stood when it was last put so. */
  private readonly shown = {
    arm: -1,
    clamp: -1,
    open: 0,
    at: -1,
    door: -1,
  };

  /** The arms or the clamps are on their way to where this wants them. */
  swinging(pad: PadState) {
    return (
      this.armT !== (pad.armsAway ? 1 : 0) || this.clampT !== (pad.held ? 0 : 1)
    );
  }

  /** Does the ray meet the tower? Its lattice counts as solid, so a press between the bars is still on it. */
  hit(ray: THREE.Ray): boolean {
    const b = new THREE.Box3();
    return (
      this.group.visible &&
      this.group.children.some(
        (o) =>
          o !== this.rig?.group &&
          !isJoined(o) &&
          ray.intersectsBox(b.setFromObject(o)),
      )
    );
  }

  /** Reset for a new launch: clamped, arms connected. */
  connect() {
    this.armT = 0;
    this.clampT = 0;
    this.lift = { at: 1, door: 0 };
    this.apply();
  }

  private apply() {
    const { shown } = this;
    shown.arm = this.armT;
    shown.clamp = this.clampT;
    shown.open = this.clampOpen;
    shown.at = this.lift.at;
    shown.door = this.lift.door;
    const e = (t: number) => {
      const x = Math.max(0, Math.min(1, t));
      return x * x * (3 - 2 * x);
    };
    // The crew arm first draws in its lip, then the platform; then everything swings ~77° away about its pin.
    const ext = this.slide.length > 0;
    this.slide.forEach(({ o, by, folds }, i) => {
      const t = e(i ? (this.armT - 0.08) / 0.27 : this.armT / 0.12);
      o.position.copy(by).multiplyScalar(t);
      if (folds) folds.scale.x = 1 - 0.97 * t;
    });
    this.arms.forEach((a, i) => {
      a.rotation.y =
        (a.userData.yaw0 as number) +
        (a.userData.swing as number) *
          e(ext && !i ? (this.armT - 0.3) / 0.7 : this.armT) *
          1.35;
    });
    for (const p of this.big?.fuel ?? []) p(e(this.armT));
    if (this.big?.way) {
      this.big.way.bridge(this.plan?.crewed ? e(this.armT) : 1);
      this.big.way.lift(this.carFloor());
    }
    if (this.bridge) this.bridge.rotation.y = (-Math.PI / 2) * e(this.armT);
    if (this.car) {
      const { o, leaves, cables } = this.car;
      o.position.y = this.carFloor();
      leaves.forEach(
        (m, i) => (m.position.x = (i ? 1 : -1) * 0.5 * e(this.lift.door)),
      );
      cables.scale.y = Math.max(0.01, cables.position.y - o.position.y - 2.3);
    }
    for (const { arm, foot, grip, hinge, ram, rod } of this.clamps) {
      const t = -e(this.clampT) * this.clampOpen; // back, away from the ship
      arm.rotation.z = t;
      const end = grip.clone().rotateAround(new THREE.Vector2(), t).add(hinge);
      const d = end.clone().sub(foot);
      const turn = Math.atan2(-d.x, d.y);
      ram.position.set(foot.x, foot.y, 0);
      rod.position.set(end.x, end.y, 0);
      ram.rotation.z = rod.rotation.z = turn;
    }
  }
}
