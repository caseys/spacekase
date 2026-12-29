import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  attribute,
  float,
  mix,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { bakedNoise } from "./noiseTex";
import { ChuteFire } from "./chuteFire";
import { outOfCabin } from "./fx";
import { HANG, spread, type Hung } from "../sim/chutes";
import { CHUTE_LEAST, chuteOpen } from "../sim/limits";

/**
 * A parachute as a small cloth: canopy (radial gores × rings) and suspension lines, simulated on the
 * CPU with Verlet integration and position-based distance constraints (the technique of three.js's
 * webgpu_compute_cloth example and three-simplecloth, sized for ~210 particles).
 *
 * The simulation runs in a frame that keeps world axes and moves with the attach point, so the cloth
 * lags and swings when the vessel turns. Air does two things: drag streams the cloth and lines
 * downwind, and inflation pulls the canopy softly toward its inflated (or reefed) shape about its own
 * axis, breathing gore by gore. A cloth this coarse with no self-collision can't be inflated by
 * pressure alone without folding through itself; the soft shape target stands in for the air inside.
 * Without air nothing inflates it: it drifts and hangs limp. Purely visual: the sim's drag is separate.
 *
 * Fire: an engine plume is a hot jet (a wind along its axis, strongest in the core) that blows the
 * cloth about, billows the canopy, and heats every particle it touches; glowing heat-shield debris can
 * land on it in a descent. A particle that reaches its ignition heat burns, chars and spreads heat to
 * its neighbours along the constraints; charred through, its constraints part (holes in the canopy,
 * lines burnt through). Once the canopy is mostly gone or every line has parted, the sim is told the
 * chute is lost (no more drag), and a free canopy drifts away burning.
 */

const GORES = 16; // matches the 16 stripes of the canopy texture
const RINGS = 8;
const LINE_SEGS = 6;
const THETA = Math.PI * 0.44; // the dome's polar extent at the skirt
/** The vent at the crown: its edge's polar angle. Its hole is about 1.5% of the canopy as seen from below. */
const VENT = 0.12;
const H = 1 / 90; // fixed substep
const MAX_SUB = 18;
const ITER = 6;
/** How small it is in its pack, of its full length. */
const PACKED = 0.02;
/** s in which it runs out to the end of its lines, before it fills. */
const RUNS_OUT = 0.9;
/** Of the speed at which a loose canopy reaches the end of its lines, what throws it back: they stretch a little. */
const SPRINGS = 0.2;
/** Where along each piece of a line it is looked for in the hull. */
const ALONG = [0.2, 0.4, 0.6, 0.8];
/** Share of the airspeed the cloth drags against (the look, not the force, matters). */
const WF = 0.15;

/** (Neither the lines nor the canopy show inside the cabin one sits in, though they may lie through it.) */
const LINE_MAT = outOfCabin(
  new THREE.LineBasicNodeMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.6,
  }),
);
const LINE_COL = new THREE.Color(0x9c9890); // linear
/** Cut loose once the ship is down: the wind that carries it clear, m/s; s until it goes under or into the grass, and s that takes. */
const CARRIES = 7;
/** m/s²: how hard a canopy cut loose falls in on itself. */
const GATHERS = 9;
const LIES = 20;
const SINKS = 4;
/** Plume gas speed the cloth is dragged toward (the look), m/s. */
const VJ = 40;
const JET = 12; // floats per jet

/** The canopy material, charring, glowing at a ragged burning edge and holed where burnt through. */
const burnMats = new WeakMap<THREE.Material, THREE.Material>();
function burnMaterial(base: THREE.Material): THREE.Material {
  const m = burnMats.get(base);
  if (m) return m;
  const b = base as THREE.MeshStandardMaterial;
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: b.roughness,
    side: THREE.DoubleSide,
  });
  const burn = attribute("burn", "vec2"); // x: charred 0..1 (1 gone), y: burning glow 0..1
  const ch = burn.x.add(
    bakedNoise(uv().mul(vec2(GORES * 0.8, RINGS * 0.7))).mul(0.22),
  );
  const tex = texture(b.map!, uv());
  mat.colorNode = Fn(() => {
    If(ch.greaterThan(0.97), () => {
      Discard();
    });
    // The vent band: a white hem round the hole at the crown.
    const hem = mix(
      tex.rgb,
      vec3(0.93, 0.92, 0.88),
      smoothstep(0.955, 0.97, uv().y),
    );
    return hem.mul(mix(float(1), float(0.04), smoothstep(0.15, 0.7, ch)));
  })();
  const rim = smoothstep(0.6, 0.86, ch).mul(smoothstep(0.99, 0.88, ch));
  mat.emissiveNode = vec3(1, 0.36, 0.06).mul(
    rim.mul(burn.y.add(0.1)).mul(7).add(burn.y.mul(0.7)),
  );
  outOfCabin(mat);
  burnMats.set(base, mat);
  return mat;
}

export interface ChuteAir {
  /** Vessel velocity relative to the air, world axes (m/s). */
  vAir: THREE.Vector3;
  /** Local vertical (unit), world axes. */
  up: THREE.Vector3;
  /** 0 in vacuum … 1 in real air. */
  fill: number;
  /** On the ground: the cloth can't go below the vessel's base. */
  landed: boolean;
  /** In the water: how far its surface is above the vessel's origin (m); else null. The canopy comes down on it. */
  sea: number | null;
  /** Thrust acceleration along the nose (m/s²): the cloth falls behind a thrusting vessel. */
  thrustAcc: number;
  /** Glowing heat-shield chunks that reached the canopy since the last frame (HeatChunks). */
  hits: number;
}

export class ChuteCloth {
  readonly group = new THREE.Group();
  private readonly n: number; // particle count
  private readonly pos: Float32Array;
  private readonly prev: Float32Array;
  private readonly invM: Float32Array;
  /** Constraints: a, b, rest, stretch stiffness, compression stiffness (0: ropes, which only pull). */
  private readonly cA: Uint16Array;
  private readonly cB: Uint16Array;
  private readonly cRest: Float32Array;
  private readonly cK: Float32Array;
  private readonly cKc: Float32Array;
  private readonly tris: Uint16Array; // canopy triangles over particle indices
  private pSign = 1; // makes the triangles' normals point out of the canopy
  /** Inflated shape in chute axes (y away from the vessel): per ring, radius, height, tape length. */
  private readonly ringR: number[] = [];
  private readonly ringY: number[] = [];
  private readonly tape: number[] = [];
  private readonly lineLen: number;
  private readonly profR = new Float32Array(RINGS + 1);
  private readonly profY = new Float32Array(RINGS + 1);
  private readonly cosG = new Float32Array(GORES);
  private readonly sinG = new Float32Array(GORES);
  private readonly ringPer: number[] = []; // full circumference of each ring
  private readonly mesh: THREE.Mesh;
  private readonly lines: THREE.LineSegments;
  private readonly lineIdx: Uint16Array; // pairs of particle indices per line segment
  private readonly vtx: Uint16Array; // render vertex → particle
  private readonly nrm: Float32Array; // per-particle normal accumulator
  private live = false;
  private reefK = 1;
  private out = 0; // s since it was thrown out
  private infl = 0; // smoothed inflation, 0 … 1
  private acc = 0; // time not yet stepped
  private readonly lastAttach = new THREE.Vector3();
  private readonly axis = new THREE.Vector3(0, 1, 0);
  private t = Math.random() * 100;
  /** Light ground breeze heading (radians about the vertical), per chute. */
  private readonly breeze = Math.random() * Math.PI * 2;
  /** The vessel as frustums in its own axes (origin at its base): cx, cz, y0, y1, r0, r1 each. */
  private col = new Float32Array(0);
  private colTop = 0;
  private colBot = 0;
  private colR = 0;
  /** Vessel axes ← sim frame rotation (row-major), updated each frame. */
  private readonly mi = new Float32Array(9);
  // Fire (see the class comment). Per particle: heat (ignites at 1), char (1 burnt through), burning,
  // and the plume exposure this substep; per constraint: parted.
  private readonly heat: Float32Array;
  private readonly char: Float32Array;
  private readonly burning: Uint8Array;
  private readonly ex: Float32Array;
  private readonly broken: Uint8Array;
  private readonly cLine0: number; // first suspension-line constraint
  private hot = false; // anything heated or burning: run the fire step
  private exOn = false; // ex holds exposures
  private imp = new Float32Array(16); // per jet: where it meets the ground (see blow)
  private burnDirty = true; // burn attributes to rewrite
  private parted = false; // a line segment has parted
  private jetHit = 0; // plume exposure over the canopy, 0 … 1
  private readonly jetDir = new THREE.Vector3();
  private jetsV: number[] = [];
  private jetsW = new Float32Array(0);
  private nJets = 0;
  private readonly fire = new ChuteFire();
  private freeT = 0;
  private cut = false; // let go once down (letGo)
  /** Burnt beyond use: the sim has been (or is about to be) told the chute is gone. */
  lost = false;
  /** Leaning out of a cluster (rocket.ts spreads them): where its canopy's middle should be from its attach point, world axes, unit. */
  private readonly splayTo = new THREE.Vector3();
  private splaying = false;
  /** Every line parted: the canopy drifts off on its own. */
  free = false;
  /** Wound round the ship: no air fills it. */
  tangled = false;
  /** How far the lines and canopy reach from the vessel (m). */
  get reach() {
    return this.lineLen;
  }
  /** Its canopy's radius, fully open (m). */
  get size() {
    return this.R;
  }
  /** How wide its canopy is open now (m): the skirt's radius as the reefing and the air let it. */
  get openR() {
    return this.live && !this.free
      ? this.ringR[RINGS] * this.reefK * this.infl
      : 0;
  }
  /** Where its canopy's middle is from its attach point, world axes (m). */
  middle(out: THREE.Vector3) {
    out.set(0, 0, 0);
    const nCan1 = 2 + RINGS * GORES;
    for (let k = 1; k < nCan1; k++)
      out.set(
        out.x + this.pos[k * 3],
        out.y + this.pos[k * 3 + 1],
        out.z + this.pos[k * 3 + 2],
      );
    return out.multiplyScalar(1 / (nCan1 - 1));
  }
  /** Lean it out of a cluster: the air it meets comes along dir (world axes, unit), so its canopy streams that way; null: as the air has it. */
  splay(dir: THREE.Vector3 | null) {
    this.splaying = !!dir;
    if (dir) this.splayTo.copy(dir);
  }
  /** Burnt away or drifted off: draw nothing until stowed. */
  gone = false;
  private cutSent = false;
  // Tearing off (see tear): time since it began (NaN: not tearing), when each line parts, how many have.
  private tearT = NaN;
  private readonly tearAt = new Float32Array(GORES);
  private nTorn = 0;
  private tearNew = false; // torn straight out of the bag
  private lastF = 1; // open fraction when last attached
  /** Lines parted since last read: for each, the sideways pull of the rest, vessel x and z (up to 1). */
  readonly jerks: number[] = [];

  constructor(
    private readonly R: number,
    material: THREE.Material,
  ) {
    // Particles: 0 = attach point (pinned), 1 = apex, then rings × gores, then line nodes.
    const nCan = 1 + RINGS * GORES;
    this.n = 1 + nCan + GORES * (LINE_SEGS - 1);
    this.pos = new Float32Array(this.n * 3);
    this.prev = new Float32Array(this.n * 3);
    this.invM = new Float32Array(this.n).fill(1);
    this.invM[0] = 0;
    const lift = R * 1.6;
    const sy = 0.6;
    const cy = lift - R * sy * Math.cos(THETA);
    const can = (j: number, i: number) =>
      j === 0 ? 1 : 2 + (j - 1) * GORES + (((i % GORES) + GORES) % GORES);
    const lineNode = (i: number, s: number) =>
      1 + nCan + i * (LINE_SEGS - 1) + (s - 1); // s in 1..LINE_SEGS-1
    for (let i = 0; i < GORES; i++) {
      const a = (i / GORES) * Math.PI * 2;
      this.cosG[i] = Math.cos(a);
      this.sinG[i] = Math.sin(a);
    }
    // Ring 1 is the vent's edge; the apex (0) only holds the radial tapes that cross the vent.
    for (let j = 0; j <= RINGS; j++) {
      const th = j && VENT + ((j - 1) / (RINGS - 1)) * (THETA - VENT);
      this.ringR.push(R * Math.sin(th));
      this.ringY.push(cy + R * sy * Math.cos(th));
      this.tape.push(
        j
          ? Math.hypot(
              this.ringR[j] - this.ringR[j - 1],
              this.ringY[j] - this.ringY[j - 1],
            )
          : 0,
      );
    }
    const restP = (k: number) => {
      if (k === 1) return new THREE.Vector3(0, this.ringY[0], 0);
      const j = 1 + Math.floor((k - 2) / GORES);
      const i = (k - 2) % GORES;
      return new THREE.Vector3(
        this.ringR[j] * this.cosG[i],
        this.ringY[j],
        this.ringR[j] * this.sinG[i],
      );
    };
    // The skirt is heavier than the crown (hem, line attachments).
    for (let i = 0; i < GORES; i++) this.invM[can(RINGS, i)] = 0.6;

    const A: number[] = [];
    const B: number[] = [];
    const K: number[] = [];
    const Kc: number[] = [];
    const Rst: number[] = [];
    const rest = (a: number, b: number) => restP(a).distanceTo(restP(b));
    const add = (a: number, b: number, r: number, k: number, kc: number) => {
      A.push(a);
      B.push(b);
      Rst.push(r);
      K.push(k);
      Kc.push(kc);
    };
    for (let j = 1; j <= RINGS; j++) {
      for (let i = 0; i < GORES; i++) {
        const p = can(j, i);
        add(can(j - 1, i), p, rest(can(j - 1, i), p), 1, 0.15); // radial tape (continues the line)
        add(p, can(j, i + 1), rest(p, can(j, i + 1)), 0.9, 0.1); // fabric across the gore
        if (j > 1) {
          // shear
          add(
            can(j - 1, i),
            can(j, i + 1),
            rest(can(j - 1, i), can(j, i + 1)),
            0.5,
            0.05,
          );
          add(can(j - 1, i + 1), p, rest(can(j - 1, i + 1), p), 0.5, 0.05);
        }
        // Weak bending: skip-one along the radius and around the ring.
        if (j >= 2) add(can(j - 2, i), p, rest(can(j - 2, i), p), 0.15, 0.04);
        add(p, can(j, i + 2), rest(p, can(j, i + 2)), 0.12, 0.03);
      }
      let per = 0;
      for (let i = 0; i < GORES; i++) per += rest(can(j, i), can(j, i + 1));
      this.ringPer[j] = per;
    }
    // Suspension lines: ropes from the attach point (0) to each skirt node.
    this.lineLen = Math.hypot(this.ringY[RINGS], this.ringR[RINGS]);
    const lineIdx: number[] = [];
    for (let i = 0; i < GORES; i++) {
      let a = 0;
      for (let s = 1; s <= LINE_SEGS; s++) {
        const b = s === LINE_SEGS ? can(RINGS, i) : lineNode(i, s);
        add(a, b, this.lineLen / LINE_SEGS, 1, 0);
        lineIdx.push(a, b);
        a = b;
      }
    }
    this.cLine0 = A.length - GORES * LINE_SEGS;
    this.cA = Uint16Array.from(A);
    this.cB = Uint16Array.from(B);
    this.broken = new Uint8Array(A.length);
    this.heat = new Float32Array(this.n);
    this.char = new Float32Array(this.n);
    this.burning = new Uint8Array(this.n);
    this.ex = new Float32Array(this.n);
    this.held = new Uint8Array(this.n);
    this.heldAt = new Float32Array(this.n * 3);
    this.cRest = Float32Array.from(Rst);
    this.cK = Float32Array.from(K);
    this.cKc = Float32Array.from(Kc);
    this.lineIdx = Uint16Array.from(lineIdx);

    // Canopy triangles, and render vertices (a seam column duplicated for the gore stripes' UVs).
    const tris: number[] = []; // (none over the vent)
    for (let j = 2; j <= RINGS; j++) {
      for (let i = 0; i < GORES; i++) {
        tris.push(
          can(j - 1, i),
          can(j, i + 1),
          can(j, i),
          can(j - 1, i),
          can(j - 1, i + 1),
          can(j, i + 1),
        );
      }
    }
    this.tris = Uint16Array.from(tris);
    {
      let s = 0;
      for (let t = 0; t < tris.length; t += 3) {
        const a = restP(tris[t]);
        const b = restP(tris[t + 1]);
        const c = restP(tris[t + 2]);
        s += b.sub(a).cross(c.sub(a)).dot(a);
      }
      this.pSign = s >= 0 ? 1 : -1;
    }
    const vtx: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const rv = (j: number, i: number) =>
      j === 0 ? 0 : 1 + (j - 1) * (GORES + 1) + i;
    vtx.push(can(0, 0));
    uvs.push(0.5, 1);
    for (let j = 1; j <= RINGS; j++) {
      for (let i = 0; i <= GORES; i++) {
        vtx.push(can(j, i));
        uvs.push(i / GORES, 1 - (j - 1) / (RINGS - 1));
      }
    }
    for (let j = 2; j <= RINGS; j++) {
      for (let i = 0; i < GORES; i++) {
        idx.push(
          rv(j - 1, i),
          rv(j, i + 1),
          rv(j, i),
          rv(j - 1, i),
          rv(j - 1, i + 1),
          rv(j, i + 1),
        );
      }
    }
    this.vtx = Uint16Array.from(vtx);
    this.nrm = new Float32Array(this.n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(vtx.length * 3), 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    g.setAttribute(
      "normal",
      new THREE.BufferAttribute(new Float32Array(vtx.length * 3), 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute(
      "burn",
      new THREE.BufferAttribute(new Float32Array(vtx.length * 2), 2).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, burnMaterial(material));
    this.mesh.frustumCulled = false;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute(
      "position",
      new THREE.BufferAttribute(
        new Float32Array(this.lineIdx.length * 3),
        3,
      ).setUsage(THREE.DynamicDrawUsage),
    );
    lg.setAttribute(
      "color",
      new THREE.BufferAttribute(
        new Float32Array(this.lineIdx.length * 3),
        3,
      ).setUsage(THREE.DynamicDrawUsage),
    );
    this.lines = new THREE.LineSegments(lg, LINE_MAT);
    this.lines.frustumCulled = false;
    this.group.add(this.mesh, this.lines, this.fire.mesh);
  }

  /** The vessel's hull, for the cloth to drape over instead of passing through (see `col`). */
  setColliders(c: number[]) {
    this.col = Float32Array.from(c);
    this.colTop = -Infinity;
    this.colBot = Infinity;
    this.colR = 0;
    for (let i = 0; i < c.length; i += 6) {
      this.colBot = Math.min(this.colBot, c[i + 2]);
      this.colTop = Math.max(this.colTop, c[i + 3]);
      this.colR = Math.max(
        this.colR,
        Math.hypot(c[i], c[i + 1]) + Math.max(c[i + 4], c[i + 5]),
      );
    }
  }

  /**
   * Burning plumes, in vessel axes (origin at its base), JET floats each: nozzle exit x y z, unit
   * direction x y z, exit radius, core length, spread near and past the core, length, strength 0..1.
   */
  setJets(j: number[]) {
    this.jetsV = j;
  }

  /**
   * Ripped off by the airflow (the sim has already dropped its drag): the lines part in ragged bursts
   * over ~1.7 s, one side first, while the canopy spills and flogs on what is left; then it's loose.
   * fresh: it tore as it opened, so it gets a moment out of the bag first.
   */
  tear(fresh = false) {
    if (this.lost || this.free || (!this.live && !fresh)) return;
    this.tearNew = fresh && !this.live;
    this.tearT = fresh ? -0.5 : 0;
    this.lost = this.cutSent = true;
    const first = Math.floor(Math.random() * GORES);
    for (let n = 0; n < GORES; n++) {
      // Outward from the first line to go, to both sides in turn; three bursts, the last few hold on.
      const i = (first + (n & 1 ? (n + 1) >> 1 : GORES - (n >> 1))) % GORES;
      const r = Math.random();
      this.tearAt[i] =
        n < 6
          ? 0.04 + 0.22 * r
          : n < 13
            ? 0.45 + 0.45 * r
            : 1.15 + 0.25 * (n - 13) + 0.1 * r;
    }
  }

  /** Cut from the ship once it is down: every line at once, at the ship, and the wind takes the canopy off to the side. */
  letGo() {
    if (!this.live || this.free) return;
    for (let i = 0; i < GORES; i++)
      this.broken[this.cLine0 + i * LINE_SEGS] = 1;
    this.held.fill(0);
    this.parted = this.free = this.lost = this.cutSent = this.cut = true;
    this.tearT = NaN;
  }

  /** Part the lines that are due, noting each jerk on the vessel. */
  private tearStep() {
    this.tearT += H;
    const { pos, broken, mi: m } = this;
    for (let i = 0; i < GORES; i++) {
      if (this.tearT < this.tearAt[i]) continue;
      this.tearAt[i] = Infinity;
      broken[
        this.cLine0 + i * LINE_SEGS + Math.floor(Math.random() * LINE_SEGS)
      ] = 1;
      this.parted = true;
      this.nTorn++;
      // The lines still holding pull the nose toward their side.
      let x = 0;
      let y = 0;
      let z = 0;
      for (let k = 0; k < GORES; k++) {
        if (this.tearAt[k] !== Infinity) {
          const o = (2 + (RINGS - 1) * GORES + k) * 3;
          x += pos[o];
          y += pos[o + 1];
          z += pos[o + 2];
        }
      }
      const lx = m[0] * x + m[1] * y + m[2] * z;
      const ly = m[3] * x + m[4] * y + m[5] * z;
      const lz = m[6] * x + m[7] * y + m[8] * z;
      const l = Math.hypot(lx, ly, lz) || 1;
      this.jerks.push(lx / l, lz / l);
    }
    if (this.nTorn === GORES) {
      this.free = true;
      this.held.fill(0);
      this.tearT = NaN;
    }
  }

  /** Once, when the chute has burnt beyond use: the caller tells the sim. */
  takeCut() {
    if (!this.lost || this.cutSent) return false;
    this.cutSent = true;
    return true;
  }

  /** Not deployed (or gone): stop simulating; the next deploy starts from the packed bag. */
  stow() {
    if (!this.live && !this.gone) return;
    this.tearT = NaN;
    this.nTorn = 0;
    this.jerks.length = 0;
    this.live = false;
    this.lost = this.free = this.gone = this.cutSent = false;
    this.fire.clear();
  }

  /**
   * Advance by dt and redraw. f: deployed area fraction (reefed 0.02 … 1; less, or tangled: no air fills it). qV: vessel orientation;
   * attach: the attach point from the vessel origin, in vessel axes.
   */
  update(
    dt: number,
    f: number,
    air: ChuteAir,
    qV: THREE.Quaternion,
    attach: THREE.Vector3,
  ) {
    if (this.gone) return;
    if (f > 0) this.lastF = f;
    else f = this.tearNew ? 0.08 : this.lastF; // torn or burnt off: as open as it was
    if (this.tearNew) this.lastF = f;
    const attachW = _v.copy(attach).applyQuaternion(qV);
    if (!this.live) this.deploy(qV, attachW);
    // Frame origin moved with the attach point (vessel rotating about its base): keep the cloth
    // where it was in the world, so it trails and swings.
    const d = _d.subVectors(attachW, this.lastAttach);
    this.lastAttach.copy(attachW);
    if (d.lengthSq() < (4 * this.R) ** 2) {
      for (let k = 3; k < this.pos.length; k += 3) {
        this.pos[k] -= d.x;
        this.pos[k + 1] -= d.y;
        this.pos[k + 2] -= d.z;
        this.prev[k] -= d.x;
        this.prev[k + 1] -= d.y;
        this.prev[k + 2] -= d.z;
      }
      this.fire.shift(d.x, d.y, d.z);
    }
    // With no air on it there is nothing to reef: the bundle loosens by itself.
    if (this.tangled || f < CHUTE_LEAST) f = chuteOpen(this.out);
    const reef = Math.min(1, Math.sqrt(Math.max(0.01, f)));
    this.reefK += (reef - this.reefK) * Math.min(1, dt / 0.3);
    const sp = air.vAir.length();
    const m = this.mi;
    {
      const { x, y, z, w } = qV; // rotation matrix of qV, transposed
      m[0] = 1 - 2 * (y * y + z * z);
      m[1] = 2 * (x * y + z * w);
      m[2] = 2 * (x * z - y * w);
      m[3] = 2 * (x * y - z * w);
      m[4] = 1 - 2 * (x * x + z * z);
      m[5] = 2 * (y * z + x * w);
      m[6] = 2 * (x * z + y * w);
      m[7] = 2 * (y * z - x * w);
      m[8] = 1 - 2 * (x * x + y * y);
    }
    // Plumes into the sim frame (origin at the attach point).
    const jv = this.jetsV;
    const nj = jv.length / JET;
    if (this.jetsW.length < jv.length) this.jetsW = new Float32Array(jv.length);
    for (let j = 0; j < nj; j++) {
      const o = j * JET;
      const W = this.jetsW;
      const x = jv[o];
      const y = jv[o + 1];
      const z = jv[o + 2];
      const dx = jv[o + 3];
      const dy = jv[o + 4];
      const dz = jv[o + 5];
      W[o] = m[0] * x + m[3] * y + m[6] * z - attachW.x;
      W[o + 1] = m[1] * x + m[4] * y + m[7] * z - attachW.y;
      W[o + 2] = m[2] * x + m[5] * y + m[8] * z - attachW.z;
      W[o + 3] = m[0] * dx + m[3] * dy + m[6] * dz;
      W[o + 4] = m[1] * dx + m[4] * dy + m[7] * dz;
      W[o + 5] = m[2] * dx + m[5] * dy + m[8] * dz;
      for (let i = 6; i < JET; i++) W[o + i] = jv[o + i];
    }
    this.nJets = nj;
    // Inflated by the air, or by a plume blowing into it; not once it's burnt to rags or loose.
    let burnt = 0;
    for (let k = 1; k < 2 + RINGS * GORES; k++) burnt += this.char[k];
    burnt /= 1 + RINGS * GORES;
    const inflTo =
      this.free || this.tangled || this.out < RUNS_OUT || air.sea !== null // (down: a bobbing ship's speed would hold it up)
        ? 0
        : Math.max(
            air.fill * THREE.MathUtils.smoothstep(sp, 1, 6),
            Math.min(1, this.jetHit * 3),
          ) *
          Math.max(0, 1 - 1.6 * burnt) *
          (1 - this.nTorn / GORES);
    if (!this.lost && burnt > 0.6) this.lost = true;
    this.acc = Math.min(MAX_SUB * H, this.acc + Math.max(0, dt));
    const steps = Math.floor(this.acc / H);
    this.acc -= steps * H;
    for (let s = 0; s < steps; s++) {
      this.t += H;
      this.out += H;
      this.infl += (inflTo - this.infl) * Math.min(1, H / 0.6);
      this.step(air, attachW);
    }
    // Flames rise in air; molten drips fall; in vacuum both fly straight on.
    const lift = 5 * air.fill;
    const gf = 9.8 * air.fill;
    const u = air.up;
    this.fire.step(
      Math.min(dt, 0.1),
      u.x * lift,
      u.y * lift,
      u.z * lift,
      -u.x * gf,
      -u.y * gf,
      -u.z * gf,
      2.5 * air.fill,
      m,
    );
    if (this.free) {
      this.freeT += dt;
      if (
        this.freeT > (this.cut ? LIES + SINKS : 14) ||
        (burnt > 0.97 && !this.fire.live)
      ) {
        this.gone = true;
        this.live = false;
        this.fire.clear();
        this.mesh.visible = this.lines.visible = false;
        return;
      }
    }
    this.draw(qV);
  }

  /** How far out along its lines the canopy has moved in this substep, m; `runs`: that way. */
  private taut() {
    const { pos, prev } = this;
    const o = this.runs.set(0, 0, 0);
    let vx = 0;
    let vy = 0;
    let vz = 0;
    const end = (2 + RINGS * GORES) * 3;
    for (let k = 3; k < end; k += 3) {
      o.x += pos[k];
      o.y += pos[k + 1];
      o.z += pos[k + 2];
      vx += pos[k] - prev[k];
      vy += pos[k + 1] - prev[k + 1];
      vz += pos[k + 2] - prev[k + 2];
    }
    o.normalize();
    return (vx * o.x + vy * o.y + vz * o.z) / (end / 3 - 1);
  }
  private readonly runs = new THREE.Vector3();
  private stretched = 0;
  /** The canopy went out at `ran` and its lines have left it `on`, m a substep: they keep part of that, and throw it back once it has stopped. */
  private spring(ran: number, on: number) {
    if (ran > 0) this.stretched += Math.max(0, ran - on) * SPRINGS;
    if (on > 0.5 * H || !(this.stretched > 0.1 * H)) return;
    const { x, y, z } = this.runs;
    const back = this.stretched;
    this.stretched = 0;
    for (let k = 1; k < 2 + RINGS * GORES; k++) {
      this.prev[k * 3] += x * back;
      this.prev[k * 3 + 1] += y * back;
      this.prev[k * 3 + 2] += z * back;
    }
  }

  /** Ring caps from the reefing line: the skirt at √f of its span, the crown bulging wider. */
  private cap(j: number) {
    return (
      this.reefK +
      (1 - this.reefK) * 0.75 * Math.sin(Math.PI * 0.5 * (1 - j / RINGS))
    );
  }

  private deploy(qV: THREE.Quaternion, attachW: THREE.Vector3) {
    // Out of the bag: all of it a small bundle on the attach point, thrown out along the nose so that the canopy is at
    // the end of its lines in about a second, the lines running out behind it.
    this.live = true;
    this.out = this.stretched = 0;
    this.held.fill(0);
    this.reefK = 0.1;
    this.infl = 0;
    this.heat.fill(0);
    this.char.fill(0);
    this.burning.fill(0);
    this.ex.fill(0);
    this.broken.fill(0);
    this.hot = this.exOn = false;
    this.jetHit = 0;
    this.freeT = 0;
    this.cut = false;
    this.burnDirty = true;
    this.parted = false;
    this.lost = this.cutSent = this.tearNew;
    this.free = this.gone = this.tearNew = false;
    if (!this.lost) this.tearT = NaN;
    this.nTorn = 0;
    this.jerks.length = 0;
    this.mesh.visible = this.lines.visible = true;
    this.fire.clear();
    this.lastAttach.copy(attachW);
    this.axis.set(0, 1, 0).applyQuaternion(qV);
    const q = _q.setFromUnitVectors(_v2.set(0, 1, 0), this.axis);
    const v0 = _w
      .copy(this.axis)
      .multiplyScalar(this.tangled ? 3 : 1.1 * this.ringY[0]); // m/s (tangled already, as a save has it: it is by the ship)
    const top = this.ringY[0];
    this.pos.fill(0);
    this.prev.fill(0);
    this.set(1, _v2.set(0, top * PACKED, 0).applyQuaternion(q), v0, 1);
    for (let j = 1; j <= RINGS; j++) {
      for (let i = 0; i < GORES; i++) {
        const y = this.ringY[j];
        const r = this.ringR[j] * PACKED;
        this.set(
          2 + (j - 1) * GORES + i,
          _v2
            .set(r * this.cosG[i], y * PACKED, r * this.sinG[i])
            .applyQuaternion(q),
          v0,
          y / top,
        );
      }
    }
    const nCan = 1 + RINGS * GORES;
    const ys = this.ringY[RINGS];
    const rs = this.ringR[RINGS] * PACKED;
    for (let i = 0; i < GORES; i++) {
      for (let s = 1; s < LINE_SEGS; s++) {
        const u = s / LINE_SEGS;
        this.set(
          1 + nCan + i * (LINE_SEGS - 1) + (s - 1),
          _v2
            .set(rs * u * this.cosG[i], ys * PACKED * u, rs * u * this.sinG[i])
            .applyQuaternion(q),
          v0,
          (u * ys) / top,
        );
      }
    }
  }

  private set(k: number, p: THREE.Vector3, v: THREE.Vector3, vk: number) {
    const o = k * 3;
    this.pos[o] = p.x;
    this.pos[o + 1] = p.y;
    this.pos[o + 2] = p.z;
    this.prev[o] = p.x - v.x * vk * H;
    this.prev[o + 1] = p.y - v.y * vk * H;
    this.prev[o + 2] = p.z - v.z * vk * H;
  }

  private step(air: ChuteAir, attachW: THREE.Vector3) {
    const { pos, prev, invM, n } = this;
    const fill = air.fill;
    const sp = air.vAir.length();
    const infl = this.infl;
    const t = this.t;
    // Wind in this frame: the air streams past at the vessel's airspeed (scaled down), wobbling so
    // the canopy swings a little.
    const ws = this.free
      ? Math.min(sp, 80)
      : (WF + (0.35 * this.nTorn) / GORES) * Math.min(sp, 60); // loose, it goes with the air; half torn, it flogs
    // In a cluster the air it meets comes along its splay, so it streams and fills out to the side.
    const wdir =
      this.splaying && !this.free
        ? _w.copy(this.splayTo)
        : sp > 1e-3
          ? _w.copy(air.vAir).multiplyScalar(-1 / sp)
          : _w.set(0, 0, 0);
    let wx = wdir.x * ws + 0.05 * ws * Math.sin(t * 0.37);
    let wy = wdir.y * ws + 0.05 * ws * Math.sin(t * 0.29 + 1);
    let wz = wdir.z * ws + 0.05 * ws * Math.sin(t * 0.41 + 2);
    // Half torn off, the canopy spills to one side and whips round on the lines that still hold.
    if (this.nTorn && !this.free) {
      const w = (1.1 * ws * this.nTorn) / GORES;
      const p = this.tearT * 8 + this.breeze;
      const s = _b.set(Math.cos(p), 0.3 * Math.sin(p * 0.7), Math.sin(p * 1.3));
      s.addScaledVector(wdir, -s.dot(wdir));
      wx += s.x * w;
      wy += s.y * w;
      wz += s.z * w;
    }
    // Slow or on the ground: a light, gusting breeze, so a collapsed canopy drifts and drapes to
    // one side instead of dropping straight down.
    const bz =
      fill *
      (1 - THREE.MathUtils.smoothstep(sp, 2, 8)) *
      (this.cut ? CARRIES : 2.2) *
      (1 + 0.5 * Math.sin(t * 0.43) + 0.25 * Math.sin(t * 1.7));
    if (bz > 0) {
      const b = _b
        .set(Math.cos(this.breeze), 0.2, Math.sin(this.breeze))
        .cross(air.up)
        .normalize();
      wx += b.x * bz;
      wy += b.y * bz;
      wz += b.z * bz;
    }
    // Gravity as felt in the vessel's frame: small next to the air loads in a descent, real once slow.
    const g = 9.8 * fill * Math.max(0.1, 1 - sp / 12) * H * H;
    // Thrust: the vessel accelerates along its nose and leaves the cloth behind (into the plume).
    const m = this.mi;
    const a = air.landed ? 0 : Math.min(60, air.thrustAcc) * H * H;
    const gx = -air.up.x * g - m[3] * a;
    const gy = -air.up.y * g - m[4] * a;
    const gz = -air.up.z * g - m[5] * a;
    // Drag toward the wind (1/s): canopy faces catch more than lines.
    const nCan1 = 2 + RINGS * GORES;
    // Cut loose, the air spills out of it: it gathers in on itself, one side sooner than the other.
    const spill = this.cut ? fill * GATHERS * H * H : 0;
    if (spill) this.middle(_b);
    const damp = 1 - (0.0002 + 0.0138 * Math.min(1, 5 * fill)); // (nothing slows it in space)
    for (let k = 1; k < n; k++) {
      const o = k * 3;
      const limp = this.cut ? 0.3 : 2.5; // (in a heap, less of it meets the air)
      const c = fill * (k < nCan1 ? 1.2 + limp * (1 - infl) : 0.4) * H; // limp cloth: mostly drag
      const x = pos[o];
      const y = pos[o + 1];
      const z = pos[o + 2];
      const vx = x - prev[o];
      const vy = y - prev[o + 1];
      const vz = z - prev[o + 2];
      prev[o] = x;
      prev[o + 1] = y;
      prev[o + 2] = z;
      pos[o] = x + vx * damp + (wx * H - vx) * c + gx;
      pos[o + 1] = y + vy * damp + (wy * H - vy) * c + gy;
      pos[o + 2] = z + vz * damp + (wz * H - vz) * c + gz;
      if (spill) {
        const s =
          (spill * (1 + 0.7 * Math.sin(k * 0.39 + this.breeze))) /
          Math.max(1, Math.hypot(_b.x - x, _b.y - y, _b.z - z));
        pos[o] += (_b.x - x) * s;
        pos[o + 1] += (_b.y - y) * s;
        pos[o + 2] += (_b.z - z) * s;
      }
    }
    if (this.nJets) this.blow(air, attachW);
    else if (this.exOn) {
      this.exOn = false;
      this.jetHit = 0;
      this.ex.fill(0);
    }
    if (infl > 0.01)
      this.inflate(infl, this.jetHit > 0.02 ? this.jetDir : wdir);
    // Constraints (Gauss–Seidel). Cloth only resists stretching; what little stiffness it shows
    // against crumpling comes from the air, so in vacuum it stays crumpled.
    const { cA, cB, cRest, cK, cKc, broken } = this;
    // Down, nothing of that is left either, or the dome stands on its skirt.
    const down = air.landed || air.sea !== null;
    // (nor straight out of its pack, or it would burst out to all sides)
    const kcK =
      down || this.out < RUNS_OUT ? 0 : fill * fill * (0.15 + 0.85 * infl);
    const ran = this.taut();
    if (this.tangled) this.hold(attachW);
    for (let it = 0; it < ITER; it++) {
      for (let c = 0; c < cA.length; c++) {
        if (broken[c]) continue;
        const a = cA[c];
        const b = cB[c];
        const ia = a * 3;
        const ib = b * 3;
        const dx = pos[ib] - pos[ia];
        const dy = pos[ib + 1] - pos[ia + 1];
        const dz = pos[ib + 2] - pos[ia + 2];
        const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (L < 1e-6) continue;
        const r = cRest[c];
        const k = L > r ? cK[c] : cKc[c] * kcK;
        if (!k) continue;
        const wa = this.held[a] ? 0 : invM[a];
        const wb = this.held[b] ? 0 : invM[b];
        if (!(wa + wb)) continue;
        const s = (k * (L - r)) / (L * (wa + wb));
        pos[ia] += dx * s * wa;
        pos[ia + 1] += dy * s * wa;
        pos[ia + 2] += dz * s * wa;
        pos[ib] -= dx * s * wb;
        pos[ib + 1] -= dy * s * wb;
        pos[ib + 2] -= dz * s * wb;
      }
      this.reefRings();
    }
    if (fill < 0.2 && !this.free) this.spring(ran, this.taut());
    // On the ground: nothing below the vessel's base (the plane through the vessel origin); afloat, the water's surface.
    if (air.landed || air.sea !== null) {
      const ux = air.up.x;
      const uy = air.up.y;
      const uz = air.up.z;
      const base =
        (air.sea ?? 0) -
        (attachW.x * ux + attachW.y * uy + attachW.z * uz) +
        0.03 -
        (this.cut ? 2 * Math.max(0, (this.freeT - LIES) / SINKS) : 0);
      for (let k = 3; k < pos.length; k += 3) {
        const h = pos[k] * ux + pos[k + 1] * uy + pos[k + 2] * uz - base;
        if (h < 0) {
          pos[k] -= h * ux;
          pos[k + 1] -= h * uy;
          pos[k + 2] -= h * uz;
          prev[k] = pos[k];
          prev[k + 1] = pos[k + 1];
          prev[k + 2] = pos[k + 2]; // friction
        }
      }
    }
    if (this.col.length) this.collide(attachW);
    if (!Number.isNaN(this.tearT)) this.tearStep();
    if (this.hot || air.hits > 0) this.burn(air);
  }

  /**
   * Plumes: inside a jet (its width grows from the nozzle: slowly along the core, faster past it)
   * the cloth is dragged toward the gas's direction and heated, most on the axis and near the nozzle.
   */
  private blow(air: ChuteAir, attachW: THREE.Vector3) {
    const { pos, prev, ex, heat } = this;
    const W = this.jetsW;
    const nCan1 = 2 + RINGS * GORES;
    let hit = 0;
    this.jetDir.set(0, 0, 0);
    // On the ground a jet that reaches it spreads out flat along it: the impingement point, how far
    // down the jet it is, and how far the sheet runs.
    const ux = air.up.x;
    const uy = air.up.y;
    const uz = air.up.z;
    const base = -(attachW.x * ux + attachW.y * uy + attachW.z * uz);
    if (this.imp.length < this.nJets * 4)
      this.imp = new Float32Array(this.nJets * 4);
    const imp = this.imp;
    for (let j = 0; j < this.nJets; j++) {
      const q = j * JET;
      const dn = W[q + 3] * ux + W[q + 4] * uy + W[q + 5] * uz;
      const h0 = W[q] * ux + W[q + 1] * uy + W[q + 2] * uz - base;
      const xh = dn < -0.3 ? h0 / -dn : Infinity;
      if (air.landed && xh < W[q + 10] * 0.8) {
        imp[j * 4] = W[q] + W[q + 3] * xh;
        imp[j * 4 + 1] = W[q + 1] + W[q + 4] * xh;
        imp[j * 4 + 2] = W[q + 2] + W[q + 5] * xh;
        imp[j * 4 + 3] = xh;
      } else imp[j * 4 + 3] = -1;
    }
    for (let k = 1; k < this.n; k++) {
      const o = k * 3;
      let e = 0;
      let px = 0;
      let py = 0;
      let pz = 0;
      for (let j = 0; j < this.nJets; j++) {
        const q = j * JET;
        const vx = pos[o] - W[q];
        const vy = pos[o + 1] - W[q + 1];
        const vz = pos[o + 2] - W[q + 2];
        const dx = W[q + 3];
        const dy = W[q + 4];
        const dz = W[q + 5];
        const x = vx * dx + vy * dy + vz * dz;
        const L = W[q + 10];
        const xh = imp[j * 4 + 3];
        if (xh >= 0) {
          // The flat sheet: outward along the ground, thinning and weakening with distance.
          const sx = pos[o] - imp[j * 4];
          const sy = pos[o + 1] - imp[j * 4 + 1];
          const sz = pos[o + 2] - imp[j * 4 + 2];
          const h = sx * ux + sy * uy + sz * uz;
          const hx = sx - h * ux;
          const hy = sy - h * uy;
          const hz = sz - h * uz;
          const rho = Math.hypot(hx, hy, hz);
          const reach = (L - xh) * 0.9 + 2;
          if (rho < reach && h < 0.4 + 0.15 * rho && rho > 1e-3) {
            const es =
              W[q + 11] *
              (1 + (xh / W[q + 7]) ** 4) ** -0.25 *
              (1 - rho / reach) *
              (1 - h / (0.4 + 0.15 * rho));
            e += es;
            px += (hx / rho) * es;
            py += (hy / rho) * es;
            pz += (hz / rho) * es;
          }
          if (x > xh) continue; // the jet itself ends at the ground
        }
        if (x < 0 || x > L) continue;
        const r = W[q + 6];
        const core = W[q + 7];
        const w =
          r + W[q + 8] * Math.min(x, core) + W[q + 9] * Math.max(0, x - core);
        const rr2 = vx * vx + vy * vy + vz * vz - x * x;
        if (rr2 > 2 * w * w) continue;
        const ej =
          W[q + 11] *
          (1 + (x / core) ** 4) ** -0.25 *
          Math.exp((-2.2 * rr2) / (w * w)) *
          (1 - x / L);
        // Momentum spreads with the jet: the push falls off with its width.
        const push = ej * Math.min(1, 0.25 + (2 * r) / w);
        e += ej;
        px += dx * push;
        py += dy * push;
        pz += dz * push;
      }
      ex[k] = e;
      if (e < 0.01) continue;
      const c = Math.min(0.5, 30 * H * Math.hypot(px, py, pz));
      const vx = pos[o] - prev[o];
      const vy = pos[o + 1] - prev[o + 1];
      const vz = pos[o + 2] - prev[o + 2];
      const pl = Math.hypot(px, py, pz) || 1;
      pos[o] += ((px / pl) * VJ * H - vx) * c;
      pos[o + 1] += ((py / pl) * VJ * H - vy) * c;
      pos[o + 2] += ((pz / pl) * VJ * H - vz) * c;
      if (e > 0.03) {
        heat[k] += H * (0.7 + 3 * Math.min(1, e));
        this.hot = true;
      }
      if (k < nCan1) {
        hit += Math.min(1, e);
        this.jetDir.x += px;
        this.jetDir.y += py;
        this.jetDir.z += pz;
      }
    }
    heat[0] = 0;
    this.exOn = true;
    this.jetHit = hit / (nCan1 - 1);
    if (this.jetHit > 0) this.jetDir.normalize();
  }

  /**
   * Heat, ignition, burning and spread (see the class comment); flames and molten drips for the fire
   * effect; lines and fabric parting where they char through.
   */
  private burn(air: ChuteAir) {
    const { heat, char, burning, ex, pos, prev, cA, cB, broken, fire } = this;
    const n = this.n;
    const nCan1 = 2 + RINGS * GORES;
    // Glowing heat-shield chunks swept back onto the canopy.
    for (let j = 0; j < air.hits && !this.free; j++) {
      const k = 1 + Math.floor(Math.random() * (nCan1 - 1));
      heat[k] += Math.random() < 0.5 ? 1 : 0.5;
      this.hot = true;
    }
    if (!this.hot) return;
    // Fabric chars through in ~3 s (faster in a plume), lines in ~1.5 s; nylon burns faster in air.
    const rate = H * (0.7 + 0.5 * air.fill);
    let nb = 0;
    let warm = false;
    for (let k = 1; k < n; k++) {
      if (char[k] >= 1) continue;
      if (burning[k]) {
        char[k] = Math.min(
          1,
          char[k] +
            rate * (k < nCan1 ? 0.33 : 0.7) * (1 + 2 * Math.min(1, ex[k])),
        );
        if (char[k] >= 1) burning[k] = 0;
        else nb++;
      } else if (heat[k] >= 1) {
        burning[k] = 1;
        nb++;
      } else if (heat[k] > 0) {
        if (!ex[k]) heat[k] = Math.max(0, heat[k] - H * 0.15);
        warm = true;
      }
    }
    // Spread along the fabric and down the lines; charred-through constraints part.
    const spread = H * (0.25 + 0.25 * air.fill);
    let cut = 0;
    for (let c = 0; c < cA.length; c++) {
      if (broken[c]) {
        if (c >= this.cLine0) {
          cut |= 1 << Math.floor((c - this.cLine0) / LINE_SEGS);
          this.parted = true;
        }
        continue;
      }
      const a = cA[c];
      const b = cB[c];
      if (char[a] >= 1 || char[b] >= 1) {
        broken[c] = 1;
        continue;
      }
      if (burning[a] && !burning[b]) heat[b] += spread;
      else if (burning[b] && !burning[a]) heat[a] += spread;
    }
    heat[0] = 0;
    // Burnt beyond use: the rest of the lines go quickly; once all have parted it's loose.
    if (this.lost) for (let k = nCan1; k < n; k++) heat[k] += H * 0.6;
    if (cut === (1 << GORES) - 1 && !this.free) {
      this.free = this.lost = true;
    }
    this.hot = nb > 0 || warm;
    if (!nb) return;
    // Flames off burning cloth (fewer each the more there are), drips off burning lines.
    const pf = Math.min(6, 500 / nb) * H;
    const size = Math.min(1.3, Math.max(0.3, 0.11 * this.R));
    for (let k = 1; k < n; k++) {
      if (!burning[k]) continue;
      const o = k * 3;
      const can = k < nCan1;
      const iv = 1 / H;
      const e = Math.min(1, ex[k]) * 12;
      const vx = (pos[o] - prev[o]) * iv;
      const vy = (pos[o + 1] - prev[o + 1]) * iv;
      const vz = (pos[o + 2] - prev[o + 2]) * iv;
      const j = this.jetDir;
      if (Math.random() < pf * (can ? 1 : 0.5)) {
        const r = () => (Math.random() - 0.5) * 1.5;
        fire.spawn(
          pos[o],
          pos[o + 1],
          pos[o + 2],
          vx + j.x * e + r(),
          vy + j.y * e + r(),
          vz + j.z * e + r(),
          (can ? size : size * 0.45) * (0.7 + 0.6 * Math.random()),
          0.35 + 0.45 * Math.random(),
        );
      }
      if (!can && Math.random() < 1.5 * H) {
        fire.spawn(
          pos[o],
          pos[o + 1],
          pos[o + 2],
          vx,
          vy,
          vz,
          0.07 + 0.05 * Math.random(),
          0.8 + 0.8 * Math.random(),
          true,
        );
      }
    }
  }

  /**
   * Keep the cloth out of the hull: each particle, in the vessel's axes, is pushed out of any part's
   * frustum (plus a margin) the shortest way: sideways, or over the top or bottom face.
   */
  private collide(attachW: THREE.Vector3) {
    for (let k = 1; k < this.n; k++)
      if (!this.held[k] && this.meets(k, k, 0, attachW) && this.tangled)
        this.catches(k, attachW);
    if (!this.tangled) return;
    // Its lines too, between their bits, or they would go through the ship they are to wind round.
    for (let c = this.cLine0; c < this.cA.length; c++) {
      if (this.broken[c]) continue;
      for (const u of ALONG) this.meets(this.cA[c], this.cB[c], u, attachW);
    }
  }

  /** The point u of the way from bit a to bit b, if it is in the hull, moved out of it, and they with it. Was it? */
  private meets(a: number, b: number, u: number, at: THREE.Vector3): boolean {
    const { pos, prev, col, mi: m } = this;
    const M = 0.08;
    const top = this.colTop + M;
    const bot = this.colBot - M;
    const R2 = (this.colR + M) ** 2;
    const i = a * 3;
    const j = b * 3;
    const x = pos[i] + (pos[j] - pos[i]) * u;
    const y = pos[i + 1] + (pos[j + 1] - pos[i + 1]) * u;
    const z = pos[i + 2] + (pos[j + 2] - pos[i + 2]) * u;
    const wx = x + at.x;
    const wy = y + at.y;
    const wz = z + at.z; // from the vessel origin
    let lx = m[0] * wx + m[1] * wy + m[2] * wz;
    let ly = m[3] * wx + m[4] * wy + m[5] * wz;
    let lz = m[6] * wx + m[7] * wy + m[8] * wz;
    if (ly > top || ly < bot || lx * lx + lz * lz > R2) return false;
    let hit = false;
    for (let c = 0; c < col.length; c += 6) {
      const y0 = col[c + 2] - M;
      const y1 = col[c + 3] + M;
      if (ly < y0 || ly > y1) continue;
      let dx = lx - col[c];
      let dz = lz - col[c + 1];
      const v = Math.min(
        1,
        Math.max(0, (ly - col[c + 2]) / (col[c + 3] - col[c + 2] || 1)),
      );
      const r = col[c + 4] + (col[c + 5] - col[c + 4]) * v + M;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      let d = Math.sqrt(d2);
      const pr = r - d;
      const pt = y1 - ly;
      const pb = ly - y0;
      if (pr <= pt && pr <= pb) {
        if (d < 1e-5) {
          dx = 1;
          dz = 0;
          d = 1;
        }
        lx = col[c] + (dx / d) * r;
        lz = col[c + 1] + (dz / d) * r;
      } else ly = pt < pb ? y1 : y0;
      hit = true;
    }
    if (!hit) return false;
    // Back to the sim frame (transpose of m), with friction: keep 60 % of the velocity.
    const by = [
      m[0] * lx + m[3] * ly + m[6] * lz - at.x - x,
      m[1] * lx + m[4] * ly + m[7] * lz - at.y - y,
      m[2] * lx + m[5] * ly + m[8] * lz - at.z - z,
    ];
    const wa = a && !this.held[a] ? 1 - u : 0;
    const wb = b && !this.held[b] && b !== a ? u : 0;
    const all = wa * (1 - u) + wb * u;
    if (!all) return true;
    for (const [k, w] of [
      [i, wa / all],
      [j, wb / all],
    ]) {
      if (!w) continue;
      for (let e = 0; e < 3; e++) {
        const v = pos[k + e] - prev[k + e];
        pos[k + e] += by[e] * w;
        prev[k + e] = pos[k + e] - v * 0.6;
      }
    }
    return true;
  }
  /** Tangled: what touches the ship catches on it, and goes where it goes from then on (vessel axes). */
  private readonly held: Uint8Array;
  private readonly heldAt: Float32Array;
  private catches(k: number, at: THREE.Vector3) {
    const { pos, mi: m, heldAt: h } = this;
    const o = k * 3;
    const x = pos[o] + at.x;
    const y = pos[o + 1] + at.y;
    const z = pos[o + 2] + at.z;
    for (let e = 0; e < 3; e++)
      h[o + e] = m[e * 3] * x + m[e * 3 + 1] * y + m[e * 3 + 2] * z;
    this.held[k] = 1;
  }
  private hold(at: THREE.Vector3) {
    const { pos, prev, mi: m, heldAt: h } = this;
    for (let k = 1; k < this.n; k++) {
      if (!this.held[k]) continue;
      const o = k * 3;
      const was = [at.x, at.y, at.z];
      for (let e = 0; e < 3; e++)
        prev[o + e] = pos[o + e] =
          m[e] * h[o] + m[e + 3] * h[o + 1] + m[e + 6] * h[o + 2] - was[e];
    }
  }

  /**
   * The air inside: pull the canopy softly toward its inflated (reefed) shape about its own axis
   * (attach point → canopy centre, leaning downwind), at full line stretch. The gores breathe.
   */
  private inflate(infl: number, wdir: THREE.Vector3) {
    const pos = this.pos;
    const t = this.t;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let k = 1; k < 2 + RINGS * GORES; k++) {
      cx += pos[k * 3];
      cy += pos[k * 3 + 1];
      cz += pos[k * 3 + 2];
    }
    const ax = this.axis
      .set(cx, cy, cz)
      .normalize()
      .addScaledVector(wdir, 0.3 * infl)
      .normalize();
    // Roll reference: gore 0's skirt node, so the target turns with the canopy instead of spinning it.
    const s0 = (2 + (RINGS - 1) * GORES) * 3;
    const e1 = _e1.set(pos[s0], pos[s0 + 1], pos[s0 + 2]);
    e1.addScaledVector(ax, -e1.dot(ax));
    if (e1.lengthSq() < 1e-8) e1.set(1, 0, 0).addScaledVector(ax, -ax.x);
    e1.normalize();
    const e3 = _e3.crossVectors(e1, ax);
    // Profile: ring radii from the reefing caps, heights so the radial tapes keep their length, the
    // skirt where the lines reach.
    const breathe = 1 + 0.035 * Math.sin(t * 1.9) + 0.02 * Math.sin(t * 4.3);
    const pr = this.profR;
    const py = this.profY;
    for (let j = 0; j <= RINGS; j++)
      pr[j] = this.ringR[j] * this.cap(j) * breathe;
    py[RINGS] = Math.sqrt(
      Math.max(0, (1.12 * this.lineLen) ** 2 - pr[RINGS] ** 2),
    ); // a bit beyond: lines pulled taut
    for (let j = RINGS; j > 0; j--) {
      const dr = pr[j] - pr[j - 1];
      const tp = this.tape[j];
      py[j - 1] =
        py[j] + Math.sqrt(Math.max(0.05 * tp * tp, tp * tp - dr * dr));
    }
    const k = 0.1 * infl;
    const pull = (o: number, r: number, y: number, i: number) => {
      const c = this.cosG[i];
      const s = this.sinG[i];
      pos[o] += (e1.x * r * c + ax.x * y + e3.x * r * s - pos[o]) * k;
      pos[o + 1] += (e1.y * r * c + ax.y * y + e3.y * r * s - pos[o + 1]) * k;
      pos[o + 2] += (e1.z * r * c + ax.z * y + e3.z * r * s - pos[o + 2]) * k;
    };
    pull(3, 0, py[0], 0);
    for (let j = 1; j <= RINGS; j++) {
      for (let i = 0; i < GORES; i++) {
        // Each gore billows on its own a little.
        const b = 1 + 0.05 * Math.sin(t * 2.7 + i * 2.3 + j * 0.4);
        pull((2 + (j - 1) * GORES + i) * 3, pr[j] * b, py[j], i);
      }
    }
  }

  /** The reefing line: a hard cap on each ring's circumference (see cap). */
  private reefRings() {
    if (this.reefK >= 1) return;
    const pos = this.pos;
    for (let j = 2; j <= RINGS; j++) {
      const s0 = 2 + (j - 1) * GORES;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let per = 0;
      for (let i = 0; i < GORES; i++) {
        const o = (s0 + i) * 3;
        cx += pos[o];
        cy += pos[o + 1];
        cz += pos[o + 2];
      }
      cx /= GORES;
      cy /= GORES;
      cz /= GORES;
      for (let i = 0; i < GORES; i++) {
        const o = (s0 + i) * 3;
        const p = (s0 + ((i + 1) % GORES)) * 3;
        per += Math.hypot(
          pos[p] - pos[o],
          pos[p + 1] - pos[o + 1],
          pos[p + 2] - pos[o + 2],
        );
      }
      const max = this.ringPer[j] * this.cap(j);
      if (per <= max) continue;
      const k = max / per;
      for (let i = 0; i < GORES; i++) {
        const o = (s0 + i) * 3;
        pos[o] = cx + (pos[o] - cx) * k;
        pos[o + 1] = cy + (pos[o + 1] - cy) * k;
        pos[o + 2] = cz + (pos[o + 2] - cz) * k;
      }
    }
  }

  /** Write the particles into the canopy's own frame (vessel axes, origin at the attach point). */
  private draw(qV: THREE.Quaternion) {
    const qi = _q.copy(qV).invert();
    const x = qi.x;
    const y = qi.y;
    const z = qi.z;
    const w = qi.w;
    const m00 = 1 - 2 * (y * y + z * z);
    const m01 = 2 * (x * y - z * w);
    const m02 = 2 * (x * z + y * w);
    const m10 = 2 * (x * y + z * w);
    const m11 = 1 - 2 * (x * x + z * z);
    const m12 = 2 * (y * z - x * w);
    const m20 = 2 * (x * z - y * w);
    const m21 = 2 * (y * z + x * w);
    const m22 = 1 - 2 * (x * x + y * y);
    const P = this.pos;
    const N = this.nrm;
    const vtx = this.vtx;
    const tri = this.tris;
    // Smooth normals per particle (world axes), rotated with the positions.
    N.fill(0);
    for (let q = 0; q < tri.length; q += 3) {
      const a = tri[q] * 3;
      const b = tri[q + 1] * 3;
      const c = tri[q + 2] * 3;
      const e1x = P[b] - P[a];
      const e1y = P[b + 1] - P[a + 1];
      const e1z = P[b + 2] - P[a + 2];
      const e2x = P[c] - P[a];
      const e2y = P[c + 1] - P[a + 1];
      const e2z = P[c + 2] - P[a + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      N[a] += nx;
      N[a + 1] += ny;
      N[a + 2] += nz;
      N[b] += nx;
      N[b + 1] += ny;
      N[b + 2] += nz;
      N[c] += nx;
      N[c + 1] += ny;
      N[c + 2] += nz;
    }
    const g = this.mesh.geometry;
    const pa = g.attributes.position as THREE.BufferAttribute;
    const na = g.attributes.normal as THREE.BufferAttribute;
    const pv = pa.array as Float32Array;
    const nv = na.array as Float32Array;
    for (let v = 0; v < vtx.length; v++) {
      const o = vtx[v] * 3;
      const d = v * 3;
      const px = P[o];
      const py = P[o + 1];
      const pz = P[o + 2];
      pv[d] = m00 * px + m01 * py + m02 * pz;
      pv[d + 1] = m10 * px + m11 * py + m12 * pz;
      pv[d + 2] = m20 * px + m21 * py + m22 * pz;
      const nx = N[o];
      const ny = N[o + 1];
      const nz = N[o + 2];
      const il = this.pSign / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      nv[d] = (m00 * nx + m01 * ny + m02 * nz) * il;
      nv[d + 1] = (m10 * nx + m11 * ny + m12 * nz) * il;
      nv[d + 2] = (m20 * nx + m21 * ny + m22 * nz) * il;
    }
    pa.needsUpdate = true;
    na.needsUpdate = true;
    const la = this.lines.geometry.attributes.position as THREE.BufferAttribute;
    const lv = la.array as Float32Array;
    const li = this.lineIdx;
    for (let v = 0; v < li.length; v++) {
      const o = li[v] * 3;
      const d = v * 3;
      const px = P[o];
      const py = P[o + 1];
      const pz = P[o + 2];
      lv[d] = m00 * px + m01 * py + m02 * pz;
      lv[d + 1] = m10 * px + m11 * py + m12 * pz;
      lv[d + 2] = m20 * px + m21 * py + m22 * pz;
    }
    // Burning: char and glow per vertex; lines glow, blacken, and vanish segment by segment as they part.
    if (this.parted) {
      for (let v = 1; v < li.length; v += 2) {
        if (this.broken[this.cLine0 + (v >> 1)]) {
          const d = v * 3;
          lv[d] = lv[d - 3];
          lv[d + 1] = lv[d - 2];
          lv[d + 2] = lv[d - 1]; // a parted segment: collapsed
        }
      }
    }
    la.needsUpdate = true;
    if (!this.hot && !this.burnDirty) return;
    this.burnDirty = this.hot;
    const ba = g.attributes.burn as THREE.BufferAttribute;
    const bv = ba.array as Float32Array;
    const ch = this.char;
    const t = this.t;
    const glow = (k: number) =>
      this.burning[k]
        ? (0.75 + 0.25 * Math.sin(t * 23 + k * 1.7)) * (1 - ch[k] * ch[k])
        : Math.min(1, this.heat[k]) * 0.35;
    for (let v = 0; v < vtx.length; v++) {
      const k = vtx[v];
      bv[v * 2] = ch[k];
      bv[v * 2 + 1] = glow(k);
    }
    ba.needsUpdate = true;
    const ca = this.lines.geometry.attributes.color as THREE.BufferAttribute;
    const cv = ca.array as Float32Array;
    for (let v = 0; v < li.length; v++) {
      const k = li[v];
      const d = v * 3;
      const dk = 1 - 0.95 * ch[k];
      const gl = glow(k) * 3;
      cv[d] = LINE_COL.r * dk + gl;
      cv[d + 1] = LINE_COL.g * dk + gl * 0.35;
      cv[d + 2] = LINE_COL.b * dk + gl * 0.06;
    }
    ca.needsUpdate = true;
  }
}

/**
 * A ship's open canopies spread out of each other's way (sim/chutes spread): each leans on its lines' attach point, at (world
 * axes, from the ship), until its middle is clear of the others'. vAir: the ship's velocity through the air.
 */
export function spreadCloths(
  cl: ChuteCloth[],
  at: THREE.Vector3[],
  vAir: THREE.Vector3,
) {
  const sp = vAir.length();
  if (cl.length < 2 || sp < 1) {
    for (const c of cl) c.splay(null);
    return;
  }
  const w = _sw.copy(vAir).multiplyScalar(-1 / sp); // downwind: where canopies stream
  const u = _su.set(1, 0, 0);
  if (Math.abs(u.dot(w)) > 0.9) u.set(0, 0, 1);
  u.addScaledVector(w, -u.dot(w)).normalize();
  const v = _sv.crossVectors(w, u);
  const hung = cl.map((c, i): Hung => {
    const r = c.openR;
    const L = Math.max(HANG * c.size, c.middle(_v).length());
    return { h: at[i].dot(w) + L, x: at[i].dot(u), y: at[i].dot(v), r, L };
  });
  spread(hung).forEach(([x, y], i) => {
    const c = cl[i];
    const L = hung[i].L;
    if (!(hung[i].r > 0) || Math.hypot(x, y) < 0.01 * L) return c.splay(null);
    const a = Math.sqrt(Math.max(0.1 * L * L, L * L - x * x - y * y));
    c.splay(
      _v
        .copy(w)
        .multiplyScalar(a)
        .addScaledVector(u, x)
        .addScaledVector(v, y)
        .normalize(),
    );
  });
}
const _sw = new THREE.Vector3();
const _su = new THREE.Vector3();
const _sv = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _w = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _b = new THREE.Vector3();
