/** A button with a menu of radio items under it, in the parts list's bar: the kind, the size, the source. */
export function dropMenu(o: {
  bar: HTMLElement;
  btn: HTMLButtonElement;
  list: HTMLElement;
  what: string;
  /** Called with the chosen item; true: the filter is on. */
  pick: (b: HTMLElement) => boolean;
  done: () => void;
}) {
  const { bar, btn, list, what } = o;
  const items = () =>
    [...list.querySelectorAll<HTMLButtonElement>("button")].filter(
      (b) => !b.hidden,
    );
  const find = list.querySelector<HTMLInputElement>("input");
  const open = (on: boolean, refocus = false) => {
    list.classList.toggle("open", on);
    btn.setAttribute("aria-expanded", String(on));
    if (on) {
      list.style.top = `${bar.offsetTop + bar.offsetHeight + 4}px`;
      items()
        .find((i) => i.classList.contains("on"))
        ?.focus();
    } else {
      if (find?.value) {
        find.value = "";
        find.dispatchEvent(new Event("input"));
      }
      if (refocus) btn.focus();
    }
  };
  const label = (b: HTMLElement, on: boolean) => {
    const text = b.firstChild!.textContent!;
    btn.querySelector("span")!.textContent = text;
    btn.classList.toggle("on", on);
    btn.title = `${what}: ${text}`;
    btn.setAttribute("aria-label", btn.title);
  };
  label(items()[0], false);
  btn.addEventListener("click", () => open(!list.classList.contains("open")));
  list.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    for (const i of list.querySelectorAll("button")) {
      i.classList.toggle("on", i === b);
      i.setAttribute("aria-checked", String(i === b));
    }
    label(b, o.pick(b));
    open(false, list.classList.contains("open"));
    o.done();
  });
  // A short search among many mods.
  find?.addEventListener("input", () => {
    const q = find.value.toLowerCase().trim();
    for (const b of list.querySelectorAll<HTMLButtonElement>("button"))
      b.hidden = !!q && !b.textContent.toLowerCase().includes(q);
    for (const h of list.querySelectorAll<HTMLElement>(".pt-from"))
      h.hidden = !!q;
  });
  addEventListener(
    "pointerdown",
    (e) => {
      const t = e.target as Node;
      if (!list.contains(t) && !btn.contains(t)) open(false);
    },
    true,
  );
  addEventListener(
    "keydown",
    (e: KeyboardEvent) => {
      if (!list.classList.contains("open")) return;
      if (e.code === "Escape") {
        e.stopImmediatePropagation();
        return open(false, true);
      }
      if (e.code === "Tab") return open(false, true);
      const all = items();
      const typing = document.activeElement instanceof HTMLInputElement;
      if (typing && (e.code === "Home" || e.code === "End")) return;
      const i = all.indexOf(document.activeElement as HTMLButtonElement);
      const n = all.length;
      const to = {
        ArrowDown: (i + 1) % n,
        ArrowUp: (i + n - (i < 0 ? 0 : 1)) % n,
        Home: 0,
        End: n - 1,
      }[e.code];
      if (to === undefined || !n) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      all[to].focus();
    },
    true,
  );
}
