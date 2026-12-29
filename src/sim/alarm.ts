/**
 * The alarm rule: time warp stops whenever an alarm sounds, once for each alarm and not again while it goes on. A comms
 * blackout and a boil-off never raise one (they are slow, expected, and warped through on purpose). Every adversity that
 * can stop a player calls `raise`, the one place that says so.
 */
export type AlarmKind =
  | "leak"
  | "damage"
  | "power"
  | "heat"
  | "air"
  | "radiation"
  | "implosion"
  | "comms"
  | "boiloff";

/** These never sound an alarm. */
const SILENT: ReadonlySet<AlarmKind> = new Set(["comms", "boiloff"]);

/** One alarm that is sounding. n: counts up each time one sounds, so the page knows which the player has not yet silenced. */
export interface Sounding {
  kind: AlarmKind;
  text: string;
  n: number;
}

/** One light of the alarm grid (app/masterAlarm.ts fills it; the Environment card and a cabin screen show it). */
export interface AlarmCell {
  id: string;
  label: string;
  /** What is wrong; null: nothing. */
  text: string | null;
  muted: boolean;
}
export interface AlarmBoard {
  cells: AlarmCell[];
  /** Counts up with each new alarm: time to show the lights. */
  fresh: number;
  silence: (id: string) => void;
}

/** What an alarm needs of the ship: say why warp stopped, and drop warp. */
export interface Alarmed {
  warp: number;
  warpTarget: number | null;
  stopped: string;
}

export class Alarms {
  /** The alarms sounding now (key: what and where, such as "leak:3"). */
  private on = new Map<string, Sounding>();
  private n = 0;
  /**
   * This fault raised an alarm: warp stops, once, and the alarm sounds until `clear` (or until it is `known` after a load).
   * Returns whether it sounded now.
   */
  raise(ship: Alarmed, kind: AlarmKind, key: string, text: string): boolean {
    if (SILENT.has(kind) || this.on.has(key)) return false;
    this.on.set(key, { kind, text, n: ++this.n });
    if (ship.warp > 1 || ship.warpTarget !== null) {
      ship.warp = 1;
      ship.warpTarget = null;
      ship.stopped = `${text}: time warp stopped`;
    }
    return true;
  }
  /** It sounded before (a saved ship that loads with it): lit, but it doesn't sound again (n 0). */
  known(kind: AlarmKind, key: string, text: string) {
    this.on.set(key, { kind, text, n: 0 });
  }
  /** A fresh start: no alarm is sounding. */
  reset() {
    this.on.clear();
  }
  /** The fault is over: it may sound again if it comes back. */
  clear(key: string) {
    this.on.delete(key);
  }
  /** How many are sounding. */
  get size() {
    return this.on.size;
  }
  /** Snapshot.alarms: what is sounding, absent with nothing. */
  snap(): { alarms?: Sounding[] } {
    const alarms = [...this.on.values()];
    return alarms.length ? { alarms } : {};
  }
}
