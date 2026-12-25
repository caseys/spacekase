// Writes src/render/shack/posters.webp: the posters in the radio shack, three across and two down, each 600 x 900 in a paper border.
// Drawn for the game: nothing is copied. Needs a Mac (for Futura) with Chrome and ImageMagick.
// Run: node scripts/make-shack-posters.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const W = 600,
  H = 900;
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const stars = (n, c, y1 = H, s = 1) =>
  Array.from(
    { length: n },
    () =>
      `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(rnd() * y1).toFixed(0)}" r="${((0.8 + rnd() * 1.8) * s).toFixed(1)}" fill="${c}"/>`,
  ).join("");
const sparkle = (x, y, r, c) =>
  `<path transform="translate(${x} ${y}) scale(${r})" fill="${c}" d="M0-1Q.09-.09 1 0Q.09.09 0 1Q-.09.09-1 0Q-.09-.09 0-1Z"/>`;
const F = "font-family=\"Futura, 'Futura PT', sans-serif\"";
const big = (x, y, s, t, c, more = "") =>
  `<text x="${x}" y="${y}" ${F} font-weight="800" font-stretch="condensed" font-size="${s}" fill="${c}" text-anchor="middle" ${more}>${t}</text>`;
const small = (x, y, s, t, c, more = "") =>
  `<text x="${x}" y="${y}" ${F} font-weight="500" font-size="${s}" letter-spacing="3" fill="${c}" text-anchor="middle" ${more}>${t}</text>`;
// A streamlined rocket, nose up, 0,0 its middle, 400 high.
const dart = (
  a,
  b,
  d,
  w,
) => `<g><path d="M-34 120Q-92 150-96 214L-34 178ZM34 120Q92 150 96 214L34 178Z" fill="${b}"/><path d="M34 120Q92 150 96 214L34 178Z" fill="${d}" opacity=".35"/>
<path d="M0-200C50-130 60-40 52 60Q46 130 30 184H-30Q-46 130-52 60C-60-40-50-130 0-200Z" fill="${a}"/><path d="M0-200C50-130 60-40 52 60Q46 130 30 184H8Q24 60 22-20Q20-130 0-200Z" fill="${d}" opacity=".22"/>
<path d="M0-200C20-172 34-142 42-110H-42C-34-142-20-172 0-200Z" fill="${b}"/><circle r="21" cy="-50" fill="${d}"/><circle r="14" cy="-50" fill="${w}"/><path d="M-9-56a11 11 0 0 1 10-7" stroke="#fff" stroke-width="3" fill="none"/>
<path d="M-54 40Q0 56 54 40L52 62Q0 78-52 62Z" fill="${b}"/><path d="M-7 96H7V214H-7Z" fill="${b}"/><path d="M-24 184H24L18 200H-18Z" fill="${d}"/></g>`;
const crater = (x, y, r, c, l) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/><path d="M${x - r} ${y}a${r} ${r} 0 0 1 ${2 * r} 0a${r} ${r * 0.82} 0 0 0 ${-2 * r} 0" fill="${l}"/>`;

const selene = () => {
  const n = "#15233f",
    c = "#f4e4c1",
    o = "#e4572e",
    g = "#f3b23c",
    t = "#2b8a8c";
  return `<rect width="600" height="900" fill="${n}"/>${stars(90, c, 620)}${sparkle(90, 110, 22, c)}${sparkle(520, 470, 16, c)}${sparkle(66, 430, 12, g)}
<circle cx="392" cy="255" r="196" fill="${c}"/><path d="M392 59a196 196 0 1 1-128 344a214 214 0 0 0 128-344Z" fill="#dcc393"/>
${crater(330, 190, 34, "#cdb280", "#a98f60")}${crater(420, 300, 52, "#c3a773", "#9b8050")}${crater(470, 170, 24, "#c3a773", "#9b8050")}${crater(300, 320, 20, "#cdb280", "#a98f60")}${crater(385, 120, 15, "#cdb280", "#a98f60")}${crater(515, 300, 18, "#b99d69", "#957a4b")}${crater(350, 392, 16, "#c3a773", "#9b8050")}
<g fill="none" stroke-width="26"><path d="M-30 716C70 706 138 640 190 520" stroke="${o}"/><path d="M-30 744C92 732 164 660 214 530" stroke="${g}"/><path d="M-30 772C114 758 190 680 238 540" stroke="${c}"/><path d="M-30 800C136 784 216 700 262 550" stroke="${t}"/></g>
<g transform="translate(300 398) rotate(27) scale(.92)">${dart(c, o, n, "#8fd0d4")}</g>
<rect y="742" width="600" height="158" fill="${o}"/><rect y="734" width="600" height="8" fill="${g}"/>
${big(300, 846, 122, "SELENE", c, 'textLength="500" lengthAdjust="spacingAndGlyphs"')}${small(300, 881, 20, "LOW GRAVITY · HIGH HOPES", n)}`;
};

const go = () => {
  const k = "#1c1b22",
    c = "#f5ead0",
    r = "#d8402a",
    o = "#ee8a2c",
    y = "#f6c445";
  const s = (x, yy, w, h, f) =>
    `<rect x="${x}" y="${yy}" width="${w}" height="${h}" fill="${f}"/>`;
  const rays = [236, 204, 172, 140, 108]
    .map(
      (q, i) =>
        `<circle cx="300" cy="330" r="${q}" fill="${[r, "#e2602b", o, "#f2a838", y][i]}"/>`,
    )
    .join("");
  const puff = (x, yy, q, f) =>
    `<circle cx="${x}" cy="${yy}" r="${q}" fill="${f}"/>`;
  const tower = () => {
    let z = "";
    for (let i = 0; i < 11; i++) {
      const a = 190 + i * 46;
      z += `<path d="M414 ${a}L462 ${a + 46}M462 ${a}L414 ${a + 46}M414 ${a}H462" stroke="${k}" stroke-width="5"/>`;
    }
    for (const a of [236, 374, 512]) z += s(346, a, 70, 9, k);
    return (
      z +
      s(410, 170, 7, 560, k) +
      s(459, 170, 7, 560, k) +
      s(436, 120, 5, 52, k)
    );
  };
  return `<rect width="600" height="900" fill="${c}"/>${rays}${tower()}
<path d="M300 84L306 130H294Z" fill="${k}"/><path d="M286 128H314L322 176H278Z" fill="${c}" stroke="${k}" stroke-width="5"/><path d="M278 176H322L330 216H270Z" fill="${k}"/>
${s(270, 216, 60, 96, c)}${s(270, 216, 30, 40, k)}${s(270, 300, 60, 14, k)}<path d="M270 314H330L344 344H256Z" fill="${c}"/>${s(256, 344, 88, 142, c)}${s(256, 344, 29, 60, k)}${s(314, 404, 30, 52, k)}${s(256, 478, 88, 14, k)}${s(256, 492, 88, 190, c)}${s(256, 492, 29, 62, k)}${s(314, 554, 30, 62, k)}${s(256, 616, 29, 66, k)}
<g ${F} font-weight="700" font-size="19" fill="${r}"><text transform="translate(294 600) rotate(-90)" letter-spacing="4">TELLUS</text></g>
<path d="M256 640L222 700H256ZM344 640L378 700H344Z" fill="${k}"/>${s(256, 676, 88, 12, k)}<path d="M330 216V682H344V344L330 314Z" fill="${k}" opacity=".16"/>
<path d="M262 688H338L356 780H244Z" fill="${y}"/><path d="M278 688H322L332 790H268Z" fill="#fff6d8"/>
${[
  [60, 772, 74],
  [150, 752, 62],
  [232, 778, 52],
  [368, 776, 54],
  [452, 752, 64],
  [546, 772, 76],
  [300, 800, 54],
]
  .map((p) => puff(...p, o))
  .join("")}${[
    [20, 800, 70],
    [112, 790, 64],
    [196, 806, 56],
    [404, 806, 56],
    [490, 790, 66],
    [586, 802, 70],
    [300, 826, 60],
  ]
    .map((p) => puff(...p, "#fff3d4"))
    .join("")}
${s(0, 806, 600, 94, k)}${big(300, 882, 84, "ALL SYSTEMS GO", y, 'textLength="536" lengthAdjust="spacingAndGlyphs"')}`;
};

const orbit = () => {
  const t = "#0f5c66",
    d = "#0a3d49",
    c = "#f6e7c8",
    o = "#ef6a35",
    g = "#f2b441",
    m = "#59b0a2";
  return `<rect width="600" height="900" fill="${d}"/><circle cx="300" cy="610" r="560" fill="#0d4a55"/><circle cx="300" cy="610" r="450" fill="${t}"/>${stars(60, c, 420)}
<g fill="none" stroke="${c}" opacity=".5"><ellipse cx="300" cy="600" rx="345" ry="118" transform="rotate(-24 300 600)" stroke-width="3"/></g>
<circle cx="300" cy="600" r="212" fill="${m}"/><clipPath id="gl"><circle cx="300" cy="600" r="212"/></clipPath><g clip-path="url(#gl)">
<path d="M90 520Q150 450 230 470Q262 500 330 488Q352 530 300 560Q270 610 210 600Q160 640 110 610ZM380 420Q470 430 520 500Q500 570 440 560Q392 520 380 420ZM330 640Q420 620 470 670Q450 760 380 790Q330 740 330 640ZM130 700Q200 690 220 740Q200 800 160 790Z" fill="${g}"/>
<path d="M330 640Q420 620 470 670L456 690Q400 650 332 668ZM90 520Q150 450 230 470L226 488Q150 476 98 540Z" fill="${c}"/>
<g fill="#fff8e6"><rect x="120" y="556" width="150" height="15" rx="7"/><rect x="160" y="540" width="80" height="13" rx="6"/><rect x="330" y="592" width="170" height="15" rx="7"/><rect x="376" y="576" width="80" height="13" rx="6"/><rect x="210" y="690" width="130" height="14" rx="7"/></g>
<path d="M300 388a212 212 0 0 1 0 424a262 262 0 0 0 0-424Z" fill="${d}" opacity=".38" transform="translate(6 0)"/></g>
<path d="M-16 742A345 118 -24 0 0 300 718.500" fill="none"/><path d="M617 460A345 118 -24 0 1 -15 741" fill="none" stroke="${o}" stroke-width="14" stroke-linecap="round" stroke-dasharray="560 900"/>
<g transform="translate(404 306) rotate(62)"><path d="M-62-46H20V46H-62Z" fill="${c}"/><path d="M-62 8H20V46H-62Z" fill="#cdb98c"/><path d="M20-46L92-17V17L20 46Z" fill="${o}"/><path d="M20 8L92 4V17L20 46Z" fill="#b8431d"/><rect x="92" y="-11" width="16" height="22" fill="${c}"/><path d="M-62-22L-92-34V34L-62 22Z" fill="#2a2a30"/><rect x="-46" y="-46" width="10" height="92" fill="${o}"/><circle cx="46" cy="-6" r="10" fill="${d}"/><path d="M-20-46V-128M-20 46V128" stroke="${c}" stroke-width="5"/><g fill="${g}"><rect x="-44" y="-170" width="50" height="78"/><rect x="-44" y="92" width="50" height="78"/></g><path d="M-44-144H6M-44-118H6M-44 118H6M-44 144H6M-19-170V-92M-19 92V170" stroke="${d}" stroke-width="3"/></g>
${big(300, 140, 150, "ORBIT", c, 'textLength="500" lengthAdjust="spacingAndGlyphs"')}${small(300, 182, 22, "THE LONG WAY ROUND", g)}${sparkle(92, 300, 24, c)}${sparkle(520, 232, 14, g)}${sparkle(170, 400, 10, c)}`;
};

const flyers = () => {
  const r = "#cf3b2b",
    d = "#a32b22",
    c = "#f7e8c9",
    n = "#1b2745",
    y = "#f4bb3f",
    b = "#4f8fd0",
    B = "#2f64a5";
  const rays = Array.from({ length: 18 }, (_, i) => {
    const a = (i * 20 * Math.PI) / 180,
      b2 = a + (10 * Math.PI) / 180,
      R = 900;
    return `<path d="M300 440L${300 + R * Math.cos(a)} ${440 + R * Math.sin(a)}L${300 + R * Math.cos(b2)} ${440 + R * Math.sin(b2)}Z" fill="${d}"/>`;
  }).join("");
  return `<rect width="600" height="900" fill="${r}"/>${rays}
<path d="M70 900Q74 700 220 668H380Q526 700 530 900Z" fill="${c}"/><path d="M380 668Q526 700 530 900H440Q440 760 340 668Z" fill="#d9c394"/><path d="M196 676H404V712Q300 748 196 712Z" fill="${n}"/>
<path d="M236 232C216 170 206 140 178 112M364 232C384 170 394 140 422 112" stroke="${B}" stroke-width="20" fill="none" stroke-linecap="round"/><circle cx="174" cy="106" r="24" fill="${b}"/><circle cx="426" cy="106" r="24" fill="${b}"/><circle cx="167" cy="99" r="7" fill="#d4e8fb"/><circle cx="419" cy="99" r="7" fill="#d4e8fb"/>
<circle cx="300" cy="440" r="250" fill="${c}"/><path d="M300 190a250 250 0 0 1 0 500a290 290 0 0 0 0-500Z" fill="#dcc798"/><rect x="28" y="390" width="54" height="110" rx="20" fill="${n}"/><rect x="518" y="390" width="54" height="110" rx="20" fill="${n}"/>
<path d="M262 194H338V270Q300 262 262 270Z" fill="${y}"/>
<ellipse cx="300" cy="462" rx="198" ry="172" fill="${n}"/><ellipse cx="300" cy="466" rx="182" ry="156" fill="${b}"/><path d="M300 310A182 156 0 0 1 300 622A220 180 0 0 0 300 310Z" fill="${B}" opacity=".55"/>
<g><ellipse cx="236" cy="446" rx="40" ry="48" fill="#fff"/><ellipse cx="364" cy="446" rx="40" ry="48" fill="#fff"/><circle cx="246" cy="438" r="25" fill="${n}"/><circle cx="374" cy="438" r="25" fill="${n}"/><circle cx="254" cy="428" r="9" fill="#fff"/><circle cx="382" cy="428" r="9" fill="#fff"/>
<path d="M192 384Q232 356 276 382M324 382Q368 356 408 384" stroke="${n}" stroke-width="13" fill="none" stroke-linecap="round"/><path d="M236 536Q306 588 374 526" stroke="${n}" stroke-width="11" fill="none" stroke-linecap="round"/><ellipse cx="182" cy="508" rx="22" ry="13" fill="#e58aa0" opacity=".8"/><ellipse cx="418" cy="508" rx="22" ry="13" fill="#e58aa0" opacity=".8"/></g>
<path d="M150 372Q190 318 262 308" stroke="#fff" stroke-width="13" stroke-linecap="round" fill="none" opacity=".75"/>
<rect y="736" width="600" height="164" fill="${n}"/><rect y="728" width="600" height="8" fill="${y}"/>${big(300, 838, 112, "FLYERS WANTED", c, 'textLength="540" lengthAdjust="spacingAndGlyphs"')}${small(300, 879, 20, "NO EXPERIENCE · BRING LUNCH", y)}`;
};

const plan = () => {
  const b = "#1c4f86",
    l = "#e9f1f5",
    o = "#ffce73";
  let grid = "";
  for (let i = 0; i <= 600; i += 30)
    grid += `<path d="M${i} 0V900" stroke="#fff" stroke-width="${i % 150 ? 0.6 : 1.4}" opacity=".18"/>`;
  for (let i = 0; i <= 900; i += 30)
    grid += `<path d="M0 ${i}H600" stroke="#fff" stroke-width="${i % 150 ? 0.6 : 1.4}" opacity=".18"/>`;
  const lab = (y, x, t, s = 1) =>
    `<path d="M${300 + s * x} ${y}H${s > 0 ? 442 : 176}" stroke="${o}" stroke-width="2.500"/><circle cx="${300 + s * x}" cy="${y}" r="5" fill="${o}"/><text x="${s > 0 ? 450 : 168}" y="${y + 8}" ${F} font-weight="600" font-size="23" fill="${l}" text-anchor="${s > 0 ? "start" : "end"}">${t}</text>`;
  return `<rect width="600" height="900" fill="${b}"/>${grid}<rect x="20" y="20" width="560" height="860" fill="none" stroke="${l}" stroke-width="4"/>
<g fill="none" stroke="${l}" stroke-width="4" stroke-linejoin="round"><path d="M300 176C326 214 340 250 344 290H256C260 250 274 214 300 176Z"/><path d="M256 290H344V660H256Z"/><path d="M256 330H344M256 506H344M256 620H344"/><path d="M268 352Q300 334 332 352V484Q300 502 268 484Z"/><path d="M268 526Q300 508 332 526V600Q300 616 268 600Z"/><path d="M286 620L278 660M314 620L322 660"/><path d="M278 660Q286 690 256 728H344Q314 690 322 660"/><path d="M256 560L186 668V716L256 664M344 560L414 668V716L344 664"/><circle cx="300" cy="262" r="14"/><path d="M300 484V526M282 502V640M318 502V640" stroke-dasharray="8 7"/></g>
<g fill="${o}" opacity=".95"><path d="M272 740Q300 836 328 740Q300 762 272 740Z"/></g><g stroke="${l}" opacity=".5" stroke-width="2"><path d="M270 420H330M270 440H330M270 460H330M270 560H330M270 578H330"/></g>
${lab(232, 28, "NOSE")}${lab(262, 14, "SOMEBODY", -1)}${lab(410, 32, "FUEL")}${lab(560, 32, "MORE FUEL", -1)}${lab(690, 24, "ENGINE")}${lab(700, 96, "FIN", -1)}${lab(790, 8, "FIRE")}
${big(300, 102, 66, "HOW A ROCKET WORKS", l, 'textLength="510" lengthAdjust="spacingAndGlyphs"')}${small(300, 138, 19, "POINTY END UP", o)}<path d="M40 852H190M40 846V858M190 846V858" stroke="${l}" stroke-width="2.500"/>${small(115, 842, 15, "NOT TO SCALE", l)}`;
};

const walk = () => {
  const o = "#ef7a3a",
    p = "#d94f55",
    u = "#7b3260",
    n = "#2a1c3f",
    c = "#f8e9cb",
    y = "#f7c14a",
    t = "#3a9a98";
  return `<rect width="600" height="900" fill="${n}"/><path d="M0 520Q300 400 600 500V900H0Z" fill="${u}"/><path d="M0 610Q300 490 600 590V900H0Z" fill="${p}"/><path d="M0 700Q300 580 600 680V900H0Z" fill="${o}"/><path d="M0 790Q300 670 600 770V900H0Z" fill="${y}"/>${stars(110, c, 470)}${sparkle(110, 300, 20, c)}${sparkle(500, 120, 24, c)}${sparkle(460, 420, 12, y)}
<circle cx="96" cy="150" r="56" fill="${c}"/><path d="M96 94a56 56 0 1 1-52 78a62 62 0 0 0 52-78Z" fill="#d8bf90"/>
<path d="M600 640C470 700 430 590 500 540C570 490 470 430 372 476" fill="none" stroke="${c}" stroke-width="9"/><path d="M600 640C470 700 430 590 500 540C570 490 470 430 372 476" fill="none" stroke="${t}" stroke-width="3" stroke-dasharray="14 12"/>
<g transform="translate(278 420) rotate(-18)"><rect x="-86" y="-66" width="172" height="150" rx="30" fill="${t}"/><path d="M-60-40Q-150-60-190-150M60-40Q150-30 206-96" stroke="${c}" stroke-width="54" stroke-linecap="round" fill="none"/><path d="M-60-40Q-150-60-190-150" stroke="#d9c597" stroke-width="16" stroke-linecap="round" fill="none" transform="translate(-6 18)"/><circle cx="-196" cy="-164" r="31" fill="${p}"/><circle cx="214" cy="-108" r="31" fill="${p}"/>
<path d="M-34 90Q-50 170-116 200M36 90Q60 170 30 246" stroke="${c}" stroke-width="62" stroke-linecap="round" fill="none"/><path d="M-116 200l-30 14M30 246l-10 34" stroke="${p}" stroke-width="62" stroke-linecap="round"/>
<path d="M-70-56H70Q86 40 64 108H-64Q-86 40-70-56Z" fill="${c}"/><path d="M20-56H70Q86 40 64 108H30Q50 20 20-56Z" fill="#d9c597"/><rect x="-38" y="0" width="76" height="46" rx="8" fill="${n}"/><circle cx="-18" cy="22" r="8" fill="${y}"/><rect x="0" y="14" width="26" height="7" fill="${p}"/><rect x="0" y="27" width="26" height="7" fill="${t}"/>
<path d="M-36-190Q-50-232-76-246M36-190Q50-232 76-246" stroke="${t}" stroke-width="12" fill="none" stroke-linecap="round"/><circle cx="-80" cy="-248" r="14" fill="${t}"/><circle cx="80" cy="-248" r="14" fill="${t}"/>
<circle cy="-122" r="88" fill="${c}"/><path d="M0-210a88 88 0 0 1 0 176a104 104 0 0 0 0-176Z" fill="#d9c597"/><ellipse cy="-116" rx="66" ry="54" fill="${n}"/><path d="M-66-116A66 54 0 0 1 66-116Q0-150-66-116Z" fill="${o}"/><path d="M-46-132Q-30-154-4-157" stroke="#fff" stroke-width="8" stroke-linecap="round" fill="none"/></g>
${big(300, 850, 116, "STEP OUTSIDE", n, 'textLength="536" lengthAdjust="spacingAndGlyphs"')}${small(300, 884, 19, "MIND THE FIRST ONE, IT'S A BIG ONE", n, 'style="letter-spacing:1.500px"')}`;
};

const POSTERS = { selene, go, orbit, flyers, plan, walk };
// Old print: a paper border, faded a little, grain, two folds and worn corners.
const svg = (
  k,
  i,
) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 940" width="640" height="940"><defs><filter id="n${i}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="${i + 3}"/><feColorMatrix values="0 0 0 0 .35  0 0 0 0 .25  0 0 0 0 .12  0 0 0 -1.600 1.050"/></filter><filter id="b${i}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".006 .01" numOctaves="3" seed="${i + 20}"/><feColorMatrix values="0 0 0 0 .75  0 0 0 0 .6  0 0 0 0 .35  0 0 0 1.500 -.55"/></filter><clipPath id="c${i}"><rect width="600" height="900"/></clipPath></defs>
<rect width="640" height="940" fill="#f1e6cc"/><g transform="translate(20 20)" clip-path="url(#c${i})">${POSTERS[
  k
]()
  .replaceAll("gl)", "gl" + i + ")")
  .replaceAll('"gl"', '"gl' + i + '"')}</g>
<rect width="640" height="940" fill="#f0c98a" opacity=".09"/><rect width="640" height="940" filter="url(#b${i})" opacity=".35"/><rect width="640" height="940" filter="url(#n${i})" opacity=".28"/>
<g opacity=".3"><path d="M0 469H640" stroke="#fff" stroke-width="2"/><path d="M0 471.500H640" stroke="#3a2a14" stroke-width="2.500"/><path d="M319 0V940" stroke="#fff" stroke-width="1.500"/><path d="M321 0V940" stroke="#3a2a14" stroke-width="2"/></g>${[
  [16, 16],
  [624, 16],
  [16, 924],
  [624, 924],
]
  .map(
    ([x, y]) =>
      `<circle cx="${x + 2}" cy="${y + 4}" r="9" fill="#000" opacity=".25"/><circle cx="${x}" cy="${y}" r="9" fill="#c9a14a"/><circle cx="${x - 3}" cy="${y - 3}" r="3" fill="#fbeec0"/>`,
  )
  .join("")}</svg>`;

const dir = mkdtempSync(join(tmpdir(), "posters-"));
const [page, shot] = [join(dir, "all.html"), join(dir, "all.png")];
writeFileSync(
  page,
  `<!doctype html><meta charset=utf8><style>body{margin:0;width:1200px;display:grid;grid-template-columns:repeat(3,400px)}svg{display:block;width:400px;height:588px}</style>` +
    Object.keys(POSTERS)
      .map((k, i) =>
        svg(k, i).replace(
          'width="640" height="940"',
          'preserveAspectRatio="none"',
        ),
      )
      .join(""),
);
execFileSync(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  [
    "--headless=new",
    `--user-data-dir=${join(dir, "chrome")}`,
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--window-size=1200,1176",
    `--screenshot=${shot}`,
    `file://${page}`,
  ],
  { stdio: "ignore", timeout: 40000 },
);
execFileSync("magick", [
  shot,
  "-quality",
  "80",
  fileURLToPath(new URL("../src/render/shack/posters.webp", import.meta.url)),
]);
rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
