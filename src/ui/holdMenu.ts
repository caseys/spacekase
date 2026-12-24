/** Opens a menu with a right click, or a finger held on it (iOS sends no contextmenu for that, so it is timed here). */
export function holdMenu(
  el: HTMLElement,
  open: (x: number, y: number) => void,
) {
  let timer = 0;
  let from = [0, 0];
  let last = -Infinity;
  let held = false;
  const show = (x: number, y: number) => {
    clearTimeout(timer);
    // Android does both: once is enough.
    if (performance.now() - last < 800) return;
    last = performance.now();
    open(x, y);
  };
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    // From the keyboard it is about what has the focus.
    const at = (e.target as HTMLElement).getBoundingClientRect();
    if (e.clientX || e.clientY) show(e.clientX, e.clientY);
    else show(at.left, at.bottom);
  });
  el.addEventListener("pointerdown", (e) => {
    clearTimeout(timer);
    held = false;
    const inner = (e.target as HTMLElement).closest("button, a, input");
    if (e.pointerType === "mouse" || (inner && inner !== el)) return;
    from = [e.clientX, e.clientY];
    timer = window.setTimeout(() => {
      held = true;
      show(from[0], from[1]);
    }, 480);
  });
  // Letting go of a button that was held is not a press.
  el.addEventListener(
    "click",
    (e) => {
      if (held) e.stopImmediatePropagation();
      held = false;
    },
    true,
  );
  el.addEventListener("pointermove", (e) => {
    if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10)
      clearTimeout(timer);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"])
    el.addEventListener(ev, () => clearTimeout(timer));
}
