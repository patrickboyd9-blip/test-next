import assert from "node:assert/strict"
import { test } from "node:test"

import { encodeSolidPng } from "@/lib/print-spec/raster"

import type { ImageBrief } from "./image-brief"
import { POSTCARD_SLOT_ASPECT } from "./image-generation"
import {
  IMAGEN_ESTIMATED_USD,
  IMAGEN_IMAGE_MODEL,
  ImagenImageGenerationAdapter,
  NANO_BANANA_2_1_ESTIMATED_USD,
  NANO_BANANA_2_1_MODEL,
  NANO_BANANA_PRO_MODEL,
  NANO_BANANA_RESOLUTION,
  createImagenImageGenerationAdapter,
  imagenAspectFor,
  imagenEstimatedUsd,
  imageModelHttpError,
  nanoBananaOutputPixels,
  printResolutionShortfall,
  resolveReplicateImageModel,
} from "./replicate-image-generation"

const brief: ImageBrief = {
  imageryRole: "neighborhood",
  visualDirection: "A residential roof in daylight. No people.",
  occupancy: "field",
  leadJob: "offer",
  doNotInvent: [],
  lookBlock: "Open natural light.",
  artDirection: {
    revision: "test",
    trade: "roofing",
    subject: "A residential asphalt-shingle roof. No people.",
    lighting: "Late daylight.",
    framing: "Wide.",
    emotion: "Calm.",
    refuse: "No logos.",
    negativeSpace: "Sky.",
  },
}

test("a retired model 410 is a clear error and the default model is nano-banana-2.1", async () => {
  let calls = 0
  let url = ""
  let raw = ""
  const fetchImpl: typeof fetch = async (input, init) => {
    calls += 1
    url = String(input)
    raw = String(init?.body ?? "")
    return new Response("gone", { status: 410 })
  }
  const adapter = new ImagenImageGenerationAdapter({ token: "test-token", fetch: fetchImpl })
  await assert.rejects(
    () => adapter.generate(brief, { slotAspect: POSTCARD_SLOT_ASPECT }),
    /The image model google\/nano-banana-2\.1 is retired\. Replicate returned 410, so no photograph was saved\./
  )
  assert.equal(calls, 1)
  assert.match(url, /\/models\/google\/nano-banana-2\.1\/predictions$/)
  const input = JSON.parse(raw).input as Record<string, unknown>
  assert.equal(input.resolution, NANO_BANANA_RESOLUTION)
  assert.equal(input.output_format, "png")
  assert.equal(input.aspect_ratio, "16:9")
  assert.equal("safety_filter_level" in input, false)
  assert.equal("allow_fallback_model" in input, false)
  assert.equal("image_input" in input, false)
  assert.equal("google_search" in input, false)
  assert.equal(IMAGEN_IMAGE_MODEL, NANO_BANANA_2_1_MODEL)
  assert.equal(IMAGEN_ESTIMATED_USD, NANO_BANANA_2_1_ESTIMATED_USD)
  assert.equal(imagenEstimatedUsd(NANO_BANANA_2_1_MODEL), 0.0504)
})

test("REPLICATE_IMAGE_MODEL switches new photos back to nano-banana-pro", async () => {
  let url = ""
  let raw = ""
  const fetchImpl: typeof fetch = async (input, init) => {
    url = String(input)
    raw = String(init?.body ?? "")
    return new Response("gone", { status: 410 })
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    REPLICATE_API_TOKEN: "test-token",
    REPLICATE_IMAGE_MODEL: "  google/nano-banana-pro  ",
  }
  assert.equal(resolveReplicateImageModel(env), NANO_BANANA_PRO_MODEL)
  assert.equal(createImagenImageGenerationAdapter(env).constructor.name, "ImagenImageGenerationAdapter")
  const adapter = new ImagenImageGenerationAdapter({
    token: "test-token",
    fetch: fetchImpl,
    model: resolveReplicateImageModel(env),
  })
  await assert.rejects(() => adapter.generate(brief, { slotAspect: 9 / 6 }), /google\/nano-banana-pro is retired/)
  assert.match(url, /\/models\/google\/nano-banana-pro\/predictions$/)
  const input = JSON.parse(raw).input as Record<string, unknown>
  assert.equal(input.aspect_ratio, "3:2")
  assert.equal(input.safety_filter_level, "block_only_high")
  assert.equal("allow_fallback_model" in input, false)
  assert.equal(imagenEstimatedUsd(NANO_BANANA_PRO_MODEL), 0.15)
})

test("2.1 maps an ultra-wide slot to 8:1 and Pro stays on 21:9", () => {
  assert.equal(imagenAspectFor(8, NANO_BANANA_2_1_MODEL), "8:1")
  assert.equal(imagenAspectFor(8, NANO_BANANA_PRO_MODEL), "21:9")
  assert.equal(imagenAspectFor(11 / 6, NANO_BANANA_2_1_MODEL), "16:9")
  const blank: NodeJS.ProcessEnv = { ...process.env }
  delete blank.REPLICATE_IMAGE_MODEL
  assert.equal(resolveReplicateImageModel(blank), NANO_BANANA_2_1_MODEL)
})

test("2K output is too small for 6x9 and 6x11 at 300 DPI, and 4K 16:9 covers both", () => {
  const twoK = nanoBananaOutputPixels("16:9", "2K")
  assert.deepEqual(twoK, { width: 2752, height: 1536 })
  const short = printResolutionShortfall(twoK!)
  assert.equal(short.length, 2)
  assert.match(short[0]!, /6x9/)
  assert.match(short[1]!, /6x11/)
  const threeByTwo = nanoBananaOutputPixels("3:2", "2K")
  assert.equal(printResolutionShortfall(threeByTwo!).length, 2)
  assert.deepEqual(printResolutionShortfall(nanoBananaOutputPixels("16:9", "4K")!), [])
})

test("another failed status is still an error", () => {
  const error = imageModelHttpError(500, IMAGEN_IMAGE_MODEL)
  assert.match(error.message, /status 500/)
  assert.doesNotMatch(error.message, /retired/)
})

test("a finished photograph logs the 2.1 price and the print shortfall", async () => {
  const png = encodeSolidPng(8, 8, [20, 40, 60])
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    if (url.endsWith("/predictions")) {
      return Response.json({ id: "pred_test", status: "succeeded", output: "https://images.example/photo.png" })
    }
    return new Response(new Uint8Array(png), { status: 200 })
  }
  const lines: string[] = []
  const original = console.log
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "))
  }
  try {
    const adapter = new ImagenImageGenerationAdapter({ token: "test-token", fetch: fetchImpl })
    const asset = await adapter.generate(brief)
    assert.equal(asset.model, NANO_BANANA_2_1_MODEL)
    assert.match(asset.src, /^data:image\/png;base64,/)
  } finally {
    console.log = original
  }
  const logged = lines.find((line) => line.includes("[image-generation]")) ?? ""
  assert.match(logged, /"estimatedUsd":0\.0504/)
  assert.match(logged, /"model":"google\/nano-banana-2\.1"/)
  assert.match(logged, /6x9 at 300 DPI/)
  assert.match(logged, /6x11 at 300 DPI/)
})
