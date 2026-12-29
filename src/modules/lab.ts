import { BODIES, DAY } from "../sim/bodies";
import type { Sample } from "../progress/jobs";
import { labOn, labSpeedOf, type LabState } from "../science/samples";
import type { PartModule } from "./types";

const WHAT: Record<Sample["kind"], string> = {
  air: "Air",
  dust: "Dust from orbit round",
  soil: "Ground",
  sea: "Sea water",
};
const named = (m: Sample) =>
  `${WHAT[m.kind]}${m.kind === "dust" ? "" : " from"} ${BODIES[m.body]?.name ?? "far away"}`;

/** A box for samples: what bottles and scoops hold is packed into it, so that they can be filled again. */
export const samples: PartModule<
  { label: string; room: number },
  { list: Sample[]; note: string }
> = {
  settings: { label: "Sample box", room: 6 },
  check: (d) =>
    d.room >= 1 && d.room <= 50 ? undefined : "room must be 1 to 50",
  state: () => ({ list: [], note: "" }),
  launch(_, s) {
    s.list = [];
    s.note = "";
  },
  about: (d) => `Holds ${d.room} samples`,
  actions: {
    pack: {
      label: () => "Pack samples in",
      hide: (d, s) => s.list.length >= d.room,
      note: (_, s) => s.note,
      run(d, s, env) {
        const got = env.takeSamples(d.room - s.list.length, false);
        s.list = [...s.list, ...got];
        s.note = got.length
          ? ""
          : env.flying
            ? "No bottle or scoop aboard is full"
            : "Only in flight";
      },
    },
    empty: {
      label: () => "Empty the box",
      hide: (_, s) => !s.list.length,
      run(_, s) {
        s.list = [];
        s.note = "";
      },
    },
  },
  readouts: (d, s) => [
    {
      label: "Samples",
      value: `${s.list.length} of ${d.room}`,
      level: s.list.length / d.room,
    },
    ...s.list.map(named),
  ],
};

interface Lab {
  room: number;
  /** At full speed, for each sample. */ days: number;
  /** W while there is something to work on. */ watts: number;
}
/** A lab: with a scientist aboard it takes samples from the ship's bottles, scoops and boxes, works on them, and what they are goes into the notebook. */
export const lab: PartModule<Lab, LabState & { why: string[] }> = {
  settings: { room: 1, days: 3, watts: 400 },
  check: (d) =>
    d.room >= 1 && d.room <= 50 && d.days > 0 && d.watts >= 0
      ? undefined
      : "room must be 1 to 50, days more than 0 and watts 0 or more",
  state: () => ({
    on: true,
    list: [],
    done: [],
    speed: 0,
    since: -1,
    why: [],
  }),
  launch(_, s) {
    Object.assign(s, { list: [], done: [], speed: 0, since: -1, why: [] });
  },
  about: (d) =>
    `With a scientist aboard, works on ${d.room === 1 ? "one sample" : `${d.room} samples`} at a time, ${d.days} days each. At full speed it needs an airlock and a cupola on the same ship`,
  actions: {
    toggle: {
      label: () => "Work on samples",
      on: (_, s) => s.on,
      note: (_, s) => (s.on ? s.why : []),
      run(_, s, _env, on) {
        s.on = on;
      },
    },
  },
  readouts: (_, s) => [
    ...s.list.map(({ m, left }) => ({
      label: named(m),
      value:
        s.speed > 0 ? `${(left / s.speed).toFixed(1)} days to go` : "waiting",
    })),
    ...(s.done.length ? [`Done: ${s.done.length}. See the notebook`] : []),
  ],
  tick(d, s, _dt, env) {
    if (!env.flying) return;
    // Often enough: it is reckoned from the clock.
    if (s.since >= 0 && Math.abs(env.time - s.since) < 1) return;
    const flat = env.battery !== null && !(env.battery > 0);
    const has = (what: RegExp) => env.fitted.some((id) => what.test(id));
    const airlock = has(/^airlock\./);
    const cupola = has(/^cupola\./);
    const now =
      s.on && !flat ? labSpeedOf(env.fitted, env.scientists, env.scientist) : 0;
    // Away for long, and it is worse off than it was: nobody knows since when, so all that time counts as it is now.
    if (env.time - s.since > DAY / 24) s.speed = Math.min(s.speed, now);
    const before = s.speed;
    labOn(s, d, env.time, (n) => env.takeSamples(n, true));
    s.speed = now;
    if (!before && s.speed)
      labOn(s, d, env.time, (n) => env.takeSamples(n, true));
    s.why = [
      ...(flat ? ["No power"] : []),
      ...(env.scientists ? [] : ["It needs a scientist aboard"]),
      ...(airlock
        ? []
        : ["Half as fast: there is no airlock to bring things in by"]),
      ...(cupola ? [] : ["Half as fast: without a cupola nobody is inspired"]),
      ...(s.list.length || !s.speed
        ? []
        : ["Nothing to work on: fill a sample bottle or a scoop"]),
    ];
  },
  work: (d, s) =>
    s.on && s.list.length && s.speed > 0 ? { power: d.watts, rates: {} } : null,
};
