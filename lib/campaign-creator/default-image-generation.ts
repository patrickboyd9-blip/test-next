import { previewDemoAllowed } from "@/lib/auth/session"
import { referenceGroundingEnabled } from "@/lib/design-intelligence/grounding/flag"
import { hasFlatBlackRedaction } from "@/lib/design-intelligence/grounding/redaction"

import type { GeneratedAsset, ImageGenerationAdapter, ImageGenerationOptions } from "./image-generation"
import type { ImageBrief } from "./image-brief"
import { createOpenAIImageGenerationAdapter } from "./openai-image-generation"
import { createImagenImageGenerationAdapter } from "./replicate-image-generation"

/**
 * Default photo model. IMAGE_PROVIDER=openai forces OpenAI.
 * Otherwise google/nano-banana-2.1 on Replicate runs first (REPLICATE_IMAGE_MODEL can
 * select google/nano-banana-pro). OpenAI is the fallback when the token is missing
 * or a generation fails.
 */
export function createDefaultImageGenerationAdapter(env: NodeJS.ProcessEnv = process.env): ImageGenerationAdapter {
  if (previewDemoAllowed(env)) {
    return {
      async generate(): Promise<GeneratedAsset> {
        throw new Error("Preview demo does not generate photos.")
      },
    }
  }
  if (env.IMAGE_PROVIDER?.trim().toLowerCase() === "openai" || !env.REPLICATE_API_TOKEN?.trim()) {
    const openai = createOpenAIImageGenerationAdapter()
    return referenceGroundingEnabled(env) ? withRedactionGuard(openai) : openai
  }
  const primary = referenceGroundingEnabled(env) ? withRedactionGuard(createImagenImageGenerationAdapter(env)) : createImagenImageGenerationAdapter(env)
  return {
    async generate(brief: ImageBrief, options?: ImageGenerationOptions): Promise<GeneratedAsset> {
      try {
        return await primary.generate(brief, options)
      } catch (error) {
        console.warn("[image-generation] Imagen failed, falling back to OpenAI:", error instanceof Error ? error.message : "unknown")
        const fallback = createOpenAIImageGenerationAdapter()
        return (referenceGroundingEnabled(env) ? withRedactionGuard(fallback) : fallback).generate(brief, options)
      }
    },
  }
}

function withRedactionGuard(adapter: ImageGenerationAdapter): ImageGenerationAdapter {
  return {
    async generate(brief: ImageBrief, options?: ImageGenerationOptions): Promise<GeneratedAsset> {
      const first = await adapter.generate(brief, options)
      if (!(await dataUrlHasRedaction(first.src))) return first
      console.info(`[reference-grounding] ${JSON.stringify({ event: "redaction-hit" })}`)
      const second = await adapter.generate(brief, options)
      if (await dataUrlHasRedaction(second.src)) {
        throw new Error("The photograph had a privacy-redaction shape and was not saved.")
      }
      return second
    },
  }
}

async function dataUrlHasRedaction(src: string): Promise<boolean> {
  const match = src.match(/^data:image\/[a-z0-9.+-]+;base64,(.+)$/i)
  if (!match?.[1]) return false
  return hasFlatBlackRedaction(Buffer.from(match[1], "base64"))
}
