import { burnWarpIdx } from "../ui/autoBurnWarp";
import { happened } from "./commands";

/**
 * Alarms: reminders that have a time. They live in the Reminders list (world data of the plugin "reminders", `items`), so
 * they are saved with the world, and online ones go along with it. An item with `at` is an alarm.
 */
export interface Alarm {
  id: string;
  text: string;
  /** World time, s, of the moment itself. */
  at: number;
  /** Told this many seconds before `at`. */
  lead: number;
  /** The ship it is about: its name; nothing: the world. */
  ship?: string;
  /** The mod that made it, or "agent". */
  by?: string;
  /** Gone off, or ticked off. */
  done: boolean;
}
export interface AlarmOpts {
  text: string;
  at: number;
  lead?: number;
  ship?: string;
  by?: string;
}

interface AlarmHost {
  items(): Record<string, any>[];
  keep(): void;
  time(): number;
  /** The ship being flown, or none. */
  ship(): string | undefined;
  message(text: string): void;
  /** Warp now as a level and as a rate; and a way to bring it down to a level. */
  warp(): { idx: number; rate: number; set(i: number): void } | null;
  /** Hands it on to mods. */
  fired(a: Alarm): void;
}
let host: AlarmHost | null = null;
export const setAlarmHost = (h: AlarmHost) => {
  host = h;
};
const need = () => {
  if (!host) throw new Error("The game is still loading");
  return host;
};
const asAlarm = (it: Record<string, any>): Alarm | null =>
  typeof it.at === "number" && typeof it.id === "string"
    ? {
        id: it.id,
        text: String(it.text),
        at: it.at,
        lead: Number(it.lead) || 0,
        ship: it.ship,
        by: it.by,
        done: !!it.done,
      }
    : null;

export const listAlarms = (): Alarm[] =>
  need()
    .items()
    .map(asAlarm)
    .filter((a): a is Alarm => !!a);
let n = 0;
export function addAlarm(o: AlarmOpts): string {
  const h = need();
  if (!(typeof o.at === "number" && isFinite(o.at)))
    throw new Error("An alarm needs a time `at`, in world seconds");
  const id = `a${Date.now().toString(36)}${(n++).toString(36)}`;
  h.items().push({
    id,
    text: String(o.text).slice(0, 80) || "Alarm",
    done: false,
    at: o.at,
    lead: Math.max(0, Number(o.lead) || 0),
    ship: o.ship ?? h.ship(),
    by: o.by,
  });
  h.keep();
  askToNotify();
  return id;
}
export function removeAlarm(id: string): boolean {
  const h = need();
  const list = h.items();
  const i = list.findIndex((it) => it.id === id && typeof it.at === "number");
  if (i < 0) return false;
  list.splice(i, 1);
  h.keep();
  return true;
}

/** Permission for notifications is asked once, as the first alarm is set (a click or a key brings us here). */
function askToNotify() {
  if (typeof Notification === "undefined") return;
  if (Notification.permission === "default")
    void Notification.requestPermission().catch(() => undefined);
}
function notify(text: string) {
  if (
    typeof Notification === "undefined" ||
    Notification.permission !== "granted" ||
    !document.hidden
  )
    return;
  try {
    new Notification("SpaceKase", { body: text, tag: "spacecase-alarm" });
  } catch {
    /* some browsers only allow it through a service worker */
  }
}

/** When the next alarm is told, in world time, or null. */
export function nextAlarm(): number | null {
  if (!host) return null;
  let at: number | null = null;
  for (const it of host.items()) {
    const a = asAlarm(it);
    if (a && !a.done && (at === null || a.at - a.lead < at)) at = a.at - a.lead;
  }
  return at;
}
/** A warp level a player asks for, brought down to what the next alarm allows: the last stretch runs slowly enough to be felt. */
export function warpCap(idx: number): number {
  const due = nextAlarm();
  return due === null || !host
    ? idx
    : Math.min(idx, burnWarpIdx(due - host.time(), 1));
}
/** A time to warp to, stopped at the next alarm. */
export function warpUntil(t: number): number {
  const due = nextAlarm();
  return due !== null && host && due > host.time() ? Math.min(t, due) : t;
}

/** Real seconds the last stretch to an alarm takes at the most: warp comes down so it is never skipped. */
export function tickAlarms() {
  if (!host) return;
  const t = host.time();
  let soon = Infinity;
  let said = false;
  for (const it of host.items()) {
    if (it.done || typeof it.at !== "number" || typeof it.id !== "string")
      continue;
    const due = it.at - (Number(it.lead) || 0);
    if (t >= due) {
      const a = asAlarm(it)!;
      it.done = true;
      said = true;
      const words = a.lead > 0 && t < a.at ? `${a.text} (soon)` : a.text;
      const line =
        a.ship && a.ship !== host.ship() ? `${a.ship}: ${words}` : words;
      host.message(line);
      notify(line);
      happened("alarm");
      host.fired({ ...a, done: true });
    } else soon = Math.min(soon, due - t);
  }
  const w = host.warp();
  if (said) {
    host.keep();
    if (w && w.idx > 0) w.set(0);
  } else if (w && w.rate > 1 && soon < Infinity) {
    const i = burnWarpIdx(soon, 1);
    if (w.idx > i) w.set(i);
  }
}
