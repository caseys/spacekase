import { QUICK, showBars } from "./bars";

/** The palettes and controls slide off the nearest edge of the window for a shot, and come back after it. */
const SLIDE = `transform ${QUICK}s ease, opacity ${QUICK}s ease`;

/** Slides them out; gives what slides them back. */
export function hidePanels(): () => void {
  const W = innerWidth;
  const H = innerHeight;
  const moved: { el: HTMLElement; transform: string; transition: string }[] =
    [];
  const out = (el: HTMLElement) => {
    // Labels over the world move every frame by themselves: they just fade.
    if (el.id === "markers") {
      moved.push({ el, transform: "", transition: el.style.transition });
      el.style.transition = SLIDE;
      el.style.opacity = "0";
      return;
    }
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) return;
    // Something that fills the window holds the panels: go in.
    if (b.width > W * 0.6 && b.height > H * 0.6) {
      for (const c of el.children)
        if (c instanceof HTMLElement && !seen.has(c)) out(c);
      return;
    }
    const cx = (b.left + b.right) / 2;
    const cy = (b.top + b.bottom) / 2;
    const edges = [
      [cx, `translateX(${-b.right - 20}px)`],
      [W - cx, `translateX(${W - b.left + 20}px)`],
      [cy, `translateY(${-b.bottom - 20}px)`],
      [H - cy, `translateY(${H - b.top + 20}px)`],
    ] as const;
    const [, by] = [...edges].sort((a, b) => a[0] - b[0])[0];
    moved.push({
      el,
      transform: el.style.transform,
      transition: el.style.transition,
    });
    el.style.transition = SLIDE;
    el.style.transform = `${by} ${el.style.transform}`;
  };
  const seen = new Set<Element>();
  const scan = () => {
    for (const el of document.body.children)
      if (
        el instanceof HTMLElement &&
        el.tagName !== "CANVAS" &&
        el.id !== "msg" && // (what is said stays readable)
        el.id !== "caption" &&
        !("shot" in el.dataset) && // (a shot's own: its bars, its title card)
        !seen.has(el)
      )
        out(el);
    for (const m of moved) seen.add(m.el);
  };
  scan();
  document.body.classList.add("panels-away"); // (the view is centered in the whole window)
  // (and what comes up while the shot is on)
  const later = setInterval(scan, 100);
  return () => {
    clearInterval(later);
    document.body.classList.remove("panels-away");
    for (const m of moved) {
      if (m.el.id === "markers") m.el.style.opacity = "";
      else m.el.style.transform = m.transform;
      // (the old transition back once it has slid in)
      setTimeout(
        () => (m.el.style.transition = m.transition),
        QUICK * 1000 + 50,
      );
    }
  };
}

/** Scenes that have the frame now, and what puts it all back once the last of them is over. */
let framed = 0;
let unframe = () => {};
/** Palettes away and bars in, for a cut scene; gives what puts it all back. One scene inside another, or on from it, shares them. */
export function framing(): () => void {
  if (!framed++) {
    const panels = hidden ? () => {} : hidePanels(); // (the player has them away already)
    const bars = showBars();
    unframe = () => {
      panels();
      bars();
    };
  }
  let on = true;
  return () => {
    if (on && !--framed) unframe();
    on = false;
  };
}

let hidden: (() => void) | null = null;
/** The player's panels back, if they had put them away. */
export function showHud() {
  hidden?.();
  hidden = null;
}
/** The player puts the panels away, or has them back. A click (not a drag) brings them back too. */
export function toggleHud() {
  if (hidden) return showHud();
  if (document.body.classList.contains("shot-bars")) return; // a shot has them
  const slideBack = hidePanels();
  let at: [number, number] | null = null;
  const press = (e: PointerEvent) => (at = [e.clientX, e.clientY]);
  const release = (e: PointerEvent) => {
    if (document.body.classList.contains("shot-bars")) return;
    if (at && Math.hypot(e.clientX - at[0], e.clientY - at[1]) < 6) showHud();
  };
  addEventListener("pointerdown", press, true);
  addEventListener("pointerup", release, true);
  // A wreck's card has buttons to press.
  const card = setInterval(() => {
    if (document.querySelector("#crash.open")) showHud();
  }, 250);
  hidden = () => {
    clearInterval(card);
    removeEventListener("pointerdown", press, true);
    removeEventListener("pointerup", release, true);
    slideBack();
  };
}
