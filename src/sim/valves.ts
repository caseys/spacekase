import { valveOf } from "../modules/tuning";
import { partDef } from "../vessel/catalog";
import { orient, type Compiled } from "../vessel/craft";
import { LEAK_PUSH } from "./boom";
import { add, cross, qRotate, scale, sub, type Quat, type Vec3 } from "./vec";

/** Release valves with something to let out: how open each is (0 to 1: by its menu, or by what the RCS is told to do), and the pool of the tank it sits on. */
export function valvesOpen(
  def: Compiled,
  prop: ArrayLike<number>,
  broken: Set<number>,
  mods: Map<number, any>,
  input: { tx?: number; ty?: number; tz?: number },
  rcsOn: boolean,
  dead: boolean,
  fitted: (i: number) => boolean,
) {
  const out: { i: number; share: number; pool: number }[] = [];
  const want = [input.tx ?? 0, input.ty ?? 0, input.tz ?? 0];
  def.parts.forEach((p, k) => {
    if (dead || !partDef(p.def).valve || p.on === undefined) return;
    const tank = def.parts[p.on];
    if (!tank || !fitted(k) || !fitted(p.on) || broken.has(k)) return;
    if (partDef(tank.def).prop <= 0 || prop[tank.pool] <= 0) return;
    const v = valveOf(mods.get(k));
    let open = v.open ? 1 : 0;
    if (v.rcs && rcsOn) {
      const u = orient(p, [-1, 0, 0]);
      const ask = u[0] * want[0] + u[1] * want[1] + u[2] * want[2];
      open = Math.max(open, Math.min(1, Math.max(0, ask)));
    }
    if (open > 0) out.push({ i: k, share: open * v.most, pool: tank.pool });
  });
  return out;
}
/** h s of what comes out of the open valves: their tanks give it up, and each pushes the ship (ship axes, N) and turns it (w, rad/s). Where the jets are, for the page to draw. */
export function letOut(
  open: { i: number; share: number; pool: number }[],
  def: Compiled,
  prop: Record<number, number>,
  com: Vec3,
  I: Vec3,
  w: Vec3,
  h: number,
) {
  let push: Vec3 = [0, 0, 0];
  const jets: { at: Vec3; out: Vec3 }[] = [];
  for (const { i, share, pool } of open) {
    const p = def.parts[i];
    const rate = partDef(p.def).valve!.rate * share;
    const out = orient(p, [1, 0, 0]);
    const at = add(p.pos, scale(out, partDef(p.def).rTop));
    const f = scale(out, -rate * LEAK_PUSH);
    const turn = cross(sub(at, com), f);
    prop[pool] = Math.max(0, prop[pool] - rate * h);
    push = add(push, f);
    w = [0, 1, 2].map((a) => w[a] + (turn[a] / I[a]) * h) as Vec3;
    jets.push({ at, out });
  }
  return { push, w, jets };
}
/** The jets for whoever draws them: where they are in the world (world: the ship's centre of mass there), and which way they leave. */
export function showJets(
  crowd: { vented(at: Vec3, out: Vec3, small?: boolean): void },
  jets: { at: Vec3; out: Vec3 }[],
  world: Vec3,
  com: Vec3,
  q: Quat,
) {
  for (const j of jets)
    crowd.vented(
      add(world, qRotate(q, sub(j.at, com))),
      qRotate(q, j.out),
      true,
    );
}
