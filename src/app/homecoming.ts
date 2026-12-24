import type { Vessel } from "../world/store";

/** Ships taken home because an update could not carry their flight: what was paid for each comes back, and its crew are at the base. */
export function payHome(
  ships: Vessel[],
  pay: (v: Vessel) => number,
  say: (s: string) => void,
) {
  for (const v of ships) {
    const back = pay(v);
    say(
      `${v.name} is home${back ? `: ${back.toLocaleString("en")} credits back` : ""}`,
    );
  }
}
