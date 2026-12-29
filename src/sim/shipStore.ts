import { G0 } from "../config";
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { shipRoom } from "../vessel/shipFuel";
/** The propellants of the whole ship that engines and thrusters burn (vessel/shipFuel.ts): monopropellant in its own number, the rest as stores. */
export const haveShip = (
  fuel: string,
  mono: number,
  stores: Record<string, number>,
) => (fuel === "mono" ? mono : (stores[fuel] ?? 0)) > 0;
/** Burn kg of a stored one, as much as there is. */
export function useStore(
  stores: Record<string, number>,
  id: string,
  kg: number,
) {
  if (stores[id] !== undefined) stores[id] = Math.max(0, stores[id] - kg);
}
/** Thrusters by what they burn: fuels[0] is monopropellant; of[i] is the kind of part i's thruster (-1 for none), parts the ones with a thruster. */
export interface RcsKinds {
  fuels: string[];
  isp: number[];
  of: number[];
  parts: number[];
}
/** A thruster that names a propellant burns it only where the ship has room for it, else monopropellant. */
export function rcsKinds(c: Compiled): RcsKinds {
  const k: RcsKinds = { fuels: ["mono"], isp: [0], of: [], parts: [] };
  c.parts.forEach((p, i) => {
    const r = partDef(p.def).rcs;
    k.of[i] = -1;
    if (!r) return;
    k.parts.push(i);
    const f = r.fuel && shipRoom(c.parts, r.fuel) > 0 ? r.fuel : "mono";
    let j = k.fuels.indexOf(f);
    if (j < 0) {
      j = k.fuels.push(f) - 1;
      k.isp.push(r.isp ?? 220);
    }
    k.of[i] = j;
  });
  return k;
}
/** Thrusters burn `all` N for h seconds, by what each kind gives of all there is now (w, by kind): the stores of the others go down. Returns the share of monopropellant. */
export function burnOthers(
  stores: Record<string, number>,
  k: RcsKinds,
  w: Float64Array,
  all: number,
  h: number,
) {
  const sum = sumOf(w);
  if (sum <= 0) return 0;
  for (let j = 1; j < w.length; j++)
    if (w[j] > 0)
      useStore(stores, k.fuels[j], ((all * w[j]) / sum / (k.isp[j] * G0)) * h);
  return (all * w[0]) / sum;
}
export function sumOf(w: Float64Array) {
  let sum = 0;
  for (const x of w) sum += x;
  return sum;
}
