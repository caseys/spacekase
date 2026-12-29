import {
  float,
  floor,
  fract,
  hash,
  instanceIndex,
  mix,
  mx_noise_float,
  smoothstep,
  step,
  vec2,
  vec3,
} from "three/tsl";

type Node = any;

/**
 * What the blocks of a city are laid with, all of it flat: paving, gardens, parks with paths, ponds, parking lots with
 * their cars, playing fields, squares and fields with crops (the kinds of terrain/cityLayout.ts). p: m from the middle, size: the block, m.
 * near: 0 where small things are too far off to be told apart. dry: how much snow stays on it.
 */
export function plotLook(
  kind: Node,
  p: Node,
  size: Node,
  near: Node,
  soft: Node,
): { color: Node; dry: Node; rough: Node } {
  const is = (k: number) => step(k - 0.5, kind).mul(step(kind, k + 0.5));
  const over = (x: Node, at: Node) =>
    smoothstep(soft.negate(), soft, x.sub(at)); // 1 past it
  const line = (x: Node, half: number) => over(x.abs(), half).oneMinus();
  const own = float(instanceIndex).mul(1.7);
  const patch: Node = mx_noise_float(vec3(p.x.mul(0.06), p.y.mul(0.06), own));
  const away: Node = size.mul(0.5).sub(p.abs()); // m in from each side
  const rim = away.x.min(away.y);

  const paving = vec3(0.27, 0.26, 0.245);
  const grass = mix(
    vec3(0.1, 0.16, 0.05),
    vec3(0.17, 0.21, 0.08),
    patch.mul(0.5).add(0.5),
  );
  const gravel = vec3(0.36, 0.32, 0.25);
  const part: Node = p.div(size);
  const short = size.x.min(size.y);
  // From corner to corner; a big one has a round as well.
  const path = line(part.x.abs().sub(part.y.abs()).mul(short), 1.4)
    .max(
      line(part.length().sub(0.3).mul(short), 1.3).mul(
        step(150, size.x.add(size.y)),
      ),
    )
    .mul(near);
  const park = mix(grass, gravel, path);

  // A pond of no particular shape, shallow at the edge, with a path round it.
  const shore: Node = p
    .div(size)
    .length()
    .mul(2.5)
    .add(patch.mul(0.35))
    .sub(0.78)
    .mul(size.x.min(size.y).mul(0.4)); // about m outside the water
  const water = over(shore, 0).oneMinus();
  const pool = mix(
    vec3(0.012, 0.05, 0.07),
    vec3(0.05, 0.13, 0.12),
    smoothstep(-7, 0, shore),
  );
  const round = line(shore.sub(3.5), 0.9).mul(near);
  const pond = mix(mix(grass, gravel, round), pool, water);

  // Parking: two rows of places to a lane, some of them taken.
  const tar = vec3(0.06, 0.062, 0.066).mul(patch.mul(0.25).add(1));
  const lanes = fract(p.y.div(17).add(0.5)).sub(0.5).mul(17); // m from the line between two rows
  const bay = p.x.div(2.7);
  const inRow = step(lanes.abs(), 5.2).mul(over(rim, 3));
  const marks = line(fract(bay).sub(0.5).abs().sub(0.5).mul(2.7), 0.07).max(
    line(lanes, 0.07),
  );
  const place: Node = vec2(
    floor(bay),
    floor(p.y.div(17).add(0.5)).mul(2).add(step(0, lanes)),
  );
  const who: Node = hash(
    place.x.add(200).add(place.y.add(40).mul(977)).add(own.mul(31)),
  );
  const cx: Node = fract(bay).sub(0.5).mul(2.7).abs();
  const cy: Node = lanes.abs().sub(2.7).abs();
  const car = over(cx, 0.88)
    .max(over(cy, 2.05))
    .oneMinus()
    .mul(step(who, 0.62));
  const glass = over(cx, 0.72)
    .max(line(cy.sub(0.95), 0.4).oneMinus())
    .oneMinus();
  const hue: Node = fract(who.mul(37));
  const coat = mix(
    mix(vec3(0.55, 0.56, 0.57), vec3(0.06, 0.07, 0.09), step(0.35, hue)),
    mix(vec3(0.42, 0.05, 0.04), vec3(0.05, 0.14, 0.34), step(0.82, hue)),
    step(0.64, hue),
  );
  const parked = mix(
    mix(tar, vec3(0.5, 0.49, 0.44), marks.mul(0.8)),
    mix(coat, vec3(0.02, 0.025, 0.03), glass),
    car,
  );
  const parking = mix(tar, parked, inRow.mul(near));

  // A field to play on, mown in stripes, with its lines.
  const half: Node = size.mul(0.5).sub(6);
  const inside = half.sub(p.abs());
  const within = step(0, inside.x.min(inside.y));
  const mown = mix(
    vec3(0.09, 0.19, 0.05),
    vec3(0.12, 0.24, 0.07),
    step(0.5, fract(p.x.div(9))),
  );
  const lines = line(inside.x.min(inside.y).sub(0.4), 0.14)
    .max(line(p.x, 0.14))
    .max(line(p.length().sub(7), 0.14))
    .max(line(p.x.abs().sub(half.x.sub(8)).max(p.y.abs().sub(10)), 0.14))
    .mul(near);
  const field = mix(grass, mix(mown, vec3(0.62, 0.64, 0.6), lines), within);

  // A square: big slabs, two tones of them in rings about a round basin.
  const ring = step(0.5, fract(p.length().div(9)));
  const slabs = line(fract(p.x.div(3)).sub(0.5).mul(3), 0.05).max(
    line(fract(p.y.div(3)).sub(0.5).mul(3), 0.05),
  );
  const basin = over(p.length(), 4.6).oneMinus();
  const square = mix(
    mix(
      mix(vec3(0.34, 0.3, 0.25), vec3(0.25, 0.23, 0.22), ring),
      vec3(0.16, 0.15, 0.14),
      slabs.mul(near).mul(0.6),
    ),
    mix(vec3(0.04, 0.14, 0.16), vec3(0.4, 0.38, 0.34), over(p.length(), 4)),
    basin,
  );

  // Crops: up to four fields, unevenly cut, each with its own, in rows that run its own way; a hedge between and around.
  const cut = vec2(hash(own.add(3)), hash(own.add(4)))
    .sub(0.5)
    .mul(0.5)
    .mul(size);
  const over0: Node = vec2(step(cut.x, p.x), step(cut.y, p.y));
  const lot: Node = hash(over0.x.add(over0.y.mul(2)).add(own.mul(7)).add(60));
  const crop = mix(
    mix(vec3(0.33, 0.26, 0.1), vec3(0.09, 0.15, 0.04), step(0.28, lot)),
    mix(vec3(0.15, 0.105, 0.065), vec3(0.16, 0.2, 0.07), step(0.78, lot)),
    step(0.56, lot),
  );
  const runs: Node = mix(p.x, p.y, step(0.5, fract(lot.mul(13))));
  const wheels = line(fract(runs.div(18)).sub(0.5).mul(18), 0.7);
  const furrows = step(0.5, fract(runs.div(2.4)))
    .sub(0.5)
    .mul(near);
  const sown = crop.mul(
    patch
      .mul(0.3)
      .add(furrows.mul(0.22))
      .sub(wheels.mul(smoothstep(6, 1.5, soft)).mul(0.25))
      .add(1),
  );
  const between = p.sub(cut).abs();
  const hedge = line(rim.min(between.x).min(between.y), 1.8);
  const crops = mix(sown, vec3(0.05, 0.085, 0.03), hedge);

  const wet = is(3)
    .mul(water)
    .max(is(6).mul(over(p.length(), 4).oneMinus()));
  const color = [grass, park, pond, parking, field, square, crops].reduce(
    (sum: Node, look: Node, k) => mix(sum, look, is(k + 1)),
    paving,
  );
  return {
    color,
    // Ice shows through, and lots are cleared.
    dry: patch
      .mul(0.5)
      .add(0.5)
      .mul(mix(float(1), float(0.35), wet))
      .mul(mix(float(1), float(0.15), is(4))),
    rough: mix(float(0.95), float(0.12), wet),
  };
}
