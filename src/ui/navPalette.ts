/**
 * The map's palette as one card, bottom right: the target on top (src/ui/mapInfo.ts), then the tabs and what is under them
 * (#node). Each part still shows and hides itself; the card is there while either is, and tells the CSS how tall it is.
 */
export function joinPalette(node: HTMLElement, target: HTMLElement) {
  const card = document.createElement("div");
  card.id = "navpal";
  node.before(card);
  card.append(target, node);
  const shown = (e: HTMLElement) => getComputedStyle(e).display !== "none";
  const look = () => {
    const any = shown(node) || shown(target);
    card.style.display = any ? "" : "none";
    card.classList.toggle("both", shown(node) && shown(target));
  };
  new MutationObserver(look).observe(card, {
    subtree: false,
    childList: true,
    attributes: true,
    attributeFilter: ["style", "class", "hidden"],
  });
  for (const e of [node, target])
    new MutationObserver(look).observe(e, {
      attributes: true,
      attributeFilter: ["style", "class", "hidden"],
    });
  look();
  // The staging palette stops short of this one.
  new ResizeObserver(() =>
    document.body.style.setProperty("--node-h", `${card.offsetHeight}px`),
  ).observe(card);
  // Map drags, wheel and keys stay off the card.
  card.addEventListener("pointerdown", (e) => e.stopPropagation());
  card.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
  return card;
}
