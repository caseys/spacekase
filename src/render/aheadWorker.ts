/**
 * Builds the pipelines it is sent and throws them away: what counts is that the system keeps the work (ahead.ts). Safari's
 * engine only finishes one when something is drawn with it, so a few pixels are, of nothing.
 */

/** A pipeline as data. rest: its description, without what is made for one device alone. */
export interface Picture {
  vertex: string;
  fragment?: string;
  groups: unknown[];
  rest: GPURenderPipelineDescriptor;
}
export type Job = Picture | { kernel: string; groups: unknown[] };

// (TypeScript has the names of WebGPU's types, not of its flags.)
declare const GPUBufferUsage: Record<"UNIFORM" | "STORAGE" | "VERTEX", number>;
declare const GPUTextureUsage: Record<
  "TEXTURE_BINDING" | "STORAGE_BINDING" | "RENDER_ATTACHMENT",
  number
>;

let device: Promise<GPUDevice | undefined>;
async function open(
  features: GPUFeatureName[],
  limits: Record<string, number>,
) {
  const adapter = await (navigator.gpu as GPU | undefined)?.requestAdapter();
  return adapter?.requestDevice({
    requiredFeatures: features,
    requiredLimits: limits,
  });
}
async function build(job: Job) {
  const { groups } = job;
  const d = await device;
  if (!d) return;
  const layouts = groups.map((entries) =>
    d.createBindGroupLayout({ entries: entries as GPUBindGroupLayoutEntry[] }),
  );
  const layout = d.createPipelineLayout({ bindGroupLayouts: layouts });
  const made: (GPUBuffer | GPUTexture)[] = [];
  const buffer = (usage: number, size = 65536) => {
    const b = d.createBuffer({ size, usage });
    made.push(b);
    return b;
  };
  const view = (
    format: GPUTextureFormat,
    usage: number,
    dimension: GPUTextureViewDimension = "2d",
    sampleCount = 1,
  ) => {
    const layers = dimension.startsWith("cube") ? 6 : 1;
    const t = d.createTexture({
      size: [4, 4, layers],
      dimension: dimension === "3d" ? "3d" : "2d",
      format,
      usage,
      sampleCount,
    });
    made.push(t);
    return t.createView({ dimension });
  };
  /** Something empty of the kind asked for. */
  const stand = (e: GPUBindGroupLayoutEntry): GPUBindingResource => {
    if (e.buffer)
      return {
        buffer:
          (e.buffer.type ?? "uniform") === "uniform"
            ? buffer(GPUBufferUsage.UNIFORM)
            : buffer(GPUBufferUsage.STORAGE, 1 << 18),
      };
    if (e.sampler)
      return d.createSampler(
        e.sampler.type === "comparison" ? { compare: "less" } : {},
      );
    if (e.storageTexture)
      return view(
        e.storageTexture.format,
        GPUTextureUsage.STORAGE_BINDING,
        e.storageTexture.viewDimension,
      );
    const { sampleType, viewDimension, multisampled } = e.texture ?? {};
    const format =
      sampleType === "depth"
        ? "depth32float"
        : sampleType === "uint"
          ? "rgba8uint"
          : sampleType === "sint"
            ? "rgba8sint"
            : "rgba8unorm";
    return view(
      format,
      GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      viewDimension,
      multisampled ? 4 : 1,
    );
  };
  const bind = (pass: GPURenderPassEncoder | GPUComputePassEncoder) =>
    layouts.forEach((layout, i) => {
      const entries = (groups[i] as GPUBindGroupLayoutEntry[]).map((e) => ({
        binding: e.binding,
        resource: stand(e),
      }));
      pass.setBindGroup(i, d.createBindGroup({ layout, entries }));
    });
  const commands = d.createCommandEncoder();
  const finish = async () => {
    d.queue.submit([commands.finish()]);
    await d.queue.onSubmittedWorkDone();
    for (const x of made) x.destroy();
  };
  if ("kernel" in job) {
    const module = d.createShaderModule({ code: job.kernel });
    const pipeline = await d.createComputePipelineAsync({
      layout,
      compute: { module },
    });
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    bind(pass);
    pass.dispatchWorkgroups(1);
    pass.end();
    return finish();
  }
  const { vertex, fragment, rest } = job;
  const pipeline = await d.createRenderPipelineAsync({
    ...rest,
    layout,
    vertex: { ...rest.vertex, module: d.createShaderModule({ code: vertex }) },
    fragment: rest.fragment && {
      ...rest.fragment,
      module: d.createShaderModule({ code: fragment! }),
    },
  });
  const target = (format: GPUTextureFormat) =>
    view(
      format,
      GPUTextureUsage.RENDER_ATTACHMENT,
      "2d",
      rest.multisample?.count,
    );
  const deep = rest.depthStencil?.format;
  const pass = commands.beginRenderPass({
    colorAttachments: [...(rest.fragment?.targets ?? [])].map(
      (t) =>
        t && { view: target(t.format), loadOp: "clear", storeOp: "discard" },
    ),
    depthStencilAttachment: deep && {
      view: target(deep),
      depthClearValue: 0,
      depthLoadOp: "clear",
      depthStoreOp: "discard",
      ...(deep.includes("stencil") && {
        stencilLoadOp: "clear",
        stencilStoreOp: "discard",
      }),
    },
  });
  pass.setPipeline(pipeline);
  bind(pass);
  [...(rest.vertex.buffers ?? [])].forEach(
    (b, i) => b && pass.setVertexBuffer(i, buffer(GPUBufferUsage.VERTEX)),
  );
  pass.draw(3);
  pass.end();
  await finish();
}
onmessage = (
  e: MessageEvent<
    Job | { features: GPUFeatureName[]; limits: Record<string, number> }
  >,
) => {
  if ("features" in e.data) {
    device = open(e.data.features, e.data.limits).catch(() => undefined);
    return;
  }
  void build(e.data)
    .catch(() => {}) // (the page builds it itself, and says what is wrong with it)
    .then(() => postMessage(0));
};
