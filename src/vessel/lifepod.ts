import { T_AMBIENT } from "../sim/limits";
import { BODIES } from "../sim/bodies";
import { AIR_DAY } from "../sim/eva";
import { elements } from "../sim/kepler";
import { castaways } from "../world/castaways";
import type { FlightSave } from "../sim/protocol";
import { add, len, qRotate, scale, sub } from "../sim/vec";
import { partDef } from "./catalog";
import { attachedAt, compile, isAdrift, orient, type Craft } from "./craft";
import { baseOf, originOf, type Side } from "./dock";
import { take } from "./weld";

/** A packed survival pod (PartDef.inflates) is sealed and let go: from then on it is a ship of its own, with whoever is in it. */
const PUSH = 1.5; // m/s it goes off with
const CLEAR_RAFT = 4; // m out from the hull a raft is put
const CLEAR = 0.3; // m of room between it and the hull it came off

/** Why it can't be let go now (null: it can). at: the part's index. */
export function cantSeal({ c, s }: Side, at: number): string | null {
  const p = c.parts[at];
  if (
    !p ||
    !partDef(p.def).inflates ||
    !attachedAt(c, p.seg, s.stageIdx) ||
    s.lost.includes(at)
  )
    return "It is gone";
  if (!((s.mods?.[at]?.deploy?.at ?? 0) >= 1)) return "Inflate it first";
  if (s.dock) return "Docked with another agency's ship: undock first";
  if (!s.crew?.aboard.some((x) => x.part === at)) return "Nobody is in it";
  if (isAdrift(partDef(c.parts[at].def).inflates) && s.mode !== "landed") {
    const B = BODIES[s.body];
    const clear =
      len(s.r) - B.radius > B.railsFloor &&
      elements(s.r, s.v, B.mu).periapsis - B.radius > B.railsFloor;
    if (!clear)
      return "A raft can't come down through air: wait until you are down, or in orbit";
  }
  if (
    c.fairings.some(
      (f) =>
        attachedAt(c, f.seg, s.stageIdx) &&
        p.pos[1] > f.y0 &&
        p.pos[1] < f.y1 + f.nose,
    )
  ) {
    return "It is inside a fairing: let that go first";
  }
  return null;
}

/** pod: the sealed pod, to be flown on. rest: what it came off, without it and its crew (null: nothing is left). */
export function letPodGo(
  x: Side,
  at: number,
): { pod: Side; rest: Side | null } {
  const { craft, c, s } = x;
  const part = craft.parts[at];
  const packed = partDef(c.parts[at].def);
  const into = packed.inflates!;
  const sealed = partDef(into);
  const inside = s.crew!.aboard.filter((p) => p.part === at);
  const without: Side = {
    ...x,
    s: {
      ...s,
      crew: { ...s.crew!, aboard: s.crew!.aboard.filter((p) => p.part !== at) },
    },
  };
  const { rest } = take(without, {
    heads: [part.id],
    all: new Set([part.id]),
    mass: packed.mass,
    total: packed.mass,
    mirror: false,
    whole: false,
  });

  // The life raft is left as those thrown clear of a wreck are: on the ground or the water below, or on the orbit.
  if (isAdrift(into)) {
    const out = orient(c.parts[at], [1, 0, 0]);
    const beside = add(
      originOf(x),
      qRotate(s.q, add(c.parts[at].pos, scale(out, CLEAR_RAFT))),
    );
    const raft = castaways(
      inside,
      x.name,
      { t: s.t, body: s.body, r: beside, v: s.v },
      true,
    )!;
    const name = `${x.name.slice(0, 34)} raft`; // cast off on purpose: nobody has survived anything yet
    return { pod: { ...raft, name, craft: { ...raft.craft, name } }, rest };
  }

  const made: Craft = {
    name: `${x.name.slice(0, 34)} pod`,
    parts: [
      {
        id: 1,
        part: into,
        parent: -1,
        node: "top",
        pos: [0, 0, 0],
        rot: 0,
        stage: -1,
        sym: 0,
        ...(part.paint && { paint: part.paint }),
      },
    ],
  };
  const pc = compile(made);
  // Out from the face it was fixed by, far enough that the hull is clear of it.
  const out = orient(c.parts[at], [1, 0, 0]);
  const middle = add(
    add(c.parts[at].pos, orient(c.parts[at], [0, packed.h / 2, 0])),
    scale(out, sealed.rBot + CLEAR - packed.srfR),
  );
  const way = qRotate(s.q, out);
  const state: FlightSave = {
    t: s.t,
    body: s.body,
    r: s.r,
    v: add(s.v, scale(way, PUSH)),
    q: [...s.q],
    stageIdx: 0,
    prop: pc.pools.map(() => 0),
    chuteT: [],
    rcsOn: false,
    rcsProp: 0,
    tTop: T_AMBIENT,
    tBot: T_AMBIENT,
    thrustDv: [0, 0, 0],
    mode: s.mode === "rails" ? "rails" : "flight",
    w: [0, 0, 0],
    strength: 1,
    lost: [],
    engOff: [],
    engLimit: [],
    pad: null,
    throttle: 0,
    sas: "stability",
    orbited: s.orbited,
    behind: s.behind,
    crew: {
      aboard: inside.map((p, seat) => ({
        ...p,
        part: 0,
        seat,
        air: s.t + sealed.survival!.days * AIR_DAY,
      })),
      out: [],
    },
  };
  state.r = sub(
    add(originOf(x), qRotate(s.q, middle)),
    qRotate(s.q, [0, sealed.h / 2 - baseOf(pc, state), 0]),
  );
  return { pod: { name: made.name, craft: made, c: pc, s: state }, rest };
}
