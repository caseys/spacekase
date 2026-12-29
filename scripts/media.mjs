/**
 * The home page's film and pictures. `node scripts/media.mjs <folder of masters>` makes the web versions in public/media/
 * and writes what it made (sizes, widths, lengths) in src/online/home/media.json, which `marks()` puts in the pages
 * (vite.config.ts): what is made is shown, there is nothing else to fill in. The masters, any part of which may be left out:
 *   loop.mp4                a silent loop behind the home page's heading, 16:9; without it, the picture there stays
 *   loop-phone.mp4          the same for phones (square or tall); without it, the middle of loop.mp4
 *   trailer.mp4             the trailer with its sound (what is said is written in its picture)
 *   trailer.png             its poster; without it, a frame of the trailer
 *   pictures/<name>.png     the pictures of the home page and of the screenshots page, named as in src/online/home/pictures.json
 * (.mov and .jpg do too.) A part that is in the folder replaces what was made of it before; one that isn't is left as it
 * was. A master that hasn't changed isn't made again. Needs ffmpeg and ImageMagick.
 *
 * `node --env-file=<the main folder's .env> scripts/media.mjs --stream <trailer.mp4> [<what is said>.vtt]` sends the
 * trailer to Cloudflare Stream, which plays it where it can (home.html), and writes the new film's address in game.json's
 * `stream`. The old film stays at Stream until it is deleted there. Wants CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_STREAM_TOKEN
 * (an API token that may edit Stream).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(root, "public/media");
const MADE = join(root, "src/online/home/media.json");
const LIST = join(root, "src/online/home/pictures.json");
/** Change it when the way of making changes: everything is made again. */
const RECIPE = "1";
const WIDTHS = [480, 800, 1200, 1800, 2700];
const HERO = [...WIDTHS, 3840];
const PHONE = [480, 800, 1200];
/** The screenshots page's: small ones in rows, and one to see large. */
const ROWS = [480, 960, 1920];
const MB = 1e6;

const json = (f) =>
  existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : undefined;
const hash = (f) =>
  createHash("sha1").update(readFileSync(f)).digest("hex").slice(0, 10);

// ---- Into the pages ------------------------------------------------------------------------------------------------

/** Which of the two the pages have, which is what is made of them, and what goes in their %MARKS%. */
export function marks() {
  const made = json(MADE) ?? {};
  const list = (json(LIST)?.pictures ?? []).filter(
    (/** @type {any} */ p) => made.pictures?.[p.file],
  );
  const url = (/** @type {string} */ f) => {
    if (!made.files?.[f] || !existsSync(join(OUT, f)))
      throw new Error(`public/media/${f} isn't made: see scripts/media.mjs`);
    return `/media/${f}?v=${made.files[f]}`;
  };
  const esc = (/** @type {string} */ s) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const set = (
    /** @type {string} */ name,
    /** @type {number[]} */ widths,
    /** @type {string} */ type,
  ) => widths.map((w) => `${url(`${name}-${w}.${type}`)} ${w}w`).join(", ");
  /** @type {Record<string, string>} */
  const put = {};
  const { hero, phone, trailer } = made;
  if (hero) {
    const wide = hero.w / hero.h;
    // (object-fit: cover: a screen taller than the picture shows it wider than itself)
    const sizes = `max(100vw, min(${Math.ceil(wide * 100)}vh, ${Math.ceil(wide * 960)}px))`;
    const narrow = `max(100vw, ${Math.ceil((62 * phone.w) / phone.h)}vh)`;
    const small = "(max-width: 720px)";
    const source = (
      /** @type {string} */ name,
      /** @type {any} */ of,
      /** @type {string} */ type,
      /** @type {string} */ fit,
      media = "",
    ) =>
      `<source${media && ` media="${media}"`} type="image/${type}" srcset="${set(name, of.widths, type)}" sizes="${fit}" width="${of.w}" height="${of.h}" />`;
    put.HERO = [
      source("hero-phone", phone, "avif", narrow, small),
      source("hero-phone", phone, "webp", narrow, small),
      source("hero", hero, "avif", sizes),
      `<img src="${url(`hero-${hero.widths.at(-1)}.webp`)}" srcset="${set("hero", hero.widths, "webp")}" sizes="${sizes}" width="${hero.w}" height="${hero.h}" alt="A moment of the game's trailer" fetchpriority="high" />`,
    ].join("");
    // The same list and sizes as above, or it is fetched twice.
    const preload = (
      /** @type {string} */ name,
      /** @type {any} */ of,
      /** @type {string} */ fit,
      /** @type {string} */ media,
    ) =>
      `<link rel="preload" as="image" type="image/avif" media="${media}" imagesrcset="${set(name, of.widths, "avif")}" imagesizes="${fit}" fetchpriority="high" />`;
    put.HEROFIRST =
      preload("hero-phone", phone, narrow, small) +
      preload("hero", hero, sizes, `not all and ${small}`);
    put.LOOP = `${url("loop.webm")} ${url("loop.mp4")}`;
    put.LOOPPHONE = `${url("loop-phone.webm")} ${url("loop-phone.mp4")}`;
  }
  if (trailer) {
    put.HD = url("trailer.mp4");
    put.SD = url("trailer-720.mp4");
    put.POSTER = url("poster.jpg");
    put.FIRSTFRAME = url("first.jpg");
    put.FILMWIDTH = String(trailer.w);
    put.FILMHEIGHT = String(trailer.h);
    put.SECONDS = String(trailer.seconds);
    put.LENGTH = `${Math.floor(trailer.seconds / 60)}:${String(trailer.seconds % 60).padStart(2, "0")}`;
    put.DAY = trailer.day;
  }
  // The screenshots page: groups, each in rows whose pictures have the same height, whatever their shapes (screenshots.html).
  const groups = (json(LIST)?.page ?? [])
    .map((/** @type {any} */ g) => ({
      ...g,
      pictures: g.pictures.filter(
        (/** @type {any} */ p) => made.pictures?.[p.file],
      ),
    }))
    .filter((/** @type {any} */ g) => g.pictures.length);
  const slug = (/** @type {string} */ t) =>
    t.toLowerCase().replace(/[^a-z]+/g, "-");
  put.SHOTNAV = groups
    .map(
      (/** @type {any} */ g) =>
        `<a href="#${slug(g.title)}">${esc(g.title)}</a>`,
    )
    .join(" ");
  put.SCREENSHOTS = groups
    .map(
      (/** @type {any} */ g) =>
        `<section id="${slug(g.title)}"><h2>${esc(g.title)}</h2><ul>${g.pictures
          .map((/** @type {any} */ p) => {
            const of = made.pictures[p.file];
            const name = `pic-${p.file}`;
            const small =
              of.widths.find((/** @type {number} */ w) => w >= 800) ??
              of.widths.at(-1);
            const shape = (of.w / of.h).toFixed(3);
            return `<li style="--r: ${shape}"><figure><a href="${url(`${name}-${of.widths.at(-1)}.webp`)}"><picture><img src="${url(`${name}-${small}.webp`)}" srcset="${set(name, of.widths, "webp")}" sizes="(max-width: 720px) 92vw, ${Math.round(300 * +shape)}px" width="${of.w}" height="${of.h}" alt="${esc(p.caption)}" loading="lazy" decoding="async" /></picture></a><figcaption>${esc(p.caption)}.</figcaption></figure></li>`;
          })
          .join("")}</ul></section>`,
    )
    .join("\n");
  put.SHOTCOUNT = String(
    groups.reduce(
      (/** @type {number} */ n, /** @type {any} */ g) => n + g.pictures.length,
      0,
    ),
  );
  const spans = { xl: 67, l: 50, m: 33, s: 25 };
  put.PICTURES = list
    .map((/** @type {any} */ p) => {
      const of = made.pictures[p.file];
      const name = `pic-${p.file}`;
      const sizes = `(max-width: 720px) calc(84vw - 40px), ${spans[/** @type {"m"} */ (p.shape)] ?? 33}vw`;
      const src = url(
        `${name}-${of.widths.findLast((/** @type {number} */ w) => w <= 1200) ?? of.widths[0]}.webp`,
      );
      return `<li class="${p.shape}"><figure><a href="${url(`${name}-${of.widths.at(-1)}.webp`)}"><picture><source type="image/avif" srcset="${set(name, of.widths, "avif")}" sizes="${sizes}" /><img src="${src}" srcset="${set(name, of.widths, "webp")}" sizes="${sizes}" width="${of.w}" height="${of.h}" alt="${esc(p.alt)}" loading="lazy" decoding="async" /></picture></a><figcaption>${esc(p.caption)}</figcaption></figure></li>`;
    })
    .join("\n");
  const has = {
    loop: !!hero,
    trailer: !!trailer,
    gallery: list.length > 0,
    screenshots: groups.length > 0,
  };
  return { has: { ...has, media: has.trailer || has.gallery }, put };
}

// ---- Making --------------------------------------------------------------------------------------------------------

function make(/** @type {string} */ from) {
  const made = json(MADE) ?? {};
  made.made ??= {};
  mkdirSync(OUT, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), "media-"));
  const run = (/** @type {string} */ tool, /** @type {string[]} */ args) =>
    execFileSync(tool, args, { encoding: "utf8" });
  const master = (
    /** @type {string} */ name,
    /** @type {string[]} */ ...types
  ) => types.map((t) => join(from, `${name}.${t}`)).find(existsSync);
  const probe = (/** @type {string} */ f) => {
    const p = JSON.parse(
      run("ffprobe", [
        ..."-v error -select_streams v:0 -show_entries stream=width,height:format=duration -of json".split(
          " ",
        ),
        f,
      ]),
    );
    return {
      w: p.streams[0].width,
      h: p.streams[0].height,
      seconds: Math.round(Number(p.format?.duration ?? 0)),
    };
  };
  /** Makes `outputs` anew unless this master has made them already. */
  const once = (
    /** @type {string} */ key,
    /** @type {string} */ source,
    /** @type {() => string[]} */ work,
  ) => {
    const was = made.made[key];
    const now = `${RECIPE}:${hash(source)}`;
    if (was?.from === now && was.out.every((f) => existsSync(join(OUT, f))))
      return;
    console.log(`making ${key}`);
    made.made[key] = { from: now, out: work() };
  };
  const pictures = (
    /** @type {string} */ name,
    /** @type {string} */ source,
    /** @type {number[]} */ list,
    types = ["avif", "webp"],
  ) => {
    const [w, h] = run("magick", ["identify", "-format", "%w %h", source])
      .split(" ")
      .map(Number);
    const widths = [
      ...new Set([...list.filter((x) => x < w), Math.min(w, list.at(-1))]),
    ];
    const out = widths.flatMap((width) =>
      [
        ["avif", "50"],
        ["webp", "78"],
      ]
        .filter(([type]) => types.includes(type))
        .map(([type, quality]) => {
          const f = `${name}-${width}.${type}`;
          run("magick", [
            source,
            "-resize",
            `${width}x`,
            "-strip",
            "-quality",
            quality,
            join(OUT, f),
          ]);
          return f;
        }),
    );
    return { w, h, widths, out };
  };
  /** Encodes, and again with less to it while the file is over its limit. */
  const film = (
    /** @type {string} */ source,
    /** @type {string} */ name,
    /** @type {string} */ filter,
    /** @type {number} */ limit,
    /** @type {boolean} */ sound,
  ) => {
    const webm = name.endsWith(".webm");
    const to = join(OUT, name);
    const first = webm ? 36 : 23;
    for (let crf = first; crf <= first + 18; crf += 3) {
      run("ffmpeg", [
        ..."-v error -y -i".split(" "),
        source,
        "-vf",
        filter,
        ..."-threads 4".split(" "),
        ...(webm
          ? `-c:v libvpx-vp9 -b:v 0 -row-mt 1 -crf ${crf}`
          : `-c:v libx264 -preset slow -movflags +faststart -crf ${crf}`
        ).split(" "),
        ..."-pix_fmt yuv420p".split(" "),
        ...(sound ? "-c:a aac -b:a 128k".split(" ") : ["-an"]),
        to,
      ]);
      const size = statSync(to).size;
      if (size <= limit) {
        console.log(`  ${name}: ${(size / MB).toFixed(2)} MB (crf ${crf})`);
        return name;
      }
    }
    throw new Error(`${name} stays over ${limit / MB} MB: shorten the master`);
  };
  const keep = (/** @type {any} */ of) => ({
    w: of.w,
    h: of.h,
    widths: of.widths,
  });
  const frame = (
    /** @type {string} */ source,
    /** @type {string} */ filter,
    at = 0,
  ) => {
    const to = join(tmp, "frame.png");
    run("ffmpeg", [
      ..."-v error -y -ss".split(" "),
      String(at),
      "-i",
      source,
      "-vf",
      filter,
      "-frames:v",
      "1",
      to,
    ]);
    return to;
  };

  const loop = master("loop", "mp4", "mov");
  if (loop) {
    const loops = (
      /** @type {string} */ key,
      /** @type {string} */ source,
      /** @type {string} */ crop,
      /** @type {number} */ width,
      /** @type {number[]} */ limits,
      /** @type {number[]} */ list,
    ) =>
      once(key, source, () => {
        const name = key === "loop" ? "hero" : "hero-phone";
        const filter = `${crop},scale='min(${width},iw)':-2`;
        const mp4 = film(source, `${key}.mp4`, filter, limits[0], false);
        const webm = film(source, `${key}.webm`, filter, limits[1], false);
        // The still is the loop's first frame, so that nothing jumps.
        // (from the master, which may be far wider than the film)
        const still = pictures(name, frame(source, crop), list);
        made[name === "hero" ? "hero" : "phone"] = keep(still);
        return [mp4, webm, ...still.out];
      });
    loops("loop", loop, "null", 1920, [3 * MB, 2 * MB], HERO);
    const phone = master("loop-phone", "mp4", "mov");
    loops(
      "loop-phone",
      phone ?? loop,
      phone ? "null" : "crop='min(iw,ih)':ih",
      1080,
      [1.2 * MB, 1.2 * MB],
      PHONE,
    );
  }
  const trailer = master("trailer", "mp4", "mov");
  if (trailer) {
    once("trailer", trailer, () => {
      const out = [
        film(trailer, "trailer.mp4", "scale=-2:'min(1080,ih)'", 50 * MB, true),
        film(
          trailer,
          "trailer-720.mp4",
          "scale=-2:'min(720,ih)'",
          20 * MB,
          true,
        ),
      ];
      const { w, h } = probe(join(OUT, "trailer.mp4"));
      const day = made.trailer?.day ?? new Date().toISOString().slice(0, 10); // when the first one went up
      made.trailer = { w, h, seconds: probe(trailer).seconds, day };
      return out;
    });
    // (as it begins, small: beside the button that plays it)
    once("first", trailer, () => {
      run("magick", [
        frame(trailer, "null"),
        "-resize",
        "960x>",
        "-strip",
        "-quality",
        "80",
        join(OUT, "first.jpg"),
      ]);
      return ["first.jpg"];
    });
    const still = master("trailer", "png", "jpg");
    once("poster", still ?? trailer, () => {
      run("magick", [
        still ?? frame(trailer, "null", probe(trailer).seconds / 4),
        "-resize",
        "1920x>",
        "-strip",
        "-quality",
        "80",
        join(OUT, "poster.jpg"),
      ]);
      return ["poster.jpg"];
    });
  }
  const dir = join(from, "pictures");
  if (existsSync(dir)) {
    const there = readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f));
    const names = there.map((f) => f.replace(/\.\w+$/, ""));
    for (const key of Object.keys(made.made))
      if (key.startsWith("pic:") && !names.includes(key.slice(4))) {
        delete made.made[key];
        delete made.pictures?.[key.slice(4)];
      }
    const home = json(LIST).pictures.map((/** @type {any} */ p) => p.file);
    // (one that was only the screenshots page's until now lacks the home page's sizes)
    for (const name of home)
      if (!made.made[`pic:${name}`]?.out.some((x) => x.endsWith(".avif")))
        delete made.made[`pic:${name}`];
    there.forEach((f, i) =>
      once(`pic:${names[i]}`, join(dir, f), () => {
        const of = home.includes(names[i])
          ? pictures(`pic-${names[i]}`, join(dir, f), WIDTHS)
          : pictures(`pic-${names[i]}`, join(dir, f), ROWS, ["webp"]);
        (made.pictures ??= {})[names[i]] = keep(of);
        return of.out;
      }),
    );
  }
  const all = Object.values(made.made).flatMap((m) => m.out);
  for (const f of readdirSync(OUT)) if (!all.includes(f)) rmSync(join(OUT, f));
  made.files = Object.fromEntries(
    all.sort().map((f) => [f, hash(join(OUT, f))]),
  );
  writeFileSync(MADE, `${JSON.stringify(made, null, 2)}\n`);
  rmSync(tmp, { recursive: true });
  console.log(
    `${all.length} files in public/media, ${(all.reduce((n, f) => n + statSync(join(OUT, f)).size, 0) / MB).toFixed(1)} MB`,
  );
}

/** The trailer to Cloudflare Stream, in pieces (a film over 200 MB is taken no other way), and its address into game.json. */
async function stream(/** @type {string} */ film, /** @type {string=} */ said) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_STREAM_TOKEN: token } =
    process.env;
  if (!account || !token)
    throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_STREAM_TOKEN");
  const api = `https://api.cloudflare.com/client/v4/accounts/${account}/stream`;
  const auth = { Authorization: `Bearer ${token}` };
  const tus = { ...auth, "Tus-Resumable": "1.0.0" };
  const sure = async (/** @type {Response} */ r, /** @type {string} */ at) => {
    if (!r.ok) throw new Error(`${at}: ${r.status} ${await r.text()}`);
    return r;
  };
  const size = statSync(film).size;
  const made = await sure(
    await fetch(api, {
      method: "POST",
      headers: {
        ...tus,
        "Upload-Length": String(size),
        "Upload-Metadata": `name ${Buffer.from("trailer").toString("base64")}`,
      },
    }),
    "starting",
  );
  const to = made.headers.get("location");
  const id = made.headers.get("stream-media-id");
  if (!to || !id) throw new Error("Stream gave no place to send it to");
  const PIECE = 200 * 256 * 1024; // (Stream wants a multiple of 256 KiB, the same for every piece)
  const file = openSync(film, "r");
  for (let at = 0; at < size; at += PIECE) {
    const piece = Buffer.alloc(Math.min(PIECE, size - at));
    readSync(file, piece, 0, piece.length, at);
    for (let tries = 0; ; tries++) {
      try {
        await sure(
          await fetch(to, {
            method: "PATCH",
            headers: {
              ...tus,
              "Upload-Offset": String(at),
              "Content-Type": "application/offset+octet-stream",
            },
            body: piece,
          }),
          "sending",
        );
        break;
      } catch (e) {
        if (tries === 3) throw e;
      }
    }
    console.log(`  ${Math.round(((at + piece.length) / size) * 100)}%`);
  }
  closeSync(file);
  // It is worked on there for some minutes before it can be played, or given its words.
  for (let i = 0; ; i++) {
    const { result } = await (
      await sure(await fetch(`${api}/${id}`, { headers: auth }), "asking")
    ).json();
    if (result.readyToStream) break;
    if (result.status?.state === "error" || i > 180)
      throw new Error(`Stream could not make it: ${result.status?.state}`);
    await new Promise((ok) => setTimeout(ok, 10_000));
  }
  if (said) {
    const form = new FormData();
    form.set(
      "file",
      new Blob([readFileSync(said)], { type: "text/vtt" }),
      "en.vtt",
    );
    await sure(
      await fetch(`${api}/${id}/captions/en`, {
        method: "PUT",
        headers: auth,
        body: form,
      }),
      "its words",
    );
  }
  const GAME = join(root, "game.json");
  const game = readFileSync(GAME, "utf8");
  const now = game.replace(
    /("stream": "https:\/\/[^/"]+\/)[0-9a-f]+"/,
    `$1${id}"`,
  );
  if (now === game) throw new Error(`game.json has no stream to change: ${id}`);
  writeFileSync(GAME, now);
  console.log(`at Stream as ${id}, and in game.json`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [from, ...rest] = process.argv.slice(2);
  if (from === "--stream" && rest[0] && existsSync(rest[0])) {
    await stream(rest[0], rest[1]);
  } else if (!from || !existsSync(from)) {
    console.error(
      "node scripts/media.mjs <folder of masters> | --stream <trailer.mp4> [<what is said>.vtt]",
    );
    process.exit(1);
  } else make(from);
}
