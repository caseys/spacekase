/** Money shots: the switch, and the director and the moments together (director.ts, moments.ts). */
import { spaceDirector } from "./space";
import * as THREE from "three/webgpu";
import { addSettings, onOff } from "../../ui/quickSettings";
import { Director, type Host } from "./director";
import { Moments, type AskedShot } from "./moments";
import { playSequence, sequenceDirector, spotsOf } from "./sequence";
import type { CrewView } from "../../render/crewView";

const KEY = "spacerace.moneyShots";
let on = localStorage.getItem(KEY) !== "0";
addSettings(() => [
  onOff(
    "moneyShots",
    "Game",
    "Money shots",
    () => on,
    (v) => {
      on = v;
      localStorage.setItem(KEY, v ? "1" : "0");
    },
  ),
]);

export function moneyShots(host: Omit<Host, "on"> & { crew: CrewView }) {
  const director = new Director({ ...host, on: () => on });
  sequenceDirector(director);
  spaceDirector(director);
  const moments = new Moments(director, {
    footing: (id) => host.crew.footing(id),
    height: host.height,
    vr: host.vr,
    inside: host.inside,
    toggleInside: host.toggleInside,
  });
  // (to look at while trying it)
  if (import.meta.env.DEV)
    Object.assign(window, {
      shots: {
        director,
        moments,
        playSequence,
        spotsOf,
        scene: (name: string) => moments.scene(name),
      },
    });
  return {
    director,
    /** Once the game has its view for the frame. */
    frame(dt: number) {
      moments.frame();
      director.frame(dt);
    },
    /** The port magnets have caught: joint and the port's axis, scene axes. */
    caught: (joint: THREE.Vector3, axis: THREE.Vector3) =>
      moments.caught(joint, axis),
    ask: (shot: AskedShot, by: string) => moments.ask(shot, by),
  };
}
