import { Vector3, type Matrix4 } from "three/webgpu";
import { num, nums, val, type Node } from "./cfg.ts";

interface Piece {
  o: { name: string };
  world: Matrix4;
  hidden: boolean;
  path: string;
}
/** A piece that its engine turns, as a part file's "rotors" say it. */
export interface Rotor {
  piece: string;
  axis: number[];
  rpm: number;
  fast?: { show: string[]; hide: string[]; rpm: number };
}
const SPINS = /^(FSplanePropellerSpinner|WBIPropSpinner)$/;
/** Faster than this a blade seems to jump from picture to picture. */
const SEEN = 400;

/** Propellers and fans, from the modules mods turn them with. open: is it a propeller in the open, with no jet behind it? */
export function rotorsOf(
  modules: Node[],
  every: (f: (o: Piece) => void) => void,
  id: string,
): { rotors: Rotor[]; open: boolean } {
  const all: Piece[] = [];
  every((o) => {
    if (o.path !== "" && !o.hidden) all.push(o);
  });
  const there = (names: (string | undefined)[]) => [
    ...new Set(
      names.filter((n): n is string => all.some((o) => o.o.name === n)),
    ),
  ];
  const list = (s: string | undefined) =>
    (s ?? "").split(/[,;]/).map((x) => x.trim());
  const engine = modules.find((m) =>
    val(m, "name")?.startsWith("ModuleEngines"),
  );
  const thrust = all.find(
    (o) =>
      o.o.name ===
      (val(engine, "thrustVectorTransformName") ?? "thrustTransform"),
  );
  const rotors: Rotor[] = [];
  let open = false;
  for (const m of modules) {
    const kind = val(m, "name") ?? "";
    if (!SPINS.test(kind)) continue;
    const fs = kind.startsWith("FS");
    const [piece] = there([
      val(m, fs ? "propellerName" : "rotorTransformName"),
    ]);
    if (!piece || rotors.some((r) => r.piece === piece)) continue;
    const o = all.find((x) => x.o.name === piece)!;
    // Firespitter doesn't say which way its propeller turns: it is the way it pushes.
    const along = new Vector3(0, 0, 1);
    if (thrust) along.transformDirection(thrust.world);
    const own = (k: 0 | 1 | 2) => new Vector3().setComponent(k, 1);
    const pushes = ([0, 1, 2] as const)
      .map((k) => ({
        k,
        near: Math.abs(own(k).transformDirection(o.world).dot(along)),
      }))
      .sort((a, b) => b.near - a.near)[0].k;
    const axis = fs
      ? own(thrust ? pushes : 2)
      : new Vector3(...nums(val(m, "rotorRotationAxis") ?? "0,0,1"));
    if (!(axis.length() > 0.01)) continue;
    axis.x *= -1; // its model is mirrored, and then turns the other way
    const turns = (v: number) =>
      Math.round(-Math.sign(v) * Math.min(SEEN, Math.abs(v) * (fs ? 1 : 10)));
    const swap = !fs || num(m, "useRotorDiscSwap", 0) > 0;
    const show = there(
      list(val(m, fs ? "rotorDiscName" : "blurredRotorName")),
    ).filter((n) => n !== piece);
    const hide = there(
      fs
        ? m.values.filter(([k]) => /^blade\d+$/.test(k)).map(([, v]) => v)
        : list(val(m, "standardBladesName")),
    ).filter((n) => !show.includes(n));
    const rpm = turns(
      num(m, fs ? "rotationSpeed" : "rotorRPM", 0) || num(m, "thrustRPM", 200),
    );
    rotors.push({
      piece,
      axis: axis.normalize().toArray(),
      rpm,
      ...(show.length
        ? {
            fast: {
              show,
              hide: swap ? hide : [],
              rpm: swap
                ? turns(num(m, fs ? "rotorDiscSpeed" : "blurredRotorRPM", 6))
                : rpm,
            },
          }
        : {}),
    });
    open ||= fs || !/turbofan|jet/i.test(id);
  }
  return { rotors: rotors.slice(0, 8), open };
}
