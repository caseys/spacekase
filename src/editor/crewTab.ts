import { hired } from "../app/crewCommands";
import { LEVELS } from "../crew/skill";
import { anythingToWear, wardrobe } from "../crew/outfits";
import { BODIES } from "../sim/bodies";
import {
  ROLES,
  absence,
  joins,
  noSeat,
  awayOn,
  creamOn,
  doseOf,
  canPick,
  crewLevel,
  pickRole,
  crewMember,
  crewRecord,
  dismiss,
  emptySeats,
  fillSeats,
  seatOf,
  sitAt,
  swapCream,
  unseat,
  unseated,
  whyNot,
  isHired,
  roster,
  seating,
  setSeats,
  type CrewMember,
  type Pod,
} from "../crew/roster";
import { safeText } from "../vessel/partFile";
import type { Craft } from "../vessel/craft";
import { crewThumb } from "./thumbs";
import { Face } from "../ui/face";
import { holdMenu } from "../ui/holdMenu";
import { PartMenu, type MenuRow } from "../ui/partMenu";
import { CREAM_CUT, CREAM_DAYS, STAGES, stageOf } from "../science/radiation";

/**
 * The palette's Crew tab: the craft's seats at the top, everyone else below. Click someone to seat them
 * in the next free seat, click a seat to empty it, or drag either way (onto a taken seat, they swap).
 */
interface Host {
  craft(): Craft;
  /** Change the design (undoable) and redraw. */
  edit(f: (c: Craft) => void): void;
  info(html: string | null): void;
  toast(m: string): void;
}

export class CrewTab {
  readonly root = document.createElement("div");
  private drag: {
    id: string;
    ptr: number;
    x: number;
    y: number;
    on: boolean;
  } | null = null;
  private readonly ghost = new Image();
  private swallow = false;
  /** Where the page was pressed last: a menu opens there. */
  private readonly at = { x: 0, y: 0 };
  /** Whose clothes are being chosen. */
  private dressing: string | null = null;
  /** The cross that has been pressed once, and now asks. */
  private sure: HTMLElement | null = null;

  constructor(private readonly host: Host) {
    const r = this.root;
    r.className = "cr-pane";
    this.ghost.className = "pt-ghost";
    this.ghost.hidden = true;
    this.ghost.alt = "";
    document.body.append(this.ghost);
    r.addEventListener("click", (e) => {
      if (this.swallow) {
        this.swallow = false;
        return;
      }
      const b = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-crew],[data-cr]",
      );
      if (!b) return;
      if (b.dataset.cr === "hire") {
        void hired().then(
          (c) => {
            host.toast(joins(c));
            this.draw();
            r.querySelector(`.cr-list [data-crew="${c.id}"]`)?.scrollIntoView({
              block: "nearest",
            });
          },
          (e: Error) => host.toast(e.message),
        );
        return;
      }
      if (b.dataset.cr === "wear") {
        this.dressing = this.dressing === b.dataset.id ? null : b.dataset.id!;
        return this.draw();
      }
      if (b.dataset.cr === "job") {
        const id = b.dataset.id!;
        const role = b.dataset.role as CrewMember["role"];
        host.toast(pickRole(id, role));
        this.draw();
        return;
      }
      if (b.dataset.cr === "go") {
        if (this.sure !== b) {
          this.sure = b;
          b.textContent = "Sure?";
          b.style.cssText = "width:auto;padding:0 4px";
          return;
        }
        this.sure = null;
        dismiss(b.dataset.id!);
        host.info(null);
        this.draw();
        return;
      }
      if (b.dataset.cr === "cream") {
        host.toast(swapCream(b.dataset.id!));
        this.draw();
        return;
      }
      if (b.dataset.cr === "clear") return this.change(emptySeats);
      if (b.dataset.cr === "auto") return host.edit(fillSeats);
      const id = b.dataset.crew;
      if (!id) return;
      const no = whyNot(id);
      if (no) return host.toast(no);
      if (b.closest(".cr-seat")) return this.change((pods) => unseat(pods, id));
      this.change((pods) => {
        const pod = pods.find((p) => p.seats.includes(null));
        if (!pod) {
          host.toast(noSeat(pods));
          return false;
        }
        sitAt(pods, id, pod.part, pod.seats.indexOf(null));
      });
    });
    r.addEventListener("change", (e) => {
      const s = e.target as HTMLSelectElement;
      const c = this.dressing && crewMember(this.dressing);
      if (!c) return;
      wardrobe(c)
        .find((w) => w.at === s.dataset?.wear)
        ?.set(s.value);
      this.draw();
    });
    r.addEventListener("pointerover", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-crew]");
      host.info(t ? about(crewMember(t.dataset.crew!)) : null);
      const pic = t?.querySelector<HTMLElement>(".pt-img");
      clearTimeout(this.soon);
      if (pic && e.pointerType === "mouse")
        this.soon = window.setTimeout(() => this.play(pic), 250);
    });
    r.addEventListener("pointerleave", () => host.info(null));
    r.addEventListener("pointerdown", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-crew]");
      this.swallow = false;
      if (
        t &&
        e.pointerType === "mouse" &&
        e.button === 0 &&
        !absence(t.dataset.crew!)
      ) {
        this.drag = {
          id: t.dataset.crew!,
          ptr: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          on: false,
        };
      }
    });
    addEventListener(
      "pointerdown",
      (e: PointerEvent) => {
        Object.assign(this.at, { x: e.clientX, y: e.clientY });
        // A press anywhere else, and the cross is a cross again.
        if (this.sure && e.target !== this.sure) {
          this.sure.textContent = "×";
          this.sure.style.cssText = "";
          this.sure = null;
        }
      },
      true,
    );
    addEventListener("pointermove", (e: PointerEvent) => {
      const d = this.drag;
      if (e.pointerId !== d?.ptr) return;
      if (!d.on) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return;
        d.on = true;
        crewThumb(crewMember(d.id)!).then(
          (u) => {
            this.ghost.src = u;
          },
          () => {},
        );
        this.ghost.hidden = false;
      }
      this.ghost.style.transform = `translate(${e.clientX - 36}px, ${e.clientY - 36}px)`;
      const over = seatUnder(e);
      r.querySelectorAll(".cr-seat").forEach((s) =>
        s.classList.toggle("over", s === over),
      );
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (e.pointerId !== d?.ptr) return;
      this.drag = null;
      this.ghost.hidden = true;
      if (!d.on) return;
      this.swallow = true;
      setTimeout(() => {
        this.swallow = false;
      }, 50);
      const seat = e.type === "pointerup" ? seatUnder(e) : null;
      this.change((pods) => {
        if (seat) sitAt(pods, d.id, +seat.dataset.pod!, +seat.dataset.seat!);
        else if (seatOf(pods, d.id))
          unseat(pods, d.id); // dragged out of the capsule
        else return false;
      });
    };
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  }
  private change(f: (pods: Pod[]) => boolean | void) {
    const pods = seating(this.host.craft());
    if (f(pods) === false) return this.draw();
    this.host.edit((c) => setSeats(c, pods));
  }

  /** The menu of somebody in a seat, at a point of the screen: another seat, or out of it. What they wear and the like is this tab's. */
  private menu(id: string, x: number, y: number) {
    PartMenu.shared.show(x, y, () => {
      const pods = seating(this.host.craft());
      const c = crewMember(id)!;
      // Several pods of a kind are told apart by number.
      const podName = (p: Pod) => {
        const like = pods.filter((o) => o.name === p.name);
        return like.length > 1 ? `${p.name} ${like.indexOf(p) + 1}` : p.name;
      };
      const seats = pods.flatMap((p) =>
        p.seats.map((who, i) => ({
          id: `${p.part}:${i}`,
          who,
          name: [
            i ? `Seat ${i + 1}` : "Controls",
            ...(who && who !== id ? [crewMember(who)!.name] : []),
            ...(pods.length > 1 ? [podName(p)] : []),
          ].join(" · "),
        })),
      );
      const now = seats.find((s) => s.who === id);
      const rows: MenuRow[] = [];
      if (now && seats.length > 1)
        rows.push({
          kind: "choice",
          label: "Seat",
          value: now.id,
          options: seats,
          set: (to) => this.sit(id, to),
        });
      if (now)
        rows.push({
          kind: "button",
          label: "Leave the seat",
          act: () => {
            PartMenu.shared.hide();
            this.sit(id, null);
          },
        });
      return {
        title: c.name,
        sub: `${ROLES[c.role].name}, level ${crewLevel(id)}`,
        rows,
      };
    });
  }
  /** Into that seat ("part:seat"; whoever is in it takes theirs), or out of their own. */
  private sit(id: string, to: string | null) {
    this.change((pods) => {
      if (!seatOf(pods, id)) return false;
      if (!to) return unseat(pods, id);
      const [part, i] = to.split(":").map(Number);
      sitAt(pods, id, part, i);
    });
  }
  /** Who sits in these parts, for the part's own controls: a button each, to their menu. */
  rowsOf(parts: { id: number }[]): MenuRow[] {
    return seating(this.host.craft())
      .filter((p) => parts.some((x) => x.id === p.part))
      .flatMap((p): MenuRow[] => {
        const who = p.seats.flatMap((id, i) => (id ? [{ id, i }] : []));
        if (!who.length) return [{ kind: "info", text: "Nobody in it" }];
        return who.map(({ id, i }) => ({
          kind: "button",
          label: `${crewMember(id)!.name}${i ? "" : ", at the controls"}`,
          act: () => this.menu(id, this.at.x, this.at.y),
        }));
      });
  }

  /** What somebody wears, once their hanger has been clicked. */
  private wardrobe() {
    const c = this.dressing ? crewMember(this.dressing) : undefined;
    if (!c) return "";
    const rows = wardrobe(c)
      .map(
        (w) =>
          `<label>${w.title}<select data-wear="${w.at}"><option value="">${w.none}</option>${w.all
            .map(
              (x) =>
                `<option value="${x.id}"${x.id === w.now ? " selected" : ""}>${x.name}</option>`,
            )
            .join("")}</select></label>`,
      )
      .join("");
    return `<div class="cr-pick cr-dress"><span>What ${safeText(c.name)} wears</span>${rows}<button data-cr="wear" data-id="${safeText(c.id)}">Done</button></div>`;
  }

  private soon = 0;
  /** Their moving picture, over the still one. */
  private play(at: HTMLElement) {
    const id = at.querySelector<HTMLElement>("[data-face]")?.dataset.face;
    const who = id ? crewMember(id) : undefined;
    if (who && !at.querySelector("canvas")) at.append(new Face(who).el);
  }

  draw() {
    const pods = seating(this.host.craft());
    const top = this.root.querySelector(".cr-list")?.scrollTop ?? 0;
    const face = (c: CrewMember) =>
      `<span class="pt-img"><img alt="" data-face="${safeText(c.id)}"></span>`;
    const job = (c: CrewMember) => `${ROLES[c.role].name} · ${crewLevel(c.id)}`;
    const wear = (c: CrewMember) =>
      anythingToWear()
        ? `<em class="cr-wear${this.dressing === c.id ? " on" : ""}" data-cr="wear" data-id="${safeText(c.id)}" title="What ${safeText(c.name)} wears">${HANGER}</em>`
        : "";
    const cream = (c: CrewMember) =>
      c.guest
        ? ""
        : `<em class="cr-cream${creamOn(c.id) ? " on" : ""}" data-cr="cream" data-id="${safeText(c.id)}" title="Radiation cream, SPF 500: ${creamOn(c.id) ? "on (click to wash off)" : "click to put on"}">SPF</em>`;
    const seats = pods
      .map(
        (p) =>
          `<div class="cr-hd"><b>${p.name}</b><span>${p.seats.filter(Boolean).length} of ${p.seats.length} seats</span></div><div class="cr-seats">${p.seats
            .map((id, i) => {
              const c = id ? crewMember(id) : undefined;
              const at = `data-pod="${p.part}" data-seat="${i}"`;
              return c
                ? `<div class="cr-seat" ${at}><button class="part" data-crew="${safeText(c.id)}" title="Click to empty this seat, right-click for another">${face(c)}<b>${safeText(c.name)}</b><i>${i ? job(c) : "At the controls"}</i>${wear(c)}${cream(c)}</button></div>`
                : `<div class="cr-seat empty" ${at}><span>${i ? "Empty" : "Empty<br>controls"}</span></div>`;
            })
            .join("")}</div>`,
      )
      .join("");
    this.root.innerHTML = `${seats || '<div class="cr-none">This craft has no seats. Add a crew capsule from the Parts tab.</div>'}
      ${pods.length ? `<div class="cr-acts"><button data-cr="auto">Fill seats</button><button data-cr="clear">Empty all</button></div>` : ""}
      ${this.wardrobe()}
      ${roster()
        .filter((c) => canPick(c) && !awayOn(c.id))
        .map(
          (c) =>
            `<div class="cr-pick"><span>${safeText(c.name)} can pick a job</span>${(["pilot", "engineer", "scientist"] as const).map((r) => `<button data-cr="job" data-id="${safeText(c.id)}" data-role="${r}" title="${ROLES[r].can}">${ROLES[r].name}</button>`).join("")}</div>`,
        )
        .join("")}
      <div class="cr-hd"><b>Available</b><button data-cr="hire" title="A new recruit, made up on the spot">Hire</button></div>
      <div class="cr-list">${unseated(pods)
        .map(
          (c) =>
            `<button class="part${absence(c.id) ? " cr-away" : ""}" data-crew="${safeText(c.id)}">${face(c)}<b>${safeText(c.name)}</b><i>${safeText(absence(c.id) ?? job(c))}</i>${awayOn(c.id) ? "" : wear(c) + cream(c)}${isHired(c.id) && !awayOn(c.id) ? `<em data-cr="go" data-id="${safeText(c.id)}" title="Let ${safeText(c.name)} go">×</em>` : ""}</button>`,
        )
        .join("")}</div>`;
    for (const b of this.root.querySelectorAll<HTMLElement>(
      ".cr-seat [data-crew]",
    ))
      holdMenu(b, (x, y) => this.menu(b.dataset.crew!, x, y));
    for (const at of this.root.querySelectorAll<HTMLElement>(
      ".cr-seat .pt-img",
    ))
      this.play(at); // those aboard are alive; the others when pointed at
    for (const img of this.root.querySelectorAll<HTMLImageElement>(
      "[data-face]",
    )) {
      crewThumb(crewMember(img.dataset.face!)!).then(
        (u) => {
          img.src = u;
          img.closest(".part")?.classList.add("ready");
        },
        () => {
          /* the name will do */
        },
      );
    }
    this.root.querySelector(".cr-list")!.scrollTop = top;
  }
}
const HANGER =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6.3 4.6a1.8 1.8 0 1 1 2.5 1.6c-.5.2-.8.6-.8 1.1L14 11.6c.6.5.3 1.4-.5 1.4h-11c-.8 0-1.1-.9-.5-1.4L8 7.3"/></svg>';
const seatUnder = (e: PointerEvent) =>
  document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest(".cr-seat") as HTMLElement | null;
function about(c: CrewMember | undefined): string | null {
  if (!c) return null;
  const r = crewRecord(c.id);
  const n = (k: number, one: string) =>
    k ? [`${k} ${one}${k > 1 ? "s" : ""}`] : [];
  const did = [
    ...n(r.evas, "spacewalk"),
    ...n(r.flags, "flag"),
    ...n(r.samples, "sample"),
    ...n(r.reports, "report"),
  ].join(" · ");
  const xp = r.xp ?? 0;
  const level = crewLevel(c.id);
  const next = LEVELS[level];
  const been = Object.keys(r.done ?? {})
    .map((b) => BODIES[+b]?.name)
    .filter(Boolean);
  return `<b>${safeText(c.name)} · ${ROLES[c.role].name}, level ${level}</b><span>${next ? `${Math.floor(xp)} of ${next} experience to level ${level + 1}` : "As good as they get"}${been.length ? ` · learned at ${been.join(", ")}` : ""}</span>${doseOf(c.id) >= 1 ? `<span>Radiation: ${Math.round(doseOf(c.id))}% of the limit${stageOf(doseOf(c.id)) ? `, ${STAGES[stageOf(doseOf(c.id))].toLowerCase()}` : ""}</span>` : ""}<span>${ROLES[c.role].can}</span><span>${creamOn(c.id) ? `Radiation cream, SPF 500, is on: ${Math.round(CREAM_CUT * 100)}% less radiation for ${CREAM_DAYS} days of flying, then it is gone.` : `The SPF mark puts on radiation cream, SPF 500: ${Math.round(CREAM_CUT * 100)}% less radiation for ${CREAM_DAYS} days of flying. It smells of coconut.`}</span><span class="dim">${safeText(c.bio)}</span>${did ? `<span>${did}</span>` : ""}`;
}
