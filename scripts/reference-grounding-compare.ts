/**
 * Side-by-side for reference-image grounding.
 *
 * Dry run (no API keys): prints the references each brief would use, the photo-model
 * decision, and the guard result. Costs $0.
 *
 * Live run: set ANTHROPIC_API_KEY and REPLICATE_API_TOKEN, then:
 *   npx tsx scripts/reference-grounding-compare.ts --live
 * Load resized images first with scripts/load-curated-references.ts.
 * Arm A is today's path. Arm B sends the four Claude references.
 * Arm C adds a photo-model reference only for a checked front (PM-066, PM-068, PM-069).
 * The script prints token counts and estimated dollars. It does not print secrets.
 */
import { mkdirSync, writeFileSync } from "node:fs"

import type { CampaignBrief } from "@/lib/campaign-creator/types"
import { IMAGEN4_ESTIMATED_USD, generateImagen4Jpeg } from "@/lib/campaign-creator/replicate-image-generation"
import { referenceGroundingEnabled } from "@/lib/design-intelligence/grounding/flag"
import { maySendToPhotoModel } from "@/lib/design-intelligence/grounding/guards"
import { readGroundedImage } from "@/lib/design-intelligence/grounding/images"
import { photoReferencesForIndustry, pickGroundedReferences } from "@/lib/design-intelligence/grounding/pick"
import { hasFlatBlackRedaction } from "@/lib/design-intelligence/grounding/redaction"
import { copiesAnyReference } from "@/lib/design-intelligence/grounding/visual-similarity"

const briefs: { name: string; industry: string; brief: CampaignBrief }[] = [
  { name: "Roofing", industry: "roofing", brief: { goal: "Book roof inspections in a storm belt", offer: "A free roof inspection", businessInfo: { name: "Northline Roofing" }, phone: "(619) 555-0148", website: "northline.example/book", audience: { description: "Homeowners" } } },
  { name: "Plumbing", industry: "plumbing", brief: { goal: "Book a plumbing repair", offer: "A drain cleaning visit", businessInfo: { name: "Oak Street Plumbing" }, phone: "(619) 555-0199", website: "oakstreet.example/book", audience: { description: "Homeowners" } } },
  { name: "Auto insurance", industry: "auto-insurance", brief: { goal: "Ask for an auto insurance quote", offer: "A written auto insurance quote", businessInfo: { name: "Harbor Auto Insurance" }, phone: "(619) 555-0177", website: "harbor.example/quote", audience: { description: "Drivers with one family car" }, emotionalTone: "calm" } },
  { name: "Medicare", industry: "medicare", brief: { goal: "Review Medicare plan options", offer: "A calm Medicare review", businessInfo: { name: "Mesquite Medicare Advocates" }, phone: "(619) 555-0166", website: "mesquite.example/review", audience: { description: "People new to Medicare" }, emotionalTone: "calm" } },
  { name: "Med spa", industry: "med-spa-chiro", brief: { goal: "Book a med spa visit", offer: "A consultation", businessInfo: { name: "Lumen Med Spa" }, phone: "(619) 555-0155", website: "lumen.example/book", audience: { description: "Local clients" } } },
  { name: "Dental", industry: "dental", brief: { goal: "Book a dental cleaning", offer: "A new-patient cleaning", businessInfo: { name: "Elm Dental" }, phone: "(619) 555-0133", website: "elm.example/book", audience: { description: "Families" } } },
]

function dryReport() {
  return briefs.map((item) => {
    const pick = pickGroundedReferences(item.brief)
    const photoIds = photoReferencesForIndustry(pick.industry).filter((id) => maySendToPhotoModel(id))
    return {
      name: item.name,
      industry: pick.industry,
      references: pick.references.map((reference) => ({
        id: reference.id,
        national: reference.national,
        pii: reference.pii,
        caption: reference.caption,
      })),
      nationals: pick.references.filter((reference) => reference.national).length,
      photoModel: photoIds,
      photoSkipped: photoIds.length === 0 ? "No checked front matches this industry, so arm C is not a separate photo." : "",
    }
  })
}

async function liveBrief(item: (typeof briefs)[number], anthropicKey: string, replicateToken: string) {
  const pick = pickGroundedReferences(item.brief)
  const groundedEnv = { ...process.env, REFERENCE_IMAGE_GROUNDING: "on", DESIGN_DIRECTOR_IMAGES: "on" } as NodeJS.ProcessEnv
  const plainEnv = { ...process.env, REFERENCE_IMAGE_GROUNDING: "off" } as NodeJS.ProcessEnv
  const { requestModelRationale } = await import("@/lib/design-intelligence/model")
  const { selectReferences } = await import("@/lib/design-intelligence/select")
  const selection = selectReferences([], item.brief)
  const off = await requestModelRationale({ brief: item.brief, selection, trim: "5x8", env: plainEnv })
  const on = await requestModelRationale({
    brief: item.brief,
    selection: { ...selection, imageIds: pick.imageIds, imageNotes: pick.references.map((reference) => ({ id: reference.id, caption: reference.caption })) },
    trim: "5x8",
    env: groundedEnv,
  })
  const photoPrompt = `A postcard photograph for ${item.brief.businessInfo?.name}. ${item.brief.offer}. No logos, no words, no phone numbers, no black rectangles.`
  const photoA = await generateImagen4Jpeg(photoPrompt, { token: replicateToken, aspectRatio: "3:2", env: plainEnv })
  const photoIds = photoReferencesForIndustry(pick.industry).filter((id) => maySendToPhotoModel(id))
  let photoC: Buffer | null = null
  let copyHit = false
  let redactionHit = false
  if (photoIds.length > 0) {
    const refs = []
    for (const id of photoIds) {
      const image = await readGroundedImage(id, groundedEnv)
      if (image) refs.push({ id, bytes: image.bytes })
    }
    if (refs.length > 0) {
      const photoEnv = { ...groundedEnv, REFERENCE_PHOTO_REFERENCES: "on" } as NodeJS.ProcessEnv
      photoC = await generateImagen4Jpeg(photoPrompt, { token: replicateToken, aspectRatio: "3:2", referenceImages: refs, env: photoEnv })
      copyHit = (await copiesAnyReference(photoC, refs.map((reference) => reference.bytes))).tooClose
      redactionHit = await hasFlatBlackRedaction(photoC)
    }
  }
  redactionHit = redactionHit || (await hasFlatBlackRedaction(photoA))
  const dollars = (off.usage?.inputTokens ?? 0) + (on.usage?.inputTokens ?? 0) > 0
    ? Number((((off.usage?.inputTokens ?? 0) + (on.usage?.inputTokens ?? 0)) / 1_000_000 * 2 + ((off.usage?.outputTokens ?? 0) + (on.usage?.outputTokens ?? 0)) / 1_000_000 * 10).toFixed(4))
    : 0
  return {
    name: item.name,
    references: pick.imageIds,
    armA: { input: off.usage?.inputTokens ?? 0, output: off.usage?.outputTokens ?? 0, rationale: Boolean(off.rationale) },
    armB: { input: on.usage?.inputTokens ?? 0, output: on.usage?.outputTokens ?? 0, rationale: Boolean(on.rationale) },
    photos: { armA: true, armC: Boolean(photoC), copyHit, redactionHit, estimatedPhotoUsd: IMAGEN4_ESTIMATED_USD * (photoC ? 2 : 1) },
    estimatedClaudeUsd: dollars,
    anthropicKeyUsed: Boolean(anthropicKey),
  }
}

async function main(): Promise<void> {
  const live = process.argv.includes("--live")
  const report: { mode: string; groundingDefault: boolean; rows: unknown[]; estimatedUsd: number; note: string } = {
    mode: "dry",
    groundingDefault: referenceGroundingEnabled(),
    rows: dryReport(),
    estimatedUsd: 0,
    note: "Dry run. No model was called.",
  }
  const anthropic = process.env.ANTHROPIC_API_KEY?.trim() ?? ""
  const replicate = process.env.REPLICATE_API_TOKEN?.trim() ?? ""
  if (live) {
    if (!anthropic || !replicate) {
      report.note = "Live run was requested, but ANTHROPIC_API_KEY or REPLICATE_API_TOKEN is missing. No model was called. Set both and run again. Production reads lib/design-intelligence/grounding/bundled unless REFERENCE_GROUNDING_DIR is set."
    } else {
      report.mode = "live"
      report.rows = []
      for (const item of briefs) report.rows.push(await liveBrief(item, anthropic, replicate))
      report.estimatedUsd = Number((report.rows as Array<{ estimatedClaudeUsd: number; photos: { estimatedPhotoUsd: number } }>).reduce((sum, row) => sum + row.estimatedClaudeUsd + row.photos.estimatedPhotoUsd, 0).toFixed(4))
      report.note = "Live run. Dollars are estimates from token counts and the published photo price."
    }
  }
  mkdirSync(".data/reference-grounding", { recursive: true })
  writeFileSync(".data/reference-grounding/compare-report.json", `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify(report, null, 2))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
