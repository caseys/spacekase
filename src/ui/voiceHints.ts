/** Flashes the controls Mission Control is talking about. `targets` is re-read while the line is live, so a control stops
 *  flashing once it has been used and the next one in the sequence takes over. A target is a selector, and after a "|" the
 *  action it stands for (bindings.ts): where there are keys, the one that does it now is shown beside it, and the cabin's
 *  boards light their own key for it (`pointed`). Without a selector it is lit in a headset alone. */
import { ACTIONS, cap, type ActionId } from "./bindings";
import { inSight } from "./column";

/** s for which a lesson's are shown. */
export const HINTED = 12;
export const SHIP = "ship"; // a ring round the vessel, which the chase camera holds in the middle of the screen
/** An action, or what only a cabin's boards or the planner in a headset's map have a key for. */
export type Pointed =
  | ActionId
  | "recover"
  | "warpBurn"
  | `plan:${string}`
  | `screen:${"supplies" | "stages" | "flight" | "air"}`;
/** What is being pointed at just now. */
export const pointed = new Set<Pointed>();
/** Whether what does this in a cabin is lit just now: it blinks while it is pointed at. */
export const beckons = (id: string) =>
  pointed.size > 0 && pointed.has(id as Pointed) && blinks();
export const blinks = () => performance.now() % 600 < 350;
/** Something is pointed at that isn't in the planner of a headset's map. */
export const elsewhere = () =>
  [...pointed].some((id) => !id.startsWith("plan:"));
let ring: HTMLElement | null = null;
let lit: Element[] = [];
let timer = 0;
const caps = new Map<Pointed, HTMLElement>();
const isAction = (id: Pointed): id is ActionId =>
  ACTIONS.some((a) => a.id === id);

function find(s: string): Element[] {
  if (s !== SHIP)
    return [...new Set([...document.querySelectorAll(s)].map(inSight))];
  if (!ring) {
    ring = document.createElement("div");
    ring.className = "vo-ship";
  }
  if (!ring.isConnected) document.body.append(ring);
  return [ring];
}

/** The key for it, on the upper right corner of the first of its controls that is in sight; to the left of one near the right edge. */
function showCaps(at: Map<Pointed, Element[]>) {
  for (const [id, e] of caps) {
    if (at.has(id)) continue;
    e.remove();
    caps.delete(id);
  }
  if (document.body.classList.contains("touch")) return;
  for (const [id, on] of at) {
    const box = on.map((e) => e.getBoundingClientRect()).find((b) => b.width);
    const text = isAction(id) && cap(id);
    let e = caps.get(id);
    if (!box || !text) {
      e?.remove();
      caps.delete(id);
      continue;
    }
    if (!e) {
      e = document.createElement("kbd");
      e.className = "vo-cap";
      caps.set(id, e);
      document.body.append(e);
    }
    e.textContent = text;
    const left = box.right > innerWidth - 80;
    e.classList.toggle("left", left);
    e.style.left = `${left ? box.left - 6 : box.right}px`;
    e.style.top = `${left ? box.top + box.height / 2 : box.top}px`;
  }
}

function paint(targets: string[]) {
  const at = new Map<Pointed, Element[]>();
  const next: Element[] = [];
  for (const t of targets) {
    const [s, id] = t.split("|") as [string, Pointed?];
    const found = s ? find(s) : [];
    next.push(...found);
    if (id) at.set(id, [...(at.get(id) ?? []), ...found]);
  }
  for (const e of lit) {
    if (!next.includes(e)) {
      e.classList.remove("vo-hint");
      if (e === ring) ring.remove();
    }
  }
  for (const e of next) e.classList.add("vo-hint");
  lit = next;
  pointed.clear();
  for (const id of at.keys()) pointed.add(id);
  showCaps(at);
}

export function clearHints() {
  clearInterval(timer);
  paint([]);
}

export function showHints(targets: () => string[], seconds: number) {
  clearHints();
  const until = performance.now() + seconds * 1000;
  const tick = () => {
    if (
      performance.now() > until ||
      document.body.classList.contains("editing")
    )
      clearHints();
    else paint(targets());
  };
  timer = window.setInterval(tick, 200);
  tick();
}
