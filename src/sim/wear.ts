/** What breaks, bends, burns off and comes off the ship. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import {
  whatGivesWay,
  offAirflow,
  whatBurns,
  gGives,
  GLoads,
  type Give,
} from "./tearing";
import { add, qRotate, len, scale, sub, type Vec3 } from "./vec";
import { massItems } from "./massItems";
import { gLimit, partDef } from "../vessel/catalog";
import { type MassItem } from "./massprops";
import { type HitMsg } from "./protocol";
import { type Fix } from "./eva";
import {
  breakName,
  menderOf,
  isComputer,
  canBreak,
  isFlimsy,
  BEND_Q,
} from "../vessel/breaking";
import { seeded } from "./seeded";
import type { Flight } from "./flight";

const WAKES = 0.2; // m/s: a push that a ship at rest feels

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "def"
  | "fins"
  | "massProps"
  | "fitted"
  | "docked"
  | "crew"
  | "t"
  | "splitAt"
  | "realTime"
  | "emit"
  | "say"
  | "w"
  | "burnedAt"
  | "lost"
  | "prop"
  | "tanks"
  | "pumps"
  | "chutes"
  | "mode"
  | "syncLanded"
  | "rigid"
  | "crowd"
  | "stageIdx"
  | "hulls"
  | "r"
  | "q"
  | "bottomAt"
  | "body"
  | "afloat"
  | "pad"
  | "contact"
  | "leaveRest"
  | "meeting"
  | "v"
  | "clearAlarm"
  | "survival"
  | "setEpoch"
  | "strength"
  | "broken"
  | "works"
  | "mods"
  | "airflow"
  | "breathing"
  | "attached"
  | "leaks"
  | "alarm"
>;

/** What breaks: parts torn off, burned off, jarred or bent, and hits by debris. One piece of a `Flight` (`flight.wear`). */
export class Wear {
  constructor(private readonly ship: Ship) {}

  private readonly gs = new GLoads();
  /** The g limit's part in the rattle (Snapshot.stress). */
  get strain() {
    return this.gs.strain;
  }
  private warned = false;
  /**
   * g on the ship over a step of h, from the speed and place it had before (gravity is not felt): parts near their limit
   * are warned of, then break off. free: nothing but air and engines pushed it (ground blows are graded elsewhere).
   */
  underG(h: number, v0: Vec3, r0: Vec3, free: boolean) {
    const s = this.ship;
    const g = free
      ? len(
          add(scale(sub(s.v, v0), 1 / h), scale(r0, s.body.mu / len(r0) ** 3)),
        ) / 9.81
      : 0;
    const gives = (i: number) =>
      s.fitted(i)
        ? gGives(
            s.def,
            i,
            (k) => s.fitted(k),
            !!s.docked.dock,
            s.crew.aboard.map((p) => p.part),
          )
        : null;
    const due = this.gs.step(h, s.t, g, s.def, (i) => !!gives(i));
    if (!this.gs.strain) {
      this.warned = false;
      s.clearAlarm("g");
      return;
    }
    const d = partDef(s.def.parts[this.gs.worst].def);
    if (!this.warned) {
      this.warned = true;
      s.say(`Warning: ${g.toFixed(0)} g, ${d.name} takes ${gLimit(d)}`);
    }
    if (this.gs.strain >= 1) s.alarm("damage", "g", `${d.name}: too many g`);
    for (const i of due) {
      const give = gives(i);
      if (!give || (give.event.type === "split" && !this.maySplit())) continue;
      this.give(give);
      return;
    }
  }
  /** Not two breaks in two before the page has made the first. */
  private maySplit() {
    const s = this.ship;
    if (s.t - s.splitAt < 3 && s.t >= s.splitAt) return false;
    s.splitAt = s.t;
    s.alarm("damage", `damage:split:${s.t}`, "Broke apart");
    return true;
  }
  private give(give: Give) {
    this.ship.realTime();
    const gone = this.breakOff(give.torn);
    this.wobble(give.torn[0]);
    this.ship.emit(give.event);
    this.ship.say(give.text(gone));
  }

  private braceOf(i: number) {
    return this.ship.fitted(i)
      ? (partDef(this.ship.def.parts[i].def).brace ?? 0)
      : 0;
  }
  /** Struts and braces: more airframe strength, up to half as much again. */
  get braced() {
    const sum = this.ship.def.parts.reduce((s, _, i) => s + this.braceOf(i), 0);
    return 1 + Math.min(0.5, sum);
  }
  /**
   * Air that is too much for the ship takes things off in turn: first the wings and fins that stand out farthest (the ship
   * flies worse for it, steering most of all), then, with those gone, it breaks in two where it bends most. False: nothing
   * is left to give, and the ship is lost as before.
   */
  tearUnderLoad(q: number, c: number): boolean {
    // Struts go first: the one farthest out snaps, and the ship is that much less braced.
    const com = this.ship.massProps().com;
    const far = (i: number) => len(sub(this.ship.def.parts[i].pos, com));
    const strut = this.ship.def.parts
      .flatMap((_, i) => (this.braceOf(i) ? [i] : []))
      .sort((a, b) => far(b) - far(a))[0];
    if (strut !== undefined) {
      this.ship.realTime();
      this.ship.emit({ type: "tornOff", parts: [strut] });
      this.ship.say(
        `${this.breakOff([strut]).join(", ")} snapped: the air was too much for it`,
      );
      return true;
    }
    const give = whatGivesWay(
      this.ship.def,
      this.ship.fins,
      this.ship.massProps().com,
      offAirflow(q, c),
      (i) => this.ship.fitted(i),
      !!this.ship.docked.dock,
      this.ship.crew.aboard.map((p) => p.part),
    );
    if (!give) return false;
    if (give.event.type === "split" && !this.maySplit()) return true;
    this.give(give);
    return true;
  }
  /** One wing or fin gives way to the air. */
  tearOff(part: number, load: number) {
    this.ship.realTime();
    this.ship.emit({ type: "tornOff", parts: [part] });
    this.ship.say(
      `${this.breakOff([part]).join(", ")} torn off: too much air on it (${load.toFixed(1)}x)`,
    );
    this.wobble(part);
  }
  /** Something big gone from one side: the ship is turned by it, and is harder to hold (its fins do less now). */
  private wobble(part: number | undefined) {
    const p = this.ship.def.parts[part ?? -1]?.pos;
    if (!p || this.ship.docked.dock || Math.hypot(p[0], p[2]) < 0.01) return;
    const k = 0.4 / Math.hypot(p[0], p[2]);
    this.ship.w = add(this.ship.w, [p[2] * k, 0, -p[0] * k]);
  }
  /** An end that is too hot burns off what stands out there, one thing at a time, before the end itself goes. */
  burnOff(end: "top" | "bottom", temp: number, face: number) {
    if (
      this.ship.t - this.ship.burnedAt < 1 &&
      this.ship.t >= this.ship.burnedAt
    )
      return true;
    const part = whatBurns(
      this.ship.def,
      this.ship.fins,
      end,
      temp,
      face,
      (i) => this.ship.fitted(i),
    );
    if (part < 0) return false;
    this.ship.burnedAt = this.ship.t;
    this.ship.emit({ type: "tornOff", parts: [part] });
    this.ship.say(`${this.breakOff([part]).join(", ")} burned off: too hot`);
    return true;
  }
  /** These parts are gone. Their names. */
  breakOff(parts: number[]) {
    const torn: string[] = [];
    // What leaves, with what it weighs while it is still part of the ship.
    const fresh = [...new Set(parts)].filter(
      (p) => this.ship.def.parts[p] && !this.ship.lost.has(p),
    );
    const items = fresh.length
      ? massItems(this.ship.def, (i) => fresh.includes(i), {
          prop: this.ship.prop,
          tank: this.ship.tanks.sync(this.ship.def, this.ship.prop),
          stores: {},
          bins: {},
          mono: 0,
          held: this.ship.pumps.packed,
        })
      : [];
    for (const p of parts) {
      if (this.ship.lost.has(p)) continue;
      const bins = this.ship.pumps.bins();
      this.ship.lost.add(p);
      this.ship.pumps.keepStores(bins);
      torn.push(partDef(this.ship.def.parts[p].def).name);
      this.ship.def.chutes.forEach((c, i) => {
        if (c.part === p) this.ship.chutes.chuteT[i] = -Infinity;
      });
    }
    if (fresh.length && this.ship.mode !== "destroyed") {
      this.shed(fresh, items);
      this.ship.alarm("damage", `damage:torn:${fresh[0]}`, "Part lost");
    }
    return torn;
  }
  /** Parts that have come off fly on as one solid piece (loose.ts), from where they were. */
  private shed(parts: number[], items: MassItem[]) {
    if (this.ship.mode === "landed") this.ship.syncLanded();
    const b = this.ship.rigid(this.ship.massProps());
    this.ship.crowd.loose.make(
      {
        def: this.ship.def,
        stage: this.ship.stageIdx,
        parts,
        items,
        hulls: this.ship.hulls,
        base: add(
          this.ship.r,
          qRotate(this.ship.q, [0, -this.ship.bottomAt(this.ship.stageIdx), 0]),
        ),
        q: this.ship.q,
        com: b.com,
        v: b.v,
        w: b.w,
      },
      this.ship.body.id,
    );
  }
  /** A push from outside (staging reaction, debris collision) and what the collision broke. */
  hit(m: HitMsg) {
    if (this.ship.mode === "destroyed") return;
    if (this.ship.mode === "landed") {
      // At rest, a nudge does nothing; a blow, or the loss of something it stood on, and it has to find its feet again.
      if (
        this.ship.afloat() ||
        this.ship.pad?.held ||
        (!m.destroy &&
          !m.lost.length &&
          !m.dent &&
          len(m.dv) + len(m.dw) * this.ship.contact.reach < WAKES)
      ) {
        return;
      }
      this.ship.mode = "flight";
      this.ship.leaveRest();
      this.ship.meeting.quiet = true;
    }
    if (!this.ship.docked.dock) {
      this.ship.v = add(this.ship.v, m.dv);
      this.ship.w = add(this.ship.w, m.dw);
    }
    const at = `${m.speed.toFixed(1)} m/s`;
    if (m.destroy || m.dent || m.lost.length || m.speed > 0.3)
      this.ship.realTime();
    if (this.ship.survival) {
      if (this.ship.mode === "rails") this.ship.setEpoch();
      return;
    } // pushed about, never hurt
    if (m.destroy) {
      this.ship.mode = "destroyed";
      this.ship.say(
        `Vessel destroyed: struck by debris at ${at}. Backspace to reset.`,
      );
      this.ship.emit({ type: "destroyed", reason: "debris" });
      return;
    }
    const torn = this.breakOff(m.lost);
    if (torn.length)
      this.ship.say(`Debris hit at ${at}: ${torn.join(", ")} torn off`);
    else if (m.dent) {
      this.ship.strength = Math.max(0.4, this.ship.strength - 0.15);
      this.ship.alarm("damage", "damage:hull", "Hull dented");
      this.ship.leaks.hurt(1, -1);
      const what = this.jar(0.6, -1);
      this.ship.say(
        `Debris hit at ${at}: hull dented (airframe at ${Math.round(this.ship.strength * 100)}%)${what ? `, ${what} broken` : ""}`,
      );
    } else if (m.speed > 0.3) this.ship.say(`Bumped by debris at ${at}`);
    if (this.ship.mode === "rails") this.ship.setEpoch();
  }
  fault(i: number): Fix | null {
    const d =
      this.ship.broken.has(i) && this.ship.fitted(i)
        ? partDef(this.ship.def.parts[i].def)
        : null;
    return d && { kind: "part", part: i, name: breakName(d), job: menderOf(d) };
  }
  /** Broken, and not just its computer: nothing about it moves or runs. */
  idleBroken(i: number) {
    return (
      this.ship.broken.has(i) &&
      !isComputer(partDef(this.ship.def.parts[i].def))
    );
  }
  /** These stop working. Their names. */
  damage(parts: number[]) {
    for (const i of parts) {
      this.ship.broken.add(i);
      this.ship.alarm("damage", `damage:broken:${i}`, "Part broken");
    }
    if (parts.length) {
      this.ship.realTime();
      this.ship.emit({ type: "broken", parts });
    }
    return [
      ...new Set(
        parts.map((i) => breakName(partDef(this.ship.def.parts[i].def))),
      ),
    ].join(", ");
  }
  /**
   * A knock that dents the hull may break something. hard: how likely, 0..1; part: what was hit (-1: anything). A computer
   * takes a harder one, and the last is spared while nobody is aboard, as the ship would be lost.
   */
  jar(hard: number, part: number): string {
    const roll = seeded(this.ship.t, hard, ...this.ship.r);
    if (roll() >= hard) return "";
    const last =
      !this.ship.crew.manned &&
      this.ship.def.parts.filter(
        (p, i) => isComputer(partDef(p.def)) && this.ship.works(i),
      ).length < 2;
    const at = (i: number): number => {
      const d = partDef(this.ship.def.parts[i].def);
      return !this.ship.works(i) ||
        !canBreak(d) ||
        (isComputer(d) && (last || hard < 0.5))
        ? 0
        : isFlimsy(d) && this.ship.mods.get(i)?.deploy?.at > 0.2
          ? 4
          : isComputer(d)
            ? 0.5
            : 1;
    };
    const w = this.ship.def.parts.map((_, i) => at(i));
    const all = w.reduce((a, b) => a + b, 0);
    if (part >= 0 && w[part]) return this.damage([part]);
    let n = roll() * all;
    const i = all ? w.findIndex((x) => x > 0 && (n -= x) < 0) : -1;
    return i < 0 ? "" : this.damage([i]);
  }
  /** Panels and dishes left open bend when the wind gets strong. */
  bend() {
    if (this.ship.mode !== "flight" || !this.ship.body.atmosphere) return;
    const v = len(this.ship.airflow.overAir());
    if (0.5 * this.ship.breathing.air() * v * v < BEND_Q) return;
    const bent: number[] = [];
    for (const [i, s] of this.ship.mods) {
      const p = this.ship.def.parts[i];
      if (
        !(s.deploy?.at > 0.2) ||
        !this.ship.works(i) ||
        !isFlimsy(partDef(p.def))
      )
        continue;
      if (
        this.ship.def.fairings.some(
          (f) =>
            this.ship.attached(f.seg) &&
            p.pos[1] >= f.y0 &&
            p.pos[1] < f.y1 + f.nose &&
            Math.hypot(p.pos[0] - f.x, p.pos[2] - f.z) < f.r + 0.1,
        )
      ) {
        continue;
      }
      bent.push(i);
    }
    if (bent.length) {
      this.ship.say(
        `${this.damage(bent)} bent by the wind: fold it before flying fast. An engineer can mend it`,
      );
    }
  }
}
