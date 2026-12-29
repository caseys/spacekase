import { hired } from "../app/crewCommands";
import { audio } from "../audio/engine";
import { anythingToWear, wardrobe } from "../crew/outfits";
import {
  ROLES,
  absence,
  joins,
  noSeat,
  awayOn,
  canPick,
  creamOn,
  crewLevel,
  crewMember,
  crewRecord,
  dismiss,
  doseOf,
  emptySeats,
  fillSeats,
  isHired,
  pickRole,
  seating,
  setSeats,
  sitAt,
  swapCream,
  unseat,
  unseated,
  whyNot,
  type CrewMember,
  type Pod,
} from "../crew/roster";
import { LEVELS } from "../crew/skill";
import { INK, MUTE, SMALL } from "../render/vrGlass";
import type { Aim } from "../render/vrPanel";
import type { Craft, CraftPart } from "../vessel/craft";
import { crewPicture } from "./thumbs";
import { DOTS, pictured, type Shell } from "./vrDrum";
import { VrScreen, type ScreenHost } from "./vrScreen";

const PER = 6;
const SEATS = 6;
/** How high a key is that has a second line that can be read (Glass.button), dots. */
const KEY = 132;
const face = (c: CrewMember) =>
  pictured(
    `crew:${c.id}:${c.role}:${c.outfit ?? ""}:${c.gear?.join() ?? ""}`,
    () => crewPicture(c),
  );
const job = (c: CrewMember) => `${ROLES[c.role].name} · lv ${crewLevel(c.id)}`;

/** All who fly it, the player first. */
export const aboard = (c: Craft): string[] =>
  seating(c).flatMap((p) => p.seats.filter((x) => x !== null));

/** The palette for who flies: the seats, who else there is, and the one that is picked. The first in a seat is the player. */
export class VrCrew extends VrScreen {
  private page = 0;
  /** The seat that is picked. */
  private seat: { part: number; i: number } | null = null;
  private who: string | null = null;
  /** Letting them go has been pressed once. */
  private sure = false;
  constructor(shell: Shell, host: ScreenHost) {
    super(shell, "Crew", host);
  }
  private pods() {
    return seating(this.host.bench.state().craft);
  }
  private aboard() {
    return aboard(this.host.bench.state().craft);
  }
  lit() {
    return new Set(this.pods().map((p) => p.part));
  }
  /** Someone in the room was picked. */
  meet(id: string) {
    this.who = id;
    this.sure = false;
    this.show(2);
  }
  /** A capsule: whoever is picked sits there, else it is its first empty seat that is. */
  touch(p: CraftPart) {
    const pods = this.pods();
    const pod = pods.find((x) => x.part === p.id);
    if (!pod) return;
    const free = Math.max(0, pod.seats.indexOf(null));
    this.seat = { part: pod.part, i: free };
    const { who } = this;
    if (who && pods.some((x) => x.seats.includes(who)))
      if (pod.seats.includes(who)) this.show(0);
      else this.sit(who);
    else this.show(1);
  }
  leaf(way: number) {
    const seats = this.pods().reduce((n, p) => n + p.seats.length, 0);
    const all = [
      Math.ceil(seats / SEATS),
      Math.ceil(this.free().length / PER),
      1,
    ][this.pane];
    this.page = (this.page + way + all) % Math.max(1, all);
  }
  override turn(way: number) {
    super.turn(way);
    this.page = 0;
    this.sure = false;
  }
  protected takes(far: number, id: string): Aim {
    return { far, press: () => this.sit(id) };
  }

  // ---- Who sits where --------------------------------------------------------------------------------------------
  private change(f: (pods: Pod[]) => void) {
    const pods = this.pods();
    f(pods);
    this.host.bench.edit((c) => setSeats(c, pods));
    audio.play("ed_attach", { bus: "ui" });
  }
  private sit(id: string) {
    const c = crewMember(id);
    if (!c) return;
    const no = whyNot(id);
    if (no) return this.say(no);
    const pods = this.pods();
    const s = this.seat;
    const pod =
      pods.find((p) => p.part === s?.part) ??
      pods.find((p) => p.seats.includes(null));
    if (!pod) {
      if (pods.length) this.show(0);
      return this.say(noSeat(pods));
    }
    const i = pod.part === s?.part ? s.i : pod.seats.indexOf(null);
    const { part } = pod;
    this.change((all) => sitAt(all, id, part, i));
    this.seat = null;
    this.who = id;
    this.say(
      this.aboard()[0] === id ? `You are ${c.name}` : `${c.name} is coming`,
    );
  }
  private free() {
    return unseated(this.pods());
  }

  // ---- The panes -------------------------------------------------------------------------------------------------
  update(dt: number) {
    this.spin(dt);
    this.drawSeats();
    this.drawFree();
    this.drawWho();
  }
  private drawSeats() {
    const p = this.panes[0];
    const pods = this.pods();
    const all = pods.flatMap((pod) =>
      pod.seats.map((id, i) => ({ part: pod.part, pod: pod.name, i, id })),
    );
    const you = this.aboard()[0];
    const pages = Math.max(1, Math.ceil(all.length / SEATS));
    const page = this.pane === 0 ? Math.min(this.page, pages - 1) : 0;
    const some = all.slice(page * SEATS, (page + 1) * SEATS);
    const pics = some.map((s) => {
      const c = s.id ? crewMember(s.id) : undefined;
      return c ? face(c) : null;
    });
    const got = pics.filter(Boolean).length;
    const { seat } = this;
    p.paint(JSON.stringify(["seats", all, page, got, seat]), () => {
      const taken = all.filter((s) => s.id).length;
      this.title(
        p,
        "Who’s coming?",
        all.length ? `${taken} of ${all.length} seats` : "",
      );
      if (!all.length) {
        p.text(
          "No seats. Add a crew capsule in Build",
          DOTS / 2,
          p.H / 2,
          SMALL,
          MUTE,
          "center",
        );
        return;
      }
      const w = (DOTS - 56 - 36) / 3;
      const h = (p.H - 108 - 174 - 18) / 2;
      some.forEach((s, n) => {
        const x = 28 + (n % 3) * (w + 18);
        const y = 108 + Math.floor(n / 3) * (h + 18);
        const on = seat?.part === s.part && seat.i === s.i;
        p.card(x, y, w, h, on);
        const c = s.id ? crewMember(s.id) : undefined;
        const pic = pics[n];
        const k = h - 130;
        if (pic) p.g.drawImage(pic, x + (w - k) / 2, y + 8, k, k);
        const name = c ? (c.id === you ? "You" : c.name) : "Empty";
        const color = c ? INK : MUTE;
        const [cx, most] = [x + w / 2, w - 16];
        p.text(name, cx, y + h - 90, SMALL, color, "center", true, most);
        const under =
          c?.id === you
            ? c.name
            : c
              ? job(c)
              : s.i === 0
                ? "At the controls"
                : s.pod;
        p.text(under, cx, y + h - 36, SMALL, MUTE, "center", false, most);
        p.spots.push({
          x,
          y,
          w,
          h,
          act: () => {
            if (s.id) this.who = s.id;
            this.sure = false;
            if (on || !s.id) this.show(s.id ? 2 : 1);
            this.seat = { part: s.part, i: s.i };
          },
        });
      });
      const b = (DOTS - 56 - 36) / 3;
      const at = (i: number) => ({
        x: 28 + i * (b + 18),
        y: p.H - 28 - 110,
        w: b,
        h: 110,
      });
      const here = all.find((s) => s.part === seat?.part && s.i === seat.i);
      p.button(
        {
          ...at(0),
          act: here?.id
            ? () => this.change((x) => unseat(x, here.id!))
            : undefined,
        },
        "Leave behind",
      );
      p.button(
        {
          ...at(1),
          act: () => this.host.bench.edit(fillSeats),
        },
        "Fill seats",
      );
      p.button(
        {
          ...at(2),
          act: () => this.change(emptySeats),
        },
        "Empty all",
      );
    });
  }
  private drawFree() {
    const p = this.panes[1];
    const all = this.free();
    const pages = Math.max(1, Math.ceil(all.length / PER));
    const page = this.pane === 1 ? Math.min(this.page, pages - 1) : 0;
    const some = all.slice(page * PER, (page + 1) * PER);
    const tiles = some.map((c) => ({
      name: c.name,
      under: absence(c.id) ?? job(c),
      img: face(c),
      dim: !!absence(c.id),
      id: c.id,
    }));
    const key = tiles.map((t) => [t.id, t.name, t.under, !!t.img]);
    p.paint(JSON.stringify(["free", page, pages, key]), () => {
      this.title(p, "Available");
      const n = `${page + 1} of ${pages}`;
      p.text(n, DOTS - 270, 60, SMALL, MUTE, "right");
      p.button(
        {
          x: DOTS - 28 - 210,
          y: 14,
          w: 210,
          h: 86,
          act: () => {
            void hired().then(
              (c) => this.say(joins(c)),
              (e: Error) => this.say(e.message),
            );
          },
        },
        "",
      );
      // (a key this low would have its word too small)
      p.text("Hire", DOTS - 133, 57, SMALL, INK, "center", true);
      this.tiles(p, tiles, 28);
    });
  }
  private drawWho() {
    const p = this.panes[2];
    const aboard = this.aboard();
    const c = crewMember(this.who ?? aboard[0] ?? "");
    const pic = c && face(c);
    const seated = !!c && aboard.includes(c.id);
    const dose = c ? Math.round(doseOf(c.id)) : 0;
    const xp = c ? Math.floor(crewRecord(c.id).xp ?? 0) : 0;
    const cream = !!c && creamOn(c.id);
    const key = [c, seated, aboard[0], dose, xp, !!pic, this.sure, cream];
    p.paint(JSON.stringify(["who", key]), () => {
      if (!c) return this.title(p, "Nobody is picked");
      this.title(p, c.name, c.id === aboard[0] ? "You" : "");
      p.card(28, 108, DOTS - 56, 608);
      if (pic) p.g.drawImage(pic, 48, 124, 270, 270);
      p.text(job(c), 350, 170, 50, INK, "left", true, 880);
      const next = LEVELS[crewLevel(c.id)];
      const far = next ? `${xp} of ${next} experience` : "As good as they get";
      p.text(far, 350, 240, SMALL, MUTE, "left", false, 880);
      if (dose >= 1)
        p.text(`Radiation ${dose}% of the limit`, 350, 310, SMALL, MUTE);
      const y = this.wrap(p, ROLES[c.role].can, 56, 430, SMALL, 52);
      this.wrap(p, c.bio, 56, y + 8, SMALL, 52, MUTE);
      this.clothes(p, c);
      // Three jobs to pick from want a fourth place for the cream.
      const picks = canPick(c) && !awayOn(c.id);
      const keys = picks ? 4 : 3;
      const w = (DOTS - 56 - 18 * (keys - 1)) / keys;
      const low = { y: p.H - 28 - KEY, w, h: KEY };
      if (!c.guest && !awayOn(c.id))
        p.button(
          {
            ...low,
            x: 28 + (keys - 1) * (w + 18),
            act: () => {
              this.sure = false;
              this.say(swapCream(c.id));
            },
          },
          "SPF 500",
          cream ? "Cream is on" : "Put cream on",
          cream ? "on" : undefined,
        );
      if (picks)
        (["pilot", "engineer", "scientist"] as const).forEach((r, i) =>
          p.button(
            {
              ...low,
              x: 28 + i * (w + 18),
              act: () => this.say(pickRole(c.id, r)),
            },
            ROLES[r].name,
            "Pick this job",
          ),
        );
      else if (isHired(c.id) && !seated && !awayOn(c.id))
        p.button(
          {
            ...low,
            x: 28,
            act: () => {
              if (!this.sure) return void (this.sure = true);
              this.sure = false;
              this.who = null;
              dismiss(c.id);
              this.say(`${c.name} has left the agency`);
            },
          },
          this.sure ? "Sure?" : "Let them go",
          this.sure ? "For good" : "",
        );
    });
  }
  /** What they wear: each press is the next thing there is for that place. */
  private clothes(p: (typeof this.panes)[number], c: CrewMember) {
    if (!anythingToWear()) return;
    const shown = wardrobe(c);
    // Suits have the long names: with four keys, theirs is the wide one.
    const room = DOTS - 56 - 18 * (shown.length - 1);
    const suit = shown.length === 4 ? 384 : room / shown.length;
    const rest = (room - suit) / (shown.length - 1 || 1);
    shown.forEach(({ title, none, now, all, set }, i) => {
      const ids = [undefined, ...all.map((x) => x.id)];
      const next = ids[(ids.indexOf(now) + 1) % ids.length];
      const x = i ? 28 + suit + 18 + (i - 1) * (rest + 18) : 28;
      p.button(
        {
          x,
          y: 730,
          w: i ? rest : suit,
          h: KEY,
          act: () => ((this.sure = false), set(next)),
        },
        all.find((x) => x.id === now)?.name ?? none,
        title,
      );
    });
  }
}
