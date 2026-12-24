import { Matrix4 } from "three/webgpu";
import { at as curveAt } from "../vessel/curve.ts";
import { DIALS, sized, type Dial, type Flame } from "../vessel/flames.ts";
import type { EngineSound } from "../vessel/sound.ts";
import type { Node } from "./cfg.ts";
import { soundOf } from "./sounds.ts";
import { ALONG_Y } from "./thrusters.ts";
import {
  effectsFor,
  flamesOf,
  givenTo,
  needsTemplate,
  type FlamePatch,
} from "./flames.ts";

/**
 * KSP's own engine that each of ours is the nearest to, by its internal name, so that a pack made for KSP's engines is of use
 * here: the job first, then the propellants, then the size. Where the first has no flames in a pack, the next is asked. (Unlike
 * the list for ships, stockParts.ts, this one may be a loose match: a flame is made to fit the nozzle.)
 * small: it is a thruster, not an engine. modes: what the engine's own modes are called there.
 */
const SWIVEL = ["liquidEngine2.v2", "liquidEngine2"];
const RELIANT = ["liquidEngine", "liquidEngine.v2"];
const MAINSAIL = ["liquidEngineMainsail.v2", "liquidEngine1-2"];
const TERRIER = ["liquidEngine3.v2", "liquidEngine3"];
const POODLE = ["liquidEngine2-2.v2", "liquidEngine2-2"];
const SKIPPER = ["engineLargeSkipper.v2", "engineLargeSkipper"];
const HAMMER = ["solidBooster.v2", "solidBooster"];
const FLEA = ["solidBooster.sm.v2", "solidBooster.sm"];
export const NEAREST: Record<
  string,
  { names: string[]; modes?: Record<string, string>; small?: boolean }
> = {
  "eng.k1": { names: [...SWIVEL, ...RELIANT] },
  "eng.k9": { names: ["LiquidEngineKE-1", ...MAINSAIL] },
  "eng.e9": { names: [...RELIANT, ...SWIVEL] },
  "eng.ruth": { names: ["liquidEngineMini.v2", "liquidEngineMini", ...SWIVEL] },
  "eng.kvac": { names: ["LiquidEngineRK-7", ...TERRIER] },
  "eng.kvacS": { names: POODLE },
  "eng.twin": { names: ["LiquidEngineLV-TX87", "Size2LFB.v2", "Size2LFB"] },
  "eng.f1": { names: MAINSAIL },
  "eng.k5": { names: ["LiquidEngineKE-1", ...MAINSAIL] },
  "eng.rs27": { names: [...SKIPPER, ...MAINSAIL] },
  "eng.m4": { names: ["Size2LFB.v2", "Size2LFB", ...MAINSAIL] },
  "eng.nk4": { names: ["Size2LFB.v2", "Size2LFB", ...MAINSAIL] },
  "eng.rs25": { names: ["SSME", "Size3EngineCluster"] },
  "eng.h4": { names: ["Size3EngineCluster", "SSME"] },
  "eng.rs68": { names: ["Size3EngineCluster", "SSME"] },
  "eng.rl10": { names: [...TERRIER, ...POODLE] },
  "eng.hm7": { names: [...TERRIER, ...POODLE] },
  "eng.vinci": { names: [...POODLE, "LiquidEngineRE-J10"] },
  "eng.j2x": { names: ["Size3AdvancedEngine", "LiquidEngineRE-I2"] },
  "eng.j5": { names: ["LiquidEngineRE-I2", "Size3AdvancedEngine"] },
  "eng.aj10": { names: ["LiquidEngineRE-J10", "omsEngine"] },
  "eng.lmde": { names: ["LiquidEngineRE-J10", "omsEngine"] },
  "eng.oms": { names: ["omsEngine", "microEngine.v2", "microEngine"] },
  "eng.kestrel": { names: ["microEngine.v2", "microEngine", "omsEngine"] },
  "srb.24": { names: [...FLEA, "sepMotor1", ...HAMMER] },
  "srb.48": { names: [...HAMMER, ...FLEA] },
  "srb.40": { names: ["solidBooster1-1", "MassiveBooster", "Thoroughbred"] },
  "srb.L": { names: ["Clydesdale", "MassiveBooster", "Thoroughbred"] },
  "srb.M": { names: ["MassiveBooster"] },
  "rcs.quad": { names: ["RCSBlock.v2", "RCSBlock"], small: true },
  "rcs.single": { names: ["linearRcs", "RCSLinearSmall"], small: true },
  "jet.small": { names: ["miniJetEngine", "JetEngine", "turboFanEngine"] },
  "jet.after": {
    names: ["turboJet", "raptorjet"],
    modes: { dry: "Dry", burner: "Wet" },
  },
  "jet.rocket": {
    names: ["RAPIER"],
    modes: { jet: "AirBreathing", rocket: "ClosedCycle" },
  },
};

/** KSP's exhaust goes along +z of the point it comes from, ours along -y. */
const DOWN = new Matrix4().makeRotationX(Math.PI / 2);
/** What a dial says at full throttle at the home planet's sea level. */
const full = (f: Flame, dial: Dial) =>
  (f.drives ?? [])
    .filter((d) => d.dial === dial)
    .reduce((a, d) => {
      const b = curveAt(d.curve, d.by === "mach" ? 0 : 1);
      return d.how === "set"
        ? b
        : d.how === "times"
          ? a * b
          : d.how === "plus"
            ? a + b
            : a - b;
    }, f.set[dial] ?? DIALS[dial]);
/** The value with this share of the weight below it. */
function share(all: { v: number; w: number }[], part: number) {
  let left = all.reduce((a, x) => a + x.w, 0) * part;
  return all.sort((a, b) => a.v - b.v).find((x) => (left -= x.w) <= 0)?.v;
}

/** The same flames for a nozzle 1 m in radius whose rim is at 0. undefined: nothing of them is a jet. */
export function fitted(flames: Flame[]): Flame[] | undefined {
  const reach = (f: Flame) =>
    Math.abs(full(f, "wide") * full(f, "fat")) * (1 + full(f, "flare"));
  // Long ones count for more: they are the jet, the others what is in it.
  const tubes = flames
    .filter((f) => f.shape === "tube" && reach(f) > 1e-4)
    .map((f) => ({ f, w: Math.abs(full(f, "long") * full(f, "tall")) }));
  const r = share(
    tubes.map(({ f, w }) => ({ v: reach(f), w })),
    0.5,
  );
  if (!r) return undefined;
  const start = share(
    tubes.map(({ f, w }) => ({ v: full(f, "lift") - f.at[0][1], w })),
    0.25,
  )!;
  return flames
    .filter((f) => Math.hypot(f.at[0][0], f.at[0][2]) < r * 0.5) // not the small jets beside it: ours has no pipe there
    .map(({ at: [[x, y, z]], ...f }) =>
      sized(
        { ...f, at: [[x, y + start, z]] },
        (v) => +(v / r).toPrecision(5) || 0,
      ),
    );
}

export interface Given {
  /** Our engine. */ id: string;
  /** KSP's, whose flames they are. */ from: string;
  flames?: Flame[];
  sound?: EngineSound;
  modes?: Record<string, Flame[]>;
}
const engineOf = (engineID?: string): Node => ({
  name: "MODULE",
  values: engineID ? [["engineID", engineID]] : [],
  nodes: [],
});
/** What patches for KSP's own engines give ours. */
export function stockFlames(
  patches: readonly FlamePatch[],
  templates: ReadonlyMap<string, Node>,
): Given[] {
  return Object.entries(NEAREST).flatMap(
    ([id, { names, modes, small }]): Given[] => {
      for (const from of names) {
        const modules = givenTo(from, patches);
        if (!modules.length) continue;
        // Half of a flame is worse than ours: it waits for the mod that has the rest.
        if (modules.some((m) => needsTemplate(m, templates))) continue;
        const of = (engine: Node, engines: Node[]) => {
          const { flames } = flamesOf(
            engine,
            engines,
            modules,
            templates,
            () => [small ? ALONG_Y : DOWN],
            1,
            small,
          );
          return flames && fitted(flames);
        };
        if (!modes) {
          const flames = of(engineOf(), [engineOf()]);
          const effects = effectsFor(from, patches);
          const sound =
            effects &&
            soundOf(engineOf(), { ...engineOf(), nodes: [effects] }, true);
          if (flames?.length)
            return [{ id, from, flames, ...(sound ? { sound } : {}) }];
          continue;
        }
        const all = Object.entries(modes).map(
          ([mode, engineID]) => [mode, engineOf(engineID)] as const,
        );
        const got = all.flatMap(([mode, e]) => {
          const flames = of(
            e,
            all.map(([, x]) => x),
          );
          return flames?.length ? [[mode, flames] as const] : [];
        });
        if (got.length) return [{ id, from, modes: Object.fromEntries(got) }];
      }
      return [];
    },
  );
}
