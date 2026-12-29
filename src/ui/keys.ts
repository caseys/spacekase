import { actionOf, down, type ActionId } from "./bindings";

/** The key is for a field: something is typed, or chosen from a list. The game leaves it alone. Escape lets go of a list, so that the keys are the game's again. */
export function forField(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement;
  if (t.tagName === "SELECT" && e.code === "Escape") t.blur();
  return ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName);
}

/** Is it a key that turns the view (the arrows)? Not with Cmd or Option (the browser's own), nor if a list or a menu has used it. */
export const forView = (e: KeyboardEvent) =>
  !!actionOf(e, "look") && !e.metaKey && !e.altKey && !e.defaultPrevented;

/** How fast a drag of the mouse and the controller's stick turn the view, and whether up and down are the other way about. */
export interface Look {
  mouse: number;
  mouseInvert: boolean;
  stick: number;
  stickInvert: boolean;
}
const STORE = "spacecase.look";
export const look: Look = {
  mouse: 1,
  mouseInvert: false,
  stick: 1,
  stickInvert: false,
};
try {
  Object.assign(look, JSON.parse(localStorage.getItem(STORE) ?? "{}"));
} catch {
  /* as from the start */
}
export function setLook(to: Partial<Look>) {
  Object.assign(look, to);
  try {
    localStorage.setItem(STORE, JSON.stringify(look));
  } catch {
    /* private mode */
  }
}
/** A drag by these pixels, as the player has the mouse set. Fingers are left as they are. */
export const dragged = (e: PointerEvent, dx: number, dy: number) =>
  e.pointerType === "mouse"
    ? ([
        dx * look.mouse,
        dy * look.mouse * (look.mouseInvert ? -1 : 1),
      ] as const)
    : ([dx, dy] as const);

/** How the controller's view stick is held, -1..1 (x right, y down). */
export const viewStick = { x: 0, y: 0 };

/** The arrow keys turning a view, eased in and out: right goes round to the right, up goes over the top (inside: looks that way). */
export class ArrowTurn {
  /** Radians to turn this frame, as if dragged that way with the mouse (x right, y down). */
  x = 0;
  y = 0;
  private vx = 0;
  private vy = 0;

  /** One frame with these keys held. False: the view is still. */
  step(keys: ReadonlySet<string>, dt: number): boolean {
    const k = (id: ActionId) => down(keys, id);
    const ease = 1 - Math.exp(-dt * 12);
    const sx = viewStick.x * look.stick * 2.2;
    const sy = viewStick.y * look.stick * 1.6 * (look.stickInvert ? -1 : 1);
    this.vx += ((k("lookLeft") - k("lookRight")) * 1.6 + sx - this.vx) * ease;
    this.vy += ((k("lookUp") - k("lookDown")) * 1.2 + sy - this.vy) * ease;
    if (Math.hypot(this.vx, this.vy) < 0.01) this.vx = this.vy = 0;
    this.x = this.vx * dt;
    this.y = this.vy * dt;
    return !!(this.vx || this.vy);
  }
}
