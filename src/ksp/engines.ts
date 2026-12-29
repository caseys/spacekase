/**
 * A KSP part's engine as one of ours: how hard it pushes, on what and how well, where its flames come out, how far it swings, and
 * the modes it changes between. What its flames look like is in flames.ts, what only a jet has in planes.ts.
 */
import { Matrix4, Vector3 } from "three";
import type { Curve } from "../vessel/curve.ts";
import { kids, num, nums, val, vals, type Node } from "./cfg.ts";
import { modesOf } from "./dialects.ts";
import { WATTS } from "./energy.ts";
import { flamesOf, unlike } from "./flames.ts";
import { kindOf, madeBy, ofStage } from "./fuelSets.ts";
import {
  AIR,
  airNeed,
  airOf,
  alternator,
  apart,
  flameOf,
  mixOf,
  wattsOf,
} from "./planes.ts";
import { rotorsOf } from "./rotors.ts";
import { soundOf } from "./sounds.ts";
import { unitKg } from "./works.ts";

export const ENGINE = /^ModuleEngines(FX)?$/;
const round = (v: number, d = 4) => {
  const r = Number(v.toFixed(d));
  return r === 0 ? 0 : r;
};

interface Piece {
  o: { name: string };
  world: Matrix4;
  hidden: boolean;
  path: string;
}
/** What it needs of the part it is on. */
interface Of {
  part: Node;
  /** The part's name in KSP. */ name: string;
  modules: Node[];
  named: (kind: string) => Node[];
  /** What the chosen version changes in a module. */ changed: ReadonlyMap<
    Node,
    Node[]
  >;
  /** A module's number, as the chosen version has it. */ setNum: (
    m: Node,
    key: string,
    otherwise: number,
  ) => number;
  every: (f: (o: Piece) => void) => void;
  /** KSP's axes to ours, as the model was turned. */ turn: Matrix4;
  /** The model's points, turned to ours. */ pts: Vector3[];
  /** How high the part is. */ h: number;
  /** How many times bigger than in KSP the part is made (fit.ts). */ fit: number;
  src: {
    densities?: Map<string, number>;
    flames?: ReadonlyMap<string, Node>;
  };
  curveOf: (c: Node | undefined, most?: number) => Curve | undefined;
  /** The charge a module's block uses or makes a second. */ ec: (
    m: Node | undefined,
    block: string,
  ) => number;
  /** Makes the part this kind, unless it is more of another. */ be: (
    kind: string,
  ) => void;
  note: (s: string) => void;
  say: (s: string | undefined) => string | undefined;
}

/** Where its flames come out, and how wide. open: it is a propeller in the open. */
function nozzlesOf(
  thrust: string,
  breathes: boolean,
  open: boolean,
  p: Record<string, any>,
  { every, turn, pts, h, note }: Of,
) {
  const nozzles: any[] = [];
  every((o) => {
    if (o.o.name !== thrust || o.hidden) return;
    const at = new Vector3().setFromMatrixPosition(o.world).applyMatrix4(turn);
    // The bell's mouth: what is widest round the thrust line, at the very bottom of it.
    const near = pts
      .map((q) => ({ y: q.y, r: Math.hypot(q.x - at.x, q.z - at.z) }))
      .filter((q) => q.r < Math.max(p.rTop, p.rBot));
    const low = near.reduce((y, q) => Math.min(y, q.y), Infinity);
    const r =
      near.reduce(
        (a, q) =>
          q.y < low + h * (breathes ? 0.35 : 0.04) // a jet's cone may stick out of its mouth
            ? Math.max(a, q.r)
            : a,
        0,
      ) || p.rBot * 0.5;
    nozzles.push({
      x: round(at.x),
      z: round(at.z),
      r: round(r),
      len: round(Math.min(h * 0.9, r * 2.5)),
    });
  });
  apart(nozzles, h);
  if (!nozzles.length) {
    note(
      `Its thrust point "${thrust}" wasn't found: one in the middle instead`,
    );
    nozzles.push({
      x: 0,
      z: 0,
      r: round(p.rBot * 0.5),
      len: round(h * 0.5),
    });
  }
  if (breathes && open) nozzles.length = 0;
  return nozzles;
}

/**
 * Sets the engine, its modes and what it turns on the part file p, which has its size by now. m: the first engine module.
 * Returns the modules it read, and each Isp of KSP's with ours where they differ.
 */
export function engineOf(m: Node, p: Record<string, any>, of: Of) {
  const { part, modules, named, changed, setNum, every, turn } = of;
  const { src, curveOf, ec, be, note, say } = of;
  const isps: [number, number][] = [];
  const turning = rotorsOf(modules, every, of.name);
  const engines = modules.filter((q) => ENGINE.test(val(q, "name") ?? ""));
  // Several modes: KSP's MultiModeEngine says which two engine modules are the two (primary, the one it starts in, first). Without it, all run at once.
  const multi = named("MultiModeEngine")[0];
  const found = modesOf(multi, engines, say);
  if (multi && found.length < 2)
    note("Its second engine mode wasn't found: only the first is here");
  const list = found.length > 1 ? found.map((x) => x.q) : [m];
  const reach = (g: Node) =>
    Math.max(
      ...["gimbalRange", "gimbalRangeXP", "gimbalRangeYP"].map((k) =>
        num(g, k, 0),
      ),
    );
  const turnBy = Math.max(0, ...named("ModuleGimbal").map(reach));
  // KSP's nozzle closes this share of what is missing each second: that fast it starts on a swing from the middle to the side.
  const swings = named("ModuleGimbal").reduce(
    (most, g) =>
      /true/i.test(val(g, "useGimbalResponseSpeed") ?? "")
        ? Math.max(most, num(g, "gimbalResponseSpeed", 0) * reach(g))
        : most,
    0,
  );
  const made = madeBy(modules);
  /** One engine module as one of ours. */
  const run = (q: Node) => {
    const curve = kids(
      [...(changed.get(q) ?? [])]
        .reverse()
        .find((d) => kids(d, "atmosphereCurve").length) ?? q,
      "atmosphereCurve",
    )[0];
    const isp = vals(curve, "key").map(nums);
    const props = kids(q, "PROPELLANT").map(
      (x) => [val(x, "name") ?? "", num(x, "ratio", 1)] as const,
    );
    const names = props.map(([n]) => n).filter((n) => !made.has(n));
    // Air from an intake has oxygen in it; some packs also take in any air at all.
    const breathes =
      names.find((n) => AIR.test(n)) ??
      (turning.open
        ? "IntakeAtm" // a propeller needs air, whatever its file says
        : undefined);
    const solid = names.includes("SolidFuel");
    const thrust = val(q, "thrustVectorTransformName") ?? "thrustTransform";
    const nozzles = nozzlesOf(thrust, !!breathes, turning.open, p, of);
    const heavy = ([n, ratio]: (typeof props)[number]) =>
      ratio * (unitKg(n, src.densities) ?? 0);
    const burns = kindOf(
      [...props]
        .sort((a, b) => heavy(b) - heavy(a))
        .map(([n]) => n)
        .filter((n) => !made.has(n)),
    )?.fuel;
    if (burns && !ofStage(burns) && !["mono", "xenon"].includes(burns))
      note(
        `It burns ${burns.replace(/-/g, " ")}: a propellant of this pack, kept as a store of the whole ship`,
      );
    const atm = isp.length > 2 ? curveOf(curve) : undefined;
    const fire = flamesOf(
      q,
      engines,
      modules,
      src.flames,
      (on) => {
        const all: Matrix4[] = [];
        every((o) => {
          if (o.o.name === on && !o.hidden)
            all.push(new Matrix4().multiplyMatrices(turn, o.world));
        });
        return all;
      },
      of.fit, // (its flame is as much bigger as the part is, or it would leave a nozzle wider than itself)
    );
    const grain =
      /true/i.test(val(q, "useThrustCurve") ?? "") || solid
        ? curveOf(kids(q, "thrustCurve")[0], 10)
        : undefined;
    const thrustVac = round(setNum(q, "maxThrust", 1) * 1000, 0);
    let ispVac = isp.find((k) => k[0] === 0)?.[1] ?? 300;
    // Electric power: KSP burns charge in the engine's own propellant mix, so how much follows from the thrust, the Isp, and the mix by weight.
    const mix = mixOf(q, src.densities);
    const watts = wattsOf(q, thrustVac, ispVac, mix.weight, WATTS);
    if (watts === undefined)
      note(
        "How much electricity it uses couldn't be worked out: it uses none here",
      );
    const { lean } = mix;
    if (lean > 1) {
      for (const k of isp) isps.push([k[1], round(k[1] * lean, 0)]);
      ispVac = round(ispVac * lean, 0);
      for (const k of atm ?? [])
        for (let i = 1; i < k.length; i++) k[i] *= lean;
    }
    const air = breathes && {
      ...airOf(q, breathes, names, curveOf),
      ...(turning.open ? {} : airNeed(thrustVac, ispVac, mix.air)), // (a propeller asks only for an open intake, as ours)
    };
    const throttles = !solid && !/true/i.test(val(q, "throttleLocked") ?? "");
    // The least it runs at, as the share of its full thrust. One that runs only flat out has no throttle.
    const least =
      thrustVac > 0 ? (num(q, "minThrust", 0) * 1000) / thrustVac : 0;
    // How often it lights: the engine block's own count (RealFuels), or an igniter module's beside it. Under 1: any number.
    const lights = Math.floor(
      num(
        q,
        "ignitions",
        num(named("ModuleEngineIgnitor")[0], "ignitionsAvailable", 0),
      ),
    );
    // KSP closes this share of what is missing each second (planes.ts): half way there after as long as this.
    const quick = num(q, "engineAccelerationSpeed", 0);
    const slow =
      !air && /true/i.test(val(q, "useEngineResponseTime") ?? "") && quick > 0;
    return {
      solid,
      spec: {
        thrustVac,
        ispVac,
        ispSL: Math.max(
          1,
          (isp.find((k) => k[0] === 1)?.[1] ??
            (isp.length === 1 ? isp[0][1] : 100)) * lean,
        ),
        throttleable: throttles && least < 1,
        ...(throttles && least > 0.005 && least < 1
          ? { throttleMin: round(least, 2) }
          : {}),
        ...(lights >= 1 ? { starts: Math.min(lights, 1e4) } : {}),
        ...(slow
          ? { spool: round(Math.max(0.2, Math.min(20, 1.4 / quick)), 1) }
          : {}),
        gimbal: turnBy,
        ...(swings > 0
          ? { gimbalSpeed: round(Math.max(1, Math.min(1000, swings)), 1) }
          : {}),
        // Its flame harms nothing, or reaches as far as its file says (fit.ts brings that to our size); a jet's top speed.
        ...(/false/i.test(val(q, "exhaustDamage") ?? "")
          ? { flame: 0 }
          : num(q, "exhaustDamageMaxRange", 0) > 0
            ? {
                flame: round(
                  Math.min(200, num(q, "exhaustDamageMaxRange", 0)),
                  1,
                ),
              }
            : {}),
        ...(air && num(q, "machLimit", 0) > 0
          ? {
              maxMach: round(
                Math.max(0.5, Math.min(25, num(q, "machLimit", 0))),
                2,
              ),
            }
          : {}),
        ...(burns ? { fuel: burns } : {}),
        exhaust: flameOf(
          solid,
          !!breathes,
          !!watts || names.some((n) => /hydrogen/i.test(n)),
          part,
        ),
        ...fire,
        sound: soundOf(q, part, engines.length === 1),
        nozzles,
        ...(watts || (air && air.fuel === false) ? { watts: watts ?? 0 } : {}),
        ...alternator(modules, ec, WATTS),
        ...(air ? { air } : {}),
        ...(atm ? { isp: atm } : {}),
        ...(grain ? { burn: grain } : {}),
      } as Record<string, any>,
    };
  };
  const have = list.map((q) => ({ x: run(q), q }));
  be(have[0].x.solid ? "solid" : "engine");
  const first = have[0].x.spec;
  p.engine = first;
  if (turning.rotors.length) p.rotors = turning.rotors;
  if (have.length > 1) {
    const ids = new Set<string>();
    p.engine.modes = have.map(({ x, q }, i) => {
      let id =
        (val(q, "engineID") ?? "").replace(/[^\w-]+/g, "-").slice(0, 30) ||
        `mode${i + 1}`;
      while (ids.has(id)) id += i;
      ids.add(id);
      const out: Record<string, any> = {
        id,
        name: found[i].name
          .replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`)
          .slice(0, 40),
      };
      if (i) Object.assign(out, unlike(x.spec, first));
      if (i && first.watts && !x.spec.watts) out.watts = 0;
      if (i && first.air && !x.spec.air) out.air = false;
      return out;
    });
  }
  return { read: list, isps };
}
