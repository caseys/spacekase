/**
 * The button for the next step of a flight: it says what a press does now (app/nextStep.ts decides), in the phone's dock
 * and in the Staging palette alike. Red over a caution strip is only what can't be undone.
 */

/** What a press does. */
export type Act =
  "stage" | "gear" | "chute" | "brake" | "rcs" | "dock" | "crew";
type Look = "go" | "fire" | "warn" | "on" | "out" | "";
const PATHS = {
  START: '<path d="M12 3v9M6.5 6.8a8 8 0 1 0 11 0"/>',
  RELEASE:
    '<path d="M9.5 14.5l-3 3a3.5 3.5 0 0 1-5-5l3-3M14.5 9.5l3-3a3.5 3.5 0 0 1 5 5l-3 3M9 4.5L8 2M4.5 9L2 8M15 19.5l1 2.5M19.5 15l2.5 1"/>',
  LAUNCH:
    '<path d="M12 2.5c3 2.5 4 6 4 9v4H8v-4c0-3 1-6.5 4-9zM8 12l-3 3v3l3-2M16 12l3 3v3l-3-2M10.5 18.5v3M13.5 18.5v3"/>',
  DROP: '<path d="M8 10V7c0-2.5 1.5-4 4-5 2.5 1 4 2.5 4 5v3zM8 13.5h8v3H8zM12 18.5v3.5M9.5 20l2.5 2.5 2.5-2.5"/>',
  FAIRING:
    '<path d="M10 3C6.5 5 5 9 5 14v6h5zM14 3c3.5 2 5 6 5 11v6h-5zM3 11l-2 1.5L3 14M21 11l2 1.5L21 14"/>',
  CHUTES: '<path d="M3 11a9 8 0 0 1 18 0zM3 11l9 10 9-10M9 11l3 10 3-10"/>',
  CUT: '<path d="M4 9a8 6.5 0 0 1 16 0zM4 9l5 6M20 9l-5 6M3 21L21 13"/>',
  "GEAR UP":
    '<path d="M9 3v9M9 7L4.5 11.5"/><circle cx="9" cy="16.5" r="3.5"/><path d="M19 17V7M16 10l3-3 3 3"/>',
  "GEAR DOWN":
    '<path d="M9 3v9M9 7L4.5 11.5"/><circle cx="9" cy="16.5" r="3.5"/><path d="M19 7v10M16 14l3 3 3-3"/>',
  BRAKE:
    '<circle cx="12" cy="12" r="5.5"/><path d="M12 9v3.5M12 15v.1M5 5.5a9.5 9.5 0 0 0 0 13M19 5.5a9.5 9.5 0 0 1 0 13"/>',
  RCS: '<rect x="9" y="9" width="6" height="6" rx="1"/><path d="M12 7V2.5M10 4.5l2-2 2 2M12 17v4.5M10 19.5l2 2 2-2M7 12H2.5M4.5 10l-2 2 2 2M17 12h4.5M19.5 10l2 2-2 2"/>',
  DOCK: '<path d="M8 4H4v16h4M16 4h4v16h-4M4 12h6M20 12h-6M7.8 9.5l2.5 2.5-2.5 2.5M16.2 9.5L13.7 12l2.5 2.5"/>',
  STOP: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  "GO OUT":
    '<circle cx="12" cy="7" r="4"/><path d="M5 21c0-5 3-7 7-7s7 2 7 7"/>',
};
export type Word = keyof typeof PATHS;
export interface Step {
  act: Act;
  word: Word;
  look: Look;
}
export const step = (act: Act, word: Word, look: Look = ""): Step => ({
  act,
  word,
  look,
});

/** What carries a plane or a glider along, in place of stages. */
export interface Power {
  title: "Engine" | "Winch";
  /** Which engine; or the cable. */
  what: string;
  state: string;
  on: boolean;
  /** 0..1; null: it burns none. */
  fuel: number | null;
  /** How long that lasts as it burns now ("—": it burns none now). */
  time: string;
  /** How hard the cable pulls, in the glider's own weights. */
  pull: number | null;
}

export type StepActs = Record<Exclude<Act, "brake">, () => void> & {
  /** Held, or let go. */
  brake(on: boolean): void;
};

export class StepButton {
  readonly root = document.createElement("button");
  private now: Step | null = null;
  /** What it said when a finger came down: turned into something else under it, that press does nothing. */
  private pressed: Word | null = null;
  private braking = false;

  constructor(acts: StepActs) {
    const b = this.root;
    b.className = "step-btn";
    b.addEventListener("pointerdown", (e) => {
      this.pressed = this.now?.word ?? null;
      if (this.now?.act !== "brake") return;
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      acts.brake((this.braking = true));
    });
    const end = () => {
      if (this.braking) acts.brake((this.braking = false));
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("lostpointercapture", end);
    b.onclick = () => {
      const { now, pressed } = this;
      this.pressed = null;
      if (!now || now.act === "brake" || (pressed && pressed !== now.word))
        return;
      acts[now.act]();
    };
    this.show(null);
  }

  /** Null: nothing is next, and it is gone. */
  show(s: Step | null) {
    const b = this.root;
    if (this.braking && s?.act !== "brake") return; // (not from under a finger)
    if (s?.word === this.now?.word && s?.look === this.now?.look && s) return;
    this.now = s;
    b.style.visibility = s ? "" : "hidden";
    if (!s) return;
    // (stage-btn: what Mission Control points at when it speaks of the next stage)
    b.className = `step-btn ${s.look}${s.act === "stage" ? " stage-btn" : ""}`;
    b.setAttribute("aria-label", s.word);
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[s.word]}</svg><span>${s.word}</span>`;
  }
}
