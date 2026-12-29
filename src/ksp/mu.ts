/**
 * KSP's .mu models: a tree of objects with meshes, materials, texture names and animation clips, in Unity's axes
 * (left-handed, Y up). The format has no official description; this follows how the game's own files are laid out.
 */
export interface MuMesh {
  verts: Float32Array;
  uv?: Float32Array;
  normals?: Float32Array;
  colors?: Uint8Array;
  tris: Uint32Array[];
  /** A bending mesh: four bones and their weights for each corner, and each bone's way from the mesh to itself (rows first). */
  weights?: { bone: Uint32Array; w: Float32Array };
  binds?: number[][];
}
export interface MuKey {
  t: number;
  v: number;
  in: number;
  out: number;
}
export interface MuClip {
  name: string;
  curves: { path: string; prop: string; type: number; keys: MuKey[] }[];
}
export interface MuObject {
  name: string;
  pos: number[];
  rot: number[];
  scale: number[];
  children: MuObject[];
  mesh?: MuMesh;
  materials?: number[];
  skinned?: boolean;
  bones?: string[];
  clips?: MuClip[];
  tag?: string;
  layer?: number;
  /** A lamp is here. */ lamp?: true;
  /** What of it can be touched: its middle, and how big. */ box?: {
    at: number[];
    size: number[];
  };
}
export interface MuMaterial {
  name: string;
  shader: string;
  colors: Record<string, number[]>;
  floats: Record<string, number>;
  textures: Record<string, number>;
}
export interface Mu {
  root: MuObject;
  materials: MuMaterial[];
  textures: { name: string; normal: boolean }[];
}

/** The box round a shape. */
function round({ verts }: MuMesh): MuObject["box"] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  verts.forEach((v, i) => {
    lo[i % 3] = Math.min(lo[i % 3], v);
    hi[i % 3] = Math.max(hi[i % 3], v);
  });
  return verts.length
    ? {
        at: lo.map((v, i) => (v + hi[i]) / 2),
        size: lo.map((v, i) => hi[i] - v),
      }
    : undefined;
}

// The materials of files before version 4: a shader by number, and its properties in a fixed order.
const T = (n: string) => ["t", n];
const C = (n: string) => ["c", n];
const F = (n: string) => ["f", n];
const MAIN = T("_MainTex");
const BUMP = T("_BumpMap");
const SPEC = [C("_SpecColor"), F("_Shininess")];
const GLOW = [T("_Emissive"), C("_EmissiveColor")];
const OLD: Record<number, [string, string[][]]> = {
  1: ["KSP/Diffuse", [MAIN]],
  2: ["KSP/Specular", [MAIN, ...SPEC]],
  3: ["KSP/Bumped", [MAIN, BUMP]],
  4: ["KSP/Bumped Specular", [MAIN, BUMP, ...SPEC]],
  5: ["KSP/Emissive/Diffuse", [MAIN, ...GLOW]],
  6: ["KSP/Emissive/Specular", [MAIN, ...SPEC, ...GLOW]],
  7: ["KSP/Emissive/Bumped Specular", [MAIN, BUMP, ...SPEC, ...GLOW]],
  8: ["KSP/Alpha/Cutoff", [MAIN, F("_Cutoff")]],
  9: ["KSP/Alpha/Cutoff Bumped", [MAIN, BUMP, F("_Cutoff")]],
  10: ["KSP/Alpha/Translucent", [MAIN]],
  11: ["KSP/Alpha/Translucent Specular", [MAIN, F("_Gloss"), ...SPEC]],
  12: ["KSP/Alpha/Unlit Transparent", [MAIN, C("_Color")]],
  13: ["KSP/Unlit", [MAIN, C("_Color")]],
  14: ["KSP/Particles/Alpha Blended", [MAIN, C("_Color"), F("_InvFade")]],
  15: ["KSP/Particles/Additive", [MAIN, C("_Color"), F("_InvFade")]],
};

export function readMu(data: Uint8Array): Mu {
  const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const utf8 = new TextDecoder();
  let at = 0;
  const int = () => ((at += 4), d.getInt32(at - 4, true));
  const float = () => ((at += 4), d.getFloat32(at - 4, true));
  const byte = () => d.getUint8(at++);
  const floats = (n: number) => Array.from({ length: n }, float);
  const count = (size: number) => {
    const n = int();
    if (n < 0 || n * size > data.length - at)
      throw new Error(`damaged at byte ${at}`);
    return n;
  };
  const text = () => {
    // .NET's: the length, 7 bits at a time
    let n = 0;
    let shift = 0;
    let b;
    do {
      b = byte();
      n |= (b & 127) << shift;
      shift += 7;
    } while (b & 128);
    if (n > data.length - at) throw new Error(`damaged at byte ${at}`);
    at += n;
    return utf8.decode(data.subarray(at - n, at));
  };
  if (int() !== 76543) throw new Error("it isn't a .mu model");
  const version = int();
  if (version < 0 || version > 5)
    throw new Error(`.mu version ${version} isn't known`);
  text();
  const materials: MuMaterial[] = [];
  const textures: Mu["textures"] = [];

  function mesh(): MuMesh {
    if (int() !== 13) throw new Error(`a mesh was expected at byte ${at}`);
    const n = count(12);
    int();
    const m: MuMesh = { verts: new Float32Array(), tris: [] };
    for (;;) {
      const e = int();
      if (e === 22) return m;
      else if (e === 14) m.verts = Float32Array.from(floats(n * 3));
      else if (e === 15) m.uv = Float32Array.from(floats(n * 2));
      else if (e === 16) at += n * 8;
      else if (e === 17) m.normals = Float32Array.from(floats(n * 3));
      else if (e === 18) at += n * 16;
      else if (e === 32) {
        m.colors = data.slice(at, at + n * 4);
        at += n * 4;
      } else if (e === 19)
        m.tris.push(Uint32Array.from({ length: count(4) }, int));
      else if (e === 20) {
        const bone = new Uint32Array(n * 4);
        const w = new Float32Array(n * 4);
        for (let i = 0; i < n * 4; i++) {
          bone[i] = int();
          w[i] = float();
        }
        m.weights = { bone, w };
      } else if (e === 21)
        m.binds = Array.from({ length: count(64) }, () => floats(16));
      else throw new Error(`unknown mesh data ${e} at byte ${at}`);
    }
  }
  function material(): MuMaterial {
    const m: MuMaterial = {
      name: text(),
      shader: "",
      colors: {},
      floats: {},
      textures: {},
    };
    const prop = (kind: string, name: string) => {
      if (kind === "c") m.colors[name] = floats(4);
      else if (kind === "f") m.floats[name] = float();
      else {
        const i = int();
        at += 16;
        if (i >= 0) m.textures[name] = i;
      } // scale and offset: hardly ever used
    };
    if (version >= 4) {
      m.shader = text();
      for (let n = count(5); n > 0; n--) {
        const name = text();
        const kind = int();
        if (kind < 0 || kind > 4)
          throw new Error(`unknown material property ${kind}`);
        prop("ccfft"[kind], name);
      }
    } else {
      const old = OLD[int()];
      if (!old) throw new Error("unknown material");
      m.shader = old[0];
      for (const [kind, name] of old[1]) prop(kind, name);
    }
    return m;
  }
  function object(): MuObject {
    const o: MuObject = {
      name: text(),
      pos: floats(3),
      rot: floats(4),
      scale: floats(3),
      children: [],
    };
    if (version < 3) {
      // A number without a meaning in later ones. A few old files leave it out: what follows the object is there at once.
      const next = d.getInt32(at, true);
      if (next < 1 || next > 31) at += 4;
    }
    while (at < data.length) {
      const e = int();
      if (e === 1) return o;
      switch (e) {
        case 0:
          o.children.push(object());
          break;
        case 2:
          o.clips = Array.from({ length: count(30) }, () => {
            const name = text();
            at += 28; // bounds, wrap mode
            return {
              name,
              curves: Array.from({ length: count(18) }, () => {
                const path = text();
                const prop = text();
                const type = int();
                at += 8;
                return {
                  path,
                  prop,
                  type,
                  keys: Array.from({ length: count(20) }, () => {
                    const [t, v, i, u] = floats(4);
                    int();
                    return { t, v, in: i, out: u };
                  }),
                };
              }),
            };
          });
          text();
          byte();
          break;
        // Colliders: the game makes its own from the part's size.
        case 3:
        case 25:
          at += e === 3 ? 1 : 2;
          o.box = round(mesh());
          break;
        case 4:
        case 26: {
          if (e === 26) at++;
          const r = 2 * float();
          o.box = { size: [r, r, r], at: floats(3) };
          break;
        }
        case 5:
        case 27: {
          if (e === 27) at++;
          const r = 2 * float();
          const long = Math.max(r, float());
          const along = int();
          const size = [0, 1, 2].map((i) => (i === along ? long : r));
          o.box = { size, at: floats(3) };
          break;
        }
        case 6:
        case 28:
          if (e === 28) at++;
          o.box = { size: floats(3), at: floats(3) };
          break;
        case 29:
          at += 76;
          break;
        case 7:
          o.mesh = mesh();
          break;
        case 8:
          if (version > 0) at += 2;
          o.materials = Array.from({ length: count(4) }, int);
          break;
        case 9:
          o.materials = Array.from({ length: count(4) }, int);
          at += 29;
          o.bones = Array.from({ length: count(1) }, text);
          o.mesh = mesh();
          o.skinned = true;
          break;
        case 23:
          o.lamp = true;
          at += version > 1 ? 36 : 32;
          break;
        case 24:
          o.tag = text();
          o.layer = int();
          break;
        case 30:
          at += 41;
          break;
        case 10:
          for (let n = count(5); n > 0; n--) materials.push(material());
          break;
        case 12:
          for (let n = count(5); n > 0; n--)
            textures.push({ name: text(), normal: int() === 1 });
          break;
        case 31:
          at += 294;
          break; // an old kind of particles: not drawn
        default:
          throw new Error(`unknown data ${e} at byte ${at}`);
      }
    }
    return o;
  }
  return { root: object(), materials, textures };
}
/** Says on its node in our model what of a piece can be touched: the middle in our axes, then the size. */
export function touched({ box }: MuObject, node: { extras?: object }): true {
  if (box) node.extras = { box: [-box.at[0], ...box.at.slice(1), ...box.size] };
  return true;
}
