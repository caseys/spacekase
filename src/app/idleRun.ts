import type { IdleDone } from "../sim/idleWorker";
import type { FlightSave } from "../sim/protocol";
import type { Compiled } from "../vessel/craft";
import { workerName } from "../plugins/choices";
import { sendPictures } from "../terrain/pictures";

/** Ships that come down or undock while nobody flies them are flown in a worker of their own. more: what each run also needs to know. */
export function idleRunner(more: () => object) {
  // Made when first needed: most ships never come down unattended.
  let w: Worker | null = null;
  /** The runs given to the worker there is now. */
  let ids = new Set<number>();
  let n = 0;
  const waiting = new Map<
    number,
    { ok: (d: IdleDone) => void; no: (e: Error) => void }
  >();
  const run = (r: { craft: Compiled; save: FlightSave; settle?: boolean }) =>
    new Promise<IdleDone>((ok, no) => {
      if (!w) {
        w = new Worker(new URL("../sim/idleWorker.ts", import.meta.url), {
          type: "module",
          name: workerName(),
        });
        sendPictures(w);
        w.onmessage = (e: MessageEvent<IdleDone>) => {
          waiting.get(e.data.id)?.ok(e.data);
          waiting.delete(e.data.id);
        };
        const me = w;
        const mine = (ids = new Set<number>());
        w.onerror = (e) => {
          const all = [...mine].flatMap((k) => waiting.get(k) ?? []);
          for (const k of mine) waiting.delete(k);
          me.terminate();
          if (w === me) w = null;
          for (const x of all)
            x.no(new Error(e.message || "It could not be loaded"));
        };
      }
      waiting.set(++n, { ok, no });
      ids.add(n);
      w.postMessage({ id: n, ...more(), ...r });
    });
  /** Made again the next time, with the mods there are now (app/liveMods.ts). What it was doing is done first. */
  const renew = () => {
    const old = w;
    w = null;
    if (!old) return;
    const left = ids;
    const end = () => {
      if (![...left].some((k) => waiting.has(k))) old.terminate();
      else setTimeout(end, 1000);
    };
    end();
  };
  return Object.assign(run, { renew });
}
