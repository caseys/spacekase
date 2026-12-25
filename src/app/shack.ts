import { HALF } from "../sim/evaPose";
import { isRunway, type Built } from "../terrain/base";
import { atRadio, roomFor } from "../terrain/shack";
import type { Vector3 } from "three/webgpu";
import { atBody } from "../sim/axis";
import { BODIES, bodyPos } from "../sim/bodies";
import { story, type Sight } from "./story";
import { add, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { siteById, type Placed } from "../terrain/sites";
import { craft, live, snap } from "./ctx";
import { theFrame } from "./framePose";
import { post } from "./simLink";
import type { EvaSnap } from "../sim/protocol";
import type { Online } from "./online";
import type { CrewAction } from "../plugins/api";

/** A runway's radio shack, for whoever stands at it: its door, and its radio, which calls other agencies. */
export function radioShack(h: {
  sites(): { id: string; built?: Built[] }[];
  own(): { id: string }[];
  buildAt(id: string, list: Built[]): void;
  eva(): EvaSnap | null;
  online(): Online | null | undefined;
  say(text: string): void;
}) {
  /** At the radio in a shack of one's own base: others can be called from here as from a communications center. */
  const reached = () => {
    const k = h.eva()?.shack;
    return !!k?.radio && h.own().some((s) => s.id === k.site);
  };
  let last: EvaSnap["shack"] = null;
  const out = {
    /** The camera is in one: its walls are between it and the sun. */
    inside: false,
    atRadio: reached,
    /** Its door opens or shuts as a building's do, and stays so. */
    door: (o: EvaSnap) => {
      const k = o.shack;
      const site = k && h.sites().find((x) => x.id === k.site);
      if (!k || !site) return h.say("It's another agency's shack");
      h.buildAt(
        site.id,
        (site.built ?? []).map((b) => {
          if (b.id !== k.id) return b;
          const { open: _, ...shut } = b;
          return k.open ? shut : { ...b, open: true as const };
        }),
      );
    },
    radio: () => {
      const on = h.online();
      if (!on?.playing())
        return h.say("Only static: nobody else is in this world");
      if (!reached()) return h.say("It's another agency's radio");
      on.agencyList();
    },
  };
  return Object.assign(out, {
    /** Whoever is on foot in a shack is seen from inside it. r: where they are; cam: the camera, from there. */
    indoors(o: EvaSnap, t: number, r: Vec3, cam: Vector3) {
      out.inside = false;
      if (o.shack) last = o.shack;
      const s = last && siteById(last.site);
      const b = s?.built?.find((x) => x.id === last!.id);
      if (!s || !b || !isRunway(b)) return;
      const fixed = (p: Vec3) => atBody(BODIES[s.body], t, add(r, p));
      const k = roomFor(s, b, fixed([0, 0, 0]), fixed(cam.toArray()));
      out.inside = k < 1;
      cam.multiplyScalar(k);
    },
    /** The first time: whoever is aboard the ship by the runway stands at the radio instead, with the door open. Answers who (null: no shack there). */
    async begin(site: () => Placed): Promise<string | null> {
      const from = live.active?.id;
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const who = snap?.crew.aboard[0]?.id;
        const s = site();
        if (!who || snap?.mode !== "landed" || live.active?.id === from)
          continue;
        const strip = (s.built ?? []).find((b) => isRunway(b));
        if (!strip) return null;
        h.buildAt(
          s.id,
          s.built!.map((b) => (b === strip ? { ...b, open: true } : b)),
        );
        post({ type: "stand", id: who, ...atRadio(s, strip, HALF) });
        return who;
      }
      return null;
    },
    /** What whoever is being controlled can do there: the radio, else the door. */
    buttons(o: EvaSnap | null): CrewAction[] {
      const k = o?.shack;
      if (!o || !k) return [];
      const next = story?.home.on() ? story.home.choices() : [];
      const here = (at: "radio" | "door" | "bench", key: string) =>
        next
          .filter((c) => c.at === at)
          .slice(0, 1)
          .map(({ label, act }) => ({ key, label, act }));
      if (k.bench) return here("bench", "G");
      if (k.radio)
        return [
          { key: "O", label: "Radio", act: out.radio },
          ...here("radio", "G"),
        ];
      return k.door
        ? [
            {
              key: "O",
              label: k.open ? "Shut door" : "Open door",
              act: () => out.door(o),
            },
            ...here("door", "G"),
          ]
        : [];
    },
  });
}

/** The way back to one's ship, or what is left of it, for whoever is away from it: its name over it, where it is drawn. */
export function shipFrom(o: EvaSnap | null | undefined, t: number): Sight[] {
  if (!o || snap?.body !== o.body) return [];
  const { r } = theFrame;
  const far = len(sub(r, o.r));
  if (far < 12 || far > 20_000) return [];
  return [
    {
      id: "ownship",
      name: live.active?.name ?? craft.name,
      at: add(bodyPos(BODIES[o.body], t), add(r, scale(norm(r), 2))),
      far,
      body: o.body,
      ship: true,
    },
  ];
}
