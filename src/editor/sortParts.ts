/** The parts list's order: by type as listed (the default), or by mass, size, name, or what was used last. */
const KEY = "spacerace.recentParts";
const recent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
};
/** A part was picked up from the list. */
export const remember = (id?: string) =>
  id &&
  localStorage.setItem(
    KEY,
    JSON.stringify([id, ...recent().filter((x) => x !== id)].slice(0, 40)),
  );

/** Put the tiles in order, ahead of `end`. Ties keep their listed order (data-i). */
export function arrange(
  order: string,
  tiles: HTMLElement[],
  grid: HTMLElement,
  end: HTMLElement,
  price: (id: string) => number,
) {
  const used = recent();
  const num = (t: HTMLElement, k: string) => Number(t.dataset[k]);
  const key = (t: HTMLElement): number | string => {
    if (order === "mass") return num(t, "mass");
    if (order === "cost") return price(t.dataset.part ?? "");
    if (order === "size") return num(t, "diam");
    if (order === "name")
      return (t.querySelector("b")?.textContent ?? "").toLowerCase();
    if (order === "recent")
      return used.includes(t.dataset.part ?? "")
        ? used.indexOf(t.dataset.part ?? "")
        : 1e6;
    return 0;
  };
  const by = [...tiles].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    const d =
      typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return d || num(a, "i") - num(b, "i");
  });
  for (const t of by) grid.insertBefore(t, end);
}

/** The cost entry shows only where there are prices. True: it was the order in use and is gone, so back to the type order. */
export function costOption(menu: HTMLElement, priced: boolean, order: string) {
  const cost = menu.querySelector<HTMLButtonElement>("[data-sort=cost]");
  if (!cost) return false;
  cost.hidden = !priced;
  if (priced || order !== "cost") return false;
  menu.querySelector<HTMLButtonElement>("[data-sort=type]")?.click();
  return true;
}
