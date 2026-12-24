/**
 * A bail out being counted down (src/sim/partyCrew.ts): BAIL OUT IN on the cockpit's screens, and, seen from outside,
 * over the view, with CANCEL for whoever called it here.
 */
import { bailing } from "../render/bailSheet";
import { send } from "./simLink";

/** Who called the bail out that is counted down, if it was called from here. */
let mine: string | null = null;
export const calledBail = (id: string) => (mine = id);
const cancel = () => mine && send({ type: "eva", id: mine, act: "stay" });

let box: { el: HTMLElement; n: HTMLElement; btn: HTMLButtonElement } | null =
  null;
function make() {
  const el = document.createElement("div");
  el.style.cssText =
    "position:fixed;left:50%;top:9%;transform:translateX(-50%);z-index:40;text-align:center;" +
    "font:700 22px ui-monospace,Menlo,monospace;color:#ff6b55;letter-spacing:.12em;" +
    "background:rgba(20,4,3,.78);border:3px solid #ff6b55;border-radius:10px;padding:14px 30px 16px";
  el.innerHTML = `<div>BAIL OUT IN</div><div style="font-size:84px;line-height:1.05"></div>`;
  const btn = document.createElement("button");
  btn.textContent = "Cancel";
  btn.style.cssText =
    "margin-top:8px;font:600 18px system-ui,sans-serif;padding:6px 26px;border-radius:7px;" +
    "border:1px solid #ffb0a6;background:#ff6b55;color:#1a0503;cursor:pointer";
  btn.onclick = cancel;
  el.appendChild(btn);
  document.body.appendChild(el);
  return { el, n: el.children[1] as HTMLElement, btn };
}

/** Each snapshot: brace, s still to go of the count; none, there is none. inside: in the cockpit, where only its screens say it. */
export function showBail(brace: number | undefined, inside: boolean) {
  bailing.left = brace ?? null;
  if (brace === undefined) {
    // (called, and not yet counting: the call is still on its way)
    if (box) mine = null;
    bailing.cancel = null;
    box?.el.remove();
    box = null;
    return;
  }
  bailing.cancel = mine ? cancel : null;
  box ??= make();
  box.el.style.display = inside ? "none" : "";
  box.n.textContent = String(Math.max(1, Math.ceil(brace)));
  box.btn.style.display = mine ? "" : "none";
}
