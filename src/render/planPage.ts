import { beckons } from "../ui/voiceHints";
import { fmtTime } from "../ui/hud";
import {
  AMBER,
  BLUE,
  DIM,
  FOOT,
  GREEN,
  RED,
  W,
  blank,
  cut,
  part,
  say,
  type Key,
  type Readings,
  type Sheet,
  type Turn,
} from "./cockpitPages";

/**
 * The cockpit's two pages for where to go: PLAN, the burns planned, made and changed by keys on the glass, and TARGETS,
 * the list to pick a world, a ship or a launch site from. What they show is worked out in app/planNow.ts.
 */
type G = CanvasRenderingContext2D;
export interface PlanShown {
  /** The one picked, of those planned. */
  burn: {
    name: string;
    /** Which it is, and of how many. */
    n: number;
    of: number;
    /** Until it is at its place on the path, s. */
    in: number;
    dv: number;
    /** There is Δv for all that is planned. */
    enough: boolean;
    /** Prograde, normal, radial, m/s. */
    axes: [number, number, number];
    /** What comes of it; bad: what is wrong with it. */
    after: string;
    bad: boolean;
    /** Why an autopilot refuses, or "". */
    refused: string;
    auto: boolean;
    /** Whole orbits it could come sooner, and whether it could come one later. */
    early: number;
    later: boolean;
  } | null;
  offers: { act: string; name: string; note: string; ready: boolean }[];
  /** The one that fits best now. */
  next: string | null;
  /** Why nothing can be planned, or that it is being worked out. */
  why: string;
}
export interface PlanDo {
  offer(act: string): void;
  push(axis: number, by: number): void;
  move(by: number): void;
  round(way: 1 | -1): void;
  other(): void;
  drop(): void;
  again(): void;
}
export interface Aimable {
  id: string;
  name: string;
  /** How far it stands in. */
  deep: number;
  on: boolean;
  /** How far off it is. */
  far(): string;
}

const INK = "#c3ccd8";
/** m/s a press, and the seconds that go with it. */
const STEPS = [
  [0.1, 1],
  [1, 10],
  [10, 60],
  [100, 600],
] as const;
const ROW = { y: 121, dy: 63 };
const LESS = 146;
const MORE = 334;
const KEY = 56;
const ROWS = [
  ["PROGRADE", "pg"],
  ["NORMAL", ""],
  ["RADIAL", ""],
  ["TIME", ""],
  ["ORBIT", ""],
] as const;
/** Letters to a line over the list, and from one line to the next. */
const WHY = { long: 23, dy: 29 };
const LIST = { y: 48, dy: 48 };
/** What is said over the list, in lines of whole words. */
const inLines = (s: string) => {
  const out = [""];
  for (const w of s.split(" ")) {
    const last = out[out.length - 1];
    if (!last) out[out.length - 1] = w;
    else if (last.length + 1 + w.length <= WHY.long)
      out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  return out;
};
const AIMS = { n: 7, y: 50, dy: 54 };
const calls = (id: string) => beckons(`plan:${id}`);

function button(
  g: G,
  x: number,
  y: number,
  dy: number,
  s: string,
  look: string,
) {
  g.fillStyle = look === "told" ? AMBER : "#1d2733";
  g.fillRect(x, y, KEY, dy - 9);
  say(
    g,
    s,
    x + KEY / 2,
    y + 39,
    38,
    look === "told" ? "#0a1017" : look === "off" ? "#33414f" : INK,
    "center",
    700,
  );
}
const signed = (v: number) =>
  `${v > 0.05 ? "+" : ""}${Math.abs(v) < 0.05 ? "0.0" : Math.abs(v) < 999.5 ? v.toFixed(1) : Math.round(v)}`;

function offers(p: PlanShown, to: PlanDo, turn: Turn): Sheet {
  const told = p.offers.find((o) => calls(o.act))?.act;
  const why = inLines(p.why);
  const top = LIST.y + (why.length - 1) * WHY.dy;
  const dy = Math.min(LIST.dy, (FOOT - top) / p.offers.length);
  return {
    key: [
      "offers",
      p.why,
      p.next,
      told,
      ...p.offers.map((o) => `${o.name} ${o.note} ${o.ready}`),
    ].join("|"),
    keys: p.burn
      ? [
          {
            label: "BACK",
            act: "mod",
            run: () => {
              turn.adding = false;
            },
          },
        ]
      : [],
    press: (_, y) => {
      const o = p.offers[Math.floor((y - top) / dy)];
      if (y < top || !o?.ready) return false;
      turn.adding = false;
      to.offer(o.act);
      return true;
    },
    paint: (g) => {
      if (why.length > 1)
        why.forEach((l, i) => say(g, l, 16, 32 + i * WHY.dy, 26, AMBER));
      else say(g, p.why || "PLAN A BURN", 16, 34, 28, p.why ? AMBER : DIM);
      p.offers.forEach((o, i) => {
        const y = top + i * dy;
        const first = o.act === p.next && o.ready;
        g.fillStyle =
          o.act === told
            ? AMBER
            : first
              ? "#24513a"
              : o.ready
                ? "#1d2733"
                : "#111922";
        g.fillRect(8, y, W - 16, dy - 5);
        const color =
          o.act === told
            ? "#0a1017"
            : first
              ? GREEN
              : o.ready
                ? INK
                : "#4a5665";
        say(g, o.name, 20, y + dy / 2 + 7, 28, color, "left", 700);
        say(g, o.note, W - 18, y + dy / 2 + 7, 26, color, "right");
      });
    },
  };
}

export function planPage(s: Readings, turn: Turn): Sheet {
  const p = s.plan();
  const to = s.planDo;
  const b = p.burn;
  if (!b || turn.adding) return offers(p, to, turn);
  // What an autopilot refuses for stands where what comes of the burn does, and the rows make room for it.
  const no = b.refused ? inLines(b.refused) : [];
  const top = ROW.y + Math.max(0, no.length - 1) * WHY.dy;
  const dy = Math.min(ROW.dy, (FOOT - top) / ROWS.length);
  const at = turn.step ?? 2;
  const [dv, dt] = STEPS[at];
  const can = (row: number, way: 1 | -1) =>
    !b.bad && (row < 4 || (way > 0 ? b.later : b.early > 0));
  const values = [
    ...b.axes.map(signed),
    fmtTime(Math.max(0, b.in)),
    b.early ? `+${b.early}` : "next",
  ];
  const keys: Key[] = [
    {
      label: `±${dv}`,
      act: "mod",
      run: () => {
        turn.step = (at + 1) % STEPS.length;
      },
    },
    ...(b.bad
      ? [
          {
            label: "AGAIN",
            act: "mod" as const,
            on: calls("again"),
            run: () => to.again(),
          },
        ]
      : [
          { label: "AUTO", act: "auto" as const, on: b.auto || calls("auto") },
          { label: "WARP", act: "warpBurn" as const, on: calls("warp") },
        ]),
  ];
  const told = ["+pg", "-pg", "del"].filter(calls);
  const dvText = `${b.dv < 99.5 ? b.dv.toFixed(1) : Math.round(b.dv)} m/s`;
  return {
    key: [
      b.name,
      b.n,
      b.of,
      dvText,
      b.enough,
      b.after,
      b.bad,
      b.refused,
      b.later,
      ...values,
      ...told,
    ].join("|"),
    keys,
    press: (x, y) => {
      if (y < 50) {
        if (x > 340) to.drop();
        else if (x > 276) turn.adding = true;
        else if (b.of > 1) to.other();
        else return false;
        return true;
      }
      const row = Math.floor((y - top) / dy);
      const way =
        x >= LESS - 8 && x < LESS + KEY + 8 ? -1 : x >= MORE - 8 ? 1 : 0;
      if (y < top || row > 4 || !way || !can(row, way)) return false;
      if (row < 3) to.push(row, way * dv);
      else if (row === 3) to.move(way * dt);
      else to.round(way);
      return true;
    },
    paint: (g) => {
      say(g, cut(b.name, 16), 16, 36, 26, INK, "left", 700);
      g.fillStyle = "#1d2733";
      g.fillRect(284, 6, 50, 42);
      g.fillStyle = told.includes("del") ? AMBER : "#1d2733";
      g.fillRect(342, 6, 50, 42);
      say(g, "+", 309, 39, 36, GREEN, "center", 700);
      say(
        g,
        "✕",
        367,
        37,
        28,
        told.includes("del") ? "#0a1017" : RED,
        "center",
        700,
      );
      say(
        g,
        b.of > 1 ? `BURN ${b.n}/${b.of} ▸` : "Δv",
        16,
        76,
        28,
        b.of > 1 ? BLUE : DIM,
      );
      say(g, dvText, W - 12, 76, 32, b.enough ? AMBER : RED, "right", 700);
      if (no.length)
        no.forEach((l, i) => say(g, l, 16, 108 + i * WHY.dy, 26, AMBER));
      else say(g, b.after, 16, 108, 26, b.bad ? RED : GREEN);
      ROWS.forEach(([name, id], i) => {
        const y = top + i * dy;
        const look = (way: 1 | -1) =>
          id && told.includes(`${way > 0 ? "+" : "-"}${id}`)
            ? "told"
            : can(i, way)
              ? "on"
              : "off";
        say(g, name, 16, y + 36, 26, DIM);
        button(g, LESS, y, dy, "−", look(-1));
        button(g, MORE, y, dy, "+", look(1));
        // (a long one is made to fit between the two)
        const v = values[i];
        const px = Math.min(32, Math.floor(118 / (0.61 * v.length)));
        say(g, v, (LESS + KEY + MORE) / 2, y + 37, px, INK, "center", 700);
      });
    },
  };
}

export function targetsPage(s: Readings, turn: Turn): Sheet {
  const all = s.aimables();
  if (!all.length) return blank("none", ["NOTHING TO AIM AT"]);
  const { shown, keys } = part(all, AIMS.n, turn);
  const far = shown.map((x) => x.far());
  const on = all.find((x) => x.on);
  const pages = Math.ceil(all.length / AIMS.n);
  return {
    key: [
      "targets",
      on?.id,
      ...shown.map((x, i) => `${x.name} ${far[i]}`),
    ].join("|"),
    keys: [
      ...keys,
      ...(on
        ? [{ label: "CLEAR", act: "mod" as const, run: () => s.aimAt(null) }]
        : []),
    ],
    press: (_, y) => {
      const x = shown[Math.floor((y - AIMS.y) / AIMS.dy)];
      if (y < AIMS.y || !x) return false;
      s.aimAt(x.on ? null : x.id);
      return true;
    },
    paint: (g) => {
      say(
        g,
        on ? cut(on.name, 16) : "PICK A TARGET",
        16,
        36,
        28,
        on ? BLUE : DIM,
        "left",
        700,
      );
      if (pages > 1)
        say(
          g,
          `${(turn.more % pages) + 1}/${pages}`,
          W - 14,
          36,
          26,
          DIM,
          "right",
        );
      shown.forEach((x, i) => {
        const y = AIMS.y + i * AIMS.dy;
        g.fillStyle = x.on ? "#1b3347" : "#1d2733";
        g.fillRect(8, y, W - 16, AIMS.dy - 5);
        if (x.on) {
          g.fillStyle = BLUE;
          g.fillRect(8, y, 6, AIMS.dy - 5);
        }
        const deep = Math.min(2, x.deep) * 14;
        say(
          g,
          cut(x.name, 13 - Math.min(2, x.deep)),
          22 + deep,
          y + 34,
          28,
          x.on ? BLUE : INK,
        );
        say(g, far[i], W - 16, y + 34, 26, DIM, "right");
      });
    },
  };
}
