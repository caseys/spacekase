/** Mods' cameras, whichever mod's, onto our camera module: where each looks from, in the part's own axes. */
import { Euler, Matrix4, Vector3 } from "three";
import { val, type Node } from "./cfg.ts";
import type { CameraView } from "../modules/camera.ts";

const HULL = /^(MuMechModuleHullCamera(Zoom)?|HullCamera)$/;
export const isCamera = (m: Node) =>
  HULL.test(val(m, "name") ?? "") ||
  /^(ModuleHighDefCamera|MASCamera|JSIExternalCameraSelector)$/.test(
    val(m, "name") ?? "",
  );

/** Ours, degrees, for a camera that says nothing about its lens. */
const LENS = { fov: 60, fovMin: 20, fovMax: 80 };

interface Ship {
  /** From KSP's part axes (mirrored in x, as models are here) to ours. */
  turn: Matrix4;
  /** The same from the axes of a named piece of the model; undefined: there is none. */
  piece: (name: string) => Matrix4 | undefined;
  /** How much smaller parts are here than in KSP. */
  fit: number;
  /** The part's side, for a camera that doesn't say where it is. */
  side: [number, number, number];
  say: (s: string | undefined) => string | undefined;
}

const list = (s: string | undefined) =>
  (s ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
/** Three numbers, or `otherwise` (also for all zeros, which the mods read as not given). */
const three = (s: string | undefined, otherwise: number[]) => {
  const v = list(s);
  return v.length === 3 && v.every(Number.isFinite) && v.some((x) => x)
    ? v
    : otherwise;
};
const flip = (p: number[]) => new Vector3(-p[0], p[1], p[2]);
const round = (v: Vector3) =>
  v.toArray().map((x) => +x.toFixed(4)) as [number, number, number];
const lens = (min?: number, max?: number) => {
  const ok = (x?: number) => x !== undefined && x >= 0.1 && x <= 160;
  const a = ok(min) ? min! : ok(max) ? max! : LENS.fovMin;
  const b = ok(max) ? max! : ok(min) ? min! : LENS.fovMax;
  const [fovMin, fovMax] = [Math.min(a, b), Math.max(a, b)];
  return { fov: Math.max(fovMin, Math.min(fovMax, LENS.fov)), fovMin, fovMax };
};

function viewOf(m: Node, ship: Ship): Omit<CameraView, "name"> {
  const kind = val(m, "name") ?? "";
  const num = (...keys: string[]) =>
    keys.flatMap((k) => list(val(m, k))).find(Number.isFinite);
  if (kind === "ModuleHighDefCamera")
    return { at: ship.side, dir: [1, 0, 0], up: [0, 1, 0], ...lens() };
  const named = val(
    m,
    kind === "JSIExternalCameraSelector"
      ? "cameraContainer"
      : "cameraTransformName",
  );
  const piece = named ? ship.piece(named) : undefined;
  // A place said without a piece is in the part's own metres; a piece's axes carry its size already.
  const size = piece ? 1 : ship.fit;
  const base = piece ?? ship.turn;
  let at: number[];
  let dir: number[];
  let up: number[];
  let zoom: ReturnType<typeof lens>;
  if (HULL.test(kind)) {
    at = three(val(m, "cameraPosition"), [0, 0, 0]);
    dir = three(val(m, "cameraForward"), [0, 0, 1]);
    up = three(val(m, "cameraUp"), [0, 1, 0]);
    zoom = lens(
      num("cameraFoVMin", "cameraFovMin"),
      num("cameraFoVMax", "cameraFovMax"),
    );
  } else {
    const mas = kind === "MASCamera";
    at = three(val(m, mas ? "translation" : "translateCamera"), [0, 0, 0]);
    const e = three(val(m, mas ? "rotation" : "rotateCamera"), [0, 0, 0]).map(
      (x) => (x * Math.PI) / 180,
    );
    const turned = new Euler(e[0], e[1], e[2], "YXZ"); // as Unity turns
    dir = new Vector3(0, 0, 1).applyEuler(turned).toArray();
    up = new Vector3(0, 1, 0).applyEuler(turned).toArray();
    const range = list(val(m, "fovRange"));
    zoom = lens(
      mas ? range[0] : num("cameraFoVMin"),
      mas ? range[1] : num("cameraFoVMax"),
    );
  }
  return {
    at: round(flip(at).multiplyScalar(size).applyMatrix4(base)),
    dir: round(flip(dir).transformDirection(base)),
    up: round(flip(up).transformDirection(base)),
    ...zoom,
  };
}

/** The settings of our camera for these modules of a part; null: it has no camera. */
export function camerasOf(modules: Node[], ship: Ship) {
  const views: CameraView[] = [];
  const seen = new Set<string>(); // (one camera is often given to two mods' modules)
  for (const m of modules.filter(isCamera)) {
    const v = viewOf(m, ship);
    const key = JSON.stringify(v);
    if (seen.has(key) || views.length >= 12) continue;
    seen.add(key);
    const said = ship.say(val(m, "cameraName"))?.slice(0, 24);
    let name = said || `Camera ${views.length + 1}`;
    if (views.some((x) => x.name === name)) name += ` ${views.length + 1}`;
    views.push({ name, ...v });
  }
  return views.length ? { views } : null;
}
