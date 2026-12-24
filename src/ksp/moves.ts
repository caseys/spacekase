import { Quaternion, Vector3 } from "three";
import { animationOf, num, val, type Node } from "./cfg.ts";
import type { Glb } from "./glb.ts";
import type { MuClip } from "./mu.ts";

/** Opens first: what opens and works (a panel, a dish) is the part's own "deploy", which its power and range wait on; covers and doors come after. */
export const byWork = (a: Node, b: Node) =>
  +!(val(a, "name") ?? "").startsWith("ModuleDeployable") -
  +!(val(b, "name") ?? "").startsWith("ModuleDeployable");

/** Which module of a part this is, as a craft file counts them: its name and how many of that name come before it. */
export const keyOf = (modules: Node[], m: Node | undefined) =>
  !m
    ? ""
    : `${val(m, "name")}#${modules.filter((x) => val(x, "name") === val(m, "name")).indexOf(m)}`;

/** The settings of a "move" module (src/modules/moves.ts) for a second animation of a part: its KSP action's name, how long it runs, which module it was. */
export const moveOf = (m: Node, end: number, from: string, clip: string) => ({
  label:
    (val(m, "actionGUIName") ?? val(m, "startEventGUIName") ?? "")
      .replace(/[^\w .,'/-]/g, "")
      .trim()
      .slice(0, 30) || (clip.startsWith("loop") ? "Run" : "Open"),
  seconds: Number(
    Math.max(0.5, end / Math.abs(num(m, "animSpeed", 1) || 1)).toFixed(1),
  ),
  from,
});

/** A moving piece: its node in the model, and its frames (FRAMES + 1 of them, evenly through its clip). */
interface Frame {
  pos: Vector3;
  rot: Quaternion;
  scale: Vector3;
}
export interface Track {
  node: number;
  o: {
    clip?: string;
    frames?: Frame[];
  };
}

/** The model's animation clips: one for each, from the pieces that move by it (`clip`, "deploy" if not said). lasts: how long each runs, s. */
export function clipsOf(
  g: Glb,
  tracks: Track[],
  lasts: Map<string, number>,
  FRAMES: number,
) {
  const clips: any[] = [];
  for (const [name, long] of lasts) {
    const mine = tracks.filter((t) => (t.o.clip ?? "deploy") === name);
    if (!mine.length) continue;
    const input = g.accessor(
      Float32Array.from({ length: FRAMES + 1 }, (_, i) => (long * i) / FRAMES),
      "SCALAR",
      true,
    );
    const a: any = { name, samplers: [], channels: [] };
    for (const { node: n, o } of mine) {
      for (const [path, type, get] of [
        ["translation", "VEC3", (f) => f.pos],
        ["rotation", "VEC4", (f) => f.rot],
        ["scale", "VEC3", (f) => f.scale],
      ] as [string, "VEC3" | "VEC4", (f: Frame) => Vector3 | Quaternion][]) {
        let last: Quaternion | undefined;
        const values = o.frames!.flatMap((f) => {
          const v = get(f);
          if (v instanceof Quaternion) {
            if (last && last.dot(v) < 0) v.set(-v.x, -v.y, -v.z, -v.w);
            last = v;
          }
          return v.toArray();
        });
        if (
          values.every(
            (v, i) =>
              Math.abs(v - values[i % (type === "VEC4" ? 4 : 3)]) < 1e-6,
          )
        )
          continue;
        a.channels.push({
          sampler:
            a.samplers.push({
              input,
              output: g.accessor(Float32Array.from(values), type),
              interpolation: "LINEAR",
            }) - 1,
          target: { node: n, path },
        });
      }
    }
    if (a.channels.length) clips.push(a);
  }
  return clips;
}

/** How long each of a model's clips runs, s: "deploy", then the others by name. */
export const lastsOf = (
  deploy: number,
  more: { clip: string; seconds: number }[],
) =>
  new Map<string, number>([
    ["deploy", deploy],
    ...more.map((x) => [x.clip, x.seconds] as [string, number]),
  ]);

/** The pieces of a model that have an animation of this name that moves something, with it. */
export function movers<H extends { o: { clips?: MuClip[] }; never: boolean }>(
  every: (f: (o: H) => void) => void,
  want: string,
): [H, MuClip][] {
  const found: [H, MuClip][] = [];
  every((holder) => {
    const clip = holder.o.clips?.find((c) => c.name === want);
    if (clip && !holder.never && clip.curves.some((c) => c.type === 0))
      found.push([holder, clip]);
  });
  return found;
}

/** The comms.antenna setting `gate`: which of a part's opening modules is its antenna's. KSP doesn't link them, so it goes by what the part calls it. Nothing found: left out (it waits on "deploy"). */
export function gateOf(
  opens: { m: Node; clip: string }[],
  note: (s: string) => void,
): { gate?: string } {
  const named = (m: Node) =>
    val(m, "name") === "ModuleDeployableAntenna" ||
    /antenna|dish|mast|whip|aerial/i.test(
      [
        animationOf(m),
        val(m, "actionGUIName"),
        val(m, "startEventGUIName"),
      ].join(" "),
    );
  const mine = opens.find((x) => named(x.m))?.clip;
  if (mine && mine !== "deploy") return { gate: mine };
  if (!mine && opens.length > 1)
    note(
      "Which of its animations is its antenna wasn't found: its range counts when the first is open",
    );
  return {};
}

/** A light's or an indicator's animation: the part's lights and glow (or a note about the indicator) already cover it. */
export const isLightClip = (m: Node) =>
  /^(Light|RCS|SAS)$/i.test(val(m, "defaultActionGroup") ?? "") ||
  /light/i.test(animationOf(m) ?? "");
