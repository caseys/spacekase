/// <reference lib="webworker" />
import type { Image } from "./image";
import { basisHere, repack } from "./ktx";

/**
 * Packs the pictures of one stored model at a time, for the packer (plugins/packer.ts), off the page's own thread.
 * In: a model's file. Out: the file packed, null where nothing in it could be, or why it failed.
 */
export type Packed =
  | { file: Uint8Array | null }
  | { why: string; /** The encoder itself couldn't be had. */ none?: true };

let gl: WebGL2RenderingContext | null = null;
/** A stored picture's pixels, as they are: by the graphics chip, which alone gives back the color of what is transparent. */
async function read(file: Uint8Array, type: string): Promise<Image> {
  const bitmap = await createImageBitmap(
    new Blob([file as Uint8Array<ArrayBuffer>], { type }),
    { premultiplyAlpha: "none", colorSpaceConversion: "none" },
  );
  const { width: w, height: h } = bitmap;
  gl ??= new OffscreenCanvas(1, 1).getContext("webgl2");
  if (!gl) throw new Error("no graphics here to read a picture with");
  const t = gl.createTexture();
  const f = gl.createFramebuffer();
  try {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      t,
      0,
    );
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    if (gl.getError()) throw new Error("the picture couldn't be read");
    return { w, h, px };
  } finally {
    gl.deleteFramebuffer(f);
    gl.deleteTexture(t);
    bitmap.close();
  }
}

/** What was packed lately: the models of a mod carry the same pictures over and over. */
const of = new Map<string, Uint8Array>();
const ROOM = 96e6;
let held = 0;
const made = {
  of: {
    get: (k: string) => of.get(k),
    set(k: string, v: Uint8Array) {
      of.set(k, v);
      held += v.length;
      for (const [old, x] of of) {
        if (held <= ROOM) break;
        of.delete(old);
        held -= x.length;
      }
    },
  } as Map<string, Uint8Array>,
  async mark(file: Uint8Array, how: string) {
    const sum = await crypto.subtle.digest(
      "SHA-1",
      file as Uint8Array<ArrayBuffer>,
    );
    return String.fromCharCode(...new Uint8Array(sum)) + how;
  },
};

const tell = (m: Packed) => (self as unknown as Worker).postMessage(m);
self.onmessage = async (e: MessageEvent<Uint8Array>) => {
  let basis;
  try {
    basis = await basisHere();
  } catch (x) {
    return tell({ why: String(x), none: true });
  }
  try {
    tell({ file: await repack(basis, e.data, read, made) });
  } catch (x) {
    tell({ why: String(x) });
  }
};
