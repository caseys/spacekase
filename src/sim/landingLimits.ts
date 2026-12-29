import { crashOf, footOf, isProbe, type PartDef } from "../vessel/catalog";
import { asBlow, difficulty, lands, takes } from "./difficulty";
import { numberOr } from "./values";
import {
  MAX_TILT,
  MAX_TILT_LEGS,
  ONE_BLOW,
  SAFE_SPEED,
  SAFE_SPEED_LEGS,
  SAFE_SPEED_TOUGH,
  SAFE_SPLASH,
  SAFE_TIRE,
} from "./limits";

/**
 * Times the speed of a blow that a ship takes with a pilot at the controls who adds `edge` (crew/skill.ts pilotEdge): that
 * share more, in the measure the level judges blows by. That is the speed where it helps, else the load, which goes by the
 * speed squared.
 */
const piloted = (edge = 0) =>
  difficulty().helps ? 1 + edge : Math.sqrt(1 + edge);
/** A speed that something takes, with that pilot at the controls. */
export const withPilot = (speed: number, edge = 0) =>
  Math.round(speed * piloted(edge) * 10) / 10;

/**
 * N that a wheel with its leg is rated for, for each kg of it. Fitted: with it the game's main gear bears 146 to 508 kN on each
 * m² its tyres stand on, and two aircraft tyres in a manufacturer's data book about 140 and 440.
 */
const RATED = 550;
/** Times its rated load, a tyre is pressed flat to its rim (the bottoming load in the same data book). */
const BOTTOMS = 2.7;
/**
 * kg let down at MOON_SINK m/s for each kg of landing leg: Apollo's lunar module, 16,000 lb on four legs of 486.5 lb in all,
 * designed for 10 ft/s (NASA TN D-6850).
 */
const MOON_LOAD = 33;
const MOON_SINK = 3.05;
/** Of the most a strut could take up over its travel, pushing as hard all the way: what a real one does. */
const STRUT = 0.8;
/** Of what a strut takes up, what the rubber at the end of its travel does besides. */
const RUBBER = 0.1;
/** m/s: no wheel or leg takes coming down faster, however little it bears (but for gearLeast). */
const GEAR_MOST = 10;
/** kg: a mod's wheel or leg that weighs less, or nothing, holds as one that weighs this. */
const GEAR_LEAST = 25;
/** (m/s)² of coming down that a strut has taken out when its travel is used up, over the square of what it takes. */
const SPENT = 1 / STRUT + RUBBER;
/** Times the speed at which a landing leg's own damage starts, the speed at which it folds. */
const FOLDS_AT = 1.6;
/** Times the speed at which it folds, past which a leg is hurt even with travel left. */
const CERTAIN = 1.05;
/** J that a strut takes up for each N on it, going in all the way. */
const swallows = (d: PartDef) =>
  2 * STRUT * (d.tire ? d.tire.travel : footOf(d).travel);
/**
 * N that a wheel or a landing leg takes, from what it is, before the difficulty has its say: a wheel until its tyre is pressed
 * flat, a leg what the lunar module's would by its weight.
 */
const gearHolds = (d: PartDef) => {
  const kg = Math.max(GEAR_LEAST, d.mass);
  return d.tire
    ? BOTTOMS * RATED * kg
    : (MOON_LOAD * kg * MOON_SINK ** 2) / swallows(d);
};
/** N that a leg takes in this world, bearing it for as long as it likes. */
const legHolds = (d: PartDef) => difficulty().gear * gearHolds(d);
/** m/s of a bump from below that a wheel without a motor takes, rolling over rough ground. */
const bumpTakes = (strength?: number) =>
  strength !== undefined ? lands(strength) : difficulty().bump;
/** m/s of the ship's coming down that a wheel or a leg takes whatever is on it, where the difficulty helps (else 0). by: piloted. */
const gearLeast = (d: PartDef, by = 1) =>
  !difficulty().helps
    ? 0
    : by *
      (!d.tire
        ? lands(crashOf(d))
        : d.tire.motor
          ? lands(d.tire.strength ?? SAFE_TIRE)
          : bumpTakes(d.tire.strength));
/**
 * The same before any harm: a landing leg no less than its level's (difficulty.ts, legs). That is what it stands, not what
 * its strut pushes with, which a harder push would only throw back.
 */
const unhurt = (d: PartDef, by = 1) =>
  Math.max(d.kind === "leg" ? by * difficulty().legs : 0, gearLeast(d, by));
/** m/s of coming onto the ground that a wheel or a leg takes with `mass` kg on it: mass · v² is what its strut has to take up. */
const loadTakes = (d: PartDef, mass: number, by = 1) =>
  by *
  Math.min(
    GEAR_MOST,
    Math.sqrt(
      (difficulty().gear * gearHolds(d) * swallows(d)) / Math.max(1e-9, mass),
    ),
  );
/**
 * m/s of the ship's coming down that a wheel or a leg takes with `mass` kg on it. nears: what that is of the ship, where its
 * strut takes so much (left out: the same). edge: what the pilot at the controls adds.
 */
export const gearTakes = (
  d: PartDef,
  mass: number,
  nears = (speed: number) => speed,
  edge = 0,
) => {
  const by = piloted(edge);
  return Math.max(unhurt(d, by), nears(loadTakes(d, mass, by)));
};
/**
 * N that the strut of a wheel or a leg pushes with at the most, stopping `mass` kg: what takes its load or its least
 * (gearLeast) out of them over its travel. More goes into its travel, not into the ship, until that is used up.
 */
export const strutMost = (d: PartDef, mass: number, edge = 0) => {
  const by = piloted(edge);
  const takes = Math.max(gearLeast(d, by), loadTakes(d, mass, by));
  return (mass * takes ** 2) / swallows(d);
};
const ROUNDS = 200;
/**
 * kg that each wheel or leg has to stop where these come down together, so that the ship's mass is counted once: the pushes that
 * stop them all at the same moment, none of them pulling. down: m/s that each comes down at; moves: m/s that a push of 1 N·s on the
 * second gives the first. (Four legs under a ship's middle: a quarter of it each.)
 */
export function eachStops(
  down: readonly number[],
  moves: (i: number, by: number) => number,
): number[] {
  const n = down.length;
  const by = down.map((_, i) => down.map((_, j) => moves(i, j)));
  let push = down.map(() => 0);
  for (let k = 0; k < (n > 1 ? ROUNDS : 1); k++)
    push = push.map((p, i) => {
      const left = by[i].reduce((v, m, j) => v - m * push[j], down[i]);
      return Math.max(0, p + left / (n * by[i][i]));
    });
  return push.map((p, i) => p / down[i]);
}
/**
 * m/s of coming down that a ship takes on these wheels or legs: what the weakest does. mass: kg that each has to stop; g: m/s²
 * that pulls it down while its struts go in (0: its wings still bear it), which a heavy ship on weak legs feels.
 */
export const shipTakes = (
  gear: readonly { d: PartDef; mass: number }[],
  g = 0,
  edge = 0,
) =>
  Math.floor(
    10 *
      Math.min(
        ...gear.map(({ d, mass }) =>
          gearTakes(
            d,
            mass,
            (v) => {
              const pulls = (g * swallows(d)) / STRUT;
              return Math.min(
                v,
                Math.sqrt(Math.max(0, (v * v) / STRUT - pulls)),
              );
            },
            edge,
          ),
        ),
      ),
  ) / 10;

/** m: the wheel that `rough` (difficulty.ts) is said for, a light plane's. */
const LIGHT = 0.2;
/**
 * m/s: faster than this over rough ground, a wheel without a motor bursts its tyre. A bump pushes a wheel up at the speed it
 * rolls times √(2h / r), for a bump h high under a wheel of radius r: so the bigger the wheel, the faster it may go.
 */
export function rollsTo(radius: number, strength?: number) {
  const { rough } = difficulty();
  return rough
    ? Math.floor((bumpTakes(strength) / rough) * Math.sqrt(radius / LIGHT))
    : Infinity;
}

/**
 * How hard it may land on rock, m/s (own: without a world's softness), and how far over, degrees. podSpeed: a survival pod
 * takes this and any tilt. bare: what the part that touches takes by itself (bellyTakes); onLegs: what its legs do; home: what a capsule on its own does;
 * skin: what that part takes of any other blow, which the worse steps go by (own).
 */
export const landingLimits = (
  body: number,
  legs: boolean,
  tough: boolean,
  podSpeed: number | null,
  bare = SAFE_SPEED,
  onLegs = SAFE_SPEED_LEGS,
  home = SAFE_SPEED_TOUGH,
  skin = bare,
) => {
  const real = podSpeed ?? Math.max(bare, legs ? onLegs : 0, tough ? home : 0);
  const tilt =
    podSpeed !== null || tough ? 180 : legs ? MAX_TILT_LEGS : MAX_TILT;
  return {
    speed: numberOr("landingSpeed", lands(real), "rock"),
    own: numberOr("landingSpeed", takes(Math.max(real, skin)), "rock"),
    tilt: numberOr("landingTilt", tilt, "rock"),
  };
};

/**
 * How hard it may come down on water, m/s before the difficulty has its say: what it takes on rock and a little more, a
 * capsule on its own 1 and any other ship 3. own: past that, water is as hard as rock. bare: what the part at its tail takes
 * by itself; home: what a capsule on its own does (0: it is none).
 */
export const splashLimits = (bare: number, home: number) => {
  const own = Math.max(bare, home);
  return { own, safe: own + (home ? 1 : SAFE_SPLASH - SAFE_SPEED) };
};

/**
 * The same as asBlow for a wheel or a leg: the steps of knock.ts fall at times the load it takes, which goes by the speed
 * squared (where the difficulty helps, at times the speed).
 */
export const byLoad = (speed: number, safe: number) =>
  speed <= safe
    ? safe
    : difficulty().helps
      ? asBlow(speed, safe, safe)
      : (safe * safe) / speed;
/** What the strut of a wheel or a leg has to do where it stands. */
export interface Strut {
  /** What it has to stop there; what others that come down with it bear left out. */
  kg: number;
  /** kg that its strut pushes for (contact.ts): kg, or more where the foot alone moves more of the ship. */
  pushes: number;
  /** m/s that it met the ground at. */
  came: number;
  /** m/s that it has not taken out of those kg with its travel used up: pushing as hard as it does, it would still move so fast (0: it gives). */
  past: number;
  /** Of a leg: kg and pushes as all of the ship's good legs come down together. What it folds at goes by these, not by which others happen to be down with it. */
  flat?: { kg: number; pushes: number };
}
/** (m/s)², for each kg it stops, that goes into the metal of a wheel or a leg as it bends, up to where it gives way. */
const bent = (safe: number) => {
  const { helps, steps } = difficulty();
  return ((helps ? steps.bends ** 2 : steps.bends) - 1) * safe * safe;
};
/**
 * The safe speed to judge a landing leg's blow by, so that it is damaged past `safe` and folds past `fold`, evenly between;
 * past that it comes off no later than anything else does that takes `safe` (asBlow).
 */
const legAs = (speed: number, safe: number, fold: number) => {
  if (speed <= safe) return safe;
  const { bends } = difficulty().steps;
  const as = speed / (1 + ((speed - safe) / (fold - safe)) * (bends - 1));
  return speed > fold ? Math.min(as, asBlow(speed, safe, safe)) : as;
};
/** How hard a blow is, and what it is judged by (against). */
interface Blown {
  speed: number;
  safe: number;
  as: number;
}
/**
 * What is asked of a wheel or a leg past what its strut takes up: what is left with its travel used up, and of a leg what its
 * foot meets sideways. speed, safe, as: as against() has them; own: m/s that its bending takes out if it then gives way; bends:
 * J that goes on to its mount, of a landing leg only what is past its fold, FOLDS_AT times the speed its own damage starts at.
 * into:
 * m/s that it moves into the ground; came: the ship; side: that counts beside; leans: too far over to stroke, it takes no
 * more than `most`. Its load and its least (gearLeast) each say, and the ship's hull, as it would take this with its gear up
 * (bare): the kindest counts.
 */
function onGear(
  d: PartDef,
  { kg, pushes, past, flat }: Strut,
  into: number,
  came: number,
  by = 1,
  bare: Blown | null = null,
  side = 0,
  leans = false,
  most = (safe: number) => safe,
) {
  const safe = most(loadTakes(d, kg, by));
  const beside = Math.min(
    leans ? Infinity : side * side,
    into * into + side * side - safe * safe,
  );
  const past2 = past * past + Math.max(0, beside);
  const over = past2 - RUBBER * safe * safe;
  const speed = Math.sqrt(safe * safe + Math.max(0, over));
  const least = unhurt(d, by);
  const takes = least ? most(least) : 0;
  const leg = d.kind === "leg";
  // m/s: a leg's damage starts past this, at the soonest.
  const its = (leg && flat) || { kg, pushes };
  const from = Math.max(takes, most(loadTakes(d, its.kg, by)));
  // m/s that its own starts at, about: its travel is used up so much later as its strut pushes for more than its share of
  // the ship. It folds at FOLDS_AT times this: by the ship and the leg, not by the blow.
  const strut = Math.max(gearLeast(d, by), loadTakes(d, its.pushes, by));
  const starts = Math.max(from, most(Math.sqrt(its.pushes / its.kg) * strut));
  const fold = FOLDS_AT * starts;
  // (m/s)²: what a leg takes up past its travel, up to its fold: its mount feels nothing of that.
  const holds = leg ? (FOLDS_AT ** 2 - 1 / STRUT) * starts ** 2 : bent(safe);
  const own = into - Math.sqrt(Math.max(0, into * into - bent(safe)));
  // (the mount feels no more than the bending of it: the rest the hull meets itself)
  const beyond = leg ? past2 - holds : over;
  const bends = (kg * Math.max(0, Math.min(bent(safe), beyond))) / 2;
  // (of a leg within its travel: it gives, and nothing is hurt)
  const load = { speed: leg ? safe : speed, safe, own, bends, as: safe };
  const says = [load];
  const all = Math.hypot(came, side);
  if (leg) {
    // Its travel used up says only that it is hurt. How badly goes by the speed it was met at: what a strut takes up on
    // its way grows with that speed, so what is left over does not, and a harder blow would fold it less.
    // (stroked well past its fold it is hurt whatever: a ship light on its legs uses their travel up by a hair, or not)
    if (
      past * past > RUBBER * safe * safe ||
      (into < came / 2 && all > CERTAIN * fold)
    ) {
      const as = legAs(all, from, fold);
      says[0] = { ...load, speed: all, safe: from, as };
      // (leaning too far to stroke, its load still has its say: the floor does it no worse)
      if (leans) says.push({ ...load, speed, safe, as: byLoad(speed, safe) });
      // (sideways alone, while it still strokes, goes by what is beside)
    } else if (over > 0) {
      // (what it takes of the speed it was met at has its say too: the kinder of the two)
      says[0] = { ...load, speed, safe, as: byLoad(speed, safe) };
      says.push({
        ...load,
        speed: all,
        safe: from,
        as: legAs(all, from, fold),
      });
    }
  } else {
    load.as = byLoad(speed, safe);
    if (takes)
      says.push({
        ...load,
        speed: all,
        safe: takes,
        as: byLoad(all, takes),
      });
  }
  if (bare) {
    const { speed, safe } = bare;
    // (the hull's figure too: whichever of the two is kinder to the leg)
    const as = leg
      ? Math.max(bare.as, legAs(speed, safe, FOLDS_AT * safe))
      : bare.as;
    says.push({ ...load, speed, safe, as });
  }
  return says.reduce((a, b) => (b.speed / b.as < a.speed / a.as ? b : a));
}

/**
 * m/s of coming down on the ground that a part takes, before the difficulty has its say (lands): a hull less than of any other
 * blow, but not what is made to come down (a capsule, its shield, a small probe under its parachute).
 */
export const bellyTakes = (d?: PartDef) =>
  !d
    ? SAFE_SPEED * difficulty().belly
    : crashOf(d) *
      (d.tough || isProbe(d) || ["shield", "leg"].includes(d.kind)
        ? 1
        : d.kind === "engine"
          ? difficulty().bell
          : difficulty().belly);

/**
 * m/s that a point of a ship is to take, on part d. Being thrown over strikes nothing harder than coming down did (down; ago: s
 * since), or than the ship falls at (falls); where it may come down softly, only coming down counts. met: how fast that point
 * came. legs: its landing legs are down: they have taken the coming down once that blow is over, and if it falls over then, what
 * strikes is no underside (bellyTakes), but takes as much as of any other blow.
 */
export const comesAt = (
  met: number,
  down: number,
  ago: number,
  falls: number,
  legs: boolean,
  d?: PartDef,
) => {
  const { soft, belly } = difficulty();
  const as = !legs ? 1 : d ? bellyTakes(d) / crashOf(d) : belly;
  const thrown = soft ? 0 : falls * as;
  return Math.min(met, Math.max(legs && ago > ONE_BLOW ? 0 : down, thrown));
};

/** What the ground asks of a ship before it says how hard a point of it hit. */
export interface Comer {
  /** Its legs are down, and all there. */
  legs: boolean;
  tough: boolean;
  /** m/s such a capsule takes (Compiled.home). */
  home: number;
  /** A survival pod: what it takes. */
  pod: number | null;
  /** The part it would come down on without legs (-1: that is gone). */
  tail: number;
  /** N that each of its legs bears when it stands on them all. */
  each: number;
  /** Legs whose damper is spent. */
  flat: ReadonlySet<number>;
  /** What a pilot at the controls adds (crew/skill.ts pilotEdge): harder blows and a further lean are taken (left out: 0). */
  edge?: number;
  part: (part: number) => PartDef;
}
/**
 * A point of a ship comes against the ground: how hard a blow that is, and how hard a one it takes, m/s. into, along: how
 * fast it goes into the ground and along it; tilt: deg of the nose from the ground's normal; level: the ground is. as: the
 * safe speed to judge it by (asBlow); own: what goes with a thing that gives way. strut: that of a wheel or a leg; came: m/s
 * that the ship itself came down at, where the point may have come faster.
 */
export function against(
  s: Comer,
  body: number,
  point: { leg: boolean; part: number; wheel?: unknown },
  into: number,
  along: number,
  tilt: number,
  level: boolean,
  strut: Strut | null,
  came: number,
): {
  speed: number;
  safe: number;
  as: number;
  own: number;
  legs: boolean;
  /** It was a wheel or a good leg, which take a load. */
  gear?: true;
  /** J that went into bending it, if it is bent. */
  bends?: number;
} {
  const { edge = 0 } = s;
  const by = piloted(edge);
  // A wheel rolls, whatever the speed over the ground: only a drop hurts it.
  if (point.wheel && strut)
    return {
      ...onGear(s.part(point.part), strut, into, came, by),
      legs: false,
      gear: true,
    };
  const legs = point.leg ? !s.flat.has(point.part) : s.legs;
  const d = point.part >= 0 ? s.part(point.part) : undefined;
  const { belly } = difficulty();
  const crash = bellyTakes(d);
  // (a leg's own figure is for the leg that is down and good; its spent or folded one is as the hull)
  const bare = point.leg ? Math.min(crash, bellyTakes()) : crash;
  // (what its skin takes: as much as of any other blow)
  const skin = d && !point.leg ? crashOf(d) : SAFE_SPEED;
  const limit = landingLimits(
    body,
    legs,
    s.tough,
    s.pod,
    bare,
    // (legs that are down spare the rest of it only what they take themselves)
    point.leg ? crash : SAFE_SPEED_LEGS * belly,
    s.home,
    skin,
  );
  const good = point.leg && legs && d?.kind === "leg";
  if (good && strut && s.pod === null) {
    // (leaning too far, it is no better than the hull)
    const leans = tilt > limit.tilt * (1 + edge);
    const most = (holds: number) => {
      const safe = numberOr("landingSpeed", holds / by, "rock") * by;
      return leans ? Math.min(safe, withPilot(lands(bare), edge)) : safe;
    };
    // Come down leaning, it is all on one leg for a moment, more than that is made for: no harm at a speed that would do its
    // hull none. (One too weak to stand on gives way all the same.)
    const hull =
      legHolds(d) < s.each
        ? null
        : against(
            { ...s, legs: false },
            body,
            { leg: false, part: s.tail },
            came,
            along,
            tilt,
            level,
            null,
            came,
          );
    return {
      // (with a pilot it meets the ground less sideways)
      ...onGear(
        d,
        strut,
        into,
        came,
        by,
        hull,
        along / 2 / (1 + edge),
        leans,
        most,
      ),
      legs,
      gear: true,
    };
  }
  // What it stands on takes more than its side does: that far over, it counts as bare.
  const over = tilt > limit.tilt * (1 + edge);
  const hard = over ? Math.min(limit.speed, lands(bare)) : limit.speed;
  const worst = over ? Math.min(limit.own, takes(skin)) : limit.own;
  // Sliding along the ground is easier on it than running into it: on its belly over level ground most of all.
  const lies = level ? Math.max(0, Math.min(1, (tilt - 35) / 40)) : 0;
  const slides = along * Math.min(1, hard / lands(skin));
  const speed = Math.hypot(into, slides / (2 + 22 * lies));
  const safe = withPilot(hard, edge);
  const own = withPilot(worst, edge);
  return { speed, safe, own, as: asBlow(speed, safe, own), legs };
}
