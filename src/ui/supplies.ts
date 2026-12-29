import type { Readout } from "./hud";

// The Supplies tab of the staging palette: what the ship lives on, as the cockpit's SUPPLIES screen has it
// (render/supplyShows.ts). Every bar is as long as the next. DOM is only touched when something changes.

/** The names are short here; the row's title says the rest. */
const SHORT: Record<string, string> = {
  BATTERY: "BAT",
  SIGNAL: "SIG",
  "RCS FUEL": "RCS",
  "CABIN AIR": "AIR",
};
const span = (cls: string, text: string) => {
  const e = document.createElement("span");
  e.className = cls;
  e.textContent = text;
  return e;
};

/** What rows look like: a level only counts as finely as its bar shows it. */
export const readoutsKey = (rows: Readout[]) =>
  JSON.stringify(rows, (k, v: unknown) =>
    k === "level" && typeof v === "number" ? Math.round(v * 250) / 250 : v,
  );

export class Supplies {
  readonly root = document.createElement("div");
  private key = "";
  /** What was low, by name; null: nothing seen yet, so what is low already is no news. */
  private was: Set<string> | null = null;
  constructor() {
    this.root.className = "sup-page";
  }
  get low() {
    return !!this.was?.size;
  }
  headline: { text: string; low: boolean } = { text: "", low: false };
  /** Another ship, or another flight. */
  forget() {
    this.was = null;
  }
  /** Whether something has just run low. */
  update(rows: Readout[]) {
    const low = new Set(rows.filter((r) => r.low).map((r) => r.label));
    const news = !!this.was && [...low].some((l) => !this.was!.has(l));
    this.was = low;
    const key = readoutsKey(rows);
    if (key !== this.key) {
      this.key = key;
      const first =
        rows.find((r) => r.low) ??
        rows.find((r) => r.label === "BATTERY") ??
        rows.at(0);
      this.headline = {
        text: first ? `${first.label.toLowerCase()} ${first.value}` : "",
        low: !!first?.low,
      };
      this.root.replaceChildren(...rows.map((r) => this.row(r)));
    }
    return news;
  }
  private row(r: Readout) {
    const row = document.createElement("div");
    row.className = r.low ? "sup low" : "sup";
    row.title = [r.label, r.note, r.title].filter(Boolean).join(". ");
    row.append(span("lbl", SHORT[r.label] ?? r.label));
    if (r.note) row.append(span("tag", r.note));
    row.append(span("num", r.value));
    const bar = span("bar", "");
    const fill = document.createElement("i");
    fill.style.width = `${Math.max(0, Math.min(1, r.level ?? 0)) * 100}%`;
    bar.append(fill);
    if (r.level === undefined && !r.low) bar.hidden = true; // (nothing it could be full of)
    row.append(bar);
    return row;
  }
}
