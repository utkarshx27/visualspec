import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAdapter } from "../../src/adapters/index.js";
import { resolveSpec } from "../../src/core/resolve-spec.js";

const spec = resolveSpec({
  version: "0.1",
  asset: { platform: "instagram", format: "feed_portrait" },
  subject: { description: "夕暮れ 🌇 café ".repeat(120) },
});

describe("FLUX through Deftrouter", () => {
  const send = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", send.mockReset());
    vi.stubEnv("DEFTROUTER_API_KEY", "demo");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps mock as the default and compiles locally without a key", async () => {
    vi.stubEnv("DEFTROUTER_API_KEY", undefined);
    expect(getAdapter().id).toBe("mock");
    const adapter = getAdapter("deftrouter");
    const request = adapter.compile(spec);
    expect(request.provider).toBe("deftrouter");
    await expect(adapter.generate(request)).rejects.toThrow("DEFTROUTER_API_KEY");
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["4:5", 1080, 1350],
    ["16:9", 1200, 675],
    ["9:16", 1080, 1920],
  ] as const)("keeps %s framing and returns a canvas-sized PNG", async (ratio, width, height) => {
    const input = await sharp({
      create: { width: 32, height: 32, channels: 3, background: "navy" },
    }).jpeg().toBuffer();
    send.mockResolvedValue(new Response(JSON.stringify({ data: [{ b64_json: input.toString("base64") }] })));
    const adapter = getAdapter("deftrouter");
    const request = adapter.compile({ ...spec, canvas: { width, height, aspect_ratio: ratio } });
    const [layer] = await adapter.generate(request);

    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("https://api.deftrouter.com/v1/images/generations");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer demo");
    expect(init.headers["Idempotency-Key"]).toMatch(/^[a-f0-9-]{36}$/);
    expect(request.prompt).toContain(spec.subject!.description);
    expect(JSON.parse(init.body)).toEqual({
      model: "flux-3.1", mode: "fast", resolution: "2MP", aspect_ratio: ratio,
      prompt: request.prompt, response_format: "b64_json", n: 1,
    });
    expect(layer).toMatchObject({ type: "background", mimeType: "image/png", width, height });
    expect(await sharp(layer.buffer).metadata()).toMatchObject({ format: "png", width, height });
  });

  it.each([409, 503])("does not resubmit or echo the response on HTTP %s", async (status) => {
    send.mockResolvedValue(new Response("sensitive response", { status }));
    const adapter = getAdapter("deftrouter");
    await expect(adapter.generate(adapter.compile(spec))).rejects.toThrow(
      `Deftrouter image request failed (HTTP ${status}). Check History and Usage before generating again.`
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not silently substitute a placeholder on undecodable output", async () => {
    send.mockResolvedValue(new Response(JSON.stringify({ data: [{ b64_json: "AAAA" }] })));
    const adapter = getAdapter("deftrouter");
    await expect(adapter.generate(adapter.compile(spec))).rejects.toThrow("Check History and Usage");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("treats a timeout as an uncertain outcome", async () => {
    send.mockRejectedValue(new Error("timeout"));
    const adapter = getAdapter("deftrouter");
    await expect(adapter.generate(adapter.compile(spec))).rejects.toThrow("Check History and Usage");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
