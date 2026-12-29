/** The sign that an agent is flying, with the button to take the ship back and to give it again. */

/** It goes this long after the agent's last order, ms, unless the player has the ship. */
const LINGERS = 60_000;

export function badge(taken: (byPlayer: boolean) => void) {
  let box: HTMLButtonElement | null = null;
  let mine = false;
  let timer = 0;
  const draw = () => {
    if (box)
      box.textContent = mine
        ? "You have the controls · Let the AI fly"
        : "AI is flying · Take the controls";
  };
  const set = (byPlayer: boolean) => {
    mine = byPlayer;
    taken(mine);
    draw();
  };
  const make = () => {
    const b = document.createElement("button");
    b.type = "button";
    b.style.cssText =
      "position:fixed;left:50%;top:calc(env(safe-area-inset-top) + 64px);transform:translateX(-50%);z-index:40;" +
      "padding:8px 14px;border:1px solid #ffffff40;border-radius:999px;background:#101722d9;color:#e9eef6;" +
      "font:600 13px system-ui,sans-serif;cursor:pointer";
    b.onclick = () => {
      set(!mine);
      b.blur(); // Space stages: it must not press this again
    };
    document.body.append(b);
    return b;
  };
  return {
    get up() {
      return !!box;
    },
    show(byPlayer: boolean) {
      box ??= make();
      mine = byPlayer;
      draw();
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (mine) return;
        box?.remove();
        box = null;
      }, LINGERS);
    },
    take: () => set(true),
  };
}
