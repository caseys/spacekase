/**
 * Signs over the hatches inside a station: where each way leads, in that room's colour. The letters are strips of
 * geometry, so that they go into the room's own meshes and cost nothing more to draw.
 */
import { docks } from "../vessel/pointSize";
import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";

export interface Place {
  name: string;
  color: number;
}
const PLACES: Record<string, Place> = {
  cupola: { name: "CUPOLA", color: 0x35a7e0 },
  airlock: { name: "AIRLOCK", color: 0xf08a24 },
  lab: { name: "LAB", color: 0x3f9a58 },
  habitat: { name: "CABIN", color: 0xc9951a },
  node: { name: "NODE", color: 0x8b6fc9 },
  dock: { name: "DOCK", color: 0xc94f4f },
  seats: { name: "SEATS", color: 0x6b7480 },
};
/** What a way into this part is called. */
export const placeOf = (d: PartDef): Place | undefined =>
  docks(d)
    ? PLACES.dock
    : (PLACES[d.shape ?? ""] ?? (d.crew ? PLACES.seats : undefined));

/** Each letter as strokes on a grid 2 wide and 4 high: pairs of points, "x y x y". */
const LETTERS: Record<string, string> = {
  A: "0003 0314 1423 2320 0222",
  B: "0004 0414 1423 2312 0212 1221 2110 1000",
  C: "2414 1403 0301 0110 1020",
  D: "0004 0414 1423 2321 2110 1000",
  E: "0004 0424 0212 0020",
  I: "1014 0424 0020",
  K: "0004 0224 0220",
  L: "0400 0020",
  N: "0004 0420 2024",
  O: "0103 0314 1423 2321 2110 1001",
  P: "0004 0414 1423 2312 1202",
  R: "0004 0414 1423 2312 1202 1220",
  S: "2414 1403 0312 1221 2110 1000",
  T: "0424 1410",
  U: "0401 0110 1021 2124",
};
const STROKE = 0.3; // in grid units

/** A word h m high, centred, facing +Z. */
function word(text: string, h: number): THREE.BufferGeometry[] {
  const k = h / 4;
  const wide = text.length * 3 - 1;
  return [...text].flatMap((c, i) =>
    (LETTERS[c] ?? "").split(" ").map((s) => {
      const [x0, y0, x1, y1] = [...s].map(Number);
      const long = Math.hypot(x1 - x0, y1 - y0);
      return new THREE.BoxGeometry((long + STROKE) * k, STROKE * k, 0.006)
        .rotateZ(Math.atan2(y1 - y0, x1 - x0))
        .translate(
          (i * 3 - wide / 2 + (x0 + x1) / 2) * k,
          ((y0 + y1) / 2 - 2) * k,
          0,
        );
    }),
  );
}

export interface Sign {
  plate: THREE.BufferGeometry;
  /** A bar in the colour of the first place, and each word in its own. */
  inks: { color: number; geos: THREE.BufferGeometry[] }[];
}
/** The places beyond a way, one under another, on a dark plate: facing +Z, its middle at the origin. */
export function sign(places: Place[]): Sign {
  const line = 0.09;
  const tall = places.length * line + 0.03;
  const wide = Math.max(...places.map((p) => p.name.length)) * 0.045 + 0.06;
  return {
    plate: new THREE.BoxGeometry(wide, tall, 0.012).translate(0, 0, -0.008),
    inks: places.map((p, i) => ({
      color: p.color,
      geos: [
        ...word(p.name, 0.06).map((g) =>
          g.translate(0, tall / 2 - 0.015 - line * (i + 0.5), 0),
        ),
        ...(i
          ? []
          : [
              new THREE.BoxGeometry(wide, 0.016, 0.012).translate(
                0,
                tall / 2 + 0.012,
                -0.008,
              ),
            ]),
      ],
    })),
  };
}
