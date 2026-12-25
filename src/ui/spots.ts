import {
  PAD,
  spotsOf,
  startsAt,
  type Placed,
  type Spot,
} from "../terrain/sites";

/**
 * Where a ship starts from at its base: a short list of the pads and runways there, opened from the launch button or
 * from the flight card's "On the pad" while the ship hasn't left. Nothing of it is on the screen otherwise.
 */
export interface SpotsNow {
  site: Placed;
  on: Spot;
  /** Somebody else's ship stands there. */ taken: Spot[];
  go(to: Spot): void;
  /** Somewhere to go that is no launch, listed first; it is gone to at once. */
  first?: { label: string; go(): void };
}

export const labelOf = (s: Placed, p: Spot) =>
  p === PAD
    ? "Launch pad"
    : (s.decks.find((q) => q.id === p)?.name ??
      (s.pads.some((q) => q.own === p)
        ? "Heavy launch pad"
        : s.strips.length > 2
          ? `Runway ${s.strips.findIndex((q) => q.id === p) + 1}`
          : "Runway"));

/** What suits a ship there when none was chosen: a plane the longest runway, anything else the pad. */
export const suits = (s: Placed, lies: boolean): Spot =>
  (lies &&
    spotsOf(s).find((p) => startsAt(s, p) && !("boxes" in startsAt(s, p)!))) ||
  PAD;

/** The launch button: a rocket, and an arrow to the list of pads and runways where there is more than one. */
const ROCKET =
  '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5c3 2.2 4.5 5.6 4.5 9.5v4.5h-9V12c0-3.9 1.5-7.3 4.5-9.5z"/><circle cx="12" cy="9.5" r="1.6"/><path d="M7.5 13.5 5 16v3l2.5-1.5M16.5 13.5 19 16v3l-2.5-1.5"/><path d="M10 19.5c.5 1.2 1.2 2 2 2.5.8-.5 1.5-1.3 2-2.5"/></svg>';
const MORE =
  '<span class="more" aria-label="Where from"><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 8l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2"/></svg></span>';
/** A launch button: the rocket, with the arrow if there is more than one place; or, text: that in its place. */
export function launchFace(b: HTMLElement, text: string | null, more: boolean) {
  b.classList.toggle("rocket", text === null);
  if (text === null) b.innerHTML = ROCKET + (more ? MORE : "");
  else b.textContent = text;
  b.title = text === null ? "Launch" : "";
  b.setAttribute("aria-label", text ?? "Launch");
}
/** A tap on it: its arrow opens the list (up: above it), the rest launches. */
export function launchTap(
  e: Event,
  b: HTMLElement,
  more: SpotsNow | null,
  up: boolean,
  launch: () => void,
) {
  if (more && (e.target as Element).closest(".more")) openSpots(b, more, up);
  else launch();
}

const list = document.createElement("div");
list.id = "spots";
list.setAttribute("role", "menu");
list.hidden = true;
document.body.append(list);
let opener: HTMLElement | null = null;
const close = () => {
  list.hidden = true;
  opener?.setAttribute("aria-expanded", "false");
  opener = null;
};
addEventListener(
  "pointerdown",
  (e) => {
    if (
      !list.hidden &&
      !list.contains(e.target as Node) &&
      !opener?.contains(e.target as Node)
    )
      close();
  },
  true,
);
addEventListener(
  "keydown",
  (e: KeyboardEvent) => {
    if (list.hidden || e.code !== "Escape") return;
    e.stopImmediatePropagation();
    close();
  },
  true,
);
for (const e of ["pointerdown", "wheel"])
  list.addEventListener(e, (x) => x.stopPropagation());

/** Open the list by what opened it (again: close it). up: above it, else below. */
export function openSpots(by: HTMLElement, now: SpotsNow, up: boolean) {
  if (opener === by) return close();
  close();
  const { site, on, taken, first } = now;
  const there = document.createElement("button");
  there.type = "button";
  there.setAttribute("role", "menuitem");
  there.textContent = first?.label ?? "";
  there.onclick = () => {
    close();
    first?.go();
  };
  list.replaceChildren(
    ...(first ? [there] : []),
    ...spotsOf(site).map((p) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(p === on));
      b.classList.toggle("on", p === on);
      b.textContent = labelOf(site, p);
      b.disabled = taken.includes(p);
      b.onclick = () => {
        close();
        if (p !== on) now.go(p);
      };
      return b;
    }),
  );
  list.hidden = false;
  opener = by;
  by.setAttribute("aria-expanded", "true");
  const r = by.getBoundingClientRect();
  const w = list.offsetWidth;
  list.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, up ? r.right - w : r.left))}px`;
  list.style.top = up ? "" : `${r.bottom + 8}px`;
  list.style.bottom = up ? `${innerHeight - r.top + 8}px` : "";
}

// ---- In flight: the flight card's state opens it while the ship stands at its base and hasn't left ----
let now: SpotsNow | null = null;
let title: HTMLElement | null = null;
/** The flight card's "On the pad". */
export function spotsFrom(e: HTMLElement) {
  title = e;
  e.addEventListener("click", () => {
    if (now) openSpots(e, now, false);
  });
  e.addEventListener("keydown", (k) => {
    if (now && (k.code === "Enter" || k.code === "Space")) {
      k.preventDefault();
      openSpots(e, now, false);
    }
  });
}
/** Each frame. null: nothing to choose. */
export function showSpots(n: SpotsNow | null) {
  now = n && spotsOf(n.site).length > 1 ? n : null;
  if (!now && opener === title) close();
  if (!title) return;
  const can = !!now;
  if (title.classList.contains("spots") === can) return;
  title.classList.toggle("spots", can);
  if (can) {
    title.setAttribute("role", "button");
    title.tabIndex = 0;
    title.setAttribute("aria-haspopup", "menu");
  } else {
    title.removeAttribute("role");
    title.removeAttribute("tabindex");
    title.removeAttribute("aria-haspopup");
  }
}
