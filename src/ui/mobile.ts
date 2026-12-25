import { inTip, whenBound } from "./bindings";
import { MENU_ICON } from "./menuIcon";
import { ROCKET } from "./icons";
import { Dock, type DockActions } from "./dock";
import type { EnvironmentPanel } from "./environment";
import type { StagingPanel } from "./hud";
import type { NavCluster } from "./navCluster";

// Small screens and the cockpit. A phone (touch + small screen, body.mobile) flies by the dock (dock.ts). In the cockpit on
// anything bigger (body.compact without body.mobile) each corner palette shrinks to a pill until tapped, then expands; it
// folds away again after a few idle seconds or a tap anywhere else. Otherwise desktop is untouched.

const QUERY =
  "(pointer: coarse) and (max-width: 900px), (pointer: coarse) and (max-height: 500px)";
const mq = matchMedia(QUERY);
export const isMobile = () => mq.matches;

const el = (tag: string, cls: string, html = "") => {
  const e = document.createElement(tag);
  e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const put = (e: HTMLElement, s: string) => {
  if (e.textContent !== s) e.textContent = s;
};

interface Pal {
  /** What counts as "inside" (taps there keep it open). */
  parts: () => HTMLElement[];
  open: boolean;
  set(open: boolean): void;
  idleMs: number;
  timer: number;
  /** The fingers on it: it stays open as long as there is one. */
  held: Set<number>;
}

export interface MobileActions extends DockActions {
  toggleMap(): void;
  toggleMenu(): void;
}

export class MobileUI {
  private pals: Pal[] = [];
  private nav: HTMLElement;
  private cockpit = false;
  /** Palettes folded to pills: the view from the cockpit, but on a phone. */
  private get folds() {
    return this.cockpit && !mq.matches;
  }
  private tl = el("button", "m-pill m-only m-tl");
  private nodeMini = el("button", "m-pill m-only m-node");
  /** Button rail: menu, map, voice hints, cockpit, camera (every device; see mobile.css). */
  private rail = el("div", "m-rail");
  /** Flight on a phone. */
  readonly dock: Dock;
  /** Open this palette where palettes are folded: it has something to show. */
  unfold(root: HTMLElement) {
    const pal = this.pals.find((p) => p.parts().includes(root));
    if (this.folds && pal && !pal.open) this.openOnly(pal);
  }
  private insideB = el(
    "button",
    "m-sbtn m-inside",
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10a8 8 0 0 1 16 0v10z"/><path d="M8 12.5l1.5-4h5l1.5 4zM12 8.5v4"/></svg>',
  );

  constructor(
    navCluster: NavCluster,
    environmentPanel: EnvironmentPanel,
    staging: StagingPanel,
    node: HTMLElement,
    a: MobileActions,
  ) {
    const nav = (this.nav = navCluster.root);
    const environment = environmentPanel.root;
    const stages = staging.root;
    this.dock = new Dock(
      navCluster,
      environmentPanel,
      staging,
      this.nodeMini,
      a,
    );
    const mapB = el(
      "button",
      "m-sbtn",
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg>' +
        // Shown instead while in the map: the way back to the ship.
        `<svg class="m-rocket" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ROCKET}</svg>` +
        // (on a phone an arrow: the ship's menu, beside it, has the rocket)
        '<svg class="m-back" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    );
    mapB.dataset.name = "Map";
    this.mapB = mapB;
    mapB.classList.add("m-map");
    mapB.setAttribute("aria-label", "Map");
    whenBound(() => (mapB.title = `Map${inTip("map")}`));
    mapB.onclick = () => a.toggleMap();
    // Menu: no Escape key on a touch screen, so a button at the top of the rail, in the hangar and in flight.
    // Same button closes it again (it shows ✕ while the menu is open).
    const menuB = el(
      "button",
      "m-sbtn m-menu",
      `<svg class="m-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${MENU_ICON}</svg>` +
        '<svg class="m-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    );
    menuB.setAttribute("aria-label", "Menu");
    menuB.title = "Menu (Esc)";
    menuB.onclick = () => a.toggleMenu();
    // Voice hints (Mission Control lines) on/off; the same setting as the menu's Voice hints.
    const voiceB = el(
      "button",
      "m-sbtn m-voice",
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/><path class="m-slash" d="M3 3l18 18"/></svg>',
    );
    voiceB.setAttribute("aria-label", "Voice hints");
    voiceB.title = "Voice hints";
    this.voiceSync = () => voiceB.classList.toggle("on", a.voiceOn());
    voiceB.onclick = () => {
      a.setVoice(!a.voiceOn());
      this.voiceSync();
    };
    this.voiceSync();
    this.insideB.setAttribute("aria-label", "Cockpit view");
    whenBound(() => (this.insideB.title = `Cockpit view${inTip("cockpit")}`));
    this.insideB.onclick = () => a.toggleInside();
    const camB = el(
      "button",
      "m-sbtn m-cam",
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h3.2l1.6-2.5h7.4L17.3 8h3.2v11.5h-17z"/><circle cx="12" cy="13.3" r="3.6"/></svg>',
    );
    camB.setAttribute("aria-label", "Camera");
    camB.title = "Camera: next view (hold: default view)";
    let hold = 0;
    let held = false;
    camB.addEventListener("pointerdown", () => {
      held = false;
      clearTimeout(hold);
      hold = window.setTimeout(() => {
        held = true;
        a.resetView();
      }, 500);
    });
    for (const ev of ["pointerup", "pointerleave", "pointercancel"]) {
      camB.addEventListener(ev, () => clearTimeout(hold));
    }
    camB.addEventListener("contextmenu", (e) => e.preventDefault());
    camB.onclick = () => {
      if (held) held = false;
      else a.nextView();
    };
    this.rail.append(
      menuB,
      mapB,
      voiceB,
      this.insideB,
      camB,
      this.dock.more,
      this.dock.clock,
    );
    document.body.append(this.tl, this.nodeMini, this.rail);

    this.add([environment], this.tl, 8_000);
    // How tall staging is (0: not shown): a narrow window has the Environment card under it (mobile.css).
    new ResizeObserver(() =>
      document.body.style.setProperty("--stg-h", `${stages.offsetHeight}px`),
    ).observe(stages);
    // Staging: no pill. Two sizes: compact (the stage burning and the next, always shown) and the
    // full list; a tap on its header toggles, and it folds back like the others.
    const stgPal: Pal = {
      parts: () => [stages, document.getElementById("partMenu") ?? stages],
      open: false,
      idleMs: 8_000,
      timer: 0,
      held: new Set(),
      set: (o) => {
        stgPal.open = o;
        stages.classList.toggle("m-exp", o);
      },
    };
    stages.querySelector(".pal-hd")!.addEventListener(
      "click",
      (e) => {
        const on = e.target as Element;
        if (!this.folds || (stgPal.open && on.closest(".env-tab"))) return;
        e.stopPropagation();
        if (stgPal.open) stgPal.set(false);
        else this.openOnly(stgPal);
      },
      true,
    );
    this.pals.push(stgPal);
    this.add([node], this.nodeMini, 15_000);
    // Navball: no pill; the cluster itself shrinks (CSS on .m-open).
    const navPal: Pal = {
      parts: () => [nav],
      open: false,
      idleMs: 8_000,
      timer: 0,
      held: new Set(),
      set: (o) => {
        navPal.open = o;
        nav.classList.toggle("m-open", o);
      },
    };
    nav.addEventListener(
      "pointerdown",
      (e) => {
        if (
          !this.folds ||
          navPal.open ||
          (e.target as Element).closest(".nc-thr-knobhit")
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        navPal.held.add(e.pointerId);
        this.openOnly(navPal);
      },
      true,
    );
    this.pals.push(navPal);

    // A tap anywhere outside an open palette folds it, unless another finger is on it; inside, it counts as use: the idle
    // timer waits for the finger to let go, wherever it has got to by then.
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!this.folds) return;
        const t = e.target as Node;
        for (const p of this.pals) {
          if (e.isPrimary) p.held.clear(); // the only finger: none is left from before
          if (!p.open) continue;
          if (p.parts().some((x) => x.contains(t))) {
            p.held.add(e.pointerId);
            this.touch(p);
          } else if (!p.held.size) p.set(false);
        }
      },
      true,
    );
    for (const ev of ["pointerup", "pointercancel"] as const) {
      document.addEventListener(
        ev,
        (e) => {
          for (const p of this.pals)
            if (p.held.delete(e.pointerId) && p.open) this.touch(p);
        },
        true,
      );
    }

    // Maneuver Δv buttons repeat while held.
    let rep = 0;
    const stop = () => {
      clearTimeout(rep);
      clearInterval(rep);
      rep = 0;
    };
    node.addEventListener("pointerdown", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>(
        "button[data-act=dv]",
      );
      if (!isMobile() || !b) return;
      stop();
      rep = setTimeout(() => {
        rep = setInterval(() => b.click(), 90);
      }, 400);
    });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"])
      node.addEventListener(ev, stop);

    // Touch screens: no touch gesture reaches the page (a downward pan can drop Safari out of fullscreen).
    // Moves are consumed everywhere except in form controls and in whatever has something to scroll; a
    // touch that starts on the view is consumed outright (on buttons it isn't: that would stop taps turning
    // into clicks). The game itself runs on pointer events, which these don't affect.
    const scrolls = (e: Element | null) => {
      for (; e && e !== document.body; e = e.parentElement) {
        if (e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth)
          continue;
        const s = getComputedStyle(e);
        if (/auto|scroll/.test(s.overflowX + s.overflowY)) return true;
      }
      return false;
    };
    const isTouch = () => document.body.classList.contains("touch");
    document.addEventListener(
      "touchmove",
      (e) => {
        const t = e.target as Element;
        if (isTouch() && !t.closest?.("input, textarea, select") && !scrolls(t))
          e.preventDefault();
      },
      { passive: false },
    );
    document.addEventListener(
      "touchstart",
      (e) => {
        if (isTouch() && (e.target as Element).id === "view")
          e.preventDefault();
      },
      { passive: false },
    );
    for (const ev of ["gesturestart", "gesturechange"]) {
      document.addEventListener(
        ev,
        (e) => {
          if (isTouch()) e.preventDefault();
        },
        { passive: false },
      );
    }
    // Double-tap zoom: iOS ignores user-scalable=no, so a second tap within 350 ms is cancelled (outside
    // form fields). Cancelling it also cancels its click and dblclick, so those are replayed here:
    // the button's click, and a dblclick on what was tapped (map: double-tap the ship to centre on it).
    let lastEnd = 0;
    document.addEventListener(
      "touchend",
      (e) => {
        if (!isTouch() || e.touches.length) return;
        const now = performance.now();
        const t = e.target as HTMLElement;
        const quick = now - lastEnd < 350;
        lastEnd = now;
        if (!quick || t.closest?.("input, textarea, select")) return;
        e.preventDefault();
        lastEnd = 0; // a third tap starts a new pair
        const p = e.changedTouches[0];
        const opts = {
          bubbles: true,
          cancelable: true,
          clientX: p?.clientX ?? 0,
          clientY: p?.clientY ?? 0,
          view: window,
        };
        (t.closest?.("button") as HTMLElement | null)?.click();
        t.dispatchEvent(new MouseEvent("dblclick", opts));
      },
      { passive: false },
    );

    // Any touch screen (an iPad in the wide layout too) gets the menu and map buttons: no Escape or M key.
    const touchMq = matchMedia("(pointer: coarse)");
    let phone = false;
    const sync = () => {
      document.body.classList.toggle("mobile", mq.matches);
      document.body.classList.toggle("compact", mq.matches || this.cockpit);
      document.body.classList.toggle(
        "touch",
        touchMq.matches || navigator.maxTouchPoints > 0,
      );
      this.fold();
      if (mq.matches !== phone) this.dock.use((phone = mq.matches));
      this.fitNav(nav);
    };
    mq.addEventListener("change", sync);
    touchMq.addEventListener("change", sync);
    addEventListener("resize", () => this.fitNav(nav));
    sync();
  }

  /** Every palette as it starts out: folded, but on a phone, where the dock's sheet shows them whole. */
  private fold() {
    for (const p of this.pals) p.set(mq.matches);
  }

  private fitNav(nav: HTMLElement) {
    // Full size: as big as fits the width (ball 176 + readouts 188 + gaps), at most 1.
    if (this.folds)
      nav.style.setProperty(
        "--m-full",
        String(Math.min(1, (innerWidth - 20) / 372).toFixed(3)),
      );
    else nav.style.removeProperty("--m-full");
  }

  private add(parts: HTMLElement[], mini: HTMLElement, idleMs: number) {
    const p: Pal = {
      parts: () => [...parts, mini],
      open: false,
      idleMs,
      timer: 0,
      held: new Set(),
      set: (o) => {
        p.open = o;
        for (const x of parts) x.classList.toggle("m-closed", !o);
        mini.classList.toggle("m-hide", o);
      },
    };
    p.set(false);
    mini.addEventListener("click", () => {
      if (this.folds) this.openOnly(p);
    });
    this.pals.push(p);
  }

  private openOnly(p: Pal) {
    for (const x of this.pals)
      if (x !== p && x.open && !x.held.size) x.set(false);
    p.set(true);
    this.touch(p);
  }

  private touch(p: Pal) {
    clearTimeout(p.timer);
    if (!p.held.size) p.timer = setTimeout(() => p.set(false), p.idleMs);
  }

  /** The cockpit button: lit while inside, gone when the craft has no capsule (null). */
  inside(on: boolean | null) {
    if ((on === true) !== this.cockpit) {
      this.cockpit = on === true;
      document.body.classList.toggle("compact", mq.matches || this.cockpit);
      this.fold();
      this.fitNav(this.nav);
    }
    this.insideB.hidden = on === null;
    this.insideB.classList.toggle("on", on === true);
  }

  /** The menu has the same Voice hints switch: follow it (checked every frame, cheap). */
  private voiceSync = () => {};
  private mapB!: HTMLElement;

  /** In the map the map button is a rocket: press it to get back to flight. */
  mapShown(on: boolean) {
    this.mapB.classList.toggle("in-map", on);
    this.mapB.dataset.name = on ? "Back" : "Map";
    this.mapB.title = `${on ? "Flight view" : "Map"}${inTip("map")}`;
    this.mapB.setAttribute("aria-label", on ? "Flight view" : "Map");
  }

  /** Pill texts, every frame (cheap: only writes on change). node: null hides the maneuver pill (not in map view). */
  update(tl: string, node: string | null) {
    this.voiceSync();
    put(this.tl, tl);
    if (mq.matches) return; // (there the dock has the line)
    if (node !== null) put(this.nodeMini, node);
    this.nodeMini.classList.toggle("m-off", node === null);
  }
}
