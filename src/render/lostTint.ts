/** The lights of the ship one rides in while nothing is heard of it: blue (red is the alarm's). app/lostLine.ts. */
import * as THREE from "three/webgpu";
import { mix, uniform, vec3 } from "three/tsl";
import { bleached } from "./airlockAlarm";

export const LOST_BLUE = 0x2f6bff;
/** 0: all is well. 1: blue. */
export const lost = uniform(0);
export const lostTint = (color: THREE.Node<"vec3">) =>
  mix(color, bleached(color).mul(vec3(0.15, 0.4, 1.1)), lost);
