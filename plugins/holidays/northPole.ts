import type * as THREE from "three/webgpu";
import type { ModCtx, UiPlugin, WorldObject } from "../../src/plugins/api";

/** The home planet, and its north pole (planet-fixed): sea ice, so the village brings its own snow to stand on. */
const spot = { body: 0, place: [0, 1, 0] as [number, number, number] };
/** m above the ice for the village; and how near a ship is when it is drawn: from farther it is less than a pixel. */
const STANDS = 1.2;
const NEAR = 60_000;
/** The star, m: absurdly big, nearly half as far from its middle to its points as the planet's own radius. Its foot (the bottom of its cone, 1.07 of that below its middle) stays put whatever its size. */
const STAR_R = 575_000;
const STAR_FOOT = 769_500;
const STAR_UP = STAR_FOOT + 1.07 * STAR_R;
/** How wide its shine is, radians: the same from any distance, as a star's is. */
const SHINE = 0.03;

/** Santa's village on the pole, and right above it an enormous star, off the top of a Christmas tree. Only for looks: it pulls at nothing. Call it once a second. */
export function northPole(p: UiPlugin, christmas: () => boolean) {
  const { three } = p;
  let village: WorldObject | null = null;
  let star: WorldObject | null = null;

  /** It is night all December up there: the village is lit by its own lamps, with no light the rest of the world has to be drawn with. */
  function lit(m: THREE.Object3D) {
    const { vertexColor, vec3 } = three.TSL;
    const light = new three.MeshBasicMaterial({
      vertexColors: true,
      transparent: true, // (drawn after the snow it lies on)
      blending: three.AdditiveBlending,
      depthWrite: false,
    });
    const done = new Map<THREE.Material, THREE.Material>();
    m.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const was = mesh.material as THREE.MeshStandardMaterial | undefined;
      if (was?.name === "light") mesh.material = light;
      if (was?.name !== "plain") return;
      let own = done.get(was);
      if (!own) {
        const n = new three.MeshStandardNodeMaterial({
          vertexColors: true,
          roughness: was.roughness,
          side: was.side,
        });
        n.color.copy(was.color);
        n.emissiveNode = vertexColor().rgb.mul(vec3(0.3, 0.19, 0.1));
        done.set(was, (own = n));
      }
      mesh.material = own;
    });
    return m;
  }
  function shine() {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const glow = (w: number, h: number, much: number) => {
      g.save();
      g.translate(64, 64);
      g.scale(w, h);
      const r = g.createRadialGradient(0, 0, 0, 0, 0, 64);
      r.addColorStop(0, `rgba(255,250,225,${much})`);
      r.addColorStop(0.25, `rgba(255,222,130,${much * 0.35})`);
      r.addColorStop(1, "rgba(255,190,70,0)");
      g.fillStyle = r;
      g.fillRect(-64, -64, 128, 128);
      g.restore();
    };
    glow(0.35, 0.35, 1);
    glow(1, 0.05, 1); // four points, as on a card
    glow(0.05, 1, 1);
    const s = new three.Sprite(
      new three.SpriteMaterial({
        map: new three.CanvasTexture(c),
        blending: three.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: false,
      }),
    );
    s.scale.setScalar(SHINE);
    return s;
  }
  /** Its glow, with a size, m: the shine is for when the star itself is far off. */
  function halo() {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d")!;
    const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    r.addColorStop(0, "rgba(255,225,140,0.6)");
    r.addColorStop(0.25, "rgba(255,205,100,0.35)");
    r.addColorStop(0.45, "rgba(255,185,70,0.14)");
    r.addColorStop(0.7, "rgba(255,170,50,0.04)");
    r.addColorStop(1, "rgba(255,160,40,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 256, 256);
    const s = new three.Sprite(
      new three.SpriteMaterial({
        map: new three.CanvasTexture(c),
        blending: three.AdditiveBlending,
        depthWrite: false,
      }),
    );
    s.scale.setScalar(STAR_R * 5);
    return s;
  }
  /** The star off the top of a Christmas tree: gold, five points, a ridge down each, and the cone it sits on the tree with. */
  function topper() {
    const rim = Array.from({ length: 10 }, (_, i) => {
      const r = STAR_R * (i % 2 ? 0.42 : 1);
      const a = (i * Math.PI) / 5;
      return [Math.sin(a) * r, Math.cos(a) * r, 0];
    });
    const thick = STAR_R * 0.3;
    const at = rim.flatMap((p, i) => {
      const next = rim[(i + 1) % 10];
      return [
        ...[0, 0, thick, ...next, ...p],
        ...[0, 0, -thick, ...p, ...next],
      ];
    });
    const shape = new three.BufferGeometry();
    shape.setAttribute("position", new three.Float32BufferAttribute(at, 3));
    // Every point is light on one side of its ridge and dark on the other, whichever way it turns: it shines by itself.
    const [light, dark] = [0xffe680, 0xd98a0c].map((c) =>
      new three.Color(c).toArray(),
    );
    shape.setAttribute(
      "color",
      new three.Float32BufferAttribute(
        rim.flatMap((_, i) =>
          Array.from({ length: 6 }, (_, k) =>
            (i % 2 === 0) === k < 3 ? light : dark,
          ).flat(),
        ),
        3,
      ),
    );
    const gold = new three.MeshStandardMaterial({
      color: 0xffc933,
      emissive: 0xffa510,
      emissiveIntensity: 0.4,
      roughness: 0.35,
    });
    const cone = new three.Mesh(
      new three.CylinderGeometry(STAR_R * 0.1, STAR_R * 0.2, STAR_R * 0.7, 16),
      gold,
    );
    cone.position.y = -STAR_R * 0.72;
    return new three.Group().add(
      new three.Mesh(
        shape,
        new three.MeshBasicMaterial({ vertexColors: true }),
      ),
      cone,
      shine(),
      halo(),
    );
  }

  return (ctx: ModCtx) => {
    if (!christmas()) {
      village?.remove();
      star?.remove();
      village = star = null;
      return;
    }
    const f = ctx.flight;
    const home = ctx.world.bodies.find((b) => b.id === spot.body);
    if (!f || !home) return;
    if (!village) {
      const m = ctx.model("village.glb");
      if (m)
        village = ctx.addObject(lit(m), {
          from: "spot",
          spot: { ...spot, mark: "🎄 Santa's Village" },
          east: 0,
          north: 0,
          up: STANDS,
        });
    }
    if (!star) {
      star = ctx.addObject(topper(), {
        from: "spot",
        spot,
        east: 0,
        north: 0,
        up: STAR_UP,
      });
      star.motion = { turn: { heading: 0.05 } };
    }
    if (village)
      village.hidden =
        f.body !== spot.body ||
        Math.hypot(...home.pole.map((x, i) => f.r[i] - x * home.radius)) > NEAR;
  };
}
