import {
  PAD,
  spotsOf,
  startsAt,
  type Placed,
  type Spot,
  type Strip,
} from "../terrain/sites";

/**
 * Where a ship starts from at its base: a short list of the pads and runways there, opened from the launch button or
 * from the flight card's "On the pad" while the ship hasn't left. Nothing of it is on the screen otherwise.
 */
export interface SpotsNow {
  site: Placed;
  on: Spot;
  /** Somebody else's ship stands there. */ taken: Spot[];
  /** The ship goes up by the winch (spotsOf). */ towed?: boolean;
  go(to: Spot): void;
  /** Somewhere to go that is no launch, listed first; it is gone to at once. */
  first?: { label: string; go(): void };
}

/** Is there more than the pad there? */
const moreSpots = (s: Placed) =>
  s.pads.length + s.strips.length + s.decks.length > 0;

export const labelOf = (s: Placed, p: Spot) => {
  if (p === PAD) return "Launch pad";
  const deck = s.decks.find((q) => q.id === p);
  if (deck) return deck.name;
  if (s.pads.some((q) => q.own === p)) return "Heavy launch pad";
  const strip = startsAt(s, p) as Strip | undefined;
  const i = s.strips.findIndex((q) => q.id === strip?.id);
  const name = s.strips.length > 2 ? `Runway ${i + 1}` : "Runway";
  return strip?.back ? `${name}, east end` : name;
};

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
  const { site, on, taken, towed, first } = now;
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
    ...spotsOf(site, towed).map((p) => {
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
let now: (() => SpotsNow) | null = null;
let title: HTMLElement | null = null;
/** The flight card's "On the pad". */
export function spotsFrom(e: HTMLElement) {
  title = e;
  e.addEventListener("click", () => {
    if (now) openSpots(e, now(), false);
  });
  e.addEventListener("keydown", (k) => {
    if (now && (k.code === "Enter" || k.code === "Space")) {
      k.preventDefault();
      openSpots(e, now(), false);
    }
  });
}
/** Each frame. The base it can start from another place of (null: none), and what there is to choose, asked as the list is opened. */
export function showSpots(site: Placed | null, ask?: () => SpotsNow) {
  now = site && ask && moreSpots(site) ? ask : null;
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

// ---- In the builder's column: everything about where and when a ship starts, in a pane over the launch button ----
export interface StartNow {
  base: { id: string; name: string };
  bases: { id: string; name: string }[];
  pickBase(id: string): void;
  /** Null: there can be no other. */
  newBase: (() => void) | null;
  /** The pads and runways there; which of them suits this ship. */
  spots: { id: Spot; name: string; suits: boolean }[];
  on: Spot;
  spotName: string;
  onPad: boolean;
  go(to: Spot): void;
  first?: SpotsNow["first"];
  inOrbit: boolean;
  /** Put straight into orbit; null: this ship can't be. */
  orbit: {
    name: string;
    world: string;
    worlds: [value: string, name: string][];
    km: number;
    low: number;
    high: number;
    set(world: string, km: number): void;
  } | null;
  when: string;
  whens: [value: string, name: string][];
  setWhen(when: string): void;
}
/** What is in that pane. again: something was chosen. */
export function startTray(now: StartNow, again: () => void): HTMLElement[] {
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls = "",
    text = "",
  ) => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    return e;
  };
  const row = (label: string, ...what: HTMLElement[]) => {
    const r = make("div", "st-row");
    r.append(make("span", "", label), ...what);
    return r;
  };
  const button = (cls: string, text: string, act: () => void) => {
    const b = make("button", cls, text);
    b.type = "button";
    b.onclick = act;
    return b;
  };
  const choose = (
    label: string,
    of: [string, string][],
    on: string,
    set: (v: string) => void,
  ) => {
    const s = make("select", "st-sel");
    s.setAttribute("aria-label", label);
    s.append(...of.map(([v, name]) => new Option(name, v)));
    s.value = on;
    s.onchange = () => set(s.value);
    return s;
  };
  const option = (name: string, note: string, on: boolean, act: () => void) => {
    const b = button("st-opt", name, act);
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.prepend(make("i"));
    b.append(make("small", "", note));
    return b;
  };
  const { orbit, first, newBase } = now;
  const all: HTMLElement[] = [];
  if (!now.inOrbit)
    all.push(
      row(
        "Base",
        choose(
          "Base",
          now.bases.map((b) => [b.id, b.name]),
          now.base.id,
          (id) => {
            now.pickBase(id);
            again();
          },
        ),
        ...(newBase ? [button("lc-btn", "New", newBase)] : []),
      ),
    );
  if (first) all.push(option(first.label, "", false, () => first.go()));
  for (const s of now.spots)
    all.push(
      option(
        s.name,
        s.suits ? "suits this ship" : "",
        !now.inOrbit && s.id === now.on,
        () => {
          now.go(s.id);
          again();
        },
      ),
    );
  if (orbit) {
    all.push(
      option("Already in orbit", "skips the climb", now.inOrbit, () => {
        orbit.set(orbit.world, orbit.km);
        again();
      }),
    );
    if (now.inOrbit) {
      const km = make("input", "st-km");
      Object.assign(km, {
        type: "number",
        min: String(orbit.low),
        max: String(orbit.high),
        value: String(orbit.km),
      });
      km.setAttribute("aria-label", "Height, km");
      km.onchange = () => {
        orbit.set(orbit.world, Number(km.value));
        again();
      };
      all.push(
        row(
          "Round",
          choose("World", orbit.worlds, orbit.world, (w) => {
            orbit.set(w, 0);
            again();
          }),
          km,
          make("small", "", "km up"),
        ),
      );
    }
  }
  if (!now.inOrbit) {
    const seg = make("div", "lc-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Time of launch");
    seg.append(
      ...now.whens.map(([v, name]) => {
        const b = button(v === now.when ? "on" : "", name, () => {
          now.setWhen(v);
          again();
        });
        b.setAttribute("aria-pressed", String(v === now.when));
        return b;
      }),
    );
    all.push(row("Time", seg));
  }
  return all;
}
