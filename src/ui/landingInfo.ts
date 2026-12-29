import type { Landing } from "../sim/landing";

const n = (x: number) => Math.round(x).toLocaleString("en-US");

/** What the "i" beside a landing or an impact opens: the numbers it was judged by. stage: how many the ship has fired. */
export function landingAbout(
  { kind, lacks, noseUp, stage: at, margins: m }: Landing,
  stage: number,
): string[] {
  const out: string[] = [];
  if (at > stage) out.push("It has to drop the stages below first.");
  if (m.fuel)
    out.push(
      `Braking and setting down: needs ${n(m.fuel.need)} m/s, has ${n(m.fuel.left)}.`,
    );
  if (m.chute !== null)
    out.push(
      `Parachutes: hold from ${n(Math.round(m.chute / 100) * 100)} m above the ground.`,
    );
  if (m.heat)
    out.push(
      `Heat: ${n(Math.round(m.heat.peak / 10) * 10)} K of ${n(m.heat.limit)} K.`,
    );
  out.push(
    `Touchdown: ${Math.ceil(m.touchdown.speed) || "under 1"} m/s, safe to ${m.touchdown.safe}.${m.touchdown.cost ? ` That ${m.touchdown.cost}.` : ""}`,
  );
  if (m.slope && m.slope.most < 90)
    out.push(
      `Ground: ${n(m.slope.deg)}° steep, it stands on ${n(m.slope.most)}°.`,
    );
  if (m.power && Number.isFinite(m.power.left)) {
    out.push(
      `Battery: lasts ${m.power.left.toFixed(1)} h, needed for ${m.power.need.toFixed(1)} h.`,
    );
  }
  if (noseUp)
    out.push(
      "It is late: full thrust now, with the nose held above retrograde until it stops falling.",
    );
  else if (m.fuel && kind !== "impact")
    out.push("This takes full thrust against your speed, begun in time.");
  if (lacks === "legs") out.push("Without legs it may fall over.");
  if (m.heat) out.push("Through the air it goes tail first.");
  out.push("It is an estimate, from the ship as it is now.");
  return out;
}
