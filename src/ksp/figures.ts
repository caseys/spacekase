/**
 * The figures a KSP part's own block gives it, besides its size and its weight: what it stands (heat, g, a blow), where its
 * weight and the air's push sit on it, who has to be aboard, what its computer can hold, a decoupler's shove and which end it
 * lets go of, what goes through it, how it floats and sleeps, and what it costs.
 */
import { Vector3, type Matrix4 } from "three";
import { SAFE_SPEED, SAFE_TIRE, crashOf } from "../sim/limits.ts";
import { num, nums, val, type Node } from "./cfg.ts";
import { keyOf } from "./moves.ts";
import { selfFed } from "./planes.ts";

/**
 * Credits for one of KSP's funds. Ours: over 1,347 parts of 18 packs, the middle part costs 1.41 funds there for each credit
 * our own rule asks for it (2026-12-26).
 */
const FUNDS = 0.7;
const round = (v: number, d: number) => Number(v.toFixed(d)) || 0;
/** Kept out of KSP's parts list and its tech tree, for the ships that still have it. (Out of the list alone isn't retired: many mods list their parts under a tab of their own.) */
/** Bands for how hard a part goes off: under LESS_UNDER it is LESS of ours, over MORE_OVER it grows by MORE for each tenfold, to 3 at most. */
const LESS_UNDER = 0.3;
const LESS = 0.3;
const MORE_OVER = 2;
const MORE = 0.7;

export const retired = (part: Node) =>
  /^none$/i.test(val(part, "category") ?? "") &&
  /^true$/i.test(val(part, "TechHidden") ?? "");
/**
 * How far open a parachute stands half open, as a share of all the way: by the drag it gives each, and what it multiplies the
 * drag of each pose by. The multipliers have no say in how big it is: they are for the size of KSP's own drawing of the canopy.
 */
export function reefed(chute: Node, modules: Node[]): number {
  const times = (pose: string) =>
    modules
      .filter(
        (m) =>
          val(m, "name") === "ModuleDragModifier" &&
          val(m, "dragCubeName")?.toUpperCase() === pose,
      )
      .map((m) => num(m, "dragModifier", 1))
      .find((x) => x > 0) ?? 1;
  return (
    (num(chute, "semiDeployedDrag", 0) * times("SEMIDEPLOYED")) /
    (num(chute, "fullyDeployedDrag", 500) * times("DEPLOYED"))
  );
}

/**
 * Sets them on the part file p, which has its kind, size, seats and wheels by now. turn: KSP's axes to ours, as the model was
 * turned. command: its ModuleCommand. crew: its seats.
 */
export function figures(
  part: Node,
  p: Record<string, any>,
  of: {
    turn: Matrix4;
    command?: Node;
    crew: number;
    modules: Node[];
  },
) {
  if (retired(part)) p.hidden = true;
  const hot = num(part, "skinMaxTemp", num(part, "maxTemp", 0));
  if (hot) p.maxTemp = Math.min(hot, 10_000); // (partFile.ts takes no more)
  const gees = num(part, "gTolerance", 0);
  if (gees > 0) p.maxG = Math.min(gees, 1000); // (partFile.ts takes no more)
  if (p.kind === "shield") p.maxTemp = Math.min(p.maxTemp ?? 1300, 1600);
  // KSP's blows run from about 6 m/s for a tank to 80 for a wheel, ours from 5 to some 15: theirs comes down along a curve
  // that keeps the order. Where that is no more than a part of its kind takes here anyway, the kind's own stands (crashOf).
  const blow = num(part, "crashTolerance", 0);
  const takes = blow > 0 ? round(Math.min(500, 5 * (blow / 6) ** 0.4), 1) : 0;
  if (takes > crashOf({ kind: p.kind, tough: p.tough })) p.crash = takes;
  if (p.tire && takes > SAFE_TIRE) p.tire.strength = takes;
  // What its wheel takes, where it says that by itself: from tens to many thousands there, so along a curve too, on which its
  // rover wheels take what ours of their size do (9 to 12 m/s). No tyre takes more than 20.
  const knock = num(
    of.modules.find((m) => val(m, "name") === "ModuleWheelDamage"),
    "impactTolerance",
    0,
  );
  if (p.tire && knock > 0)
    p.tire.strength = round(
      Math.max(SAFE_SPEED, Math.min(20, 3.1 * knock ** 0.2)),
      1,
    );
  selfFed(p);
  // Where its weight sits, off its middle, and where the air pushes on a capsule's or a shield's blunt end: in its own axes, turned to ours.
  const most = Math.max(p.h, p.rTop, p.rBot, ...(p.box ?? []));
  const here = (key: string, point: boolean) => {
    const [x, y, z] = nums(val(part, key));
    if (![x, y, z].every(Number.isFinite) || !(x || y || z)) return undefined;
    const v = new Vector3(-x, y, z).applyMatrix4(of.turn);
    if (point) v.y -= p.h / 2;
    else v.sub(new Vector3().applyMatrix4(of.turn));
    const at = [round(v.x, 3), round(v.y, 3), round(v.z, 3)];
    return at.every((n) => Math.abs(n) <= most) && at.some((n) => n)
      ? at
      : undefined;
  };
  const weight = here("CoMOffset", true);
  if (weight) p.massAt = weight;
  const air =
    p.kind === "pod" || p.kind === "shield"
      ? (here("CoPOffset", false) ?? here("CoLOffset", false))
      : undefined;
  if (air) p.liftAt = air;
  // What KSP asks for it, in our credits. The game holds that between half and three times its own price (progress/parts.ts).
  const funds = num(part, "cost", 0);
  if (funds > 0) p.price = Math.min(1e7, Math.round(funds * FUNDS));
  // How many must be aboard to fly it, where that isn't one.
  const must = num(of.command, "minimumCrew", 1);
  if (p.crew && must !== 1)
    p.crew.needs = Math.max(0, Math.min(p.crew.seats, Math.floor(must)));
  // A probe core's computer holds only what KSP's level lets it: none, the way it goes, across it, and at level 3 everything.
  const level = of.modules.find((m) => val(m, "name") === "ModuleSAS");
  if (of.command && !of.crew && level) {
    const upTo = num(level, "SASServiceLevel", 0);
    if (upTo < 3)
      p.sas = [
        ...(upTo >= 1 ? ["prograde", "retrograde"] : []),
        ...(upTo >= 2 ? ["normal", "antinormal", "radialin", "radialout"] : []),
      ];
  }
  // A decoupler that lets go without a shove. (Any other push of KSP's is left as ours.)
  const lets = of.modules.find((m) =>
    /^Module(Anchored)?Decouple(r)?$/.test(val(m, "name") ?? ""),
  );
  if (
    lets &&
    val(lets, "ejectionForce") !== undefined &&
    num(lets, "ejectionForce", 1) === 0
  )
    p.push = 0;
  // Which end it lets go of, where its file says: KSP's names for the ends, as ours. One that lets go of both.
  const sheds = p.kind === "decoupler" || p.kind === "radial";
  const end = { top: "top", bottom: "bottom", srf: "surface" }[
    val(lets, "explosiveNodeID") ?? ""
  ];
  if (sheds && /true/i.test(val(lets, "isOmniDecoupler") ?? ""))
    p.release = "both";
  else if (sheds && end && (end === "surface" ? p.srf : p[end]))
    p.release = end;
  // A hot-staging ring, by what it calls itself (KSP has no setting for it): the engines above light before it lets go.
  if (
    sheds &&
    /hot[\s_-]?stag/i.test(
      `${val(part, "name")} ${val(part, "tags")} ${p.name} ${p.desc}`,
    )
  )
    p.hotStage = true;
  // No propellant goes through it, or only once its switch says so. (A decoupler and a docking port have the switch anyway.)
  const tap = of.modules.find(
    (m) => val(m, "name") === "ModuleToggleCrossfeed",
  );
  if (!sheds && p.kind !== "dock") {
    if (tap && /false/i.test(val(tap, "crossfeedStatus") ?? ""))
      p.feed = "switch";
    else if (!tap && /false/i.test(val(part, "fuelCrossFeed") ?? ""))
      p.feed = false;
  } else if (tap) {
    // A decoupler's or a port's own switch: open from the start where its file says so. (Shut is how ours start.)
    if (/true/i.test(val(tap, "crossfeedStatus") ?? "")) p.feed = "open";
  } else if (sheds && val(part, "fuelCrossFeed") !== undefined) {
    // A decoupler without the switch: fuel always goes through it, or never.
    p.feed = /true/i.test(val(part, "fuelCrossFeed") ?? "");
  }
  // A motor that fires once its piece is dropped (separation motors): solid ones only, as here, and only one fixed by its
  // side, since such a motor is in no stage and a booster that stacks has to launch its rocket.
  if (
    /true/i.test(val(part, "ActivatesEvenIfDisconnected") ?? "") &&
    p.kind === "solid" &&
    p.engine &&
    !p.top &&
    !p.bottom
  )
    p.engine.onDrop = true;
  // How it lies in water.
  const floats = num(part, "buoyancy", 1);
  if (floats !== 1) p.floats = round(Math.min(3, Math.max(0, floats)), 2);
  // How hard it goes off (PartDef.bursts), by what its file asks for: never, less, as any part, or more. KSP's figure only
  // sizes its own effect and packs set it to anything, so it is read in bands of ours: the factors and edges are our own.
  const goes = num(part, "explosionPotential", NaN);
  if (goes <= 0) p.bursts = 0;
  else if (goes < LESS_UNDER) p.bursts = LESS;
  else if (goes > MORE_OVER)
    p.bursts = round(Math.min(3, 1 + MORE * Math.log10(goes)), 2);
  // A capsule or core that can sleep: the share of its power KSP leaves it then, of what it uses here.
  const share = num(of.command, "hibernationMultiplier", NaN);
  if (
    p.kind === "pod" &&
    p.power?.use > 0 &&
    /true/i.test(val(of.command, "hasHibernation") ?? "") &&
    share >= 0 &&
    share < 1
  )
    p.power.sleep = round(p.power.use * share, 2);
  // An animation that plays once. (A grabber has to let go again.)
  const opens = p.modules?.deploy;
  const opener = of.modules.find(
    (m) => opens?.from && keyOf(of.modules, m) === opens.from,
  );
  if (opener && !opens.grabs && /true/i.test(val(opener, "isOneShot") ?? ""))
    opens.once = true;
  // What unfolds and can't fold again, and what the wind can't break.
  const unfolds = of.modules.find((m) =>
    (val(m, "name") ?? "").startsWith("ModuleDeployable"),
  );
  if (p.modules?.deploy && unfolds) {
    if (/false/i.test(val(unfolds, "retractable") ?? ""))
      p.modules.deploy.once = true;
    if (/false/i.test(val(unfolds, "isBreakable") ?? ""))
      p.modules.deploy.sturdy = true;
  }
}
