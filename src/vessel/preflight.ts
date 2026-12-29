/**
 * preflight.ts: what a design will die of in flight, said before it is launched: a part that the g of a stage breaks, a
 * battery that nothing fills, and no way home for the crew. Each in a few words with the part and what to do about it.
 * The builder shows them, and so do the commands that build and launch.
 */
import { dragOf } from "../sim/aero";
import { atmospheres, TELLUS, toOrbit } from "../sim/bodies";
import { gGives } from "../sim/tearing";
import { G0 } from "../config";
import { gLimit, partDef } from "./catalog";
import {
  attachedAt,
  built,
  compile,
  heldTo,
  unshielded,
  type Burn,
  type CEngine,
  type Compiled,
  type Craft,
} from "./craft";
import { fmtLast, shipPower } from "./power";

/** A battery nothing fills, on a probe that stays out, is warned of if it lasts less than this, h. */
const SHORT = 48;
/** Of what it takes to orbit from home: with less in space, it hardly gets out of the air, and needs no heat shield to come back. */
const TO_SPACE = 0.62;

/** A step of the climb flown here, s, and the most of them in one burn: an ion engine's lasts for days. */
const STEP = 0.25;
const MOST = 2000;
/** How long it is followed after the last burnout, s. */
const COAST = 5;

/** Where a climb breaks a part: in which stage, at what g, which part, and what was burning. */
interface Broken {
  k: number;
  g: number;
  takes: number;
  part: number;
  engines: readonly CEngine[];
}
/**
 * Straight up from the pad at full throttle, staged at once, with the air's drag and the engines' push in it: the first part held over
 * its g limit for as long as breaks it (GLoads, sim/tearing.ts). Null: it holds together.
 */
function climb(c: Compiled): Broken | null {
  const seats = c.parts.flatMap((p, i) => (partDef(p.def).crew ? [i] : []));
  const weakest = new Map<number, { part: number; takes: number }>();
  const weakIn = (k: number) => {
    let w = weakest.get(k);
    if (w) return w;
    w = { part: -1, takes: Infinity };
    const fitted = (i: number) => attachedAt(c, c.parts[i].seg, k);
    for (let i = 0; i < c.parts.length; i++) {
      const takes = gLimit(partDef(c.parts[i].def));
      if (takes < w.takes && fitted(i) && gGives(c, i, fitted, false, seats))
        w = { part: i, takes };
    }
    weakest.set(k, w);
    return w;
  };
  let h = 0;
  let v = 0;
  let held = 0; // as GLoads counts it
  let broken = null as Broken | null;
  let last = null as Burn | null;
  /** A step of s seconds with m kg and a push of thrust N in air rho. */
  const fly = (b: Burn, step: number, m: number, thrust: number) => {
    const { part, takes } = weakIn(b.k);
    const { cd, area, wave } = c;
    const drag =
      dragOf(TELLUS, h, Math.abs(v), cd[b.k] * area[b.k], wave[b.k]) * v;
    const felt = (thrust - drag) / m;
    v += (felt - G0) * step;
    if (h <= 0 && v < 0) v = 0; // (it stands on the pad until it is light enough)
    h = Math.max(0, h + v * step);
    // (braking counts as much as pushing: at burnout low down, the air stops a light ship hard)
    const g = Math.abs(felt) / G0;
    held = g < takes ? 0 : held + (g >= 1.5 * takes ? 3 : 1) * step;
    if (held > 1 && !broken)
      broken = { k: b.k, g, takes, part, engines: b.engines };
    if (broken && held > 0) broken.g = Math.max(broken.g, g);
  };
  /** Gone far enough: it broke in an earlier stage, or the g that broke it has passed. */
  const done = (b: Burn) => !!broken && (broken.k !== b.k || held <= 0);
  const onBurn = (b: Burn) => {
    last = b;
    const each = Math.max(STEP, b.dt / MOST);
    for (let t = 0; t < b.dt && !done(b); t += each) {
      const step = Math.min(each, b.dt - t);
      const m = b.m0 + ((b.m1 - b.m0) * (t + step / 2)) / b.dt;
      fly(b, step, m, b.thrust(atmospheres(TELLUS, h)));
    }
  };
  built(c, undefined, onBurn);
  // And on, once the last tank is dry.
  const end = last;
  for (let t = 0; end && t < COAST && !done(end); t += STEP)
    fly(end, STEP, end.m1, 0);
  return broken;
}

/**
 * The first stage that breaks a part by its g, and what would keep it whole. A thrust limit is named only if the climb
 * flown again with it holds: an engine goes no lower than its lowest throttle, a solid motor than what it can be made for.
 */
function tooMuchG(c: Compiled): string {
  const b = climb(c);
  if (!b) return "";
  // The strongest first, and the next kind if no limit on that one does.
  const kinds = new Map<string, CEngine>();
  for (const e of [...b.engines].sort((x, y) => y.thrustVac - x.thrustVac)) {
    const { def } = c.parts[e.part];
    if (!kinds.has(def)) kinds.set(def, e);
  }
  const eased = (def: string, engine: CEngine) => {
    for (let to = 95; to > 0; to -= 5) {
      if (to / 100 >= (engine.limit ?? 1)) continue;
      const again = climb({
        ...c,
        engines: c.engines.map((e) =>
          c.parts[e.part].def === def
            ? { ...e, limit: heldTo(e, Math.min(e.limit ?? 1, to / 100)) }
            : e,
        ),
      });
      if (!again || again.k > b.k)
        return `limit ${partDef(def).name.replace(/ \(.*\)$/, "")} to ${to}%`;
    }
    return "";
  };
  let fix = "";
  for (const [def, engine] of kinds) if ((fix = eased(def, engine))) break;
  return `Stage ${b.k} reaches ${b.g.toFixed(0)} g, ${partDef(c.parts[b.part].def).name} takes ${b.takes}: ${fix || "use a smaller engine or add mass"}`;
}

/** It comes down on wings or wheels: nothing to say of a way home. */
const rolls = (c: Craft) =>
  c.parts.some((p) => partDef(p.part).tire?.motor) ||
  (c.parts.some((p) => partDef(p.part).tire) &&
    c.parts.some((p) => (partDef(p.part).fin?.area ?? 0) >= 1));

/** No battery at all, or a probe that stays out on one that nothing fills. */
function noPower(craft: Craft): string {
  const ds = craft.parts.map((p) => partDef(p.part));
  const pw = shipPower(ds);
  if (!pw.use || pw.make) return "";
  if (!pw.store) return "No battery: add one";
  // (who comes home under a parachute or on wheels is back before it runs out)
  if (ds.some((d) => !!d.crew || d.kind === "chute") || rolls(craft)) return "";
  const h = pw.store / pw.use;
  return h < SHORT
    ? `Nothing charges the battery, it lasts ${fmtLast(h)}: add a solar panel`
    : "";
}

/** What would keep a capsule's crew from coming home. */
function noWayHome(craft: Craft, c: Compiled): string[] {
  const capsule = craft.parts
    .map((p) => partDef(p.part))
    .find((d) => d.kind === "pod" && d.crew && !d.crew.sit);
  if (!capsule || rolls(craft)) return [];
  const dv = built(c).reduce((a, p) => a + p.dv, 0);
  // (said as what coming home takes: a lander sent one way needs neither)
  return [
    dv > TO_SPACE * toOrbit(TELLUS) && unshielded(craft)
      ? `To come home: a heat shield under ${capsule.name}`
      : "",
    craft.parts.some((p) => partDef(p.part).chute)
      ? ""
      : `To come home: a parachute for ${capsule.name}`,
  ].filter(Boolean);
}

export function preflight(craft: Craft): string[] {
  if (!craft.parts.length) return [];
  const c = compile(craft);
  return [tooMuchG(c), noPower(craft), ...noWayHome(craft, c)].filter(Boolean);
}
