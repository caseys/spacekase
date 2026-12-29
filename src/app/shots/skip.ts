/**
 * The way out of a cut scene that stands outside the game's own time: an icon in the bottom bar, held down till its
 * ring is full (or Escape or Return held as long), so that no stray press ends it. (Not in a headset: the page isn't
 * seen there.)
 */
/** s it is held. */
const HOLD = 2;
/** s the words stay after a press too short. */
const HINT = 1.5;
const ROUND = 2 * Math.PI * 20;

export interface Skip {
  el: HTMLElement;
  press(): void;
  release(): void;
  remove(): void;
}

export function showSkip(done: () => void): Skip {
  const el = document.createElement("div");
  el.dataset.shot = "";
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", "Hold to skip");
  el.style.cssText =
    "position:fixed;z-index:62;right:calc(18px + env(safe-area-inset-right));bottom:calc(max(0px,5.5vh - 24px) + env(safe-area-inset-bottom));" +
    "display:flex;align-items:center;gap:10px;color:#fff;opacity:.6;cursor:pointer;touch-action:none;user-select:none;" +
    "-webkit-user-select:none;-webkit-touch-callout:none;transition:opacity .2s;font:14px system-ui,sans-serif";
  el.innerHTML =
    '<span style="opacity:0;transition:opacity .2s;text-shadow:0 0 4px #000">Hold to skip</span>' +
    '<svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="currentColor" aria-hidden="true">' +
    '<circle cx="24" cy="24" r="20" fill="rgba(0,0,0,.45)" stroke-opacity=".35" stroke-width="2"/>' +
    `<circle cx="24" cy="24" r="20" stroke-width="3" transform="rotate(-90 24 24)" stroke-dasharray="${ROUND}" stroke-dashoffset="${ROUND}"/>` +
    '<path d="M17 17l10 7-10 7zM31 17v14" fill="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  const words = el.querySelector("span")!;
  const ring = el.querySelectorAll("circle")[1];
  let filling: Animation | null = null;
  let hint = 0;
  let full = 0;
  const lit = (on: boolean) => {
    clearTimeout(hint);
    el.style.opacity = on ? "1" : ".6";
    words.style.opacity = on ? "1" : "0";
  };
  const press = () => {
    if (filling) return;
    lit(true);
    filling = ring.animate(
      [{ strokeDashoffset: ROUND }, { strokeDashoffset: 0 }],
      { duration: HOLD * 1000, fill: "forwards" },
    );
    // (by the clock: where frames are slow the ring begins late)
    full = window.setTimeout(done, HOLD * 1000);
  };
  const release = () => {
    if (!filling) return;
    clearTimeout(full);
    filling.cancel();
    filling = null;
    hint = window.setTimeout(() => lit(false), HINT * 1000);
  };
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    press();
  });
  for (const what of ["pointerup", "pointercancel", "pointerleave"])
    el.addEventListener(what, release);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  document.body.appendChild(el);
  return {
    el,
    press,
    release,
    remove() {
      release();
      clearTimeout(hint);
      el.remove();
    },
  };
}
