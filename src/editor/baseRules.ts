import type { Work } from "../progress/steps";
import { BASES, SHOPS } from "../progress/steps";
import {
  CELL,
  KINDS,
  besideRunway,
  buildingOf,
  cantAll,
  cantStand,
  isStrip,
  madeRoom,
  roomOf,
  withRunway,
  type Built,
  type BuildingKind,
} from "../terrain/base";
import type { Balance } from "../world/colony";
import { HOW } from "../world/padHurt";
import { fmtW } from "../vessel/power";
import { fmtKg } from "../vessel/resources";
import { SLACK } from "../world/stock";
import { inMiddle } from "../terrain/ground";
import { nameOf } from "../render/base";
import { tooEarly, type Means } from "../world/building";
import type { Upgrades } from "./upgrades";

/** The site whose buildings are moved about, and what there is to build them with. */
export interface BaseHost {
  built(): Built[];
  /** The site has these buildings from now on. */
  build(list: Built[]): void;
  /** Asks the mods whether this may be put up: why not (null: it may; "": the same is being asked already). null: none wants to know. */
  mayBuild(kind: BuildingKind): Promise<string | null> | null;
  /** Why the ground won't take it there (null: it will). */
  cantLevel(b: Built, list: Built[]): string | null;
  /** How far its buildings are upgraded, and what the next upgrade of one takes (null: it goes no further). null: nothing has to be earned here. */
  base(): Upgrades | null;
  /** Upgrade it. Returns why it can't be (null: it is). */
  raise(work: Work): string | null;
  /** kg of material there to build with, and whether somebody is there who can. null: it takes none here. */
  material(): Means | null;
  /** How the base stands now. null: it is no base that works with time. */
  balance(): Balance | null;
  /** The engineers repair a damaged building: why they can't (null: done). */
  repair(id: string): string | null;
}
const snap = (v: number) => Math.round(v / CELL) * CELL;

/** What holds a building of the base back, as it stands now ("": it is no building that works, or has homes). */
export function holding(
  b: Balance,
  k: ReturnType<typeof buildingOf>,
  id: string,
): string {
  const hurt = b.hurt?.[id];
  if (hurt)
    return `${HOW[hurt[1]].replace(/^./, (c) => c.toUpperCase())}: it does nothing until repaired`;
  if (k.homes) return `${b.people} of ${b.homes} homes taken`;
  if (!k.works) return "";
  if (!b.ore) return "No ore in the ground here";
  if (k.works.makes === "material" && b.held >= b.store - 1)
    return "The base is full";
  if (k.works.makes === "propellant") {
    if (!b.tank) return "Nothing to fill: put up a fuel depot";
    if (b.fuel >= b.tank) return "The depot is full";
  }
  const why =
    b.power < 1
      ? b.dark
        ? "the batteries don't last the night"
        : "too little power"
      : b.ore < 1
        ? "poor ground"
        : b.hands < 1
          ? "it wants more people living here"
          : "";
  const at = Math.round(b.power * b.hands * b.ore * 100);
  return why ? `Working at ${at}%: ${why}` : "Working";
}

/** The base's balance in a few lines, as the page's panel and the headset's pane say it; a line with nothing to say is left out. short: something is wanting. */
export function balanceLines(b: Balance | null, built: Built[]) {
  const lines: { name: string; say: string; short: boolean }[] = [];
  if (!b) return lines;
  const works = built.some((x) => {
    const k = buildingOf(x.kind);
    return [k.works, k.use, k.homes, k.tank, k.power].some(Boolean);
  });
  if (!works && !(b.ships.homes + b.ships.material + b.ships.propellant > 0))
    return lines;
  const line = (name: string, say: string, short = false) =>
    lines.push({ name, say, short });
  const makes = (["material", "propellant"] as const)
    .filter((w) => b.makes[w] > 0)
    .map((w) => `${fmtKg(b.makes[w])} of ${w}`);
  const theirs = b.ships.material + b.ships.propellant;
  if (b.need || b.have)
    line("Power", `${fmtW(b.need)} of ${fmtW(b.have)}`, b.need > b.have);
  if (makes.length)
    line(
      "Makes",
      `${makes.join(" and ")} an hour${theirs ? `, ${fmtKg(theirs)} of it by ships` : ""}`,
    );
  if (b.dark)
    line(
      "Night",
      `batteries last ${Math.floor(b.dark.lasts)} h of ${Math.round(b.dark.night)} h`,
      true,
    );
  if (b.held >= b.store - 1)
    line("Digging", `stopped: the base holds ${fmtKg(b.store)}`, true);
  if (b.hurt) line("Damaged", "select one to repair it", true);
  if (b.tank) line("Propellant", `${fmtKg(b.fuel)} of ${fmtKg(b.tank)}`);
  if (b.homes || b.people || b.aboard)
    line(
      "People",
      `${b.people} of ${b.homes} homes${b.ships.homes ? ` (${b.ships.homes} in ships)` : ""}${b.aboard ? `, ${b.aboard} aboard ships` : ""}`,
      b.people > b.homes,
    );
  return lines;
}
/** The key that repairs a damaged building, with the material it takes. */
export const repairSays = (hurt: NonNullable<Balance["hurt"]>[string]) =>
  `Repair${hurt[2] ? ` (${fmtKg(hurt[2])})` : ""}`;
/** The material there is to build with, and what of it lies aboard ships. */
export const materialSays = (m: Means) =>
  `${fmtKg(m.left)}${m.aboard ? (m.left - m.aboard < SLACK ? ", aboard ships" : `, ${fmtKg(m.aboard)} aboard ships`) : ""}`;

/** What may be put up, moved and removed at a base, and its undo: the same on the page (infraTab.ts) and on the headset's table (vrBase.ts). */
export class BaseRules {
  private past: Built[][] = [];
  private why: string | null = null;
  private whyKey = "";
  constructor(private readonly host: BaseHost) {}

  /** Nothing to undo, and nothing known. */
  forget() {
    this.past = [];
    this.whyKey = "";
  }
  get steps() {
    return this.past.length;
  }
  /** The last step is part of the one before it. */
  join() {
    this.past.pop();
  }
  find(id: string | null) {
    return this.host.built().find((b) => b.id === id) ?? null;
  }
  others(b: Built) {
    return this.host.built().filter((o) => o.id !== b.id);
  }
  /** All there is with b as it is now; what stands beside a runway goes along with it. */
  with(b: Built): Built[] {
    const list = this.host.built();
    if (this.leaves(b)) return this.roomFor(list, b);
    return !list.some((o) => o.id === b.id)
      ? [...list, b]
      : isStrip(b)
        ? withRunway(list, b)
        : [...this.others(b), b];
  }
  /** b is a heavy pad on its way out of the middle, where the concrete pad comes back. */
  private leaves(b: Built) {
    const was = this.find(b.id);
    return !!was && inMiddle(was) && !inMiddle(b);
  }
  private room: { was: Built[]; key: string; list: Built[] } | null = null;
  /** The list with this heavy pad beside the concrete one, and what is in the way of that moved over (as it is, if something finds no place). Worked out once. */
  private roomFor(was: Built[], b: Built): Built[] {
    const key = `${b.id} ${b.n} ${b.e} ${b.turn}`;
    if (this.room?.was !== was || this.room.key !== key) {
      const all = was.map((o) => (o.id === b.id ? b : o));
      this.room = { was, key, list: this.moved(all) ?? all };
    }
    return this.room.list;
  }
  private moved(list: Built[]) {
    return madeRoom(list, (b, all) => this.host.cantLevel(b, all));
  }
  /** Why b can't stand where it is (null: it can). */
  cant(b: Built) {
    const was = this.find(b.id);
    if (inMiddle(b))
      return was && inMiddle(was) ? null : "Too close to the pad";
    const all = this.with(b);
    const moved = all.some(
      (o) => o.id !== b.id && !this.host.built().includes(o),
    );
    return (
      (moved || this.leaves(b) ? cantAll(all) : cantStand(this.others(b), b)) ??
      this.host.cantLevel(b, all)
    );
  }
  /** The same for one in hand: worked out again only when it moves. */
  check(b: Built) {
    const key = `${b.id} ${b.n} ${b.e} ${b.turn}`;
    if (key !== this.whyKey) {
      this.whyKey = key;
      this.why = this.cant(b);
    }
    return this.why;
  }
  /** What kind needs before it can stand here (null: nothing). */
  early(kind: BuildingKind) {
    return tooEarly(kind, this.host.base()?.works, this.host.material());
  }
  /** A new one, nowhere yet. */
  fresh(kind: BuildingKind, turn: number): Built {
    const id = crypto
      .getRandomValues(new Uint32Array(2))
      .reduce((s, n) => s + n.toString(36), "");
    return { id, kind, n: 0, e: 0, turn, ...roomOf({ kind }) };
  }
  /** Move b to the grid's place nearest to n, e; one with doors to a runway goes beside it (free: it was turned by hand, and doesn't). */
  aim(b: Built, n: number, e: number, free = false) {
    b.n = snap(n);
    b.e = snap(e);
    const by = free ? null : besideRunway(this.others(b), b);
    if (by) Object.assign(b, { n: by.n, e: by.e, turn: by.turn });
  }

  /** Puts b where it is, and then: a new one only if no mod says no (told with `say`: the message line is hidden here). */
  place(
    b: Built,
    isNew: boolean,
    then: () => void,
    say: (why: string) => void,
  ) {
    const go = () => {
      this.change(this.with(b));
      then();
    };
    const wait = isNew ? this.host.mayBuild(b.kind) : null;
    if (!wait) return go();
    void wait.then((no) => {
      const why = no ?? this.cant(b);
      if (why === null) go();
      else if (why) say(why);
    });
  }
  change(list: Built[]) {
    this.past.push(this.host.built());
    this.host.build(list);
    this.whyKey = "";
  }
  /** False: there was nothing to undo. */
  undo() {
    const was = this.past.pop();
    if (was) this.host.build(was);
    this.whyKey = "";
    return !!was;
  }
  /** Why it can't be removed (null: it is). */
  remove(b: Built): string | null {
    if (buildingOf(b.kind).core)
      return `The ${nameOf(b.kind).toLowerCase()} can be moved, but not removed`;
    if (isStrip(b) && cantAll(this.others(b)) && !cantAll(this.host.built()))
      return "Move or remove what stands beside it first";
    const left = this.others(b);
    this.change(inMiddle(b) ? (this.moved(left) ?? left) : left);
    return null;
  }
  doors(s: Built) {
    const { open, ...b } = s;
    this.change(
      this.host
        .built()
        .map((o) => (o === s ? (open ? b : { ...b, open: true as const }) : o)),
    );
  }

  /** Upgrade something. why: it can't be. hand: what has to be found a place for: its next size, or what a bigger pad left no room for. */
  raise(work: Work): { why: string } | { say: string; hand?: BuildingKind } {
    const before = this.host.built();
    const why = this.host.raise(work);
    if (why) return { why };
    this.forget(); // what stood there before can't be brought back
    const at = this.host.base()!.works[work];
    const say =
      work === "assembly"
        ? `This is a ${BASES[at].name.toLowerCase()} now`
        : SHOPS[work][at - 1].gives;
    const sizes = KINDS.filter((k) => buildingOf(k).work === work);
    const next = sizes.find((k) => buildingOf(k).level === at)!;
    const grown = this.grow(sizes, next);
    const lost = before.find(
      (b) =>
        !buildingOf(b.kind).core &&
        !isStrip(b) &&
        buildingOf(b.kind).work !== work &&
        !this.find(b.id),
    );
    const hand = !grown ? next : lost?.kind;
    return { hand, say };
  }
  /** The last of these sizes that stands here becomes the next, if there is room for it (false: there isn't, or none stands). */
  private grow(sizes: BuildingKind[], next: BuildingKind): boolean {
    const list = this.host.built();
    const old = [...list].reverse().find((b) => sizes.includes(b.kind));
    if (!old) return false;
    const others = list.filter((b) => b !== old);
    const { open: _, ...shut } = old;
    const same = { ...shut, kind: next };
    const to = [besideRunway(others, same), same].find(
      (b) =>
        b && !cantStand(others, b) && !this.host.cantLevel(b, [...others, b]),
    );
    if (to) this.host.build(list.map((b) => (b === old ? to : b)));
    else this.host.build(others);
    return !!to;
  }
}
