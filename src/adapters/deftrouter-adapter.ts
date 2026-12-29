import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { BaseImageAdapter } from "./base.js";
import { AdapterCapabilities, CompiledGenerationRequest, GeneratedLayer } from "../types/adapter.js";
import { ResolvedVisualSpec } from "../types/spec.js";
import { compilePrompt } from "./prompt-compiler.js";

const recovery = "Check History and Usage before generating again.";

export class DeftrouterImageAdapter extends BaseImageAdapter {
  id = "deftrouter";
  supports: AdapterCapabilities = {
    referenceImages: false,
    negativePrompt: false,
    aspectRatio: true,
    transparentBackground: false,
    editMode: false,
  };

  compile(spec: ResolvedVisualSpec): CompiledGenerationRequest {
    return compilePrompt(spec, this.id);
  }

  async generate(request: CompiledGenerationRequest): Promise<GeneratedLayer[]> {
    const apiKey = process.env.DEFTROUTER_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("Set DEFTROUTER_API_KEY or use '--provider mock'.");
    }

    // One request per generation. A timeout may still leave a completed image.
    const response = await fetch("https://api.deftrouter.com/v1/images/generations", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(180_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify({
        model: "flux-3.1",
        mode: "fast",
        resolution: "2MP",
        aspect_ratio: request.aspectRatio,
        prompt: request.prompt,
        response_format: "b64_json",
        n: 1,
      }),
    }).catch(() => {
      throw new Error(`Deftrouter image request interrupted. ${recovery}`);
    });

    if (!response.ok) {
      throw new Error(`Deftrouter image request failed (HTTP ${response.status}). ${recovery}`);
    }

    const { width, height } = request;
    try {
      const result = (await response.json()) as { data?: { b64_json?: string }[] };
      const image = result.data?.[0]?.b64_json;
      if (typeof image !== "string" || !image) throw new Error("Missing image");
      const buffer = await sharp(Buffer.from(image, "base64"))
        .resize(width, height, { fit: "cover" })
        .png()
        .toBuffer();
      return [
        {
          id: "deftrouter-background",
          type: "background",
          buffer,
          mimeType: "image/png",
          width,
          height,
        },
      ];
    } catch {
      throw new Error(`Deftrouter returned no usable image. ${recovery}`);
    }
  }
}
