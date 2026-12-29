/**
 * The page while a headset is worn: one card with a way back, and nothing else. The rest is hidden, so the browser keeps
 * none of it laid out or painted; the game's own picture is not painted either, as nothing is drawn into it then.
 */
let card: HTMLElement | null = null;

/** back: worn, and how to take it off; null: back on the flat screen. */
export function vrWorn(back: (() => void) | null) {
  document.documentElement.classList.toggle("vr-worn", !!back);
  card?.remove();
  card = null;
  if (!back) return;
  card = document.createElement("div");
  card.className = "vr-worn";
  const said = document.createElement("div");
  said.textContent = "Playing in the headset";
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Back to flat screen";
  button.onclick = back;
  card.append(said, button);
  document.body.append(card);
}
