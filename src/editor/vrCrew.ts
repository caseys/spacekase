import { audio } from "../audio/engine";
import {
  GEAR,
  OUTFITS,
  PLACES,
  anythingToWear,
  type WearAt,
} from "../crew/outfits";
import {
  ROLES,
  awayOn,
  canPick,
  crewLevel,
  crewMember,
  crewRecord,
  dismiss,
  doseOf,
  hire,
  isHired,
  pickRole,
  restFor,
  resting,
  roster,
  seating,
  setLook,
  setSeats,
  type CrewMember,
  type Pod,
} from "../crew/roster";
import { LEVELS } from "../crew/skill";
import { inWorld } from "../plugins/manifests";
import { INK, MUTE } from "../render/vrGlass";
import type { Aim } from "../render/vrPanel";
import type { Craft, CraftPart } from "../vessel/craft";
import { crewPicture } from "./thumbs";
import { DOTS, pictured, type Shell } from "./vrDrum";
import { VrScreen, type ScreenHost } from "./vrScreen";

const PER = 6;
const SEATS = 8;
const TITLES: Record<WearAt, string> = {
  head: "Head",
  chest: "Chest",
  back: "Back",
};
const face = (c: CrewMember) =>
  pictured(
    `crew:${c.id}:${c.role}:${c.outfit ?? ""}:${c.gear?.join() ?? ""}`,
    () => crewPicture(c),
  );
const job = (c: CrewMember) =>
  `${ROLES[c.role].name} · level ${crewLevel(c.id)}`;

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
    if (awayOn(id)) return this.say(`${c.name} is away on ${awayOn(id)}`);
    if (resting(id)) {
      const d = restFor(id);
      return this.say(`${c.name} rests for ${d} more day${d === 1 ? "" : "s"}`);
    }
    const pods = this.pods();
    if (!pods.length) return this.say("No seats: add a crew capsule");
    const s = this.seat;
    const pod =
      pods.find((p) => p.part === s?.part) ??
      pods.find((p) => p.seats.includes(null));
    if (!pod) {
      this.show(0);
      return this.say("Every seat is taken: pick one first");
    }
    const i = pod.part === s?.part ? s.i : pod.seats.indexOf(null);
    const { part } = pod;
    this.change((all) => {
      const was = all.find((p) => p.seats.includes(id));
      const to = all.find((p) => p.part === part)!;
      const had = to.seats[i];
      if (was) was.seats[was.seats.indexOf(id)] = had; // they swap
      to.seats[i] = id;
    });
    this.seat = null;
    this.who = id;
    this.say(
      this.aboard()[0] === id ? `You are ${c.name}` : `${c.name} is coming`,
    );
  }
  private free() {
    const used = new Set(this.aboard());
    const busy = (c: CrewMember) => +(!!awayOn(c.id) || resting(c.id));
    return roster()
      .filter((c) => !used.has(c.id))
      .sort((a, b) => busy(a) - busy(b));
  }

  // ---- The panes -------------------------------------------------------------------------------------------------
  update(dt: number) {
    this.spin(dt);
    this.drawSeats();
    this.drawFree();
    this.drawWho();
    this.strip.group.visible = this.saying();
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
          40,
          MUTE,
          "center",
        );
        return;
      }
      const w = (DOTS - 56 - 54) / 4;
      const h = (p.H - 108 - 146 - 18) / 2;
      some.forEach((s, n) => {
        const x = 28 + (n % 4) * (w + 18);
        const y = 108 + Math.floor(n / 4) * (h + 18);
        const on = seat?.part === s.part && seat.i === s.i;
        p.card(x, y, w, h, on);
        const c = s.id ? crewMember(s.id) : undefined;
        const pic = pics[n];
        const k = h - 120;
        if (pic) p.g.drawImage(pic, x + (w - k) / 2, y + 8, k, k);
        const name = c ? (c.id === you ? "You" : c.name) : "Empty";
        const color = c ? INK : MUTE;
        p.text(name, x + w / 2, y + h - 84, 36, color, "center", true, w - 20);
        const under =
          c?.id === you
            ? c.name
            : s.i === 0
              ? "At the controls"
              : c
                ? job(c)
                : s.pod;
        p.text(under, x + w / 2, y + h - 38, 26, MUTE, "center", false, w - 20);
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
        y: p.H - 28 - 100,
        w: b,
        h: 100,
      });
      const here = all.find((s) => s.part === seat?.part && s.i === seat.i);
      p.button(
        {
          ...at(0),
          act: here?.id
            ? () =>
                this.change((x) => {
                  x.find((q) => q.part === here.part)!.seats[here.i] = null;
                })
            : undefined,
        },
        "Leave behind",
      );
      p.button(
        {
          ...at(1),
          act: () =>
            this.host.bench.edit((c) => {
              delete c.crew;
            }),
        },
        "Fill seats",
      );
      p.button(
        {
          ...at(2),
          act: () =>
            this.change((x) => {
              for (const q of x) q.seats.fill(null);
            }),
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
      under: awayOn(c.id)
        ? `On ${awayOn(c.id)}`
        : resting(c.id)
          ? `Resting · ${restFor(c.id)} d`
          : job(c),
      img: face(c),
      dim: !!awayOn(c.id) || resting(c.id),
      id: c.id,
    }));
    const key = tiles.map((t) => [t.id, t.name, t.under, !!t.img]);
    p.paint(JSON.stringify(["free", page, pages, key]), () => {
      this.title(p, "Available");
      p.text(`${page + 1} of ${pages}`, DOTS - 270, 60, 32, MUTE, "right");
      p.button(
        {
          x: DOTS - 28 - 210,
          y: 16,
          w: 210,
          h: 78,
          act: () => {
            const c = hire();
            this.say(`${c.name} joins as ${ROLES[c.role].name.toLowerCase()}`);
          },
        },
        "Hire",
      );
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
    const key = [c, seated, aboard[0], dose, xp, !!pic, this.sure];
    p.paint(JSON.stringify(["who", key]), () => {
      if (!c) return this.title(p, "Nobody is picked");
      this.title(p, c.name, c.id === aboard[0] ? "You" : "");
      p.card(28, 108, DOTS - 56, 440);
      if (pic) p.g.drawImage(pic, 48, 128, 400, 400);
      p.text(job(c), 480, 166, 42, INK, "left", true, 740);
      const next = LEVELS[crewLevel(c.id)];
      const far = next ? `${xp} of ${next} experience` : "As good as they get";
      const sick = dose >= 1 ? ` · radiation ${dose}% of the limit` : "";
      p.text(far + sick, 480, 222, 30, MUTE, "left", false, 740);
      const y = this.wrap(p, ROLES[c.role].can, 480, 284, 32, 44);
      this.wrap(p, c.bio, 480, y + 8, 30, 47, MUTE);
      this.clothes(p, c);
      const w = (DOTS - 56 - 36) / 3;
      const low = { y: p.H - 28 - 110, w, h: 110 };
      if (canPick(c) && !awayOn(c.id))
        (["pilot", "engineer", "scientist"] as const).forEach((r, i) =>
          p.button(
            {
              ...low,
              x: 28 + i * (w + 18),
              act: () => {
                pickRole(c.id, r);
                this.say(`${c.name}: ${ROLES[r].name.toLowerCase()}`);
              },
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
          this.sure ? "They leave for good" : "",
        );
    });
  }
  /** What they wear: each press is the next thing there is for that place. */
  private clothes(p: (typeof this.panes)[number], c: CrewMember) {
    if (!anythingToWear()) return;
    const w = (DOTS - 56 - 54) / 4;
    const rows = [
      {
        title: "Suit",
        none: "Their own",
        now: c.outfit,
        all: [...OUTFITS.values()],
        set: (id?: string) => setLook(c.id, { outfit: id ?? "" }),
      },
      ...PLACES.map((at) => ({
        title: TITLES[at],
        none: "Nothing",
        now: (c.gear ?? []).find((g) => GEAR.get(g)?.at === at),
        all: [...GEAR.values()].filter(
          (g) => g.at === at && (inWorld(g.plugin) || c.gear?.includes(g.id)),
        ),
        set: (id?: string) =>
          setLook(c.id, {
            gear: [
              ...(c.gear ?? []).filter((g) => GEAR.get(g)?.at !== at),
              ...(id ? [id] : []),
            ],
          }),
      })),
    ];
    rows
      .filter((r) => r.all.length)
      .forEach(({ title, none, now, all, set }, i) => {
        const ids = [
          undefined,
          ...[...all]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((x) => x.id),
        ];
        const next = ids[(ids.indexOf(now) + 1) % ids.length];
        p.button(
          { x: 28 + i * (w + 18), y: 566, w, h: 170, act: () => set(next) },
          all.find((x) => x.id === now)?.name ?? none,
          title,
        );
      });
  }
}
