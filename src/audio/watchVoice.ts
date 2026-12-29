/**
 * The watch speaks: what it is told is said aloud, made here as it comes by a Piper voice (watchVoiceWorker.ts), with
 * espeak-ng for the phonemes (espeakWorker.ts). Off until it is turned on, and only then fetched. The voice's files are at
 * /tts/ on the site (deploy/tts-upload.mjs): where they aren't there is no such setting. Nor in an app, at any address: espeak-ng
 * is under the GPL, and the app's window tells every page in it, the online one too (app/src-tauri/src/lib.rs).
 *
 * Frames come first, for a while. It is loaded once the world has been in sight with frames on time, and a clause is handed
 * over while they are, one at a time, on one thread; where they never are, both happen all the same after a longer wait.
 * What is told before it can be said waits its turn, however long that is. A recording (the narrator, the coach, the school) stops it: hushWatch.
 */
import { frames, type Tally } from "../app/frames";
import { awake, QUIET } from "../waiting";
import { audio, type Point, type Source } from "./engine";
import { showCard, anyCard, hideCard } from "../ui/cards";
import type { FromEspeak, ToEspeak } from "./espeakWorker";
import type { FromSpeaker, ToSpeaker } from "./watchVoiceWorker";

/** What the rest of the game does for it (main.ts), so that nothing here has to know it. */
export interface WatchVoiceHost {
  /** Somebody is talking, with a recording, or singing. */
  busy(): boolean;
  /** The setting is there, or has changed. */
  changed(): void;
  /** Where the watch is heard from (scene axes); null: nowhere in particular. */
  at(): Point | null;
  /** For the headset's reports (online/headset.ts): how it does there. */
  log(step: string, more: string): void;
}
interface Files {
  voice: string;
  config: string;
  espeak: string;
  espeakData: string;
}
interface Message {
  text: string;
  /** Still to be made, a clause at a time, and what has been. */
  todo: string[];
  made: Float32Array[];
  rate: number;
  /** True for a moment only: a newer one of the kind takes its place. */
  passing: boolean;
}

const ASKED = "spacerace.watchVoiceAsked";
/** s of frames on time before the next clause is made, and the most it waits for them since the last was. */
const CALM = 1;
const CALM_WAIT = 3;
/** s of them, and with the world in sight, before the voice is loaded, and the most it waits for them there. */
const SETTLED = 5;
const SETTLED_WAIT = 20;
/** Where the service worker keeps it (src/offline/sw.js). */
const KEPT_IN = "spacerace-tts";
/** Letters of a message that are said, and of a clause that is made at once. */
const MOST = 160;
const CLAUSE = 60;
/** Messages waiting, and remembered as sound. */
const WAIT = 3;
const KEPT = 30;

let host: WatchVoiceHost | null = null;
let files: Files | null = null;
/** It couldn't be loaded: not again until the page is. */
let broken = false;
let espeak: Worker | null = null;
let speaker: Worker | null = null;
let loaded = 0;
let loadFrom = 0;
/** The clause that is being made: its number, its message. */
let making: { id: number; of: Message } | null = null;
/** Runs while a clause is being made: a worker that never answers it would hold up all that follows. */
let unanswered: ReturnType<typeof awake> | undefined;
let count = 0;
/** When the last clause was made, or given up (ms). */
let madeAt = 0;
const queue: Message[] = [];
const sounds = new Map<string, { sound: Float32Array[]; rate: number }>();
let lastSaid = { text: "", at: 0 };
/** What it is saying, and till when (ms). */
let saying: {
  src: AudioBufferSourceNode;
  until: number;
  /** Where it comes from, while that is the watch's glass. */
  place: Source | null;
} | null = null;
/** The pictures while a clause is made. */
let meanwhile: Tally | null = null;
/** When the world was last out of sight. */
let unseenAt = 0;
let due: (() => boolean) | null = null;

export const watchVoiceThere = () => !!files && !broken;
/** On until the player says otherwise (2026-12-28): the card's answer or the Sound switch; until then whatever was saved by default doesn't count. */
export const watchSpeaks = () => {
  try {
    if (!localStorage.getItem(ASKED)) return true;
  } catch {
    /* private mode: as saved */
  }
  return audio.settings.watchSpeaks;
};

export function initWatchVoice(h: WatchVoiceHost) {
  host = h;
  meanwhile = frames.tally();
  if (!location.protocol.startsWith("http") || "spacekaseApp" in window) return;
  void fetch("/tts/voice.json")
    .then((r) =>
      r.ok && r.headers.get("content-type")?.includes("json")
        ? (r.json() as Promise<Files>)
        : null,
    )
    .then((f) => {
      files = f;
      if (!f) return;
      // (turned off, here or at the other address, where the setting goes along: nothing of it is kept)
      if (!watchSpeaks()) forget();
      host!.changed();
    })
    .catch(() => {
      /* offline, and never fetched: no voice */
    });
}

export function setWatchSpeaks(on: boolean) {
  audio.setWatchSpeaks(on);
  answered();
  hideCard("watchVoice");
  // (on: loaded by watchVoiceFrame, when frames let it)
  if (!on) {
    unload();
    forget();
  }
  host?.changed();
}

function answered() {
  try {
    localStorage.setItem(ASKED, "1");
  } catch {
    /* private mode */
  }
}

/** The first time online: asked once, when ready says it is a time to. */
export function askWatchVoice(ready: () => boolean) {
  try {
    if (localStorage.getItem(ASKED)) return;
  } catch {
    return;
  }
  due = ready;
}

function unload() {
  espeak?.terminate();
  speaker?.terminate();
  espeak = speaker = null;
  unanswered?.off();
  making = null;
  loaded = 0;
  queue.length = 0;
  sounds.clear();
  lastSaid = { text: "", at: 0 };
  hushWatch();
}

/** What was kept of it goes, and what is still on its way is stopped (src/offline/sw.js). */
function forget() {
  const sw = navigator.serviceWorker?.controller;
  if (sw) sw.postMessage("voice off");
  else if ("caches" in self)
    void caches.delete(KEPT_IN).catch(() => {
      /* as it was */
    });
}

/** It can't be loaded, or a worker went wrong: no voice until the page is loaded again. */
function failed(why: string) {
  if (broken) return;
  broken = true;
  console.warn("The watch can't speak", why);
  host?.log("watch voice failed", why);
  unload();
  host?.changed();
}

/** A clause couldn't be made: its message is left unsaid, and the next one goes on. */
function lost(id: number, why: string) {
  host?.log("watch voice lost a message", why);
  if (id !== making?.id) return;
  const at = queue.indexOf(making.of);
  if (at >= 0) queue.splice(at, 1);
  unanswered?.off();
  making = null;
  madeAt = performance.now();
}

/** Somebody with a recording begins (app/narrator.ts, audio/voice.ts), or it is turned off: the watch stops. */
export function hushWatch() {
  if (!saying) return;
  try {
    saying.src.stop();
  } catch {
    /* over */
  }
  saying = null;
}
/** The watch is saying something: the coach's tips wait. */
export const watchTalking = () => !!saying && performance.now() < saying.until;

function load() {
  if (speaker || !files || broken) return;
  loadFrom = performance.now();
  loaded = 0;
  const at = (path: string) => new URL(path, location.origin).href;
  espeak = new Worker(new URL("./espeakWorker.ts", import.meta.url), {
    type: "module",
  });
  speaker = new Worker(new URL("./watchVoiceWorker.ts", import.meta.url), {
    type: "module",
  });
  const ready = () => {
    if (++loaded === 2)
      host!.log(
        "watch voice",
        `loaded in ${Math.round(performance.now() - loadFrom)} ms`,
      );
  };
  espeak.onmessage = ({ data }: MessageEvent<FromEspeak>) => {
    if ("failed" in data) failed(data.failed);
    else if ("lost" in data) lost(data.id, data.lost);
    else if ("ready" in data) ready();
    else if (data.id === making?.id)
      speaker!.postMessage({
        id: data.id,
        phonemes: data.phonemes,
      } satisfies ToSpeaker);
  };
  speaker.onmessage = ({ data }: MessageEvent<FromSpeaker>) => {
    if ("failed" in data) failed(data.failed);
    else if ("lost" in data) lost(data.id, data.lost);
    else if ("ready" in data) ready();
    else made(data);
  };
  espeak.onerror = speaker.onerror = (e) => failed(e.message);
  espeak.postMessage({
    load: { code: at(files.espeak), data: at(files.espeakData) },
  } satisfies ToEspeak);
  speaker.postMessage({
    load: { model: at(files.voice), config: at(files.config) },
  } satisfies ToSpeaker);
}

function made(data: Extract<FromSpeaker, { sound: Float32Array }>) {
  if (data.id !== making?.id) return;
  const m = making.of;
  unanswered?.off();
  making = null;
  madeAt = performance.now();
  m.made.push(data.sound);
  m.rate = data.rate;
  const secs = data.sound.length / data.rate;
  host!.log(
    "watch voice",
    `${secs.toFixed(1)} s made in ${Math.round(data.ms)} ms, ${meanwhile?.late ?? 0} late frames meanwhile`,
  );
  if (m.todo.length) return;
  sounds.set(m.text, { sound: m.made, rate: m.rate });
  if (sounds.size > KEPT) sounds.delete(sounds.keys().next().value!);
}

/** As it is to be said: what is written short, in words. */
const spoken = (text: string) =>
  text
    .replace(/ ×\d+$/, "")
    .replace(/(\d)\s*m\/s²/g, "$1 metres per second squared")
    .replace(/(\d)\s*m\/s\b/g, "$1 metres per second")
    .replace(/(\d)\s*km\b/g, "$1 kilometres")
    .replace(/(\d)\s*m\b/g, "$1 metres")
    .replace(/(\d)\s*s\b/g, "$1 seconds")
    .replace(/T−/g, "T minus ")
    .replace(/Δv/g, "delta V")
    .replace(/\s*[—–·()]\s*/g, ", ")
    .trim();

/** In pieces no longer than a clause may be, cut at a mark where there is one, else between words. */
function clauses(text: string) {
  const out: string[] = [];
  let rest = text.slice(0, MOST);
  while (rest.length > CLAUSE) {
    const head = rest.slice(0, CLAUSE);
    const mark = Math.max(
      ...[". ", ", ", "; ", ": ", "! ", "? "].map((m) => head.lastIndexOf(m)),
    );
    const cut =
      mark > 10 ? mark + 1 : Math.max(head.lastIndexOf(" "), 0) || CLAUSE;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

const heard = () => {
  const s = audio.settings;
  return !s.muted && s.master > 0 && s.voiceVol > 0;
};

/** The watch has been told this. passing: true only for a moment, so a newer one of its kind replaces it. */
export function watchSay(text: string, passing = false) {
  if (broken || !watchSpeaks() || !heard()) return;
  const now = performance.now();
  const say = spoken(text);
  // (said over and over is once)
  if (!say || (say === lastSaid.text && now - lastSaid.at < 8000)) return;
  lastSaid = { text: say, at: now };
  const kept = sounds.get(say);
  if (passing)
    for (let k = queue.length - 1; k >= 0; k--)
      if (queue[k].passing) queue.splice(k, 1);
  queue.push({
    text: say,
    todo: kept ? [] : clauses(say),
    made: kept ? [...kept.sound] : [],
    rate: kept?.rate ?? 0,
    passing,
  });
  if (queue.length > WAIT) queue.shift();
}

function play(m: Message) {
  const ctx = audio.ctx!;
  const length = m.made.reduce((n, s) => n + s.length, 0);
  if (!length) return;
  const buf = ctx.createBuffer(1, length, m.rate);
  const to = buf.getChannelData(0);
  let at = 0;
  for (const s of m.made) {
    to.set(s, at);
    at += s.length;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const from = host!.at();
  const place = from && audio.source(from, "worn");
  src.connect(place ? place.input : audio.voiceBus);
  const now = {
    src,
    until: performance.now() + buf.duration * 1000 + 500,
    place,
  };
  src.onended = () => {
    now.place?.stop();
    now.place = null;
  };
  src.start();
  audio.duckSong(buf.duration);
  saying = now;
}

function ask() {
  const card = (label: string, on: boolean) => ({
    label,
    act: () => setWatchSpeaks(on),
  });
  showCard("watchVoice", {
    player: true,
    title: "Would you like the watch to speak? You can turn this off later.",
    buttons: [card("Yes", true), card("No", false)],
  });
}

/** Every frame, drawn or in a headset. */
export function watchVoiceFrame() {
  const now = performance.now();
  if (audio.covered) unseenAt = now;
  if (!host || !files || !audio.ready || audio.covered) return;
  if (saying?.place) {
    const at = host.at();
    if (at) saying.place.move(at);
  }
  if (due && !anyCard() && !host.busy() && due()) {
    due = null;
    ask();
  }
  // (the game's own loading first: the world in sight, and frames on time a while)
  const seen = now - unseenAt;
  if (
    watchSpeaks() &&
    !speaker &&
    seen > SETTLED * 1000 &&
    (frames.onTime(SETTLED) || seen > SETTLED_WAIT * 1000)
  )
    load();
  const m = queue[0];
  if (!m || loaded < 2 || making) return;
  if (m.todo.length) {
    if (!frames.onTime(CALM) && now - madeAt < CALM_WAIT * 1000) return;
    const id = ++count;
    making = { id, of: m };
    // Not retried: the message is left unsaid, and the next one is handed over.
    unanswered = awake(QUIET, () => lost(id, "no answer"));
    meanwhile?.clear();
    espeak!.postMessage({
      id: count,
      text: m.todo.shift()!,
    } satisfies ToEspeak);
  } else if (!host.busy() && !watchTalking()) {
    queue.shift();
    play(m);
  }
}
