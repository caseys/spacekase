/**
 * Black bars top and bottom for a cut scene, as the palettes slide away: they come down and up over a slight zoom out
 * of the picture, quickly, and go as quickly. (Not in a headset: the page isn't seen there.)
 */
export const QUICK = 0.2;
const H = "11vh";

export function showBars(): () => void {
  const canvas = document.querySelector("canvas");
  const bar = (top: boolean) => {
    const el = document.createElement("div");
    el.dataset.shot = "";
    el.style.cssText =
      `position:fixed;left:0;right:0;height:${H};${top ? "top" : "bottom"}:0;background:#000;z-index:60;` +
      `pointer-events:none;transform:translateY(${top ? "-100%" : "100%"});transition:transform ${QUICK}s ease-out`;
    document.body.appendChild(el);
    return el;
  };
  const bars = [bar(true), bar(false)];
  document.body.classList.add("shot-bars");
  const was = canvas?.style.transition ?? "";
  if (canvas) {
    canvas.style.transition = "none";
    canvas.style.transform = "scale(1.04)";
  }
  requestAnimationFrame(() => {
    for (const b of bars) b.style.transform = "translateY(0)";
    if (canvas) {
      canvas.style.transition = `transform ${QUICK}s ease-out`;
      canvas.style.transform = "";
    }
  });
  return () => {
    document.body.classList.remove("shot-bars");
    bars[0].style.transform = "translateY(-100%)";
    bars[1].style.transform = "translateY(100%)";
    setTimeout(
      () => {
        for (const b of bars) b.remove();
        if (canvas) canvas.style.transition = was;
      },
      QUICK * 1000 + 50,
    );
  };
}
