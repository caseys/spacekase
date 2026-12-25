import type { PartsPlugin } from "../../src/plugins/api";
import { depositAt, pct } from "./deposits";

const FUEL = "isru.fuel-ore";
const OXIDIZER = "isru.oxidizer-ore";
/** The longest shaft, m; the models' "reach" clip runs this far and 0.3 m into the ground. */
const DEEP = 30;
/** kg of building material from each kg of ore: most of it is slag. */
const SMELTS = 0.25;

export default (p: PartsPlugin) => {
  p.resource("fuel-ore", { name: "Fuel ore", store: "ore" });
  p.resource("oxidizer-ore", { name: "Oxidizer ore", store: "ore" });

  // Built into processors. It swings out, then runs its shaft down until it meets the ground.
  p.module("drill", {
    settings: { rate: 40, power: 500, heat: 0 }, // kg an hour from ground that is all ore, W, and W of heat it has to be rid of
    check: (d) =>
      d.rate > 0 && d.power > 0
        ? undefined
        : "rate and power must be more than 0",
    state: () => ({
      on: false,
      sort: true,
      out: 0,
      reach: 2,
      turn: 0,
      working: 0,
    }),
    launch: (_, s) => {
      s.on = false;
      s.out = s.working = 0;
    },
    about: (d) =>
      `Its drill digs up to ${d.rate} kg of ore an hour, using ${d.power} W`,
    actions: {
      dig: {
        label: () => "Drill",
        on: (_, s) => s.on,
        run: (_, s, env, on) => {
          if (s.on !== on) env.play("legs_deploy");
          s.on = on;
        },
      },
      sort: {
        label: () => "Keep only what the tanks can use",
        on: (_, s) => s.sort,
        run: (_, s, __, on) => {
          s.sort = on;
        },
      },
    },
    // The motions and the pose are data, and `work` is asked only when what it reads has changed (src/modules/steady.ts).
    steady: {
      motions: [
        {
          move: "out",
          while: { on: true },
          seconds: { base: 5, by: "reach", per: 0.5 },
        },
        {
          spin: "turn",
          when: [{ working: { over: 0.01 } }, { on: true, out: { under: 1 } }],
          turns: 0.8,
          most: 0.1,
        },
      ],
      poses: [
        { clip: "deploy", from: "out", lo: 0, hi: 0.25 },
        {
          clip: "reach",
          from: "out",
          lo: 0.25,
          hi: 1,
          times: { key: "reach", add: 0.3, over: DEEP + 0.3 },
        },
        { clip: "spin", from: "turn", lo: 0, hi: 1 },
      ],
      work: {
        reads: {
          state: ["on", "sort"],
          bands: { out: [Number.MIN_VALUE, 1] },
          env: [
            "landed",
            "water",
            "above",
            "radius",
            "place",
            "body",
            "scientist",
            "fuelShare",
          ],
        },
      },
    },
    work(d, s, env) {
      if (!env.landed) {
        const was = s.on || s.out > 0;
        s.on = false;
        return was ? "The drill only works on the ground" : null;
      }
      const g = depositAt(env.body, env.place, env.radius);
      const ground = env.water
        ? "There is only water here"
        : g.rich < 0.01
          ? "There is no ore here"
          : `The ground here is ${pct(g.rich)} ore, ${pct(g.fuel)} of it fuel`;
      if (env.above > DEEP) {
        s.on = false;
        return `The drill is ${Math.round(env.above)} m up and reaches ${DEEP} m. Mount it lower`;
      }
      s.reach = env.above;
      if (env.water || g.rich < 0.01 || !s.on) return ground;
      if (s.out < 1) return "Drill going down";
      const rate = d.rate * (1 + 0.1 * env.scientist); // a good scientist gets more out of it
      let fuel = rate * g.rich * g.fuel;
      let oxidizer = rate * g.rich * (1 - g.fuel);
      const f = env.fuelShare;
      if (s.sort && f) {
        const whole = Math.min(fuel / f, oxidizer / (1 - f));
        fuel = whole * f;
        oxidizer = whole * (1 - f);
      }
      return {
        power: d.power,
        heat: d.heat,
        rates: { [FUEL]: fuel, [OXIDIZER]: oxidizer },
        note: `${ground}: ${(fuel + oxidizer).toFixed(1)} kg an hour`,
      };
    },
  });

  p.module("generator", {
    settings: { rate: 25, power: 3000 }, // kg of ore an hour, and the W it makes
    check: (d) =>
      d.rate > 0 && d.power > 0
        ? undefined
        : "rate and power must be more than 0",
    state: () => ({ on: false, working: 0 }),
    launch: (_, s) => {
      s.on = false;
      s.working = 0;
    },
    about: (d) =>
      `Makes up to ${d.power / 1000} kW from ${d.rate} kg of ore an hour`,
    actions: {
      run: {
        label: () => "Generator",
        on: (_, s) => s.on,
        run: (_, s, __, on) => {
          s.on = on;
        },
      },
    },
    steady: { work: { reads: { state: ["on"], env: ["fuelShare"] } } },
    work(d, s, env) {
      if (!s.on) return null;
      const f = env.fuelShare ?? 0.3;
      return {
        power: -d.power,
        rates: { [FUEL]: -d.rate * f, [OXIDIZER]: -d.rate * (1 - f) },
        note: "It keeps the battery half full",
      };
    },
  });

  // These two only say what they are: ui.ts does the mapping.
  p.module("scanner", {
    settings: { low: 15_000, high: 1.5 }, // m, and times the world's radius
    state: () => ({}),
    about: (d) => `Maps ore from orbit, ${d.low / 1000} km up or more`,
  });
  p.module("localizer", {
    settings: { tone: 0 },
    state: () => ({}),
    about: () => "Sharpens the ore map for 40 km round where it stands",
    readouts: () => [
      "Sharpens what has been scanned from orbit, for 40 km round where it stands",
    ],
  });

  p.module("processor", {
    settings: { rate: 20, power: 1000, heat: 0 }, // kg of propellant an hour, W, and W of heat
    check: (d) =>
      d.rate > 0 && d.power > 0
        ? undefined
        : "rate and power must be more than 0",
    state: () => ({ on: false, smelt: false, working: 0 }),
    launch: (_, s) => {
      s.on = s.smelt = false;
      s.working = 0;
    },
    about: (d) =>
      `Makes up to ${d.rate} kg of propellant or ${d.rate * SMELTS} kg of building material an hour, using ${d.power} W`,
    actions: {
      make: {
        label: () => "Make propellant",
        on: (_, s) => s.on,
        run: (_, s, __, on) => {
          s.on = on;
        },
      },
      smelt: {
        label: () => "Make building material",
        on: (_, s) => s.smelt,
        run: (_, s, __, on) => {
          s.smelt = on;
        },
      },
    },
    steady: {
      work: {
        reads: {
          state: ["on", "smelt"],
          env: ["fuelShare", "landed", "place", "body", "radius"],
        },
      },
    },
    work(d, s, env) {
      const f = env.fuelShare;
      const fuel = s.on && f !== null;
      if (!fuel && !s.smelt)
        return s.on ? "No tank here takes propellant" : null;
      // Both at once share it. Material is made of either ore: as the drill brings them up, which is as the tanks take them where there are any.
      const each = d.rate / (fuel && s.smelt ? 2 : 1);
      const ore = (fuel ? each : 0) + (s.smelt ? each : 0);
      const g = env.landed && depositAt(env.body, env.place, env.radius);
      const of = f ?? (g && g.rich >= 0.01 ? g.fuel : 0.5);
      return {
        power: d.power,
        heat: d.heat,
        rates: {
          [FUEL]: -ore * of,
          [OXIDIZER]: -ore * (1 - of),
          ...(fuel && { propellant: each }),
          ...(s.smelt && { material: each * SMELTS }),
        },
        note: [
          fuel && `These tanks take ${pct(of)} fuel, ${pct(1 - of)} oxidizer`,
          s.smelt && "Building material goes into the crates",
        ]
          .filter(Boolean)
          .join(". "),
      };
    },
  });
};
