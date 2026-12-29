/** The VR booth at the pad, and the little sounds of VR itself. In open air, each from its own place. */
import { audio, whileCalled, type Point, type Source } from "./engine";
import { note } from "./cockpit";

export type BoothSound = "button" | "lid_open" | "lid_shut" | "chair";

/** The launch button, its lid going up and coming down, and the chair moving. */
export function boothSound(kind: BoothSound, at?: Point) {
  audio.play(`booth_${kind}`, {
    bus: "effects",
    route: "ext",
    at,
    jitter: 0.03,
  });
}

/** 'message' and 'question': a board has appeared. 'travel': between the booth and the cockpit. */
export function vrSound(kind: "message" | "question" | "travel", at?: Point) {
  if (kind === "travel") {
    audio.play("vr_whoosh", { bus: "ui", route: "hull", at });
    return;
  }
  const strike = () => {
    if (kind === "message") note(1320, 0, 0.5, 0.045);
    else {
      note(740, 0, 0.3, 0.06);
      note(988, 0.14, 0.45, 0.06);
    }
  };
  if (at) audio.from(at, strike);
  else strike();
}

let hum: {
  place: Source;
  out: GainNode;
  all: OscillatorNode[];
} | null = null;
const humming = whileCalled(() => {
  for (const o of hum?.all ?? []) o.stop();
  hum?.place.stop();
  hum = null;
});
/** The console's electrical hum. Call every frame while the console is there; it dies away when the calls stop. */
export function boothHum(at: Point) {
  if (!audio.ready) return;
  const ctx = audio.ctx!;
  const t = ctx.currentTime;
  if (!hum) {
    const out = ctx.createGain();
    const place = audio.source(at, "thing", "ambience");
    const all: OscillatorNode[] = [];
    out.gain.value = 0;
    for (const [hz, level] of [
      [100, 1],
      [200, 0.45],
      [301, 0.2],
    ] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = hz;
      g.gain.value = level;
      o.connect(g).connect(out);
      o.start();
      all.push(o);
    }
    out.connect(place.input);
    hum = { place, out, all };
  }
  humming();
  hum.place.move(at);
  const g = hum.out.gain;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(0.02, t, 0.3);
  g.setTargetAtTime(0, t + 0.3, 0.1); // unless it is called again
}
