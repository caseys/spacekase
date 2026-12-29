/** The welding tool (world/welder.ts), as the page has it. */
import {
  setSepEvents,
  setDropping,
  canvas,
  snap,
  evaId,
  rocket,
  partMenu,
  scene,
  craft,
  live,
  flown,
  setFlown,
  setFlownItems,
  setCraft,
  setRocket,
  camera,
  fleet,
  welder,
  setWarpIdx,
  setTaken,
  setLastInput,
  setSimGen,
  simGen,
  setSnap,
  setSnapAt,
  idleRun,
  markWatch,
  solid,
  setWelder,
  vr,
} from "./ctx";
import * as THREE from "three/webgpu";
import type { Command } from "../plugins/api";
import type { Target } from "../render/vrPanel";
import {
  ranElsewhere,
  send,
  showMsg,
  setLastMsgId,
  saveFlight,
} from "./simLink";
import { online } from "./online";
import { crewMember, ableLevel } from "../crew/roster";
import { attachedAt, compile } from "../vessel/craft";
import { stageItems } from "../vessel/staging";
import { RocketView } from "../render/rocket";
import { BODIES, spin, surfaceVelocity } from "../sim/bodies";
import { endFloat } from "./afloat";
import { qmul } from "../sim/vec";
import { setWarp } from "./viewState";
import { closeTanks } from "./partMenus";
import { stopDocking, flownSide } from "./docking";
import { evaSnap, setEvaSent } from "./evaControls";
import { setPostsSent } from "./evaPlace";
import { askPredictor, setPhCache } from "./targeting";
import { type Track, carryOn } from "../sim/idle";
import { type Vessel } from "../world/store";
import { atWorld, qFixedTurn } from "../sim/axis";
import { crewed } from "../world/live";
import { Welder, type Job } from "../world/welder";
import { packDest, useBeam, tookFirst, undone, said } from "./weldPack";
import { liftOf } from "../crew/skill";
import { type Side } from "../vessel/dock";
import { unsettled } from "../vessel/cargo";
import { refill, weld } from "../vessel/weld";
import { partDef } from "../vessel/catalog";
import { fuelName } from "../vessel/propellants";
import { RESOURCES, fmtKg } from "../vessel/resources";
import { groundUnder } from "../terrain/height";
import { propagate } from "../sim/kepler";
import { taught } from "./jobs";
import { look, alone, pauseWorld } from "./openWorld";
import { worldTime } from "./worldNow";

/** A ship another player's game runs can't be changed from here: it would only end the ride, with what was used up gone. */
function theirsToChange() {
  if (ranElsewhere()) showMsg("Only whoever flies this ship can change it");
  return ranElsewhere();
}
async function weldJob(j: Job): Promise<boolean> {
  let ok = false;
  if (theirsToChange()) return false;
  await alone(async () => {
    const v = live.active;
    const dest = "ship" in j.to ? j.to : null;
    const own = j.from === null || dest?.ship === null;
    if (!v || !snap) return;
    if (own) await pauseWorld();
    const t = own ? live.world.t : worldTime();
    const stay = (why: string) => {
      showMsg(why);
      if (own) setWarp(0);
    };
    const side = async (id: string | null): Promise<Side | null> => {
      if (id === null) return flownSide(v);
      const i = live.idle.get(id);
      const c = i && live.craftOf(i.v);
      return i?.craft && c
        ? {
            name: i.v.name,
            craft: c,
            c: i.craft,
            s: carryOn(
              i.v.state,
              i.track ??
                (i.v.state.mode === "landed"
                  ? null
                  : await askPredictor<Track>({
                      kind: "track",
                      save: i.v.state,
                    })),
              t,
            ),
          }
        : null;
    };
    const tied = [j.from, dest ? dest.ship : j.from]
      .map((id) => (id === null ? v : live.idle.get(id)?.v))
      .find((o) => o?.state.dock);
    if (tied)
      return stay(
        `${tied.name} is docked with another agency's ship: undock that first`,
      );
    const owing = [j.from, dest ? dest.ship : j.from]
      .map((id) => (id === null ? v : live.idle.get(id)?.v))
      .find((o) => unsettled(o?.state.parcels));
    if (owing) {
      return stay(
        `${owing.name} has handed something over that isn't saved online yet: try again in a moment`,
      );
    }
    const x = await side(j.from);
    // Packing or unpacking: the sim moves the thing first, and only then does the ship change.
    const took = await tookFirst(j, x, async () => {
      if (own) await pauseWorld();
      return side(j.from);
    });
    if (typeof took === "string") return stay(took);
    const { rest, piece } = took;
    const changed: Vessel[] = [];
    if (dest) {
      const to =
        dest.ship === j.from ? rest : await side(dest.ship).catch(() => null);
      if (!to) return stay(await undone(j, piece, "It is gone"));
      const no = online?.cantJoin(to.craft, piece.craft);
      if (no) return stay(await undone(j, piece, `That would be ${no}`));
      const made = weld(to, piece, dest.spots);
      if (typeof made === "string") return stay(await undone(j, piece, made));
      const host = dest.ship === null ? v : live.idle.get(dest.ship)!.v;
      live.refit(host, made);
      changed.push(host);
      if (dest.ship !== j.from) {
        if (rest) {
          const from = j.from === null ? v : live.idle.get(j.from)!.v;
          live.refit(from, rest);
          changed.push(from);
        } else live.drop(j.from!, { t, why: `Welded to ${host.name}` });
      }
    } else if ("pack" in j.to) {
      const from = j.from === null ? v : live.idle.get(j.from)!.v;
      live.refit(from, rest!);
      changed.push(from);
    } else {
      const s = piece.s;
      if ("ground" in j.to) {
        const { body, pf, q } = j.to.ground;
        const B = BODIES[body];
        const a = spin(B, t);
        const r = atWorld(B, t, pf);
        Object.assign(s, {
          t,
          mode: "landed",
          body,
          pf,
          qpf: q,
          gh: groundUnder(body, pf),
          r,
          v: surfaceVelocity(B, r),
          q: qmul(qFixedTurn(B, a), q),
        });
      } else if ("space" in j.to) {
        const p = j.to.space;
        Object.assign(s, {
          t,
          mode: "rails",
          body: p.body,
          ...propagate(p.r, p.v, t - p.t, BODIES[p.body].mu),
          q: p.q,
        });
        delete s.pf;
        delete s.qpf;
        delete s.gh;
      }
      if (rest) {
        const from = j.from === null ? v : live.idle.get(j.from)!.v;
        live.refit(from, rest);
        changed.push(from, live.loose(piece));
      } else {
        const from = live.idle.get(j.from!)!.v;
        live.refit(from, piece);
        changed.push(from);
      }
      markWatch.near.add(changed[changed.length - 1].id); // no news that it is close by
    }
    // What those left to themselves use and make from now on.
    for (const o of changed) {
      const i = live.idle.get(o.id);
      const was = o.state;
      if (i?.craft) {
        void idleRun({ craft: i.craft, save: was, settle: true }).then(
          (d) => {
            if (d.save) live.settled(o.id, was, d.save);
          },
          () => {
            /* as it was */
          },
        );
      }
    }
    const say = said(j, piece.name);
    if (changed.includes(v)) refit(v, say);
    else {
      showMsg(say);
      void look();
    }
    if (evaId && dest && snap.crew.out.length)
      taught([evaId], "weld", snap.body);
    ok = true;
    void saveFlight();
  });
  return ok;
}

/** What a part of the ship being flown holds, changed from its menu (a choice with `inFlight`). */
export const changeHeld = (i: number, choice: string, option: string) =>
  alone(async () => {
    const id = flown.parts[i]?.id;
    if (!live.active || !snap || theirsToChange()) return;
    await pauseWorld();
    const v = live.active;
    const now = flown.parts.findIndex((p) => p.id === id);
    const stay = (why: string) => {
      showMsg(why);
      setWarp(0);
    };
    if (
      now < 0 ||
      v.state.lost.includes(now) ||
      !attachedAt(craft, craft.parts[now].seg, v.state.stageIdx)
    )
      return stay("It is gone");
    if (v.state.mode === "flight")
      return stay("Wait until the ship is coasting or standing still");
    if (v.state.dock)
      return stay("It is docked with another agency's ship: undock that first");
    if (unsettled(v.state.parcels))
      return stay(
        "It has handed something over that isn't saved online yet: try again in a moment",
      );
    const { side, lost } = refill(flownSide(v), now, choice, option);
    live.refit(v, side);
    const out = Object.entries(lost).map(
      ([k, kg]) => `${fmtKg(kg)} of ${RESOURCES.get(k)?.name ?? fuelName(k)}`,
    );
    refit(
      v,
      `${partDef(side.craft.parts[now].part).name}${out.length ? `. Thrown out: ${out.join(", ")}` : ""}`,
    );
    void saveFlight();
  });

/** The ship being flown has other parts than a moment ago: everything else about the flight goes on as it was. */
export function refit(v: Vessel, say: string) {
  const c = live.craftOf(v)!;
  const s = v.state;
  partMenu.hide();
  closeTanks();
  stopDocking();
  setFlown(c);
  setFlownItems(stageItems(flown));
  setPhCache(null);
  setCraft(crewed(compile(c), s));
  rocket.dispose();
  endFloat();
  setRocket(new RocketView(craft));
  scene.add(rocket.group);
  for (const i of s.lost) rocket.tearOff(i);
  setWarpIdx(0);
  setSepEvents([]);
  setDropping([]);
  setTaken(null);
  setLastInput(null);
  setEvaSent(null);
  setPostsSent("");
  solid.reset(); // (told again what is near, which it waits for)
  send({ type: "setCraft", craft });
  send({ type: "reset", gen: setSimGen(simGen + 1), save: s, say });
  setLastMsgId(-1);
  // Until the sim has answered, it is drawn as it was left.
  setSnap({
    ...snap!,
    gen: simGen,
    t: s.t,
    r: s.r,
    v: s.v,
    q: s.q,
    stageIdx: s.stageIdx,
    prop: s.prop,
    mods: s.mods,
    switches: Object.fromEntries(s.lost.map((i) => [i, { lost: true }])),
    gimbal: undefined,
    flows: undefined,
    works: undefined,
    events: [],
    chutes: craft.chutes.map(() => 0),
    crew: { ...snap!.crew, aboard: s.crew?.aboard ?? [] },
  });
  setSnapAt(performance.now());
  void look();
}

/** What the right hand points along in a headset, scene axes. */
function rightHand(): THREE.Ray | null {
  const m = vr!.body("hang").hands[1];
  return (
    m &&
    new THREE.Ray(
      new THREE.Vector3().setFromMatrixPosition(m),
      new THREE.Vector3(0, 0, -1).transformDirection(m),
    )
  );
}
/** The welding tool, for the trigger of the hand that has it. */
export const weldTarget: Target = ({ ray }) => {
  const at = welder.aim;
  const hand = at && rightHand();
  // (Each hand asks: this is only the right one's.)
  if (!hand || hand.direction.dot(ray.direction) < 0.9999) return null;
  if (hand.origin.distanceTo(ray.origin) > 0.2) return null;
  return { far: at.distanceTo(ray.origin), press: () => welder.click() };
};
const alike = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();
/** A part of a ship by its number (read_parts) or name; no ship: the one flown. */
function partNamed(ship: string | undefined, part: string) {
  const own = ship === undefined || alike(ship, live.active?.name ?? "");
  const other = own
    ? undefined
    : [...live.idle.values()].find((i) => alike(i.v.name, ship!));
  const c = own ? craft : other?.craft;
  if (!c) throw new Error(`There is no ship "${ship}" here: see read_map`);
  const names = c.parts.map((p) => partDef(p.def).name);
  const found = /^\d+$/.test(part.trim())
    ? [Number(part)].filter((n) => c.parts[n])
    : names.flatMap((n, i) => (alike(n, part) ? [i] : []));
  if (found.length !== 1)
    throw new Error(
      `${found.length ? `There are ${found.length}: give a number, ${found.join(", ")}` : "No such part"}. Its parts: ${names.map((n, i) => `${i} ${n}`).join(", ")}`,
    );
  return {
    ship: own ? null : other!.v.id,
    part: found[0],
    name: names[found[0]],
  };
}
/** Waits for the tool, frame by frame. */
async function until(done: () => boolean) {
  // (an agent's call gives up after about 20 s)
  const end = performance.now() + 15_000;
  while (!done()) {
    if (performance.now() > end)
      throw new Error("Not done yet: see what the game said");
    await new Promise((r) => setTimeout(r, 100));
  }
}
const DEEDS = [
  "take",
  "weld",
  "set_down",
  "let_go",
  "pack",
  "put_back",
] as const;

/** The welding tool by name: what a player does by pointing and clicking, with the same reach, lift and rules. */
export const weldCommands: Command[] = [
  {
    name: "weld",
    rate: "alone",
    description:
      'The welding tool of the one outside, on the part you name instead of the one pointed at. take: cut a part (and what hangs on it) off and hold it. Then weld: onto the part you name; set_down: on the ground ahead; let_go: in space; pack: into their suit or a locker; put_back: where it was. A packed part is taken out with "Weld: …" in the inventory, then weld. The beam goes straight from them to the part and reaches 15 m: move_to brings them where nothing is in the way.',
    input: {
      do: { type: "string", enum: [...DEEDS], description: "What to do" },
      part: {
        type: "string",
        optional: true,
        description: "take, weld: its number (read_parts) or name",
      },
      ship: {
        type: "string",
        optional: true,
        description: "The ship that part is of, if not the one flown",
      },
      turn: {
        type: "number",
        optional: true,
        description: "Turn what is held first, in steps of 15°",
      },
      ahead: {
        type: "number",
        optional: true,
        min: 1,
        max: 14,
        description: "set_down: how far ahead, m (left out: 3)",
      },
    },
    run: async (a) => {
      const what = a.do as (typeof DEEDS)[number];
      const o = evaSnap();
      if (!o) throw new Error("Nobody is outside: see go_outside");
      if (o.mode === "tumble" || o.mode === "swim")
        throw new Error("Not while they tumble or swim");
      if (welder.told.working) throw new Error("The tool is still at it");
      if (what === "put_back") {
        if (!welder.holding) throw new Error("Nothing is held");
        welder.back();
        return welder.off();
      }
      if ((what === "take") === welder.holding)
        throw new Error(
          welder.holding
            ? "Something is held already: weld, set_down, pack or put_back first"
            : "Nothing is held: take first",
        );
      if (what === "pack") {
        welder.pack();
        if (!welder.told.working)
          throw new Error("It can't be packed: see what the game said");
        await until(() => !welder.told.working);
        if (welder.holding)
          throw new Error("Not packed: see what the game said");
        return welder.off();
      }
      const onPart = what === "take" || what === "weld";
      if (onPart && a.part === undefined)
        throw new Error(`"${what}" needs a part`);
      const goal = onPart
        ? partNamed(a.ship as string | undefined, a.part as string)
        : null;
      if (!welder.on) welder.toggle();
      if (a.turn) welder.turnBy(Math.round(a.turn as number));
      welder.aimAt(goal ?? { ahead: (a.ahead as number | undefined) ?? 3 });
      try {
        await until(() => welder.told.frames > 2);
        const { met, why, place } = welder.told;
        if (goal && (met?.ship !== goal.ship || met.part !== goal.part))
          throw new Error(
            met
              ? `Something else is in the way of ${goal.name}: move them round it (move_to)`
              : `The beam doesn't meet ${goal.name} from here: move them (move_to)`,
          );
        if (what === "take") {
          welder.click();
          await until(() => !welder.told.working);
          if (!welder.holding) {
            const no = welder.told.why;
            welder.off();
            throw new Error(no || "It didn't come loose");
          }
          return `Holding ${goal!.name}`;
        }
        if (
          place !==
          { weld: "weld", set_down: "ground", let_go: "space" }[what as "weld"]
        )
          throw new Error(why || "It can't go there");
        welder.put();
        await until(() => !welder.told.working);
        if (welder.holding) throw new Error("Not done: see what the game said");
        welder.off();
      } finally {
        welder.aimAt(null);
      }
    },
  },
];

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startWelding() {
  setWelder(
    new Welder(
      {
        rocket: () => rocket,
        craft: () => craft,
        flown: () => flown,
        snap: () => snap,
        fleet,
        idle: (id) => live.idle.get(id),
        craftOf: (i) => live.craftOf(i.v) ?? null,
        camera,
        run: weldJob,
        worn: () => !!vr?.on,
        hand: rightHand,
        packTo: (item) => packDest(item, evaId),
        say: showMsg,
        lift: () => {
          const who = evaId ? crewMember(evaId) : undefined;
          return who ? liftOf({ role: who.role, level: ableLevel(who.id) }) : 1;
        },
      },
      canvas,
    ),
  );
  welder.poseIdle = (i, t) => live.pose(i, t);
  useBeam(welder, scene);
  scene.add(welder.view.group);
}
