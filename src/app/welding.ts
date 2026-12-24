/** The welding tool (world/welder.ts), as the page has it. */
import {
  setSepEvents,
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
  engineCfg,
  setWarpIdx,
  setTaken,
  setLastInput,
  setSimGen,
  simGen,
  setSnap,
  setSnapAt,
  idleRun,
  markWatch,
  setWelder,
} from "./ctx";
import { send, showMsg, setLastMsgId, saveFlight } from "./simLink";
import { online } from "./online";
import { crewMember, ableLevel } from "../crew/roster";
import { compile } from "../vessel/craft";
import { stageItems } from "../vessel/staging";
import { RocketView } from "../render/rocket";
import { BODIES, spin, surfaceVelocity } from "../sim/bodies";
import { endFloat } from "./afloat";
import { qmul } from "../sim/vec";
import { setWarp } from "./viewState";
import { closeTanks, holdEngineMode } from "./partMenus";
import { stopDocking, flownSide } from "./docking";
import { setEvaSent } from "./evaControls";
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
import { weld } from "../vessel/weld";
import { groundUnder } from "../terrain/height";
import { propagate } from "../sim/kepler";
import { taught } from "./jobs";
import { look, alone, pauseWorld } from "./openWorld";
import { worldTime } from "./worldNow";

async function weldJob(j: Job): Promise<boolean> {
  let ok = false;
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
      const to = dest.ship === j.from ? rest : await side(dest.ship);
      if (!to) return stay("It is gone");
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
  engineCfg.clear();
  const limit = new Map(s.engLimit);
  for (const i of new Set([...s.engOff, ...limit.keys()])) {
    engineCfg.set(i, { on: !s.engOff.includes(i), limit: limit.get(i) ?? 1 });
  }
  for (const [i, k] of s.engMode ?? []) holdEngineMode(i, k);
  setWarpIdx(0);
  setSepEvents([]);
  setTaken(null);
  setLastInput("");
  setEvaSent("");
  setPostsSent("");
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
