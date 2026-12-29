import type { PartDef } from "./catalog";

/** What a part does with electricity. One that opens (the "deploy" module) makes and uses it only when open. */
export interface PartPower {
  store?: number; // Wh
  use?: number; // W
  /** A capsule or probe core: W it uses asleep; with it the part has the switch (modules/tuning.ts computer). */ sleep?: number;
  make?: number; // W, from `source`
  source?: "sun" | "nuclear" | "fuel";
  face?: [number, number, number]; // the way its solar cells look when open (part axes, unit length): less power at a slant. Left out: full power any way round
}
const ENGINE_W = 1000; // a running liquid engine's generator
export const WHEEL_W = 100; // reaction wheels turning the ship as hard as they can
export const RCS_W = 40; // thruster valves
export const MOTOR_W = 100; // a part opening or closing

/** A part's own, or for a capsule, probe core or lamp whose file says nothing, the usual. */
export function powerOf(d: PartDef): PartPower | null {
  const own = d.power;
  // (one that says only what it uses asleep has the usual besides)
  if (own && (d.kind !== "pod" || Object.keys(own).some((k) => k !== "sleep")))
    return own;
  if (d.kind === "pod") {
    return {
      ...(d.crew
        ? { store: 3000 * d.crew.seats, use: 100 + 50 * d.crew.seats }
        : { store: 1500, use: 60 }),
      ...own,
    };
  }
  if (d.light) return { use: d.light.type === "landing" ? 120 : 5 };
  return null;
}

export const fmtW = (w: number) =>
  Math.abs(w) < 1000
    ? `${Math.round(w)} W`
    : Math.abs(w) < 1e6
      ? `${(w / 1000).toFixed(1)} kW`
      : `${+(w / 1e6).toFixed(2)} MW`;
export const fmtWh = (e: number) =>
  e < 1000 ? `${Math.round(e)} Wh` : `${+(e / 1000).toFixed(1)} kWh`;
/** "3 h 20 min", "45 min", "12 days". */
export const fmtLast = (h: number) =>
  h >= 72
    ? `${Math.round(h / 24)} days`
    : h >= 10
      ? `${Math.round(h)} h`
      : h >= 1
        ? `${Math.floor(h)} h ${Math.floor((h % 1) * 60)} min`
        : `${Math.max(1, Math.round(h * 60))} min`;

/** For the part's description in the hangar. */
export function powerAbout(d: PartDef): string[] {
  const p = powerOf(d);
  const out: string[] = [];
  if (p?.store) out.push(`Stores ${fmtWh(p.store)}`);
  if (p?.make) {
    out.push(
      `Makes ${fmtW(p.make)}${p.source === "sun" ? " in full sun" : p.source === "fuel" ? " from its stage's propellant" : ""}`,
    );
  }
  if (p?.use)
    out.push(
      `Uses ${fmtW(p.use)}${p.sleep !== undefined ? `, ${fmtW(p.sleep)} asleep` : ""}`,
    );
  if (d.engine) {
    for (const w of new Set(
      [d.engine, ...(d.engine.modes ?? [])]
        .map((m) => m.watts ?? d.engine!.watts)
        .filter(Boolean),
    )) {
      out.push(`Needs ${fmtW(w!)} of electricity at full thrust`);
    }
  }
  if (d.wheel?.power) {
    out.push(
      `Turns the ship with ${d.wheel.torque / 1000} kN·m, using up to ${fmtW(d.wheel.power)} more`,
    );
  }
  return out;
}
/** A whole ship: Wh stored, and W used and made. */
export function shipPower(parts: PartDef[]) {
  let store = 0;
  let use = 0;
  let make = 0;
  for (const d of parts) {
    use += d.modules?.load?.watts ?? 0;
    const p = powerOf(d);
    if (!p) continue;
    store += p.store ?? 0;
    make += p.make ?? 0;
    if (!d.light) use += p.use ?? 0; // lamps are mostly off
  }
  return { store, use, make };
}

/** W an engine's generator gives. pull: share of its full thrust. */
export const madeBy = (
  e: { makes?: number; watts?: number; throttleable: boolean },
  pull: number,
) => (e.makes ? e.makes * pull : !e.watts && e.throttleable ? ENGINE_W : 0);
