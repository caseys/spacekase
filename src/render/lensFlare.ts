import * as THREE from "three/webgpu";

/**
 * Sun lens flare as a screen-space overlay (DOM, screen blend; no GPU pass): a warm bloom and an
 * anamorphic streak on the sun, and coloured ghosts strung along the line from the sun through the
 * screen centre. Fades as the sun nears the screen edge, behind a body, or (dimmer) in air.
 */
interface Ghost {
  el: HTMLDivElement;
  k: number;
}

const GHOSTS: [number, number, string, number][] = [
  // [position along sun→centre (0 = sun, 1 = centre, 2 = mirrored), size vmin, colour, strength]
  [0.32, 5, "120, 200, 255", 0.35],
  [0.58, 2.6, "255, 200, 120", 0.5],
  [0.86, 8, "150, 255, 190", 0.22],
  [1.18, 3.6, "200, 140, 255", 0.4],
  [1.45, 13, "110, 170, 255", 0.16],
  [1.72, 4.4, "255, 150, 110", 0.32],
  [2.05, 7, "170, 120, 255", 0.2],
];

export class LensFlare {
  private readonly root = document.createElement("div");
  private readonly bloom = document.createElement("div");
  private readonly streak = document.createElement("div");
  private readonly ring = document.createElement("div");
  private readonly ghosts: Ghost[] = [];
  private readonly v = new THREE.Vector3();

  constructor() {
    Object.assign(this.root.style, {
      position: "fixed",
      inset: "0",
      pointerEvents: "none",
      zIndex: "1",
      mixBlendMode: "screen",
      overflow: "hidden",
      opacity: "0",
      transition: "opacity 0.1s linear", // (the cabin's shade is looked at now and then: cockpit.ts)
    });
    const base = (el: HTMLDivElement, css: Partial<CSSStyleDeclaration>) => {
      Object.assign(el.style, {
        position: "absolute",
        left: "0",
        top: "0",
        borderRadius: "50%",
        willChange: "transform",
        ...css,
      });
      this.root.appendChild(el);
    };
    base(this.bloom, {
      width: "46vmin",
      height: "46vmin",
      marginLeft: "-23vmin",
      marginTop: "-23vmin",
      background:
        "radial-gradient(closest-side, rgba(255,246,225,.75), rgba(255,214,160,.28) 22%, rgba(255,180,120,.08) 55%, transparent)",
    });
    base(this.streak, {
      width: "90vw",
      height: "6px",
      marginLeft: "-45vw",
      marginTop: "-3px",
      borderRadius: "3px",
      filter: "blur(1px)",
      background:
        "linear-gradient(90deg, transparent, rgba(140,190,255,.12) 25%, rgba(220,235,255,.55) 50%, rgba(140,190,255,.12) 75%, transparent)",
    });
    base(this.ring, {
      width: "52vmin",
      height: "52vmin",
      marginLeft: "-26vmin",
      marginTop: "-26vmin",
      background:
        "radial-gradient(closest-side, transparent 86%, rgba(255,120,120,.10) 89%, rgba(255,240,140,.10) 91%, rgba(120,255,170,.10) 93%, rgba(120,170,255,.10) 95%, rgba(190,120,255,.08) 97%, transparent)",
    });
    for (const [k, size, rgb, a] of GHOSTS) {
      const el = document.createElement("div");
      // Ghosts read like aperture reflections: a soft disc with a slightly brighter rim.
      base(el, {
        width: `${size}vmin`,
        height: `${size}vmin`,
        marginLeft: `${-size / 2}vmin`,
        marginTop: `${-size / 2}vmin`,
        background: `radial-gradient(closest-side, rgba(${rgb},${a * 0.35}) 0%, rgba(${rgb},${a * 0.25}) 70%, rgba(${rgb},${a * 0.6}) 88%, transparent)`,
      });
      this.ghosts.push({ el, k });
    }
    document.body.appendChild(this.root);
  }

  hide() {
    this.root.style.opacity = "0";
  }

  /** visible 0..1 (0: the sun is behind a body); space 0 in thick air .. 1 in space. */
  update(
    camera: THREE.PerspectiveCamera,
    sunDir: THREE.Vector3,
    visible: number,
    space: number,
  ) {
    const fwd = camera.getWorldDirection(this.v.set(0, 0, 0)).dot(sunDir);
    let a = 0;
    let x = 0;
    let y = 0;
    if (visible > 0 && fwd > 0.05) {
      const p = this.v
        .copy(camera.position)
        .addScaledVector(sunDir, 1e6)
        .project(camera);
      const edge = Math.max(Math.abs(p.x), Math.abs(p.y));
      a =
        visible *
        (1 - THREE.MathUtils.smoothstep(edge, 0.85, 1.3)) *
        (0.35 + 0.65 * space);
      x = (p.x * 0.5 + 0.5) * innerWidth;
      y = (0.5 - p.y * 0.5) * innerHeight;
    }
    this.root.style.opacity = a.toFixed(3);
    if (a <= 0.002) return;
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    const at = (el: HTMLElement, px: number, py: number) => {
      el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    };
    at(this.bloom, x, y);
    at(this.streak, x, y);
    at(this.ring, x, y);
    for (const g of this.ghosts)
      at(g.el, x + (cx - x) * g.k, y + (cy - y) * g.k);
  }
}
