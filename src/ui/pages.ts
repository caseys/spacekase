import { button, el } from "./worlds";

/** How many ships are shown at once: each has a picture, and hundreds of those are too much for a browser. */
export const PAGE = 50;
export const pagesOf = (n: number) => Math.max(1, Math.ceil(n / PAGE));

/** The way from page to page; nothing where there is only one. */
export function pager(
  at: number,
  of: number,
  go: (page: number) => void,
): HTMLElement[] {
  if (of < 2) return [];
  const row = el("div", "pager");
  const to = (label: string, title: string, page: number) => {
    const b = button(label, () => go(page));
    b.setAttribute("aria-label", title);
    b.disabled = page < 0 || page >= of;
    return b;
  };
  row.append(
    to("‹", "Previous page", at - 1),
    el("span", "", `${at + 1} of ${of}`),
    to("›", "Next page", at + 1),
  );
  return [row];
}
