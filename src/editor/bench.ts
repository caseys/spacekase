import type * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import type { Craft } from "../vessel/craft";
import type { AutoRules } from "./autoRules";

/** The ship as a whole: vacuum Δv, m/s; thrust to weight at liftoff (null: none); kg; m; what is wrong with it. */
export interface Facts {
  dv: number;
  twr: number | null;
  mass: number;
  height: number;
  warn: string;
}
/** What the palette's tools say and do. */
export type Tool =
  | "undo"
  | "redo"
  | "sym"
  | "snap"
  | "angle"
  | "mass"
  | "lift"
  | "thrust"
  | "lay"
  | "fresh"
  | "save";
export interface BenchState {
  /** Goes up with every change. */
  version: number;
  craft: Craft;
  facts: Facts | null;
  sym: string;
  snap: boolean;
  angle: number;
  mass: boolean;
  lift: boolean;
  thrust: boolean;
  lying: boolean;
  holding: boolean;
  /** Where it is launched from (null: no site yet). */
  site: string | null;
}
/**
 * The builder (editor.ts) as hands use it (vrBuilder.ts): the same craft, rules, undo and sounds as with a pointer. Places
 * are the model's own, m of the real ship from the floor up; near is how close counts as near there.
 */
export interface Bench {
  scene: THREE.Scene;
  /** The floor and lamps. */
  room: THREE.Group;
  /** The ship: put it where, and as large, as it is to be seen. */
  model: THREE.Group;
  /** What can be lifted: the ship's parts, and those set down beside it. */
  parts: THREE.Group;
  loose: THREE.Group;
  tools: Record<Tool, () => unknown>;
  state(): BenchState;
  /** The parts there are. */
  list(): PartDef[];
  /** Why a part can't be had yet ("": it can). */
  lock(d: PartDef): string;
  /** Change the design: a step to undo. */
  edit(f: (c: Craft) => void): void;
  /** Its action buttons. */
  auto: AutoRules;
  begin(say: (text: string) => void, buzz: (ms: number) => void): void;
  /** Back to the page. */
  end(): void;
  /** A new part into the hand. */
  take(d: PartDef, at: THREE.Vector3, near: number): void;
  /** One of `parts` or `loose`, with what hangs on it. */
  lift(o: THREE.Object3D, at: THREE.Vector3, near: number): void;
  move(at: THREE.Vector3, near: number): void;
  /** Turn it a step, 1 to the left or -1. */
  turn(way: 1 | -1): void;
  /** Let go: it goes where it has clicked on, else stays there. bin: it goes away. */
  drop(bin: boolean): void;
  /** Each frame. */
  step(dt: number): void;
}
