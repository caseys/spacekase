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
  type Dest,
  type InvCtx,
  type Near,
  type Pick,
} from "../ui/invData";
import { defOf } from "../vessel/inventory";
import type { Item } from "../vessel/items";
import { WORN, kitOf } from "../vessel/kit";
import type { GadgetNow } from "./vrGadget";

/**
 * The inventory of one of the crew, in a headset: on their watch, as its screen's buttons. The same things by the same
 * rules as the page's (both take them from src/ui/invData.ts, and src/sim/kitCrew.ts does them). The suit first, with a
 * key for each locker in reach and for the ground. Touch a thing, then the place it goes: only those it can go to are there.
 * A hose that is out is steered and let go from the same screen (app/evaMenus.ts).
 */
/** Things to a screen: what is more is turned to. */
const PER = 8;

type Button = Omit<GadgetNow["buttons"][number], "key">;
interface Thing {
  id: Item["id"];
  n: number;
}
const named = (it: Thing) => {
  const d = defOf(it.id);
  const name = d?.short ?? d?.name ?? "Unknown thing";
  return it.n > 1 ? `${name} ×${it.n}` : name;
};

export class VrInventory {
  private who: string | null = null;
  private picked: Pick | null = null;
  /** What is open: a locker, by its part, or what lies on the ground; null: the suit. */
  private open: number | "ground" | null = null;
  private page = 0;
  private since: string | null | undefined;
  private now: GadgetNow | null = null;
  constructor(private readonly view: () => { readonly on: boolean } | null) {}

  get on() {
    return !!this.who;
  }
  /** In a headset the page's panel stays shut: it is on the watch instead. */
  active() {
    return !!this.view()?.on;
  }
  /** Opens it for this person, or shuts it if it is open for them. part: a locker, shown first. */
  toggle(id: string, part: number | null) {
    if (this.who === id && part === null) return this.close();
    this.who = id;
    this.open = part;
    this.picked = null;
    this.page = 0;
    this.since = undefined;
    this.now = null;
  }
  close() {
    this.who = null;
    this.picked = null;
    this.now = null;
  }
  /** What the watch's screen has of it. */
  watch() {
    return this.who ? this.now : null;
  }

  private look(open: number | "ground" | null) {
    this.open = open;
    this.page = 0;
  }

  /** Each frame. */
  tick(ctx: InvCtx) {
    const id = this.who;
    if (!id) return;
    this.since ??= ctx.view;
    const me =
      ctx.snap.crew.out.find((o) => o.id === id) ??
      ctx.snap.crew.aboard.find((c) => c.id === id);
    if (ctx.view === "map" || ctx.view !== this.since || !me)
      return this.close();
    const near = nearOf(ctx, id, null);
    const lying = ctx.ground(id);
    const k = kitOf({ kit: me.kit });
    const locker = near.find((n) => n.part === this.open);
    if (typeof this.open === "number" && !locker) this.look(null);
    if (this.open === "ground" && !lying.length) this.look(null);
    const src = source(k, near, lying, this.picked);
    if (!src) this.picked = null;
    /** The key at the head: whose this is, or what is picked or open, and pressing it goes back. */
    let head: Button;
    let rest: Button[];
    const thing = (it: Thing, pick: Pick): Button => ({
      label: named(it),
      act: () => {
        this.picked = pick;
        this.page = 0;
      },
    });
    if (src) {
      const drop = () => {
        this.picked = null;
        this.page = 0;
      };
      head = { label: named(src.item), on: true, act: drop };
      const to: [string, Dest][] = [
        ...PLACES.map((w): [string, Dest] => [
          LABEL[w],
          { to: { at: "worn", w } },
        ]),
        ["Free place", { to: { at: "pocket", i: 0 } }],
        ["Both hands", { to: { at: "hands" } }],
        ...near.map((n: Near): [string, Dest] => [
          n.name,
          { to: { at: "part", i: 0 }, part: n.part },
        ]),
        ["On the ground", { to: { at: "ground" } }],
      ];
      const use =
        hoseOf(src, drop) ?? weldOf(ctx, src) ?? useOf(id, src) ?? null;
      rest = [
        ...(use
          ? [
              {
                label: use.label,
                hot: true,
                act: () => {
                  use.act();
                  drop();
                },
              },
            ]
          : []),
        ...to
          .filter(([, d]) => fits(ctx, k, near, src, d))
          .map(([label, d]) => ({
            label,
            act: () => {
              move(ctx, id, near, src, d);
              drop();
            },
          })),
      ];
    } else if (locker && this.open !== null) {
      head = { label: locker.name, on: true, act: () => this.look(null) };
      rest = places(locker.items).map(({ at, n }) =>
        thing(
          { id: locker.items[at].id, n },
          { at: "part", part: locker.part, i: at },
        ),
      );
    } else if (this.open === "ground") {
      head = { label: "On the ground", on: true, act: () => this.look(null) };
      rest = lying.map((l) =>
        thing({ id: l.thing, n: l.n }, { at: "ground", ref: l.id }),
      );
    } else {
      head = {
        label: `Suit · ${ctx.nameOf(id)}`,
        on: true,
        act: () => this.close(),
      };
      rest = [
        ...PLACES.filter((w) => k.worn.includes(w)).map((w) =>
          thing({ id: WORN[w], n: 1 }, { at: "worn", w }),
        ),
        ...places(k.items).map(({ at, n }) =>
          thing({ id: k.items[at].id, n }, { at: "free", i: at }),
        ),
        ...(k.hands ? [thing(k.hands, { at: "hands" })] : []),
        ...near.map((n) => ({ label: n.name, act: () => this.look(n.part) })),
        ...(lying.length
          ? [{ label: "On the ground", act: () => this.look("ground") }]
          : []),
        ...(near.length || lying.length
          ? []
          : [{ label: "Nothing in reach", act: () => {} }]),
      ];
    }
    const pages = Math.max(1, Math.ceil(rest.length / PER));
    const at = this.page % pages;
    const more: Button[] =
      pages > 1 ? [{ label: "MORE", act: () => void this.page++ }] : [];
    this.now = {
      gauges: [],
      buttons: [head, ...rest.slice(at * PER, (at + 1) * PER), ...more].map(
        (b, i) => ({ ...b, key: `inv${i}` }),
      ),
    };
  }
}
