import { cutSeg } from "../vessel/craft";
import { splitKey } from "../modules/buttons";

/**
 * An action button at work: a playhead that runs from 0 (everything as in A) to its end (everything as in B), or back. Each
 * row has a span on it: from its wait for as long as it takes. A row turns to B when the playhead comes to its span going
 * forward, and to A when it comes to the other end of it going back, so that the way back mirrors the way out, and turning
 * round halfway needs nothing of its own. A timeline of more than two points would be more spans to a row.
 */
export type ActValue = boolean | number | string;
/** One thing on an action button: b is the button, 1..10. k: 'engine', 'lamp', 'chute', 'stage', 'module:<module>:<action>' or a mod's step '<mod>.<id>'. v: the value a slider or choice is set to. */
export interface PartAct {
  b: number;
  k: string;
  v?: number | string;
  /** What it is set to in the button's two states, A and B (absent, from before there were any: a press flips it, or sets v). */ to?: [
    ActValue,
    ActValue,
  ];
  /** s after the press that it starts. */ wait?: number;
  /** A mod's step: its label, kept so that it can be shown without the mod. */ label?: string;
}
/** An act as it is worked off. */
export interface Row {
  part: number;
  /** What it does, as PartAct.k. */ k: string;
  /** What it is set to in A and B; no A: it can't be undone, and the way back leaves it out. */ a?: ActValue;
  b: ActValue;
  /** s from the press until it starts, and how long it takes. */ wait: number;
  takes: number;
}
export interface Run {
  /** The button. */ n: number;
  /** Which way: to B, or back. */ on: boolean;
  /** Where the playhead is, s. */ at: number;
  rows: Row[];
  /** Which rows have been turned to B. */ done: boolean[];
}

const endOf = (rows: Row[]) =>
  Math.max(0, ...rows.map((r) => r.wait + r.takes));

export class ButtonRuns {
  runs: Run[] = [];

  /** Pressed: this way. One that is still on its way turns round where it is. */
  press(
    n: number,
    on: boolean,
    rows: Row[],
    act: (r: Row, v: ActValue, n: number) => void,
  ) {
    const has = this.runs.find((r) => r.n === n);
    if (has) has.on = on;
    else {
      // With nobody waiting there is no order to keep: all at once, on the way back too.
      const all = rows.some((r) => r.wait > 0)
        ? rows
        : rows.map((r) => ({ ...r, takes: 0 }));
      this.runs.push({
        n,
        on,
        at: on ? 0 : endOf(all),
        rows: all,
        done: all.map(() => !on),
      });
    }
    this.step(0, act);
  }

  step(dt: number, act: (r: Row, v: ActValue, n: number) => void) {
    if (!this.runs.length) return;
    for (const run of this.runs) {
      run.at += run.on ? dt : -dt;
      // (In the order they come in, when a step spans several.)
      const order = run.rows.map((r, i) => ({ r, i }));
      if (run.on) order.sort((x, y) => x.r.wait - y.r.wait);
      else order.sort((x, y) => y.r.wait + y.r.takes - x.r.wait - x.r.takes);
      for (const { r, i } of order) {
        if (run.on === run.done[i]) continue;
        if (run.on ? run.at < r.wait : run.at > r.wait + r.takes) continue;
        run.done[i] = run.on;
        const v = run.on ? r.b : r.a;
        if (v !== undefined) act(r, v, run.n);
      }
    }
    this.runs = this.runs.filter((r) =>
      r.on ? r.at < endOf(r.rows) : r.at > 0,
    );
  }

  /** Which way each that is still on its way goes, by number. */
  now(): Record<number, boolean> | undefined {
    return this.runs.length
      ? Object.fromEntries(this.runs.map((r) => [r.n, r.on]))
      : undefined;
  }
}

/** What of a flight the buttons work. */
interface Ship {
  readonly def: { parts: { seg: number }[]; segments: { detach: number }[] };
  readonly stageIdx: number;
  /** Done before the next step, not in the middle of one. */ readonly todo: (() => void)[];
  fitted(part: number): boolean;
  readonly modules: {
    moduleAct(
      part: number,
      module: string,
      action: string,
      on: boolean,
      value?: number | string,
    ): void;
  };
  readonly chutes: { deployChute(part: number): void };
  readonly engines: {
    setEngine(part: number, on: boolean): void;
    runAs(part: number, mode: unknown): void;
  };
  stageNext(): void;
  readonly switches: { lights: boolean };
  emit(e: {
    type: "autoStep";
    button: number;
    part: number;
    action: string;
    value: string;
  }): void;
}
/** The buttons of a ship in flight. */
export class ShipButtons extends ButtonRuns {
  constructor(private readonly ship: Ship) {
    super();
  }
  pressed(n: number, on: boolean, rows: Row[]) {
    this.press(n, on, rows, this.act);
  }
  /** From a save, which may come from anywhere: only what can be worked off. */
  restore(saved: unknown, parts: number) {
    this.runs = (Array.isArray(saved) ? saved : []).flatMap((x: Run): Run[] => {
      const time = (v: unknown) => typeof v === "number" && v >= 0 && v < 1e4;
      const fine =
        Number.isInteger(x?.n) &&
        time(x.at) &&
        Array.isArray(x.done) &&
        Array.isArray(x.rows) &&
        x.done.length === x.rows.length &&
        x.rows.every(
          (r) =>
            Number.isInteger(r?.part) &&
            r.part >= 0 &&
            r.part < parts &&
            typeof r.k === "string" &&
            time(r.wait) &&
            time(r.takes),
        );
      return fine ? [structuredClone(x)] : [];
    });
  }
  tick(dt: number) {
    this.step(dt, this.act);
  }
  /** What a button has come to. (A mod's step is the mod's to do, told by the autoStep.) */
  private readonly act = ({ part, k }: Row, v: ActValue, n: number) => {
    const { ship } = this;
    const p = ship.def.parts[part];
    if (!p || !ship.fitted(part)) return;
    const value = typeof v === "boolean" ? (v ? "on" : "off") : String(v);
    ship.emit({ type: "autoStep", button: n, part, action: k, value });
    const m = splitKey(k);
    if (m)
      ship.modules.moduleAct(
        part,
        m.module,
        m.action,
        v !== false,
        typeof v === "boolean" ? undefined : v,
      );
    else if (k === "chute") ship.chutes.deployChute(part);
    else if (k === "engine") ship.engines.setEngine(part, !!v);
    else if (k === "mode") ship.engines.runAs(part, v);
    else if (k === "lamp") ship.switches.lights = !!v;
    else if (k === "stage")
      ship.todo.push(() => {
        if (ship.def.segments[cutSeg(ship.def, part)].detach === ship.stageIdx)
          ship.stageNext();
      });
  };
}
