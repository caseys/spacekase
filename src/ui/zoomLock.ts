/**
 * Ignore page zoom (iOS pinch / double-tap zoom gets through user-scalable=no): whenever the visual
 * viewport is zoomed or panned, transform the body so it exactly covers the visual viewport at
 * scale 1. The page still "zooms", but everything inside counter-scales, so nothing appears to change
 * and the layout size (innerWidth/innerHeight, which the HUD and picking use) stays the same.
 */
export function lockPageZoom() {
  const vv = window.visualViewport;
  if (!vv) return;
  const body = document.body;
  const apply = () => {
    const s = vv.scale;
    // Unzoomed: leave it (a pan alone is the on-screen keyboard lifting a focused input into view).
    if (Math.abs(s - 1) < 1e-3) {
      body.style.transform = "";
      return;
    }
    body.style.transformOrigin = "0 0";
    body.style.transform = `translate(${vv.offsetLeft}px, ${vv.offsetTop}px) scale(${1 / s})`;
  };
  vv.addEventListener("resize", apply);
  vv.addEventListener("scroll", apply);
  apply();
}
