import type { FromFrame, ToFrame } from "./wire";
import { surface } from "../gate/surface";
import { wallParts } from "./ctx";
import { layer } from "./worker";

/**
 * The walled page (wall.html), opened by the game in `<iframe sandbox="allow-scripts">` and sent with a rule by header
 * that lets it fetch nothing (plan 4.1). It starts the mod's worker from a blob (the thin layer, then the mod's code as
 * text) and carries messages between the game page and the worker, both ways. It keeps nothing of its own.
 */
let worker: Worker | undefined;
const up = (m: FromFrame) => parent.postMessage(m, "*");

window.addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data as ToFrame;
  if (m.type === "load") {
    if (worker) return;
    const head = `(${layer.toString()})(${JSON.stringify({ id: m.id, can: m.can })});\n${wallParts(surface)}`;
    worker = new Worker(URL.createObjectURL(new Blob([head + m.code])));
    worker.onmessage = (w) => up(w.data as FromFrame);
    worker.onerror = (w) => {
      w.preventDefault();
      up({ type: "fail", why: w.message || "The mod's code failed to start" });
    };
  } else worker?.postMessage(m);
});
up({ type: "ready" });
