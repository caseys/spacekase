import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { freeObjects } from "../render/free";
import { buildPart } from "../render/partmesh";
import { INK, LIT, MUTE, SMALL, type Glass } from "../render/vrGlass";
import type { Aim } from "../render/vrPanel";
import { PARTS, partDef, type PartDef } from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";
import {
  add,
  defOf,
  fullKg,
  heldBy,
  kgOf,
  lockerOf,
  room,
  take,
  usedOf,
  type Item,
} from "../vessel/inventory";
import { partPicture } from "./thumbs";
import { DOTS, pictured, type Shell } from "./vrDrum";
import { VrScreen, type ScreenHost } from "./vrScreen";

/** To a page: things to pack, entries in a locker, lockers. */
const PER = 6;
const HERE = 6;
const ROWS = 7;
const num = (x: number) => `${+x.toFixed(x < 10 ? 1 : 0)}`;
const img = (d: PartDef | null) => d && pictured(d.id, () => partPicture(d));

/** The palette for cargo: what is in a locker, what there is to pack, and all the lockers. Things are taken by hand and let go of at a locker. */
export class VrCargo extends VrScreen {
  private sel: number | null = null;
  private page = 0;
  private things: PartDef[] = [];
  private listed = -1;
  protected override inHand: {
    item: Item;
    /** Out of this locker (null: a new one). */
    from: { part: number; at: number } | null;
    toy: THREE.Group;
    since: number;
  } | null = null;

  constructor(shell: Shell, host: ScreenHost) {
    super(shell, "Cargo", host);
  }
  private lockers() {
    return this.parts.filter((p) => lockerOf(p.part));
  }
  /** The locker the panes are about. */
  private get open() {
    const all = this.lockers();
    return all.find((p) => p.id === this.sel) ?? all[0] ?? null;
  }
  /** Its name, with a number where there are several alike. */
  private nameOf(p: CraftPart) {
    const twins = this.lockers().filter((q) => q.part === p.part);
    const { short } = partDef(p.part);
    return twins.length > 1 ? `${short} ${twins.indexOf(p) + 1}` : short;
  }
  lit() {
    return new Set(this.lockers().map((p) => p.id));
  }
  touch(p: CraftPart) {
    this.sel = p.id;
    this.page = 0;
    this.show(0);
  }
  leaf(way: number) {
    const all = [
      Math.ceil((this.open ? this.has(this.open).length : 0) / HERE),
      Math.ceil(this.things.length / PER),
      Math.ceil(this.lockers().length / ROWS),
    ][this.pane];
    this.page = (this.page + way + all) % Math.max(1, all);
  }
  override turn(way: number) {
    super.turn(way);
    this.page = 0;
  }
  private has(p: CraftPart): Item[] {
    return heldBy(p.part, p.inv) ?? [];
  }
  /** What lockers hold from now on, as one step to undo. */
  private set(...all: [part: number, items: Item[]][]) {
    this.host.bench.edit((c) => {
      for (const [id, items] of all) {
        const p = c.parts.find((q) => q.id === id)!;
        if (items.length) p.inv = structuredClone(items);
        else delete p.inv;
      }
    });
    audio.play("ed_attach", { bus: "ui" });
  }

  // ---- In hand ---------------------------------------------------------------------------------------------------
  protected takes(far: number, id: string): Aim {
    return {
      far,
      press: () => this.pick(id),
      drag: () => {},
      drop: () => this.release(),
    };
  }
  override grasp(ray: THREE.Raycaster) {
    const id = this.idAt(ray);
    if (id) this.pick(id);
    return !!this.inHand;
  }
  private pick(id: string) {
    const at = id.startsWith("at:") ? +id.slice(3) : null;
    const p = this.open;
    const item = at === null ? { id, n: 1 } : p ? this.has(p)[at] : undefined;
    if (!item) return;
    const toy = new THREE.Group();
    const d = defOf(item.id);
    if (d) {
      const m = buildPart(d);
      const box = new THREE.Box3().setFromObject(m);
      m.position.sub(box.getCenter(new THREE.Vector3()));
      toy.add(m);
      toy.scale.setScalar(
        0.11 / (box.getSize(new THREE.Vector3()).length() || 1),
      );
    }
    this.host.bench.scene.add(toy);
    this.inHand = {
      item,
      from: at === null ? null : { part: p.id, at },
      toy,
      since: performance.now(),
    };
    audio.play("ed_pick", { bus: "ui" });
  }
  override sleep() {
    this.letGo();
  }
  private letGo() {
    const h = this.inHand;
    if (!h) return null;
    this.inHand = null;
    h.toy.removeFromParent();
    freeObjects(h.toy);
    return h;
  }
  override release() {
    const to = this.back ? null : this.host.at();
    const { back } = this;
    const h = this.letGo();
    if (!h) return;
    const quick = performance.now() - h.since < 350;
    const p = to ?? (quick || back ? this.open : null);
    const name = defOf(h.item.id)?.name ?? "That";
    if (h.from) {
      if (quick || back || to?.id === h.from.part) return;
      const was = this.part(h.from.part);
      if (!was) return;
      const left = take(this.has(was), h.from.at, h.item.n);
      if (!to) {
        this.set([was.id, left]);
        return this.say(`${name} taken out. A brings it back`);
      }
      const r = this.into(to, h.item);
      if (!r) return;
      this.set(
        [was.id, take(this.has(was), h.from.at, r.added)],
        [to.id, r.items],
      );
    } else {
      if (!p)
        return this.say(
          this.lockers().length
            ? "Let go of it at a part in color"
            : "This ship has no lockers",
        );
      const r = this.into(p, h.item);
      if (!r) return;
      this.set([p.id, r.items]);
    }
    if (p) {
      this.sel = p.id;
      this.say(`${name} is in ${this.nameOf(p)}`);
    }
  }
  /** What p would hold with it (null: there is no room, and they are told). */
  private into(p: CraftPart, item: Item) {
    const r = add(lockerOf(p.part)!, this.has(p), item.id, item.n, item.kept);
    if (r.added) return r;
    this.say(`No room for it in ${this.nameOf(p)}`);
    audio.play("ed_drop", { bus: "ui" });
    return null;
  }

  // ---- The panes -------------------------------------------------------------------------------------------------
  update(dt: number) {
    this.spin(dt);
    const { version } = this.host.bench.state();
    if (this.listed !== version) {
      this.listed = version;
      this.things = PARTS.filter(
        (d) => d.packs && (!d.hidden || d.thing === "loose" || d.item),
      ).sort((a, b) => a.name.localeCompare(b.name));
    }
    this.drawOpen();
    this.drawThings();
    this.drawAll();
    const { hot, strip } = this;
    const id = hot?.spot.id;
    const says = this.saying();
    const about =
      !says && !this.inHand && id && this.hotFor > 0.12
        ? defOf(
            id.startsWith("at:")
              ? ((this.open && this.has(this.open)[+id.slice(3)]?.id) ?? "")
              : id,
          )
        : null;
    if (about)
      strip.paint(about.id, () => {
        strip.text(about.name, 40, 40, SMALL, INK, "left", true, 944);
        const kg = `${num(about.packs!.volume)} L   ${num(fullKg(about))} kg`;
        strip.text(kg, 40, 104, SMALL, MUTE);
      });
    strip.group.visible = says || !!about;
    const hand = this.host.hand();
    if (!this.inHand || !hand) return;
    const { toy } = this.inHand;
    toy.position.set(0, 0, -0.1).applyMatrix4(hand);
    toy.quaternion.setFromRotationMatrix(hand);
  }
  private drawOpen() {
    const p = this.panes[0];
    const o = this.open;
    const items = o ? this.has(o) : [];
    const pages = Math.max(1, Math.ceil(items.length / HERE));
    const page = this.pane === 0 ? Math.min(this.page, pages - 1) : 0;
    const some = items.slice(page * HERE, (page + 1) * HERE);
    const got = some.filter((i) => img(defOf(i.id))).length;
    const name = o ? this.nameOf(o) : "Cargo";
    p.paint(JSON.stringify([o?.id, name, items, page, got]), () => {
      this.title(p, name, pages > 1 ? `${page + 1} of ${pages}` : "");
      if (!o) {
        p.text(
          "No part of this ship has a locker",
          DOTS / 2,
          p.H / 2,
          SMALL,
          MUTE,
          "center",
        );
        return;
      }
      const lock = lockerOf(o.part)!;
      const used = usedOf(items);
      const bar = (
        i: number,
        x: number,
        of: number | undefined,
        unit: string,
      ) => {
        const wide = (DOTS - 74) / 2;
        const at = 28 + i * (wide + 18);
        p.text(
          `${num(x)}${of ? ` of ${num(of)}` : ""} ${unit}`,
          at + 4,
          126,
          SMALL,
          MUTE,
        );
        if (!of) return;
        p.g.fillStyle = "rgba(255,255,255,.1)";
        p.g.fillRect(at, 160, wide, 14);
        p.g.fillStyle = x > of + 1e-9 ? "#ff6b55" : LIT;
        p.g.fillRect(at, 160, wide * Math.min(1, x / of), 14);
      };
      bar(0, used.volume, lock.volume, "L");
      bar(1, used.kg, lock.mass, "kg");
      if (!items.length)
        p.text(
          "Empty. Pack it from the next pane",
          DOTS / 2,
          p.H / 2,
          SMALL,
          MUTE,
          "center",
        );
      const w = (DOTS - 56 - 36) / 3;
      const h = (p.H - 196 - 28 - 18) / 2;
      some.forEach((it, i) => {
        const at = page * HERE + i;
        const x = 28 + (i % 3) * (w + 18);
        const y = 196 + Math.floor(i / 3) * (h + 18);
        const d = defOf(it.id);
        const pic = img(d);
        p.card(x, y, w, h);
        const k = h - 227;
        if (pic) p.g.drawImage(pic, x + (w - k) / 2, y + 4, k, k);
        const cx = x + w / 2;
        this.named(p, d?.short ?? "Unknown", cx, y + h - 196, w - 16);
        const many = it.n > 1 ? `×${it.n} · ` : "";
        const kg = `${many}${num(kgOf([it]))} kg`;
        p.text(kg, cx, y + h - 146, SMALL, MUTE, "center", false, w - 16);
        const b = (w - 42) / 2;
        const key = { y: y + h - 118, w: b, h: 110 };
        p.button(
          {
            ...key,
            x: x + 14,
            act: () => this.set([o.id, take(items, at, 1)]),
          },
          "−",
        );
        const more = !it.kept && room(lock, items, it.id) > 0;
        p.button(
          {
            ...key,
            x: x + 28 + b,
            act: more
              ? () => this.set([o.id, add(lock, items, it.id, 1).items])
              : undefined,
          },
          "+",
        );
        p.spots.push({ x, y, w, h, id: `at:${at}` });
      });
    });
  }
  /** A thing's name, its lowest line at y; what it has in brackets goes on a line of its own. */
  private named(p: Glass, name: string, x: number, y: number, most: number) {
    name
      .split(/ (?=\()/)
      .reverse()
      .forEach((line, i) =>
        p.text(line, x, y - i * 48, SMALL, INK, "center", true, most),
      );
  }
  private drawThings() {
    const p = this.panes[1];
    const o = this.open;
    const pages = Math.max(1, Math.ceil(this.things.length / PER));
    const page = this.pane === 1 ? Math.min(this.page, pages - 1) : 0;
    const some = this.things.slice(page * PER, (page + 1) * PER);
    const items = o ? this.has(o) : [];
    const fits = some.map(
      (d) => !!o && room(lockerOf(o.part)!, items, d.id) > 0,
    );
    const got = some.filter(img).length;
    p.paint(`things|${page}|${got}|${fits.join()}`, () => {
      this.title(p, "Things to pack", `${page + 1} of ${pages}`);
      this.tiles(
        p,
        some.map((d, i) => ({
          name: "",
          under: `${num(d.packs!.volume)} L · ${num(fullKg(d))} kg`,
          img: img(d),
          dim: !fits[i],
          id: d.id,
        })),
        28,
      );
      // (the names are put on after: a long one takes two lines)
      p.spots.slice(-some.length).forEach(({ x, y, w, h }, i) => {
        p.g.globalAlpha = fits[i] ? 1 : 0.35;
        this.named(p, some[i].short, x + w / 2, y + h - 86, w - 16);
        p.g.globalAlpha = 1;
      });
    });
  }
  private drawAll() {
    const p = this.panes[2];
    const all = this.lockers();
    const pages = Math.max(1, Math.ceil(all.length / ROWS));
    const page = this.pane === 2 ? Math.min(this.page, pages - 1) : 0;
    const now = this.open?.id;
    const lists = all.map((q) => this.has(q));
    p.paint(
      JSON.stringify(["all", page, now, all.map((q) => q.id), lists]),
      () => {
        const kg = lists.reduce((s, l) => s + kgOf(l), 0);
        this.title(p, "All cargo", `${num(kg)} kg`);
        const h = (p.H - 108 - 28) / ROWS;
        all.slice(page * ROWS, (page + 1) * ROWS).forEach((q, i) => {
          const y = 108 + i * h;
          const list = lists[page * ROWS + i];
          const n = list.reduce((s, x) => s + x.n, 0);
          const spot = {
            x: 28,
            y,
            w: DOTS - 56,
            h: h - 12,
            act: () => this.touch(q),
          };
          p.card(spot.x, y, spot.w, spot.h, q.id === now);
          const mid = y + spot.h / 2;
          p.text(this.nameOf(q), 64, mid, 48, INK, "left", true, 620);
          const say = n
            ? `${n} thing${n > 1 ? "s" : ""} · ${num(kgOf(list))} kg`
            : "Empty";
          p.text(say, DOTS - 64, mid, SMALL, MUTE, "right");
          p.spots.push(spot);
        });
      },
    );
  }
}
