import { hired } from "../app/crewCommands";
import { LEVELS } from "../crew/skill";
import {
  GEAR,
  OUTFITS,
  PLACES,
  anythingToWear,
  type WearAt,
} from "../crew/outfits";
import { BODIES } from "../sim/bodies";
import {
  ROLES,
  awayOn,
  creamOn,
  setCream,
  doseOf,
  restFor,
  resting,
  canPick,
  crewLevel,
  pickRole,
  setLook,
  crewMember,
  crewRecord,
  dismiss,
  isHired,
  roster,
  seating,
  setSeats,
  type CrewMember,
  type Pod,
} from "../crew/roster";
import { inWorld } from "../plugins/manifests";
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
            host.toast(
              `${c.name} joins as ${ROLES[c.role].name.toLowerCase()}`,
            );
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
        pickRole(id, role);
        host.toast(
          `${crewMember(id)!.name} is now ${role === "engineer" ? "an" : "a"} ${ROLES[role].name.toLowerCase()}`,
        );
        this.draw();
        return;
      }
      if (b.dataset.cr === "go") {
        dismiss(b.dataset.id!);
        host.info(null);
        this.draw();
        return;
      }
      if (b.dataset.cr === "cream") {
        const who = b.dataset.id!;
        setCream(who, !creamOn(who));
        host.toast(
          creamOn(who)
            ? `${crewMember(who)?.name} smells of coconut: radiation cream, SPF 500, on`
            : `${crewMember(who)?.name} washes the cream off`,
        );
        this.draw();
        return;
      }
      if (b.dataset.cr === "clear") {
        return this.change((pods) => {
          for (const p of pods) p.seats.fill(null);
        });
      }
      if (b.dataset.cr === "auto") {
        return host.edit((c) => {
          delete c.crew;
        });
      }
      const id = b.dataset.crew;
      if (!id) return;
      if (resting(id) && !awayOn(id)) {
        return host.toast(
          `${crewMember(id)?.name} took too much radiation, and rests for ${restFor(id)} more day${restFor(id) === 1 ? "" : "s"}`,
        );
      }
      if (awayOn(id))
        return host.toast(`${crewMember(id)?.name} is away on ${awayOn(id)}`);
      if (b.closest(".cr-seat")) {
        return this.change((pods) => {
          const at = find(pods, id);
          if (at) at.pod.seats[at.i] = null;
        });
      }
      this.change((pods) => {
        const pod = pods.find((p) => p.seats.includes(null));
        if (!pod) {
          host.toast(
            pods.length
              ? "Every seat is taken: click one to empty it"
              : "No seats: add a crew capsule",
          );
          return false;
        }
        pod.seats[pod.seats.indexOf(null)] = id;
      });
    });
    r.addEventListener("change", (e) => {
      const s = e.target as HTMLSelectElement;
      const at = s.dataset?.wear;
      const c = this.dressing && crewMember(this.dressing);
      if (!at || !c) return;
      if (at === "suit") setLook(c.id, { outfit: s.value });
      else {
        setLook(c.id, {
          gear: [
            ...(c.gear ?? []).filter((g) => GEAR.get(g)?.at !== at),
            ...(s.value ? [s.value] : []),
          ],
        });
      }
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
        !awayOn(t.dataset.crew!) &&
        !resting(t.dataset.crew!)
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
      (e: PointerEvent) =>
        Object.assign(this.at, { x: e.clientX, y: e.clientY }),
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
        const from = find(pods, d.id);
        if (seat) {
          const pod = pods.find((p) => p.part === +seat.dataset.pod!)!;
          const i = +seat.dataset.seat!;
          const was = pod.seats[i];
          if (from) from.pod.seats[from.i] = was;
          pod.seats[i] = d.id;
        } else if (from) {
          from.pod.seats[from.i] = null; // dragged out of the capsule
        } else return false;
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
      const from = find(pods, id);
      if (!from) return false;
      from.pod.seats[from.i] = null;
      if (!to) return;
      const [part, i] = to.split(":").map(Number);
      const pod = pods.find((p) => p.part === part)!;
      from.pod.seats[from.i] = pod.seats[i];
      pod.seats[i] = id;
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
    const pick = (
      at: string,
      name: string,
      none: string,
      all: { id: string; name: string }[],
      now: string | undefined,
    ) =>
      !all.length
        ? ""
        : `<label>${name}<select data-wear="${at}"><option value="">${none}</option>${all
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(
              (x) =>
                `<option value="${x.id}"${x.id === now ? " selected" : ""}>${x.name}</option>`,
            )
            .join("")}</select></label>`;
    const title: Record<WearAt, string> = {
      head: "Head",
      chest: "Chest",
      back: "Back",
    };
    return `<div class="cr-pick cr-dress"><span>What ${safeText(c.name)} wears</span>${pick("suit", "Suit", "Their own", [...OUTFITS.values()], c.outfit)}${PLACES.map(
      (at) =>
        pick(
          at,
          title[at],
          "Nothing",
          [...GEAR.values()].filter(
            (g) => g.at === at && (inWorld(g.plugin) || c.gear?.includes(g.id)),
          ),
          (c.gear ?? []).find((g) => GEAR.get(g)?.at === at),
        ),
    ).join(
      "",
    )}<button data-cr="wear" data-id="${safeText(c.id)}">Done</button></div>`;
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
    const used = new Set(pods.flatMap((p) => p.seats));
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
      <div class="cr-list">${roster()
        .filter((c) => !used.has(c.id))
        .sort(
          (a, b) =>
            +(!!awayOn(a.id) || resting(a.id)) -
            +(!!awayOn(b.id) || resting(b.id)),
        )
        .map(
          (c) =>
            `<button class="part${awayOn(c.id) || resting(c.id) ? " cr-away" : ""}" data-crew="${safeText(c.id)}">${face(c)}<b>${safeText(c.name)}</b><i>${awayOn(c.id) ? `On ${safeText(awayOn(c.id)!)}` : resting(c.id) ? `Resting · ${restFor(c.id)} d` : job(c)}</i>${awayOn(c.id) ? "" : wear(c) + cream(c)}${isHired(c.id) && !awayOn(c.id) ? `<em data-cr="go" data-id="${safeText(c.id)}" title="Let ${safeText(c.name)} go">×</em>` : ""}</button>`,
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
const find = (pods: Pod[], id: string) => {
  for (const pod of pods) {
    const i = pod.seats.indexOf(id);
    if (i >= 0) return { pod, i };
  }
  return null;
};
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
