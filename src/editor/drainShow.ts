import * as THREE from "three/webgpu";
import { normalLocal, positionLocal, vec3 } from "three/tsl";
import { signal } from "../render/vivid";
import { compile, type Craft } from "../vessel/craft";
import { drawPlan, misroutes } from "../vessel/feed";
import { tanksOf } from "../vessel/tanks";

/** The tank colours, in the order they drain: first, then, last. */
const HUES = [0x3cc8ff, 0xffb02e, 0xb08cff];
/** An engine fed the wrong fuel, and the tanks that feed it: --danger. */
const WRONG = 0xff5f56;
const WORDS = ["First", "Then", "Last"];
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const LOCK =
  '<svg viewBox="0 0 12 12" width="12" height="12"><rect x="2" y="5.5" width="8" height="5.5" rx="1.2" fill="currentColor"/><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';

/** A tinted copy of a tank's shape (front faces, a hair out) and a thicker pale-edged shell behind it: the same pair per colour. */
const mats = new Map<number, THREE.Material[]>();
const looks = (h: number) => {
  let m = mats.get(h);
  if (!m) {
    const make = (side: THREE.Side, w: number, opacity: number) =>
      signal(
        Object.assign(new THREE.MeshBasicNodeMaterial(), {
          color: new THREE.Color(h),
          side,
          transparent: true,
          opacity,
          depthWrite: false,
          positionNode: positionLocal.add(
            normalLocal.mul(vec3(w, w * 0.45, w)),
          ),
        }),
      );
    mats.set(
      h,
      (m = [
        make(THREE.FrontSide, 0.012, 0.4),
        make(THREE.BackSide, 0.05, 0.95),
      ]),
    );
  }
  return m;
};

/** A part (`g`, as it stands in the builder) tinted and outlined in a colour: its meshes copied into `into`, used again from `spare`. inv: from the world into `into`. */
export function outlined(
  g: THREE.Object3D,
  into: THREE.Group,
  inv: THREE.Matrix4,
  hue: number,
  spare: Map<THREE.Material, THREE.Mesh[]>,
) {
  const [fill, shell] = looks(hue);
  g.updateMatrixWorld(true);
  g.traverse((o) => {
    if (
      !(o instanceof THREE.Mesh) ||
      (o as { isSkinnedMesh?: boolean }).isSkinnedMesh
    )
      return;
    for (const [m, order] of [
      [fill, 9],
      [shell, 8],
    ] as const) {
      const x = spare.get(m)?.pop() ?? new THREE.Mesh(o.geometry, m);
      x.geometry = o.geometry;
      x.matrixWorldNeedsUpdate = true;
      x.matrixAutoUpdate = false;
      x.matrix.multiplyMatrices(inv, o.matrixWorld);
      x.renderOrder = order;
      into.add(x);
    }
  });
}

interface Tag {
  el: HTMLElement;
  at: THREE.Vector3;
}

/**
 * Where each engine draws its fuel, in the builder: with a stage of the Staging panel chosen (click its card), or engines
 * selected, the tanks they will draw are tinted and numbered in the order they drain, and a tank that gives nothing wears a lock.
 * An engine that is fed what it doesn't burn is red, and so are the tanks its route gets to that no other engine burns from.
 * Rebuilt only when the choice or the ship changes; the numbers follow the camera in tick().
 */
export class DrainShow {
  /** The stage chosen in the staging panel. */
  stage: number | null = null;
  /** Switched on in the tools menu (kept for the session): off, nothing shows. */
  on = false;
  private readonly group = new THREE.Group();
  private tags: Tag[] = [];
  private seen = "";
  private lastSel = "";

  constructor(
    private readonly model: THREE.Object3D,
    private readonly parts: THREE.Object3D,
    private readonly craft: () => Craft,
    private readonly sel: () => ReadonlySet<number>,
  ) {
    model.add(this.group);
  }

  /** A click in the staging panel: the card under it is chosen, or let go if it already was. */
  pick(e: MouseEvent, box: HTMLElement) {
    const t = e.target as HTMLElement;
    const card = t.closest<HTMLElement>(".sl-card[data-e]");
    if (
      !card ||
      card.classList.contains("locked") ||
      t.closest("button, input")
    )
      return;
    const n = Number(card.dataset.e);
    if (n < 0) return;
    if (!this.on) return;
    this.stage = this.stage === n ? null : n;
    this.show(true);
    this.mark(box);
  }
  /** Mark the chosen card (the panel is rebuilt now and then). */
  mark(box: HTMLElement) {
    box
      .querySelectorAll<HTMLElement>(".sl-card[data-e]")
      .forEach((c) =>
        c.classList.toggle(
          "drain",
          this.on && Number(c.dataset.e) === this.stage,
        ),
      );
  }

  /** The choice or the ship may have changed. force: the ship was rebuilt. */
  show(force = false) {
    const sel = [...this.sel()].sort().join();
    // Choosing parts lets go of a stage chosen before.
    if (sel && sel !== this.lastSel) this.stage = null;
    this.lastSel = sel;
    const key = `${this.stage}|${sel}`;
    if (!force && key === this.seen) return;
    this.seen = key;
    this.clear();
    if (!this.on) return;
    const craft = this.craft();
    const c = compile(craft);
    const plan = drawPlan(c);
    // Nothing chosen: the first stage to fire (the lowest number with engines).
    const stage =
      this.stage ??
      (sel
        ? null
        : c.engines.reduce<number | null>(
            (m, e) =>
              e.stage >= 0 && (m === null || e.stage < m) ? e.stage : m,
            null,
          ));
    if (stage === null && !sel) return;
    const lit = (e: number) => c.engines.find((x) => x.part === e);
    let used = plan.filter(
      (p) => p.k === (stage ?? -2) + 1 && lit(p.engine)?.stage === stage,
    );
    if (stage !== null && !used.length)
      used = plan.filter((p) => p.k === stage + 1);
    if (stage === null) {
      const ids = this.sel();
      const first = new Map<number, (typeof plan)[number]>();
      for (const p of plan)
        if (ids.has(craft.parts[p.engine].id) && !first.has(p.engine))
          first.set(p.engine, p);
      used = [...first.values()];
    }
    // Tanks drain by when their stage piece drops: the same number for all that drop together, one number for each piece.
    const pools = new Set(used.flatMap((p) => p.order.flat()));
    const leaves = (pool: number) => {
      const d = c.segments[c.pools[pool].seg].detach;
      return d < 0 ? Infinity : d;
    };
    const times = [...new Set([...pools].map(leaves))].sort((x, y) => x - y);
    const wrong = misroutes(c).filter((x) =>
      stage === null
        ? this.sel().has(craft.parts[x.part].id)
        : x.stage === stage,
    );
    if (!times.length && !wrong.length) return;
    const n = times.length;
    const hueOf = (r: number) =>
      HUES[r === 0 ? 0 : r === n - 1 ? HUES.length - 1 : 1];
    this.model.updateWorldMatrix(true, false);
    const inv = this.model.matrixWorld.clone().invert();
    const box = new THREE.Box3();
    const tag = (at: THREE.Vector3, hue: number, text: string | null) => {
      const el = document.createElement("div");
      const col = text === null ? "#9fb4c8" : hex(hue);
      el.style.cssText = `position:fixed;left:0;top:0;pointer-events:none;z-index:0;display:grid;place-items:center;min-width:22px;height:22px;border-radius:11px;font:700 12px system-ui;background:rgba(8,14,22,.85);border:2px solid ${col};color:${col};will-change:transform`;
      if (text === null) el.innerHTML = LOCK;
      else el.textContent = text;
      (document.getElementById("editor") ?? document.body).prepend(el);
      this.tags.push({ el, at });
    };
    /** Tints a part; `box` is then round it. False: it is not there to be seen. */
    const tint = (part: number, hue: number) => {
      const g = this.parts.children.find(
        (o) => o.userData.pid === craft.parts[part].id,
      );
      if (!g) return false;
      outlined(g, this.group, inv, hue, this.spare);
      box.setFromObject(g);
      return true;
    };
    const red = wrong.flatMap((x) => [
      x.part,
      ...x.pools.flatMap((q) => tanksOf(c, q).filter((i) => !c.parts[i].lock)),
    ]);
    for (const i of new Set(red)) tint(i, WRONG);
    for (const pool of pools) {
      const r = times.indexOf(leaves(pool));
      const hue = hueOf(r);
      const all = new THREE.Box3();
      for (const i of tanksOf(c, pool)) {
        if (!tint(i, hue)) continue;
        if (c.parts[i].lock) tag(box.getCenter(new THREE.Vector3()), hue, null);
        else all.union(box);
      }
      if (!all.isEmpty())
        tag(all.getCenter(new THREE.Vector3()), hue, String(r + 1));
    }
    if (n) this.drawLegend(n);
  }

  /** The First / Then / Last dots go into the legend beside the tools' buttons (.ed-legend), after the marks'. */
  private drawLegend(n: number) {
    const host = document.querySelector(".ed-legend");
    if (!host) return;
    for (const i of n <= 1 ? [0] : n === 2 ? [0, 2] : [0, 1, 2])
      host.insertAdjacentHTML(
        "beforeend",
        `<span class="dr"><i style="background:${hex(HUES[i])}"></i>${WORDS[i]}</span>`,
      );
    host.insertAdjacentHTML(
      "beforeend",
      '<span class="dr" title="Engines draw the tanks marked First until they are empty, then those marked Then. A lock means the tank gives nothing." style="cursor:help;opacity:.7">&#9432;</span>',
    );
  }

  /** The numbers follow the tanks on the screen (a hidden pane or a tank behind the camera: nothing). */
  tick(cam: THREE.PerspectiveCamera) {
    const v = new THREE.Vector3();
    for (const t of this.tags) {
      v.copy(t.at).project(cam);
      const on = v.z > -1 && v.z < 1;
      t.el.style.display = on ? "grid" : "none";
      if (on)
        t.el.style.transform = `translate(${((v.x + 1) / 2) * innerWidth - 11}px,${((1 - v.y) / 2) * innerHeight - 11}px)`;
    }
  }

  /**
   * Tinted copies taken off, by their colour's material, to be used again: that material holds on to each one it has
   * drawn, and freeing them would have its shader built anew at the next showing.
   */
  private readonly spare = new Map<THREE.Material, THREE.Mesh[]>();

  /** Take everything off: the tinted copies (they share the parts' shapes and the colours' materials, so nothing is freed), the numbers and the legend. */
  clear() {
    for (const x of this.group.children as THREE.Mesh[]) {
      const m = x.material as THREE.Material;
      const list = this.spare.get(m);
      if (list) list.push(x);
      else this.spare.set(m, [x]);
    }
    this.group.clear();
    this.tags.forEach((t) => t.el.remove());
    this.tags = [];
    document.querySelectorAll(".ed-legend .dr").forEach((e) => e.remove());
  }
}
