import { add, len, type Vec3 } from "./vec";
import { sitting } from "./evaPose";
import { presses } from "./gLoad";
import { steers } from "./players";
import { asPilot, atControls, canMend, pilotEdge, skill } from "../crew/skill";
import { isOnline } from "../plugins/choices";
import { difficulty } from "./difficulty";
import { BODIES, BREATHES, oxygenPresses } from "./bodies";
import { orient, type CCrew, type CPart } from "../vessel/craft";
import { interior, noWay } from "../vessel/interior";
import { packedUp, partDef } from "../vessel/catalog";
import type { CrewShip } from "./eva";

/**
 * Who is aboard: the hatches and seats, moving between them, the air of a sealed pod, and what hard g does. Crew
 * (eva.ts) builds on it with everyone outside. Only types come from eva.ts: a value from there would be a cycle.
 */
const CREW_G_TIME = 2; // s over the g they live through (difficulty.ts crewG)
export const AIR_DAY = 86400; // s: a survival pod's days are the mission clock's
export const POD_WARN = [5 * AIR_DAY, AIR_DAY, 3600];
export const airLeft = (s: number) =>
  s >= 2 * AIR_DAY
    ? `${Math.round(s / AIR_DAY)} days`
    : s >= AIR_DAY
      ? "a day"
      : "an hour";
export class Aboard {
  aboard: CCrew[];
  protected readonly hatches = new Map<
    number,
    {
      at: Vec3;
      seats: number;
      p: CPart;
      lock?: true;
      open?: { p: Vec3; up: Vec3 };
    }
  >(); // open: an open seat, and the middle of whoever sits in it
  /** s over the g the crew live through (difficulty.ts crewG); it runs down again below it. */
  private overG = 0;
  /** The most g those aboard have been under: the record's (app/flightRecord.ts). */
  protected mostG = 0;
  constructor(protected readonly ship: CrewShip) {
    this.aboard = (ship.def.crew ?? []).map((c) => ({ ...c }));
  }
  /** Where the ship's hatches and seats are: again when its joints have moved. */
  reshape() {
    const { def } = this.ship;
    def.parts.forEach((p, part) => {
      const d = partDef(p.def);
      const at = (v: Vec3) => add(p.pos, orient(p, v));
      if (d.airlock)
        this.hatches.set(part, {
          at: at(d.airlock.hatch),
          seats: 0,
          p,
          lock: true,
        }); // no seat: they float in it
      if (d.crew) {
        this.hatches.set(part, {
          at: at(d.crew.hatch),
          seats: d.crew.seats,
          p,
          ...(d.crew.sit && { open: { p: sitting(p)!.p, up: sitting(p)!.up } }),
        });
      }
    });
  }
  /** Someone at the controls? Not a passenger carried for a job. (A craft that never had crew is flown by its probe core.) */
  get manned() {
    // (as many in one part as it needs before it can be flown from: catalog.ts, crew.needs)
    const at = new Map<number, number>();
    for (const c of this.aboard)
      if (steers(c.id) && this.ship.fitted(c.part))
        at.set(c.part, (at.get(c.part) ?? 0) + 1);
    return [...at].some(
      ([part, n]) =>
        n >= (partDef(this.ship.def.parts[part].def).crew?.needs ?? 1),
    );
  }
  /** skill.ts atControls, of those here, as fit as they are now. */
  private flying(as: (c: { role: string; level?: number }) => number) {
    return atControls(
      this.aboard,
      (c) =>
        steers(c.id) && this.ship.fitted(c.part)
          ? this.ship.hands(asPilot(c, isOnline()))
          : null,
      as,
    );
  }
  /** How good whoever is at the controls is at flying, 0..4. */
  get hand() {
    return this.flying((c) => skill(c, "pilot"));
  }
  /** What they add to how it flies and lands, as a share (crew/skill.ts pilotEdge). */
  get edge() {
    return this.flying(pilotEdge);
  }
  /** The best scientist aboard, 0..4. */
  get scientist() {
    return this.aboard.reduce(
      (m, c) =>
        this.ship.fitted(c.part) ? Math.max(m, skill(c, "scientist")) : m,
      0,
    );
  }
  /** A survival pod that isn't inflated: there is no getting in. */
  protected shut(part: number) {
    return packedUp(this.hatches.get(part)?.p.def, this.ship.deployed(part));
  }
  /** The air of a sealed pod is the pod's: whoever climbs in shares what the others have, or has what they left with. */
  protected airOf(part: number, own?: number): number | undefined {
    const days = partDef(this.hatches.get(part)!.p.def).survival?.days;
    return days === undefined
      ? undefined
      : Math.min(
          ...this.aboard.flatMap((c) =>
            c.part === part && c.air !== undefined ? [c.air] : [],
          ),
          own ?? this.ship.t + days * AIR_DAY,
        );
  }
  protected freeSeats(part: number) {
    if (this.shut(part)) return [];
    const taken = new Set(
      this.aboard.filter((c) => c.part === part).map((c) => c.seat),
    );
    return Array.from(
      { length: this.hatches.get(part)!.seats },
      (_, i) => i,
    ).filter((i) => !taken.has(i));
  }
  /** The inside of the ship as it is now: parts staged away or torn off are gone from it. */
  private inside() {
    return interior(this.ship.def, (i) => this.ship.fitted(i));
  }
  /** Someone leaves their seat or drifts on: they are in this module now, in no seat (-1). */
  float(id: string, part: number) {
    const s = this.ship;
    const c = this.aboard.find((x) => x.id === id);
    if (
      !c ||
      !s.whole ||
      !s.fitted(c.part) ||
      !s.fitted(part) ||
      this.hatches.get(c.part)?.open ||
      (c.part === part && c.seat < 0)
    ) {
      return;
    }
    if (this.shut(part)) return s.say("Inflate it first");
    const g = this.inside();
    const no = g.modules.has(part)
      ? noWay(s.def, g, c.part, part)
      : "No room in there";
    if (no) return s.say(no);
    c.part = part;
    c.seat = -1;
  }
  /** Someone aboard moves to another seat, through the inside of the ship. With no seat named, the first that is free; whoever is in the one named swaps with them. */
  move(id: string, part: number, seat?: number) {
    const s = this.ship;
    const c = this.aboard.find((x) => x.id === id);
    const from = c && this.hatches.get(c.part);
    const to = this.hatches.get(part);
    if (!c || !to || !s.whole || !s.fitted(c.part) || !s.fitted(part)) return;
    if (from?.open || to.open)
      return s.say("An open seat can only be reached from outside");
    if (this.shut(part)) return s.say("Inflate it first");
    const no =
      partDef(to.p.def).inflates || (from && partDef(from.p.def).inflates)
        ? null
        : noWay(s.def, this.inside(), c.part, part);
    if (no) return s.say(no);
    const n = seat ?? this.freeSeats(part)[0];
    const other = this.aboard.find((x) => x.part === part && x.seat === n);
    if (n === undefined || n >= to.seats) return s.say("No seat free in there");
    if (other === c) return;
    if (other && (c.seat < 0 || !from)) return s.say("That seat is taken");
    if (other) {
      other.part = c.part;
      other.seat = c.seat;
    }
    s.say(
      other
        ? `${c.name} and ${other.name} changed seats`
        : c.seat < 0 && part === c.part
          ? `${c.name} took a seat`
          : `${c.name} moved to ${part === c.part ? "another seat" : `the ${partDef(to.p.def).name.toLowerCase()}`}`,
    );
    c.part = part;
    c.seat = n;
  }
  /** Passengers take seats of this cabin, where it stands on the ground: those that are free and that it has. */
  seatGuests(
    part: number,
    people: { id: string; name: string; role: string; seat: number }[],
  ) {
    const to = this.hatches.get(part);
    const s = this.ship;
    if (!to || to.open || to.lock || s.loose || !s.fitted(part)) return;
    for (const p of people) {
      if (
        this.freeSeats(part).includes(p.seat) &&
        !this.aboard.some((x) => x.id === p.id)
      ) {
        this.aboard.push({
          id: p.id,
          name: p.name,
          role: p.role,
          part,
          seat: p.seat,
          level: 1,
        });
      }
    }
  }
  /** Put these off the ship (passengers: they are not in its crew). */
  putOff(ids: string[]) {
    this.aboard = this.aboard.filter((c) => !ids.includes(c.id));
  }
  /** Whoever sits in an open seat, with only their suit round them. */
  protected get exposed() {
    return this.ship.whole
      ? this.aboard.filter(
          (c) => this.hatches.get(c.part)?.open && this.ship.fitted(c.part),
        )
      : [];
  }
  /** Whoever breathes a survival pod's air. */
  protected get sealed() {
    return this.ship.whole
      ? this.aboard.filter((c) => {
          const h = this.hatches.get(c.part);
          return (
            c.air !== undefined &&
            !!h &&
            this.ship.fitted(c.part) &&
            !!partDef(h.p.def).survival
          );
        })
      : [];
  }
  /** A computer can be mended from a seat in any cabin. */
  mendInside(id: string, part: number) {
    const s = this.ship;
    const c = this.aboard.find((x) => x.id === id);
    const f = s.fault(part);
    if (
      !c ||
      !f ||
      !s.whole ||
      !s.fitted(c.part) ||
      this.hatches.get(c.part)?.open ||
      f.job !== "scientist"
    )
      return;
    if (!canMend(c, "scientist"))
      return s.say("It takes a scientist to mend a computer");
    if (s.fix(f, 0)) s.emit({ type: "eva", what: "fix", id });
  }

  // ---- Air, g and loss ---------------------------------------------------------------------------------
  /** Air they can breathe: the suit's own oxygen is left alone. */
  protected air(o: { body: number; r: Vec3 }) {
    const B = BODIES[o.body];
    return oxygenPresses(B, len(o.r) - B.radius) > BREATHES;
  }
  /** h s under g: those aboard are lost if it is too much for too long. A dip, as of a tumbling ship, doesn't start the count again. */
  underG(g: number, h: number) {
    this.mostG = Math.max(this.mostG, g);
    presses(this.aboard, g, h, (x) => this.ship.say(x));
    const over = g > difficulty().crewG && this.aboard.length > 0;
    if (over && !this.overG)
      this.ship.say(`Warning: ${g.toFixed(0)} g, too much for the crew`);
    this.overG = Math.max(0, this.overG + (over ? h : -h));
    if (this.overG <= CREW_G_TIME) return;
    this.overG = 0;
    for (const c of [...this.aboard])
      this.lose(c, `${g.toFixed(0)} g for too long`);
  }
  /** A sealed pod's air lasts to its hour, whoever is flying what. In air that can be breathed it is opened up. */
  protected breathePod(dt: number) {
    const s = this.ship;
    const here = this.sealed;
    if (!here.length || this.air({ body: s.body.id, r: s.r })) return;
    const left = Math.min(...here.map((c) => c.air!)) - s.t;
    const low = POD_WARN.filter((w) => left + dt > w && left <= w).pop();
    if (left <= 0) for (const c of here) this.lose(c, "the pod is out of air");
    else if (low !== undefined)
      s.say(`The pod has ${airLeft(low)} of air left`);
  }
  protected lose(o: { id: string; name: string }, why: string) {
    this.aboard = this.aboard.filter((c) => c.id !== o.id);
    this.ship.say(`${o.name} was lost: ${why}`);
    this.ship.emit({ type: "eva", what: "lost", id: o.id, why });
  }
}
