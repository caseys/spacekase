/**
 * Which key does what. Everything a key can do is in ACTIONS, with the keys it has from the start; the player's own choices
 * (the menu's Controls) are kept in this browser. The game asks for an action by its name, never for a key.
 */

/** Where a key counts. Two sets that are live together (WITH) can't have the same key, but for what shares one from the start. */
export type KeySet =
  "flight" | "rcs" | "view" | "look" | "map" | "out" | "build" | "base";
const WITH: Record<KeySet, KeySet[]> = {
  flight: ["flight", "rcs", "view", "look", "map"],
  rcs: ["flight", "rcs", "view", "look", "map"],
  view: ["flight", "rcs", "view", "look", "map", "out"],
  look: ["flight", "rcs", "view", "look", "map", "out", "build", "base"],
  map: ["flight", "rcs", "view", "look", "map"],
  out: ["view", "look", "out"],
  build: ["build", "look"],
  base: ["base", "look"],
};

/** set, name, keys (KeyboardEvent.code; Shift, Control and Alt are either one; "Shift+KeyC" with Shift). "held": it lasts as long as the key is down. */
const TABLE = {
  // ---- Flight ----
  pitchDown: ["flight", "Pitch forward", ["KeyW"], "held"],
  pitchUp: ["flight", "Pitch back", ["KeyS"], "held"],
  yawLeft: ["flight", "Yaw left", ["KeyA"], "held"],
  yawRight: ["flight", "Yaw right", ["KeyD"], "held"],
  rollLeft: ["flight", "Roll left", ["KeyQ"], "held"],
  rollRight: ["flight", "Roll right", ["KeyE"], "held"],
  throttleUp: ["flight", "Throttle up", ["Shift"], "held"],
  throttleDown: ["flight", "Throttle down", ["Control"], "held"],
  full: ["flight", "Full throttle", ["KeyZ"]],
  cut: ["flight", "Cut throttle", ["KeyX"]],
  stage: ["flight", "Next stage", ["Space"]],
  brake: ["flight", "Brake", ["KeyB"], "held"],
  gear: ["flight", "Landing gear", ["KeyG"]],
  flapsDown: ["flight", "Flaps down a step", ["Equal", "NumpadAdd"]],
  flapsUp: ["flight", "Flaps up a step", ["Minus", "NumpadSubtract"]],
  panels: ["flight", "Solar panels", ["Semicolon"]],
  lights: ["flight", "Lights", ["KeyL"]],
  stopSpin: ["flight", "Stop rotation", ["Shift+KeyV"]],
  sas: ["flight", "SAS on / off", ["KeyF", "KeyT"]],
  stability: ["flight", "Hold direction", ["Digit1"]],
  prograde: ["flight", "Prograde", ["Digit2"]],
  retrograde: ["flight", "Retrograde", ["Digit3"]],
  maneuver: ["flight", "Maneuver", ["Digit4"]],
  body: ["flight", "Target", ["Digit5"]],
  radialout: ["flight", "Radial out (up)", ["Digit6"]],
  radialin: ["flight", "Radial in (down)", ["Digit7"]],
  normal: ["flight", "Normal", ["Digit8"]],
  antinormal: ["flight", "Anti-normal", ["Digit9"]],
  detranslate: ["flight", "Detranslate", ["Digit0"]],
  altitude: ["flight", "Hold altitude", ["KeyU"]],
  plane: ["flight", "Fly level", ["KeyY"]],
  rcs: ["flight", "RCS on / off", ["KeyR"]],
  rcsForward: ["rcs", "RCS forward", ["KeyH"], "held"],
  rcsBack: ["rcs", "RCS back", ["KeyN"], "held"],
  rcsUp: ["rcs", "RCS up", ["KeyI"], "held"],
  rcsDown: ["rcs", "RCS down", ["KeyK"], "held"],
  rcsLeft: ["rcs", "RCS left", ["KeyJ"], "held"],
  rcsRight: ["rcs", "RCS right", ["KeyL"], "held"],
  revert: ["view", "Back to checkpoint", ["Backspace"]],
  builder: ["flight", "Builder", ["KeyH"]],
  // ---- View and map ----
  hud: ["view", "Hide panels", ["F2"]],
  msgBack: ["view", "Earlier messages", ["PageUp"]],
  msgForward: ["view", "Later messages", ["PageDown"]],
  map: ["view", "Map", ["KeyM"]],
  cockpit: ["flight", "Cockpit view", ["KeyP"]],
  camera: ["view", "Inside / outside", ["KeyC"]],
  frame: ["view", "Next camera", ["KeyV"]],
  center: ["view", "Center the view", ["Slash", "Backslash"]],
  lookLeft: ["look", "Turn view left", ["ArrowLeft"], "held"],
  lookRight: ["look", "Turn view right", ["ArrowRight"], "held"],
  lookUp: ["look", "Turn view up", ["ArrowUp"], "held"],
  lookDown: ["look", "Turn view down", ["ArrowDown"], "held"],
  warpUp: ["view", "Time warp faster", ["Period"]],
  warpDown: ["view", "Time warp slower", ["Comma"]],
  nextShip: ["view", "Next ship", ["Tab"]],
  next: ["view", "Next crew or seat", ["BracketRight"]],
  previous: ["view", "Previous crew", ["BracketLeft"]],
  path: ["flight", "Trajectory line", ["KeyO"]],
  ground: ["flight", "Ground map", ["Quote"]],
  nextBody: ["map", "Map: next body", ["Tab"]],
  nextMoon: ["map", "Map: next moon", ["Backquote"]],
  target: ["map", "Map: set target", ["KeyY"]],
  // ---- Outside ----
  forward: ["out", "Forward", ["KeyW"], "held"],
  back: ["out", "Back", ["KeyS"], "held"],
  left: ["out", "Left", ["KeyA"], "held"],
  right: ["out", "Right", ["KeyD"], "held"],
  up: ["out", "Run · jetpack up", ["Shift"], "held"],
  down: ["out", "Jetpack down", ["Control"], "held"],
  leanLeft: ["out", "Roll left · turn part", ["KeyQ"], "held"],
  leanRight: ["out", "Roll right · turn part", ["KeyE"], "held"],
  jump: ["out", "Jump, let go", ["Space"], "held"],
  grab: ["out", "Take hold, let go", ["KeyF"], "held"],
  board: ["out", "Climb in", ["KeyB"]],
  pack: ["out", "Jetpack", ["KeyR"]],
  match: ["out", "Match ship's speed", ["KeyX"]],
  lamp: ["out", "Light", ["KeyL"]],
  chute: ["out", "Parachute", ["KeyP"]],
  inventory: ["out", "Inventory", ["Backquote"]],
  fix: ["out", "Repair", ["KeyJ"]],
  weld: ["out", "Welding tool", ["KeyU"]],
  weldClick: ["out", "Weld: cut or place", ["Enter"]],
  weldBack: ["out", "Weld: put back", ["KeyV"]],
  weldPack: ["out", "Weld: pack it", ["KeyH"]],
  flag: ["out", "Flag", ["KeyG"]],
  sample: ["out", "Take sample", ["KeyT"]],
  report: ["out", "Report", ["KeyY"]],
  read: ["out", "Read the log", ["KeyI"]],
  found: ["out", "Found a base", ["KeyO"]],
  wave: ["out", "Wave", ["KeyN"]],
  // ---- Builder ----
  symmetry: ["build", "Symmetry", ["KeyY"]],
  gizmo: ["build", "Move / turn handles", ["KeyG"]],
  focus: ["build", "Look at the part", ["KeyF"]],
  lay: ["build", "Lay the ship down", ["KeyL"]],
  buildMap: ["build", "Map", ["KeyM"]],
  remove: ["build", "Delete part", ["Delete", "Backspace"]],
  turnLeft: ["build", "Turn part left", ["KeyQ"]],
  turnRight: ["build", "Turn part right", ["KeyE"]],
  tiltBack: ["build", "Tilt part back", ["KeyW"]],
  tiltFront: ["build", "Tilt part forward", ["KeyS"]],
  tiltLeft: ["build", "Tilt part left", ["KeyA"]],
  tiltRight: ["build", "Tilt part right", ["KeyD"]],
  moveLeft: ["build", "Move part left", ["KeyJ"]],
  moveRight: ["build", "Move part right", ["KeyL"]],
  moveUp: ["build", "Move part up", ["KeyI"]],
  moveDown: ["build", "Move part down", ["KeyK"]],
  moveAway: ["build", "Move part away", ["KeyO"]],
  moveNear: ["build", "Move part nearer", ["KeyU"]],
  siteTurn: ["base", "Base: turn building", ["KeyR", "KeyQ"]],
  siteTurnBack: ["base", "Base: turn it back", ["KeyE"]],
  siteViewLeft: ["base", "Base: view left", ["KeyA"]],
  siteViewRight: ["base", "Base: view right", ["KeyD"]],
  siteUp: ["base", "Base: move up", ["KeyI"]],
  siteDown: ["base", "Base: move down", ["KeyK"]],
  siteLeft: ["base", "Base: move left", ["KeyJ"]],
  siteRight: ["base", "Base: move right", ["KeyL"]],
  siteDoors: ["base", "Base: doors", ["KeyO"]],
  siteNear: ["base", "Base: zoom in", ["Equal", "NumpadAdd"]],
  siteFar: ["base", "Base: zoom out", ["Minus", "NumpadSubtract"]],
  siteFocus: ["base", "Base: look at it", ["KeyF"]],
  siteRemove: ["base", "Base: remove", ["Delete", "Backspace"]],
} as const satisfies Record<
  string,
  readonly [KeySet, string, readonly string[], "held"?]
>;
export type ActionId = keyof typeof TABLE;
interface Action {
  id: ActionId;
  set: KeySet;
  name: string;
  keys: readonly string[];
  held: boolean;
}
export const ACTIONS: readonly Action[] = Object.entries(TABLE).map(
  ([id, [set, name, keys, held]]) => ({
    id: id as ActionId,
    set,
    name,
    keys,
    held: !!held,
  }),
);
const action = new Map(ACTIONS.map((a) => [a.id, a]));

/** How many keys one action can have. */
export const SLOTS = 2;
const STORE = "spacecase.keys";
type Own = Partial<Record<ActionId, string[]>>;
let own: Own | null = null;
const isKeys = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length <= SLOTS &&
  v.every((c) => typeof c === "string" && /^(Shift\+)?\w{1,24}$/.test(c));
/** The player's own keys, where they differ. */
function mine(): Own {
  if (own) return own;
  own = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}") as object;
    for (const [id, v] of Object.entries(saved))
      if (action.has(id as ActionId) && isKeys(v)) own[id as ActionId] = v;
  } catch {
    /* as from the start */
  }
  return own;
}
const watching = new Set<() => void>();
/** f now, and whenever a key changes: for what shows one. */
export function whenBound(f: () => void) {
  watching.add(f);
  f();
}
function keep(next: Own) {
  own = next;
  try {
    localStorage.setItem(STORE, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  for (const f of watching) f();
}

export const keysOf = (id: ActionId): readonly string[] =>
  mine()[id] ?? action.get(id)!.keys;
export const isChanged = (id: ActionId) => id in mine();

// ---- Asking what is pressed ----

const SIDED = /^(Shift|Control|Alt)(Left|Right)$/;
/** A key as it is kept: left and right Shift are one. */
export const plain = (code: string) => code.replace(SIDED, "$1");
/** The held actions that a controller's buttons are on just now, and how far, 0..1. */
export const padHeld = new Map<ActionId, number>();
/** What this key does where these sets count (the first has the last word); null: nothing. */
export function actionOf(
  e: { code: string; shiftKey: boolean; pad?: ActionId },
  ...sets: KeySet[]
): ActionId | null {
  // A controller's button asks for its action by name.
  if (e.pad) return sets.includes(action.get(e.pad)!.set) ? e.pad : null;
  const code = plain(e.code);
  for (const c of e.shiftKey ? [`Shift+${code}`, code] : [code])
    for (const s of sets) {
      const a = ACTIONS.find((x) => x.set === s && keysOf(x.id).includes(c));
      if (a) return a.id;
    }
  return null;
}
/** 1 while one of its keys is among those down (as KeyboardEvent.code), else how far a controller's button for it is in. */
export const down = (keys: ReadonlySet<string>, id: ActionId): number =>
  keysOf(id).some(
    (c) => keys.has(c) || keys.has(`${c}Left`) || keys.has(`${c}Right`),
  )
    ? 1
    : (padHeld.get(id) ?? 0);

// ---- Changing it ----

export const setOf = (id: ActionId) => action.get(id)!.set;
/** Where both count at once, so one button or key can't do both. */
export const together = (a: ActionId, b: ActionId) =>
  WITH[setOf(a)].includes(setOf(b));

/** Never an action's: the menu's own key, and the browser's. */
export const reserved = (code: string) =>
  /^(Escape|Meta(Left|Right)?|OS(Left|Right)?|F5|F11|F12|CapsLock|Unidentified|)$/.test(
    code,
  );
/** What else has this key where this action counts. */
const rivals = (id: ActionId, key: string) => {
  const a = action.get(id)!;
  return ACTIONS.filter(
    (b) =>
      b !== a &&
      WITH[a.set].includes(b.set) &&
      keysOf(b.id).includes(key) &&
      !(a.keys.includes(key) && b.keys.includes(key)),
  );
};
/** These keys for it, taken from whatever else had them. What that was, and the way back. */
function give(id: ActionId, keys: readonly string[]) {
  const before = mine();
  const next = { ...before };
  const set = (x: ActionId, to: readonly string[]) => {
    if (to.join() === action.get(x)!.keys.join()) delete next[x];
    else next[x] = [...to];
  };
  const lost = new Set<ActionId>();
  for (const key of keys)
    for (const b of rivals(id, key)) {
      lost.add(b.id);
      set(
        b.id,
        (next[b.id] ?? b.keys).filter((c) => c !== key),
      );
    }
  set(id, keys);
  keep(next);
  return { lost: [...lost], undo: () => keep(before) };
}
/** Put a key on an action, in place of its slot-th. */
export function assign(id: ActionId, slot: number, key: string) {
  const c = action.get(id)!.held ? key.replace("Shift+", "") : key;
  const keys = [...keysOf(id)];
  keys[Math.min(slot, keys.length)] = c;
  return give(
    id,
    keys.filter((k, i) => keys.indexOf(k) === i),
  );
}
export const clearKey = (id: ActionId, slot: number) =>
  give(
    id,
    keysOf(id).filter((_, i) => i !== slot),
  );
/** Its keys from the start again. */
export const resetKeys = (id: ActionId) => give(id, action.get(id)!.keys);
export const resetAllKeys = () => keep({});

// ---- How a key is written ----

const CAPS: Record<string, string> = {
  Control: "Ctrl",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Delete: "Del",
  PageUp: "PgUp",
  PageDown: "PgDn",
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
  NumpadDecimal: "Num .",
  NumpadEnter: "Num Enter",
};
export const capOf = (key: string): string =>
  key.startsWith("Shift+")
    ? `⇧${capOf(key.slice(6))}`
    : (CAPS[key] ??
      key.replace(/^(Key|Digit)(?=.$)/, "").replace(/^Numpad/, "Num "));
/** Its first key, as it is written ("": it has none). */
export const cap = (id: ActionId) => {
  const [first] = keysOf(id);
  return first ? capOf(first) : "";
};
/** The same in brackets, for the end of a tip. */
export const inTip = (id: ActionId) => (cap(id) ? ` (${cap(id)})` : "");
/** What does what the button marked with this letter does, for somebody outside: the marks are the keys from the start. */
export function capOutside(mark: string): string {
  const code =
    mark === "`" ? "Backquote" : /^[A-Z]$/.test(mark) ? `Key${mark}` : mark;
  const a = ACTIONS.find((x) => x.set === "out" && x.keys.includes(code));
  return a ? cap(a.id) : mark;
}
