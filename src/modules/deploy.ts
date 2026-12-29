import type { Palm } from "../vessel/pointSize";
import type { PartModule } from "./types";

interface Settings {
  label: string;
  clip: string;
  seconds: number;
  startOpen: boolean;
  closedAtLaunch: boolean;
  /** Down for the start, as a plane stands on its wheels; folded in the builder. */ openAtLaunch: boolean;
  group: string;
  /** A grabber: its state keeps `to`. */ grabs: boolean;
  /** A grabber with an electromagnet: "only", or "also" where the player chooses between that and its fingers. */
  magnet: string;
  /** W the magnet takes while it is on. */
  watts: number;
  /** Where the grabber's palm is, if not on its top. */
  palm: Partial<Palm>;
  openSound: string;
  closeSound: string;
  grounded: boolean;
  /** Opens by itself as the part's engine starts. */ withEngine: boolean;
  /** Strong wind doesn't bend it when it is open. */ sturdy: boolean;
  /** It can't be closed again in flight. */ once: boolean;
  /** Which module of the pack it came from this is ("ModuleAnimateGeneric#1": the second of that name), so imported action buttons find it. */
  from: string;
}
interface State {
  open: boolean;
  at: number;
  ran?: boolean; // its engine was running just now
  /** A grabber with hold of something (0: it hasn't): how far closed it stands on it. It is neither opened nor closed until it lets go. */
  to?: number;
  /** What it holds with. */
  grip?: string;
  /** The magnet has its power, 1, or not, 0. */
  working?: number;
} // at: 0 closed .. 1 open

/** How far a door has got on its way. */
export const opening = (open: boolean, at: number) => {
  const done = open ? at : 1 - at;
  return {
    label: open ? "Opening" : "Closing",
    value: `${Math.round(done * 100)}%`,
    level: done,
  };
};

/** Does it hold by its magnet, and not by its fingers? */
export const byMagnet = (
  d: Pick<Settings, "magnet"> | undefined,
  s: Pick<State, "grip"> | undefined,
) => d?.magnet === "only" || (d?.magnet === "also" && s?.grip === "magnet");
/** Opens and closes: plays one of the model's animation clips forward and back (panels, antennas, doors, legs). */
export const deploy: PartModule<Settings, State> = {
  settings: {
    label: "Open",
    clip: "deploy",
    seconds: 4,
    startOpen: false,
    closedAtLaunch: false,
    openAtLaunch: false,
    group: "",
    grabs: false,
    magnet: "",
    watts: 0,
    palm: {},
    openSound: "",
    closeSound: "",
    grounded: false,
    withEngine: false,
    sturdy: false,
    once: false,
    from: "",
  },
  check: (d) =>
    !(d.seconds > 0)
      ? "seconds must be more than 0"
      : !["", "only", "also"].includes(d.magnet) || (d.magnet && !d.grabs)
        ? 'magnet must be "only" or "also", of a part that grabs'
        : d.watts >= 0
          ? undefined
          : "watts must not be negative",
  state: (d) => ({
    open: d.startOpen,
    at: d.startOpen ? 1 : 0,
    ...(d.grabs ? { to: 0 } : {}),
    ...(d.magnet ? { working: 0 } : {}),
    ...(d.magnet === "also" ? { grip: "claw" } : {}),
  }),
  launch(d, s) {
    if (d.closedAtLaunch || d.openAtLaunch) {
      s.open = d.openAtLaunch;
      s.at = d.openAtLaunch ? 1 : 0;
    }
  },
  about: (d) =>
    `${d.grounded ? "Only opens on the ground" : d.once ? "Opens once, and stays open" : "Opens and closes"}, in ${d.seconds} s${d.withEngine ? ", and opens by itself as the engine starts" : ""}${d.grounded || d.sturdy || d.group === "gear" ? "" : ". Strong wind bends it when it is open"}`,
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.open,
      run(d, s, env, on) {
        // (A magnet that is switched off lets go: app/docking.ts sees to it.)
        if (s.open === on || (s.to && (on || !byMagnet(d, s)))) return;
        if (d.once && !on && env.flying)
          return void env.warn?.("It can't fold again");
        s.open = on;
        const sound = on ? d.openSound : d.closeSound;
        if (sound) env.play(sound);
      },
    },
    grip: {
      label: () => "Grip",
      section: "setup",
      hide: (d) => d.magnet !== "also",
      choice: {
        options: { claw: "Claw", magnet: "Electromagnet" },
        value: (_, s) => s.grip ?? "claw",
      },
      run(_, s, _env, v) {
        if (!s.to) s.grip = v;
      },
    },
  },
  readouts: (_, s) =>
    !s.to && s.at > 0 && s.at < 1 ? [opening(s.open, s.at)] : [],
  tick(d, s, dt, env) {
    if (d.withEngine) {
      const runs = env.part.running;
      if (runs && !s.ran) s.open = true;
      if (runs !== !!s.ran) s.ran = runs;
    }
    s.at = s.to
      ? Math.max(s.to, s.at - (dt * (1 - s.to)) / d.seconds)
      : s.open
        ? Math.min(1, s.at + dt / d.seconds)
        : Math.max(0, s.at - dt / d.seconds);
  },
  works: (d) => !!d.magnet,
  work: (d, s) =>
    s.open && byMagnet(d, s) ? { power: d.watts, rates: {} } : null,
  // Onto what it holds it eases from open to where the fingers stop.
  pose: (d, s) => {
    const from = s.to || 0;
    const x = from < 1 ? (s.at - from) / (1 - from) : 0;
    return {
      ...(d.clip ? { [d.clip]: from + (1 - from) * x * x * (3 - 2 * x) } : {}),
      ...(d.magnet === "also"
        ? { magnet: s.open && byMagnet(d, s) && s.working ? 1 : 0 }
        : {}),
    };
  },
};
