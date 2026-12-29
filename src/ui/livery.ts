import { bodyFinishes } from "../render/partmesh";

/** The agency's three colors: main and second as #rrggbb, body a color or a finish's id (bodyFinishes). */
export interface Livery {
  color: string;
  second: string;
  body: string;
}
/** What an agency that never chose them wears beside its main color. */
export const PLAIN = { second: "#15171b", body: "#ffffff" };

// The mains, and the dark second that suits each. A ship reads a color's numbers as P3's where the screen has it
// (render/vivid.ts), and so does a swatch; other screens show both as sRGB.
const MAINS = [
  ["Orange", "#e8672a", "#15171b"],
  ["Red", "#e41821", "#14213d"],
  ["Rose", "#fb2a7b", "#2c1640"],
  ["Magenta", "#d718ae", "#2c1640"],
  ["Violet", "#8118f7", "#15171b"],
  ["Cobalt", "#0956e4", "#15171b"],
  ["Sky", "#1dacf8", "#14213d"],
  ["Teal", "#1fbcb5", "#14213d"],
  ["Green", "#1cb64d", "#0e2b22"],
  ["Lime", "#a0df23", "#0e2b22"],
  ["Yellow", "#f8d225", "#15171b"],
  ["Amber", "#f49f1e", "#3b1117"],
] as const;
/** The dark ones first, then the bright partners, for whoever wants one. */
const SECONDS = [
  ["Black", "#15171b"],
  ["Navy", "#14213d"],
  ["Plum", "#2c1640"],
  ["Forest", "#0e2b22"],
  ["Oxblood", "#3b1117"],
  ["White", "#f4f4f0"],
  ["Yellow", "#f8d225"],
  ["Cobalt", "#0956e4"],
] as const;
const BODIES = [
  ["White", PLAIN.body],
  ["Ivory", "#f0e8d4"],
  ...bodyFinishes.map((f) => [f.name, f.id] as const),
];

interface Swatch {
  name: string;
  value: string;
  take: Partial<Livery>;
}
const ROWS: [string, keyof Livery, Swatch[]][] = [
  [
    "Main",
    "color",
    MAINS.map(([name, value, second]) => ({
      name,
      value,
      take: { color: value, second },
    })),
  ],
  [
    "Second",
    "second",
    SECONDS.map(([name, value]) => ({
      name,
      value,
      take: { second: value },
    })),
  ],
  [
    "Body",
    "body",
    BODIES.map(([name, value]) => ({ name, value, take: { body: value } })),
  ],
];

/** A color as a ship shows it on a wide screen: its numbers read as P3's. */
const asP3 = (hex: string) =>
  `color(display-p3 ${[1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ")})`;
/** A swatch's color, or its finish (livery.css), on an element. */
function face(e: HTMLElement, value: string) {
  const own = value.startsWith("#");
  e.dataset.finish = own ? "" : value;
  e.style.setProperty("--c", own ? value : "");
  e.style.setProperty("--p3", own ? asP3(value) : "");
}
/** The three together, as one small mark. */
export function liveryMark(e: HTMLElement, v: Livery) {
  const wide = document.documentElement.classList.contains("vivid");
  const metal = v.body === "metal";
  const body = v.body.startsWith("#") ? v.body : metal ? "#a9aeb6" : "#1d2026";
  for (const [k, hex] of [
    ["--main", v.color],
    ["--second", v.second],
    ["--body", body],
  ])
    e.style.setProperty(k, wide ? asP3(hex) : hex);
}

/** Three rows of swatches, each with a free pick at its end. get: what is worn now; set: a choice, to be worn. */
export function liveryRows(
  get: () => Livery,
  set: (take: Partial<Livery>) => void,
): { root: HTMLElement; draw: () => void } {
  const root = document.createElement("div");
  root.className = "lv";
  const drawers: (() => void)[] = [];
  const draw = () => drawers.forEach((f) => f());
  const choose = (take: Partial<Livery>) => {
    set(take);
    draw();
  };
  for (const [title, key, swatches] of ROWS) {
    const row = document.createElement("div");
    row.className = "lv-row";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", title);
    const buttons = swatches.map((s) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lv-sw";
      b.title = s.name;
      b.setAttribute("aria-label", s.name);
      face(b, s.value);
      b.onclick = () => choose(s.take);
      return b;
    });
    const free = document.createElement("label");
    free.className = "lv-sw lv-free";
    free.title = "Any color";
    const input = document.createElement("input");
    input.type = "color";
    input.setAttribute("aria-label", `${title}: any color`);
    input.oninput = () => choose({ [key]: input.value });
    free.append(input);
    const list = document.createElement("div");
    list.className = "lv-list";
    list.append(...buttons, free);
    const name = document.createElement("span");
    name.textContent = title;
    row.append(name, list);
    root.append(row);
    drawers.push(() => {
      const now = get()[key].toLowerCase();
      let found = false;
      swatches.forEach((s, i) => {
        const on = s.value === now;
        found ||= on;
        buttons[i].setAttribute("aria-pressed", String(on));
      });
      const own = !found && now.startsWith("#");
      free.classList.toggle("on", own);
      face(free, own ? now : "");
      if (now.startsWith("#")) input.value = now;
    });
  }
  draw();
  return { root, draw };
}
