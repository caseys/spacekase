import { BODIES, WORLDS, sunAt, type Body } from "../sim/bodies";
import type { InOrbit } from "../sim/protocol";
import {
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qRotate,
  scale,
  type Vec3,
} from "../sim/vec";
import { poleOf } from "../sim/axis";
import type { Craft } from "../vessel/craft";
import { button, dialog, el } from "./worlds";

// Development, in the settings: a ship put straight into orbit, in a world of one's own.

/** Round a world, so many km up, or next to a ship that is in orbit already. */
export type Place = { body: number; km: number } | { beside: string };
export interface Placed {
  craft: Craft;
  place: Place;
}

/** How far from the other ship, m: near enough to fly across, clear of the biggest station's wings. */
export const APART = 150;
export const worlds = () => WORLDS.filter((b) => !b.star || b.hole);
/** How high a ship can stay up, km: clear of the air and the mountains, and well inside where the world holds it. */
export const heights = (b: Body) => {
  // (Round the black hole outside its gas, with a view of all of it.)
  const wide = b.hole ? b.radius / 1000 : 0;
  const low = Math.ceil(Math.max(b.railsFloor / 1000, 13 * wide)) + 1;
  const high = Math.max(low, Math.floor((b.soi * 0.8 - b.radius) / 1000));
  return {
    low,
    high,
    usual: Math.min(high, Math.ceil(Math.max(low + 20, 24 * wide) / 10) * 10),
  };
};

/** A circular orbit over the equator, the way the world turns, beginning on the sunny side. */
export function roundWorld(id: number, km: number, t: number): InOrbit {
  const b = BODIES[id];
  const pole = poleOf(b);
  // The sun's direction, flattened onto the equator (the plane across the world's pole).
  const to = sunAt(b, [0, 0, 0], t).to;
  const k = dot(to, pole);
  const flat: Vec3 = [
    to[0] - k * pole[0],
    to[1] - k * pole[1],
    to[2] - k * pole[2],
  ];
  const out = len(flat) > 1e-9 ? norm(flat) : norm(cross(pole, [1, 0, 0]));
  const r = b.radius + km * 1000;
  return {
    body: id,
    r: scale(out, r),
    v: scale(cross(pole, out), Math.sqrt(b.mu / r)),
  };
}
/** The same orbit as another ship's, a little ahead of it. */
export function nextTo({ body, r, v }: InOrbit): InOrbit {
  const turn = qAxisAngle(norm(cross(r, v)), APART / len(r));
  return { body, r: qRotate(turn, r), v: qRotate(turn, v) };
}

function choose(label: string, of: [value: string, text: string][]) {
  const s = document.createElement("select");
  s.setAttribute("aria-label", label);
  s.append(...of.map(([value, text]) => new Option(text, value)));
  return s;
}
/** Which ship, and where. ships: all there are to choose from; first: the one to begin with. near: those in orbit now. */
export function askPlace(
  ships: Craft[],
  first: string | undefined,
  near: { id: string; name: string }[],
): Promise<Placed | null> {
  return new Promise((ok) => {
    let got: Placed | null = null;
    const { box, close } = dialog("Place a ship in orbit", () => ok(got));
    const ship = choose(
      "Ship",
      ships.map((c, i) => [String(i), c.name]),
    );
    const at = ships.findIndex((c) => c.name === first);
    ship.value = String(Math.max(0, at));
    const where = choose("Where", [
      ...worlds().map((b): [string, string] => [`${b.id}`, `Round ${b.name}`]),
      ...near.map((n): [string, string] => [`@${n.id}`, `Next to ${n.name}`]),
    ]);
    const high = document.createElement("input");
    high.type = "number";
    high.step = "1";
    high.setAttribute("aria-label", "Height, km");
    const note = el("div", "wd-text");
    const beside = () => where.value.startsWith("@");
    const show = () => {
      high.hidden = beside();
      if (beside()) {
        note.textContent = `${APART} m ahead of it, in the same orbit.`;
        return;
      }
      const h = heights(BODIES[+where.value]);
      high.min = String(h.low);
      high.max = String(h.high);
      high.value = String(h.usual);
      note.textContent = `Height in km, from ${h.low.toLocaleString("en")} to ${h.high.toLocaleString("en")}.`;
    };
    where.onchange = show;
    show();
    const go = () => {
      if (!high.hidden && !high.reportValidity()) return;
      if (!high.hidden && !high.value) return high.focus();
      got = {
        craft: ships[+ship.value],
        place: beside()
          ? { beside: where.value.slice(1) }
          : { body: +where.value, km: +high.value },
      };
      close();
    };
    const acts = el("div", "wd-acts");
    acts.append(button("Cancel", close), button("Place it", go, "primary"));
    box.append(ship, where, high, note, acts);
    ship.focus();
  });
}
