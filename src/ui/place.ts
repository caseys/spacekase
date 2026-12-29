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
import { partDef } from "../vessel/catalog";
import { hasGround, latLon } from "../world/sites";
import { button, dialog, el } from "./worlds";

// A ship put straight where it is wanted, in a world of one's own: in orbit, on the ground or at a base.

/** Round a world, so many km up (polar: over its poles); next to a ship in orbit; on a world's ground (at: that spot of it); or at a base. */
export type Place =
  | { body: number; km: number; polar?: true }
  | { beside: string }
  | { ground: number; at?: Vec3 }
  | { site: string };
export interface Placed {
  craft: Craft;
  place: Place;
}

/** How far from the other ship, m: near enough to fly across, clear of the biggest station's wings. */
export const APART = 150;
export const worlds = () => WORLDS.filter((b) => !b.star || b.hole);
const grounds = () => WORLDS.filter((b) => !b.star && hasGround(b.id));
/** A station goes only into orbit, and what flies on wings or drives only on the ground; the rest anywhere. */
export function goes(c: Craft): { up: boolean; down: boolean } {
  const ds = c.parts.map((p) => partDef(p.part));
  const engines = ds.flatMap((d) => d.engine ?? []);
  const wheels = ds.some((d) => d.tire);
  const up = engines.length
    ? engines.some((e) => !e.air || !!e.modes?.some((m) => m.air === false))
    : !wheels;
  return { up, down: !!engines.length || wheels };
}
/** Ships in orbit to go next to, the player's bases, and the spot chosen on the map. */
export interface Choices {
  near: { id: string; name: string }[];
  bases: { id: string; name: string }[];
  here?: { body: number; at: Vec3 };
}
type Group = [label: string, of: [value: string, text: string][]];
/** Where a ship can be put, in groups. */
export function wheres(c: Craft, { near, bases, here }: Choices): Group[] {
  const { up, down } = goes(c);
  const round = worlds().map((b): [string, string] => [
    `${b.id}`,
    `Round ${b.name}`,
  ]);
  const on = grounds().map((b): [string, string] => [
    `g${b.id}`,
    `On ${b.name}`,
  ]);
  if (here)
    on.unshift(["here", `Here: ${BODIES[here.body].name}, ${latLon(here.at)}`]);
  const all: Group[] = [
    ["In orbit", up ? round : []],
    ["On the ground", down ? on : []],
    ["At a base", down ? bases.map((s) => [`s${s.id}`, `At ${s.name}`]) : []],
    [
      "Next to a ship",
      up ? near.map((n) => [`@${n.id}`, `Next to ${n.name}`]) : [],
    ],
  ];
  return all.filter(([, of]) => of.length);
}
/** The place a choice of those stands for. km: of one in orbit. */
export function placeOf(
  value: string,
  km: number,
  here?: Choices["here"],
): Place {
  if (value === "here") return { ground: here!.body, at: here!.at };
  if (value.startsWith("@")) return { beside: value.slice(1) };
  if (value.startsWith("g")) return { ground: +value.slice(1) };
  if (value.startsWith("s")) return { site: value.slice(1) };
  return { body: +value, km };
}
/** The world whose orbit a choice is, or null: it is somewhere else. */
export const orbitOf = (value: string) =>
  /^\d+$/.test(value) ? BODIES[+value] : null;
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

/**
 * A high orbit, km: half way out to where the world's hold ends, but well within its nearest moon's reach, which would
 * otherwise fling what is there.
 */
export function farKm(b: Body) {
  const clear = Math.min(
    ...WORLDS.flatMap((m) =>
      m.parent === b.id && m.orbit ? [m.orbit.a - m.soi] : [],
    ),
  );
  const { low, high, usual } = heights(b);
  const r = Math.min(b.soi * 0.5, clear * 0.6);
  if (!Number.isFinite(r)) return usual;
  return Math.min(high, Math.max(low, Math.floor((r - b.radius) / 1000)));
}

/** A circular orbit over the equator, the way the world turns, or over the poles (polar), beginning on the sunny side. */
export function roundWorld(
  id: number,
  km: number,
  t: number,
  polar = false,
): InOrbit {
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
    v: scale(polar ? pole : cross(pole, out), Math.sqrt(b.mu / r)),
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
/** Which ship, and where. ships: all there are to choose from; first: the one to begin with. at: the world whose orbit to begin with. */
export function askPlace(
  ships: Craft[],
  first: string | undefined,
  choices: Choices,
  at?: string,
): Promise<Placed | null> {
  return new Promise((ok) => {
    let got: Placed | null = null;
    const { box, close } = dialog("Place a ship", () => ok(got));
    const ship = choose(
      "Ship",
      ships.map((c, i) => [String(i), c.name]),
    );
    const i = ships.findIndex((c) => c.name === first);
    ship.value = String(Math.max(0, i));
    const where = choose("Where", []);
    const high = document.createElement("input");
    high.type = "number";
    high.step = "1";
    high.setAttribute("aria-label", "Height, km");
    const note = el("div", "wd-text");
    const show = () => {
      const b = orbitOf(where.value);
      high.hidden = !b;
      note.textContent = where.value.startsWith("@")
        ? `${APART} m ahead of it, in the same orbit.`
        : "";
      if (!b) return;
      const h = heights(b);
      high.min = String(h.low);
      high.max = String(h.high);
      high.value = String(h.usual);
      note.textContent = `Height in km, from ${h.low.toLocaleString("en")} to ${h.high.toLocaleString("en")}.`;
    };
    /** What this ship can be put to, with the choice kept where it is still one. */
    const offer = (want: string | undefined) => {
      where.replaceChildren(
        ...wheres(ships[+ship.value], choices).map(([label, of]) => {
          const g = document.createElement("optgroup");
          g.label = label;
          g.append(...of.map(([value, text]) => new Option(text, value)));
          return g;
        }),
      );
      if ([...where.options].some((o) => o.value === want)) where.value = want!;
      show();
    };
    const begin = worlds().find((b) => b.name === at);
    offer(choices.here ? "here" : begin && String(begin.id));
    ship.onchange = () => offer(where.value);
    where.onchange = show;
    const go = () => {
      if (!high.hidden && !high.reportValidity()) return;
      if (!high.hidden && !high.value) return high.focus();
      got = {
        craft: ships[+ship.value],
        place: placeOf(where.value, +high.value, choices.here),
      };
      close();
    };
    const acts = el("div", "wd-acts");
    acts.append(button("Cancel", close), button("Place it", go, "primary"));
    box.append(ship, where, high, note, acts);
    ship.focus();
  });
}
