import type {
  IdleAsk,
  IdleDone,
  IdleRun,
  IdleSaid,
  PER_POINT,
} from "../sim/idleWorker";
import type { Sample } from "../sim/airPass";
import { workerName } from "../plugins/choices";
import { sendPictures } from "../terrain/pictures";

type Run = Pick<IdleRun, "craft" | "save" | "settle" | "pass">;
/** What a run also needs to know. */
type More = Pick<IdleRun, "sites" | "impacts" | "level" | "values">;

const real = new Float64Array(1);
const bits = new Uint32Array(real.buffer);
/** The key as far as it is made: in an array, where numbers this big take no memory of their own each time. */
const sum = new Int32Array(2);
function mix(k: number) {
  const a = sum[0] ^ k;
  const b = sum[1] ^ k;
  sum[0] = Math.imul(a ^ (a >>> 15), 2654435761);
  sum[1] = Math.imul(b ^ (b >>> 13), 1597334677);
}
function mixText(s: string) {
  mix(s.length);
  for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i));
}
function mixAll(x: unknown) {
  if (typeof x === "number") {
    real[0] = x;
    mix(1);
    mix(bits[0]);
    mix(bits[1]);
  } else if (typeof x === "string") {
    mix(2);
    mixText(x);
  } else if (Array.isArray(x)) {
    mix(3);
    mix(x.length);
    x.forEach(mixAll); // (for-of takes memory at every step)
  } else if (x && typeof x === "object") {
    mix(4);
    for (const k in x) {
      mixText(k);
      mixAll((x as Record<string, unknown>)[k]);
    }
    mix(5);
  } else mix(x === undefined ? 6 : x === null ? 7 : x ? 8 : 9);
}
/**
 * A key of all there is in x, as hashOf (world/store.ts) makes one, but without writing it out as text first: it is made for every
 * look at the air, to save memory. The page changes its ship in place, so only what is in it tells whether it is still the same.
 */
function keyOf(x: unknown): string {
  sum[0] = 0xdeadbeef;
  sum[1] = 0x41c6ce57;
  mixAll(x);
  return sum.join();
}

const STEP: typeof PER_POINT = 7;
/** What the worker said, with what it left out: that is as it was asked. */
function heard({ pass, ...d }: IdleSaid, asked: Run): IdleDone {
  if (!pass) return d;
  const { pts: n, rest } = pass;
  const pts: Sample[] = [];
  for (let i = 0; i < n.length; i += STEP)
    pts.push({
      t: n[i],
      r: [n[i + 1], n[i + 2], n[i + 3]],
      v: [n[i + 4], n[i + 5], n[i + 6]],
    });
  return {
    ...d,
    pass: {
      ...pass,
      pts,
      rest: rest && { c: asked.craft, craft: asked.pass!.craft, ...rest },
    },
  };
}

/** ms with nothing to do after which a worker goes, with all it holds: phones have little memory. */
const DONE_WITH = 60_000;

/**
 * Ships that come down or undock while nobody flies them are flown in a worker of their own. more: what each run also needs to
 * know. What the air does to the path on the map (`pass`) has another: it is asked for over and over, and no ship may wait for it.
 */
export function idleRunner(more: () => More) {
  const ships = lane(more, DONE_WITH);
  const map = lane(more, DONE_WITH);
  const run = (r: Run) => (r.pass ? map : ships).run(r);
  return Object.assign(run, {
    /** Made again the next time, with the mods there are now (app/liveMods.ts). What they were doing is done first. */
    renew: () => {
      ships.renew();
      map.renew();
    },
  });
}
/** rest: ms with nothing to do after which its worker is let go of. */
function lane(more: () => More, rest: number) {
  // Made when first needed: most ships never come down unattended.
  let w: Worker | null = null;
  /** The runs given to the worker there is now. */
  let ids = new Set<number>();
  let n = 0;
  /** The keys of what the worker there is now was sent last: that is not sent again. */
  let has: {
    sites?: string;
    impacts?: More["impacts"];
    craft?: string;
    design?: string;
  } = {};
  /** Its passes that aren't over: it has their ships. */
  let open = new Set<number>();
  let going: ReturnType<typeof setTimeout> | undefined;
  const waiting = new Map<
    number,
    { r: Run; ok: (d: IdleDone) => void; no: (e: Error) => void }
  >();
  /** What is sent for a run: only what the worker hasn't got. */
  const ask = (id: number, { craft, pass, ...r }: Run): IdleAsk => {
    const { sites, impacts, ...m } = more();
    const now = { ...has, impacts, sites: keyOf(sites) };
    const out: IdleAsk = { id, ...m, ...r };
    if (now.sites !== has.sites) out.sites = sites;
    if (impacts !== has.impacts) out.impacts = impacts; // (another list whenever they change)
    if (!pass) out.craft = craft;
    else {
      const { craft: design, ...order } = pass;
      out.pass = order;
      if (order.on === undefined || !open.delete(order.on)) {
        now.craft = keyOf(craft);
        now.design = keyOf(design);
        if (now.craft !== has.craft) out.craft = craft;
        if (now.design !== has.design) out.pass = pass;
      }
    }
    has = now;
    return out;
  };
  const run = (r: Run) =>
    new Promise<IdleDone>((ok, no) => {
      if (!w) {
        w = new Worker(new URL("../sim/idleWorker.ts", import.meta.url), {
          type: "module",
          name: workerName(),
        });
        sendPictures(w);
        has = {};
        open = new Set();
        const me = w;
        w.onmessage = (e: MessageEvent<IdleSaid>) => {
          const { id, pass } = e.data;
          const x = waiting.get(id);
          waiting.delete(id);
          if (w === me) {
            if (pass?.rest) open.add(pass.rest.id);
            if (!waiting.size) going = setTimeout(renew, rest);
          }
          x?.ok(heard(e.data, x.r));
        };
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
      clearTimeout(going);
      waiting.set(++n, { r, ok, no });
      ids.add(n);
      try {
        w.postMessage(ask(n, r));
      } catch (e) {
        has = {}; // (it didn't get there)
        waiting.delete(n);
        throw e;
      }
    });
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
  return { run, renew };
}
