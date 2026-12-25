import { feedRow } from "./feedRow";
import { platingRow } from "./platingRow";
import { fuelUseRow } from "./fuelUseRow";
import * as THREE from "three/webgpu";
import { add, type Vec3 } from "../sim/vec";
import { PartDef, partDef, switches, usual } from "../vessel/catalog";
import { FILL, HOLDS, chosenOf, picksOf, versionId } from "../vessel/versions";
import { HOLDABLE, PROPELLANTS } from "../vessel/propellants";
import { holdByHand } from "../vessel/match";
import { hasModuleAct, moduleRows, moduleStates } from "../modules";
import { paintFits } from "../render/paints";
import { Craft, CraftPart } from "../vessel/craft";
import { lockerRows } from "./lockerRows";
import { type Bind, type MenuRow } from "../ui/partMenu";
import { AUTO, actsOf, buttonOf, cleanLabel, setAct } from "../modules/buttons";
import { jointless, withinReach } from "./bent";
import { sizeRows } from "./sizeRow";
import { scaleId, scaleOf } from "../vessel/scaleName";
import { widthIn } from "../vessel/jointSize";
import { COUNT, MOUNT, plateFits, platePicks } from "../vessel/enginePlate";
import { SIZE } from "../vessel/jointWidths";
import { fmtT } from "./figures";

interface Host {
  craft: () => Craft;
  craftGroup: THREE.Group;
  /** Decouplers that can carry an interstage shroud. */
  shroudable: () => Set<number>;
  siblings: (p: CraftPart) => CraftPart[];
  subtree: (id: number) => CraftPart[];
  holds: (p: CraftPart, d: PartDef) => boolean;
  swapPart: (p: CraftPart, id: string) => void;
  moduleAct: (
    ps: CraftPart[],
    module: string,
    action: string,
    on: boolean,
    value?: number | string,
  ) => void;
  tint: (g: THREE.Object3D, hex: string) => void;
  pushUndo: () => void;
  rebuild: () => void;
  drawStages: () => void;
  toast: (m: string) => void;
  keepCurrent: (c: Craft) => void;
}

/** What a control of a part is about. */
export type PartGroup = "size" | "fuel" | "paint" | "buttons" | "more";

/** The controls of the selected parts in the part menu, and what each of them changes. */
export class PartRows {
  constructor(private readonly host: Host) {}
  private get craft() {
    return this.host.craft();
  }
  private get shroudable() {
    return this.host.shroudable();
  }
  private get craftGroup() {
    return this.host.craftGroup;
  }
  private get siblings() {
    return this.host.siblings;
  }
  private get subtree() {
    return this.host.subtree;
  }
  private get holds() {
    return this.host.holds;
  }
  private get swapPart() {
    return this.host.swapPart;
  }
  private get moduleAct() {
    return this.host.moduleAct;
  }
  private get tint() {
    return this.host.tint;
  }
  private get pushUndo() {
    return this.host.pushUndo;
  }
  private get rebuild() {
    return this.host.rebuild;
  }
  private get drawStages() {
    return this.host.drawStages;
  }
  private get toast() {
    return this.host.toast;
  }

  /** Where an action of these parts stands on the action buttons, and a way to move it. Copies and the part's twins go along. */
  private bindOf(ps: CraftPart[], k: string, v?: number | string): Bind {
    return {
      on: buttonOf(ps[0], k),
      set: (b) => {
        this.pushUndo();
        setAct([...new Set(ps.flatMap((p) => this.siblings(p)))], k, b, v);
        this.host.keepCurrent(this.craft);
      },
    };
  }
  /** The actions of the built-in menus that can go on a button (engines, lamps, parachutes, decouplers), and the names of the buttons this part is on. */
  private buttonRows(ps: CraftPart[], d: PartDef): MenuRow[] {
    const rows: MenuRow[] = [];
    const bind = (label: string, k: string) =>
      rows.push({ kind: "bind", label, bind: this.bindOf(ps, k) });
    if (d.engine?.throttleable) bind("Engine on / off", "engine");
    if (d.engine?.modes && d.engine.modes.length > 1) {
      rows.push({
        kind: "bind",
        label: "Engine mode (as set now)",
        bind: this.bindOf(
          ps,
          "mode",
          (d.engine.modes.find((m) => m.id === ps[0].mode) ?? d.engine.modes[0])
            .id,
        ),
      });
    }
    if (d.kind === "pod" || d.kind === "light") bind("Lights on / off", "lamp");
    if (d.kind === "chute") bind("Open parachute", "chute");
    if (d.kind === "decoupler" || d.kind === "radial")
      bind("Decouple (next stage)", "stage");
    const on = new Set(
      ps.flatMap((p) =>
        actsOf(p)
          .filter((a) =>
            a.k === "stage" ||
            a.k === "engine" ||
            a.k === "mode" ||
            a.k === "lamp" ||
            a.k === "chute"
              ? true
              : hasModuleAct(partDef(p.part), a),
          )
          .map((a) => a.b),
      ),
    );
    for (const n of [...on].sort((a, b) => a - b)) {
      rows.push({
        kind: "text",
        label: `Button ${n} name`,
        names: true,
        value: this.craft.labels?.[n] ?? "",
        max: 12,
        set: (t) => {
          this.pushUndo();
          const name = cleanLabel(t);
          const labels = { ...this.craft.labels };
          if (name) labels[n] = name;
          else delete labels[n];
          if (Object.keys(labels).length) this.craft.labels = labels;
          else delete this.craft.labels;
          this.host.keepCurrent(this.craft);
        },
      });
    }
    return rows;
  }
  private setVersion(ps: CraftPart[], choice: string, option: string) {
    if (!this.pickable(ps, choice, option))
      return this.toast("Something hangs on a point that version doesn't have");
    this.pushUndo();
    const all = new Set(ps.flatMap((q) => this.siblings(q)));
    for (const p of all) {
      const id = this.versionFor(p, choice, option);
      if (id !== p.part) this.swapPart(p, id);
    }
    if (choice === HOLDS) holdByHand(this.craft, [...all]);
    if (choice === SIZE) for (const p of all) withinReach(p);
    this.rebuild();
  }
  private versionFor(p: CraftPart, choice: string, option: string) {
    const d = partDef(p.part);
    return scaleId(
      versionId(
        usual(d),
        d.versions,
        platePicks(usual(d), { ...picksOf(d.id), [choice]: option }, choice),
      ),
      scaleOf(p.part),
    );
  }
  /** Take the parts that hang below along when a part is sized (it moves them out or in with it). */
  private sizeAlong = false;
  /** A part and its symmetry copies, s times as big as their file says: what hangs on them is moved to the new points, or with along, sized too. */
  private setSize(ps: CraftPart[], s: number) {
    this.pushUndo();
    for (const p of new Set(ps.flatMap((q) => this.siblings(q)))) {
      const k = s / scaleOf(p.part);
      if (!this.sizeAlong) {
        this.swapPart(p, scaleId(p.part, s));
        continue;
      }
      const o = p.pos;
      for (const q of this.subtree(p.id)) {
        const was = q.pos;
        q.part = scaleId(q.part, scaleOf(q.part) * k);
        if (q !== p)
          q.pos = add(o, [0, 1, 2].map((i) => (was[i] - o[i]) * k) as Vec3);
      }
    }
    this.rebuild();
  }
  /** A version that keeps every point in use. */
  private pickable(ps: CraftPart[], choice: string, option: string) {
    return [...new Set(ps.flatMap((q) => this.siblings(q)))].every((p) => {
      const d = partDef(this.versionFor(p, choice, option));
      return plateFits(d) && this.holds(p, d);
    });
  }
  setPaint(ps: CraftPart[], id: string) {
    this.pushUndo();
    for (const p of new Set(ps.flatMap((q) => this.siblings(q)))) {
      if (id) p.paint = id;
      else delete p.paint;
    }
    this.rebuild();
  }

  /** Every part that can wear it, and those put on from now on. ('': standard.) */
  setTheme(id: string) {
    this.pushUndo();
    if (id) this.craft.theme = id;
    else delete this.craft.theme;
    for (const p of this.craft.parts) {
      if (!id) delete p.paint;
      else if (paintFits(id, partDef(p.part))) p.paint = id;
    }
    this.rebuild();
  }
  /** Colours lights and their symmetry copies as the picker moves; one undo step per pick. */
  private colorSetter(ids: number[]) {
    let first = true;
    return (hex: string) => {
      const ps = this.craft.parts.filter((q) => ids.includes(q.id));
      if (!ps.length) return;
      if (first) {
        this.pushUndo();
        first = false;
      }
      for (const s of new Set(ps.flatMap((p) => this.siblings(p)))) {
        s.color = hex;
        const g = this.craftGroup.children.find((c) => c.userData.pid === s.id);
        if (g) this.tint(g, hex);
      }
      this.host.keepCurrent(this.craft);
    };
  }
  /** The controls of the selected parts. */
  partRows(ps: CraftPart[]): MenuRow[] {
    return this.grouped(ps).map((x) => x.row);
  }
  /** The same, each with what it is about: the glass in a headset shows one group at a time (vrPart.ts). */
  grouped(ps: CraftPart[]): { group: PartGroup; row: MenuRow }[] {
    const all: { group: PartGroup; row: MenuRow }[] = [];
    const put = (group: PartGroup, ...rows: MenuRow[]) =>
      all.push(...rows.map((row) => ({ group, row })));
    const lamps = ps.filter((p) => partDef(p.part).light);
    if (lamps.length) {
      put("paint", {
        kind: "color",
        label: "Light color",
        value: lamps[0].color ?? partDef(lamps[0].part).light!.color,
        set: this.colorSetter(lamps.map((p) => p.id)),
      });
    }
    const motors = ps.filter((p) => partDef(p.part).engine?.throttleable);
    const modal = ps.filter(
      (p) => (partDef(p.part).engine?.modes?.length ?? 0) > 1,
    );
    if (modal.length === ps.length && ps.every((p) => p.part === ps[0].part)) {
      const ms = partDef(ps[0].part).engine!.modes!;
      const own = switches(partDef(ps[0].part).engine);
      const now = ms.find((m) => m.id === ps[0].mode) ?? ms[0];
      put("more", {
        kind: "choice",
        label: "Engine mode",
        value: own && !ps[0].mode ? AUTO : now.id,
        options: [
          ...(own ? [{ id: AUTO, name: "Automatic" }] : []),
          ...ms.map((m) => ({ id: m.id, name: m.name })),
        ],
        set: (id) => this.setMode(ps, id),
      });
    }
    if (motors.length) {
      put("more", {
        kind: "slider",
        label: "Thrust limit",
        value: motors[0].limit ?? 1,
        set: (v) =>
          this.setLimit(
            motors.map((p) => p.id),
            v,
          ),
      });
    }
    // The shroud belongs to the decoupler under the engine, but it is the engine it covers.
    const decs = [...new Set(ps.flatMap((p) => this.siblings(p)))].flatMap(
      (p) => this.shroudUnder(p) ?? [],
    );
    if (decs.length) {
      const on = decs.every((p) => p.shroud !== false);
      put("more", {
        kind: "toggle",
        label: "Shroud",
        on,
        act: () =>
          this.setShroud(
            decs.map((p) => p.id),
            !on,
          ),
      });
    }
    if (!ps.length) return all;
    put(
      "more",
      ...platingRow(
        ps,
        this.craft.parts,
        () => this.pushUndo(),
        () => this.rebuild(),
      ),
    );
    put(
      "fuel",
      ...feedRow(
        ps,
        this.craft.parts,
        () => this.pushUndo(),
        () => this.rebuild(),
      ),
    );
    put(
      "fuel",
      ...fuelUseRow(
        ps,
        this.craft.parts,
        () => this.pushUndo(),
        () => this.rebuild(),
      ),
    );
    put(
      "more",
      ...lockerRows(
        ps,
        this.craft.parts,
        () => this.pushUndo(),
        () => this.rebuild(),
      ),
    );
    const d = partDef(ps[0].part);
    put(
      "size",
      ...sizeRows(
        ps,
        this.craft,
        (s) => this.setSize(ps, s),
        this.sizeAlong,
        () => (this.sizeAlong = !this.sizeAlong),
      ),
    );
    if (ps.every((p) => p.part === ps[0].part))
      put("buttons", ...this.buttonRows(ps, d));
    if (d.modules && ps.every((p) => p.part === ps[0].part)) {
      put(
        "more",
        ...moduleRows(
          jointless(d),
          moduleStates(d, ps[0].mod)!,
          (m, a, on, v) => this.moduleAct(ps, m, a, on, v),
          (k, v) => this.bindOf(ps, k, v),
        ),
      );
    }
    if (d.versions && ps.every((p) => usual(partDef(p.part)) === usual(d))) {
      const has = ps.map((p) =>
        chosenOf(d.versions!, picksOf(partDef(p.part).id)),
      );
      for (const [c, x] of Object.entries(d.versions)) {
        if (c === FILL) {
          const full = partDef(this.versionFor(ps[0], FILL, "f100"));
          const kg = full.prop || full.mono || 0;
          put("fuel", {
            kind: "slider",
            label: "Propellant",
            value: +has[0][c].slice(1),
            min: 10,
            max: 100,
            step: 10,
            show: (v) => `${fmtT((kg * v) / 100)} · ${v}%`,
            set: () => {},
            done: (v) => {
              if (`f${v}` !== has[0][c]) this.setVersion(ps, c, `f${v}`);
            },
          });
          continue;
        }
        put(c === HOLDS ? "fuel" : "more", {
          kind: "choice",
          label: x.name,
          value: has[0][c],
          options: Object.entries(x.options)
            .filter(([id]) => id === has[0][c] || this.pickable(ps, c, id))
            .sort(([a], [b]) =>
              [SIZE, COUNT, MOUNT].includes(c) ? widthIn(a) - widthIn(b) : 0,
            )
            .map(([id, o]) => ({ id, name: o.name })),
          set: (o) => this.setVersion(ps, c, o),
          ...(c === HOLDS
            ? {
                about: HOLDABLE.map(
                  (k) => `${PROPELLANTS[k].name}: ${PROPELLANTS[k].about}`,
                ),
              }
            : {}),
        });
      }
    }
    return all;
  }
  /** Symmetry copies go along, so the thrust stays balanced. No rebuild: it would replace the slider being held. */
  private limitAt = -Infinity;
  private setLimit(ids: number[], v: number) {
    if (performance.now() - this.limitAt > 1000) this.pushUndo(); // one undo step for a drag
    this.limitAt = performance.now();
    const all = new Set(
      this.craft.parts
        .filter((p) => ids.includes(p.id))
        .flatMap((p) => this.siblings(p)),
    );
    for (const p of all) {
      if (v < 1) p.limit = v;
      else delete p.limit;
    }
    this.drawStages(); // Δv and TWR
    this.host.keepCurrent(this.craft);
  }
  /** An engine's mode, and its symmetry copies'. What it does if left alone isn't written down: change by itself if it can, else run in the first. */
  private setMode(ps: CraftPart[], id: string) {
    this.pushUndo();
    for (const p of new Set(ps.flatMap((q) => this.siblings(q)))) {
      const e = partDef(p.part).engine;
      if (id === (switches(e) ? AUTO : e?.modes?.[0].id)) delete p.mode;
      else p.mode = id;
    }
    this.rebuild();
  }
  /** The decoupler whose shroud goes round this engine, if it stands on one that can have it. */
  private shroudUnder(p: CraftPart) {
    if (!partDef(p.part).engine) return undefined;
    return this.craft.parts.find(
      (q) =>
        this.shroudable.has(q.id) &&
        q.pos[1] < p.pos[1] &&
        ((p.parent === q.id && p.node !== "surface") ||
          (q.parent === p.id && q.node !== "surface")),
    );
  }
  private setShroud(ids: number[], on: boolean) {
    this.pushUndo();
    for (const p of this.craft.parts) {
      if (ids.includes(p.id)) {
        if (on) delete p.shroud;
        else p.shroud = false;
      }
    }
    this.rebuild();
  }
}
