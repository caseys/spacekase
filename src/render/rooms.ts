import {
  Fn,
  If,
  float,
  hash,
  mix,
  smoothstep,
  step,
  vec3,
  vec4,
} from "three/tsl";

/**
 * Rooms behind windows, without any: a box is thought up behind each pane, and where the look through the glass meets
 * its walls, floor or ceiling takes a few sums, no loop and no picture ("interior mapping"). As the way one looks runs
 * straight over a flat wall, the corners of the wall carry it and the card fills in the rest. Far off every window has
 * one look for all of it, through its middle: so it still changes along a front and up it, and nothing flickers.
 */

/** One of these, each as likely, for x from 0 to 1. */
export const oneOf = (x: any, ...of: any[]) =>
  of.reduce((a, b, i) => mix(a, b, step(i / of.length, x)));

interface Window {
  /** Whether there is any window here to look through, and whether rooms are wanted at all. */ on: any;
  /** m from the room's lower left corner, as seen from outside. */ at: any;
  /** m: how wide and high it is. */ size: any;
  /** The way one looks: along the wall, up, into the room (any length). */ look: any;
  /** Where in the pane, 0 to 1 each way. */ pane: any;
  /** How much of the room's width and height a pixel covers. */ blur: any;
  /** A number of its own, 0 to 1. */ own: any;
  /** What it looks like where there are no rooms. */ plain: any;
}

/** xyz: what is seen by day; w: how bright it is there with the lamp on, 0 to 1. */
export const room = (w: Window): any =>
  Fn(() => {
    const seen: any = vec4(w.plain, 0.7).toVar();
    const blur = w.blur.toVar(); // (out here: how it differs from pixel to pixel can't be asked inside)
    If(w.on, () => {
      const r = (k: number): any => hash(w.own.mul(977).add(k));
      const fine = smoothstep(0.22, 0.07, blur).toVar();
      const at: any = mix(w.size.mul(0.5), w.at, fine).toVar();
      const into = w.look.z.max(w.look.length().mul(0.04));
      const go = w.look.xy.div(into).toVar(); // m sideways and up for each m into the room
      const deep = r(1).mul(2.5).add(3).toVar();
      const to: any = mix(at, w.size.sub(at), step(0, go)).div(
        go.abs().max(1e-4),
      );
      const t = to.x.min(to.y).min(deep).toVar();
      const back = step(deep, t.add(1e-3));
      const level = step(to.y, to.x); // floor or ceiling, not a side
      const above = step(0, go.y);

      const paint = oneOf(
        r(2),
        vec3(0.42, 0.39, 0.34),
        vec3(0.35, 0.36, 0.37),
        vec3(0.4, 0.35, 0.29),
        vec3(0.3, 0.34, 0.37),
      );
      const flat = mix(vec3(0.2, 0.16, 0.12), vec3(0.46, 0.45, 0.43), above);
      const c: any = mix(
        mix(paint.mul(0.75), flat, level),
        paint,
        back,
      ).toVar();
      const lit = mix(
        mix(0.62, mix(0.42, 1, above), level),
        0.82,
        back,
      ).toVar();
      // Something stands in it: a cupboard, a table, a sofa.
      const stands = deep.mul(0.6);
      const p: any = at.add(go.mul(stands));
      const middle = w.size.x.mul(r(3).mul(0.6).add(0.2));
      const thing = step(stands, t)
        .mul(step(p.x.sub(middle).abs(), w.size.x.mul(0.2)))
        .mul(step(p.y, w.size.y.mul(r(4).mul(0.4).add(0.15))))
        .mul(fine);
      c.mulAssign(thing.mul(0.6).oneMinus());
      lit.mulAssign(thing.mul(0.65).oneMinus());
      // By day the light comes in by the window and does not get far.
      c.mulAssign(float(0.26).div(t.mul(0.35).add(1)));

      // A blind let down part of the way, or curtains at the sides, right behind the glass.
      const soft = blur.add(0.004);
      const down = step(0.45, r(5)).mul(r(6)).mul(0.75);
      const blind = smoothstep(
        soft.negate(),
        soft,
        w.pane.y.sub(down.oneMinus()),
      ).mul(step(0.01, down));
      const drawn = step(0.7, r(7)).mul(r(8).mul(0.12).add(0.1));
      const curtain = smoothstep(
        soft.negate(),
        soft,
        w.pane.x.sub(0.5).abs().sub(float(0.5).sub(drawn)),
      ).mul(step(0.01, drawn));
      const cloth: any = blind.max(curtain);
      const stuff: any = mix(
        vec3(0.2, 0.19, 0.172),
        vec3(0.13, 0.145, 0.16),
        r(9),
      );
      // The flatter one looks at glass, the more of the sky is in it.
      const steep: any = into.div(w.look.length()).clamp(0, 1).oneMinus();
      const sky: any = steep.mul(steep).mul(steep).mul(0.75).add(0.06);
      const color: any = mix(mix(c, stuff, cloth), vec3(0.13, 0.19, 0.26), sky);
      seen.assign(
        vec4(color, mix(lit, float(0.45), cloth).mul(sky.mul(0.5).oneMinus())),
      );
    });
    return seen;
  })();
