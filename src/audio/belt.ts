/** The seat belt's buckle and strap, made here: a click and a zip. */
import { audio } from "./engine";

let noise: AudioBuffer | undefined;
/** Noise through a band at hz, shaped by `shape` (gain over the time t from 0 to 1), for long s. */
function burst(
  hz: number,
  q: number,
  long: number,
  shape: (t: number) => number,
) {
  if (!audio.ready) return;
  const ctx = audio.ctx!;
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = hz;
  band.Q.value = q;
  const g = ctx.createGain();
  const n = 48;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) curve[i] = shape(i / (n - 1));
  g.gain.setValueCurveAtTime(curve, t, long);
  const to = audio.dest("effects", "hull");
  src.connect(band).connect(g).connect(to);
  src.start(t, Math.random() * 0.5);
  src.stop(t + long + 0.02);
  src.onended = () => {
    g.disconnect();
    if (to instanceof PannerNode) to.disconnect();
  };
}

/** The buckle: two quick snaps of metal. */
export function beltClick() {
  burst(3200, 6, 0.09, (t) =>
    t < 0.1
      ? 0.5 * (1 - t / 0.1)
      : t > 0.55 && t < 0.7
        ? 0.35 * (1 - (t - 0.55) / 0.15)
        : 0,
  );
}

/** The strap pulled through its slot: a rasp that beats fast, louder at first. */
export function beltZip() {
  burst(
    1700,
    2,
    0.32,
    (t) => 0.22 * (1 - t) * (0.5 + 0.5 * Math.sin(t * 2 * Math.PI * 24)),
  );
}
