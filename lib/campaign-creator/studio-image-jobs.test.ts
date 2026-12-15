import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile, mkdir } from "fs/promises"
import { tmpdir } from "os"
import path from "path"
import { test } from "node:test"

import {
  GENERATED_ASSET_SOURCE_CLASS,
  type GeneratedAsset,
  type ImageGenerationOptions,
} from "./image-generation"
import { fingerprintForSpec, imageBriefContextFor } from "./studio-image-fingerprint"
import { decodePng, encodePng, knockOutRgba } from "@/lib/design-intelligence/cutout"
import {
  assetForLayout,
  scheduleAfterResponse,
  studioImageFileBase,
  syncStudioDirectionImages,
} from "./studio-image-jobs"
import { presentStudioPhoto } from "./studio-photo"
import type { CampaignBrief, CampaignCreative, CreativeSpec } from "./types"
import { createEmptyCampaignCreative } from "./types"

const CAMPAIGN_ID = "camp-jobs-1"

function spec(overrides: Partial<CreativeSpec> = {}): CreativeSpec {
  return {
    layoutVariant: "image_grounded",
    headline: "Don't Wait, Inspect",
    body: "Water inside means the roof is already talking.",
    callToAction: "Call for an inspection",
    visualDirection:
      "A slow drip from a ceiling stain into a bucket in an ordinary living room, illustrative and not this house.",
    tone: "Urgent, plain, local",
    palette: ["#1c1917", "#c4552a", "#f4f1ea"],
    imagery: "stock_generic_local",
    leadJob: "problem",
    imageryRole: "consequence",
    ...overrides,
  }
}

function generated(id: string): GeneratedAsset {
  return {
    id,
    src: "data:image/png;base64,aGVsbG8=",
    sourceClass: GENERATED_ASSET_SOURCE_CLASS,
    provider: "test",
    model: "test-model",
    generatedAt: "2026-10-09T00:00:00.000Z",
  }
}

function creative(selected = false): CampaignCreative {
  return {
    ...createEmptyCampaignCreative(),
    directions: [
      {
        id: "dir-a",
        name: "Leak",
        rationale: "The leak is the interrupt.",
        designedToDrive: "Inspection calls",
        tags: ["Problem"],
        spec: spec(),
        recommended: true,
        createdAt: "2026-10-09T00:00:00.000Z",
      },
      {
        id: "dir-b",
        name: "Crew",
        rationale: "The work is the interrupt.",
        designedToDrive: "Inspection calls",
        tags: ["Trust"],
        spec: spec({
          layoutVariant: "peer_split",
          imageryRole: "crew",
          leadJob: "trust",
          visualDirection:
            "Hands setting a course of shingles along a ridge, only hands and materials, not a posed crew.",
        }),
        recommended: false,
        createdAt: "2026-10-09T00:00:00.000Z",
      },
    ],
    selectedDirectionId: selected ? "dir-a" : undefined,
  }
}

const brief: CampaignBrief = {
  goal: "Book roof inspections",
  businessInfo: { name: "Summit Roofing", address: "Denver, CO" },
}

test("a cutout slot drops a gray plate without another image call", () => {
  const width = 40
  const height = 28
  const gradient = Buffer.alloc(width * height * 4, 255)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const tx = x / (width - 1)
      const ty = y / (height - 1)
      const index = (y * width + x) * 4
      gradient[index] = Math.round(204 + (245 - 204) * tx * ty)
      gradient[index + 1] = Math.round(202 + (241 - 202) * tx * ty)
      gradient[index + 2] = Math.round(201 + (238 - 201) * tx * ty)
    }
  }
  for (let y = 10; y < 20; y += 1) {
    for (let x = 12; x < 28; x += 1) {
      const index = (y * width + x) * 4
      gradient[index] = 12
      gradient[index + 1] = 90
      gradient[index + 2] = 200
    }
  }
  const cutoutSpec = spec({
    designRationale: {
      vertical: "roofing",
      grid: { intentional_break: "integrated" },
    } as CreativeSpec["designRationale"],
  })
  const kept = assetForLayout(
    { ...generated("gradient"), src: `data:image/png;base64,${encodePng(width, height, gradient).toString("base64")}` },
    cutoutSpec
  )
  const keptRaster = decodePng(Buffer.from(kept.src.split(",")[1] ?? "", "base64"))
  assert.ok(keptRaster)
  assert.equal(keptRaster.rgba[3], 0)
  const subject = (14 * width + 20) * 4
  assert.equal(keptRaster.rgba[subject], 12)
  assert.equal(keptRaster.rgba[subject + 3], 255)
  const scene = Buffer.alloc(width * height * 4, 255)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      scene[index] = (x * 17 + y * 9) % 255
      scene[index + 1] = (x * 3 + 40) % 255
      scene[index + 2] = (y * 11 + 20) % 255
    }
  }
  assert.equal(knockOutRgba(scene, width, height), null)
  const replaced = assetForLayout(
    { ...generated("scene"), src: `data:image/png;base64,${encodePng(width, height, scene).toString("base64")}` },
    cutoutSpec
  )
  const replacedRaster = decodePng(Buffer.from(replaced.src.split(",")[1] ?? "", "base64"))
  assert.ok(replacedRaster)
  assert.equal(replacedRaster.rgba[3], 0)
  assert.notEqual(replaced.src, `data:image/png;base64,${encodePng(width, height, scene).toString("base64")}`)
})

test("after() is given the photograph promise, not a callback that drops it", async () => {
  let seen: Promise<unknown> | undefined
  const work = Promise.resolve()
  scheduleAfterResponse(
    (task) => {
      seen = task()
    },
    () => work
  )
  assert.equal(seen, work)
  await seen
})

test("a photograph job returns before the provider runs, then polls to ready", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "studio-jobs-"))
  const calls: string[] = []
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const scheduled: Array<() => Promise<void>> = []

  const first = await syncStudioDirectionImages({
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    schedule(work) {
      scheduled.push(work)
    },
    createAdapter: () => ({
      async generate(_brief, options?: ImageGenerationOptions) {
        calls.push(`${options?.directionId}:${options?.tier}`)
        await gate
        return generated("gen-a")
      },
    }),
  })

  assert.equal(calls.length, 0)
  assert.equal(first.pending, true)
  assert.equal(first.records.length, 0)
  assert.equal(scheduled.length, 1)

  const running = scheduled[0]!()
  const started = Date.now()
  while (calls.length < 2 && Date.now() - started < 2000) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.deepEqual(calls.slice().sort(), ["dir-a:preview", "dir-b:preview"])
  release?.()
  await running

  const second = await syncStudioDirectionImages({
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    runInline: true,
    createAdapter: () => ({
      async generate(_brief, options?: ImageGenerationOptions) {
        calls.push(`${options?.directionId}:${options?.tier}`)
        return generated("gen-b")
      },
    }),
  })

  assert.equal(second.pending, false)
  assert.equal(second.records.length, 2)
  assert.deepEqual(
    calls.filter((call) => call.startsWith("dir-a")),
    ["dir-a:preview"]
  )
  assert.equal(second.misses.length, 0)
  const saved = second.records.find((record) => record.directionId === "dir-a")
  assert.match(saved?.asset.src ?? "", /^\/api\/studio-image\/camp-jobs-1\/dir-a--/)
  const png = await readFile(
    path.join(cacheRoot, CAMPAIGN_ID, saved!.asset.src.split("/").pop()!)
  )
  assert.equal(png.toString(), "hello")

  await rm(cacheRoot, { recursive: true, force: true })
})

test("a failed photograph retries once and a finished one is kept", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "studio-jobs-retry-"))
  const calls: string[] = []

  const adapter = () => ({
    async generate(_brief: unknown, options?: ImageGenerationOptions) {
      const id = options?.directionId ?? ""
      calls.push(id)
      if (id === "dir-b") throw new Error("provider down")
      return generated(`gen-${id}`)
    },
  })

  const options = {
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    runInline: true,
    createAdapter: adapter,
  }

  let load = await syncStudioDirectionImages(options)
  for (let step = 0; step < 6 && load.pending; step += 1) {
    load = await syncStudioDirectionImages(options)
  }

  assert.equal(load.pending, false)
  assert.equal(load.records.length, 1)
  assert.equal(load.records[0]?.directionId, "dir-a")
  assert.equal(load.misses.length, 1)
  assert.equal(load.misses[0]?.directionId, "dir-b")
  assert.equal(load.misses[0]?.fallback, "failed")
  assert.deepEqual(
    calls.filter((id) => id === "dir-a"),
    ["dir-a"]
  )
  assert.deepEqual(
    calls.filter((id) => id === "dir-b"),
    ["dir-b", "dir-b"]
  )

  const again = await syncStudioDirectionImages(options)
  assert.equal(again.records.length, 1)
  assert.equal(calls.filter((id) => id === "dir-a").length, 1)

  await rm(cacheRoot, { recursive: true, force: true })
})

test("the chosen direction is regenerated at final size after the previews", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "studio-jobs-final-"))
  const tiers: string[] = []
  const options = {
    campaignId: CAMPAIGN_ID,
    creative: creative(true),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    runInline: true,
    createAdapter: () => ({
      async generate(_brief: unknown, imageOptions?: ImageGenerationOptions) {
        tiers.push(`${imageOptions?.directionId}:${imageOptions?.tier}`)
        return generated(`gen-${tiers.length}`)
      },
    }),
  }

  let load = await syncStudioDirectionImages(options)
  for (let step = 0; step < 6 && load.pending; step += 1) {
    load = await syncStudioDirectionImages(options)
  }

  assert.equal(load.pending, false)
  const previews = tiers.filter((tier) => tier.endsWith(":preview"))
  assert.deepEqual(previews.slice().sort(), ["dir-a:preview", "dir-b:preview"])
  assert.equal(tiers.at(-1), "dir-a:final")
  assert.ok(tiers.indexOf("dir-a:final") > Math.max(tiers.indexOf("dir-a:preview"), tiers.indexOf("dir-b:preview")))
  const finals = load.records.filter((record) => record.tier === "final")
  assert.equal(finals.length, 1)
  assert.match(finals[0]?.asset.src ?? "", /--final\.png$/)

  await rm(cacheRoot, { recursive: true, force: true })
})

test("a stale running job can be retried and a fresh one is left alone", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "studio-jobs-stale-"))
  const specA = spec()
  const fingerprint = fingerprintForSpec(specA, imageBriefContextFor("dir-a", brief))
  assert.ok(fingerprint)
  const fileBase = studioImageFileBase("dir-a", fingerprint, "preview")
  await mkdir(path.join(cacheRoot, CAMPAIGN_ID), { recursive: true })
  await writeFile(
    path.join(cacheRoot, CAMPAIGN_ID, `${fileBase}.json`),
    JSON.stringify({
      fingerprint,
      tier: "preview",
      status: "running",
      attempts: 1,
      claimedAt: "2026-10-09T00:00:00.000Z",
    })
  )

  const fresh = await syncStudioDirectionImages({
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    now: () => new Date("2026-10-09T00:00:10.000Z"),
    createAdapter: () => ({
      async generate() {
        throw new Error("should not run while the claim is fresh")
      },
    }),
  })
  assert.equal(fresh.pending, true)
  assert.equal(fresh.records.length, 0)

  let calls = 0
  const retried = await syncStudioDirectionImages({
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    runInline: true,
    now: () => new Date("2026-10-09T00:02:00.000Z"),
    createAdapter: () => ({
      async generate() {
        calls += 1
        return generated("gen-stale")
      },
    }),
  })
  assert.equal(calls, 2)
  assert.equal(retried.records.some((record) => record.directionId === "dir-a"), true)
  assert.equal(retried.records.some((record) => record.directionId === "dir-b"), true)

  await rm(cacheRoot, { recursive: true, force: true })
})

test("missing credentials do not start a job", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "studio-jobs-off-"))
  let calls = 0
  const load = await syncStudioDirectionImages({
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: false,
    runInline: true,
    createAdapter: () => ({
      async generate() {
        calls += 1
        return generated("gen-nope")
      },
    }),
  })
  assert.equal(calls, 0)
  assert.equal(load.pending, false)
  assert.equal(load.records.length, 0)
  assert.equal(load.misses.length, 2)
  assert.equal(load.misses[0]?.fallback, "not_configured")
  await rm(cacheRoot, { recursive: true, force: true })
})

test("a mismatched photograph is retried once, then withheld without a note", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "studio-jobs-relevance-"))
  const corrections: Array<string | undefined> = []
  const options = {
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    runInline: true,
    photoCheck: async () => false,
    createAdapter: () => ({
      async generate(imageBrief: { correction?: string }) {
        corrections.push(imageBrief.correction)
        return generated("mismatch")
      },
    }),
  }

  let load = await syncStudioDirectionImages(options)
  for (let step = 0; step < 8 && load.pending; step += 1) {
    load = await syncStudioDirectionImages(options)
  }

  assert.equal(load.pending, false)
  assert.equal(load.records.length, 0)
  assert.equal(load.misses.length, 2)
  assert.ok(load.misses.every((item) => item.fallback === "withheld"))
  assert.ok(corrections.some((line) => /did not match/i.test(line ?? "")))
  const shown = presentStudioPhoto(
    { records: [], misses: load.misses, phase: "ready" },
    "dir-a",
    spec(),
    brief
  )
  assert.equal(shown.generatedAsset, null)
  assert.equal(shown.allowLibraryFallback, true)
  assert.equal(shown.note, null)
  await rm(cacheRoot, { recursive: true, force: true })
})

test("a matching alternate is kept and the mismatch is not stored", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "studio-jobs-alternate-"))
  const options = {
    campaignId: CAMPAIGN_ID,
    creative: creative(false),
    campaignBrief: brief,
    cacheRoot,
    configured: true,
    runInline: true,
    photoCheck: async ({ src }: { src: string }) => src.includes("couple"),
    createAdapter: () => {
      const adapter = {
        async generate() {
          return generated("unused")
        },
        async generateDetailed() {
          return {
            asset: { ...generated("construction"), src: "data:image/png;base64,construction" },
            alternates: [{ ...generated("couple"), src: "data:image/png;base64,couple" }],
            usage: null,
          }
        },
      }
      return adapter
    },
  }

  let load = await syncStudioDirectionImages(options)
  for (let step = 0; step < 6 && load.pending; step += 1) {
    load = await syncStudioDirectionImages(options)
  }

  assert.equal(load.pending, false)
  assert.equal(load.records.length, 2)
  const saved = load.records.find((record) => record.directionId === "dir-a")
  const png = await readFile(path.join(cacheRoot, CAMPAIGN_ID, saved!.asset.src.split("/").pop()!))
  assert.deepEqual(png, Buffer.from("couple", "base64"))
  const names = await import("fs/promises").then((fs) => fs.readdir(path.join(cacheRoot, CAMPAIGN_ID)))
  for (const name of names) {
    if (!name.endsWith(".png")) continue
    const bytes = await readFile(path.join(cacheRoot, CAMPAIGN_ID, name))
    assert.notDeepEqual(bytes, Buffer.from("construction", "base64"))
  }
  await rm(cacheRoot, { recursive: true, force: true })
})
