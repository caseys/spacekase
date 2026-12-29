/** What a blast has damaged: pads, from which nothing launches, and a base's other buildings, which do nothing, until the base's engineers have repaired them. */
import { TELLUS } from "../sim/bodies";
import { standsOn, wheelsOf } from "../sim/wheels";
import { hurtEntry, mendCost, mendEntry } from "../progress/ledger";
import { isStrip } from "../terrain/base";
import { isPad } from "../terrain/ground";
import { PAD, standAt, type Placed, type Spot, sites } from "../terrain/sites";
import { nameOf } from "../render/base";
import { ask } from "../ui/worlds";
import { compile, type Craft } from "../vessel/craft";
import {
  HOW,
  hurtBy,
  mendKg,
  mendMoney,
  saysHurt,
  worse,
  type Hurt,
} from "../world/padHurt";
import { bring, left, newStock, weighs } from "../world/stock";
import { fmtKg } from "../vessel/resources";
import { earning, live } from "./ctx";
import { booksAt, engineerAt, takesMaterial } from "./othersView";
import { worldTime } from "./worldNow";
import { post, showMsg } from "./simLink";
import { chooseSpot } from "./launchSpot";

export const hurtAt = (site: string): Hurt | undefined =>
  earning.on ? earning.program.now.hurt.get(site) : live.world.hurt?.[site];

/** That of one pad of a base: only one of them is broken at a time, and which goes by its kind. */
export const hurtOf = (at: Placed): Hurt | undefined => {
  const h = hurtAt(at.id);
  return h && h.kind > 2 === !!at.pad.heavy ? h : undefined;
};

let towersSaid = "{}";
/** What that was worked out from. The books are summed up anew with each entry; a world without them keeps one list, and `hurtNew` says that it was changed. */
let ofSites: Placed[] | null = null;
let ofHurt: object | undefined;
let hurtNew = true;
/** The sim is told what is broken whenever that changes: a blast, a repair, going back in time, another world. Asked once a frame. */
export function tellTowers() {
  const hurt = earning.on ? earning.program.now.hurt : live.world.hurt;
  if (!hurtNew && hurt === ofHurt && sites() === ofSites) return;
  hurtNew = false;
  ofHurt = hurt;
  ofSites = sites();
  const towers: Record<string, Hurt> = {};
  for (const s of sites()) {
    const h = hurtAt(s.id);
    if (h?.tower) towers[s.id] = h;
  }
  const said = JSON.stringify(towers);
  if (said === towersSaid) return;
  towersSaid = said;
  post({ type: "towers", towers });
}

/** Something went up d m from the middle of a pad. True: it is worse for it. */
export function hurtPad(site: Placed, fuel: number, d: number, t: number) {
  if (!live.world.sites.some((s) => s.id === site.id)) return false; // somebody else's
  const by = hurtBy(fuel, d);
  const h = by && worse(hurtAt(site.id), by, site.pad.level, t);
  if (!h) return false;
  if (earning.on) {
    const why = earning.add(hurtEntry(site.id, h));
    if (why) {
      console.error(`The damage to ${site.id} wasn't kept: ${why}`);
      return false;
    }
  } else (live.world.hurt ??= {})[site.id] = h;
  hurtNew = true;
  live.keep();
  // After what is said of the ship itself, and of its crew.
  window.setTimeout(() => showMsg(`${saysHurt(h)} at ${site.name}`), 7500);
  return true;
}

/**
 * What a blast does to the other buildings of a base: each by how far its middle is, by the pad's own sums, and what it
 * costs to repair by its level, all of it new at the worst. n, e: m north and east of the pad; high: m above its ground.
 * Only where bases work with time (colony.ts).
 */
export function hurtBuildings(
  site: Placed,
  n: number,
  e: number,
  high: number,
  fuel: number,
) {
  const b = booksAt(site.id); // (written up as they stood until now)
  if (!b) return;
  const said: string[] = [];
  for (const x of b.site.built ?? []) {
    if (isPad(x) || isStrip(x)) continue;
    const level = hurtBy(fuel, Math.hypot(n - x.n, e - x.e, high))?.pad ?? 0;
    if (level <= (b.stock.hurt?.[x.id]?.[1] ?? 0)) continue;
    const kg = takesMaterial(b.site)
      ? Math.round((weighs(x.kind) * level) / 30) * 10
      : 0;
    (b.stock.hurt ??= {})[x.id] = [worldTime(), level, kg];
    said.push(`${nameOf(x.kind)} ${HOW[level]}`);
  }
  if (!said.length) return;
  live.keep();
  window.setTimeout(() => showMsg(`${said.join(", ")} at ${site.name}`), 7600);
}

/** The engineers repair one of them. Why they can't (null: done). */
export function mendBuilding(site: string, id: string): string | null {
  const b = booksAt(site);
  const h = b?.stock.hurt?.[id];
  if (!b || !h) return null;
  const kg = h[2];
  const there = left(b.stock, b.site.built);
  if (kg && !engineerAt(b.site)) return "It takes an engineer at this base.";
  if (kg > there)
    return `It takes ${fmtKg(kg)} of material, and ${fmtKg(there)} is there.`;
  delete b.stock.hurt![id];
  if (kg) bring(b.stock, worldTime(), -kg);
  live.keep();
  return null;
}

/** Gone back to time t: what was broken since never was. */
export function unhurt(t: number) {
  const all = live.world.hurt;
  if (!all) return;
  for (const [id, h] of Object.entries(all)) if (h.t > t) delete all[id];
  hurtNew = true;
}

/** Does it stand on the pad itself? What drives or rolls starts beside it. */
const needsPad = (c: Craft) => {
  const parts = compile(c).parts;
  const W = wheelsOf(parts);
  return !W || !standsOn(W, parts, () => true);
};

/** What stands in the way of repairing it, or what that takes. engineer: one is at this base (home has its own). */
function terms(site: Placed, h: Hurt, engineer: boolean) {
  const kg = site.body === TELLUS.id ? 0 : mendKg(h);
  const there = left(live.world.stock?.[site.id], site.built);
  const money = earning.on ? mendCost(earning.program.now, h) : 0;
  const t = (kg: number) => `${(kg / 1000).toLocaleString("en")} t`;
  return {
    kg,
    no:
      kg && !engineer
        ? "It takes an engineer at this base."
        : kg > there
          ? `It takes ${t(kg)} of material, and ${t(Math.floor(there / 10) * 10)} is there.`
          : null,
    takes: [
      ...(money ? [`${money.toLocaleString("en")} credits`] : []),
      ...(kg ? [`${t(kg)} of material`] : []),
    ].join(" and "),
    sponsor: earning.on && money < mendMoney(h),
  };
}

/** Before a launch: a damaged pad is repaired first. False: called off. */
export async function padReady(
  c: Craft,
  site: Placed,
  engineer: boolean,
  say: (text: string) => void,
): Promise<boolean> {
  const h = hurtOf(site);
  if (!h || !needsPad(c)) return true;
  const { kg, no, takes, sponsor } = terms(site, h, engineer);
  const title = `${saysHurt(h)} at ${site.name}`;
  if (no) {
    await ask(title, `Nothing can launch from it. ${no}`, ["OK"]);
    return false;
  }
  const n = await ask(
    title,
    `Nothing can launch from it until the engineers have repaired it.${takes ? ` That takes ${takes}.` : ""}${sponsor ? " A sponsor pays the rest." : ""}`,
    ["Repair it and launch", "Cancel"],
  );
  if (n !== 0) return false;
  if (earning.on) {
    const e = mendEntry(earning.program.now, live.world.t, site.id);
    const why = e && earning.add(e);
    if (why) {
      showMsg(why);
      return false;
    }
  } else delete live.world.hurt?.[site.id];
  hurtNew = true;
  if (kg)
    bring(
      ((live.world.stock ??= {})[site.id] ??= newStock()),
      live.world.t,
      -kg,
    );
  live.keep();
  say(`The engineers have repaired the pad at ${site.name}`);
  return true;
}

/** The same for the ship in hand and the pad or runway of its base that it is to start from. */
export async function spotReady(
  s: Placed,
  p: Spot,
  engineer: boolean,
  say: (text: string) => void,
): Promise<boolean> {
  const [to, by] = standAt(s.id, p);
  const c = live.active && live.craftOf(live.active);
  if (c) chooseSpot(s, c, p); // the next launch of its kind goes there too
  return !!c && (by !== PAD || (await padReady(c, to, engineer, say)));
}
