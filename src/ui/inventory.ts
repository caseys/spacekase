import { alike } from "../sim/vec";
import type { Card } from "./cards";
import "./hoseBar";
import { picture } from "../editor/lockerGrid";
import type { InvCtx } from "./invData";
import type { GadgetNow } from "../render/vrGadget";
import type { Snapshot } from "../sim/protocol";
import {
  LABEL,
  PLACES,
  fits,
  hoseOf,
  weldOf,
  move,
  nearOf,
  places,
  source,
  useOf,
  type Near,
  type Pick,
} from "./invData";
import { evaId } from "../app/ctx";
import type { MenuRow } from "./partMenu";
import type { EvaButton } from "./eva";
import { titled } from "./info";
import { defOf, usedOf } from "../vessel/inventory";
import type { Lying } from "../world/lying";
import {
  POCKETS,
  WORN,
  kgOfPerson,
  kitOf,
  BODY_KG,
  type Kit,
  type Place,
} from "../vessel/kit";

const num = (x: number) => `${+x.toFixed(x < 10 ? 2 : 1)}`;
const el = <K extends keyof HTMLElementTagNameMap>(
  t: K,
  cls = "",
  text = "",
) => {
  const e = document.createElement(t);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

let root: HTMLElement | null = null;
let who: string | null = null;
let focus: number | null = null;
let picked: Pick | null = null;
/** A copy of what it was last drawn for (null: to be drawn anew). */
let last: unknown = null;
/** When it was last looked at, and until when that is done every frame: what one does in it shows at once. */
let looked = 0;
let awake = 0;
/** The pane shown: "me", "p" and a part's number, or "ground". */
let tab = "me";
/** On a phone: the list of panes is shown, not one of them. */
let listed = true;
/** The menu of the panes past the third is open. */
let more = false;
const phone = () => matchMedia("(max-width: 700px)").matches;

/** One pane of the panel: the person's, a locker's or the ground's; to: what dropping a thing on its tab does. */
interface Pane {
  key: string;
  label: string;
  sub: string;
  pane: HTMLElement;
  to?: { place: Place; at?: number };
}
/** Whose view it was when the panel was opened. */
let since: string | null | undefined;

const same = (a: Pick | null, b: Pick) =>
  JSON.stringify(a) === JSON.stringify(b);

/** One square for each place, as the builder's grid has them: a picture and a count, or a plain dashed place. */
function cell(
  id: string | null,
  n: number,
  label: string,
  on: boolean,
  click?: () => void,
) {
  const b = el("button", id ? "lk-cell" : "lk-cell empty");
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.setAttribute("aria-pressed", String(on));
  if (on) b.classList.add("on");
  if (id) picture(b, id);
  if (n > 1) b.append(el("span", "lk-n", String(n)));
  if (click) b.onclick = click;
  else b.tabIndex = -1;
  return b;
}
function build(
  ctx: InvCtx,
  id: string,
  near: Near[],
  kit: Kit | undefined,
  lying: Lying[],
) {
  const k = kitOf({ kit });
  const actions = el("div", "lk-tools inv-do");
  const all: [Pick, HTMLElement][] = [];
  const picks = () => source(k, near, lying, picked);
  const go = (to: Place, part?: number) => {
    const s = picks();
    if (s && move(ctx, id, near, s, { to, part })) picked = null;
  };
  const mark = () => {
    for (const [p, b] of all) {
      const on = same(picked, p);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    actions.replaceChildren();
    const s = picks();
    if (!s) return;
    const name = defOf(s.item.id)?.name ?? "Unknown thing";
    const can = (to: Place, part?: number) =>
      fits(ctx, k, near, s, { to, part });
    const btn = (label: string, say: string, to: Place, at?: number) => {
      const b = el("button", "lk-btn", label);
      b.type = "button";
      b.title = say;
      b.setAttribute("aria-label", say);
      b.onclick = () => go(to, at);
      return b;
    };
    const bits: HTMLElement[] = [el("span", "lk-name", `${name} ×${s.item.n}`)];
    const low = name.toLowerCase();
    const use = useOf(id, s);
    if (use) {
      const b = el("button", "lk-btn", use.label);
      b.type = "button";
      b.onclick = () => {
        picked = null;
        use.act();
      };
      bits.push(b);
    }
    const w = PLACES.find((x) => can({ at: "worn", w: x }));
    if (w) bits.push(btn("Put on", `Put on the ${low}`, { at: "worn", w }));
    if (can({ at: "pocket", i: 0 }))
      bits.push(
        btn("Suit", `Put the ${low} in a free place`, {
          at: "pocket",
          i: 0,
        }),
      );
    if (can({ at: "hands" }))
      bits.push(
        btn("Hands", `Carry the ${low} in both hands`, { at: "hands" }),
      );
    for (const n of near)
      if (can({ at: "part", i: 0 }, n.part))
        bits.push(
          btn(
            `→ ${n.name}`,
            `Put the ${low} in ${n.name}`,
            { at: "part", i: 0 },
            n.part,
          ),
        );
    const run = hoseOf(s, () => inventory.close());
    if (run) {
      const b = el("button", "lk-btn", run.label);
      b.type = "button";
      b.title = "Run the hose to a ship of yours within 20 m of this one";
      b.onclick = run.act;
      bits.push(b);
    }
    const weld = weldOf(ctx, s);
    if (weld) {
      const b = el("button", "lk-btn", weld.label);
      b.type = "button";
      b.title = `Hold the ${low} in the welding tool's beam, to weld it on a ship`;
      b.onclick = weld.act;
      bits.push(b);
    }
    // In a world shared with others nothing lies on the ground: what is in both hands can only be let go.
    if (can({ at: "ground" }))
      bits.push(
        btn(
          ctx.shared ? "Let go" : "Put down",
          ctx.shared
            ? `Let go of the ${low}: it is gone`
            : `Put the ${low} down on the ground`,
          { at: "ground" },
        ),
      );
    actions.append(...bits);
  };
  const pick = (p: Pick) => () => {
    picked = same(picked, p) ? null : p;
    mark();
  };
  /** Dragging a cell on to a place or a locker does what its button would. */
  const drag = (b: HTMLElement, p: Pick) => {
    b.draggable = true;
    b.ondragstart = (e) => {
      picked = p;
      mark();
      e.dataTransfer?.setData("text/plain", "inv");
    };
  };
  const drop = (b: HTMLElement, to: Place, at?: number) => {
    b.ondragover = (e) => e.preventDefault();
    b.ondrop = (e) => {
      e.preventDefault();
      go(to, at);
    };
  };

  const panes: Pane[] = [];

  // The suit: what is worn, each in a place of its own, then the free places and both hands, in one row.
  const suit = el("section", "inv-pane");
  const gear = kgOfPerson({ kit }) - BODY_KG;
  const free = usedOf(k.items);
  const line = el(
    "div",
    "lk-line",
    `${num(free.volume)} / ${POCKETS.volume} L · ${num(gear)} kg`,
  );
  suit.append(
    ...titled(line, "inventory", "the inventory", [
      "One inventory for each person: what they wear, each in a place of its own, and two free places for small things of up to 5 liters. Bigger things are worn, put in a locker, or carried in both hands. A thing taken off keeps its state: the jetpack its propellant, the parachute whether it wants repacking. What is carried weighs.",
    ]),
  );
  const row = el("div", "inv-grid");
  for (const w of PLACES) {
    const here = k.worn.includes(w);
    const p: Pick = { at: "worn", w };
    const b = cell(
      here ? WORN[w] : null,
      1,
      here ? LABEL[w] : `${LABEL[w]}: not worn`,
      same(picked, p),
      here ? pick(p) : undefined,
    );
    b.classList.add("worn");
    if (here) {
      all.push([p, b]);
      drag(b, p);
    }
    drop(b, { at: "worn", w });
    row.append(b);
  }
  const used = places(k.items);
  const pockets: HTMLElement[] = [];
  for (let i = 0; i < POCKETS.slots; i++) {
    const c = used[i];
    const p: Pick = { at: "free", i: c?.at ?? -1 };
    const b = cell(
      c ? k.items[c.at].id : null,
      c?.n ?? 0,
      c ? (defOf(k.items[c.at].id)?.name ?? "Unknown thing") : "Free place",
      !!c && same(picked, p),
      c ? pick(p) : undefined,
    );
    if (c) {
      all.push([p, b]);
      drag(b, p);
    }
    drop(b, { at: "pocket", i: 0 });
    pockets.push(b);
  }
  row.append(...pockets);
  const hp: Pick = { at: "hands" };
  const hb = cell(
    k.hands?.id ?? null,
    k.hands?.n ?? 0,
    k.hands ? "Both hands" : "Both hands: empty",
    same(picked, hp),
    k.hands ? pick(hp) : undefined,
  );
  hb.classList.add("hands");
  if (k.hands) {
    all.push([hp, hb]);
    drag(hb, hp);
  }
  drop(hb, { at: "hands" });
  row.append(hb);
  suit.append(row);
  panes.push({
    key: "me",
    label: ctx.nameOf(id),
    sub: `${num(free.volume)}/${POCKETS.volume} L`,
    pane: suit,
    to: { place: { at: "pocket", i: 0 } },
  });

  // Each locker in reach, a pane of its own.
  for (const n of near) {
    const u = usedOf(n.items);
    const pane = el("section", "inv-pane");
    pane.append(
      el("div", "lk-line", `${num(u.volume)} / ${num(n.lock.volume)} L`),
    );
    const grid = el("div", "inv-grid");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", `${n.name}: ${n.lock.slots} places`);
    const lit = places(n.items);
    for (const c of lit) {
      const it = n.items[c.at];
      const p: Pick = { at: "part", part: n.part, i: c.at };
      const b = cell(
        it.id,
        c.n,
        `${defOf(it.id)?.name ?? "Unknown thing"}, ${c.n}`,
        same(picked, p),
        pick(p),
      );
      all.push([p, b]);
      drag(b, p);
      grid.append(b);
    }
    for (let i = lit.length; i < n.lock.slots; i++)
      grid.append(cell(null, 0, "Empty place", false));
    drop(grid, { at: "part", i: 0 }, n.part);
    pane.append(grid);
    panes.push({
      key: `p${n.part}`,
      label: n.name,
      sub: `${num(u.volume)}/${num(n.lock.volume)} L`,
      pane,
      to: { place: { at: "part", i: 0 }, at: n.part },
    });
  }
  // What lies on the ground in reach.
  const downOk = ctx.putOk() && !ctx.shared;
  if (lying.length || downOk) {
    const pane = el("section", "inv-pane");
    const grid = el("div", "inv-grid");
    for (const x of lying) {
      const p: Pick = { at: "ground", ref: x.id };
      const b = cell(
        x.thing,
        x.n,
        `${defOf(x.thing)?.name ?? "Unknown thing"} on the ground`,
        same(picked, p),
        pick(p),
      );
      all.push([p, b]);
      drag(b, p);
      grid.append(b);
    }
    if (!lying.length) pane.append(el("div", "lk-line", "Nothing here"));
    pane.append(grid);
    if (downOk) drop(pane, { at: "ground" });
    panes.push({
      key: "ground",
      label: "Ground",
      sub: lying.length ? String(lying.length) : "",
      pane,
      to: downOk ? { place: { at: "ground" } } : undefined,
    });
  }
  mark();
  return { panes, actions, go };
}

/** The head (tabs; on a phone the list, or Back), then the pane chosen and what can be done with the thing picked. */
function draw(
  r: HTMLElement,
  ctx: InvCtx,
  { panes, actions, go }: ReturnType<typeof build>,
) {
  const show = (k: string) => () => {
    tab = k;
    listed = false;
    more = false;
    last = null;
  };
  const x = el("button", "inv-x", "✕");
  x.type = "button";
  x.title = "Close";
  x.setAttribute("aria-label", "Close the inventory");
  x.onclick = () => inventory.close();
  const cur = panes.find((p) => p.key === tab) ?? panes[0];
  tab = cur.key;
  const head = el("div", "inv-head");
  if (phone()) {
    if (listed) {
      head.append(el("b", "", panes[0].label), x);
      const list = el("div", "inv-list");
      for (const p of panes) {
        const b = el("button", "inv-li", p.label);
        b.type = "button";
        b.append(el("span", "", p.sub));
        b.onclick = show(p.key);
        list.append(b);
      }
      return r.replaceChildren(head, list, actions);
    }
    const back = el("button", "inv-back", "‹ Back");
    back.type = "button";
    back.onclick = () => {
      listed = true;
      last = null;
    };
    head.append(back, el("b", "", cur.label), x);
    return r.replaceChildren(head, cur.pane, actions);
  }
  // Wide: tabs; past three, the rest in a menu.
  const bar = el("div", "env-tabs inv-tabs");
  bar.setAttribute("role", "tablist");
  const room = panes.length > 4 ? 3 : panes.length;
  const tabOf = (p: Pane, label = p.label) => {
    const b = el("button", "env-tab", label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(p === cur));
    b.title = p.sub ? `${p.label} · ${p.sub}` : p.label;
    b.classList.toggle("on", p === cur);
    b.onclick = show(p.key);
    // Dragging a thing on to a tab puts it there.
    const to = p.to;
    if (to) {
      b.ondragover = (e) => {
        e.preventDefault();
        b.classList.add("drop");
      };
      b.ondragleave = () => b.classList.remove("drop");
      b.ondrop = (e) => {
        e.preventDefault();
        go(to.place, to.at);
      };
    }
    return b;
  };
  bar.append(...panes.slice(0, room).map((p) => tabOf(p)));
  const rest = panes.slice(room);
  let menu: HTMLElement | null = null;
  if (rest.length) {
    const inRest = rest.includes(cur);
    const m = el(
      "button",
      "env-tab inv-more",
      `${inRest ? cur.label : "More"} ▾`,
    );
    m.type = "button";
    m.setAttribute("aria-expanded", String(more));
    m.classList.toggle("on", inRest);
    m.onclick = () => {
      more = !more;
      last = null;
    };
    bar.append(m);
    if (more) {
      menu = el("div", "inv-menu");
      for (const p of rest) menu.append(tabOf(p));
    }
  }
  head.append(bar, x);
  r.replaceChildren(...(menu ? [head, menu] : [head]), cur.pane, actions);
}

function frame(): HTMLElement {
  if (root) return root;
  const r = (root = el("div", "inv-panel"));
  r.setAttribute("role", "dialog");
  r.setAttribute("aria-label", "Inventory");
  r.hidden = true;
  r.onkeydown = (e) => {
    if (e.key === "Escape") inventory.close();
  };
  for (const ev of ["click", "drop", "keydown", "change"])
    r.addEventListener(ev, () => (awake = performance.now() + 1000), true);
  document.body.append(r);
  return r;
}

/** In a headset the panel is on the watch (src/render/vrInventory.ts): the same things, by the same rules. */
export interface Headset {
  readonly on: boolean;
  active(): boolean;
  toggle(id: string, part: number | null): void;
  close(): void;
  tick(ctx: InvCtx): void;
  /** What the watch's screen has of it, while it is open. */
  watch(): GadgetNow | null;
}
export const inventory = {
  headset: null as Headset | null,
  get on() {
    return this.headset?.active() ? this.headset.on : !!root && !root.hidden;
  },
  /** Opens it for this person (focus: a locker of the ship, shown first); the same again closes it. */
  toggle(id: string | null, part: number | null = null): true {
    if (!id) return true;
    if (this.headset?.active()) {
      this.headset.toggle(id, part);
      return true;
    }
    if (this.on && who === id && part === null) return this.close();
    who = id;
    focus = part;
    tab = part === null ? "me" : `p${part}`;
    listed = part === null;
    more = false;
    picked = null;
    last = null;
    frame().hidden = false;
    since = undefined;
    return true;
  },
  close(): true {
    this.headset?.close();
    if (root) root.hidden = true;
    picked = null;
    return true;
  },
  /** The open panel as a card says it (cards.ts), for whoever can't see it: what is in it, its Close, and Weld for a packed part. */
  card(ctx: InvCtx): Card | null {
    if (!this.on || this.headset?.active() || !who) return null;
    const id = who;
    const me =
      ctx.snap.crew.out.find((o) => o.id === id) ??
      ctx.snap.crew.aboard.find((c) => c.id === id);
    if (!me) return null;
    const k = kitOf({ kit: me.kit });
    const near = nearOf(ctx, id, focus);
    const lying = ctx.ground(id);
    const named = (thing: string) => defOf(thing)?.name ?? "Unknown thing";
    const all = (items: readonly { id: string; n: number }[]) =>
      items.map((x) => `${named(x.id)} ×${x.n}`).join(", ") || "nothing";
    const welds = new Map<string, () => void>();
    for (const p of [
      ...k.items.map((_, i): Pick => ({ at: "free", i })),
      ...near.flatMap((n) =>
        n.items.map((_, i): Pick => ({ at: "part", part: n.part, i })),
      ),
    ]) {
      const s = source(k, near, lying, p);
      const weld = s && weldOf(ctx, s);
      if (s && weld) welds.set(`Weld: ${named(s.item.id)}`, weld.act);
    }
    return {
      title: `Inventory of ${ctx.nameOf(id)}`,
      text: [
        `Wears: ${k.worn.map((w) => LABEL[w]).join(", ") || "nothing"}`,
        `In the suit's places: ${all(k.items)}`,
        `In both hands: ${all(k.hands ? [k.hands] : [])}`,
        ...near.map((n) => `In ${n.name}: ${all(n.items)}`),
        lying.length &&
          `On the ground: ${all(lying.map((x) => ({ id: x.thing, n: x.n })))}`,
      ]
        .filter(Boolean)
        .join(". "),
      buttons: [
        ...[...welds].map(([label, act]) => ({ label, act })),
        { label: "Close inventory", act: () => void this.close() },
      ],
    };
  },
  /** Is it time to look again (tick)? Ten times a second, and each frame when the view changed or just after something was done in it. */
  due(view: InvCtx["view"]) {
    const t = performance.now();
    if (
      !this.headset?.active() &&
      last &&
      view === since &&
      t > awake &&
      t - looked < 100
    )
      return false;
    looked = t;
    return true;
  },
  /** Draws it again if what it shows has changed. */
  tick(ctx: InvCtx) {
    if (this.headset?.active()) return this.headset.tick(ctx);
    if (!this.on || !root || !who) return;
    const id = who;
    const { snap } = ctx;
    // It goes when the view leaves that person, or the map opens.
    since ??= ctx.view;
    if (ctx.view === "map" || ctx.view !== since) return this.close();
    const me =
      snap.crew.out.find((o) => o.id === id) ??
      snap.crew.aboard.find((c) => c.id === id);
    if (!me) return this.close();
    const near = nearOf(ctx, id, focus);
    const lying = ctx.ground(id);
    const now = [
      id,
      me.kit,
      near,
      lying,
      ctx.putOk(),
      tab,
      listed,
      more,
      phone(),
    ];
    if (alike(now, last)) return;
    last = structuredClone(now);
    draw(root, ctx, build(ctx, id, near, me.kit, lying));
  },
};

/** A row in a menu that opens the inventory: of this person, or of the one who can reach this locker (part). */
export function inventoryRow(
  snap: Snapshot,
  id: string | null,
  part?: number,
  prefer = evaId,
): MenuRow[] {
  const near = snap.crew.near ?? {};
  if (part === undefined && id === prefer) return []; // theirs is in the bar already
  const who =
    part === undefined
      ? id
      : ((prefer && near[prefer]?.includes(part)
          ? prefer
          : Object.keys(near).find((k) => near[k].includes(part))) ?? null);
  return who
    ? [
        {
          kind: "button",
          label: "Inventory",
          on: inventory.on,
          act: () => inventory.toggle(who, part ?? null),
        },
      ]
    : [];
}

/** The button in the bar of somebody outside. A key no mod can take: the back quote. */
export const inventoryButton = (id: string): EvaButton => ({
  key: "`",
  label: "Inventory",
  act: () => inventory.toggle(id),
  on: inventory.on,
  keep: true,
});
