/**
 * applying.ts: settings that can't be taken up as they are changed, and the way to take them up. Nearly all can; the few that
 * need the page loaded again, or VR entered again, are said with mayNeed by whoever has them. There is one Apply for all of
 * them, in the row under the settings (panelRow), on the page and in a headset.
 *
 * Loaded again, the page says so from its first picture (public/applying.js, #applying in index.html) and goes back to where
 * the player was, with the settings open: no title. Only VR takes a press, the one that browsers ask for.
 *
 * What takes long to build but needs neither waits for Apply too ("here"): it is done in place. Apply does only the biggest
 * of what is needed, as the bigger takes up the rest.
 */
import type { VrView } from "../render/vr";
import type { MenuEntry } from "../ui/hud";
import type { Setting } from "../ui/quickSettings";
import { ask, asked } from "../ui/worlds";
import { dropKept } from "../offline/keep";
import { diedSafe, vrFaults, vrStep, vrTellKept } from "../render/vrLog";
import { cover as shared, slow as whenSlow, wentOn } from "../waiting";

type Need = "here" | "vr" | "reload";
const asks: {
  f: () => Need | false;
  back: () => void;
  here?: () => void;
}[] = [];
/**
 * f: what is needed for a setting to be as it was chosen, false when nothing is. back: puts the choice back to what is
 * running, so that f says false. here: does it, where that is "here".
 */
export const mayNeed = (
  f: () => Need | false,
  back: () => void,
  here?: () => void,
) => void asks.push({ f, back, here });
export function needed(): Need | null {
  const all = asks.map((a) => a.f());
  return (
    (["reload", "vr", "here"] as const).find((n) => all.includes(n)) ?? null
  );
}

const KEY = "spacerace.applying";
interface Kept {
  /** They were in the headset. */
  vr: boolean;
  /** The settings' tab. "": no settings were open (a new version of the game, or failed). */
  tab: string;
  full: boolean;
  /** Loaded because what drew VR failed (drawAnew). */
  failed?: boolean;
}
/** This page was loaded to take up settings: where they were chosen. */
export const applied = ((): Kept | null => {
  try {
    const kept = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return kept ? (JSON.parse(kept) as Kept) : null;
  } catch {
    return null;
  }
})();

interface Hooks {
  vr: VrView | null;
  /** Into the headset, also before the game draws. */
  enter(): Promise<void>;
  /** take: where the browser carried the headset over from the page before (title/front.ts, whenGranted). */
  granted(take: () => void): void;
  /** The world is saved anywhere. */
  kept(): boolean;
  /** Something is under way: nothing can be saved till it is done. */
  busy(): boolean;
  /** The flight and the world. True: they are saved. */
  save(): Promise<boolean>;
  /** This page again, or another of the game's; the craft in work is still there. */
  reload(to?: string): void;
  /** The game has its own loading view up. */
  loading(): boolean;
  /** Opens them there. */
  settings(tab: string): void;
  fullscreen: () => void;
}
let host: Hooks | null = null;
/** What loading again costs, beside Apply. */
export const losesWorld = () =>
  needed() === "reload" && host && !host.kept()
    ? "This world isn't kept: it starts over."
    : "";
/** The tab a headset's menu opens on, once. */
let vrTab = applied?.vr ? applied.tab : null;
export function takeVrTab() {
  const tab = vrTab;
  vrTab = null;
  return tab;
}

/** The page over everything while it is done (waiting.ts): on, it says what is done. */
const cover = {
  ...shared,
  show(on: boolean) {
    shared.show(on);
    if (on) shared.say("Applying settings", true);
  },
  /** The way back into the headset, and the way to stay out of it. */
  offerVr(tab: string) {
    shared.offer([
      ["Back into VR", () => void enter()],
      [
        "Stay on this page",
        () => {
          cover.show(false);
          host!.vr?.stays();
          vrTab = null;
          if (arrived && tab) host!.settings(tab);
        },
      ],
    ]);
  },
};
async function enter() {
  await host!.enter();
  if (host!.vr?.on) cover.show(false);
}
/** The game is there, not only its page. */
let arrived = !applied;

/** Called once by main.ts, as soon as a headset can be gone into. */
export function wireApplying(hooks: Hooks) {
  host = hooks;
  if (applied && !applied.tab && !applied.failed) cover.say("Updating", true);
  if (applied?.failed) {
    vrStep("back after VR drawing failed", "", true);
    vrTellKept();
  }
  if (diedSafe && hooks.vr) return offerBack(vrFaults());
  if (!applied?.vr || !hooks.vr) return;
  cover.offerVr(applied.tab);
  // (Some headsets carry VR over from one page to the next: then back in with no press, and the offer stays if that fails.)
  hooks.granted(() => void enter());
}
/** The game is where it was: the settings are opened there. */
export function backFromApplying() {
  if (!applied || arrived || !host) return;
  arrived = true;
  if (applied.tab) host.settings(applied.tab);
  if (spent) return;
  if (applied.vr && host.vr && !host.vr.on)
    return cover.say(
      applied.tab || applied.failed ? "Settings applied" : "Updated",
      false,
    );
  void once(() => !host!.loading()).then(() => cover.show(false));
  // (A browser lets a page go full screen only in a press.)
  if (applied.full) addEventListener("click", host.fullscreen, { once: true });
}

async function once(is: () => boolean) {
  while (!is()) await new Promise((ok) => setTimeout(ok, 100));
}

let going = false;
/** Every choice that waits goes back to what is running: the menu is shut without Apply. Not while Apply is at work. */
export function cancel() {
  if (!going) for (const a of asks) if (a.f()) a.back();
}
/** The question savedFirst has up. */
let question: typeof asked = null;
/** tab: the one they are on. */
async function apply(tab: string) {
  const need = needed();
  if (!need || going || !host) return;
  if (need === "here") {
    for (const a of asks) if (a.f() === "here") a.here?.();
    return;
  }
  const { vr } = host;
  const worn = !!vr?.busy;
  cover.show(true);
  if (need === "vr") {
    vrTab = tab;
    cover.say("Settings applied", false);
    cover.offerVr(tab);
    return vr!.leave("settings");
  }
  going = true;
  if (vr) vr.holds = "Saving";
  if (!(await savedFirst(saveAll, "Reload anyway"))) {
    if (vr) vr.holds = null;
    return void (going = false);
  }
  cover.show(true);
  comeBack({ vr: worn, tab, full: !!document.fullscreenElement });
  host.reload();
}
/**
 * The page again as it is on the server now (updating.ts), back where they were, as Apply goes. by (performance.now(), ms):
 * it goes then, saved or not, and a question still open about leaving is closed; without it, saving that fails or takes
 * long lets them stay.
 */
export async function update(by?: number) {
  if (going && by === undefined) return;
  // (Apply or Reload is under way, and may be waiting for an answer: it is taken as staying, and this goes instead.)
  while (going) {
    question?.pick(-1);
    await new Promise((ok) => setTimeout(ok, 100));
  }
  if (!host) {
    await dropKept();
    return location.reload();
  }
  going = true;
  const { vr } = host;
  const worn = !!vr?.busy;
  const kept = host.kept();
  if (vr) vr.holds = "Saving";
  const saved =
    !kept ||
    (by === undefined
      ? await savedFirst(saveAll, "Update anyway")
      : await savedBy(by));
  if (!saved) {
    if (vr) vr.holds = null;
    return void (going = false);
  }
  cover.show(true);
  cover.say("Updating", true);
  // (a world that isn't kept starts over anyway)
  if (kept) comeBack({ vr: worn, tab: "", full: !!document.fullscreenElement });
  await dropKept();
  host.reload();
}
/**
 * What draws VR failed (render/vrBackend.ts, which has chosen what is next down for the next page): that page, back where they were
 * and into VR. Nothing is asked. The session isn't ended here, so that a browser which can carries it over.
 */
export async function drawAnew() {
  // (Apply or Reload may be waiting for an answer: it is taken as staying.)
  while (going) {
    question?.pick(-1);
    await new Promise((ok) => setTimeout(ok, 100));
  }
  if (!host) return location.reload();
  going = true;
  const { vr } = host;
  if (vr) vr.holds = "Saving";
  vrStep("saving before the reload", "", true);
  if (host.kept()) await savedBy(performance.now());
  cover.show(true);
  comeBack({
    vr: true,
    tab: "",
    full: !!document.fullscreenElement,
    failed: true,
  });
  vrStep("reloading", "", true);
  host.reload();
}
/** The errors of every step are up, with nothing left to try: they stay up. */
let spent = false;
/**
 * The headset can't be gone into again without a press: the way back in, and the way to stay out. errors: there is no
 * step left, and these are what each failed with.
 */
export function offerBack(errors?: string[]) {
  spent = !!errors;
  cover.show(true);
  cover.say(errors ? "VR did not start" : "Settings applied", false);
  if (errors) cover.list(errors);
  cover.offerVr("");
}
/** ms after the time that was given, that saving still has. */
const GRACE = 20_000;
/** Tries to save till it is done or the time is up, and says so. True either way: they go. */
async function savedBy(by: number) {
  const end = Math.max(by, performance.now()) + GRACE;
  const late = () => performance.now() > end;
  const say = (text: string) => {
    cover.say(text, true);
    if (host!.vr) host!.vr.holds = text;
  };
  cover.show(true);
  while (!late()) {
    say(host!.busy() ? "Waiting to save" : "Saving");
    const left = new Promise<false>((ok) =>
      setTimeout(() => ok(false), end - performance.now()),
    );
    const done = await Promise.race([
      saveAll(late).catch((e: unknown) => {
        console.error("Not saved", e);
        return false;
      }),
      left,
    ]);
    if (done) return true;
    if (late()) break;
    say("Couldn't save: trying again");
    await new Promise((ok) => setTimeout(ok, 3000));
  }
  console.warn("Updated without saving");
  return true;
}
/** Everything, once nothing else is under way. gaveUp: they would rather not go any more. */
async function saveAll(gaveUp: () => boolean) {
  await once(() => !host!.busy() || gaveUp());
  return !gaveUp() && (await host!.save());
}
/** For another page: saved, then `then` as the last thing. False: they stay. */
export async function leaveFirst(then: () => void) {
  if (!(await savedFirst(saveAll, "Leave anyway"))) return false;
  try {
    then();
  } catch (e) {
    cover.show(false); // (it isn't left after all)
    throw e;
  }
  return true;
}
/** The world is left, and this page goes on (logging in or out, a membership, a visit): saved first, or they choose. False: they stay. */
export async function leftFirst(save: () => Promise<boolean>) {
  const go = await savedFirst(save, "Leave anyway");
  cover.show(false); // (what comes next may ask something of its own)
  return go;
}
/**
 * Before the page is left: save says whether everything is saved. If it isn't, or takes long, they choose. True: go now;
 * false: they took the other way, `back`. (An ordinary question, which a headset shows as a board that can be pressed.)
 */
export async function savedFirst(
  save: (gaveUp: () => boolean) => Promise<boolean>,
  go: string,
  back = "Back to the game",
): Promise<boolean> {
  let gaveUp = false;
  const saving = save(() => gaveUp).catch((e: unknown) => {
    console.error("Not saved", e);
    return false;
  });
  cover.show(true);
  cover.say("Saving", true);
  const late = new Promise<null>((ok) => whenSlow(saving, () => ok(null)));
  let is = await Promise.race([saving, late]);
  while (!is) {
    const slow = is === null;
    cover.show(false);
    const choice = ask(
      slow ? "Still saving" : "Couldn't save",
      "Go now, and what isn't saved is lost.",
      [go, back],
      { player: true, over: true },
    );
    const box = (question = asked);
    const n = await (slow ? Promise.race([choice, saving]) : choice);
    question = null;
    if (typeof n === "boolean") {
      box?.pick(-1); // (it is saved meanwhile, or has failed: nothing to choose, or something else)
      is = n;
    } else if (n === 0) {
      wentOn("saving", slow ? "still saving" : "it failed");
      break;
    } else {
      gaveUp = true;
      return false;
    }
  }
  return true;
}
/** The next page of the game goes back to where they were. */
function comeBack(kept: Kept) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* private mode: it comes back by the title */
  }
}

interface PanelButton {
  label: string;
  go: () => void;
  main: boolean;
}
/**
 * The row under every tab of the menu: back to the game, out of it (gameMenu.ts), and Apply when there is something to; the
 * way back is then Cancel (it shuts the menu, which is what cancels). On the title only Apply. With nothing to apply, the
 * tab's own button of the row (settings: those listed now) stands where Apply would.
 */
export function panelRow(
  lines: MenuEntry[],
  tab: string,
  settings: Setting[],
): PanelButton[] {
  const way = (kind: "resume" | "exit") =>
    lines.flatMap((l) => ("kind" in l && l.kind === kind ? [l.go] : []))[0];
  const [resume, exit] = [way("resume"), way("exit")];
  const due = !!needed();
  const row: PanelButton[] = [];
  if (resume && exit)
    row.push(
      { label: due ? "Cancel" : "Resume", go: resume, main: !due },
      { label: "Exit", go: exit, main: false },
    );
  if (due) row.push({ label: "Apply", go: () => void apply(tab), main: true });
  else
    for (const s of settings)
      if (s.row && s.group === tab)
        row.push({ label: s.name, go: () => s.step(1), main: false });
  return row;
}
