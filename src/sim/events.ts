import type { SimEvent } from "./protocol";

/**
 * Sim events on the main thread, delivered as they arrive (one snapshot can carry several, and
 * two snapshots can land between frames, so read them here rather than from the latest snapshot).
 *   onSimEvent((e) => { if (e.type === 'liftoff') ... })
 */
type Listener = (e: SimEvent) => void;
const listeners = new Set<Listener>();
export function onSimEvent(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function dispatchSimEvents(list: SimEvent[]) {
  for (const e of list) for (const fn of listeners) fn(e);
}
