/**
 * What three.js does for every object before it draws it, done with less work: the same nodes are updated, the same
 * numbers compared and the same buffers written, so the picture is the same. three 0.187 does all of it anew for every
 * draw of a material with a node in it, which is all of ours; this keeps, for each shader and each buffer, a short list of
 * what can have changed. three stays as it is installed: its methods are stood in for here, and vite.config.ts holds
 * a print of the ones that are, so that a build stops when three has changed them.
 */
import * as THREE from "three/webgpu";

const { OBJECT, FRAME, RENDER } = THREE.NodeUpdateType;
const plain = THREE.Node.prototype;

// What is kept for each of three's own things is kept on the thing itself, as `kept`: a look into a WeakMap of thousands
// costs more than what it is asked for, and three makes some twenty of them for a draw.

// ---- Uniforms: compared with what was written last, and what changed goes up in one piece ----

const enum Kind {
  Number,
  Vector2,
  Vector3,
  Vector4,
  Color,
  Matrix3,
  Matrix4,
}
const KINDS: [string, Kind][] = [
  ["isNumberUniform", Kind.Number],
  ["isVector2Uniform", Kind.Vector2],
  ["isVector3Uniform", Kind.Vector3],
  ["isVector4Uniform", Kind.Vector4],
  ["isColorUniform", Kind.Color],
  ["isMatrix3Uniform", Kind.Matrix3],
  ["isMatrix4Uniform", Kind.Matrix4],
];
/** One group of uniforms: whose value stands where in its buffer. */
interface Layout {
  /** (A clone of a group takes its layout along, which is not its own.) */
  of: any;
  buffer: Float32Array;
  nodes: { value: any }[];
  kinds: Kind[];
  at: number[];
  /** The buffer, seen as what each is: floats or whole numbers. */
  out: (Float32Array | Int32Array | Uint32Array)[];
  /** What was written last, as it was given. */
  was: Float64Array;
  range: { start: number; count: number };
}

function layout(group: any): Layout {
  const buffer: Float32Array = group.buffer, // (makes it, and gives each uniform its place)
    ints = new Int32Array(buffer.buffer),
    uints = new Uint32Array(buffer.buffer);
  return (group.layout = {
    of: group,
    buffer,
    nodes: group.uniforms.map((u: any) => u.nodeUniform.node),
    kinds: group.uniforms.map((u: any) => {
      const kind = KINDS.find(([is]) => u[is]);
      if (!kind) throw new Error(`A uniform of a kind not known: ${u.name}`);
      return kind[1];
    }),
    at: group.uniforms.map((u: any) => u.offset),
    out: group.uniforms.map((u: any) => {
      const type: string = u.getType();
      return /^(int|ivec\d)$/.test(type)
        ? ints
        : /^(uint|uvec\d)$/.test(type)
          ? uints
          : buffer;
    }),
    was: Float64Array.from(buffer),
    range: { start: 0, count: 0 },
  });
}

/** Stands in for UniformsGroup.update(). */
function updateGroup(this: any): boolean {
  let l: Layout = this.layout;
  if (
    l === undefined ||
    l.of !== this ||
    l.buffer !== this._buffer ||
    l.nodes.length !== this.uniforms.length
  )
    l = layout(this);
  const { nodes, kinds, at, out, was } = l;
  let from = -1,
    to = 0;
  for (let i = 0; i < nodes.length; i++) {
    const v = nodes[i].value,
      k = at[i];
    let n = 0;
    switch (kinds[i]) {
      case Kind.Number: {
        const x = +v;
        if (was[k] !== x) {
          out[i][k] = was[k] = x;
          n = 1;
        }
        break;
      }
      case Kind.Vector2:
        if (was[k] !== v.x || was[k + 1] !== v.y) {
          const o = out[i];
          o[k] = was[k] = v.x;
          o[k + 1] = was[k + 1] = v.y;
          n = 2;
        }
        break;
      case Kind.Vector3:
        if (was[k] !== v.x || was[k + 1] !== v.y || was[k + 2] !== v.z) {
          const o = out[i];
          o[k] = was[k] = v.x;
          o[k + 1] = was[k + 1] = v.y;
          o[k + 2] = was[k + 2] = v.z;
          n = 3;
        }
        break;
      case Kind.Vector4:
        if (
          was[k] !== v.x ||
          was[k + 1] !== v.y ||
          was[k + 2] !== v.z ||
          was[k + 3] !== v.w
        ) {
          const o = out[i];
          o[k] = was[k] = v.x;
          o[k + 1] = was[k + 1] = v.y;
          o[k + 2] = was[k + 2] = v.z;
          o[k + 3] = was[k + 3] = v.w;
          n = 4;
        }
        break;
      case Kind.Color:
        if (was[k] !== v.r || was[k + 1] !== v.g || was[k + 2] !== v.b) {
          const o = l.buffer;
          o[k] = was[k] = v.r;
          o[k + 1] = was[k + 1] = v.g;
          o[k + 2] = was[k + 2] = v.b;
          n = 3;
        }
        break;
      case Kind.Matrix3: // (three numbers and a gap, three times)
        if (matrix(v.elements, 9, was, l.buffer, k, 3)) n = 11;
        break;
      case Kind.Matrix4:
        if (matrix(v.elements, 16, was, l.buffer, k, 4)) n = 16;
        break;
    }
    if (n > 0) {
      if (from < 0) from = k;
      to = k + n;
    }
  }
  if (from < 0) return false;
  l.range.start = from;
  l.range.count = to - from;
  this._updateRanges.push(l.range);
  return true;
}

/** Writes the n numbers of a matrix, `wide` in each column, columns four apart. False: it is as it was. */
function matrix(
  e: ArrayLike<number>,
  n: number,
  was: Float64Array,
  out: Float32Array,
  k: number,
  wide: number,
) {
  const gap = 4 - wide;
  let i = 0;
  for (let j = k, c = 0; i < n; i++, j++) {
    if (was[j] !== e[i]) break;
    if (++c === wide) {
      c = 0;
      j += gap;
    }
  }
  if (i === n) return false;
  for (let i = 0, j = k, c = 0; i < n; i++, j++) {
    out[j] = was[j] = e[i];
    if (++c === wide) {
      c = 0;
      j += gap;
    }
  }
  return true;
}

// ---- Nodes: those that are updated once a picture are looked at once a picture ----

const enum Way {
  /** Once a frame or a render, by itself: `maps` says when it last was. */
  Once,
  /** For every object. */
  Each,
  /** Whether a picture lies upside down, on WebGL: one for every picture a shader reads. */
  Flip,
  /** Never. */
  None,
  /** As three does it. */
  Three,
}
interface Step {
  node: any;
  type: string;
  way: Way;
  maps: { renderId: number; frameId: number };
  /** Flip: the node of the picture. */
  picture: any;
}
interface Steps {
  all: Step[];
  /** Without those that are updated once. */
  each: Step[];
  /** The turn in which all were last seen to. */
  turn: number;
}

function steps(state: any, frame: any): Steps {
  const flips = new Map<unknown, unknown>();
  for (const g of state.bindings)
    for (const b of g.bindings) {
      const base = b.textureNode?.getBase?.();
      if (base?._flipYUniform) flips.set(base._flipYUniform, base);
    }
  const all = state.updateNodes.map((node: any): Step => {
    const type = node.updateType,
      own =
        node.getUpdateType === plain.getUpdateType &&
        node.updateReference === plain.updateReference,
      picture = flips.get(node);
    const way = !own
      ? Way.Three
      : type === FRAME || type === RENDER
        ? Way.Once
        : type !== OBJECT
          ? Way.None
          : picture
            ? Way.Flip
            : Way.Each;
    return {
      node,
      type,
      way,
      maps: way === Way.Once ? frame._getMaps(frame.updateMap, node) : null,
      picture,
    };
  });
  return {
    all,
    each: all.filter((s: Step) => s.way !== Way.Once && s.way !== Way.None),
    turn: -1,
  };
}

function flip(s: Step) {
  const t = s.picture.value;
  s.node.value =
    t.isRenderTargetTexture === true ||
    t.isFramebufferTexture === true ||
    t.isDepthTexture === true ||
    (t.flipY === true && t.image instanceof ImageBitmap);
}

/** One step as NodeFrame.updateNode() does it. False: it wants to be asked again. */
function take(s: Step, frame: any): boolean {
  const { node, maps } = s;
  switch (s.way) {
    case Way.Once: {
      const id = s.type === FRAME ? "frameId" : "renderId";
      if (maps[id] === frame[id]) return true;
      if (node.update(frame) === false) return false;
      maps[id] = frame[id];
      return true;
    }
    case Way.Each:
      node.update(frame);
      return true;
    case Way.Flip:
      flip(s);
      return true;
    case Way.Three:
      frame.updateNode(node);
  }
  return true;
}

function nodesFaster(nodes: any) {
  /** Goes up when another frame or render has its turn: one within another ends the first one's, which begins anew after it. */
  let turn = 0,
    renderId = -1,
    frameId = -1;
  const newTurn = (frame: any) => {
    if (frame.renderId === renderId && frame.frameId === frameId) return;
    renderId = frame.renderId;
    frameId = frame.frameId;
    turn++;
  };
  nodes.updateForRender = (object: any) => {
    const frame = nodes.getNodeFrameForRender(object),
      state = object.getNodeBuilderState();
    newTurn(frame);
    let plan: Steps | undefined = state.kept;
    if (plan?.turn === turn) {
      for (const s of plan.each) {
        if (s.way === Way.Flip) flip(s);
        else if (s.way === Way.Each) s.node.update(frame);
        else frame.updateNode(s.node);
      }
      return;
    }
    if (
      plan?.all.length !== state.updateNodes.length ||
      plan!.all.some((s) => s.node.updateType !== s.type)
    )
      state.kept = plan = steps(state, frame);
    const now = turn;
    let done = true;
    for (const s of plan!.all) if (!take(s, frame)) done = false;
    plan!.turn = done ? now : -1;
  };
  const compute = nodes.updateForCompute;
  nodes.updateForCompute = (node: any) => {
    newTurn(nodes.nodeFrame);
    compute.call(nodes, node);
  };
  nodes.updateGroup = (group: any) => {
    const { groupNode } = group;
    if (groupNode.updateType === OBJECT) return true;
    let seen = group.seen;
    // (a clone takes this along too)
    if (seen?.of !== group)
      seen = group.seen = { of: group, version: undefined };
    if (seen.version === groupNode.version) return false;
    seen.version = groupNode.version;
    return true;
  };
}

// ---- Bindings: a picture that is the one it was asks for nothing ----

interface Group {
  length: number;
  /** What has pictures alone and uniforms. Of anything else, three sees to all. */
  simple: boolean;
  pictures: any[];
  uniforms: any[];
}

function bindingsFaster(bindings: any) {
  const { nodes, backend } = bindings,
    done = new WeakSet<object>();
  const sorted = (group: any): Group => {
    const all: any[] = group.bindings,
      uniforms = all.filter((b) => b.isUniformBuffer),
      pictures = all.filter((b) => b.isSampler && b.textureNode);
    for (const b of uniforms) {
      if (!b.isNodeUniformsGroup) continue;
      // UniformsGroup itself, which three keeps to itself.
      let P = Object.getPrototypeOf(b);
      while (!Object.hasOwn(P, "updateByType")) P = Object.getPrototypeOf(P);
      if (!done.has(P)) {
        done.add(P);
        P.update = updateGroup;
      }
    }
    return (group.kept = {
      length: all.length,
      simple: uniforms.length + pictures.length === all.length,
      pictures,
      uniforms,
    });
  };
  const same = (b: any) => {
    const t = b.textureNode.value;
    return (
      t === b._texture && t.version === b.version && t.isStorageTexture !== true
    );
  };
  const update = bindings._update;
  bindings._update = (group: any, all: any) => {
    let g: Group | undefined = group.kept;
    if (g?.length !== group.bindings.length) g = sorted(group);
    if (!g!.simple || !g!.pictures.every(same))
      return update.call(bindings, group, all);
    for (const b of g!.uniforms) {
      if (!nodes.updateGroup(b)) continue;
      if (b.update()) backend.updateBinding(b);
      if (b.updateRanges.length > 0) b.clearUpdateRanges();
    }
  };
  bindings.updateForRender = (o: any) => {
    if (!o.bound) {
      bindings.getForRender(o); // (makes them)
      o.bound = true;
    }
    const all = o.getBindings();
    for (const group of all) bindings._update(group, all);
  };
}

// ---- Shapes: looked at again when one of their buffers has a new version, or any has been thrown away ----

interface Shape {
  geometry: any;
  attributes: any;
  index: any;
  indirect: any;
  thrown: number;
  buffers: any[];
  kept: any[];
}

function shapesFaster(geometries: any) {
  const { attributes, backend } = geometries;
  const same = (o: any, s: Shape | undefined) => {
    if (
      s?.thrown !== attributes.disposeVersion ||
      s!.geometry !== o.geometry ||
      s!.attributes !== o.attributes ||
      s!.index !== o.geometry.index ||
      s!.indirect !== o.geometry.indirect ||
      o.material.wireframe === true
    )
      return false;
    const { buffers, kept } = s!;
    for (let i = 0; i < buffers.length; i++)
      if (
        kept[i].version < buffers[i].version ||
        buffers[i].usage === THREE.DynamicDrawUsage
      )
        return false;
    return true;
  };
  const update = geometries.updateForRender;
  geometries.updateForRender = (o: any) => {
    if (same(o, o.shape)) return;
    update.call(geometries, o);
    const { index, indirect } = o.geometry;
    const buffers = o
      .getAttributes()
      .map((a: any) => backend.getBufferAttribute(a));
    if (index) buffers.push(index);
    if (indirect) buffers.push(indirect);
    o.shape = {
      geometry: o.geometry,
      attributes: o.attributes,
      index,
      indirect,
      thrown: attributes.disposeVersion,
      buffers,
      kept: buffers.map((b: any) => attributes.get(b)),
    };
  };
}

// ---- What is drawn: found again by the object, not by four maps one in the other ----

function objectsFaster(objects: any, nodes: any) {
  const { renderer } = objects;
  const make = objects.createRenderObject;
  objects.createRenderObject = (...a: any[]) => {
    const made = make.apply(objects, a),
      { object, onDispose } = made;
    made.pass = a[10];
    (object.drawn ??= []).push(made);
    made.onDispose = () => {
      object.drawn = object.drawn.filter((o: any) => o !== made);
      onDispose();
    };
    return made;
  };
  /** Nothing about it asks for a shader to be made anew (RenderObject.needsUpdate, whose answer is kept while what it is made of is the same). */
  const same = (o: any) => {
    const { asked } = o,
      { contextNode } = renderer,
      surroundings =
        o.material.isShadowPassMaterial === true
          ? 0
          : nodes.getCacheKey(o.scene, o.lightsNode),
      eyes = o.camera.isArrayCamera ? o.camera.cameras.length : 0;
    if (
      asked?.surroundings === surroundings &&
      asked.eyes === eyes &&
      asked.shaded === o.object.receiveShadow &&
      asked.contextNode === contextNode &&
      asked.version === contextNode.version &&
      asked.key === o.initialNodesCacheKey &&
      (o.clippingContext === null ||
        o.clippingContext.cacheKey === o.clippingContextCacheKey)
    )
      return true;
    const was = o.clippingContextCacheKey;
    if (o.needsUpdate) {
      o.clippingContextCacheKey = was; // (it marks it as seen; three is to find it as it was)
      return false;
    }
    o.asked = {
      surroundings,
      eyes,
      shaded: o.object.receiveShadow,
      contextNode,
      version: contextNode.version,
      key: o.initialNodesCacheKey,
    };
    return true;
  };
  const get = objects.get;
  objects.get = (
    object: any,
    material: any,
    scene: any,
    camera: any,
    lights: any,
    context: any,
    clipping: any,
    pass: any,
  ) => {
    const source = renderer._currentSourceMaterial;
    if (object.drawn)
      for (const o of object.drawn) {
        if (
          o.material !== material ||
          o.context !== context ||
          o.lightsNode !== lights ||
          o._sourceMaterial !== source ||
          o.pass !== pass
        )
          continue;
        o.camera = camera;
        o.updateClipping(clipping);
        if (
          o.version === material.version &&
          o.sourceMaterialVersion === (source?.version ?? 0) &&
          !o.needsGeometryUpdate &&
          same(o)
        )
          return o;
        break;
      }
    return get.call(
      objects,
      object,
      material,
      scene,
      camera,
      lights,
      context,
      clipping,
      pass,
    );
  };
}

// ---- WebGL: where each buffer and picture of an object is bound ----

function bindingFaster(backend: any) {
  const { gl, state } = backend;
  state.bindBufferBase = (target: number, index: number, buffer: unknown) => {
    // (by number: three makes a text of the two for every one of them. It binds uniforms alone in this way.)
    if (target !== gl.UNIFORM_BUFFER) throw new Error("Not a uniform buffer");
    const bound = state.currentBoundBufferBases;
    if (bound[index] === buffer) return false;
    gl.bindBufferBase(target, index, buffer);
    bound[index] = buffer;
    return true;
  };
  backend._bindUniforms = (
    bindings: any[] & { kept?: { buffer: boolean; kept: any }[] },
  ) => {
    let list = bindings.kept;
    if (!list) {
      list = bindings
        .flatMap((g) => g.bindings)
        .filter((b) => b.isUniformBuffer || b.isSampledTexture)
        .map((b) => ({ buffer: !!b.isUniformBuffer, kept: backend.get(b) }));
      bindings.kept = list;
    }
    let buffers = 0,
      slot: number = gl.TEXTURE0;
    for (const { buffer, kept } of list)
      if (buffer)
        state.bindBufferBase(gl.UNIFORM_BUFFER, buffers++, kept.bufferGPU);
      else state.bindTexture(kept.glTextureType, kept.textureGPU, slot++);
  };
  // (what three calls a vertex array: which buffers a shape is drawn from)
  const { vertexArrayUtils } = backend,
    { getVAO, releaseVAO } = vertexArrayUtils,
    all = backend.renderer._attributes;
  vertexArrayUtils.getVAO = (o: any, attributes: any, index: any) => {
    const v = o.vertices;
    if (
      v?.thrown === all.disposeVersion &&
      v.attributes === attributes &&
      v.index === index
    )
      return v.vao;
    const vao = getVAO.call(vertexArrayUtils, o, attributes, index);
    // (one that is also written by the graphics chip has two buffers, which take turns)
    o.vertices = attributes.some((a: any) =>
      Array.isArray(backend.get(backend.getBufferAttribute(a)).buffers),
    )
      ? undefined
      : { thrown: all.disposeVersion, attributes, index, vao };
    return vao;
  };
  vertexArrayUtils.releaseVAO = (o: any) => {
    o.vertices = undefined;
    releaseVAO.call(vertexArrayUtils, o);
  };
}

/** WebGL has one pipeline for what is drawn, once and for all. */
function pipelinesFaster(pipelines: any) {
  const { updateForRender, isReady } = pipelines;
  pipelines.updateForRender = (o: any) => {
    if (!o.ready) updateForRender.call(pipelines, o);
  };
  pipelines.isReady = (o: any) => (o.ready ||= isReady.call(pipelines, o));
}

// ---- A texture thrown away: what is drawn with it is bound again ----

/**
 * three binds anew only for what it takes to have changed: its material, its place. A shadow map made another size has
 * another texture under the same name, and what else reads it kept the thrown one (a headset's WebGL: the console full of
 * errors on another quality). So after any has gone, each thing has its bindings looked at before it is next drawn.
 * Its own numbers first: for one that stands still three doesn't ask for them anew, the nodes hold another thing's, and
 * those would be written into this one's buffers, to stay there.
 */
function boundAnew(bindings: any, backend: any) {
  let thrown = 0;
  const { destroyTexture, draw } = backend;
  backend.destroyTexture = (texture: any, isDefault: boolean) => {
    thrown++;
    destroyTexture.call(backend, texture, isDefault);
  };
  backend.draw = (o: any, info: any) => {
    if (o.thrown !== thrown) {
      o.thrown = thrown;
      bindings.nodes.updateForRender(o);
      bindings.updateForRender(o);
    }
    draw.call(backend, o, info);
  };
}

/** For a renderer that has been started. */
export function refreshFaster(renderer: THREE.WebGPURenderer) {
  const r = renderer as any;
  objectsFaster(r._objects, r._nodes);
  nodesFaster(r._nodes);
  bindingsFaster(r._bindings);
  shapesFaster(r._geometries);
  boundAnew(r._bindings, r.backend);
  if (!r.backend.isWebGLBackend) return;
  bindingFaster(r.backend);
  pipelinesFaster(r._pipelines);
}
