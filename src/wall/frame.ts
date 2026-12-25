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
    // The mod's code comes after the head, so its lines are counted from there; the last line says it ran to its end.
    const before = head.split("\n").length - 1;
    const lineOf = (stack?: string) => {
      for (const [, n] of (stack ?? "").matchAll(/:(\d+):\d+/g))
        if (Number(n) > before) return Number(n) - before;
      return undefined;
    };
    let ran = false;
    worker = new Worker(
      URL.createObjectURL(
        new Blob([head + m.code + '\n;self.postMessage({ type: "ran" });']),
      ),
    );
    worker.onmessage = (w) => {
      const x = w.data;
      if (x?.type === "ran") ran = true;
      else if (x?.type === "fail")
        up({
          type: "fail",
          why: String(x.why),
          doing: x.doing,
          line: lineOf(x.stack),
        });
      else up(x as FromFrame);
    };
    worker.onerror = (w) => {
      w.preventDefault();
      up({
        type: "fail",
        why: w.message || "The mod's code failed to start",
        line: w.lineno > before ? w.lineno - before : undefined,
        doing: ran ? "a timer" : "starting",
        never: !ran,
      });
    };
  } else worker?.postMessage(m);
});
up({ type: "ready" });
