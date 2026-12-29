import { inTip, whenBound } from "./bindings";
import { MENU_ICON } from "./menuIcon";
import { ROCKET } from "./icons";
import { Dock, type DockActions } from "./dock";
import type { EnvironmentPanel } from "./environment";
import type { StagingPanel } from "./hud";
import type { NavCluster } from "./navCluster";

// Small screens. A phone (touch + small screen, body.mobile) flies by the dock (dock.ts); anything bigger has the column (column.ts).

const QUERY =
  "(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 500px)";
/** A phone; anything else, a tablet too, has the column (column.ts), however small its window. */
export const PHONE = matchMedia(QUERY);
export const isMobile = () => PHONE.matches;
const UPRIGHT = matchMedia("(orientation: portrait)");

const el = (tag: string, cls: string, html = "") => {
  const e = document.createElement(tag);
  e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

export interface MobileActions extends DockActions {
  toggleMenu(): void;
}

export class MobileUI {
  /** What matters now, on a phone (dock.ts). */
  private line = el("button", "m-pill m-node");
  /** Button rail: menu, map, voice hints, cockpit, camera (every device; see mobile.css). */
  private rail = el("div", "m-rail");
  /** Flight on a phone. */
  readonly dock: Dock;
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
    const stages = staging.root;
    this.dock = new Dock(navCluster, environmentPanel, staging, this.line, a);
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
    this.voiceSync = () => {
      const on = a.voiceOn();
      if (voiceB.hidden !== (on === null)) voiceB.hidden = on === null;
      voiceB.classList.toggle("on", on === true);
    };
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
    this.viewButtons = [voiceB, this.insideB, camB];
    this.menu = () => a.toggleMenu();
    voiceB.dataset.name = "Voice hints";
    this.insideB.dataset.name = "Cockpit";
    camB.dataset.name = "Next camera";
    this.rail.append(
      menuB,
      mapB,
      voiceB,
      this.insideB,
      camB,
      this.dock.more,
      this.dock.clock,
    );
    document.body.append(this.line, this.rail);

    // How tall staging is (0: not shown): a narrow window has the Environment card under it (mobile.css).
    new ResizeObserver(() =>
      document.body.style.setProperty("--stg-h", `${stages.offsetHeight}px`),
    ).observe(stages);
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
      document.body.classList.toggle("mobile", PHONE.matches);
      document.body.classList.toggle("sheet", PHONE.matches && UPRIGHT.matches);
      document.body.classList.toggle("compact", PHONE.matches);
      document.body.classList.toggle(
        "touch",
        touchMq.matches || navigator.maxTouchPoints > 0,
      );
      if (PHONE.matches !== phone) {
        phone = PHONE.matches;
        if (phone) this.onPhone(true);
        this.dock.use(phone);
        if (!phone) this.onPhone(false);
      } else if (phone) this.onPhone(true);
    };
    PHONE.addEventListener("change", sync);
    UPRIGHT.addEventListener("change", sync);
    touchMq.addEventListener("change", sync);
    sync();
  }

  /** The cockpit button: lit while inside, gone when the craft has no capsule (null). */
  inside(on: boolean | null) {
    if (this.insideB.hidden !== (on === null))
      this.insideB.hidden = on === null;
    this.insideB.classList.toggle("on", on === true);
  }

  /** The rail's buttons for how things are seen and heard: in a pane of the column (app/leftColumn.ts). */
  readonly viewButtons: HTMLElement[];
  readonly menu: () => void;
  /** It has become a phone's screen (before the dock is up), is held another way, or no longer is one (once the dock is gone). */
  onPhone: (phone: boolean) => void = () => {};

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

  /** Every frame: the buttons as things are. */
  update() {
    this.voiceSync();
  }
}
