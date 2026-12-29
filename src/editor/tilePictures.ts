/**
 * Pictures for a scrolling list of tiles, drawn only for those on screen or about to be: one at a
 * time, what is in view first. Returns what to call when every picture is out of date.
 */
export function tilePictures(
  list: HTMLElement,
  tiles: HTMLElement[],
  draw: (t: HTMLElement) => Promise<string>,
): (() => void) & { add(t: HTMLElement): void } {
  const near = new Set<HTMLElement>();
  const done = new Map<HTMLElement, number>();
  let age = 0;
  let busy = false;
  const inView = (t: HTMLElement) => {
    const a = list.getBoundingClientRect();
    const r = t.getBoundingClientRect();
    return (
      r.bottom > Math.max(0, a.top) &&
      r.top < Math.min(innerHeight, a.bottom) &&
      r.right > a.left &&
      r.left < a.right
    );
  };
  const pump = async () => {
    if (busy) return;
    busy = true;
    for (;;) {
      const due = tiles.filter((t) => near.has(t) && done.get(t) !== age);
      const t = due.find(inView) ?? due[0];
      if (!t) break;
      const mine = age;
      try {
        const url = await draw(t);
        if (mine !== age) continue; // out of date while it was drawn
        t.querySelector("img")!.src = url;
        t.classList.add("ready");
      } catch {
        /* no image: the caption stays */
      }
      done.set(t, mine);
    }
    busy = false;
  };
  const seen = new IntersectionObserver(
    (all) => {
      for (const e of all) {
        if (e.isIntersecting) near.add(e.target as HTMLElement);
        else near.delete(e.target as HTMLElement);
      }
      void pump();
    },
    { rootMargin: "200px" }, // (whatever it scrolls in)
  );
  for (const t of tiles) seen.observe(t);
  return Object.assign(
    () => {
      age++;
      void pump();
    },
    {
      /** One more, at the end of the list. */
      add(t: HTMLElement) {
        tiles.push(t);
        seen.observe(t);
      },
    },
  );
}
