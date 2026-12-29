/**
 * Those outside, mirrored: in the metal and paint of a ship they are close to, in water and in puddles. The world isn't
 * drawn again for it. Each has a small picture taken of them, as the hull or the water sees them, which stands where they
 * are like a card; a mirrored ray that meets the card shows what is on it, blurred by how rough the surface is and how far
 * they are. Surfaces that mirror the sky ask here first. High and Ultra only (quality.ts mirrors).
 */
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  cameraPosition,
  cross,
  dot,
  float,
  fwidth,
  length,
  log2,
  materialEnvIntensity,
  max,
  metalness,
  mix,
  normalWorld,
  normalWorldGeometry,
  normalize,
  pmremTexture,
  renderGroup,
  positionWorld,
  reflect,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Q } from "../quality";
import { keepShadows } from "./crewShadow";

type Node = any;
const MOST = 3; // people, at most, in one mirror
const TILE = 256; // px of a card's edge
const HALF = 1.45; // m, half a card's edge: a person with arms out, and room for the blur
/** Told to every material each frame: three looks at a plain one's own values only when it changes itself. */
const told = <T>(v: T) =>
  uniform(v as never).setGroup(renderGroup) as Node & {
    value: T;
  };
const card = () => ({
  at: told(new THREE.Vector3()),
  right: told(new THREE.Vector3(1, 0, 0)),
  up: told(new THREE.Vector3(0, 1, 0)),
  /** Toward what mirrors it. */
  face: told(new THREE.Vector3(0, 0, 1)),
  on: told(0),
});

class Mirror {
  readonly cards = Array.from({ length: MOST }, card);
  readonly target = new THREE.RenderTarget(TILE * MOST, TILE, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.NoColorSpace,
  });
  /** reach: m, how far off somebody is still mirrored. */
  constructor(
    readonly reach: number,
    /** The cards turn to whatever looks at them: a door stands across the hull, a fin out of it. Upright ones stay as they were taken. */
    readonly turns = false,
  ) {}
}
/** The sky's light on a hull, from all round: which way is up, and how much air there is (0 none .. 1). */
const skyUp = told(new THREE.Vector3(0, 1, 0));
const skyAir = told(1);
/** How much air there is overhead by height alone, day or night (0 none .. 1): with none, the sky a hull mirrors is black. */
const skyThick = told(1);
export function setSkyFill(up: THREE.Vector3, air: number, thick: number) {
  skyUp.value.copy(up);
  skyAir.value = air;
  skyThick.value = thick;
}
/** What the canvas sky (shine.ts) lights a face looking straight up and one looking down with: its cosine-weighted mean, linear. */
const HIGH = new THREE.Vector3(0.125, 0.217, 0.404);
const LOW = new THREE.Vector3(0.082, 0.098, 0.099);
const skyFill = () =>
  mix(vec3(LOW), vec3(HIGH), dot(normalWorld, skyUp).mul(0.5).add(0.5)).mul(
    skyAir,
  );

const hull = new Mirror(14, true);
const water = new Mirror(40);

/**
 * What the ray from p meets of them: their light × how much of it is them, and that. ray: which way it goes, by whom it is
 * to meet; rough: how much it is blurred for each metre to them; far: how much of a card a pixel covers there, where
 * derivatives can't be taken.
 */
function met(
  m: Mirror,
  p: Node,
  ray: (c: ReturnType<typeof card>) => Node,
  rough: Node,
  far?: Node,
): Node {
  return Fn(() => {
    const o = vec4(0).toVar();
    m.cards.slice(0, Q().mirrors).forEach((c, i) => {
      const face: Node = m.turns ? normalize(p.sub(c.at)).toVar() : c.face;
      const right: Node = m.turns
        ? normalize(cross(c.up, face)).toVar()
        : c.right;
      const up: Node = m.turns ? cross(face, right) : c.up;
      const d: Node = ray(c).toVar();
      const t: Node = dot(c.at.sub(p), face)
        .div(dot(d, face).min(-1e-3))
        .toVar();
      const hit = p.add(d.mul(t)).sub(c.at);
      const uv: Node = vec2(dot(hit, right), dot(hit, up))
        .div(2 * HALF)
        .toVar();
      const px: Node = far ?? (length(fwidth(uv)) as Node).toVar();
      If(
        c.on
          .greaterThan(0)
          .and(t.greaterThan(0))
          .and(t.lessThan(m.reach))
          .and(max(uv.x.abs(), uv.y.abs()).lessThan(0.5)),
        () => {
          const wide = max(px, rough.mul(t).div(2 * HALF)).mul(TILE);
          const s: Node = texture(
            m.target.texture,
            vec2(uv.x.add(0.5 + i).div(MOST), float(0.5).sub(uv.y)),
          ).level(log2(max(wide, 1)).min(5));
          const seen = c.on.mul(smoothstep(m.reach, m.reach * 0.5, t));
          // (the nearest is the first: those behind show round them)
          o.addAssign(s.mul(seen).mul(o.a.oneMinus()));
        },
      );
    });
    return o;
  })();
}

/** Over what water or a puddle mirrors (light): them. d: the mirrored ray in the scene. */
export function crewInWater(light: Node, d: Node, rough: number): Node {
  // (Asked when the shader is built, not when the material is made: another level builds it anew.)
  return Fn(() => {
    if (!Q().mirrors) return light;
    const c = met(
      water,
      positionWorld,
      () => d,
      float(rough),
      float(1 / TILE),
    ).toVar();
    // (Brighter than they are: so little of what is above water shows in it, seen from standing height.)
    return light.mul(c.a.oneMinus()).add(c.rgb.mul(1.7));
  })();
}

/**
 * Over the sky that metal mirrors: them. In place of a material's envMap, which it must have too then (its strength and turn
 * are read from there). sky null: it mirrors no sky, and is as it always was while nobody is by it.
 * The light it takes from all round isn't read from that picture: it is `skyFill`, which goes with the air.
 */
class CrewInMetal extends THREE.Node {
  constructor(
    private readonly sky: THREE.Texture | null,
    /** false: nobody shows in it. */
    readonly crew = true,
    /** How much of the sky, and of them, a point mirrors (0 or 1); none: all of both. */
    private readonly by?: { sky: Node; crew: Node },
  ) {
    super("vec3");
  }
  customCacheKey() {
    return this.crew ? Q().mirrors : 0;
  }
  setup(builder: THREE.NodeBuilder) {
    let all: Node = this.sky ? pmremTexture(this.sky) : vec3(0);
    const asked = builder.context as {
      getTextureLevel(n: unknown): Node;
      getUV(n: unknown, b: THREE.NodeBuilder): Node;
    };
    const rough = asked.getTextureLevel(this);
    // Above the air the blue and the horizon go: what a ray meets upward is dark, the lit world below stays.
    if (this.sky && !rough.isConstNode) {
      const edge: Node = rough.mul(0.5).add(0.08);
      const above = smoothstep(
        edge.negate(),
        edge,
        dot(asked.getUV(this, builder), skyUp),
      );
      all = all.mul(above.mul(skyThick.oneMinus()).mul(0.96).oneMinus());
    }
    const sky: Node = this.by ? all.mul(this.by.sky) : all;
    // (The light from all round, asked for with a plain 1, is the sky's alone.)
    if (rough.isConstNode) {
      const fill: Node = this.sky ? skyFill() : all;
      return this.by ? fill.mul(this.by.sky) : fill;
    }
    if (!this.crew || !Q().mirrors) return sky;
    const look = normalize(positionWorld.sub(cameraPosition)).toVar();
    // As it is, a hull makes them a sliver, being round, and a door shows them from one spot only. So a round one is
    // flatter, where it faces them; and a flat one leans toward the way it would have to face to show them.
    // (the hull's own bend: not that of the bolts and seams drawn in it)
    const bent = length(fwidth(normalWorldGeometry))
      .div(length(fwidth(positionWorld)).max(1e-5))
      .toVar();
    const c = met(
      hull,
      positionWorld,
      ({ at, face }) => {
        const n = normalWorld;
        const there = normalize(at.sub(positionWorld)).toVar();
        const round = smoothstep(0, 0.4, bent).toVar();
        const flatter = smoothstep(0, 0.6, dot(n, face).negate()).mul(round);
        const lean = smoothstep(0, 0.35, dot(n, there)).mul(round.oneMinus());
        const turned = mix(
          mix(n, face.negate(), flatter.mul(0.7)),
          normalize(there.sub(look)),
          lean.mul(0.5),
        );
        return reflect(look, normalize(turned));
      },
      rough.mul(rough).mul(0.35),
    ).toVar();
    // Paint mirrors far less than metal: more of it there, or nobody would see it.
    const lit = c.rgb
      .mul(float(3).div(max(metalness, 0.2)))
      .div(max(c.r, max(c.g, c.b)).mul(2).add(1));
    const them = lit.div(max(materialEnvIntensity, 0.02));
    if (!this.by) return mix(sky, vec3(0), c.a).add(them);
    return mix(sky, vec3(0), c.a.mul(this.by.crew)).add(them.mul(this.by.crew));
  }
}
const nodes = new Map<THREE.Texture | null, CrewInMetal[]>();
/** This material mirrors the people beside it (crew false: it doesn't) as well as its sky, if it has one. */
export function mirrorsCrew<M extends THREE.Material>(m: M, crew = true): M {
  const sky = (m as unknown as THREE.MeshStandardMaterial).envMap ?? null;
  let both = nodes.get(sky);
  if (!both) nodes.set(sky, (both = []));
  const n = (both[+crew] ??= new CrewInMetal(sky, crew));
  (m as unknown as { envNode: Node }).envNode = n;
  return m;
}
/** The same for a material whose points mirror different things: how much of the sky, and of them, each does (0 or 1). */
export function mirrorsBy(
  m: THREE.MeshStandardMaterial,
  sky: Node,
  crew: Node,
) {
  const n = new CrewInMetal(m.envMap, true, { sky, crew });
  (m as unknown as { envNode: Node }).envNode = n;
}

/** One of them alone, lit by the sun and the sky; they stay where they are in the real scene. */
const stage = new THREE.Scene();
stage.matrixWorldAutoUpdate = false;
const eye = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0.05, 6);
const mid = new THREE.Vector3();
const to = new THREE.Vector3();
const black = new THREE.Color(0);
const was = new THREE.Color();

/** toward: from somebody's middle to what mirrors them (unit), or null: nothing near. */
function shoot(
  m: Mirror,
  renderer: THREE.WebGPURenderer,
  lights: THREE.Light[],
  people: THREE.Object3D[],
  toward: (mid: THREE.Vector3, out: THREE.Vector3) => boolean,
) {
  const n = Q().mirrors;
  let k = 0;
  const { texture: picture } = m.target;
  const taken: [THREE.Object3D, ReturnType<typeof card>][] = [];
  for (const g of people) {
    if (k === n) break;
    mid.set(0, 0.9, 0).applyMatrix4(g.matrixWorld);
    if (!toward(mid, to)) continue;
    const c = m.cards[k++];
    c.at.value.copy(mid);
    c.face.value.copy(to);
    // Upright as they are, unless they are seen from above or below.
    c.up.value.setFromMatrixColumn(g.matrixWorld, 1).normalize();
    if (Math.abs(c.up.value.dot(to)) > 0.95)
      c.up.value.setFromMatrixColumn(g.matrixWorld, 2).normalize();
    c.right.value.crossVectors(c.up.value, to).normalize();
    c.up.value.crossVectors(to, c.right.value);
    taken.push([g, c]);
  }
  m.cards.forEach((c, i) => (c.on.value = i < k ? 1 : 0));
  taken.forEach(([g, c], i) => {
    stage.children = [...lights, g];
    eye.position.copy(c.at.value).addScaledVector(c.face.value, 3);
    eye.up.copy(c.up.value);
    eye.lookAt(c.at.value);
    eye.updateMatrixWorld();
    m.target.viewport.set(i * TILE, 0, TILE, TILE);
    renderer.autoClear = i === 0;
    picture.generateMipmaps = i === k - 1;
    renderer.setRenderTarget(m.target);
    renderer.render(stage, eye);
  });
}

const dark = (m: Mirror) => m.cards.forEach((c) => (c.on.value = 0));
let turn = 0;
/**
 * Before the frame is drawn. people: those outside, nearest to the camera first; a, b, r: the ship as a rod so thick;
 * wet: there is water or a puddle by them.
 */
export function crewMirrorFrame(o: {
  renderer: THREE.WebGPURenderer;
  sun: THREE.DirectionalLight;
  sky: THREE.Light;
  people: THREE.Object3D[];
  ship: { a: THREE.Vector3; b: THREE.Vector3; r: number } | null;
  camera: THREE.Vector3;
  up: THREE.Vector3;
  wet: boolean;
}) {
  const { renderer, sun, sky, people, ship, camera, up, wet } = o;
  if (!ship || !people.length) dark(hull);
  if (!wet || !people.length) dark(water);
  if (!Q().mirrors || !people.length) return;
  // On High one of the two a frame, by turns.
  turn ^= 1;
  const both = Q().mirrors > 1 || !(ship && wet);
  const target = renderer.getRenderTarget();
  const alpha = renderer.getClearAlpha();
  const { autoClear } = renderer;
  renderer.getClearColor(was);
  renderer.setClearColor(black, 0);
  keepShadows(sun, () => {
    const line = new THREE.Line3();
    if (ship && (both || turn))
      shoot(hull, renderer, [sun, sky], people, (p, out) => {
        line.set(ship.a, ship.b).closestPointToPoint(p, true, out).sub(p);
        const d = out.length();
        out.divideScalar(d || 1);
        return d > 0.1 && d - ship.r < hull.reach;
      });
    // Water sees them from below, on the side the camera is.
    if (wet && (both || !turn))
      shoot(water, renderer, [sun, sky], people, (p, out) => {
        out.copy(camera).sub(p);
        const h = out.dot(up);
        out.addScaledVector(up, -h);
        const d = out.length();
        out.addScaledVector(up, -Math.min(Math.abs(h), d)).normalize();
        return d > 0.1 && d < water.reach;
      });
  });
  renderer.autoClear = autoClear;
  renderer.setClearColor(was, alpha);
  renderer.setRenderTarget(target);
}
