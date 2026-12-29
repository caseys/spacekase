/**
 * modTrouble.ts: the warning line for a mod that isn't behaving (the plan's 2.4, "For the player, wherever they are").
 *
 * What it is for: a mod refused for its budget in three seconds out of ten, or stopped for not answering, gets a short line,
 * one for all of them, at the top of the screen, in flight, in the builder and on the first page. It stays until the player answers; the game doesn't
 * pause. The reason is behind its "i".
 * What it owns: the line (mounted once, by importing this file), `reasons`, the same words for the Mods list, and the setting
 * "Mod development details": with it on, the errors in a mod's own code are shown too, with their line.
 */
import { log } from "../gate/log";
import { dismiss, onTrouble, trouble } from "../gate/limits";
import { errorsOf, stoppedWhy, switchOn, turnOff } from "../gate/walled";
import { installed } from "../plugins/manifests";
import { REGISTRY } from "../plugins/modRegistry";
import { topNews } from "./cards";
import { info } from "./info";
import { addSettings, onOff } from "./quickSettings";
import { button, el } from "./worlds";

const nameOf = (id: string) =>
  REGISTRY.get(id)?.name ?? installed.get(id)?.name ?? id;

const KEY = "spacecase.mods.details";
let details = false;
try {
  details = localStorage.getItem(KEY) === "1";
} catch {
  /* off */
}
addSettings(() => [
  {
    ...onOff(
      "modDetails",
      "Development",
      "Mod development details",
      () => details,
      (on) => {
        details = on;
        try {
          localStorage.setItem(KEY, on ? "1" : "0");
        } catch {
          /* until the page closes */
        }
        draw();
      },
    ),
    page: true,
    about: [
      "For making mods. When a mod's code throws an error, its menu in the Mods list and the warning say which: the message, the line in ui.js, what the mod was handling, and how often.",
    ],
  },
]);

/** What the gate refused or failed for a mod, as short lines, the most recent kinds first: "set thrust: Over 120 a second (37 times)". */
export function reasons(id: string): string[] {
  const seen = new Map<string, number>();
  for (const l of log())
    if (l.who === id && l.result !== "done" && l.why) {
      const k = `${l.what}: ${l.why}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
  return [
    ...(details ? errorsOf(id).reverse() : []),
    ...[...seen]
      .slice(-6)
      .reverse()
      .map(([k, n]) => (n > 1 ? `${k} (${n} times)` : k)),
  ];
}

let bar: HTMLElement | null = null;
function draw() {
  if (!bar) {
    bar = el("div", "mod-trouble");
    bar.setAttribute("role", "status");
    topNews().prepend(bar);
  }
  const list = trouble();
  bar.hidden = !list.length;
  if (!list.length) return bar.replaceChildren();
  const ids = list.map((t) => t.id);
  const stopped = ids.filter((id) => stoppedWhy(id) !== null);
  const live = ids.filter((id) => !stopped.includes(id));
  const row = el("div", "mod-trouble-row");
  const names = ids.map(nameOf).join(", ");
  // One line for all of them; which, and why, is behind the "i".
  const i = info(`trouble ${ids.join(" ")}`, names, [
    ...list.flatMap((t) =>
      list.length > 1
        ? [`${nameOf(t.id)}: ${t.why}`]
        : [t.why, ...reasons(t.id)],
    ),
    live.length
      ? "Turn off stops it: the game goes on with its own, and you can switch it on again in the Mods list."
      : "Stopped, and the game goes on with its own. You can switch it on again here or in the Mods list.",
  ]);
  row.append(
    el(
      "b",
      "",
      list.length > 1
        ? `${list.length} mods aren't behaving`
        : `${names} isn't behaving`,
    ),
    // A mod that is stopped is only asked about; one still running can be turned off.
    live.length
      ? button("Turn off", () => live.forEach(turnOff))
      : button("Switch on again", () => stopped.forEach((id) => switchOn(id))),
    button("Leave it", () => dismiss(ids)),
    i.button,
    i.box,
  );
  bar.replaceChildren(row);
}
onTrouble(draw);
draw();
