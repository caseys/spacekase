/** Explanations kept behind a small round "?": they open in one shared help palette that floats beside the button, never inside the panel. */
let made = 0;
let current: { close: () => void } | null = null; // only one palette is open
let palette: HTMLElement | null = null;

function room(): HTMLElement {
  if (palette) return palette;
  const p = document.createElement("div");
  p.id = "help-palette";
  p.setAttribute("role", "dialog");
  p.hidden = true;
  document.body.append(p);
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (
        !(e.target as HTMLElement | null)?.closest?.(".info-b, #help-palette")
      )
        current?.close();
    },
    true,
  ); // (on the way down: a card that keeps its taps to itself would otherwise leave it open)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") current?.close();
  });
  return (palette = p);
}

/** key: what it is about. about: the same in words, titles the palette. Each text is a paragraph. The returned box is only a hidden holder of the text (callers may still update its paragraphs); the palette reads it when opened. */
export function info(
  key: string,
  about: string,
  text: string[],
): { button: HTMLElement; box: HTMLElement } {
  void key;
  const button = document.createElement("button");
  const box = document.createElement("div");
  button.type = "button";
  button.className = "info-b";
  button.textContent = "?";
  button.title = "Help";
  button.setAttribute("aria-label", `About ${about}`);
  button.setAttribute("aria-expanded", "false");
  box.className = "info-box";
  box.id = `info-${made++}`;
  box.hidden = true;
  box.append(
    ...text.map((t) => {
      const p = document.createElement("span");
      p.textContent = t;
      return p;
    }),
  );
  const self = {
    close: () => {
      if (current === self) current = null;
      button.setAttribute("aria-expanded", "false");
      if (palette && !current) palette.hidden = true;
    },
  };
  button.onclick = () => {
    if (current === self) return self.close();
    current?.close();
    current = self;
    const p = room();
    const head = document.createElement("div");
    const x = document.createElement("button");
    head.className = "hp-head";
    head.append(
      Object.assign(document.createElement("b"), { textContent: about }),
      x,
    );
    x.type = "button";
    x.textContent = "✕";
    x.title = "Close";
    x.setAttribute("aria-label", "Close help");
    x.onclick = self.close;
    p.replaceChildren(
      head,
      ...[...box.children]
        .filter((c) => c.textContent)
        .map((c) => c.cloneNode(true)),
    );
    p.setAttribute("aria-label", `About ${about}`);
    button.setAttribute("aria-expanded", "true");
    p.hidden = false;
    const r = button.getBoundingClientRect();
    const w = p.offsetWidth;
    const h = p.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    p.style.left = `${Math.max(8, Math.min(r.left, vw - w - 8))}px`;
    p.style.top = `${Math.max(8, Math.min(r.bottom + 6, vh - h - 8))}px`;
  };
  return { button, box };
}
/** A title with its "i" beside it, then the text it opens. */
export function titled(
  title: HTMLElement,
  key: string,
  about: string,
  text: string[],
): HTMLElement[] {
  if (!text.length) return [title];
  const row = document.createElement("div");
  const i = info(key, about, text);
  row.className = "info-row";
  row.append(title, i.button);
  return [row, i.box];
}
