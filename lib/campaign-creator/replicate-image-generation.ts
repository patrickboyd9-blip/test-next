import { randomUUID } from "node:crypto"

import { photoModelReferencesEnabled } from "@/lib/design-intelligence/grounding/flag"
import { maySendToPhotoModel } from "@/lib/design-intelligence/grounding/guards"
import { readRasterSize } from "@/lib/print-spec/raster"

import { GENERATED_ASSET_SOURCE_CLASS, type GeneratedAsset, type ImageGenerationAdapter, type ImageGenerationOptions } from "./image-generation"
import type { ImageBrief } from "./image-brief"
import { buildOpenAIImagePrompt } from "./openai-image-generation"
import { trimPhotoFrame } from "./trim-photo-frame"

/**
 * New photographs run on Replicate. The default is google/nano-banana-2.1 at 2K,
 * published at $0.0504 per image (about $0.05). 1K is $0.0336 and 4K is $0.1134.
 * Set REPLICATE_IMAGE_MODEL=google/nano-banana-pro to switch back. Pro is $0.15
 * at 1K and 2K, and $0.30 at 4K. This client asks for 2K.
 * Photo edits stay on gemini-2.5-flash-image and do not use this module.
 */
export const NANO_BANANA_PRO_MODEL = "google/nano-banana-pro"
export const NANO_BANANA_2_1_MODEL = "google/nano-banana-2.1"
export const REPLICATE_IMAGE_MODEL_ENV = "REPLICATE_IMAGE_MODEL"
export const NANO_BANANA_PRO_ESTIMATED_USD = 0.15
/** Published Replicate price for google/nano-banana-2.1 at the 2K resolution this client requests. */
export const NANO_BANANA_2_1_ESTIMATED_USD = 0.0504
export const IMAGEN_ESTIMATED_USD = NANO_BANANA_2_1_ESTIMATED_USD
export const IMAGEN_IMAGE_PROVIDER = "replicate"
/** Default model id. The live id is resolveReplicateImageModel. */
export const IMAGEN_IMAGE_MODEL = NANO_BANANA_2_1_MODEL
export const NANO_BANANA_RESOLUTION = "2K"
export const IMAGEN_ASPECT_RATIO = "4:3"

/** Ratios google/nano-banana-pro accepts. match_input_image is omitted because we send no reference image. */
export const NANO_BANANA_PRO_ASPECT_RATIOS = {
  "1:1": 1,
  "2:3": 2 / 3,
  "3:2": 3 / 2,
  "3:4": 3 / 4,
  "4:3": 4 / 3,
  "4:5": 4 / 5,
  "5:4": 5 / 4,
  "9:16": 9 / 16,
  "16:9": 16 / 9,
  "21:9": 21 / 9,
} as const

/**
 * Ratios google/nano-banana-2.1 accepts, from its Replicate OpenAPI schema.
 * The four ultra ratios are in addition to the Pro set.
 */
export const NANO_BANANA_2_1_ASPECT_RATIOS = {
  ...NANO_BANANA_PRO_ASPECT_RATIOS,
  "1:4": 1 / 4,
  "4:1": 4,
  "1:8": 1 / 8,
  "8:1": 8,
} as const

/**
 * Pixel size of a 2K Nano Banana image, from Google's Gemini 3 image table.
 * Replicate's own 2K 16:9 example for google/nano-banana-2.1 measures 2752×1536.
 * 1K is half of these and 4K is double.
 */
export const NANO_BANANA_2K_PIXELS: Record<string, { width: number; height: number }> = {
  "1:1": { width: 2048, height: 2048 },
  "1:4": { width: 1024, height: 4096 },
  "1:8": { width: 768, height: 6144 },
  "2:3": { width: 1696, height: 2528 },
  "3:2": { width: 2528, height: 1696 },
  "3:4": { width: 1792, height: 2400 },
  "4:1": { width: 4096, height: 1024 },
  "4:3": { width: 2400, height: 1792 },
  "4:5": { width: 1856, height: 2304 },
  "5:4": { width: 2304, height: 1856 },
  "8:1": { width: 6144, height: 768 },
  "9:16": { width: 1536, height: 2752 },
  "16:9": { width: 2752, height: 1536 },
  "21:9": { width: 3168, height: 1344 },
}

/**
 * Full-bleed page at 300 DPI. 6×9 is 9.5×6.5 in. 6×11 is 11.5×6.5 in
 * (0.25 in bleed on every side).
 */
export const PRINT_BLEED_PIXELS_300 = {
  "6x9": { width: 2850, height: 1950 },
  "6x11": { width: 3450, height: 1950 },
} as const

/** google/nano-banana-2.1, also used by the gallery redo script. 2K is $0.0504. */
export const IMAGEN4_IMAGE_MODEL = NANO_BANANA_2_1_MODEL
export const IMAGEN4_ESTIMATED_USD = NANO_BANANA_2_1_ESTIMATED_USD
export const IMAGEN4_RESOLUTION = NANO_BANANA_RESOLUTION

export function isNanoBananaPro(model: string): boolean {
  return model === NANO_BANANA_PRO_MODEL
}

export function resolveReplicateImageModel(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env[REPLICATE_IMAGE_MODEL_ENV]?.trim()
  return chosen || NANO_BANANA_2_1_MODEL
}

export function imagenEstimatedUsd(model: string): number | null {
  if (model === NANO_BANANA_PRO_MODEL) return NANO_BANANA_PRO_ESTIMATED_USD
  if (model === NANO_BANANA_2_1_MODEL) return NANO_BANANA_2_1_ESTIMATED_USD
  return null
}

export function aspectRatiosForModel(model: string): Record<string, number> {
  return isNanoBananaPro(model) ? NANO_BANANA_PRO_ASPECT_RATIOS : NANO_BANANA_2_1_ASPECT_RATIOS
}

/** The supported ratio closest to the photo slot (width / height), compared in log space. */
export function imagenAspectFor(slotAspect?: number, model: string = IMAGEN_IMAGE_MODEL): string {
  const ratios = aspectRatiosForModel(model)
  const fallback = ratios[IMAGEN_ASPECT_RATIO] ? IMAGEN_ASPECT_RATIO : Object.keys(ratios)[0]!
  if (!slotAspect || !Number.isFinite(slotAspect) || slotAspect <= 0) return fallback
  return Object.entries(ratios).reduce((best, [key, value]) => {
    const bestDistance = Math.abs(Math.log(ratios[best]! / slotAspect))
    const nextDistance = Math.abs(Math.log(value / slotAspect))
    return nextDistance < bestDistance ? key : best
  }, fallback)
}

export function nanoBananaOutputPixels(aspectRatio: string, resolution = NANO_BANANA_RESOLUTION): { width: number; height: number } | null {
  const base = NANO_BANANA_2K_PIXELS[aspectRatio]
  if (!base) return null
  const scale = resolution === "1K" ? 0.5 : resolution === "2K" ? 1 : resolution === "4K" ? 2 : null
  if (scale === null) return null
  return { width: Math.round(base.width * scale), height: Math.round(base.height * scale) }
}

/**
 * Sizes that cannot cover a 6×9 or 6×11 bleed page at 300 DPI without enlargement.
 * The print export still refuses an undersized file on its own.
 */
export function printResolutionShortfall(pixels: { width: number; height: number }): string[] {
  const landscape = pixels.width >= pixels.height ? pixels : { width: pixels.height, height: pixels.width }
  const notes: string[] = []
  for (const [size, need] of Object.entries(PRINT_BLEED_PIXELS_300)) {
    if (landscape.width < need.width || landscape.height < need.height) {
      notes.push(
        `${size} at 300 DPI with bleed needs ${need.width}×${need.height} px. This photograph is ${landscape.width}×${landscape.height}.`
      )
    }
  }
  return notes
}

const FULL_BLEED_NOTE = " Full-bleed photograph that fills the entire frame edge to edge. No border, no frame, no mat, no white or gray margin, not a printed photo."

export function photoModelInput(
  prompt: string,
  aspectRatio: string,
  references: readonly { id: string; bytes: Buffer }[] = [],
  env: NodeJS.ProcessEnv = process.env
): Record<string, unknown> {
  const input: Record<string, unknown> = {
    prompt,
    aspect_ratio: aspectRatio,
    output_format: "jpg",
    resolution: IMAGEN4_RESOLUTION,
  }
  if (references.length === 0 || !photoModelReferencesEnabled(env)) return input
  for (const reference of references) {
    if (!maySendToPhotoModel(reference.id)) throw new Error(`Refusing to send ${reference.id} to the photo model.`)
  }
  input.image_input = references.map((reference) => `data:image/jpeg;base64,${reference.bytes.toString("base64")}`)
  input.prompt = `${prompt}\n\nThe attached images are style guidance only. Borrow hierarchy, color, and how much of the card is photograph. Do not reproduce logos, wording, people, phone numbers, addresses, or the scene.`
  return input
}

export async function generateImagen4Jpeg(
  prompt: string,
  options: { token: string; aspectRatio: string; fetch?: typeof fetch; referenceImages?: { id: string; bytes: Buffer }[]; env?: NodeJS.ProcessEnv }
): Promise<Buffer> {
  const fetchImpl = options.fetch ?? fetch
  const headers = {
    Authorization: `Bearer ${options.token}`,
    "Content-Type": "application/json",
    Prefer: "wait=60",
  }
  const res = await fetchImpl(`https://api.replicate.com/v1/models/${IMAGEN4_IMAGE_MODEL}/predictions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      input: photoModelInput(prompt, options.aspectRatio, options.referenceImages ?? [], options.env),
    }),
  })
  if (!res.ok) throw imageModelHttpError(res.status, IMAGEN4_IMAGE_MODEL)
  let pred = (await res.json()) as { id?: string; status: string; output?: string | string[]; urls?: { get?: string }; error?: string }
  for (let i = 0; i < 60 && !["succeeded", "failed", "canceled"].includes(pred.status); i++) {
    await new Promise((r) => setTimeout(r, 2000))
    const next = pred.urls?.get
    if (!next) break
    pred = (await (await fetchImpl(next, { headers: { Authorization: headers.Authorization } })).json()) as typeof pred
  }
  const url = Array.isArray(pred.output) ? pred.output[0] : pred.output
  if (pred.status !== "succeeded" || !url) {
    throw new Error(`Image generation ${pred.status}. No photograph was saved.`)
  }
  const img = await fetchImpl(url)
  if (!img.ok) throw new Error(`Image download failed with status ${img.status}. No photograph was saved.`)
  console.log("[image-generation]", JSON.stringify({ provider: IMAGEN_IMAGE_PROVIDER, model: IMAGEN4_IMAGE_MODEL, prediction: pred.id ?? "", estimatedUsd: IMAGEN4_ESTIMATED_USD }))
  return Buffer.from(await img.arrayBuffer())
}

export function imageModelHttpError(status: number, model: string): Error {
  if (status === 410) {
    return new Error(`The image model ${model} is retired. Replicate returned 410, so no photograph was saved.`)
  }
  return new Error(`Image generation failed with status ${status}. No photograph was saved.`)
}

export function nanoBananaInput(prompt: string, aspectRatio: string, model: string = IMAGEN_IMAGE_MODEL) {
  const input: {
    prompt: string
    aspect_ratio: string
    resolution: typeof NANO_BANANA_RESOLUTION
    output_format: "png"
    safety_filter_level?: "block_only_high"
  } = {
    prompt,
    aspect_ratio: aspectRatio,
    resolution: NANO_BANANA_RESOLUTION,
    output_format: "png",
  }
  if (isNanoBananaPro(model)) input.safety_filter_level = "block_only_high"
  return input
}

export class ImagenNotConfiguredError extends Error {
  constructor() {
    super("REPLICATE_API_TOKEN is not configured.")
    this.name = "ImagenNotConfiguredError"
  }
}

export function createImagenImageGenerationAdapter(env: NodeJS.ProcessEnv = process.env): ImageGenerationAdapter {
  const token = env.REPLICATE_API_TOKEN?.trim()
  if (!token) throw new ImagenNotConfiguredError()
  return new ImagenImageGenerationAdapter({ token, model: resolveReplicateImageModel(env) })
}

export class ImagenImageGenerationAdapter implements ImageGenerationAdapter {
  #token: string
  #fetch: typeof fetch
  #model: string
  constructor(options: { token: string; fetch?: typeof fetch; model?: string }) {
    this.#token = options.token
    this.#fetch = options.fetch ?? fetch
    this.#model = options.model?.trim() || IMAGEN_IMAGE_MODEL
  }

  async generate(brief: ImageBrief, options?: ImageGenerationOptions): Promise<GeneratedAsset> {
    const headers = { Authorization: `Bearer ${this.#token}`, "Content-Type": "application/json", Prefer: "wait=60" }
    const aspectRatio = imagenAspectFor(options?.slotAspect, this.#model)
    const res = await this.#fetch(`https://api.replicate.com/v1/models/${this.#model}/predictions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        input: nanoBananaInput(buildOpenAIImagePrompt(brief) + FULL_BLEED_NOTE, aspectRatio, this.#model),
      }),
    })
    if (!res.ok) throw imageModelHttpError(res.status, this.#model)
    let pred = (await res.json()) as { id: string; status: string; output?: string | string[]; urls?: { get?: string } }
    for (let i = 0; i < 60 && !["succeeded", "failed", "canceled"].includes(pred.status); i++) {
      await new Promise((r) => setTimeout(r, 2000))
      pred = (await (await this.#fetch(pred.urls!.get!, { headers: { Authorization: headers.Authorization } })).json()) as typeof pred
    }
    const url = Array.isArray(pred.output) ? pred.output[0] : pred.output
    if (pred.status !== "succeeded" || !url) throw new Error(`Image generation ${pred.status}. No photograph was saved.`)
    const img = await this.#fetch(url)
    if (!img.ok) throw new Error(`Image download failed with status ${img.status}. No photograph was saved.`)
    const trimmed = await trimPhotoFrame(Buffer.from(await img.arrayBuffer()))
    const b64 = trimmed.toString("base64")
    const printShortfall = shortfallFor(trimmed)
    console.log(
      "[image-generation]",
      JSON.stringify({
        provider: IMAGEN_IMAGE_PROVIDER,
        model: this.#model,
        prediction: pred.id,
        estimatedUsd: imagenEstimatedUsd(this.#model),
        resolution: NANO_BANANA_RESOLUTION,
        aspectRatio,
        printShortfall,
      })
    )
    return { id: randomUUID(), src: `data:image/png;base64,${b64}`, sourceClass: GENERATED_ASSET_SOURCE_CLASS, provider: IMAGEN_IMAGE_PROVIDER, model: this.#model, generatedAt: new Date().toISOString() }
  }
}

function shortfallFor(bytes: Buffer): string[] {
  try {
    return printResolutionShortfall(readRasterSize(bytes))
  } catch {
    return ["The photograph size could not be read, so the 300 DPI print check was not applied here."]
  }
}
