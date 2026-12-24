/**
 * Faults: which ship systems are failing, as small levels, for the cockpit to glitch as a clue (render/glitch.ts).
 * A fault is a system and a level (1 flaky, 2 bad, 3 failing). The sim may list some in `Snapshot.faults` (leaks,
 * radiation, damage add theirs there); the page adds those it can see from what the snapshot already says (a flat
 * battery, a torn panel, a blackout, the heat).
 */
import { damageOf } from "./damage";

export type System =
  "power" | "comms" | "heat" | "fuel" | "cabin" | "oxygen" | "hull";
export type Level = 0 | 1 | 2 | 3;
export interface Fault {
  system: System;
  level: 1 | 2 | 3;
}
export type Levels = Partial<Record<System, Level>>;

/** What `faultLevels` looks at: all optional, nothing means fine. */
export interface FaultInput {
  /** What the sim lists (Snapshot.faults). */ listed?: Fault[];
  /** Flight.powerLevel: 0 fine, 1 saving, 2 critical, 3 flat. */ power?: number;
  /** The share of solar panels and of antennas torn off, 0..1. */
  sunLost?: number;
  antLost?: number;
  /** No link to the ground (the comms add-on). */ blackout?: boolean;
  /** The skin against its limit, 0..1 (more: past it). */ heat?: number;
  /** Parts broken, parts torn off, and the side load against its limit. */
  broken?: number;
  torn?: number;
  stress?: number;
  /** Cabin air, 1 is normal (Snapshot.cabin). */
  cabin?: { pressure: number; oxygen: number } | null;
}

const low = (v: number, a: number, b: number, c: number): Level =>
  v <= c ? 3 : v <= b ? 2 : v <= a ? 1 : 0;

/** The worst level of each system that is failing. Systems that are fine are left out. */
export function faultLevels(i: FaultInput): Levels {
  const out: Levels = {};
  const put = (system: System, level: number) => {
    if (level > (out[system] ?? 0)) out[system] = Math.min(3, level) as Level;
  };
  for (const f of i.listed ?? []) put(f.system, f.level);
  put("power", i.power === 3 ? 3 : (i.power ?? 0));
  put("power", (i.sunLost ?? 0) > 0 ? ((i.sunLost ?? 0) >= 1 ? 2 : 1) : 0);
  put("comms", i.blackout ? 3 : (i.antLost ?? 0) > 0 ? 1 : 0);
  put("heat", damageOf({ kind: "heat", temp: i.heat ?? 0, limit: 1 }).level);
  put("hull", (i.broken ?? 0) + (i.torn ?? 0) > 0 ? 1 : 0);
  put("hull", damageOf({ kind: "air", load: i.stress ?? 0 }).level);
  if (i.cabin) {
    put("cabin", low(i.cabin.pressure, 0.95, 0.8, 0.6));
    put("oxygen", low(i.cabin.oxygen, 0.95, 0.8, 0.6));
  }
  return out;
}
