import * as THREE from "three/webgpu";
import { settings } from "../quality";

/**
 * Development only: everything the page holds on the graphics chip, pictures and buffers, largest first. For whoever
 * builds and checks what the game keeps there.
 *
 * Open the dev server's page with ?pictures (as in ?start=pad&pictures), and ask in the console: await pictures(), or
 * pictures(100) for that many rows. src/boot.ts calls watch() before anything is made. The browser itself is asked for
 * each one, so nothing has to be added here when the game makes a new one. WebGL too (a headset's usual way).
 *
 * In a headset, which has no console: with ?pictures, ten seconds into each session the totals and the top rows are asked
 * for as /vr-said?text=, which the dev server prints (vite.config.ts).
 *
 * Not seen: what a worker's own device holds (aheadWorker.ts gives back all it makes after each shader).
 *
 * And, on the dev server always: how many textures and storage buffers each shader reads, counted as three.js builds it
 * (watchSlots). One too many and it draws nothing, so that is an error in the console, by the name of the material or pass.
 * await slots() lists those with the least room, slots(100) more of them; with ?pictures it also says where what they read
 * was made.
 */

// (TypeScript has the names of WebGPU's types, not of its flags.)
declare const GPUBufferUsage: Record<
  "INDEX" | "VERTEX" | "STORAGE" | "UNIFORM" | "MAP_READ",
  number
>;
declare const GPUTextureUsage: Record<
  "STORAGE_BINDING" | "RENDER_ATTACHMENT" | "TRANSIENT_ATTACHMENT",
  number | undefined
>;

/** What three.js makes one for: a picture, or the numbers of a buffer. */
type Source = THREE.Texture | THREE.BufferAttribute | THREE.InterleavedBuffer;
/** One held. Nothing here may keep it, or what it was made for, from being given up. */
interface Held {
  it: WeakRef<GPUTexture | GPUBuffer>;
  device: WeakRef<GPUDevice>;
  source?: WeakRef<Source>;
  /** Where the page was when it was made: for one three.js makes for itself. */
  at: string;
}
interface Row {
  kind: string;
  name: string;
  size: string;
  format: string;
  where: string;
  device: string;
  count: number;
  bytes: number;
  /** Of these, those the browser may never keep: samples thrown away once they are resolved. */
  passing: number;
}
const held = new Set<Held>();
const heldOf = new WeakMap<object, Held>();
/** Where each texture, buffer and renderer was made. */
const madeAt = new WeakMap<object, string>();
const renderers: WeakRef<THREE.WebGPURenderer>[] = [];
interface Canvas {
  it: WeakRef<GPUCanvasContext>;
  device: WeakRef<GPUDevice>;
  format: string;
}
const canvases = new Set<Canvas>();
const canvasOf = new WeakMap<GPUCanvasContext, Canvas>();
/** What three.js is making one for just now. */
let making: Source | undefined;

/** One held on WebGL. */
interface GlHeld {
  it: WeakRef<WebGLTexture | WebGLRenderbuffer | WebGLBuffer>;
  gl: WeakRef<WebGL2RenderingContext>;
  source?: WeakRef<Source>;
  at: string;
  what: "texture" | "renderbuffer" | "buffer";
  target: number;
  format: number;
  w: number;
  h: number;
  deep: number;
  levels: number;
  samples: number;
  /** Bytes of each level and face given on its own; all of them at once under "". */
  parts: Map<string, number>;
  /** Samples a tiled chip never keeps. */
  passing: boolean;
}
const glHeld = new Set<GlHeld>();
const glHeldOf = new WeakMap<object, GlHeld>();
/** The names of WebGL's formats, by number. */
const glNames = new Map<number, string>();
/** The layers laid on in a headset besides its own picture. */
const layers = new Set<{ kind: string; w: number; h: number; faces: number }>();

/** Where the page is just now. In words at once: an Error not yet read keeps alive all that is on the way to it. */
const here = () => new Error().stack ?? "";

/** Puts something round a method. */
function round<T extends object, K extends keyof T>(
  of: T,
  key: K,
  by: (own: any, self: any, args: any[]) => unknown,
) {
  const own = of[key];
  of[key] = function (this: unknown, ...args: unknown[]) {
    return by(own, this, args);
  } as T[K];
}

/** three.js marks what it makes, this.isTexture = true, as the first thing: so that is where it is made. */
function noteMade(of: { prototype: object }, mark: string) {
  Object.defineProperty(of.prototype, mark, {
    configurable: true,
    set(this: object, value: boolean) {
      madeAt.set(this, here());
      Object.defineProperty(this, mark, {
        value,
        configurable: true,
        enumerable: true,
        writable: true,
      });
    },
  });
}

/** Take note of all that is made from now on. */
export function watch() {
  Object.assign(window, { pictures });
  // (three.js is deep, and what matters is who called it)
  Object.assign(Error, { stackTraceLimit: 60 });
  noteMade(THREE.Texture, "isTexture");
  noteMade(THREE.BufferAttribute, "isBufferAttribute");
  noteMade(THREE.InterleavedBuffer, "isInterleavedBuffer");
  // It tells its own developer tools of each renderer.
  const page = window as unknown as { __THREE_DEVTOOLS__?: EventTarget };
  (page.__THREE_DEVTOOLS__ ??= new EventTarget()).addEventListener(
    "observe",
    (e) => {
      const it = (e as CustomEvent<object>).detail;
      if (!("isWebGPURenderer" in it)) return;
      madeAt.set(it, here());
      renderers.push(new WeakRef(it as THREE.WebGPURenderer));
    },
  );
  for (const { prototype } of [
    THREE.WebGPUBackend,
    THREE.WebGLBackend,
  ] as any[])
    for (const key of [
      "createTexture",
      "createAttribute",
      "createIndexAttribute",
      "createStorageAttribute",
      "createIndirectStorageAttribute",
    ])
      if (prototype[key])
        round(prototype, key as never, (own: any, self, args) => {
          const before = making;
          const { isInterleavedBufferAttribute, data } = args[0];
          making = isInterleavedBufferAttribute ? data : args[0];
          try {
            return own.apply(self, args);
          } finally {
            making = before;
          }
        });
  watchGl();
  watchLayers();
  tellFromHeadset();
  if (!("GPUDevice" in window)) return;
  for (const key of ["createTexture", "createBuffer"] as const)
    round(GPUDevice.prototype, key, (own, self, args) => {
      const it = own.apply(self, args) as GPUTexture | GPUBuffer;
      const one: Held = {
        it: new WeakRef(it),
        device: new WeakRef(self as GPUDevice),
        source: making && new WeakRef(making),
        at: here(),
      };
      held.add(one);
      heldOf.set(it, one);
      return it;
    });
  for (const { prototype } of [GPUTexture, GPUBuffer])
    round(prototype, "destroy", (own, self) => {
      held.delete(heldOf.get(self)!);
      return own.call(self);
    });
  round(GPUDevice.prototype, "destroy", (own, self) => {
    for (const one of held) if (one.device.deref() === self) held.delete(one);
    for (const c of canvases) if (c.device.deref() === self) canvases.delete(c);
    return own.call(self);
  });
  round(GPUCanvasContext.prototype, "configure", (own, self, [to]) => {
    canvases.delete(canvasOf.get(self)!);
    const one: Canvas = {
      it: new WeakRef(self as GPUCanvasContext),
      device: new WeakRef(to.device as GPUDevice),
      format: to.format,
    };
    canvases.add(one);
    canvasOf.set(self, one);
    return own.call(self, to);
  });
  round(GPUCanvasContext.prototype, "unconfigure", (own, self) => {
    canvases.delete(canvasOf.get(self)!);
    return own.call(self);
  });
}

const GL = WebGL2RenderingContext;
/** Which of the context's bindings a call on a target goes to. */
const boundTo: Record<number, number> = {
  [GL.TEXTURE_2D]: GL.TEXTURE_BINDING_2D,
  [GL.TEXTURE_3D]: GL.TEXTURE_BINDING_3D,
  [GL.TEXTURE_2D_ARRAY]: GL.TEXTURE_BINDING_2D_ARRAY,
  [GL.TEXTURE_CUBE_MAP]: GL.TEXTURE_BINDING_CUBE_MAP,
  [GL.RENDERBUFFER]: GL.RENDERBUFFER_BINDING,
  [GL.ARRAY_BUFFER]: GL.ARRAY_BUFFER_BINDING,
  [GL.ELEMENT_ARRAY_BUFFER]: GL.ELEMENT_ARRAY_BUFFER_BINDING,
  [GL.UNIFORM_BUFFER]: GL.UNIFORM_BUFFER_BINDING,
  [GL.TRANSFORM_FEEDBACK_BUFFER]: GL.TRANSFORM_FEEDBACK_BUFFER_BINDING,
  [GL.COPY_READ_BUFFER]: GL.COPY_READ_BUFFER_BINDING,
  [GL.COPY_WRITE_BUFFER]: GL.COPY_WRITE_BUFFER_BINDING,
  [GL.PIXEL_PACK_BUFFER]: GL.PIXEL_PACK_BUFFER_BINDING,
  [GL.PIXEL_UNPACK_BUFFER]: GL.PIXEL_UNPACK_BUFFER_BINDING,
};
for (let face = 0; face < 6; face++)
  boundTo[GL.TEXTURE_CUBE_MAP_POSITIVE_X + face] = GL.TEXTURE_BINDING_CUBE_MAP;

/** Bytes of a block of a WebGL format, and how many dots it is wide and high. */
function glBlock(name: string): [bytes: number, w: number, h: number] {
  const astc = /ASTC_(\d+)x(\d+)/.exec(name);
  if (astc) return [16, Number(astc[1]), Number(astc[2])];
  if (name.startsWith("COMPRESSED"))
    return [/DXT1|ETC1|RGB8_ETC2|R11_EAC|RGTC1/.test(name) ? 8 : 16, 4, 4];
  if (name === "DEPTH_COMPONENT16") return [2, 1, 1];
  if (name === "DEPTH32F_STENCIL8") return [5, 1, 1];
  if (name === "STENCIL_INDEX8") return [1, 1, 1];
  // (three colors are kept as four)
  const plain = /^(RGBA|RGB|RG|R)(8|16|32)/.exec(name);
  const channels = { R: 1, RG: 2, RGB: 4, RGBA: 4 };
  if (plain)
    return [
      (channels[plain[1] as keyof typeof channels] * Number(plain[2])) / 8,
      1,
      1,
    ];
  return [4, 1, 1];
}
function glBytes(format: number, w: number, h: number, deep = 1) {
  const [bytes, bw, bh] = glBlock(glNames.get(format) ?? "");
  return Math.ceil(w / bw) * Math.ceil(h / bh) * deep * bytes;
}

/** Take note of what a WebGL context is given room for. */
function watchGl() {
  const proto = GL.prototype as any;
  for (const key in GL) {
    const value = (GL as any)[key];
    if (
      /^(R|RG|RGB|RGBA|SRGB|SRGB8|R11F|DEPTH|STENCIL)[0-9_]|^(RGBA?|DEPTH_STENCIL)$/.test(
        key,
      )
    )
      glNames.set(value, key);
  }
  /** The one bound to a target, noted when first given room. */
  const bound = (
    gl: WebGL2RenderingContext,
    target: number,
    what: GlHeld["what"],
  ) => {
    const it = gl.getParameter(boundTo[target]) as WebGLTexture | null;
    if (!it) return;
    let one = glHeldOf.get(it);
    if (!one) {
      one = {
        it: new WeakRef(it),
        gl: new WeakRef(gl),
        source: making && new WeakRef(making),
        at: here(),
        what,
        target,
        format: 0,
        w: 0,
        h: 0,
        deep: 1,
        levels: 1,
        samples: 1,
        parts: new Map(),
        passing: false,
      };
      glHeld.add(one);
      glHeldOf.set(it, one);
    }
    return one;
  };
  const after = (
    of: any,
    key: string,
    note: (self: any, args: any[]) => void,
  ) =>
    round(of, key as never, (own: any, self, args) => {
      const out = own.apply(self, args);
      note(self, args);
      return out;
    });
  const stored = (
    gl: WebGL2RenderingContext,
    [target, levels, format, w, h, deep = 1]: number[],
  ) => {
    const one = bound(gl, target, "texture");
    if (!one) return;
    Object.assign(one, { format, w, h, deep, levels });
    const cube = target === GL.TEXTURE_CUBE_MAP ? 6 : 1;
    let sum = 0;
    for (let i = 0; i < levels; i++)
      sum += glBytes(
        format,
        Math.max(1, w >> i),
        Math.max(1, h >> i),
        target === GL.TEXTURE_3D ? Math.max(1, deep >> i) : deep,
      );
    one.parts.set("", sum * cube);
  };
  after(proto, "texStorage2D", stored);
  after(proto, "texStorage3D", stored);
  /** Given one level at a time. */
  const level = (
    gl: WebGL2RenderingContext,
    [target, i, format]: number[],
    w: number,
    h: number,
    deep = 1,
  ) => {
    const one = bound(gl, target, "texture");
    if (!one) return;
    if (!i) Object.assign(one, { format, w, h, deep });
    one.parts.set(`${target}:${i}`, glBytes(format, w, h, deep));
    one.levels = Math.max(one.levels, i + 1);
  };
  after(proto, "texImage2D", (gl, a) => {
    const from = a.length < 8 ? a[5] : null;
    level(
      gl,
      a,
      from ? (from.videoWidth ?? from.width) : a[3],
      from ? (from.videoHeight ?? from.height) : a[4],
    );
  });
  after(proto, "texImage3D", (gl, a) => level(gl, a, a[3], a[4], a[5]));
  const room = (
    gl: WebGL2RenderingContext,
    target: number,
    samples: number,
    format: number,
    w: number,
    h: number,
    passing = false,
  ) => {
    const one = bound(gl, target, "renderbuffer");
    if (!one) return;
    const many = Math.max(1, samples);
    Object.assign(one, { format, w, h, samples: many, passing });
    one.parts.set("", glBytes(format, w, h) * many);
  };
  after(proto, "renderbufferStorage", (gl, [t, format, w, h]) =>
    room(gl, t, 1, format, w, h),
  );
  after(proto, "renderbufferStorageMultisample", (gl, [t, n, format, w, h]) =>
    room(gl, t, n, format, w, h),
  );
  after(proto, "bufferData", (gl, [target, data, , from = 0, length]) => {
    const one = bound(gl, target, "buffer");
    if (!one) return;
    const item = data?.BYTES_PER_ELEMENT ?? 1;
    const bytes =
      typeof data === "number"
        ? data
        : length
          ? length * item
          : (data?.byteLength ?? 0) - from * item;
    one.parts.set("", bytes);
  });
  for (const key of ["deleteTexture", "deleteRenderbuffer", "deleteBuffer"])
    after(proto, key, (_, [it]) => {
      const one = it && glHeldOf.get(it);
      if (!one) return;
      glHeld.delete(one);
      glHeldOf.delete(it);
    });
  const met = new WeakSet<object>();
  round(proto, "getExtension" as never, (own: any, gl, args) => {
    const ext = own.apply(gl, args);
    if (!ext || met.has(ext)) return ext;
    met.add(ext);
    const all = Object.getPrototypeOf(ext);
    for (const key in all)
      if (key.startsWith("COMPRESSED")) glNames.set(all[key], key);
    if (ext.renderbufferStorageMultisampleEXT)
      after(ext, "renderbufferStorageMultisampleEXT", (_, [t, n, f, w, h]) =>
        room(gl as WebGL2RenderingContext, t, n, f, w, h, true),
      );
    return ext;
  });
}

/** The quads and what lies all around (vrLayers.ts, vrAround.ts): the browser makes their pictures, not the game. */
function watchLayers() {
  const binding = (window as any).XRWebGLBinding?.prototype;
  if (!binding) return;
  for (const kind of ["Quad", "Cylinder", "Equirect", "Cube"])
    if (binding[`create${kind}Layer`])
      round(binding, `create${kind}Layer` as never, (own: any, self, args) => {
        const layer = own.apply(self, args);
        const [to] = args;
        const one = {
          kind: kind.toLowerCase(),
          w: to.viewPixelWidth,
          h: to.viewPixelHeight,
          faces: kind === "Cube" ? 6 : 1,
        };
        layers.add(one);
        round(layer, "destroy" as never, (end: any, l) => {
          layers.delete(one);
          return end.call(l);
        });
        return layer;
      });
}

/** Ten seconds into each session, out the way a headset's steps go (online/headset.ts). */
function tellFromHeadset() {
  let since = 0;
  let told = false;
  const look = async () => {
    const worn = renderers.some((r) => r.deref()?.xr.isPresenting);
    if (!worn) {
      since = 0;
      told = false;
      layers.clear(); // (a session's layers go with it)
      return;
    }
    since ||= performance.now();
    if (told || performance.now() - since < 10_000) return;
    told = true;
    const text = await pictures(20);
    console.log(text);
    const lines = text.split("\n").filter((l) => l && !l.startsWith("| ---"));
    for (const [i, line] of lines.entries())
      await fetch(
        `/vr-said?text=${encodeURIComponent(`pictures ${i + 1}/${lines.length} ${line.slice(0, 800)}`)}`,
        { cache: "no-store" },
      ).catch(() => {});
  };
  setInterval(() => void look(), 2000);
}

/** Bytes of a block of a format, and how many dots it is wide and high. */
function blockOf(format: string): [bytes: number, w: number, h: number] {
  const astc = /^astc-(\d+)x(\d+)/.exec(format);
  if (astc) return [16, Number(astc[1]), Number(astc[2])];
  if (/^(bc[14]-|etc2-rgb8|eac-r11)/.test(format)) return [8, 4, 4];
  if (/^(bc|etc2|eac)/.test(format)) return [16, 4, 4];
  const plain = /^(r|rg|rgba|bgra)(8|16|32)(?=[a-z])/.exec(format);
  if (plain) return [(plain[1].length * Number(plain[2])) / 8, 1, 1];
  if (format === "stencil8") return [1, 1, 1];
  if (format === "depth16unorm") return [2, 1, 1];
  if (format === "depth32float-stencil8") return [5, 1, 1];
  return [4, 1, 1]; // the other depths, and the colors packed into 32 bits
}
function bytesOf(t: GPUTexture) {
  const [bytes, w, h] = blockOf(t.format);
  let sum = 0;
  for (let i = 0; i < t.mipLevelCount; i++) {
    const deep = t.depthOrArrayLayers;
    sum +=
      Math.ceil(Math.max(1, t.width >> i) / w) *
      Math.ceil(Math.max(1, t.height >> i) / h) *
      (t.dimension === "3d" ? Math.max(1, deep >> i) : deep);
  }
  return sum * bytes * t.sampleCount;
}

/** A place in the game's own code: its file as written, and the line there. */
interface Place {
  file: string;
  line: number;
  text: string;
}
const DIGITS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Per line of a file as the browser has it: columns, and the lines they come from in the file as written. */
function linesOf(mappings: string) {
  let line = 0;
  return mappings.split(";").map((row) => {
    let column = 0;
    return row.split(",").flatMap((part): [number, number][] => {
      const n: number[] = [];
      let value = 0;
      let shift = 0;
      for (const c of part) {
        const d = DIGITS.indexOf(c);
        value |= (d & 31) << shift;
        shift += 5;
        if (d & 32) continue;
        n.push(value & 1 ? -(value >> 1) : value >> 1);
        value = shift = 0;
      }
      if (n.length < 4) return [];
      column += n[0];
      line += n[2];
      return [[column, line]];
    });
  });
}
type Lines = { rows: [number, number][][]; text: string[] } | null;
const files = new Map<string, Promise<Lines>>();
/** The dev server puts the way back to the file as written at the end of what it sends. */
async function read(url: string): Promise<Lines> {
  const sent = await (await fetch(url)).text();
  const map = /\/\/# sourceMappingURL=data:[^,]*,(\S+)\s*$/.exec(sent);
  if (!map) return null;
  const bytes = Uint8Array.from(atob(map[1]), (c) => c.charCodeAt(0));
  const { mappings, sourcesContent } = JSON.parse(
    new TextDecoder().decode(bytes),
  ) as { mappings: string; sourcesContent?: string[] };
  return {
    rows: linesOf(mappings),
    text: (sourcesContent?.[0] ?? "").split("\n"),
  };
}
/** The game's own places on the way to where something was made, the nearest first. */
async function placesOf(at = ""): Promise<Place[]> {
  const out: Place[] = [];
  const found = at.matchAll(
    /(https?:\/\/[^\s()]+?\/((?:src|plugins)\/[^\s():?]+)[^\s():]*):(\d+):(\d+)/g,
  );
  for (const [, url, file, l, c] of found) {
    if (file.endsWith("render/pictures.ts")) continue;
    if (!files.has(url))
      files.set(
        url,
        read(url).catch(() => null),
      );
    const lines = await files.get(url);
    const on = lines?.rows[Number(l) - 1]
      ?.filter(([column]) => column < Number(c))
      .at(-1);
    const line = on ? on[1] : Number(l) - 1;
    out.push({
      file: file.replace(/^src\//, ""),
      line: line + 1,
      text: lines?.text[line]?.trim() ?? "",
    });
    if (out.length === 3) break;
  }
  return out;
}
/** What the code calls it: the name it is given on its line. */
function calledBy(places: Place[]) {
  for (const { text } of places) {
    const part = /setAttribute\("(\w+)"/.exec(text);
    if (part) return part[1];
    const name = /(?:^|[\s.{(,])([\w$]+)(?:: [\w.<>]+)?\s*(?:\?\?=|=(?!=|>)|:)/;
    const given = name.exec(text);
    if (given) return given[1];
  }
  return "";
}

function kindOf(it: GPUTexture | GPUBuffer, source: Source | undefined) {
  const has = (flag = 0) => (it.usage & flag) !== 0;
  if (it instanceof GPUBuffer)
    return has(GPUBufferUsage.UNIFORM)
      ? "buffer: uniforms"
      : has(GPUBufferUsage.STORAGE)
        ? "buffer: pools and kernels"
        : has(GPUBufferUsage.INDEX) || has(GPUBufferUsage.VERTEX)
          ? "buffer: shapes"
          : "buffer: other";
  if (it.sampleCount > 1) return "picture: samples";
  if (/depth|stencil/.test(it.format)) return "picture: depth";
  if (has(GPUTextureUsage.STORAGE_BINDING)) return "picture: from a kernel";
  // (three.js asks to draw into nearly all of them: only its own word says which are for that)
  const drawn = source
    ? "isRenderTargetTexture" in source && source.isRenderTargetTexture
    : has(GPUTextureUsage.RENDER_ATTACHMENT);
  return drawn ? "picture: drawn into" : "picture: loaded or painted";
}
/** What three.js or the code calls it, and where it was made. */
async function namesOf(one: Pick<Held, "source" | "at">, label: string) {
  const source = one.source?.deref();
  // The depth beside a picture is three.js's own: it goes by the picture's place.
  const beside =
    source && "renderTarget" in source ? source.renderTarget?.texture : null;
  const own = source && (await placesOf(madeAt.get(source)));
  const by = beside && (await placesOf(madeAt.get(beside)));
  const places = by?.length ? by : own?.length ? own : await placesOf(one.at);
  const image = (source as { image?: { src?: string } } | undefined)?.image;
  const file = image?.src?.startsWith("http")
    ? image.src.replace(/\?.*/, "").split("/").pop()
    : "";
  const called = calledBy(places);
  const name = label.replace(/-msaa.*/, "") || file;
  // (Neither: the line itself.)
  const line = places[0]?.text.slice(0, 40).replaceAll("|", " ") ?? "?";
  return {
    name: [called, name].filter((n) => n).join(" / ") || line,
    where: places
      .slice(0, 2)
      .map((p) => `${p.file}:${p.line}`)
      .join(" < "),
  };
}
async function rowsOf() {
  const rows = new Map<string, Row>();
  const put = (row: Omit<Row, "count">) => {
    const { kind, name, size, format, where, device } = row;
    const key = [kind, name, size, format, where, device].join("|");
    const same = rows.get(key);
    if (!same) return rows.set(key, { ...row, count: 1 });
    same.count++;
    same.bytes += row.bytes;
    same.passing += row.passing;
  };
  const devices = new Map<object, string>();
  const elsewhere: string[] = [];
  for (const ref of renderers) {
    const r = ref.deref();
    if (!r) continue;
    const [place] = await placesOf(madeAt.get(r));
    const { device, gl } = r.backend as unknown as {
      device?: GPUDevice;
      gl?: WebGL2RenderingContext;
    };
    const its = device ?? gl;
    if (its) devices.set(its, place?.file ?? "?");
    else elsewhere.push(place?.file ?? "?");
    if (gl)
      put({
        kind: "canvas",
        name: "the canvas, counted three times",
        size: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`,
        format: "RGBA8",
        where: "",
        device: place?.file ?? "?",
        bytes: gl.drawingBufferWidth * gl.drawingBufferHeight * 12,
        passing: 0,
      });
    if (r.xr.isPresenting) headsetRows(r, put);
  }
  const deviceOf = (d?: object) => (d && devices.get(d)) ?? "?";
  await glRows(put, deviceOf);
  for (const one of [...canvases]) {
    const canvas = one.it.deref()?.canvas;
    if (!canvas) {
      canvases.delete(one);
      continue;
    }
    const { format } = one;
    // (How many the browser swaps between is not told: three is usual.)
    const bytes = canvas.width * canvas.height * blockOf(format)[0] * 3;
    put({
      kind: "canvas",
      name: "the canvas, counted three times",
      size: `${canvas.width}x${canvas.height}`,
      format,
      where: "",
      device: deviceOf(one.device.deref()),
      bytes,
      passing: 0,
    });
  }
  for (const one of [...held]) {
    const it = one.it.deref();
    if (!it) {
      held.delete(one); // given up without a word
      continue;
    }
    const kind = kindOf(it, one.source?.deref());
    const device = deviceOf(one.device.deref());
    if (it instanceof GPUBuffer) {
      // (three.js names a uniform buffer by its number: those are one row)
      const uniform = kind.endsWith("uniforms");
      const names = uniform
        ? { name: "", where: "" }
        : await namesOf(one, it.label);
      const bytes = it.size;
      put({ ...names, kind, size: "", format: "", device, bytes, passing: 0 });
      continue;
    }
    const deep = it.depthOrArrayLayers > 1 ? `x${it.depthOrArrayLayers}` : "";
    const mips = it.mipLevelCount > 1 ? ` mips ${it.mipLevelCount}` : "";
    const many = it.sampleCount > 1 ? ` samples ${it.sampleCount}` : "";
    const bytes = bytesOf(it);
    const passing = it.usage & (GPUTextureUsage.TRANSIENT_ATTACHMENT ?? 0);
    put({
      ...(await namesOf(one, it.label)),
      kind,
      size: `${it.width}x${it.height}${deep}${mips}${many}`,
      format: it.format,
      device,
      bytes,
      passing: passing ? bytes : 0,
    });
  }
  return { rows: [...rows.values()], elsewhere, twice: heldTwice() };
}
type Put = (row: Omit<Row, "count">) => void;
/** The headset's own picture of the eyes and its depth, and the layers: each counted once, though it swaps several. */
function headsetRows(r: THREE.WebGPURenderer, put: Put) {
  const base = r.xr.getBaseLayer() as unknown as {
    textureWidth?: number;
    textureHeight?: number;
    textureArrayLength?: number;
    framebufferWidth?: number;
    framebufferHeight?: number;
  } | null;
  const row = (name: string, w: number, h: number, deep = 1) =>
    put({
      kind: "headset's",
      name,
      size: `${w}x${h}${deep > 1 ? `x${deep}` : ""}`,
      format: name.endsWith("depth") ? "depth, 4 bytes" : "RGBA8",
      where: "",
      device: "headset",
      bytes: w * h * deep * 4,
      passing: 0,
    });
  const w = base?.textureWidth ?? base?.framebufferWidth ?? 0;
  const h = base?.textureHeight ?? base?.framebufferHeight ?? 0;
  const deep = base?.textureArrayLength ?? 1;
  row("its picture of the eyes", w, h, deep);
  // (With Space Warp the game lends a depth of its own, listed with the rest; the headset's is then small, and left out.)
  const lent = [...glHeld].some(
    (one) => one.w === w && one.h === h && one.at.includes("render/vrWarp.ts"),
  );
  if (!lent) row("its depth", w, h, deep);
  for (const l of layers) row(`${l.kind} layer`, l.w, l.h, l.faces);
}
/** Pages on layers that the game also holds as textures (by their size: a canvas and a quad as large). */
function heldTwice() {
  const canvases = [...glHeld].filter((one) => {
    const source = one.source?.deref() as { image?: unknown } | undefined;
    return source?.image instanceof HTMLCanvasElement;
  });
  let count = 0;
  let bytes = 0;
  for (const l of layers) {
    const i = canvases.findIndex((c) => c.w === l.w && c.h === l.h);
    if (i < 0) continue;
    count++;
    for (const n of canvases[i].parts.values()) bytes += n;
    canvases.splice(i, 1);
  }
  return count
    ? `Laid on as layers and held as textures too: ${count}, the textures ${mb(bytes)} MB.`
    : "";
}
async function glRows(put: Put, deviceOf: (d?: object) => string) {
  for (const one of [...glHeld]) {
    const gl = one.gl.deref();
    if (!one.it.deref() || !gl || gl.isContextLost()) {
      glHeld.delete(one);
      continue;
    }
    const device = deviceOf(gl);
    const bytes = [...one.parts.values()].reduce((n, b) => n + b, 0);
    const passing = one.passing ? bytes : 0;
    if (one.what === "buffer") {
      const uniform = one.target === GL.UNIFORM_BUFFER;
      const kind = uniform ? "buffer: uniforms" : "buffer: shapes";
      const names = uniform ? { name: "", where: "" } : await namesOf(one, "");
      put({ ...names, kind, size: "", format: "", device, bytes, passing });
      continue;
    }
    const format = glNames.get(one.format) ?? `0x${one.format.toString(16)}`;
    const source = one.source?.deref();
    const kind =
      one.samples > 1
        ? "picture: samples"
        : /DEPTH|STENCIL/.test(format)
          ? "picture: depth"
          : one.what === "renderbuffer" ||
              (source &&
                "isRenderTargetTexture" in source &&
                source.isRenderTargetTexture)
            ? "picture: drawn into"
            : "picture: loaded or painted";
    const deep = one.deep > 1 ? `x${one.deep}` : "";
    const mips = one.levels > 1 ? ` mips ${one.levels}` : "";
    const many = one.samples > 1 ? ` samples ${one.samples}` : "";
    const size = `${one.w}x${one.h}${deep}${mips}${many}`;
    const names = await namesOf(one, "");
    put({ ...names, kind, size, format, device, bytes, passing });
  }
}
const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
/** The list, as a table to read or to paste. most: how many rows. */
async function pictures(most = 40) {
  const { rows, elsewhere, twice } = await rowsOf();
  rows.sort((a, b) => b.bytes - a.bytes);
  const total = (some: Row[]) => {
    const sum = some.reduce((n, r) => n + r.bytes, 0);
    const passing = some.reduce((n, r) => n + r.passing, 0);
    return mb(sum) + (passing ? ` (${mb(passing)} need not be kept)` : "");
  };
  const by = (key: "kind" | "device") =>
    [...new Set(rows.map((r) => r[key]))]
      .map((k) => `| ${k} | ${total(rows.filter((r) => r[key] === k))} |`)
      .join("\n");
  const table = rows
    .slice(0, most)
    .map((r) => {
      const many = r.count > 1 ? ` (${r.count} of them)` : "";
      const passing = r.passing ? ", need not be kept" : "";
      return `| ${mb(r.bytes)}${passing} | ${r.name}${many} | ${r.size} | ${r.format} | ${r.kind} | ${r.where} | ${r.device} |`;
    })
    .join("\n");
  return [
    `Held: ${total(rows)} MB, in ${rows.length} rows. Level ${settings.preset}, window ${innerWidth}x${innerHeight}, ${devicePixelRatio} dots a pixel.`,
    ...elsewhere.map((e) => `Not listed, not begun: ${e}`),
    ...(twice ? [twice] : []),
    `| Kind | MB |\n| --- | --- |\n${by("kind")}`,
    `| Renderer of | MB |\n| --- | --- |\n${by("device")}`,
    `| MB | Name | Size | Format | Kind | Made at | Renderer of |\n| --- | --- | --- | --- | --- | --- | --- |\n${table}`,
  ].join("\n\n");
}

/** A stage of a shader, and the textures it reads, or the storage buffers. */
interface Reads {
  what: "textures" | "storage buffers";
  name: string;
  at: string;
  stage: string;
  /** As many as it may. */
  most: number;
  of: (WeakRef<Source> | null)[];
}
const reads = new Map<string, Reads>();
/** As three.js has it while it builds a shader. */
interface Builder {
  renderer: THREE.WebGPURenderer;
  material: THREE.Material | null;
  object: THREE.Object3D | null;
  compute?: { name?: string };
  bindings: Record<
    string,
    Record<
      string,
      {
        isSampledTexture?: boolean;
        store?: boolean;
        texture?: THREE.Texture | null;
        isStorageBuffer?: boolean;
        attribute?: THREE.BufferAttribute | null;
      }[]
    >
  >;
}
/** Count what each shader reads from now on, in materials, passes and kernels. */
export function watchSlots() {
  Object.assign(window, { slots });
  noteMade(THREE.Material, "isMaterial");
  // (the last thing done to a shader, whichever way it is built)
  round(
    THREE.NodeBuilder.prototype,
    "buildUpdateNodes" as never,
    (own: any, self) => {
      count(self as Builder);
      return own.call(self);
    },
  );
}
function count({ renderer, material, object, compute, bindings }: Builder) {
  const { device } = renderer.backend as { device?: GPUDevice };
  // (TypeScript has not heard of the last one yet)
  const limits:
    | (GPUSupportedLimits & { maxStorageBuffersInFragmentStage?: number })
    | undefined = device?.limits;
  const name = material
    ? [material.name || material.type, object?.name].filter((n) => n).join(", ")
    : `kernel ${compute?.name ?? ""}`;
  const at = (material && madeAt.get(material)) ?? "";
  const note = (
    what: Reads["what"],
    stage: string,
    most: number,
    its: (Source | null | undefined)[],
  ) => {
    const key = [name, stage, what, its.length, at].join("|");
    if (!its.length || reads.has(key)) return;
    const of = its.map((x) => (x ? new WeakRef(x) : null));
    const one = { what, name, at, stage, most, of };
    reads.set(key, one);
    if (of.length >= most) void tellFull(one);
  };
  for (const stage in bindings) {
    const all = Object.values(bindings[stage]).flat();
    // (WebGL promises 16. This computer's may have more, a headset's has not.)
    note(
      "textures",
      stage,
      limits?.maxSampledTexturesPerShaderStage ?? 16,
      all.filter((b) => b.isSampledTexture && !b.store).map((b) => b.texture),
    );
    // (a simpler chip may have none at all where things are colored)
    const own =
      stage === "fragment" ? limits?.maxStorageBuffersInFragmentStage : null;
    note(
      "storage buffers",
      stage,
      own ?? limits?.maxStorageBuffersPerShaderStage ?? 0,
      all.filter((b) => b.isStorageBuffer).map((b) => b.attribute),
    );
  }
}
async function tellFull({ what, name, at, stage, most, of }: Reads) {
  const by = (await placesOf(at)).map((p) => `${p.file}:${p.line}`).join(" < ");
  const says = `${name} (${by || "three.js's own"}) reads ${of.length} ${what} in its ${stage} shader`;
  if (of.length > most)
    console.error(`${says}: ${most} is the most, so it draws nothing`);
  else console.warn(`${says}, the most there may be: no room for another`);
}
/** The shaders with the least room, as a table. most: how many rows. */
async function slots(most = 30) {
  const rows = [...reads.values()]
    .sort((a, b) => a.most - a.of.length - (b.most - b.of.length))
    .slice(0, most);
  const lines: string[] = [];
  for (const r of rows) {
    const where = (await placesOf(r.at)).map((p) => `${p.file}:${p.line}`);
    const its: string[] = [];
    for (const ref of r.of) {
      const t = ref?.deref();
      const places = await placesOf(t && madeAt.get(t));
      const from = places[0] ? `${places[0].file}:${places[0].line}` : "";
      const own = t && "isTexture" in t ? t.name : "";
      its.push([own || calledBy(places), from].filter((n) => n).join(" "));
    }
    lines.push(
      `| ${r.of.length} of ${r.most} ${r.what} | ${r.name} | ${r.stage} | ${where.join(" < ")} | ${its.join(", ")} |`,
    );
  }
  return `| Reads | Material or pass | Stage | Made at | Which |\n| --- | --- | --- | --- | --- |\n${lines.join("\n")}`;
}
