import * as THREE from "three/webgpu";
import { Q } from "../quality";
import { float, instancedDynamicBufferAttribute, uniform } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  CELL,
  ROAD,
  buildingOf,
  front,
  gateOf,
  halfOf,
  isMod,
  isRunway,
  isStrip,
  layOut,
  plot,
  roofsOf,
  taxiRect,
  wallsOf,
  type Built,
  type BuildingKind,
  type OwnKind,
  type Spot,
} from "../terrain/base";
import {
  PAD_KINDS,
  inMiddle,
  isPad,
  type PadKind,
  padFor,
  berthOf,
  fromPad,
  levelAt,
  runwayOf,
  type Placed,
  type PadBuilding,
  type RunwayKind,
} from "../terrain/sites";
import { surfaceHeight } from "../terrain/height";
import { alike, norm } from "../sim/vec";
import { BODIES } from "../sim/bodies";
import { toFx } from "./fx";
import { freeObjects } from "./free";
import {
  blocksIn,
  blocksOfPad,
  cornersOf,
  postOf,
  type Corners,
  type Hidden,
} from "./hidden";
import {
  GHOST,
  Kit,
  NIGHT,
  TAR,
  approach,
  LIGHT,
  MID,
  coarsely,
  ghostMat,
  isCoarse,
  modelOf,
  post,
  solid,
  tarmac,
  type Door,
  type Lamp,
  type Model,
  type Turning,
} from "./buildings";
import { DIRT, GRAVEL, SOLID_IN, paint, soils2, solidFirst } from "./camp";
import { modBuilding, modRunway } from "./modBuildings";
import { glare } from "./padGear";
import type { NearLamp } from "./lampPool";
import { crewRoute, heavyFrame } from "../sim/tower";
import { heavyTower } from "./launchTowers";
import { HILL } from "../terrain/hill";
import { RING } from "../terrain/ring";
import { winchOf } from "../terrain/winch";
import {
  RunwayLights,
  bend,
  lightRunways,
  sag,
  runwayDeck,
  runwayOutfit,
  runwayPlace,
  runwaySample,
  signBoards,
  taxiways,
  type Berth,
  type Light,
  type Outfit,
} from "./runway";
import { caster } from "./merge";
import { FROM, Sectioned, sections, type Sections } from "./detail";
import { posterPaper } from "./shack";

/**
 * The buildings and roads round a launch pad (terrain/base.ts says where, render/buildings.ts what they look like).
 * Built in the gear's frame (x north, y up from the deck, z east).
 */
/** What there is of a heavy pad beside its tower, its deck at 0, and how high that is over the ground. */
function wayOf(b: Built) {
  const pad = padFor([{ kind: b.kind }]);
  const way =
    Q().pads === "light" ? coarsely(() => approach(pad), LIGHT) : approach(pad);
  return { ...way, raise: pad.raise };
}
/** The heavy pad as a picture shows it: with its tower. */
function padSample(kind: BuildingKind) {
  const pad = padFor([{ kind }]);
  const g = new THREE.Group();
  const r = 2;
  const ship = {
    h: 56,
    r,
    hull: [{ y0: 0, y1: 56, r }],
    crewed: true,
    walk: {
      y: 48,
      px: 0,
      pz: 0,
      yaw: 0,
      L: 0,
      zr: 0,
      swing: 1,
      ext: null,
    },
  };
  const t = heavyTower({
    height: heavyFrame(ship).H,
    mast: heavyFrame(ship).mast,
    r,
    fuel: [20, 42],
    crew: 0,
    route: crewRoute(ship, pad) ?? undefined,
  });
  t.crane.turn(0.8);
  g.add(new THREE.Mesh(approach(pad).geo.clone(), solid), t.group);
  g.position.y = pad.raise;
  return g;
}
/** One building, standing on the ground (y 0), its front to +z. */
export function buildBuilding(
  kind: BuildingKind,
  ghost = false,
  open = 0,
  green = true,
): THREE.Group {
  if (isMod(kind)) {
    const g = modBuilding(kind, ghost);
    const { runway } = buildingOf(kind);
    // Of a runway a short sample, small enough for its picture.
    if (runway) {
      const k = Math.min(1, 30 / runway.wide);
      const along = k * Math.min(1, (5 * runway.wide) / runway.long);
      if (runway.across) g.scale.set(k, k, along);
      else g.scale.set(along, k, k);
    }
    return g;
  }
  if (isRunway({ kind })) return runwaySample(kind as RunwayKind);
  const g = new THREE.Group();
  if (isPad({ kind })) {
    g.add(padSample(kind));
    if (!ghost) return g;
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = ghostMat;
    });
    toFx(g);
    return g;
  }
  const m = modelOf(kind as House);
  const mesh = (geo: THREE.BufferGeometry) => {
    const o = new THREE.Mesh(geo, ghost ? ghostMat : solid);
    o.castShadow = o.receiveShadow = !ghost;
    return o;
  };
  g.add(mesh(m.still));
  if (m.boards && !ghost) g.add(new THREE.Mesh(m.boards, paint()));
  if (m.ground && !ghost) {
    const o = new THREE.Mesh(m.ground, soils2(green));
    o.receiveShadow = true;
    g.add(o);
  }
  for (const t of m.turning) {
    const o = mesh(t.geo);
    o.position.set(...t.at);
    o.rotation.y = t.phase;
    o.userData.sweep = t;
    g.add(o);
  }
  if (m.gauge) {
    const o = mesh(m.gauge.geo);
    o.position.set(...m.gauge.at);
    o.userData.gauge = true;
    g.add(o);
  }
  for (const d of m.doors) {
    const o = mesh(d.geo);
    o.userData.door = d;
    slide(o, d, open);
    g.add(o);
  }
  if (ghost) toFx(g);
  return g;
}

/** All of a building as one shape, its doors shut or open (its dishes looking straight ahead). */
function whole(m: Model, open: boolean) {
  const rest = movable(m, open, true);
  const still = m.still.clone();
  if (!rest) return still;
  const made = mergeGeometries([still, rest]);
  still.dispose();
  rest.dispose();
  return made;
}
/** What of it moves: its gauge, its doors, and with `turning` its dishes. */
function movable(m: Model, open: boolean, turning: boolean) {
  const all: THREE.BufferGeometry[] = [];
  const put = (
    g: THREE.BufferGeometry,
    [x, y, z]: readonly [number, number, number],
    sy = 1,
  ) => all.push(g.clone().scale(1, sy, 1).translate(x, y, z));
  if (m.gauge) put(m.gauge.geo, m.gauge.at);
  if (turning)
    for (const t of m.turning) {
      put(t.geo, [0, 0, 0]);
      all[all.length - 1].rotateY(t.phase).translate(...t.at);
    }
  const s = open ? 1 : 0;
  for (const d of m.doors)
    put(
      d.geo,
      [d.at[0] + d.go[0] * s, d.at[1] + d.go[1] * s, d.at[2] + d.go[2] * s],
      s ? d.left : 1,
    );
  if (!all.length) return null;
  const made = mergeGeometries(all);
  for (const g of all) g.dispose();
  return made;
}
/** The detail of each level further off (render/detail.ts). */
const PLAINER = [MID, LIGHT];
const cuts = new Map<string, Sections>();
/** A thing's levels, cut up; made once for all of a kind. */
function cutOf(key: string, make: () => Sections) {
  let s = cuts.get(key);
  if (!s) cuts.set(key, (s = make()));
  return s;
}
/** A building's: near by its doors, dishes and gauges are drawn by themselves, further off with the rest. */
const houseCut = (kind: House, open: boolean) =>
  cutOf(`${kind} ${open}`, () => {
    const models = PLAINER.map((d) => coarsely(() => modelOf(kind), d));
    return sections(
      [modelOf(kind), ...models].map((m) => m.still),
      [null, ...models.map((m, i) => movable(m, open, i > 0))],
    );
  });
/** The same of the ways up to a pad's deck. */
const wayCut = (pad: PadKind, light: boolean) =>
  cutOf(`way ${pad.level} ${pad.heavy} ${light}`, () =>
    sections(
      [0, ...PLAINER].map(
        (d) =>
          coarsely(
            () => approach(pad),
            light && pad.heavy ? Math.max(d, LIGHT) : d,
          ).geo,
      ),
    ),
  );
interface Standing extends Outfit {
  key: string;
  /** Its fittings with less detail, and all of them in sections. */
  plainer: () => THREE.BufferGeometry[];
  cut?: Sections;
}
/** Something that stands there, drawn as plainly as its distance allows. */
interface Leveled {
  mesh: THREE.Mesh;
  /** Of it in sections, made when some of it is first far enough off. */ cut: () => Sections;
  had?: Sectioned;
  /** What moves by itself, and what of that goes on turning a little further off. */ moving: THREE.Object3D[];
  /** Its doors, while they are on their way. */ ajar?: {
    now: number;
    to: number;
  };
}

function cut(x: Leveled) {
  x.had = new Sectioned(x.cut());
  x.mesh.geometry = x.had.geometry;
}

/** A door, open: 0 shut .. 1 open. */
function slide(o: THREE.Object3D, d: Door, open: number) {
  const s = open * open * (3 - 2 * open);
  o.position.set(
    d.at[0] + d.go[0] * s,
    d.at[1] + d.go[1] * s,
    d.at[2] + d.go[2] * s,
  );
  o.scale.y = 1 + (d.left - 1) * s;
}

/** A door on a hinge, open: 0 shut .. 1 open, out of the building. */
function swing(o: THREE.Object3D, open: number) {
  o.rotation.y = -1.75 * open * open * (3 - 2 * open);
}

// Lamp glares go on and off together, whatever site they are at.
const MOST_GLOWS = 512;
const LAMPS = uniform(0);
const REDS = uniform(0);
/** Every glow of one kind at one site, in a single draw. */
class Glows {
  private readonly at = new THREE.InstancedBufferAttribute(
    new Float32Array(MOST_GLOWS * 3),
    3,
  );
  readonly sp: THREE.Sprite;
  constructor(color: number, size: number, uI: typeof LAMPS) {
    this.sp = glare(color, 1, uI).sp;
    const m = this.sp.material as unknown as THREE.SpriteNodeMaterial;
    m.positionNode = instancedDynamicBufferAttribute(this.at);
    m.scaleNode = float(size);
    this.sp.frustumCulled = false;
    this.sp.visible = false;
  }
  set(list: Lamp[]) {
    const n = Math.min(MOST_GLOWS, list.length);
    for (let i = 0; i < n; i++)
      this.at.setXYZ(i, list[i][0], list[i][1], list[i][2]);
    this.at.needsUpdate = true;
    this.sp.count = Math.max(1, n);
    this.sp.visible = n > 0;
  }
}
/** Once a frame, for every site. night: 0 day .. 1 dark. */
export function lightBase(night: number, t: number) {
  NIGHT.value = night;
  LAMPS.value = 2.2 * night;
  lightRunways(night, t);
  REDS.value =
    night > 0.02
      ? 6 * Math.max(0, Math.sin((t % 2) * Math.PI)) ** 2 * night
      : 0;
}

/** A line along these corners with its turns rounded off, in steps of a few metres. */
function rounded(pts: Spot[], r: number): Spot[] {
  const out: Spot[] = [pts[0]];
  const unit = (a: Spot, b: Spot): Spot => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const to = (q: Spot) => {
    const p = out[out.length - 1];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.max(1, Math.round(l / 3)); // (lamplight falls off along it)
    if (l > 1e-3) {
      for (let i = 1; i <= n; i++)
        out.push([
          p[0] + ((q[0] - p[0]) * i) / n,
          p[1] + ((q[1] - p[1]) * i) / n,
        ]);
    }
  };
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const u = unit(a, b);
    const v = unit(b, c);
    const R = Math.min(
      r,
      Math.hypot(b[0] - a[0], b[1] - a[1]) / 2,
      Math.hypot(c[0] - b[0], c[1] - b[1]) / 2,
    );
    to([b[0] - u[0] * R, b[1] - u[1] * R]);
    for (let k = 1; k <= 8; k++) {
      const t = (k / 8) * (Math.PI / 2);
      const f = 1 - Math.sin(t);
      const g = 1 - Math.cos(t);
      out.push([
        b[0] - u[0] * R * f + v[0] * R * g,
        b[1] - u[1] * R * f + v[1] * R * g,
      ]);
    }
  }
  to(pts[pts.length - 1]);
  return out;
}
/** A strip of road along a line: its top at y, with sides down into the ground (on a small world it curves away under a straight road). */
function ribbon(
  line: Spot[],
  half: number,
  y: number,
  paint: (s: number, l: number) => number,
  inset = 0,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  const n = isCoarse() ? 1 : 4;
  const long = [0];
  for (let i = 1; i < line.length; i++) {
    long.push(
      long[i - 1] +
        Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]),
    );
  }
  const L = long[line.length - 1];
  const across = Array.from(
    { length: n + 1 },
    (_, k) => -half + (2 * half * k) / n,
  );
  // (And a line along it inset m in from each side, where asked for.)
  if (inset && n > 1) across.push(inset - half, half - inset);
  across.sort((a, b) => a - b);
  // The sides go down into the ground.
  across.unshift(across[0]);
  across.push(across[across.length - 1]);
  const W = across.length;
  line.forEach((p, i) => {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(line.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const rx = -(b[1] - a[1]) / l;
    const rz = (b[0] - a[0]) / l;
    across.forEach((u, k) => {
      pos.push(p[0] + rx * u, k % (W - 1) ? y : y - 0.6, p[1] + rz * u);
      lane.push(u, long[i], paint(long[i], L));
    });
    if (i) {
      for (let k = 0; k < W - 1; k++) {
        const q = (i - 1) * W + k;
        idx.push(q, q + 1, q + W, q + 1, q + W + 1, q + W);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("lane", new THREE.Float32BufferAttribute(lane, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}
/** The inside of a junction's corner, filled out to a curve of radius r. (x, z): the sharp corner; sx, sz: away from the roads. */
function corner(
  x: number,
  z: number,
  sx: number,
  sz: number,
  r: number,
  y: number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const at = (t: number): Spot => [
    x + sx * r * (1 - Math.sin(t)),
    z + sz * r * (1 - Math.cos(t)),
  ];
  for (let i = 0; i < 8; i++) {
    const a = at((i / 8) * (Math.PI / 2));
    const b = at(((i + 1) / 8) * (Math.PI / 2));
    const [p, q] = sx * sz > 0 ? [a, b] : [b, a];
    pos.push(x, y, z, p[0], y, p[1], q[0], y, q[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute(
    "lane",
    new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3),
  );
  g.computeVertexNormals();
  return g;
}

/** The roads: kerb and tarmac, round at the corners, with lamps along them. */
function roadMesh(
  list: Built[],
  lamps: Lamp[],
  R: number,
  green: boolean,
): THREE.Object3D | null {
  const pad = padFor(list);
  const track = pad.level < 2;
  const { roads } = layOut(list, pad);
  const k = new Kit();
  const tar = new Kit("lane");
  const links = new Map<string, Set<string>>();
  const spot = (s: string) => s.split(",").map(Number) as Spot;
  const link = (a: Spot, b: Spot) => {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const s = links.get(x.join()) ?? new Set();
      s.add(y.join());
      links.set(x.join(), s);
    }
  };
  // Every stretch of grid once, whoever's road it is, with the last bits to each front gate and up to the ramp.
  list.forEach((b, i) => {
    const way = roads[i];
    if (!way?.length) return;
    const gate = gateOf(b);
    const [dn, de] = gate.out;
    const p = way[0];
    const q = way[way.length - 1];
    const r = runwayOf(b.kind);
    const back = r ? r.plot[1] + CELL - r.tar[1] + 2 : gate.back; // a runway's: to under its shoulder
    link([p[0] - dn * back, p[1] - de * back], p);
    way.forEach((p, i) => {
      if (i) link(way[i - 1], p);
    });
    link(q, [q[0] - Math.sign(q[0]) * CELL, q[1]]);
  });
  if (!links.size) return null;
  // Stretches between ends and junctions, as their corners.
  const chains: Spot[][] = [];
  const seen = new Set<string>();
  const plain = (s: string) => links.get(s)!.size === 2;
  for (const [a, next] of links) {
    if (!plain(a)) {
      for (const b0 of next) {
        if (seen.has(`${a}|${b0}`)) continue;
        const way = [a];
        let was = a;
        let now = b0;
        for (;;) {
          seen.add(`${was}|${now}`);
          seen.add(`${now}|${was}`);
          way.push(now);
          if (!plain(now)) break;
          const on = [...links.get(now)!].find((x) => x !== was)!;
          was = now;
          now = on;
        }
        const pts = way.map(spot);
        chains.push(
          pts.filter(
            (p, i) =>
              !i ||
              i === pts.length - 1 ||
              (pts[i - 1][0] !== pts[i + 1][0] &&
                pts[i - 1][1] !== pts[i + 1][1]),
          ),
        );
      }
    }
  }
  const runs = chains.flatMap((c) =>
    c.slice(1).map((p, i): [Spot, Spot] => [c[i], p]),
  );
  if (track) return trackMesh(chains, pad.level ? GRAVEL : DIRT, R, green);
  // A lamp every so often, on the side nothing is on.
  const taxis = list.flatMap((b) => {
    const at = berthOf(list, b);
    return at ? [taxiRect(at)] : [];
  });
  const free = (n: number, e: number) =>
    !taxis.some(
      ([n0, n1, e0, e1]) =>
        n > n0 - 2 && n < n1 + 2 && e > e0 - 2 && e < e1 + 2,
    ) &&
    !runs.some(
      ([a, b]) =>
        n > Math.min(a[0], b[0]) - 4.4 &&
        n < Math.max(a[0], b[0]) + 4.4 &&
        e > Math.min(a[1], b[1]) - 4.4 &&
        e < Math.max(a[1], b[1]) + 4.4,
    ) &&
    !list.some((b) => {
      const [h, w] = plot(b);
      return Math.abs(n - b.n) < h + 0.5 && Math.abs(e - b.e) < w + 0.5;
    }) &&
    !(Math.abs(e + 13) < 8 && Math.abs(n) < 58);
  for (const [a, b] of runs) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u: Spot = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    for (let s = l < 16 ? l / 2 : 8; s < l; s += 24) {
      for (const side of [1, -1]) {
        const n = a[0] + u[0] * s - u[1] * 4.8 * side;
        const e = a[1] + u[1] * s + u[0] * 4.8 * side;
        if (
          !free(n, e) ||
          lamps.some(([x, , z]) => Math.hypot(x - n, z - e) < 12)
        )
          continue;
        post(k, lamps, n, e, 6, 0, 13);
        break;
      }
    }
  }
  const grey = 0x9b988f;
  const f = { rough: 0.95 };
  const half = ROAD / 2;
  chains.forEach((c, i) => {
    const line = rounded(c, 7);
    const up = (i % 8) * 0.002;
    const open = [c[0], c[c.length - 1]].map(
      (p) => links.get(p.join())!.size > 2,
    );
    // No paint across a junction.
    tar.add(
      ribbon(line, half, 0.12 + up, (s, l) =>
        (open[0] && s < 6.5) || (open[1] && l - s < 6.5) ? 0 : 1,
      ),
      TAR,
    );
    k.add(
      ribbon(line, half + 0.4, 0.06 + up, () => 0),
      grey,
      f,
    );
  });
  for (const [key, next] of links) {
    if (next.size < 3) continue;
    const [x, z] = spot(key);
    const has = (dx: number, dz: number) =>
      next.has([x + dx * CELL, z + dz * CELL].join());
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        if (has(sx, 0) && has(0, sz)) {
          tar.add(
            corner(x + sx * half, z + sz * half, sx, sz, 3.2, 0.121),
            TAR,
          );
          k.add(
            corner(x + sx * half, z + sz * half, sx, sz, 4.2, 0.061),
            grey,
            f,
          );
        }
      }
    }
  }
  // Where a runway's road comes onto it, it widens.
  for (const b of list) {
    if (isStrip(b)) {
      const [dn, de] = front(b.turn);
      const SHOULDER = runwayOf(b.kind)!.tar[1];
      for (const s of [-1, 1]) {
        const an = Math.abs(de) * s;
        const ae = Math.abs(dn) * s;
        const x = b.n + dn * SHOULDER + an * half;
        const z = b.e + de * SHOULDER + ae * half;
        tar.add(corner(x, z, an + dn, ae + de, 9, 0.121), TAR);
        k.add(
          corner(x + an * 0.4, z + ae * 0.4, an + dn, ae + de, 9.4, 0.061),
          grey,
          f,
        );
      }
    }
  }
  const out = new THREE.Group();
  for (const [kit, mat] of [
    [k, solid],
    [tar, tarmac],
  ] as const) {
    const m = new THREE.Mesh(bend(kit.done(lamps), R), mat);
    m.castShadow = mat === solid;
    m.receiveShadow = true;
    out.add(m);
  }
  for (const l of lamps) l[1] -= sag(l[0], l[2], R);
  return out;
}

/** The ways at a small base: what wheels have made of the ground, with no lamps and no kerb. */
function trackMesh(
  chains: Spot[][],
  of: number,
  R: number,
  green: boolean,
): THREE.Object3D {
  const k = new Kit("lane");
  const half = of === DIRT ? 2 : 2.8;
  chains.forEach((c, i) => {
    const line = rounded(c, 7);
    const g = ribbon(
      line,
      half + 0.5,
      0.07 + (i % 8) * 0.002,
      () => of,
      SOLID_IN,
    );
    const lane = g.attributes.lane;
    for (let q = 0; q < lane.count; q++) {
      const across = lane.getX(q);
      lane.setXYZ(q, half + 0.5 - Math.abs(across), across, of);
    }
    k.add(g, TAR);
  });
  const m = new THREE.Mesh(solidFirst(bend(k.done([]), R)), soils2(green));
  const out = new THREE.Group();
  m.receiveShadow = true;
  out.add(m);
  return out;
}

const DRAIN = 12;
const REFILL = 120; // s for a water tower to run dry, and to fill again
const OPENING = 4; // s for doors to open or shut
const FAR = 1500; // m: from here on a base is one plain mesh and its road
const HIGH = 8000; // m: from here on a building is a few boxes, and roads are too thin to see
/** What stands as a house does: no runway, and not the pad. */
type House = Exclude<OwnKind, RunwayKind | PadBuilding>;
/** What each looks like from there: its plot and its walls. */
const LOOK: Record<House, [plot: number, walls: number]> = {
  camp: [0x8a7350, 0xe0a070],
  field: [0x97907f, 0xa8785c],
  comms: [0x8c9276, 0xe2e2de],
  rigtent: [0x8b7a5e, 0xe2a874],
  shed: [0x8f8e88, 0xb4b8b6],
  hall: [0x8f8e88, 0xe4e3df],
  assembly: [0x8f8e88, 0xe4e3df],
  canvas: [0x8b7a5e, 0xd0c3a0],
  longhangar: [0x85847f, 0xe6e6e2],
  leanto: [0x8b7a5e, 0xa0958c],
  lab: [0x6f706f, 0xdfe5e6],
  hangar: [0x85847f, 0xe6e6e2],
  garage: [0x6f706f, 0xdcdbd6],
  depot: [0x75756f, 0xe4e4e0],
  solar: [0x8f8e88, 0x1f2f55],
  reactor: [0x8f8e88, 0xe6e6e2],
  mine: [0x8f8e88, 0xb9b4a8],
  plant: [0x8f8e88, 0xe6e6e2],
  habitat: [0x8f8e88, 0xe9e6dd],
  tower: [0x8f8e88, 0xe6e6e2],
  mission: [0x7d8a64, 0xe6e6e2],
  lounge: [0x7d8a64, 0xe9e6dd],
};
const MODS = [0x8f8e88, 0xc4c2bc];
/** The ramps and buildings as boxes, in the gear's frame: a dozen triangles each. */
function boxy(list: Built[], R: number): THREE.BufferGeometry {
  const { raise: PAD_RAISE, half: PAD_HALF, ramp, slab, heavy } = padFor(list);
  const RAMP = ramp ?? { L: 0, z0: 0, z1: 0 };
  const k = new Kit();
  const box = (b: readonly number[], color: number, place?: THREE.Matrix4) => {
    const g = new THREE.BoxGeometry(
      b[1] - b[0],
      b[3] - b[2],
      b[5] - b[4],
    ).translate((b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2);
    k.add(place ? g.applyMatrix4(place) : g, color);
  };
  const heavyBoxes = (
    heavy: PadKind["heavy"],
    drop: number,
    at?: THREE.Matrix4,
  ) => {
    const tub = (g: THREE.BufferGeometry, y: number, z: number) => {
      g.translate(0, y - drop, z);
      k.add(at ? g.applyMatrix4(at) : g, 0x9a978f);
    };
    if (heavy === "ring") {
      const { r, y, deck, apron } = RING;
      const { x, z0, z1 } = deck;
      box([-x, x, y - 1 - drop, y - drop, z0, z1], 0x8a9298, at);
      for (const [r1, y0, y1, z] of [
        [r, y - 2.4, y, 0],
        [apron.r, -1, 0.2, apron.z],
      ])
        tub(new THREE.CylinderGeometry(r1, r1, y1 - y0, 20), (y0 + y1) / 2, z);
    } else if (heavy) {
      for (const { r, y } of HILL.steps)
        tub(new THREE.CylinderGeometry(r, r, 3.5, 24), y - 1.75, HILL.z);
    }
  };
  if (heavy) heavyBoxes(heavy, PAD_RAISE);
  else if (slab || PAD_HALF < 20) {
    box(
      [
        -PAD_HALF,
        PAD_HALF,
        -PAD_RAISE - 0.5,
        slab ? slab - PAD_RAISE : 0,
        -PAD_HALF,
        PAD_HALF,
      ],
      slab ? 0xa5a29a : 0x6d747a,
    );
  }
  if (ramp) {
    for (const s of [-1, 1]) {
      const g = new THREE.BoxGeometry(RAMP.L, PAD_RAISE, RAMP.z1 - RAMP.z0);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++)
        if (p.getX(i) * s > 0 && p.getY(i) > 0) p.setY(i, -PAD_RAISE / 2);
      g.computeVertexNormals();
      k.add(
        g.translate(
          s * (PAD_HALF + RAMP.L / 2),
          -PAD_RAISE / 2,
          -(RAMP.z0 + RAMP.z1) / 2,
        ),
        0x9a978f,
      );
    }
  }
  const down = new THREE.Matrix4().makeTranslation(0, -PAD_RAISE, 0);
  for (const b of list) {
    if (isStrip(b) || inMiddle(b)) continue;
    if (isPad(b)) {
      heavyBoxes(padFor([{ kind: b.kind }]).heavy, PAD_RAISE, turned(b, R));
      continue;
    }
    const [x, z] = halfOf(b);
    const [lawn, wall] = isMod(b.kind) ? MODS : LOOK[b.kind as House];
    const place = turned(b, R).premultiply(down);
    box([-x, x, -1, 0.2, -z, z], lawn, place);
    // Whatever has a roof reaches down to the ground; walls too thin to see from there are left out.
    for (const [x0, x1, , y, z0, z1] of [
      ...roofsOf(b),
      ...wallsOf(b).filter((w) => w[1] - w[0] > 3 && w[5] - w[4] > 3),
    ]) {
      box([x0, x1, 0, y, z0, z1], wall, place);
    }
  }
  return k.done([]);
}
/** Where a building goes, standing on the ground, which curves away under the pad's level. */
const turned = (b: Built, R: number) => runwayPlace(b.n, b.e, b.turn, R);
const _eye = new THREE.Vector3();
/** Puts one in its place that doesn't move by itself, nor what it hangs from: updateWorldMatrix would leave it where it was last drawn. */
function placeNow(o: THREE.Object3D) {
  if (o.matrixAutoUpdate || !o.parent) return o.updateWorldMatrix(true, false);
  placeNow(o.parent);
  o.updateWorldMatrix(false, false, true);
}
/** Everything round one pad: the ways up to its deck, buildings and roads. Goes in the same turned frame as the launch gear. */
export class BaseView {
  readonly group = new THREE.Group();
  /** All there is from close by, and from far off (made when first seen from there). */
  private readonly near = new THREE.Group();
  private readonly far = new THREE.Group();
  private readonly farMods = new THREE.Group();
  private readonly high = new THREE.Mesh(new THREE.BufferGeometry(), solid);
  private readonly ground = new THREE.Group();
  /** Runways: their tarmac in full and plain (userData.plain), and their lights, which are seen from further than the rest. */
  private readonly strips = new THREE.Group();
  private readonly stripLights = new RunwayLights();
  /** The ways up to the deck, and the whole of a small pad. */
  private readonly way = new THREE.Mesh(new THREE.BufferGeometry(), solid);
  private readonly wayShadow = caster(
    new THREE.BufferGeometry(),
    THREE.BackSide,
  );
  private pad = PAD_KINDS[2];
  /** The site it is at. */
  site: Placed | null = null;
  /** What stands round each runway, for as long as it stays where it is. */
  private readonly outfits = new Map<string, Standing>();
  private readonly glows = new Glows(0xffe9c8, 2.2, LAMPS);
  private readonly reds = new Glows(0xff2a1a, 2.4, REDS);
  private list: Built[] = [];
  /** How often it has been made anew, and at which of them what is seen from afar was. */
  private made = 0;
  private farMade = 0;
  private highMade = 0;
  /** A copy of what set() was last given. */
  private last: object | null = null;
  /** How far each building's doors are open, 0..1, and where they are going. */
  private readonly ajar = new Map<string, { now: number; to: number }>();
  private roads: THREE.Object3D | null = null;
  private leveled: Leveled[] = [];
  private t = 0;
  /** still: nobody calls update(), so its doors don't slide but are where they belong at once. */
  constructor(private readonly still = false) {
    this.near.add(this.ground, this.glows.sp, this.reds.sp);
    this.far.visible = false;
    this.near.userData.casts = true; // (from afar too: render/keptShadow.ts)
    this.strips.add(this.stripLights.sp);
    this.high.visible = false;
    this.group.add(this.near, this.far, this.high, this.strips);
    this.way.castShadow = this.way.receiveShadow = true;
    this.near.add(this.way);
    // Its shadow is that of the plainer one: the same walls and decks, cut into fewer pieces.
    this.wayShadow.visible = false;
    this.near.add(this.wayShadow);
  }
  /** hand: the building being placed, and whether it can stand there. It is drawn as a ghost, its road as if it were built. */
  set(list: Built[], hand: { b: Built; ok: boolean } | null = null) {
    if (hand) GHOST.value.set(hand.ok ? 0x6be38f : 0xff5f56);
    const light = Q().pads === "light";
    // It is asked every frame, and mostly nothing has changed.
    const { body, dir } = this.site ?? {};
    const now = { body, dir, list, hand, light };
    if (alike(now, this.last)) return;
    this.last = structuredClone(now);
    this.made++;
    this.list = list;
    this.roads?.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    // (their materials live on, and would hold on to them)
    freeObjects(
      ...this.ground.children,
      ...this.strips.children.filter((o) => o !== this.stripLights.sp),
    );
    this.ground.clear();
    this.leveled = [];
    this.strips.clear();
    this.strips.add(this.stripLights.sp);
    const R = BODIES[this.site?.body ?? 0].radius;
    const lit: Light[] = [];
    const green = this.green;
    const pad = (this.pad = padFor(hand ? [...list, hand.b] : list));
    const PAD_RAISE = pad.raise;
    const way =
      light && pad.heavy ? coarsely(() => approach(pad), LIGHT) : approach(pad);
    this.way.geometry = way.geo;
    this.leveled.push({
      mesh: this.way,
      cut: () => wayCut(pad, light),
      moving: [],
    });
    // (what is round would show the corners of the other in its own shade)
    const flat = pad.level === 2 && !pad.heavy;
    this.way.castShadow = !flat;
    this.wayShadow.visible = flat;
    if (flat) this.wayShadow.geometry = coarsely(() => approach(pad), MID).geo;
    this.ground.position.y = this.strips.position.y = -PAD_RAISE;
    for (const [id, o] of this.outfits) {
      if (!list.some((b) => b.id === id)) {
        o.fittings.dispose();
        o.signs.dispose();
        o.taxis?.dispose();
        this.outfits.delete(id);
      }
    }
    const lamps: Lamp[] = [];
    this.roads = roadMesh(hand?.ok ? [...list, hand.b] : list, lamps, R, green);
    if (this.roads) this.ground.add(this.roads);
    const reds: Lamp[] = [];
    const p = new THREE.Vector3();
    const down = ([x, y, z]: Lamp): Lamp => [x, y - PAD_RAISE, z];
    for (const [b, ghost] of [
      ...list.map((b) => [b, false] as const),
      ...(hand ? [[hand.b, true] as const] : []),
    ]) {
      if (inMiddle(b)) continue; // (drawn as the way up to the deck, below)
      if (isPad(b)) {
        // One beside it: its tower is that of who draws the pads (render/pads.ts).
        const g = ghost ? buildBuilding(b.kind, true) : new THREE.Group();
        const way = wayOf(b);
        if (!ghost) {
          const m = new THREE.Mesh(way.geo, solid);
          m.position.y = way.raise;
          m.castShadow = m.receiveShadow = true;
          g.add(m);
          this.leveled.push({
            mesh: m,
            cut: () => wayCut(padFor([{ kind: b.kind }]), light),
            moving: [],
          });
          for (const [x, y, z, r] of way.lamps) {
            p.set(x, y + way.raise, z).applyMatrix4(turned(b, R));
            lamps.push([p.x, p.y, p.z, r]);
          }
        }
        turned(b, R).decompose(g.position, g.quaternion, g.scale);
        g.userData.built = b.id;
        this.ground.add(g);
        continue;
      }
      if (isMod(b.kind) && isStrip(b)) {
        const place = runwayPlace(b.n, b.e, b.turn, R);
        const g = modRunway(b.kind, R, ghost);
        place.decompose(g.position, g.quaternion, g.scale);
        this.strips.add(g);
        for (const [x, y, z] of (!ghost && buildingOf(b.kind).lamps) || []) {
          p.set(x, y - sag(x, z, R), z).applyMatrix4(place);
          lamps.push([p.x, p.y, p.z]);
        }
        continue;
      }
      if (isRunway(b)) {
        const place = runwayPlace(b.n, b.e, b.turn, R);
        const deck = runwayDeck(b.kind, R, b.turn, ghost, false, green);
        place.decompose(deck.position, deck.quaternion, deck.scale);
        this.strips.add(deck);
        if (!ghost) {
          const plain = runwayDeck(b.kind, R, b.turn, false, true, green);
          place.decompose(plain.position, plain.quaternion, plain.scale);
          plain.userData.plain = true;
          plain.visible = false;
          this.strips.add(plain);
        }
        if (ghost) {
          toFx(deck);
          continue;
        }
        const berths = list.flatMap((o): Berth[] => {
          const at = berthOf(list, o);
          return at?.runway === b ? [{ x: at.x, side: at.side }] : [];
        });
        const fit = this.outfit(b, R, place, berths);
        const bits = new THREE.Mesh(fit.fittings, solid);
        const boards = signBoards(fit);
        this.leveled.push({
          mesh: bits,
          cut: () => (fit.cut ??= sections([fit.fittings, ...fit.plainer()])),
          moving: [],
        });
        bits.castShadow = bits.receiveShadow = boards.receiveShadow = true;
        const taxis = taxiways(fit);
        if (taxis) {
          place.decompose(taxis.position, taxis.quaternion, taxis.scale);
          taxis.userData.always = true;
          this.strips.add(taxis);
        }
        for (const o of [bits, boards]) {
          place.decompose(o.position, o.quaternion, o.scale);
          this.ground.add(o);
        }
        // The radio shack's door, which swings out.
        const to = b.open ? 1 : 0;
        const a = (this.still ? null : this.ajar.get(b.id)) ?? { now: to, to };
        a.to = to;
        this.ajar.set(b.id, a);
        const door = new THREE.Group();
        place.decompose(door.position, door.quaternion, door.scale);
        door.userData.built = b.id;
        const leaf = new THREE.Mesh(fit.door.geo, solid);
        leaf.castShadow = leaf.receiveShadow = true;
        leaf.position.set(...fit.door.at);
        leaf.userData.swing = true;
        swing(leaf, a.now);
        const pictures = new THREE.Mesh(fit.door.posters, posterPaper());
        pictures.receiveShadow = true;
        pictures.position.copy(leaf.position);
        door.add(leaf, pictures);
        this.ground.add(door);
        lit.push(
          ...fit.lights.map((l) => ({
            ...l,
            at: l.at.clone().applyMatrix4(place),
            aim: l.aim?.clone().transformDirection(place),
          })),
        );
        continue;
      }
      const to = b.open ? 1 : 0;
      const a = (this.still ? null : this.ajar.get(b.id)) ?? { now: to, to };
      const m = isMod(b.kind) ? null : modelOf(b.kind as House);
      a.to = to;
      this.ajar.set(b.id, a);
      const g = buildBuilding(b.kind, ghost, a.now, green);
      turned(b, R).decompose(g.position, g.quaternion, g.scale);
      g.userData.built = b.id;
      if (!ghost && m) {
        const kind = b.kind as House;
        this.leveled.push({
          mesh: g.children[0] as THREE.Mesh,
          cut: () => houseCut(kind, !!b.open),
          moving: g.children.filter((o) => {
            const { sweep, gauge, door } = o.userData;
            return sweep || gauge || door;
          }),
          ajar: a,
        });
        for (const [from, to] of [
          [m.lamps, lamps],
          [m.beacons, reds],
        ]) {
          for (const [x, y, z] of from) {
            p.set(x, y, z).applyMatrix4(turned(b, R));
            to.push([p.x, p.y, p.z]);
          }
        }
      }
      if (!ghost && isMod(b.kind)) {
        for (const l of buildingOf(b.kind).lamps ?? []) {
          p.set(...l).applyMatrix4(turned(b, R));
          lamps.push([p.x, p.y, p.z]);
        }
      }
      this.ground.add(g);
    }
    this.stripLights.set(lit, R);
    this.glows.set([...lamps.map(down), ...way.lamps]);
    this.reds.set(reds.map(down));
    this.doors = "";
    this.near.traverse((o) => {
      if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh))
        o.userData.post = postOf(o.geometry as THREE.BufferGeometry);
    });
    // It stands where it stands: only what moves works out its place anew.
    for (const g of [this.ground, this.strips])
      for (const o of g.children)
        if (o !== this.stripLights.sp)
          o.traverse((x) => {
            x.updateMatrix();
            x.matrixAutoUpdate = false;
          });
  }
  /** Which doors were shut when it was last worked out what hides, and what does. */
  private doors = "";
  private solids: Corners[] = [];
  /** What stands here and can't be seen through goes to who leaves out what is behind it. on: it is in the picture. */
  hides(hidden: Hidden, on: boolean) {
    if (!on || this.high.visible) return hidden.behind([], this.group.matrix);
    const shut = (b: Built) => {
      const a = this.ajar.get(b.id);
      return !!a && !a.now && !a.to;
    };
    const doors = `${this.list.map((b) => +shut(b)).join("")}.`;
    if (doors !== this.doors) {
      this.doors = doors;
      const R = BODIES[this.site?.body ?? 0].radius;
      this.solids = this.list.flatMap((b) =>
        (isPad(b)
          ? blocksOfPad(padFor([{ kind: b.kind }]))
          : blocksIn(b.kind, shut(b))
        ).map((x) => cornersOf(x, inMiddle(b) ? undefined : turned(b, R))),
      );
    }
    this.ground.updateWorldMatrix(true, false);
    hidden.behind(this.solids, this.ground.matrixWorld);
  }
  /**
   * Seen from there (world axes), each building in as much detail as shows. k: how much a metre counts for (metreFor).
   * After from(), and once the base is where it belongs.
   */
  look(eye: THREE.Vector3, k: number) {
    if (!this.near.visible) return;
    const since = performance.now();
    for (const x of this.leveled) {
      placeNow(x.mesh);
      const at = x.mesh.worldToLocal(_eye.copy(eye));
      if (!x.had) {
        const { geometry: g } = x.mesh;
        if (!g.boundingBox) g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        const far = Math.hypot(
          ...(["x", "y", "z"] as const).map((c) =>
            Math.max(at[c] - min[c], max[c] - at[c]),
          ),
        );
        // (it takes some milliseconds: a few a frame, and not before some of it is far enough off)
        if (far * k < FROM[0] || performance.now() - since > 4) continue;
        cut(x);
      }
      const level = x.had!.look(at, k, !x.ajar || x.ajar.now === x.ajar.to);
      for (const o of x.moving)
        o.visible = !level || (level === 1 && !!o.userData.sweep);
    }
  }
  private outfit(
    b: Built & { kind: RunwayKind },
    R: number,
    place: THREE.Matrix4,
    berths: Berth[],
  ) {
    const s = this.site;
    const w = s && winchOf(s);
    const winch = w && s.built![w.strip].id === b.id ? w : undefined;
    const key = JSON.stringify([
      b.kind,
      s?.body,
      s?.dir,
      b.n,
      b.e,
      b.turn,
      berths,
      winch?.x,
      winch?.z,
    ]);
    const had = this.outfits.get(b.id);
    if (had?.key === key) return had;
    had?.fittings.dispose();
    had?.signs.dispose();
    had?.door.geo.dispose();
    had?.door.posters.dispose();
    had?.taxis?.dispose();
    const L = s ? levelAt(s, R) : R;
    const p = new THREE.Vector3();
    const ground = (x: number, z: number) => {
      if (!s) return 0;
      p.set(x, 0, z).applyMatrix4(place);
      return (
        surfaceHeight(
          s.body,
          norm(
            fromPad(s, [Math.sqrt(L * L - p.x * p.x - p.z * p.z), p.x, -p.z]),
          ),
          R,
        ) - s.ground
      );
    };
    const { green } = this;
    const make = () =>
      runwayOutfit(b.kind, R, b.turn, ground, berths, green, winch);
    const made: Standing = {
      ...make(),
      key,
      plainer: () => PLAINER.map((d) => coarsely(make, d).fittings),
    };
    this.outfits.set(b.id, made);
    return made;
  }
  /** Does anything grow at this site? */
  private get green() {
    return !!BODIES[this.site?.body ?? 0].atmosphere?.oxygen;
  }
  /** The lamps of its runways that can shine on what is there, in the scene. */
  lampsNear(at: THREE.Vector3): NearLamp[] {
    return this.group.parent?.visible ? this.stripLights.lampsNear(at) : [];
  }
  /** Seen from this far, m. */
  from(dist: number) {
    const high = dist > (this.high.visible ? HIGH * 0.9 : HIGH);
    const far = high || dist > (this.near.visible ? FAR : FAR * 0.9);
    if (high) this.makeHigh();
    else if (far) this.makeFar();
    this.far.visible = far && !high;
    this.high.visible = high;
    this.near.visible = !far;
    for (const o of this.strips.children) {
      if (o !== this.stripLights.sp)
        o.visible = o.userData.always || !!o.userData.plain === far;
    }
    this.stripLights.from(dist);
  }
  private makeHigh() {
    if (this.highMade === this.made) return;
    this.highMade = this.made;
    this.high.geometry.dispose();
    this.high.geometry = boxy(this.list, BODIES[this.site?.body ?? 0].radius);
  }
  /** While the loading view is up: what is else made as it is first seen from further off, and holds up that frame (a large building's 40 ms). */
  ahead() {
    const since = performance.now();
    this.makeFar();
    this.makeHigh();
    for (const x of this.leveled)
      if (!x.had && performance.now() - since < 50) cut(x);
  }
  /** What is drawn of it from further off. */
  get distant(): THREE.Object3D[] {
    return [this.far, this.high];
  }
  private makeFar() {
    if (this.farMade === this.made) return;
    this.farMade = this.made;
    this.farMods.removeFromParent(); // their models are shared
    this.far.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    freeObjects(...this.far.children, ...this.farMods.children);
    this.far.clear();
    this.farMods.clear();
    this.far.add(this.farMods);
    const R = BODIES[this.site?.body ?? 0].radius;
    coarsely(() => {
      const PAD_RAISE = this.pad.raise;
      const all = [approach(this.pad).geo.clone()];
      const road = roadMesh(this.list, [], R, this.green);
      for (const b of this.list) {
        if (isStrip(b) || inMiddle(b)) continue;
        if (isPad(b)) {
          const way = wayOf(b);
          all.push(
            way.geo
              .clone()
              .translate(0, way.raise - PAD_RAISE, 0)
              .applyMatrix4(turned(b, R)),
          );
          continue;
        }
        const place = turned(b, R).premultiply(
          new THREE.Matrix4().makeTranslation(0, -PAD_RAISE, 0),
        );
        if (isMod(b.kind)) {
          const g = modBuilding(b.kind);
          place.decompose(g.position, g.quaternion, g.scale);
          this.farMods.add(g);
          continue;
        }
        const m = modelOf(b.kind as House);
        all.push(whole(m, !!b.open).applyMatrix4(place));
        if (m.ground) {
          const o = new THREE.Mesh(
            m.ground.clone().applyMatrix4(place),
            soils2(this.green),
          );
          o.receiveShadow = true;
          this.far.add(o);
        }
      }
      const m = new THREE.Mesh(mergeGeometries(all), solid);
      m.receiveShadow = true;
      this.far.add(m);
      if (road) {
        road.position.y = -PAD_RAISE;
        road.traverse((o) => {
          o.castShadow = false;
        });
        this.far.add(road);
      }
      for (const g of all) g.dispose();
    });
  }
  /** How full its water towers are, 0..1. */
  private water = 1;
  /** flowing: the pad's water runs. */
  update(dt: number, flowing = false) {
    this.water = flowing
      ? Math.max(0.12, this.water - dt / DRAIN)
      : Math.min(1, this.water + dt / REFILL);
    if (!this.ground.children.length || !this.near.visible) return;
    this.t += dt;
    for (const g of this.ground.children) {
      const a = this.ajar.get(g.userData.built);
      if (!a || a.now === a.to) continue;
      const span = g.children[0]?.userData.swing ? 1 : OPENING; // a shack's door is quicker than a hangar's
      a.now =
        a.to > a.now
          ? Math.min(a.to, a.now + dt / span)
          : Math.max(a.to, a.now - dt / span);
      for (const o of g.children) {
        if (o.userData.door) slide(o, o.userData.door as Door, a.now);
        else if (o.userData.swing) swing(o, a.now);
        else continue;
        o.updateMatrix();
      }
    }
    for (const g of this.ground.children) {
      for (const o of g.children) {
        const s = o.userData.sweep as Turning | undefined;
        if (!o.visible || !(s || o.userData.gauge)) continue;
        if (s)
          o.rotation.y = s.phase + 1.2 * Math.sin(this.t * s.rate + s.phase); // following something across the sky, and back
        else o.scale.y = this.water;
        o.updateMatrix();
      }
    }
  }
}

/** The boxes a building fills, in the ground frame, for the pointer: its plot, and what stands on it. */
export function boxesOf(b: Built): THREE.Box3[] {
  if (isPad(b)) {
    const at = new THREE.Matrix4()
      .makeRotationY((b.turn * Math.PI) / 2)
      .setPosition(b.n, 0, b.e);
    if (b.kind === "ringpad") {
      const { x, z0 } = RING.deck;
      return [
        new THREE.Box3(
          new THREE.Vector3(-x, 0, z0),
          new THREE.Vector3(x, RING.y, RING.r),
        ).applyMatrix4(at),
      ];
    }
    const [{ y, r }] = HILL.steps;
    return [
      new THREE.Box3(
        new THREE.Vector3(-r, 0, HILL.z - r),
        new THREE.Vector3(r, y, HILL.z + r),
      ).applyMatrix4(at),
    ];
  }
  const [n, e] = plot(b);
  const turn = new THREE.Matrix4()
    .makeRotationY((b.turn * Math.PI) / 2)
    .setPosition(b.n, 0, b.e);
  return [
    new THREE.Box3(
      new THREE.Vector3(b.n - n, -1, b.e - e),
      new THREE.Vector3(b.n + n, 2, b.e + e),
    ),
    ...wallsOf(b).map(([x0, x1, y0, y1, z0, z1]) =>
      new THREE.Box3(
        new THREE.Vector3(x0, y0, z0),
        new THREE.Vector3(x1, y1, z1),
      ).applyMatrix4(turn),
    ),
  ];
}
export const nameOf = (k: BuildingKind) => buildingOf(k).name;
