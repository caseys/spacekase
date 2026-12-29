import type { UiPlugin } from "../../src/plugins/api";

export default (p: UiPlugin) => {
  const { ship, hangar, physics, screen, sound, world } = p.ctx;

  // Heard, then asked.
  ship.on("liftoff", () => void sound.play({ id: "ui_ok" }));

  // What it keeps: the stages fired, and the menu switch.
  let staged = 0;
  let boost = false;
  const setBoost = (on: boolean) => {
    boost = on;
    // A value: 20% more thrust while boost is on.
    physics.set("thrust", on ? { factor: 1.2 } : null);
    void screen.message({ text: on ? "Boost on" : "Boost off" });
  };

  // A value: a page for the screens in the cockpit (PAGES, then MORE), with a key of its own. It is said again when
  // what it shows changes (looked at four times a second, while a flight goes on).
  let said = "";
  let timer = 0;
  const page = () =>
    screen.set("cockpitPage", {
      pages: [
        {
          title: "Example",
          version: said, // painted again only when this changes
          draw(g, w, h) {
            g.textAlign = "center";
            g.fillStyle = "#8794a6";
            g.font = "600 34px ui-monospace, Menlo, monospace";
            g.fillText("STAGES FIRED", w / 2, 60);
            g.fillStyle = boost ? "#ffc56b" : "#8ff0b0";
            g.font = "700 160px ui-monospace, Menlo, monospace";
            g.fillText(String(staged), w / 2, h / 2 + 60);
          },
          keys: [
            {
              label: "BOOST",
              on: boost,
              press: () => setBoost(!boost),
            },
          ],
        },
      ],
    });
  ship.on("stage", () => {
    staged++;
  });
  ship.on("launch", () => {
    staged = 0;
    boost = false;
    physics.set("thrust", null);
    timer ||= window.setInterval(() => {
      const now = `${staged} ${boost}`;
      if (now === said) return;
      said = now;
      page();
    }, 250);
  });

  // A panel of the game's own controls, over the flight view and the map.
  let shade = "#59d2ff";
  let size = 40;
  p.panel({
    id: "dial",
    title: "Example dial",
    in: ["flight", "map"],
    about: ["How fast the ship climbs, drawn by the mod itself."],
    rows: () => [
      {
        kind: "slider",
        label: "Size",
        value: size,
        min: 20,
        max: 60,
        step: 1,
        set: (v) => {
          size = v;
        },
      },
      {
        kind: "color",
        label: "Color",
        value: shade,
        set: (hex) => {
          shade = hex;
        },
      },
    ],
    // And a box of its own: any HTML, with styles that stay in it.
    // It reads the flight a few times a second while it is open, and lets go of the timer when it closes.
    content(box) {
      box.innerHTML = `<style>p { margin: 0; color: var(--ink); font: var(--font-num) } b { display: block }</style><p><b></b>m/s up</p>`;
      const b = box.querySelector("b")!;
      const show = () => {
        b.textContent = String(Math.round(ship.figures?.climb ?? 0) || 0);
        b.style.cssText = `color: ${shade}; font-size: ${size}px`;
      };
      show();
      const every = window.setInterval(show, 250);
      return () => clearInterval(every);
    },
  });

  // One in the builder, which reads the ship being built.
  p.panel({
    id: "check",
    title: "Example checklist",
    in: ["builder"],
    rows: () => {
      const d = hangar.design;
      const need = world.bodies.find((b) => b.name === "Tellus")!.to_orbit;
      if (!d) return [{ kind: "info", text: "Nothing built yet" }];
      return [
        {
          kind: "value",
          label: "To orbit",
          value: `${d.delta_v.toFixed(0)} of ${need.toFixed(0)} m/s`,
          level: d.delta_v / need,
          tone: d.delta_v > need ? "good" : "warn",
        },
        { kind: "heading", text: "To look at" },
        ...(d.problems.length ? d.problems : ["Nothing"]).map((text) => ({
          kind: "info" as const,
          text,
        })),
      ];
    },
  });

  // News, then a value: two more rows in an engine's right-click menu, said as the menu opens.
  ship.on("partMenuFor", ({ index, part }) => {
    ship.set(
      "partMenu",
      part.engine
        ? {
            rows: {
              [index]: [
                {
                  kind: "toggle",
                  label: "Boost",
                  on: boost,
                  act: () => setBoost(!boost),
                },
                {
                  kind: "info",
                  text: `Stages fired: ${staged}`,
                },
              ],
            },
          }
        : null,
    );
  });
};
