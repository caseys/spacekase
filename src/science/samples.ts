import { baseId } from "../vessel/versions";
import { DAY } from "../sim/bodies";
import type { Sample } from "../progress/jobs";
import type { ModuleStates } from "../modules/types";

/**
 * Samples as things: each is in a bottle or a scoop ("sample"), in a box ("samples") or in a lab ("lab"), and goes where that
 * part goes. What a lab does is worked out from how much time went by, so a lab nobody looks at gets as far.
 */
type Mods = Iterable<readonly [number, ModuleStates]>;
export const sameSample = (a: Sample, b: Sample) =>
  a.t === b.t && a.kind === b.kind && a.body === b.body;
const KINDS = ["air", "dust", "soil", "sea"];
const isSample = (m: any): m is Sample =>
  KINDS.includes(m?.kind) &&
  Array.isArray(m.dir) &&
  m.dir.length === 3 &&
  m.dir.every(Number.isFinite) &&
  Number.isFinite(m.t + m.h + m.body);
const plain = (m: Sample): Sample => ({
  kind: m.kind,
  body: m.body,
  dir: m.dir.map((q) => Math.round(q * 1e6) / 1e6) as Sample["dir"],
  h: m.h,
  t: m.t,
  ...(typeof m.region === "string" &&
    m.region && { region: m.region.slice(0, 40) }),
});
const listOf = (l: unknown): Sample[] =>
  Array.isArray(l) ? l.filter(isSample).map(plain) : [];

/** What one part holds, worked on or not. */
export function samplesOfPart(s: ModuleStates | undefined): Sample[] {
  const b = s?.sample;
  return [
    ...(b?.full && isSample(b) ? [plain(b)] : []),
    ...listOf(s?.samples?.list),
    ...listOf(s?.lab?.list?.map((x: any) => x?.m)),
    ...listOf(s?.lab?.done),
  ];
}
/** Takes up to n samples out of the ship's bottles, scoops and (boxes) its boxes. Changes the states. */
export function takeSamples(mods: Mods, n: number, boxes: boolean): Sample[] {
  const out: Sample[] = [];
  for (const [, s] of mods) {
    if (out.length >= n) break;
    const b = s.sample;
    if (b?.full && isSample(b)) {
      out.push(plain(b));
      Object.assign(b, { full: false, kind: "", note: "" });
    }
    const l = s.samples?.list;
    if (boxes && Array.isArray(l))
      out.push(...listOf(l.splice(0, Math.max(0, n - out.length))));
  }
  return out;
}

export interface LabState {
  on: boolean;
  /** What it works on, and how many days are left of each at full speed. */
  list: { m: Sample; left: number }[];
  /** What it is done with: the newest few. */
  done: Sample[];
  /** How fast it goes, 1 at full speed, as of `since`, s. */
  speed: number;
  since: number;
}
/** How many of the last it keeps. */
const KEPT = 12;
/** Works on from `since` to t at the speed it had, taking in more samples as there is room. Returns what came out. */
export function labOn(
  s: LabState,
  d: { room: number; days: number },
  t: number,
  more: (n: number) => Sample[],
): Sample[] {
  mended(s, d.days);
  const out: Sample[] = [];
  const fill = () => {
    const room = d.room - s.list.length;
    if (s.speed > 0 && room > 0)
      for (const m of more(room)) s.list.push({ m, left: d.days });
  };
  if (s.since < 0 || t < s.since) s.since = t;
  let days = ((t - s.since) / DAY) * s.speed;
  s.since = t;
  fill();
  while (s.list.length && days > 0) {
    const next = Math.min(days, ...s.list.map((x) => x.left));
    days -= next;
    for (const x of s.list) x.left -= next;
    const ready = s.list.filter((x) => x.left <= 1e-9).map((x) => x.m);
    if (!ready.length) break;
    s.list = s.list.filter((x) => x.left > 1e-9);
    out.push(...ready);
    fill();
  }
  if (out.length) s.done = [...s.done, ...out].slice(-KEPT);
  return out;
}
/** How fast a lab works, 1 at full speed; 0 without a scientist. Without an airlock half as fast, and the same without a cupola: nobody is inspired. */
const labSpeed = (o: {
  scientists: number;
  skill: number;
  airlock: boolean;
  cupola: boolean;
}) =>
  o.scientists > 0
    ? (1 + 0.1 * o.skill) * (o.airlock ? 1 : 0.5) * (o.cupola ? 1 : 0.5)
    : 0;
/** The same, by what is aboard: ids of the parts that work. */
export const labSpeedOf = (
  fitted: readonly string[],
  scientists: number,
  skill: number,
) => {
  const has = (what: string) =>
    fitted.some(
      (id) =>
        baseId(id).split(".").slice(1).join(".").includes(what) ||
        baseId(id).startsWith(`${what}.`),
    );
  return labSpeed({
    scientists,
    skill,
    airlock: has("airlock"),
    cupola: has("cupola"),
  });
};
/** What a lab is done with. */
export const doneIn = (s: ModuleStates | undefined) => listOf(s?.lab?.done);
/** Saved or sent here by somebody else, so it may be anything. */
function mended(s: LabState, days: number) {
  s.list = (Array.isArray(s.list) ? s.list : []).flatMap((x) =>
    isSample(x?.m)
      ? [{ m: plain(x.m), left: Number.isFinite(x.left) ? x.left : days }]
      : [],
  );
  s.done = listOf(s.done);
  if (!(s.speed >= 0)) s.speed = 0;
  if (!Number.isFinite(s.since)) s.since = -1;
}

/** Somebody on foot brings one: into a box, or straight into a lab. */
export function stow(
  mods: Mods,
  madeOf: (part: number) => Record<string, any>,
  m: Sample,
): boolean {
  const all = [...mods];
  for (const what of ["samples", "lab"])
    for (const [i, s] of all) {
      const d = madeOf(i)[what];
      const l = s[what]?.list;
      if (!d || !Array.isArray(l) || l.length >= d.room) continue;
      l.push(what === "lab" ? { m, left: d.days } : m);
      return true;
    }
  return false;
}
export const scientistsOf = (
  aboard: readonly { role: string; part: number }[],
  there: (part: number) => boolean,
) => aboard.filter((c) => c.role === "scientist" && there(c.part)).length;
