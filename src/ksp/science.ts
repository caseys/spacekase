import { val, type Node } from "./cfg.ts";

/**
 * KSP's experiments by what they measure. Their points are left out: here an instrument shows what there is, and that goes into the
 * notebook (src/modules/instrument.ts). `counter` and `scoop` are modules of their own. null: nothing here to do it with yet.
 */
const BY: [RegExp, string | null][] = [
  [/crewReport|evaReport|evaScience|ROCScience/i, null],
  [/scope|telescope|imag|camera|recon|laser|photo/i, null],
  [/weather/i, "temperature,pressure"],
  [/temp|thermo|^TEMP$/i, "temperature"],
  [/baro|pres(s|$)/i, "pressure"],
  [/grav/i, "gravity"],
  [/seism|^ACC$/i, "quakes"],
  [/atmos|spectro|airAnaly/i, "air"],
  [/mag(net|scan|boom)|rpws/i, "field"],
  [/goo/i, "goo"],
  [/material|mobileMaterialsLab|exposure/i, "materials"],
  [
    /geiger|radiation|(?<![ts])ion|cosmic|particle|proton|solarWind|neutron/i,
    "counter",
  ],
  [/drill|soil|surfaceSample|core/i, "scoop"],
];
const IS =
  /^(ModuleScienceExperiment|ModuleEnviroSensor|ModuleGroundExperiment|DM\w*Science\w*|DM\w*Experiment\w*)$/;
export const isScience = (m: Node) =>
  IS.test(val(m, "name") ?? "") || !!val(m, "experimentID");

/** The modules a part gets for its experiments, and what it can't do here. door: opening it is what switches it on. */
export function scienceOf(
  modules: Node[],
  watts: (m: Node) => number,
  door: boolean,
) {
  const reads = new Set<string>();
  const out: Record<string, Record<string, unknown>> = {};
  const notes: string[] = [];
  const lost: string[] = [];
  let power = 0;
  for (const m of modules.filter(isScience)) {
    const id =
      val(m, "experimentID") ??
      val(m, "experimentId") ??
      val(m, "sensorType") ??
      "";
    const to = BY.find(([r]) => r.test(id));
    if (!to && !id) continue;
    if (!to || (to[1] === null && !/Report|evaScience|ROC/i.test(id)))
      lost.push(val(m, "name") ?? "");
    if (!to) notes.push(`Its experiment "${id}" has no match here`);
    else if (to[1] === null) {
      if (/scope|imag|camera|recon|laser|photo/i.test(id))
        notes.push(
          "It is only for show: telescopes and cameras do nothing yet",
        );
      else if (/ROC/i.test(id))
        notes.push("It looks at rocks that aren't on our worlds");
    } else if (to[1] === "counter") out.counter = { label: "Counter" };
    else if (to[1] === "scoop") out.sample = { label: "Scoop", take: "ground" };
    else {
      for (const k of to[1].split(",")) reads.add(k);
      power = Math.max(power, watts(m));
    }
  }
  if (reads.size)
    out.instrument = {
      label: "Measure",
      reads: [...reads].join(","),
      // A jar or a tray needs none.
      watts: [...reads].every((k) => k === "goo" || k === "materials")
        ? 0
        : Math.max(2, Math.min(100, Math.round(power))),
      ...(door ? { door: true } : {}),
    };
  // One of its experiments that works is enough: the rest are more of the same.
  return { modules: out, notes, lost: Object.keys(out).length ? [] : lost };
}
