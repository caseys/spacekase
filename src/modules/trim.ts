import type { PartModule } from "./types";
import type { ModuleStates } from "./types";

/** How far a trim moves the stick: half of what it can. */
const MOST = 0.5;
interface State {
  pitch: number;
  roll: number;
  yaw: number;
}
const AXES = ["pitch", "roll", "yaw"] as const;
const slider = (axis: (typeof AXES)[number]) => ({
  label: () => `Trim: ${axis}`,
  slider: {
    min: -MOST,
    max: MOST,
    step: 0.01,
    value: (_: unknown, s: State) => s[axis],
  },
  run(_: unknown, s: State, __: unknown, v: number) {
    s[axis] = Math.max(-MOST, Math.min(MOST, v));
  },
});

/** A trim: what the stick gives is moved by this much on each axis, as on a plane's trim tabs. Off with the autopilot on. */
export const trim: PartModule<Record<string, never>, State> = {
  settings: {},
  state: () => ({ pitch: 0, roll: 0, yaw: 0 }),
  about: () => "Trim for pitch, roll and yaw: moves what the stick gives",
  actions: {
    pitch: slider("pitch"),
    roll: slider("roll"),
    yaw: slider("yaw"),
  },
};

/** The trim of a ship, as all its trim parts have it set: [pitch, roll, yaw]. */
function trimOf(
  mods: Record<number, ModuleStates> | undefined,
): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (const m of Object.values(mods ?? {})) {
    const s = m.trim as State | undefined;
    if (s) AXES.forEach((a, k) => (out[k] += Number(s[a]) || 0));
  }
  return out.map((v) => Math.max(-1, Math.min(1, v))) as typeof out;
}

/** The stick (pitch, roll, yaw, each -1 to 1) moved by the ship's trim. */
export function withTrim(
  c: { pitch: number; roll: number; yaw: number; sas: string },
  mods: Record<number, ModuleStates> | undefined,
) {
  if (c.sas !== "off") return;
  const [p, r, y] = trimOf(mods);
  const by = (v: number, t: number) => Math.max(-1, Math.min(1, v + t));
  c.pitch = by(c.pitch, p);
  c.roll = by(c.roll, r);
  c.yaw = by(c.yaw, y);
}
