import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  LIGHT,
  NIGHT,
  approach,
  coarsely,
  solid,
  TAR,
} from "../render/buildings";
import { createLaunchPad } from "../render/planet";
import { roster } from "../crew/roster";
import { CrewModel } from "../render/crewModel";
import { PadGear, glare } from "../render/padGear";
import { PAD_KINDS } from "../terrain/ground";
import { crewRoute, towerPlan, type TowerPlan } from "../sim/tower";
import { RocketView } from "../render/rocket";
import { vividSmall } from "../render/vivid";
import { STOCK } from "../vessel/stock";
import { compile, padTurn } from "../vessel/craft";
import { HEAVY_PAD, heavyPad, type PadModel } from "../render/launchPads";
import {
  CRAWLER,
  TOWER_Z,
  crawler,
  forkPad,
  type HeavyPad,
} from "../render/heavyPads";
import {
  heavyTower,
  mast,
  type Tower,
  type Mast,
} from "../render/launchTowers";

/**
 * Development only: puts the models of the bigger launch pads and towers at a site, beside the runway, for looking at.
 * Open /src/dev/pads.html on the dev server. window.pads has the handles: show(), cam(), night(), stats(), shot().
 */
const canvas = document.getElementById("view") as HTMLCanvasElement;
const info = document.getElementById("info")!;
const renderer = new THREE.WebGPURenderer({
  canvas,
  antialias: true,
  reversedDepthBuffer: true,
  preserveDrawingBuffer: true,
} as ConstructorParameters<typeof THREE.WebGPURenderer>[0]);
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
await renderer.init();
vividSmall(renderer); // (the game's curve)
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.3, 20000);
camera.position.set(80, 40, 140);
const controls = new OrbitControls(camera, canvas);
const sun = new THREE.DirectionalLight(0xfff1e0, 3.2);
sun.position.set(-420, 330, 330);
const sky = new THREE.HemisphereLight(0xcfdcff, 0x8d8a78, 1.7);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.normalBias = 0.15;
Object.assign(sun.shadow.camera, {
  left: -230,
  right: 230,
  top: 200,
  bottom: -200,
  near: 10,
  far: 1200,
});
scene.add(sun, sky);
const DAY = new THREE.Color(0x9cc4ec);
scene.background = DAY;
const world = new THREE.Group();
scene.add(world);

const flat = (w: number, d: number, color: number, y: number, x = 0, z = 0) => {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color, roughness: 1 }),
  );
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
};
/** Ground, and the 2 km runway beside the pad (45 m wide, with its dashed middle line). */
function ground(runway = true) {
  const g = new THREE.Group();
  g.add(flat(8000, 8000, 0x5f7c47, -0.02));
  if (!runway) return g;
  g.add(flat(2000, 45, TAR, 0.02, 600, 230));
  const marks: THREE.BufferGeometry[] = [];
  const mark = (w: number, d: number, x: number, z: number) =>
    marks.push(
      new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0.04, z),
    );
  for (let x = -380; x < 1580; x += 28) mark(14, 0.8, x, 230);
  for (const x of [-390, 1590])
    for (let i = -3; i <= 3; i++)
      mark(8, 1.6, x + (x < 0 ? 6 : -6), 230 + i * 4.8);
  g.add(
    new THREE.Mesh(
      mergeGeometries(marks),
      new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 1 }),
    ),
  );
  g.add(flat(60, 60, 0x6f6a5a, 0.0, 0, 0));
  return g;
}
const white = new THREE.MeshStandardMaterial({
  color: 0xf1f1ee,
  roughness: 0.4,
  metalness: 0.1,
});
const dark = new THREE.MeshStandardMaterial({
  color: 0x24282c,
  roughness: 0.6,
  metalness: 0.1,
});
const grey = new THREE.MeshStandardMaterial({
  color: 0x8a9096,
  roughness: 0.6,
  metalness: 0.1,
});
const steel = new THREE.MeshStandardMaterial({
  color: 0xaab0b5,
  roughness: 0.3,
  metalness: 0.8,
});
/** A rocket stand-in: tail at y 0, r wide, in stacked sections (m) with a nose, engines, fins, and pins and grid fins if asked. */
function rocket(
  r: number,
  sections: number[],
  opts: { pins?: number; fins?: boolean } = {},
) {
  const g = new THREE.Group();
  let y = 0;
  const nose = r * 2.6;
  sections.forEach((l, i) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 40), white);
    m.position.y = y + l / 2;
    g.add(m);
    if (i < sections.length - 1) {
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 1.01, r * 1.01, r * 0.5, 40),
        dark,
      );
      band.position.y = y + l;
      g.add(band);
    }
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.005, r * 1.005, r * 0.16, 40),
      dark,
    );
    stripe.position.y = y + l * 0.55;
    g.add(stripe);
    y += l;
  });
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    prof.push(
      new THREE.Vector2(r * Math.sqrt(Math.max(0, 1 - t ** 1.7)), t * nose),
    );
  }
  const cone = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), white);
  cone.position.y = y;
  g.add(cone);
  // engines: a ring of bells under the tail
  const n = Math.max(3, Math.round(r * 3));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const bell = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.1, r * 0.2, r * 0.45, 14),
      dark,
    );
    bell.position.set(Math.cos(a) * r * 0.6, -r * 0.1, Math.sin(a) * r * 0.6);
    g.add(bell);
  }
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.2, r * 0.25, r * 0.5, 14),
    dark,
  );
  hub.position.y = -r * 0.1;
  g.add(hub);
  if (opts.fins) {
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Shape();
      s.moveTo(0, 0);
      s.lineTo(r * 1.6, -r * 0.3);
      s.lineTo(r * 1.6, r * 1.3);
      s.lineTo(0, r * 3.2);
      const f = new THREE.Mesh(
        new THREE.ExtrudeGeometry(s, { depth: r * 0.1, bevelEnabled: false }),
        grey,
      );
      f.position.set(0, 0, -r * 0.05);
      const p = new THREE.Group();
      p.add(f);
      f.position.x = r * 0.98;
      p.rotation.y = (i * Math.PI) / 2 + Math.PI / 4;
      g.add(p);
    }
  }
  if (opts.pins !== undefined) {
    // two pins and four grid fins near the top of the booster
    for (const s of [-1, 1]) {
      const pin = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.4), steel);
      pin.position.set(s * (r + 0.55), opts.pins, 0);
      g.add(pin);
      const web = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.2, 1.6), grey);
      web.position.set(s * (r + 0.35), opts.pins + 1.1, 0);
      g.add(web);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3.2, 4.4), grey);
      fin.position.set(
        Math.cos(a) * (r + 1.4),
        sections[0] - 3,
        Math.sin(a) * (r + 1.4),
      );
      fin.rotation.y = -a;
      g.add(fin);
    }
  }
  return g;
}
/** One of the crew, as they stand in the game (1.44 m). */
let nth = 0;
function person(turn = 0) {
  const who = roster();
  const m = new CrewModel(who[nth++ % who.length]);
  m.filmPose(0, [0, 0, 0]);
  const g = new THREE.Group();
  g.add(m.group);
  g.rotation.y = turn;
  return g;
}
/** The tower's plan for a ship h m tall that is a plain cylinder. */
function standIn(h: number, r: number): TowerPlan {
  const S = 1.2;
  const zc = -(r + 6 + S);
  return {
    h,
    r,
    S,
    zc,
    H: h + 5,
    walk: {
      y: h * 0.86,
      px: -(r + 0.9 + 0.8),
      pz: zc + 1.5,
      yaw: 0,
      L: 4.7,
      zr: 2.7,
      swing: -1,
      ext: null,
    },
    hold: { y: 2, r, under: false, at: [Math.PI / 4, (5 * Math.PI) / 4] },
    open: { x: 2, z: 2 },
    hull: [{ y0: 0, y1: h, r }],
    fuel: [h * 0.26, h * 0.6],
    crewed: true,
  };
}
/** What today's pad and tower are: the concrete deck of the base, its ways, and the service tower for a 60 m ship. */
function oldPad(h = 60, r = 4.5, withShip = true) {
  const g = new THREE.Group();
  const deck = createLaunchPad();
  deck.rotation.z = Math.PI / 2;
  g.add(deck);
  g.add(new THREE.Mesh(approach(PAD_KINDS[2]).geo, solid));
  const plan = standIn(h, r);
  const gear = new PadGear();
  gear.setVehicle(plan, PAD_KINDS[2]);
  gear.update(null, 0, 0);
  g.add(gear.group);
  if (withShip) g.add(rocket(r, [h * 0.45, h * 0.55 - r * 2.6]));
  return g;
}
const lampSprites: { sp: THREE.Sprite; uI: { value: number } }[] = [];
let sites: PadModel[] = [];
const parts: THREE.Object3D[] = [];
function clear() {
  for (const o of parts) world.remove(o);
  parts.length = 0;
  lampSprites.length = 0;
  for (const s of sites) s.dispose();
  sites = [];
}
function lights(s: PadModel, group: THREE.Object3D) {
  for (const [x, y, z] of s.lamps) {
    const l = glare(0xfff1d6, 16);
    l.sp.position.set(x, y, z);
    group.add(l.sp);
    lampSprites.push(l);
  }
  for (const [x, y, z] of s.beacons) {
    const l = glare(0xff2a1a, 14);
    l.sp.position.set(x, y, z);
    group.add(l.sp);
    lampSprites.push(l);
  }
}
function add<T extends THREE.Object3D>(
  o: T,
  at: [number, number, number] = [0, 0, 0],
  turn = 0,
) {
  o.position.set(...at);
  o.rotation.y = turn;
  world.add(o);
  o.traverse((m) => {
    if (m instanceof THREE.Mesh && m.geometry.type !== "PlaneGeometry")
      m.castShadow = m.receiveShadow = true;
  });
  parts.push(o);
  return o;
}
function put(s: PadModel, at: [number, number, number] = [0, 0, 0], turn = 0) {
  sites.push(s);
  add(s.group, at, turn);
  return s;
}
const BIG = { height: 100, r: 4.5, fuel: [26, 58, 88], crew: 94 };
const state: {
  tower?: Tower;
  catcher?: Tower;
  mast?: Mast;
  heavy?: PadModel;
  ship?: THREE.Group;
  far: boolean;
} = { far: false };

/** A design of the heavy pad with the tower; where the ship is: ?ship=pad (standing on it), lift (on the hook over it), swing, dock (coming down on the transport). */
let where = new URLSearchParams(location.search).get("ship") ?? "pad";
function design(of: () => HeavyPad) {
  const pad = put(of()) as HeavyPad;
  const up = pad.stand - pad.deck - 1.6;
  const t = put(
    heavyTower({
      ...BIG,
      height: BIG.height + up,
      fuel: BIG.fuel.map((y) => y + up),
      crew: BIG.crew + up,
    }),
    [0, pad.deck, 0],
  ) as Tower;
  const { y, out } = pad.dock;
  const top = y + CRAWLER;
  const far = -TOWER_Z;
  const high = Math.max(pad.stand, top) + 4;
  const [r, a, at] = (
    {
      pad: [far, 0, pad.stand],
      lift: [far, 0, high],
      swing: [far + (out - far) / 2, Math.PI / 4, high],
      dock: [out, Math.PI / 2, top + 0.6],
    } as Record<string, [number, number, number]>
  )[where];
  const x = -Math.sin(a) * r;
  const z = TOWER_Z + Math.cos(a) * r;
  const ship = rocket(4.5, [44, 42]);
  add(ship, [x, at, z]);
  put(crawler(), [-out, y, TOWER_Z]);
  if (where === "pad") t.hold(24, 1.2, BIG.height);
  else {
    for (const p of [t.crew, ...t.fuel]) p(1);
    // a yoke over the nose, held by lugs on the ship's shoulders
    const nose = at + 86 + 11.7;
    const yoke = new THREE.Group();
    const bar = (p: THREE.Vector3, q: THREE.Vector3, w: number) => {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(w, w, p.distanceTo(q), 8),
        dark,
      );
      m.position.copy(p).add(q).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        q.clone().sub(p).normalize(),
      );
      yoke.add(m);
    };
    for (const s of [-1, 1]) {
      const end = new THREE.Vector3(5 * s, nose + 1, 0);
      bar(new THREE.Vector3(0, nose + 1, 0), end, 0.45);
      bar(end, new THREE.Vector3(5 * s, at + 84, 0), 0.12);
      bar(end, new THREE.Vector3(0, nose + 5, 0), 0.12);
      bar(
        new THREE.Vector3(4.4 * s, at + 84, 0),
        new THREE.Vector3(5.3 * s, at + 84, 0),
        0.4,
      );
    }
    add(yoke, [x, 0, z], -a);
    t.hold(r, a, nose + 5 - pad.deck);
  }
  add(person(), [-6, pad.deck, 11.5]);
  add(person(0.5), [-13, 0, 66]);
  add(person(-0.4), [-11.4, 0, 66.8]);
  add(person(0.8), [-out - 6, y, TOWER_Z + 11]);
  add(ground(false), [0, 0, 0]);
}

/** The ring pad with the catch tower and the crew's way up inside it. ?ship=pad (crew aboard, arms parked), catch (a booster coming down between open arms), caught. */
function crewed() {
  const kind = PAD_KINDS[4];
  const pad = new THREE.Group();
  pad.add(new THREE.Mesh(approach(kind).geo, solid));
  add(pad, [0, kind.raise, 0]);
  const r = 1.85;
  const hatchY = 35.2;
  const pin = 24;
  const way = crewRoute(
    {
      ...standIn(48, r),
      walk: {
        ...standIn(48, r).walk,
        y: hatchY,
        px: -(r + 0.92),
        pz: -(r + 5.7),
        ext: { hz: r + 5.7, end: 0, lip: 0.14, to: 1 },
      },
    },
    kind,
  )!;
  const t = put(
    heavyTower(
      {
        height: 70,
        r,
        fuel: [12, 27],
        crew: hatchY,
        route: way,
        below: kind.raise,
      },
      true,
    ),
    [0, kind.raise, 0],
  ) as Tower;
  state.catcher = t;
  t.crane.turn(1);
  const { bridge, lift } = t.way!;
  const c = t.catcher!;
  const at = (y: number) => c.carriage((y - c.low) / (c.high - c.low));
  const flying = where === "catch" || where === "caught";
  const floor = kind.raise;
  if (!flying) {
    const ship = rocket(r, [20, 14.2], { fins: true });
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.7, 1.1), dark);
    door.position.set(-r, hatchY + 0.9, 0);
    ship.add(door);
    add(ship, [0, floor, 0]);
    at(58);
    c.jaws(-1.6);
    lift(hatchY);
    const stand = (p: THREE.Vector3, turn: number, side = 0) =>
      add(person(turn), [p.x, p.y + floor, p.z + side]);
    stand(new THREE.Vector3(3, 0, way.zc), -Math.PI / 2, 0.5);
    stand(new THREE.Vector3(5, 0, way.zc), -Math.PI / 2, -0.4);
    stand(new THREE.Vector3(-7.4, way.y, way.zc), 0);
    const on = (f: number) =>
      new THREE.Vector3(
        way.px + (way.cabin.x - way.px) * f,
        way.y,
        way.pz + (way.cabin.z - way.pz) * f,
      );
    stand(on(0.5), way.yaw);
  } else {
    const low = 20;
    const drop = where === "caught" ? 0 : 16;
    const ship = rocket(r, [26], { pins: pin });
    add(ship, [0, floor + low + drop, 0]);
    at(low + pin - c.top - 0.4);
    c.jaws(drop ? 0.35 : 1);
    bridge(1);
    lift(0.22);
    for (const f of t.fuel) f(1);
  }
  add(person(), [-20, 0.12, 30]);
  add(person(0.5), [-18.4, 0.12, 30.6]);
  add(ground(false), [0, 0, 0]);
}

/** A stock ship on a heavy pad, with the gear as the game puts it up: show("fit:Colossus:3"), 2 the big pad, 3 the terraces, 4 the ring. */
function fit(name: string, level: number) {
  const kind = PAD_KINDS[level];
  const c = compile(STOCK.find((s) => s.craft.name === name)!.craft);
  add(new THREE.Mesh(approach(kind).geo, solid), [0, kind.raise, 0]);
  const plan = towerPlan(c);
  const gear = new PadGear();
  gear.setVehicle(plan, kind);
  gear.connect();
  add(gear.group, [0, kind.raise, 0]);
  const ship = new RocketView(c);
  const foot = ship.inGroup([0, c.bottomStowed[0], 0]).y;
  add(ship.group, [0, kind.raise - foot, 0], Math.PI / 2 + padTurn(c.parts)); // (its hatch toward −X)
  ship.openDoors(1);
  Object.assign(state, { gear, fitted: ship });
  const way = crewRoute(plan, kind);
  if (!way) return void add(ground(false), [0, 0, 0]);
  const at = (x: number, y: number, z: number, turn: number) =>
    add(person(turn), [way.flip * x, kind.raise + y, z]);
  at(3, 0, way.zc + 0.4, (-way.flip * Math.PI) / 2);
  if (way.crewed) at(way.cabin.x - 0.3, way.y, way.cabin.z - 0.5, way.yaw);
  add(ground(false), [0, 0, 0]);
}
const scenes: Record<string, () => void> = {
  /** The heavy pad, its tower and a large rocket. */
  heavy() {
    const build = state.far ? coarsely : <T>(f: () => T) => f();
    state.heavy = put(build(heavyPad));
    const t = put(
      build(() => heavyTower(BIG)),
      [0, HEAVY_PAD.raise, 0],
    ) as Tower;
    state.tower = t;
    const ship = rocket(4.5, [44, 42], { fins: true });
    add(ship, [0, HEAVY_PAD.stand, 0]);
    state.ship = ship;
    add(person(), [-12, HEAVY_PAD.raise, -14]);
    add(person(), [14, HEAVY_PAD.raise, 13]);
    add(person(), [30, 0, 62]);
    add(person(), [31.5, 0, 62.5]);
    add(ground(), [0, 0, 0]).position.y = 0;
  },
  /** The mast on the steel deck pad, with a small rocket. */
  mast() {
    const pad = new THREE.Group();
    pad.add(new THREE.Mesh(approach(PAD_KINDS[1]).geo, solid));
    add(pad, [0, PAD_KINDS[1].raise, 0]);
    const m = put(mast(26, 0.9), [0, PAD_KINDS[1].raise, 0]) as Mast;
    state.mast = m;
    const ship = rocket(0.9, [9, 7], { fins: true });
    add(ship, [0, PAD_KINDS[1].raise + 1.2, 0]);
    add(
      new THREE.Mesh(
        new THREE.CylinderGeometry(2.2, 2.4, 1.2, 28),
        new THREE.MeshStandardMaterial({
          color: 0x5a6168,
          roughness: 0.5,
          metalness: 0.5,
        }),
      ),
      [0, PAD_KINDS[1].raise + 0.6, 0],
    );
    add(person(), [-4, PAD_KINDS[1].raise, -1.5]);
    add(ground(), [0, 0, 0]);
  },
  /** The catch tower with a booster, on the heavy pad. */
  catch() {
    state.heavy = put(heavyPad());
    const t = put(heavyTower({ ...BIG, fuel: [84], crew: 92 }, true), [
      0,
      HEAVY_PAD.raise,
      0,
    ]) as Tower;
    state.catcher = t;
    const pin = 40;
    const ship = rocket(4.5, [44], { pins: pin });
    state.ship = ship;
    add(ship, [0, HEAVY_PAD.stand, 0]);
    add(ground(), [0, 0, 0]);
    t.catcher!.jaws(0);
    t.catcher!.carriage(
      (HEAVY_PAD.stand -
        HEAVY_PAD.raise +
        pin -
        t.catcher!.top -
        0.4 -
        t.catcher!.low) /
        (t.catcher!.high - t.catcher!.low),
    );
  },
  /** All pads side by side, with a ship of the size each is for. */
  sizes() {
    const slab = new THREE.Mesh(approach(PAD_KINDS[0]).geo, solid);
    add(slab, [-150, PAD_KINDS[0].raise, 0]);
    add(rocket(0.6, [5, 4]), [-150, PAD_KINDS[0].raise, 0]);
    const field = new THREE.Mesh(approach(PAD_KINDS[1]).geo, solid);
    add(field, [-105, PAD_KINDS[1].raise, 0]);
    add(rocket(0.9, [9, 7], { fins: true }), [
      -105,
      PAD_KINDS[1].raise + 1.2,
      0,
    ]);
    add(oldPad(), [-30, PAD_KINDS[2].raise, 0]);
    put(heavyPad(), [135, 0, 0]);
    put(heavyTower(BIG), [135, HEAVY_PAD.raise, 0]);
    add(rocket(4.5, [44, 42], { fins: true }), [135, HEAVY_PAD.stand, 0]);
    add(person(), [-146, PAD_KINDS[0].raise, 3]);
    add(person(), [-100, PAD_KINDS[1].raise, 4]);
    add(person(), [-30, PAD_KINDS[2].raise, 14]);
    add(person(), [135, HEAVY_PAD.raise, 14]);
    add(ground(false), [0, 0, 0]);
  },
  fork: () => design(forkPad),
  crewed,
  /** As it is on the lowest graphics level. */
  light: () => coarsely(crewed, LIGHT),
  /** Today's pad and the heavy one next to each other, each with its ship and crew. */
  beside() {
    add(oldPad(), [-105, PAD_KINDS[2].raise, 0]);
    today = [
      [-125, 20],
      [-85, 20],
      [-125, -20],
      [-85, -20],
    ];
    put(heavyPad(), [70, 0, 0]);
    put(heavyTower(BIG), [70, HEAVY_PAD.raise, 0]);
    add(rocket(4.5, [44, 42], { fins: true }), [70, HEAVY_PAD.stand, 0]);
    add(person(), [-93, PAD_KINDS[2].raise, 15]);
    add(person(), [-91, PAD_KINDS[2].raise, 15.5]);
    add(person(), [48, HEAVY_PAD.raise, 30]);
    add(person(0.6), [49.6, HEAVY_PAD.raise, 30.6]);
    add(person(), [-12, 0, 66]);
    add(person(-0.7), [-10.4, 0, 66.6]);
    add(ground(false), [0, 0, 0]);
  },
  /** Today's pad and tower alone, for the counts. */
  old() {
    add(oldPad(60, 4.5, false), [0, PAD_KINDS[2].raise, 0]);
  },
  /** The new heavy pad and tower without ships and ground. */
  fresh() {
    const build = state.far ? coarsely : <T>(f: () => T) => f();
    put(build(heavyPad));
    put(
      build(() => heavyTower(BIG)),
      [0, HEAVY_PAD.raise, 0],
    );
  },
};
let current = "";
function show(name: string) {
  clear();
  current = name;
  today = [];
  const [, ship, level] = name.split(":");
  if (ship) fit(ship, Number(level));
  else scenes[name]();
  setNight(night);
}
let night = 0;
function setNight(v: number) {
  night = v;
  NIGHT.value = v;
  sun.intensity = lerp(3.2, 0.12, v);
  sky.intensity = lerp(1.7, 0.3, v);
  scene.background = DAY.clone().lerp(new THREE.Color(0x070b16), v);
  for (const l of lampSprites) l.sp.removeFromParent();
  lampSprites.length = 0;
  if (v > 0) for (const s of sites) lights(s, s.group);
  for (const l of lampSprites) l.uI.value = v;
  for (const l of floods) l.removeFromParent();
  floods.length = 0;
  if (v > 0) {
    for (const [x, z] of today) {
      const f = new THREE.SpotLight(0xfff1d6, 4e3, 200, 0.9, 0.6, 2);
      f.position.set(x * 1, 10, z * 1.6);
      f.target.position.set(-105, 32, 0);
      world.add(f, f.target);
      floods.push(f, f.target);
    }
    // floodlights on the ship, as the lamp posts and the tower would give (only here, to see it by)

    for (const s of sites)
      for (const [x, y, z] of s.lamps.filter(
        (l) => Math.abs(l[0]) > 40 && Math.abs(l[2]) > 20 && l[1] > 20,
      )) {
        const f = new THREE.SpotLight(0xfff1d6, 9e3, 400, 0.5, 0.6, 2);
        f.position.set(x, y + s.group.position.y, z);
        f.position.x += s.group.position.x;
        f.target.position.set(s.group.position.x, 55, 0);
        world.add(f, f.target);
        floods.push(f, f.target);
      }
  }
}
/** Lamps of what is there today, which the game lights itself: near its corners, x and z. */
let today: [number, number][] = [];
const floods: THREE.Object3D[] = [];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function cam(
  pos: [number, number, number],
  look: [number, number, number],
  fov = 50,
) {
  camera.position.set(...pos);
  controls.target.set(...look);
  camera.fov = fov;
  camera.updateProjectionMatrix();
  controls.update();
}
function size(w: number, h: number) {
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
size(1600, 900);
function frame() {
  controls.update();
  renderer.render(scene, camera);
  const r = renderer.info.render;
  info.textContent = `${current}${night ? " (night)" : ""}  draws ${r.drawCalls}  triangles ${r.triangles}`;
}
void renderer.setAnimationLoop(frame);

/** Draw calls and triangles of what is in the scene now, as seen from the camera. */
async function stats() {
  await new Promise((r) => setTimeout(r, 400));
  renderer.render(scene, camera);
  const r = renderer.info.render;
  return { drawCalls: r.drawCalls, triangles: r.triangles };
}
/** The same design with its ship somewhere else. */
function ship(at: string) {
  where = at;
  show(current);
}
/** The picture as a PNG data URL, sent to the little receiver the script that takes the pictures runs. */
async function shot(name: string) {
  await renderer.compileAsync(scene, camera);
  await new Promise((r) => setTimeout(r, 700));
  renderer.render(scene, camera);
  await new Promise((r) => setTimeout(r, 300));
  renderer.render(scene, camera);
  const url = canvas.toDataURL("image/png");
  const res = await fetch(`http://localhost:5198/${name}`, {
    method: "POST",
    body: url,
  });
  return res.status;
}
Object.assign(window, {
  pads: {
    show,
    ship,
    cam,
    setNight,
    stats,
    shot,
    size,
    state,
    scene,
    camera,
    controls,
    renderer,
    THREE,
    scenes,
  },
});
const q = new URLSearchParams(location.search);
show(q.get("m") ?? "heavy");
if (q.get("night")) setNight(1);
