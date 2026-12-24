import * as THREE from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { boothHum, boothSound } from "../audio/booth";
import type { Ship } from "../ui/shipPicker";
import type { Act } from "./cockpitPages";
import {
  Consoles,
  type Board as Plate,
  type Deck,
  type DeckPress,
  type Item,
} from "./consoles";
import { mergeAll } from "./merge";
import { Board, type Target } from "./vrPanel";

/** What the booth asks of the game. */
export interface BoothHost {
  ships(): Ship[];
  /** The name of the ship that stands where the next would be launched from, where that is, and whether it can be sat in (null: none). */
  standing(): { name: string; where: string; cabin: boolean } | null;
  site(): string;
  /** To the next launch site, where there are several. */
  nextSite: (() => void) | null;
  /** Put this one on the pad in place of what stands there; done when it is there, or isn't coming. */
  roll(s: Ship): Promise<void>;
  /** Into the ship on the pad, or, where nobody can sit in it, launch it from here. */
  board(): void;
  builder(): void;
  /** As the cockpits' own. */
  sound(of: "key" | "glass"): void;
}

const BLUE = "#7cc7ff";
const GREEN = "#8ff0b0";
const AMBER = "#ffc56b";
const RED = "#ff6b55";
const INK = "#e2e7ec";
const DIM = "#8d97a3";
const key = (
  x: number,
  y: number,
  label: string,
  act: string,
  tint = BLUE,
  w = 0.125,
  h = 0.055,
): Item => ({
  kind: "key",
  x,
  y,
  w,
  h,
  label,
  act: act as Act,
  tint,
});
/** The console's plate, in the cockpits' own make (consoles.ts). at: right, up, ahead of the eye, m. */
const PLATE: Plate & { at: [number, number, number] } = {
  id: "ships",
  w: 0.84,
  h: 0.56,
  at: [0, -0.44, 0.66],
  hood: true,
  items: [
    key(-0.325, -0.14, "PAGE -", "back"),
    key(-0.185, -0.14, "PAGE +", "on"),
    key(-0.255, -0.215, "BUILDER", "builder", AMBER, 0.265),
    { kind: "frame", x: 0.17, y: -0.177, w: 0.46, h: 0.17, tint: GREEN },
  ],
};
/** From a cockpit's axes (its pilot's right −X, ahead +Y, up −Z) to a standing person's (right +X, up +Y, ahead −Z). */
const UPRIGHT = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 0, -1),
  new THREE.Vector3(0, -1, 0),
);
const ROWS = 7;
const EYE = 1.45;
/** How far ahead of the player the ship stands (main.ts puts them there), m. */
const AHEAD = Math.hypot(14, 9);

/**
 * The booth at the pad, in VR: a console with the list of ships and a button to board, and a chair. A ship that is chosen
 * comes out on the pad in front of it. Where a world has a proper mission control, that can be the same plate in a better room.
 */
export class PadBooth {
  readonly group = new THREE.Group();
  /** All that goes up and down with the player's eyes: the console. */
  private readonly desk = new THREE.Group();
  private readonly consoles: Consoles;
  private readonly ships = new Board(0.8, 0.335, 1600, 670);
  private readonly sill = new THREE.Object3D();
  /** The console's top edge, over its heading, for messages to stand on. */
  readonly ledge = { o: this.sill, up: 0.335 / 2 + 0.12 };
  private readonly sign = new Board(0.62, 0.075, 1240, 150);
  private readonly go = new Board(0.42, 0.125, 1008, 300);
  /** Where the ship will be, while one is on its way. */
  private readonly coming = new THREE.Group();
  private readonly says = new Board(7, 1.6, 1120, 256);
  private readonly chair = new THREE.Group();
  private all: Ship[] = [];
  private filled = false;
  /** The ship on the pad, the one chosen, the one put there from here, and the one on its way. */
  private here = -1;
  private at = -1;
  private page = 0;
  private last: Ship | null = null;
  private rolling: Ship | null = null;
  private high = EYE;
  private t = 0;

  constructor(private readonly host: BoothHost) {
    const trim = new THREE.MeshStandardMaterial({
      color: 0x24262a,
      roughness: 0.55,
      metalness: 0.2,
    });
    const metal = new THREE.MeshStandardMaterial({
      color: 0x8a9099,
      roughness: 0.45,
      metalness: 0.4,
    });
    const body = new THREE.MeshStandardMaterial({
      color: 0x565c66,
      roughness: 0.6,
      metalness: 0.1,
    });
    const cloth = new THREE.MeshStandardMaterial({
      color: 0x8a3b22,
      roughness: 0.85,
    });
    const glow = new THREE.MeshBasicMaterial({ color: 0x58c8ff });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });

    // The plate with its keys.
    this.consoles = new Consoles(
      [PLATE],
      [0, 0, 0],
      new THREE.Object3D(),
      trim,
      metal,
      1500,
      () => 0,
    );
    this.consoles.group.traverse((o) => {
      if ((o as THREE.Light).isLight) o.visible = false;
    }); // (one more light would change every shader in the world)
    const turned = new THREE.Group();
    turned.matrixAutoUpdate = false;
    turned.matrix.copy(UPRIGHT);
    turned.add(this.consoles.group);
    this.desk.add(turned);
    const still = new THREE.Group();
    const face = new THREE.Group();
    {
      const p = PLATE;
      const g = face;
      const [x, y, d] = p.at;
      const pos = new THREE.Vector3(x, y, -d);
      g.position.copy(pos);
      g.quaternion.setFromRotationMatrix(
        new THREE.Matrix4().lookAt(
          new THREE.Vector3(),
          pos,
          new THREE.Vector3(0, 1, 0),
        ),
      );
      this.desk.add(g);
      // Its cabinet: the side of it drawn, then drawn out as wide as the plate. d: away from the player.
      const far = Math.hypot(x, d);
      const lean = Math.atan2(-y, far);
      const back = 0.04;
      const at = (up: number) =>
        [
          far + up * Math.sin(lean) + back * Math.cos(lean),
          y + up * Math.cos(lean) - back * Math.sin(lean),
        ] as const;
      const [lx, ly] = at(-p.h / 2 - 0.01);
      const [ux, uy] = at(p.h / 2 + 0.01);
      const floor = -EYE - 0.4;
      const s = new THREE.Shape(
        [
          [lx, ly],
          [ux, uy],
          [ux + 0.07, uy - 0.04],
          [ux + 0.07, floor],
          [lx + 0.16, floor],
          [lx + 0.16, ly - 0.2],
          [lx, ly - 0.06],
        ].map(([a, b]) => new THREE.Vector2(a, b)),
      );
      const box = new THREE.Mesh(
        new THREE.ExtrudeGeometry(s, {
          depth: p.w + 0.01,
          bevelEnabled: true,
          bevelSize: 0.008,
          bevelThickness: 0.008,
          bevelSegments: 2,
        })
          .translate(0, 0, -p.w / 2 - 0.005)
          .rotateY(Math.PI / 2)
          .rotateY(-Math.atan2(x, d)),
        body,
      );
      still.add(box);
      const step = new THREE.Mesh(
        new THREE.BoxGeometry(p.w * 0.9, 0.012, 0.012)
          .translate(0, ly - 0.14, -(lx + 0.15))
          .rotateY(-Math.atan2(x, d)),
        glow,
      ); // a strip of light under its lip
      still.add(step);
    }
    this.desk.add(still);
    mergeAll(still);
    const screen = (b: Board, on: THREE.Group, y: number) => {
      b.mesh.position.set(0, y, 0.008);
      on.add(b.mesh);
      const { width, height } = b.mesh.geometry.parameters;
      const rim = new THREE.Mesh(
        new RoundedBoxGeometry(width + 0.016, height + 0.016, 0.01, 2, 0.004),
        trim,
      );
      rim.position.set(0, y, 0.002);
      on.add(rim);
    };
    screen(this.ships, face, 0.095);
    this.sill.rotation.y = Math.PI;
    this.ships.mesh.add(this.sill);
    this.sign.mesh.position.set(0, 0.35, 0.02);
    face.add(this.sign.mesh);
    this.go.mesh.position.set(0.17, -0.177, 0.006);
    face.add(this.go.mesh);

    // The booth round it: a deck, a rail behind, a mast with a lamp. No roof: the rocket is up there.
    const base = new THREE.Group();
    const put = (
      g: THREE.BufferGeometry,
      m: THREE.Material,
      x = 0,
      y = 0,
      z = 0,
    ) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      base.add(o);
      return o;
    };
    put(new THREE.CylinderGeometry(1.5, 1.54, 0.05, 48), body, 0, 0, 0);
    put(
      new THREE.TorusGeometry(1.46, 0.012, 6, 64).rotateX(Math.PI / 2),
      glow,
      0,
      0.026,
      0,
    );
    for (let x = -1.2; x <= 1.21; x += 0.3) {
      const l = Math.sqrt(1.38 ** 2 - x * x) * 2;
      put(new THREE.BoxGeometry(0.012, 0.004, l), trim, x, 0.026, 0);
    }
    const behind = (r: number, y: number, t: number, m: THREE.Material) =>
      put(
        new THREE.TorusGeometry(r, t, 8, 40, Math.PI * 1.1)
          .rotateX(Math.PI / 2)
          .rotateY(Math.PI * 0.05),
        m,
        0,
        y,
        0,
      );
    behind(1.42, 0.98, 0.022, metal);
    behind(1.42, 0.55, 0.014, metal);
    for (let i = 0; i <= 6; i++) {
      const a = -0.05 * Math.PI + (i / 6) * 1.1 * Math.PI;
      put(
        new THREE.CylinderGeometry(0.018, 0.018, 0.98, 10),
        metal,
        Math.cos(a) * 1.42,
        0.49,
        Math.sin(a) * 1.42,
      );
    }
    put(
      new THREE.CylinderGeometry(0.03, 0.04, 2.9, 12),
      metal,
      1.28,
      1.45,
      0.62,
    );
    put(
      new THREE.CylinderGeometry(0.012, 0.012, 1.15, 8)
        .rotateZ(Math.PI / 2)
        .rotateY(0.46),
      metal,
      0.78,
      2.86,
      0.37,
    );
    put(
      new RoundedBoxGeometry(0.34, 0.05, 0.12, 2, 0.015),
      trim,
      0.3,
      2.84,
      0.13,
    );
    put(new THREE.BoxGeometry(0.3, 0.008, 0.09), lampMat, 0.3, 2.812, 0.13);
    put(
      new THREE.SphereGeometry(0.2, 20, 8, 0, Math.PI * 2, 0, 0.9).rotateX(2.2),
      metal,
      1.28,
      2.75,
      0.62,
    );
    mergeAll(base);
    // The chair.
    const seatPart = (
      g: THREE.BufferGeometry,
      m: THREE.Material,
      x: number,
      y: number,
      z: number,
    ) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      this.chair.add(o);
    };
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      seatPart(
        new THREE.BoxGeometry(0.3, 0.03, 0.045)
          .translate(0.15, 0, 0)
          .rotateY(a),
        metal,
        0,
        0.07,
        0,
      );
      seatPart(
        new THREE.SphereGeometry(0.03, 10, 8),
        trim,
        Math.cos(a) * 0.3,
        0.055,
        -Math.sin(a) * 0.3,
      );
    }
    seatPart(
      new THREE.CylinderGeometry(0.028, 0.035, 0.36, 12),
      metal,
      0,
      0.26,
      0,
    );
    seatPart(
      new RoundedBoxGeometry(0.5, 0.04, 0.48, 2, 0.015),
      trim,
      0,
      0.45,
      0,
    );
    seatPart(
      new RoundedBoxGeometry(0.47, 0.08, 0.46, 3, 0.03),
      cloth,
      0,
      0.5,
      0,
    );
    seatPart(
      new RoundedBoxGeometry(0.46, 0.6, 0.07, 3, 0.03).rotateX(0.14),
      cloth,
      0,
      0.88,
      0.26,
    );
    seatPart(
      new RoundedBoxGeometry(0.48, 0.62, 0.03, 2, 0.012).rotateX(0.14),
      trim,
      0,
      0.88,
      0.31,
    );
    seatPart(
      new RoundedBoxGeometry(0.06, 0.3, 0.03, 2, 0.01),
      metal,
      0,
      0.56,
      0.27,
    );
    for (const k of [-1, 1]) {
      seatPart(
        new RoundedBoxGeometry(0.06, 0.035, 0.3, 2, 0.012),
        trim,
        k * 0.28,
        0.7,
        0.04,
      );
      seatPart(
        new THREE.CylinderGeometry(0.012, 0.012, 0.23, 8),
        metal,
        k * 0.28,
        0.57,
        0.1,
      );
    }
    mergeAll(this.chair);
    // Rings that climb where the ship is coming, and its name.
    for (let i = 0; i < 3; i++) {
      this.coming.add(
        new THREE.Mesh(
          new THREE.TorusGeometry(2.6, 0.05, 6, 48).rotateX(Math.PI / 2),
          glow,
        ),
      );
    }
    this.says.mesh.position.y = 5;
    this.coming.add(this.says.mesh);
    this.coming.position.z = -AHEAD;
    this.coming.visible = false;
    this.group.add(base, this.desk, this.chair, this.coming);
    this.fit(EYE);
  }

  /** For a person whose eyes are this high, standing or sitting. */
  fit(eye: number) {
    const was = this.chair.position.x;
    this.high = Math.max(0.95, Math.min(1.75, eye));
    const sits = this.high < 1.28;
    this.chair.position.set(sits ? 0 : 0.35, 0.025, sits ? 0.1 : 0.82);
    this.chair.rotation.y = sits ? 0 : -0.5;
    if (this.filled && was !== this.chair.position.x) {
      boothSound("chair", this.chair.getWorldPosition(new THREE.Vector3()));
    }
  }

  // ---- What is on the screens -----------------------------------------------------------------------
  private get ship(): Ship | undefined {
    return this.all[this.at];
  }
  private open() {
    this.filled = true;
    this.all = this.host.ships().filter((s) => !s.gone && s.craft.parts.length);
    this.look();
    this.show(Math.max(0, this.here));
  }
  private look() {
    const s = this.host.standing();
    const mine =
      this.last &&
      this.all.findIndex(
        (x) =>
          x.own === this.last!.own && x.craft.name === this.last!.craft.name,
      );
    this.here = !s
      ? -1
      : mine !== null && mine >= 0
        ? mine
        : this.all.findIndex((x) => x.craft.name === s.name);
  }
  close() {
    this.filled = false;
    this.group.removeFromParent();
  }
  private show(i: number) {
    this.at = i;
    this.page = Math.floor(i / ROWS);
  }

  /** Choose a ship: it comes out on the pad, unless it can't fly. */
  private pick(i: number) {
    const s = this.all[i];
    if (!s || this.rolling) return;
    this.at = i;
    if (i === this.here || s.off) return;
    this.rolling = s;
    const was = this.last;
    void this.host.roll(s).finally(() => {
      this.rolling = null;
      if (this.host.standing()?.name === s.craft.name) this.last = s;
      else this.last = was;
      this.look();
      if (this.filled && this.here >= 0) this.show(this.here);
    });
  }
  private act(a: string) {
    if (a === "back") this.page = Math.max(0, this.page - 1);
    else if (a === "on")
      this.page = Math.min(
        Math.ceil(this.all.length / ROWS) - 1,
        this.page + 1,
      );
    else if (a === "builder" && !this.rolling) this.host.builder();
  }

  // ---- The controllers -------------------------------------------------------------------------------
  readonly targets: Target[] = [
    (ray) => {
      const h = ray.intersectObjects(this.consoles.hits, false)[0];
      const on = h && (h.object.userData.press as () => DeckPress)();
      return h
        ? {
            far: h.distance,
            press: () => {
              if (on.on === "deck") {
                const a = this.consoles.press((on as { i: number }).i);
                if (a) {
                  this.host.sound("key");
                  this.act(a);
                }
              }
            },
          }
        : null;
    },
    ...[this.ships, this.go].map((b): Target => (ray) => {
      const a = b.aim(ray);
      return (
        a && {
          far: a.far,
          press: () => {
            if (b.pointing) {
              if (b === this.go) boothSound("button");
              else this.host.sound("glass");
            }
            a.press();
          },
        }
      );
    }),
  ];

  update(dt: number) {
    if (!this.filled) this.open();
    this.look();
    this.t += dt;
    const k = 1 - Math.exp(-dt * 12);
    this.desk.position.y +=
      (this.high - this.desk.position.y) * (this.desk.position.y ? k : 1);
    boothHum(this.go.mesh.getWorldPosition(new THREE.Vector3()));
    if ((this.coming.visible = !!this.rolling)) {
      this.coming.children.slice(0, 3).forEach((o, i) => {
        const u = (this.t * 0.35 + i / 3) % 1;
        o.position.y = u * 9;
        o.scale.setScalar(1 - u * 0.4);
      });
      const dots = ".".repeat(1 + (Math.floor(this.t * 2) % 3));
      const b = this.says;
      const name = this.rolling.craft.name;
      b.draw(name + dots, () => {
        b.text(name, 560, 92, 92, "#fff", 1060, true, "center");
        b.text(`Rolling out${dots}`, 400, 188, 62, AMBER);
      });
    }
    this.consoles.update(
      dt,
      (): Deck => ({ num: {}, lit: {}, text: {}, clock: [] }),
      false,
    );
    this.drawSign();
    this.drawShips();
    this.drawGo();
    for (const b of [this.ships, this.go]) b.settle();
  }

  private drawSign() {
    const b = this.sign;
    const at = this.host.site();
    b.draw(at, () => {
      b.text("CHOOSE A SHIP", 40, 78, 62, AMBER, 660, true);
      b.text(at, 1200, 78, 48, INK, 480, false, "right");
    });
  }
  private drawShips() {
    const b = this.ships;
    const { all, at, page, here, rolling } = this;
    const where = this.host.standing()?.where ?? "";
    const s = this.ship;
    const pages = Math.max(1, Math.ceil(all.length / ROWS));
    const other = this.host.nextSite;
    b.draw(
      [at, page, here, where, all.length, rolling?.craft.name, !!other].join(),
      () => {
        b.tag("SHIPS", 34, 48, 34, BLUE);
        b.text(`${page + 1} / ${pages}`, 780, 48, 32, DIM, 200, true, "right");
        all.slice(page * ROWS, (page + 1) * ROWS).forEach((x, n) => {
          const i = page * ROWS + n;
          const y = 88 + n * 81;
          b.button(
            "",
            26,
            y,
            764,
            74,
            rolling ? null : () => this.pick(i),
            i === at ? "on" : "plain",
            () => {
              b.text(
                x.craft.name,
                50,
                y + 38,
                38,
                x.off ? "#7d8b9c" : INK,
                470,
                true,
              );
              b.text(
                x === rolling
                  ? "ROLLING OUT"
                  : i === here
                    ? where
                    : x.dv
                      ? `${(x.dv / 1000).toFixed(1)} km/s`
                      : "",
                768,
                y + 38,
                28,
                x === rolling || i === here ? AMBER : DIM,
                230,
                true,
                "right",
              );
            },
          );
        });
        if (!s) return;
        b.text(s.craft.name, 840, 62, 60, "#fff", 730, true);
        const y = b.wrap(s.about, 840, 138, 36, "#c9d5e3", 730, 7);
        const state: [string, string] = rolling
          ? ["ROLLING OUT", AMBER]
          : s.off
            ? ["CAN'T LAUNCH", RED]
            : here === at
              ? [`${where}, READY`, GREEN]
              : ["NOT OUT YET", DIM];
        b.tag(state[0], 840, Math.max(y + 24, 500), 32, state[1]);
        if (other)
          b.button(
            "NEXT LAUNCH SITE",
            1180,
            560,
            390,
            84,
            rolling ? null : other,
          );
      },
    );
  }
  private drawGo() {
    const b = this.go;
    const on = this.host.standing();
    const sits = on?.cabin ?? true;
    const can = !!on && !this.rolling;
    b.draw(`${sits} ${can}`, () =>
      b.button(
        "",
        12,
        12,
        984,
        276,
        can ? () => this.host.board() : null,
        "on",
        () => {
          b.text(
            sits ? "BOARD SHIP" : "LAUNCH FROM HERE",
            504,
            sits ? 152 : 122,
            sits ? 120 : 84,
            can ? GREEN : "#5d6b7d",
            940,
            true,
            "center",
          );
          if (!sits)
            b.text(
              "This one has no cockpit",
              504,
              208,
              48,
              can ? INK : "#5d6b7d",
              900,
              false,
              "center",
            );
        },
      ),
    );
  }
}
