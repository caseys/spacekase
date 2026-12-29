import { canDo, firstTo, missingSteps, type Can } from "../modules/acts";
import {
  BUTTONS,
  actsOf,
  cleanLabel,
  moduleKey,
  splitKey,
} from "../modules/buttons";
import { moduleStates } from "../modules";
import { lit, rowsOf, type Bound } from "../modules/press";
import { ButtonRuns, type ActValue, type Row } from "../sim/buttonRuns";
import { partDef } from "../vessel/catalog";
import type { Craft, CraftPart, PartAct } from "../vessel/craft";
import type { Joint } from "./jointPanel";

/** What the action buttons need of the builder. */
export interface AutoHost {
  craft(): Craft;
  /** Change the design (undoable) and redraw. */
  edit(f: (c: Craft) => void): void;
  /** A step to undo, before the buttons move something. */
  before(): void;
  /** A part and its symmetric copies. */
  twins(p: CraftPart): CraftPart[];
  /** Something one of the part's modules can do, as its menu does it. */
  run(p: CraftPart, module: string, action: string, v: ActValue): void;
  /** The same by hand, with a slider: one step to undo for a drag. */
  slide(p: CraftPart, module: string, action: string, v: number): void;
  toast(m: string): void;
}
/** One line of a button: an act, on a part and its copies. */
export interface Line extends Bound {
  parts: CraftPart[];
  all: Can[];
}

/** The ship's action buttons as they are changed and tried in the builder: on the page (autoTab.ts) and in the headset (vrAuto.ts). */
export class AutoRules {
  private readonly runs = new ButtonRuns();
  /** How engines and lights were left by trying them: in here nothing else shows it. By part and act. */
  private readonly tried = new Map<string, ActValue>();
  /** The design as it was: another one, or an older one after an undo, ends what is on its way. */
  private of: Craft | null = null;
  constructor(private readonly host: AutoHost) {}

  can(p: CraftPart): Can[] {
    const d = partDef(p.part);
    const has = canDo(d, moduleStates(d, p.mod), p.mode);
    return [...has, ...missingSteps(actsOf(p), has)].map((c) => {
      const t = splitKey(c.k) ? undefined : this.tried.get(`${p.id}:${c.k}`);
      return t === undefined || c.kind === "once" ? c : { ...c, now: t };
    });
  }
  lines(n: number): Line[] {
    const out: Line[] = [];
    const seen = new Set<string>();
    for (const p of this.host.craft().parts)
      for (const act of actsOf(p)) {
        if (act.b !== n || seen.has(`${p.id}:${act.k}`)) continue;
        const all = this.can(p);
        const can = all.find((c) => c.k === act.k);
        const parts = this.host
          .twins(p)
          .filter((q) => actsOf(q).some((a) => a.b === n && a.k === act.k));
        for (const q of parts) seen.add(`${q.id}:${act.k}`);
        if (can) out.push({ part: p.id, act, can, parts, all });
      }
    return out.sort((x, y) => (x.act.wait ?? 0) - (y.act.wait ?? 0));
  }
  /** The buttons there are; open: one that is to count though nothing is on it yet. */
  numbers(open: number | null = null): number[] {
    const c = this.host.craft();
    const on = new Set(c.parts.flatMap((p) => actsOf(p).map((a) => a.b)));
    for (const n of Object.keys(c.labels ?? {})) on.add(+n);
    if (open !== null) on.add(open);
    return [...on].sort((a, b) => a - b);
  }

  /** That part as a joint, if it is one (something in it goes somewhere at a speed). open: the button that is open; opened: the same, or one that is now. */
  jointOf(
    id: number | null,
    open: number | null,
    opened: () => number | null,
  ): Joint | null {
    const p = this.host.craft().parts.find((q) => q.id === id);
    if (!p) return null;
    const all = this.can(p);
    const to = all.find((c) => c.rate);
    const m = to && splitKey(to.k);
    if (!m) return null;
    const lineOf = (b: number | null) =>
      b === null
        ? undefined
        : this.lines(b).find(
            (l) => l.act.k === to.k && l.parts.some((q) => q.id === p.id),
          );
    const line = lineOf(open);
    const now = () => Number(this.can(p).find((c) => c.k === to.k)?.now ?? 0);
    return {
      name: partDef(p.part).name,
      to,
      speed: all.find((c) => c.k === moduleKey(m.module, "speed")),
      at: () => Number(p.mod?.[m.module]?.at ?? 0),
      ...(line?.act.to && { ab: line.act.to as [number, number] }),
      go: (c, v) => {
        const k = splitKey(c.k);
        if (k) this.host.slide(p, k.module, k.action, v);
      },
      set: (b) => {
        const n = opened();
        if (n === null) return;
        const line = lineOf(n); // (the button may only just have been opened)
        const v = now();
        const was = line?.act.to ?? [v, v];
        const ab: [ActValue, ActValue] = b ? [was[0], v] : [v, was[1]];
        if (line) this.set(line, (a) => ({ ...a, to: ab }));
        else
          this.host.edit(() => {
            for (const q of this.host.twins(p))
              q.act = [...actsOf(q), { b: n, k: to.k, to: ab }];
          });
      },
    };
  }

  // ---- Changing it ------------------------------------------------------------------
  /** The first number that is free (null: none is, and they are told). */
  fresh(open: number | null = null) {
    const taken = this.numbers(open);
    for (let n = 1; n <= BUTTONS; n++) if (!taken.includes(n)) return n;
    this.host.toast(`A ship has ${BUTTONS} buttons at most`);
    return null;
  }
  put(p: CraftPart, b: number, c: Can) {
    const to = firstTo(c);
    this.host.edit(() => {
      for (const q of this.host.twins(p))
        q.act = [
          ...actsOf(q),
          { b, k: c.k, ...(to && { to }), ...(c.step && { label: c.step }) },
        ];
    });
  }
  /** Changes a line on all its parts; null: takes it off. */
  set(l: Line, f: ((a: PartAct) => PartAct) | null) {
    this.host.edit(() => {
      for (const q of l.parts) {
        const acts = actsOf(q).flatMap((a) =>
          a.b !== l.act.b || a.k !== l.act.k ? [a] : f ? [f(a)] : [],
        );
        if (acts.length) q.act = acts;
        else delete q.act;
      }
    });
  }
  name(n: number, text: string) {
    const label = cleanLabel(text);
    if (label === (this.host.craft().labels?.[n] ?? "")) return;
    this.host.edit((c) => {
      const labels = { ...c.labels };
      if (label) labels[n] = label;
      else delete labels[n];
      if (Object.keys(labels).length) c.labels = labels;
      else delete c.labels;
    });
  }
  remove(n: number) {
    this.host.edit((c) => {
      for (const p of c.parts) {
        const acts = actsOf(p).filter((a) => a.b !== n);
        if (acts.length) p.act = acts;
        else delete p.act;
      }
      if (!c.labels) return;
      delete c.labels[n];
      if (!Object.keys(c.labels).length) delete c.labels;
    });
  }

  // ---- Trying it --------------------------------------------------------------------
  press(n: number, on: boolean) {
    const rows = rowsOf(this.lines(n).filter((l) => !l.can.missing));
    if (!rows.length) return;
    this.host.before();
    this.runs.press(n, on, rows, this.act);
  }
  private readonly act = (r: Row, v: ActValue) => {
    const p = this.host.craft().parts.find((q) => q.id === r.part);
    const c = p && this.can(p).find((x) => x.k === r.k);
    if (!c) return;
    const m = splitKey(r.k);
    if (m) this.host.run(p, m.module, m.action, v);
    else if (c.kind === "once") this.host.toast(`${c.label}: only in flight`);
    else
      for (const q of this.host.twins(p)) this.tried.set(`${q.id}:${r.k}`, v);
  };
  /** Time passes in the hangar. */
  step(dt: number) {
    const craft = this.host.craft();
    if (craft !== this.of) {
      this.of = craft;
      this.runs.runs = [];
      this.tried.clear();
    }
    if (this.runs.runs.length) this.runs.step(dt, this.act);
  }
  isOn(n: number) {
    return this.runs.now()?.[n] ?? lit(this.lines(n));
  }
}
