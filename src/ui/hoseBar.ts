import { hose } from "../app/hose";
import { info } from "./info";
import { el } from "./worlds";

/** The hose, once it is run: what goes through it, which way, and a button to let go. */
let bar: HTMLElement | null = null;
const frame = () => {
  if (bar) return bar;
  bar = el("div", "hose-bar");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Hose");
  document.body.append(bar);
  return bar;
};
function draw() {
  const l = hose.link;
  const b = frame();
  b.hidden = !hose.here;
  if (!l || b.hidden) return;
  const [from, into] = hose.names() ?? ["?", "?"];
  const what = el("select") as HTMLSelectElement;
  what.setAttribute("aria-label", "What goes through the hose");
  for (const [id, name] of hose.kinds()) {
    const o = el("option", "", name) as HTMLOptionElement;
    o.value = id;
    what.append(o);
  }
  what.value = l.what;
  what.onchange = () => hose.set(what.value);
  const way = el(
    "button",
    "",
    l.out ? `${from} → ${into}` : `${from} ← ${into}`,
  );
  way.title = l.out
    ? `${from} gives to ${into}: click to turn it round`
    : `${into} gives to ${from}: click to turn it round`;
  way.onclick = () => hose.set(l.what, !l.out);
  const off = el("button", "", "Let go");
  off.onclick = () => hose.release();
  b.replaceChildren(
    el("b", "", "Hose"),
    what,
    way,
    off,
    ...(l.note ? [el("span", "hose-note", l.note)] : []),
  );
  const i = info("hose", "the hose", [
    "A hose between two ships of yours that you stand within 20 m of. It stretches as far as they go, and goes on when you fly something else. What goes through goes as between docked ships, both ways, until you let go, or the ships go to different worlds or move apart faster than 2 m/s.",
  ]);
  b.append(i.button, i.box);
}
hose.onChange(draw);
