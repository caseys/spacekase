import * as THREE from "three/webgpu";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { shiny } from "./shine";
import type { PartDef } from "../vessel/catalog";

/**
 * Other surfaces a model's file has for its versions ("looks"): made only when a ship wears them, as a part may have many and
 * each has pictures of its own.
 */
export class Wardrobe {
  private worn = new Map<string, THREE.Material>();
  private coming = new Map<string, Promise<void>>();
  constructor(private parser: GLTF["parser"]) {}
  /** Every other surface this version needs is here. */
  has = (d: PartDef) =>
    Object.entries(d.looks ?? {}).every(([a, b]) => this.worn.has(`${a}>${b}`));
  async fetch(d: PartDef): Promise<void> {
    await Promise.all(
      Object.entries(d.looks ?? {}).map(([was, is]) => {
        const key = `${was}>${is}`;
        const p = this.coming.get(key) ?? this.one(key, was, is);
        this.coming.set(key, p);
        return p;
      }),
    );
  }
  private async one(key: string, was: string, is: string) {
    const at: number = (this.parser.json.materials ?? []).findIndex(
      (m: { name?: string }) => m.name === is,
    );
    const it: THREE.Material = await (
      at < 0
        ? Promise.reject(new Error("there is none"))
        : this.parser.getDependency("material", at)
    ).catch((e: unknown) => {
      console.warn(`A model's material "${is}" failed to load`, e);
      return new THREE.MeshStandardMaterial();
    });
    this.worn.set(key, shiny(it.clone()));
  }
  /** Puts on what is here; the rest stays as it was. */
  put(body: THREE.Object3D, d: PartDef) {
    const of = (m: THREE.Material) => {
      const look = lookOf(m);
      const x = this.worn.get(`${look}>${d.looks?.[look]}`);
      return x ? instead(x, m) : m;
    };
    body.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh)
        m.material = Array.isArray(m.material)
          ? m.material.map(of)
          : of(m.material);
    });
  }
  materials = () => [...this.worn.values()];
}

/** What a surface is swapped by: a name of its own if the file gives it one, as several may be called the same. */
const lookOf = (m: THREE.Material): string => m.userData.look ?? m.name;
/** Paints and lights go by the name of what it stands in for; and it is drawn as the loader has set that up for its shapes. */
function instead(x: THREE.Material, was: THREE.Material) {
  x.name = was.name;
  x.vertexColors = was.vertexColors;
  const a = x as THREE.MeshStandardMaterial;
  const b = was as THREE.MeshStandardMaterial;
  a.flatShading = b.flatShading;
  if (a.normalScale && b.normalScale)
    a.normalScale.y = Math.abs(a.normalScale.y) * Math.sign(b.normalScale.y);
  return x;
}

/** Pieces that stand another way in this version. */
export function lay(body: THREE.Object3D, lie: NonNullable<PartDef["lie"]>) {
  body.traverse((o) => {
    const n: string = o.userData.name ?? o.name;
    if (!Object.hasOwn(lie, n)) return;
    const x = lie[n];
    o.position.set(...x.at);
    o.quaternion.set(...x.turn);
    o.scale.set(...x.size);
  });
}
