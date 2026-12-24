/** The sign that the autopilot is flying and what it is at, with the button to take the ship back. */
export function sign(take: () => void) {
  let box: HTMLButtonElement | null = null;
  return {
    show(doing: string) {
      if (!box) {
        box = document.createElement("button");
        box.type = "button";
        box.style.cssText =
          "position:fixed;left:var(--lane-l,8px);right:var(--lane-r,8px);width:fit-content;margin:0 auto;top:calc(env(safe-area-inset-top) + max(104px, 12px + var(--news-h, 0px)));z-index:40;" +
          "padding:8px 14px;border:1px solid #ffffff40;border-radius:18px;background:#101722d9;color:#e9eef6;" +
          "font:600 13px system-ui,sans-serif;cursor:pointer";
        box.onclick = take;
        document.body.append(box);
      }
      const text = `Autopilot: ${doing} · Take the controls`;
      if (box.textContent !== text) box.textContent = text;
    },
    hide() {
      box?.remove();
      box = null;
    },
  };
}
