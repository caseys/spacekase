import * as THREE from "three/webgpu";
import {
  Fn,
  asin,
  atan,
  clamp,
  dot,
  float,
  luminance,
  mix,
  normalView,
  normalWorld,
  normalize,
  output,
  positionLocal,
  positionViewDirection,
  pow,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { worldsName } from "../sim/added";
import { SELENE, type Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { CLIMATE } from "../terrain/climate";
import { pictureFor } from "../terrain/pictures";
import type { Ball, BallRequest } from "../terrain/atlasWorker";
import atlasWorker from "../terrain/atlasWorker.ts?worker&url";
import { smallOf } from "./worldPicture";
import { WATERS, farColor, paletteOf } from "./worldColors";
import { setTurn } from "./turn";
import { SUN_DIR } from "./terrain";

type Node = any;
/** Its picture: points round it and from pole to pole. */
const W = 256;
const H = 128;
/** How bright its sunlit side is in full daylight under thick air, next to at night: faint, as the stars are then. */
const BY_DAY = 0.5;

const ss = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** sRGB bytes of a color number, and between two. */
const rgb = (c: number): [number, number, number] => [
  c >> 16,
  (c >> 8) & 255,
  c & 255,
];
/** Into `to` (which may be a or b): nothing made, as paint() mixes some 100k times in one frame. */
const lerp = (to: number[], a: number[], b: number[], t: number) => {
  for (let i = 0; i < 3; i++) to[i] = a[i] + (b[i] - a[i]) * t;
};
const TERRA = {
  lush: rgb(0x3e5a2c),
  dry: rgb(0xb39a68),
  tundra: rgb(0x7d776b),
  snow: rgb(0xeef3f8),
  rock: rgb(0x857c70),
  seaIce: rgb(0xe8eef3),
};
const CLOUD = rgb(0xf2f4f6);

/**
 * The world's colors over its baked heights (terrain/atlasWorker.ts ball): what its terrain shows from orbit, roughly. Pale and
 * dark ground by aux, the sea by depth, and on worlds that live (terrain/climate.ts) woods, dry land, tundra and ice; clouds
 * over it where there is air.
 */
function paint(b: Body, d: Ball): Uint8Array {
  const moon = b.id === SELENE.id; // its own greys (terrain.ts)
  const pal = moon
    ? { ...paletteOf(b), light: 0x94928f, dark: 0x3b3b40 }
    : paletteOf(b);
  const [light, dark] = [rgb(pal.light), rgb(pal.dark)];
  const glow = pal.glow === undefined ? null : rgb(pal.glow);
  const water = WATERS[b.name];
  const own = b.sea?.color;
  const deep = rgb(own ?? water?.deep ?? 0x03142e);
  const blue = rgb(own ?? water?.blue ?? 0x16507a);
  if (own !== undefined) deep.forEach((x, i) => (deep[i] = x * 0.45));
  const terra = b.look === "terra";
  const out = new Uint8Array(W * H * 4);
  const c = [0, 0, 0];
  for (let k = 0; k < W * H; k++) {
    const h = d.h[k];
    const T = d.T[k];
    if (b.ocean && h < 0) {
      lerp(c, deep, blue, ss(-900, -80, h));
      if (terra)
        lerp(c, c, TERRA.seaIce, ss(CLIMATE.ice + 2, CLIMATE.ice - 2, T));
    } else if (terra) {
      lerp(c, TERRA.lush, TERRA.dry, d.dry[k]);
      lerp(c, c, TERRA.tundra, ss(CLIMATE.tundra[0], CLIMATE.tundra[1], T));
      lerp(c, c, TERRA.rock, ss(700, 1300, h));
      lerp(c, c, TERRA.snow, ss(CLIMATE.ice + 4, CLIMATE.ice, T));
    } else {
      const aux = Math.max(0, Math.min(1, d.aux[k]));
      lerp(c, light, dark, aux);
      if (glow) lerp(c, c, glow, aux * 0.25); // the lava
    }
    if (b.atmosphere) lerp(c, c, CLOUD, Math.min(1, d.cloud[k]) * 0.8);
    const o = k * 4;
    out[o] = c[0];
    out[o + 1] = c[1];
    out[o + 2] = c[2];
    out[o + 3] = 255;
  }
  return out;
}

/**
 * The colour of its air's edge seen side on, at full sun: as the sky's own rim has it past the edge (backdrop.ts), the ambient
 * sky light times what the air scatters along a look that grazes the ground (a column of sqrt(2πRH)). Linear.
 */
function limbColor(b: Body): [number, number, number] {
  const a = b.atmosphere!;
  const beta = a.sky?.rayleigh ?? [5.8e-6, 13.5e-6, 33.1e-6]; // (sky.ts's own)
  const amb = a.sky?.ambient ?? [0.35, 0.48, 0.7];
  const column = Math.sqrt(2 * Math.PI * b.radius * a.scaleHeight);
  return [0, 1, 2].map(
    (i) => amb[i] * 1.3 * (1 - Math.exp(-beta[i] * column)),
  ) as [number, number, number];
}

interface Stand {
  b: Body;
  mesh: THREE.Mesh;
  /** How much of its air's edge it draws, 0..1: none where the sky draws that air itself (frameView). Airless: none. */
  edge: Node | null;
  /** Its picture, read round the ball. */
  look: Node;
  asked: boolean;
}

/**
 * Stand-ins for solid bodies when another world is the one near (and while their terrain is still loading): a sunlit sphere
 * with a small picture of the world, its average colour until that is there. Full terrain costs tens of MB per body.
 * In daylight under air one only adds light to the sky behind it, as Photoshop's Screen does: its dark side is the sky's,
 * its lit side pale. At night and in space it is solid and hides the stars.
 */
export class DistantBodies {
  readonly group = new THREE.Group();
  /** 1 at night and in space, 0 in full daylight under thick air (frameView, as the stars have it). */
  readonly uDark = uniform(1);
  /** How strong the sunlight is, at most full: none between the stars (as GasGiant's). */
  readonly uLight = uniform(1);
  private readonly geo = new THREE.SphereGeometry(1, 48, 24);
  private readonly stands = new Map<number, Stand>();
  /** To be baked, one at a time in a worker of its own. */
  private readonly queue: Stand[] = [];
  private baking = false;

  constructor(bodies: readonly Body[]) {
    // Premultiplied: its light is added, and it hides as much of what is behind as it is bright (all of it in the dark).
    const shineOf = (add: Node | null): Node =>
      Fn(() => {
        const own = add ? output.rgb.add(add) : output.rgb;
        const lit = own.mul(mix(BY_DAY, 1, this.uDark)).toVar();
        const a = mix(clamp(luminance(lit), 0, 1), 1, this.uDark);
        return vec4(lit, a);
      })();
    const shine = shineOf(null);
    // Its air seen side on, at the edge of the disc and only where the sun is on it: a Fresnel rim (as GasGiant's).
    const rim = pow(
      float(1).sub(clamp(dot(normalView, positionViewDirection), 0, 1)),
      3,
    )
      .mul(smoothstep(-0.1, 0.25, dot(normalWorld, SUN_DIR)))
      .mul(this.uLight);
    const d = normalize(positionLocal); // planet-fixed: the mesh is turned as the world is
    const at = vec2(
      atan(d.z.negate(), d.x)
        .div(2 * Math.PI)
        .add(0.5),
      asin(clamp(d.y, -1, 1))
        .div(-Math.PI)
        .add(0.5),
    );
    for (const b of bodies) {
      const c = farColor(b).getHex(THREE.SRGBColorSpace);
      const blank = new THREE.DataTexture(
        new Uint8Array([...rgb(c), 255]),
        1,
        1,
      );
      blank.colorSpace = THREE.SRGBColorSpace;
      blank.needsUpdate = true;
      const look = texture(blank, at);
      const mat = new THREE.MeshLambertNodeMaterial({
        transparent: true,
        premultipliedAlpha: true,
        fog: false, // (VR's haze would add the sky's light over the sky's own)
      });
      mat.colorNode = look;
      const edge = b.atmosphere ? uniform(1) : null;
      mat.outputNode = edge
        ? shineOf(vec3(...limbColor(b)).mul(rim).mul(edge))
        : shine;
      const m = new THREE.Mesh(this.geo, mat);
      m.scale.setScalar(b.radius * 0.998); // just inside the terrain as that loads in over it
      m.renderOrder = -1.5; // after the stars, before the clouds
      m.visible = false;
      this.stands.set(b.id, { b, mesh: m, look, edge, asked: false });
      this.group.add(m);
    }
  }

  /** spin: how far the world has turned. */
  place(id: number, bodyRel: Vec3, spin: number, visible: boolean) {
    const s = this.stands.get(id);
    if (!s) return;
    s.mesh.visible = visible;
    if (!visible) return;
    s.mesh.position.set(bodyRel[0], bodyRel[1], bodyRel[2]);
    setTurn(s.mesh, s.b, spin);
    if (!s.asked) this.ask(s);
  }

  /** How much of its air's edge the ball draws, 0..1 (frameView). */
  edgeOf(id: number, share: number) {
    const e = this.stands.get(id)?.edge;
    if (e) e.value = share;
  }

  /** Its picture, the first time it is shown: a mod's own, small, or one baked from its ground. */
  private ask(s: Stand) {
    s.asked = true;
    if (s.b.paint?.picture)
      smallOf(s.b, W).then(
        (t) => this.show(s, t),
        () => {
          /* its look's color, then */
        },
      );
    else {
      this.queue.push(s);
      this.next();
    }
  }

  private next() {
    if (this.baking) return;
    const s = this.queue.shift();
    if (!s) return;
    this.baking = true;
    const w = new Worker(atlasWorker, { type: "module", name: worldsName() });
    pictureFor(w)(s.b.id);
    const done = () => {
      w.terminate();
      this.baking = false;
      this.next();
    };
    w.onmessage = (ev: MessageEvent<{ ball: Ball }>) => {
      const t = new THREE.DataTexture(paint(s.b, ev.data.ball), W, H);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      this.show(s, t);
      done();
    };
    w.onerror = done; // (its average colour stays)
    const req: BallRequest = {
      body: s.b.id,
      R: s.b.radius,
      ball: { W, H },
    };
    w.postMessage(req);
  }

  private show(s: Stand, t: THREE.Texture) {
    const was = s.look.value as THREE.Texture;
    s.look.value = t;
    was.dispose();
  }
}
