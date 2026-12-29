import { audio } from "../audio/engine";
import { Glass, INK, LIT, MUTE, SMALL } from "./vrGlass";

/**
 * Words in the headset. The headset's own keyboard writes them: it comes up for a real text field of the page's that is
 * gone into, tells of each letter by `input` and no key, and is gone once the field loses the focus. The glass shows what
 * the field says. A headset without one can't type here (canType): whoever asks for words leaves that out then.
 */
interface Typed {
  value: string;
  max: number;
  /** A name: its words begin large. */
  words?: boolean;
  /** Something was typed. */
  typed(text: string): void;
}
let session: (XRSession & { isSystemKeyboardSupported?: boolean }) | null =
  null;
/** The headset is in use from now on, or not any more (vr.ts). */
export function typeIn(s: XRSession | null) {
  session = s;
  if (!s) stopTyping();
}
export const canType = () => !!session?.isSystemKeyboardSupported;

let field: HTMLInputElement | null = null;
let now: Typed | null = null;
/** Bring the keyboard up for these words. Again for one that has gone away. */
export function type(t: Typed) {
  now = null;
  if (!field) {
    field = document.createElement("input");
    field.type = "text";
    field.spellcheck = false;
    field.autocomplete = "off";
    field.setAttribute("aria-label", "Typed in the headset");
    // (in the page, at its top: going into it scrolls nothing)
    field.style.cssText =
      "position:fixed;top:0;left:0;width:2px;height:2px;font-size:16px;opacity:0;pointer-events:none;border:0;padding:0";
    field.addEventListener("input", () => now?.typed(field!.value));
    // (what is typed is no key of the game's)
    for (const e of ["keydown", "keyup"] as const)
      field.addEventListener(e, (x) => x.stopPropagation());
  }
  document.body.append(field);
  field.maxLength = t.max;
  field.autocapitalize = t.words ? "words" : "none";
  field.value = t.value;
  field.blur();
  field.focus({ preventScroll: true });
  field.setSelectionRange(t.value.length, t.value.length);
  now = t;
}
export function stopTyping() {
  now = null;
  field?.blur();
  field?.remove();
}
/** The keyboard is up, as far as can be known. */
export const typing = () => !!now && document.activeElement === field;

/** The field on a pane: what is typed, with the caret while the keyboard is up. again: pressed, it comes up again. */
export function paintField(
  p: Glass,
  at: { x: number; y: number; w: number; h: number },
  text: string,
  again: () => void,
  right = "",
) {
  const { x, y, w, h } = at;
  p.card(x, y, w, h, true);
  const size = Math.min(76, h * 0.52);
  const free = w - 60 - (right ? 260 : 0);
  p.g.font = `700 ${size}px ui-sans-serif, system-ui, sans-serif`;
  // Its end is what matters: that is where one types.
  let shown = text;
  while (shown.length > 1 && p.g.measureText(`…${shown}│`).width > free)
    shown = shown.slice(1);
  if (shown !== text) shown = `…${shown}`;
  p.text(shown, x + 30, y + h / 2, size, INK, "left", true);
  if (typing()) {
    const end = x + 32 + p.g.measureText(shown).width;
    p.g.fillStyle = LIT;
    p.g.fillRect(end, y + h * 0.2, 5, h * 0.6);
  }
  if (right)
    p.text(right, x + w - 28, y + h / 2, SMALL, MUTE, "right", false, 240);
  p.spots.push({ ...at, act: again });
}

/** Words asked for on a pane. */
export interface Asked {
  title: string;
  value: string;
  max: number;
  /** What the key that keeps them says. */
  ok: string;
  /** At the right of the title. */
  right?: string;
  /** What will come of it, said under the field. */
  note?(text: string): { text: string; good: boolean } | null;
  done(text: string): void;
}
/** A name asked for on a pane: the field, what will come of it, Cancel and the key that keeps it. Whoever owns the pane paints this while it is on. */
export class Words {
  private q: Asked | null = null;
  private text = "";
  get on() {
    return !!this.q;
  }
  ask(q: Asked) {
    this.q = q;
    this.text = q.value;
    this.up();
  }
  close() {
    if (!this.q) return;
    this.q = null;
    stopTyping();
  }
  private readonly up = () =>
    type({
      value: this.text,
      max: this.q!.max,
      words: true,
      typed: (text) => void (this.text = text),
    });
  draw(p: Glass) {
    const { q, text } = this;
    if (!q) return;
    const note = q.note?.(text.trim());
    const key = [q.title, q.ok, text, typing(), note?.text];
    p.paint(`words|${key.join("|")}`, () => {
      const wide = p.W - 56;
      p.text(q.title, 36, 58, 50, INK, "left", true, 700);
      if (q.right) p.text(q.right, p.W - 34, 60, SMALL, MUTE, "right");
      paintField(p, { x: 28, y: 116, w: wide, h: 190 }, text, this.up);
      if (note)
        p.text(
          `${note.good ? "✓ " : ""}${note.text}`,
          62,
          370,
          SMALL,
          note.good ? "#8ff0b0" : LIT,
          "left",
          true,
          wide - 60,
        );
      const h = 150;
      const y = p.H - 28 - h;
      const w = (wide - 18) / 2;
      p.button({ x: 28, y, w, h, act: () => this.close() }, "Cancel");
      const keep = () => {
        this.close();
        audio.play("ed_attach", { bus: "ui" });
        q.done(text.trim());
      };
      p.button(
        { x: 28 + w + 18, y, w, h, act: text.trim() ? keep : undefined },
        q.ok,
        "",
        "main",
      );
    });
  }
}
