import { Vector3, type Matrix4 } from "three/webgpu";
import { num, val, type Node } from "./cfg.ts";

const round = (v: number, d = 4) => Number(v.toFixed(d)) || 0;

/** How many a part seats, and whether it has to be opened out first: an inflatable says so beside the animation that opens it. */
export function seatsOf(part: Node, opener: Node | undefined) {
  const now = num(part, "CrewCapacity", 0);
  const out = opener?.values
    .filter(([k]) => /^(deployed)?crewcapacity(deployed)?$/i.test(k))
    .map(([, v]) => Math.floor(Number(v)))
    .find((n) => n > 0);
  return out && out > now
    ? { seats: Math.min(50, out), unfolds: true }
    : { seats: Math.min(50, now), unfolds: false };
}

/** Its seats and its way out, with a handhold up the wall under the hatch: nobody can climb out without one. */
export function cabin(
  p: Record<string, any>,
  seats: number,
  packed: boolean,
  at: Vector3 | undefined,
  modules: readonly Node[],
  note: (s: string) => void,
) {
  if (!at)
    note("Its hatch wasn't found: taken to be in the middle of the front");
  p.crew = {
    seats,
    hatch: at
      ? [round(at.x), round(at.y), round(at.z)]
      : [0, round(p.h * 0.4), round(-(p.rTop + p.rBot) / 2)],
  };
  if (packed && p.modules?.deploy) {
    p.unfolds = true;
    Object.assign(p.modules.deploy, { label: "Inflate", sturdy: true });
  }
  if (modules.some((m) => val(m, "name") === "ModuleScienceLab"))
    p.modules = {
      ...p.modules,
      lab: { room: Math.max(1, Math.min(6, seats + 1)) },
    };
  if (p.srf) p.hatches = { top: 0.6, bottom: 0.6, surface: 0.6 }; // and through the side it is fixed by
  const [hx, hy, hz] = p.crew.hatch as number[];
  const far = Math.hypot(hx, hz);
  const [x, z] = far > 0.1 ? [hx / far, hz / far] : [0, -1]; // the way it faces
  // The wall it goes up leans in toward the top. What goes on the side of something has no such wall.
  const up = new Vector3(0, p.h, p.srf ? 0 : p.rTop - p.rBot).normalize();
  const y = Math.max(0.05, hy - 0.64);
  const off = far - ((hy - y) * up.z) / up.y + 0.05;
  p.ladder = {
    base: [round(x * off), round(y), round(z * off)],
    up: [round(x * up.z), round(up.y), round(z * up.z)],
    out: [round(x * up.y), round(-up.z), round(z * up.y)],
    len: round(Math.min(0.9, p.h * 0.8)),
  };
}
/** A part with no seats that its mod says crew can go through (a port, a tube): open from end to end, and by its docking faces. */
export function passage(p: Record<string, any>, modules: readonly Node[]) {
  const m = modules.find(
    (x) => val(x, "name") === "ModuleConnectedLivingSpace",
  );
  const says = (key: string) => /^true$/i.test(val(m, key) ?? "");
  if (p.crew || !says("passable")) return;
  p.through = true;
  const ways = [
    ...(p.top ? ["top"] : []),
    ...(p.bottom ? ["bottom"] : []),
    ...(p.ports ?? []),
    // (and by its side, if that is one of its ends)
    ...(p.srf && (says("passableWhenSurfaceAttached") || !p.top || !p.bottom)
      ? ["surface"]
      : []),
  ];
  p.hatches = Object.fromEntries(ways.map((k) => [k, 0.6]));
}
/** A chair with no cabin round it. m: where somebody in it has their origin, and how they sit, in the part's axes. */
export function openSeat(p: Record<string, any>, m: Matrix4) {
  const way = (x: number, y: number, z: number) =>
    new Vector3(x, y, z)
      .transformDirection(m)
      .toArray()
      .map((v) => round(v, 3));
  const at = new Vector3()
    .setFromMatrixPosition(m)
    .toArray()
    .map((v) => round(v));
  p.crew = {
    seats: 1,
    hatch: at,
    sit: { at, up: way(0, 1, 0), face: way(0, 0, 1) },
  };
}
