import { WIDER } from "../../config.ts";
import type { Body } from "../../sim/bodies.ts";
import { block, first, no, Refused, yes, type Planet } from "./planet.ts";

const G = 9.80665;
const G_NEWTON = 6.6743e-11;
/** m: smaller than this the game takes no world. */
const LEAST = 5000;
const sig = (x: number, n = 6) => Number(x.toPrecision(n));

/**
 * How big it is, how hard it pulls and how long its day is, from Properties. What a pack says nothing of, it takes from
 * the world of ours that stands in for its template.
 */
export function sizeOf(p: Planet, stand?: Body) {
  const props = block(p.node, "Properties");
  // What is made here is a world file, which the game reads as WIDER times as wide: ours are wide already (stars aren't).
  const like = stand && stand.radius / (stand.star ? 1 : WIDER);
  const said = first(props, "radius") ?? like;
  if (!said || !(said > 0)) throw new Refused("It says nothing of its size");
  const radius = said > 1000 ? Math.max(LEAST, said) : said;
  const gee = first(props, "geeASL");
  const mass = first(props, "mass");
  const mu = first(props, "gravParameter");
  const pull = gee
    ? gee * G
    : mu
      ? mu / said ** 2
      : mass
        ? (G_NEWTON * mass) / said ** 2
        : stand && stand.mu / stand.radius ** 2;
  if (!pull) throw new Refused("It says nothing of its gravity");
  const turn = no(props, "rotates")
    ? 1e9
    : (first(props, "rotationPeriod") ?? stand?.rotationPeriod);
  // Which way it faces at the start, degrees.
  const facing = first(props, "initialRotation");
  const notes = [
    ...(pull < 0.01 ? ["Its pull is raised to the least the game takes"] : []),
    ...(radius > said
      ? [
          `Its radius of ${sig(said / 1000, 2)} km is raised to 5 km, the least the game takes`,
        ]
      : []),
  ];
  return {
    radius,
    /** m/s², as the pack has it. */ pull,
    notes,
    km: sig(radius / 1000, 7),
    gravity: sig(Math.max(0.01, pull), 5),
    spin: yes(props, "tidallyLocked")
      ? { locked: true }
      : {
          day: turn // (below 0 it turns the other way, which ours can't)
            ? sig(Math.min(100_000, Math.max(0.1, Math.abs(turn) / 3600)))
            : 24,
          ...(facing && { facing: sig(((facing % 360) + 360) % 360, 5) }),
        },
  };
}
