import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"

import { campaignForCustomer } from "@/lib/campaign-creator/customer-campaign"
import type { Campaign, CampaignBrief, CreativeSpec } from "@/lib/campaign-creator/types"
import { createFileDocumentStore } from "@/lib/storage/document-store"

import { coerceModelRationale, directDesign, directionRecipe, sameComposition, usesSeparatedPanel } from "./art-director"
import { decodePng, knockOutPlainBackground, knockOutRgba, plainBackdropJpeg } from "./cutout"
import { directorUser, schemaExample } from "./model"
import { critiqueCard } from "./critic"
import { BENCHMARK_BRIEFS } from "./benchmark"
import { measureBackdropContrast } from "./backdrop"
import { contrastRatio } from "./contrast"
import { buildOpenAIImagePrompt } from "@/lib/campaign-creator/photography-shot-list"
import { toImageBrief } from "@/lib/campaign-creator/image-brief"
import { composeGridCard, paintedTextRects, rationaleForFailedCutout, rectsIntersect, textInsideSafe, URL_MIN_PT } from "./grid-composer"
import {
  discoverLocalImages,
  loadSeedAnalyses,
  localReferenceRoot,
} from "./library"
import { criticUsesVision, directOneCard, directorMode } from "./pipeline"
import { COMPOSITION_BREAKS, HERO_SCALES, OFFER_KINDS, PALETTE_EMOTIONS, PHOTO_MODES, validateDesignRationale, type DesignRationale } from "./rationale"
import { citationsForDirection, selectReferences } from "./select"
import { checkSimilarity } from "./similarity"
import {
  entriesFromC3poManifest,
  entriesFromMandoIndex,
  entriesFromPhysicalTree,
  syncReferenceLibraries,
  type GithubReader,
} from "./sync"
import roofingExample from "./seed/examples/roofing.json"
import plumbingExample from "./seed/examples/plumbing.json"
import medicareExample from "./seed/examples/medicare.json"

const rulesEnv = { DESIGN_DIRECTOR: "rules", DESIGN_CRITIC: "machine" } as unknown as NodeJS.ProcessEnv

test("the vision director and critic run when the API key is set", () => {
  const key = { ANTHROPIC_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv
  assert.equal(directorMode(key), "model")
  assert.equal(criticUsesVision(key), true)
  assert.equal(directorMode({} as unknown as NodeJS.ProcessEnv), "rules")
  assert.equal(criticUsesVision({} as unknown as NodeJS.ProcessEnv), false)
  assert.equal(directorMode({ ...key, DESIGN_DIRECTOR: "rules" }), "rules")
  assert.equal(criticUsesVision({ ...key, DESIGN_CRITIC: "machine" }), false)
})

test("the seed holds every written analysis", () => {
  const analyses = loadSeedAnalyses()
  assert.equal(analyses.length, 93)
  for (const id of ["PM-047", "PM-054", "PM-022", "PM-056", "PM-057", "MMR-513", "MMR-047", "PM-011"]) {
    assert.ok(analyses.some((analysis) => analysis.id === id), id)
  }
})

test("schema examples validate and a short offer ratio does not", () => {
  for (const example of [roofingExample, plumbingExample, medicareExample]) {
    const result = validateDesignRationale(example)
    assert.equal(result.ok, true, result.ok ? "" : result.errors.join(" "))
  }
  const broken = structuredClone(roofingExample) as { scale_ratios: { offer_to_headline_cap: number } }
  broken.scale_ratios.offer_to_headline_cap = 1.2
  const rejected = validateDesignRationale(broken)
  assert.equal(rejected.ok, false)
})

test("anchors are included and anti-examples are only don'ts", () => {
  const records = loadSeedAnalyses().map((analysis) => ({
    id: analysis.id,
    source: "seed" as const,
    analysis,
    images: [],
    vertical: analysis.vertical,
    grade: analysis.grade,
    needsAnalysis: false,
  }))
  const selection = selectReferences(records, { goal: "Book roof inspections", offer: "$0 inspection" })
  assert.deepEqual(selection.anchors.map((item) => item.id), ["PM-047", "PM-054", "PM-022", "PM-056", "PM-057"])
  const wondercide = selection.anchors.find((item) => item.id === "PM-056")
  assert.match(wondercide?.principle ?? "", /three-color|condensed|product hero/i)
  assert.match(wondercide?.doNotCopy ?? "", /mark/)
  const coupon = selection.anchors.find((item) => item.id === "PM-057")
  assert.match(coupon?.principle ?? "", /offer strip/)
  assert.match(coupon?.doNotCopy ?? "", /barcode/)
  const onlyTrio = selectReferences(records, { goal: "Book roof inspections", offer: "$0 inspection" }, {
    DESIGN_OWNER_FAVORITES: "PM-047,PM-054,PM-022",
  } as unknown as NodeJS.ProcessEnv)
  assert.deepEqual(onlyTrio.anchors.map((item) => item.id), ["PM-047", "PM-054", "PM-022"])
  assert.ok(selection.donts.some((item) => item.id === "MMR-513"))
  assert.ok(selection.donts.some((item) => item.id === "MMR-047"))
  assert.ok(selection.donts.some((item) => item.id === "PM-011"))
  assert.equal(selection.peers.some((item) => item.role === "dont"), false)
  assert.equal(selection.imageIds.includes("MMR-513"), false)
})

test("medicare stays compliance-calm with no deadline", () => {
  const brief: CampaignBrief = {
    goal: "Book a Medicare plan review",
    offer: "Free plan review",
    audience: { description: "People who want a local explanation of their choices" },
  }
  const selection = selectReferences([], brief)
  const result = directDesign({ brief, selection, trim: "6x9" })
  assert.equal(result.rationale.vertical, "medicare_insurance")
  assert.equal(result.rationale.palette.emotion, "compliance_calm")
  assert.equal(result.rationale.offer_treatment.expiry, "none")
  assert.equal(result.rationale.scale_ratios.hero, "headline")
  assert.ok(result.rationale.palette.banned.some((item) => /eagle|notice/i.test(item)))
})

test("the grid card keeps phone, website, scan line, ratio, and safe type", async () => {
  const brief: CampaignBrief = {
    goal: "Book roof inspections",
    offer: "$0 inspection",
    phone: "(619) 555-0148",
    website: "northline.example/book",
    businessInfo: { name: "Northline Roofing" },
    audience: { description: "Homeowners who have not had anyone on the roof" },
  }
  const spec: CreativeSpec = {
    headline: "Wind damage? Free roof check.",
    offer: "$0 inspection",
    phone: brief.phone,
    website: brief.website,
    callToAction: "Call or scan to book",
  }
  const directed = await directOneCard({
    brief,
    spec,
    trim: "5x8",
    businessName: "Northline Roofing",
    records: [],
    env: rulesEnv,
    cardId: "roof",
  })
  const card = directed.card
  assert.equal(card.front.lockup?.qrLabel, "Scan to book")
  assert.ok((card.front.lockup?.qrInches ?? 0) >= 0.75)
  assert.match(card.front.lockup?.phone?.text ?? "", /555-0148/)
  assert.match(card.front.lockup?.website?.text ?? "", /northline\.example\/book/)
  assert.ok((card.front.lockup?.website?.fontPt ?? 0) >= URL_MIN_PT)
  assert.equal(card.front.lockup?.website?.lines.length, 1)
  assert.ok((card.front.lockup?.phone?.fontPt ?? 0) > (card.front.lockup?.website?.fontPt ?? 0))
  assert.ok(card.front.texts.every((text) => textInsideSafe(text.rect, "5x8")))
  assert.equal(intersectingPairs(card.front).length, 0)
  assert.ok(textInsideSafe(card.front.lockup!.rect, "5x8"))
  const offer = card.front.texts.find((text) => text.role === "offer")
  const headline = card.front.texts.find((text) => text.role === "headline")
  assert.ok(offer && headline)
  assert.ok(offer.fontPt >= headline.fontPt * 1.55)
  const qualifier = card.front.texts.find((text) => text.role === "body")
  assert.ok(qualifier)
  assert.ok(qualifier.rect.y <= offer.rect.y + offer.rect.h + 0.08)
  assert.equal(card.front.texts.filter((text) => text.text === "Northline Roofing").length, 1)
  assert.equal(card.front.shapes.some((shape) => shape.role === "starburst"), false)
  assert.equal(directed.critique.autoFails.includes("AF10"), false)
  assert.equal(directed.critique.autoFails.includes("AF1"), false)
  assert.equal(directed.critique.scoreKind, "machine estimate")
  assert.ok(directed.critique.visionScore > 40)
  const wide = composeGridCard({
    rationale: { ...directed.rationale, format: { trim: "6x9", orientation: "landscape" } },
    spec,
    businessName: "Northline Roofing",
  })
  assert.ok(wide.back.texts.every((text) => textInsideSafe(text.rect, "6x9")))
})

test("three directions do not share a grid and proportions", () => {
  const brief: CampaignBrief = {
    goal: "Book roof inspections",
    offer: "Free",
    phone: "(619) 555-0148",
    website: "northline.example/book",
    businessInfo: { name: "Northline Roofing" },
    audience: { description: "Homeowners who have not had anyone on the roof" },
  }
  const selection = selectReferences([], brief)
  const rationales = [0, 1, 2].map((slot) => directDesign({ brief, selection, trim: "5x8", slot }).rationale)
  for (let index = 0; index < rationales.length; index += 1) {
    for (let other = index + 1; other < rationales.length; other += 1) {
      assert.equal(sameComposition(rationales[index]!, rationales[other]!), false)
    }
  }
  const cards = rationales.map((rationale) =>
    composeGridCard({
      rationale,
      spec: { headline: "Wind damage? Free roof check.", offer: "Free", phone: brief.phone, website: brief.website },
      businessName: "Northline Roofing",
    })
  )
  const modes = rationales.map((rationale) => rationale.grid.intentional_break)
  assert.deepEqual(modes, ["integrated", "full-bleed", "panel"])
  assert.equal(modes.filter((mode) => usesSeparatedPanel(mode)).length, 1)
  const lead = cards[0]!.front
  const leadOffer = lead.texts.find((text) => text.role === "offer")
  const leadHeadlines = lead.texts.filter((text) => text.role === "headline")
  assert.ok(leadOffer && leadHeadlines[0])
  assert.ok(leadOffer.fontPt >= leadHeadlines[0].fontPt * 1.55)
  assert.equal(lead.shapes.some((shape) => shape.role === "offer-tile" || shape.role === "type-panel"), false)
  assert.equal(lead.photos.filter((slot) => slot.treatment === "cutout").length, 1)
  assert.equal(lead.photos.filter((slot) => slot.treatment === "thumbnail").length, 0)
  assert.equal(new Set(leadHeadlines.map((text) => text.color)).size, 2)
  assert.equal(lead.texts.filter((text) => text.text === "Northline Roofing").length, 1)
  const qr = lead.lockup?.qrRect
  const phone = lead.lockup?.phone
  const website = lead.lockup?.website
  const subject = lead.photos.find((slot) => slot.treatment === "cutout")
  assert.ok(qr && phone && website && subject)
  assert.ok(qr.y >= website.rect.y + website.rect.h - 0.02)
  assert.ok(qr.y - (website.rect.y + website.rect.h) <= 0.16)
  assert.ok(Math.abs(qr.x - phone.rect.x) < 0.08)
  assert.ok(qr.x + qr.w <= subject.rect.x)
  assert.ok(phone.rect.x + phone.rect.w <= subject.rect.x + 0.04)
  assert.equal(lead.texts.some((text) => /\$\s*0\b/.test(text.text)), false)
  assert.equal(lead.texts.some((text) => text.role === "offer" && text.text === "FREE"), true)
  assert.equal(lead.texts.some((text) => text.role === "headline" && /\bfree\b/i.test(text.text)), false)
  assert.ok(subject.rect.x < 2.4)
  assert.equal(cards[1]!.front.shapes.some((shape) => shape.role === "type-panel" || shape.role === "offer-tile"), false)
  // Split cream panels are retired: the panel direction now composes full-bleed.
  assert.equal(cards[2]!.front.shapes.some((shape) => shape.role === "type-panel"), false)
  for (const card of cards) {
    assert.equal(card.front.shapes.some((shape) => shape.role === "offer-tile"), false)
    assert.equal(intersectingPairs(card.front).length, 0, intersectingPairs(card.front).join(", "))
    assert.ok((card.front.lockup?.phone?.fontPt ?? 0) > (card.front.lockup?.website?.fontPt ?? 99))
    assert.equal(card.front.lockup?.website?.lines.length, 1)
    assert.ok((card.front.lockup?.website?.fontPt ?? 0) >= URL_MIN_PT)
    const offer = card.front.texts.find((text) => text.role === "offer")
    const headline = card.front.texts.find((text) => text.role === "headline")
    assert.equal(offer?.text, "FREE")
    assert.equal(card.front.texts.some((text) => /\$\s*0\b/.test(text.text)), false)
    assert.ok(offer && headline)
    if (rationales[cards.indexOf(card)]?.scale_ratios.hero === "offer") {
      assert.ok(offer.fontPt >= headline.fontPt * 1.55)
    } else {
      assert.ok(headline.fontPt > offer.fontPt)
    }
  }
})

test("a model plan changes the finished card only when grounding is on", () => {
  const brief: CampaignBrief = {
    goal: "Book roof inspections",
    offer: "Free inspection",
    phone: "(619) 555-0148",
    website: "northline.example/book",
    businessInfo: { name: "Northline Roofing" },
    audience: { description: "Homeowners who have not had anyone on the roof" },
  }
  const selection = selectReferences([], brief)
  const spec: CreativeSpec = {
    headline: "Wind damage? Free roof check.",
    offer: "Free inspection",
    phone: brief.phone,
    website: brief.website,
    callToAction: "Call or scan to book",
  }
  const base = directDesign({ brief, selection, trim: "5x8", slot: 0, env: {} as NodeJS.ProcessEnv }).rationale
  const model = structuredClone(base) as DesignRationale
  model.focal_element = {
    kind: "headline",
    description: "The headline is the only type event, set in one color on open paper.",
    visual_weight_pct: 40,
    lead_modality: "type",
    lead_modality_area_pct: 68,
  }
  model.grid = { name: "bands", alignment: "center", intentional_break: "type-led" }
  model.scale_ratios = {
    hero: "headline",
    offer_to_headline_cap: 0.42,
    headline_to_body_cap: 3.4,
    offer_to_body: 1.6,
    front_type_size_count: 3,
  }
  model.offer_treatment = {
    ...model.offer_treatment,
    kind: "headline_is_the_offer",
    placement: "Under the headline, in the second color, with no tile behind it",
  }
  model.eye_path = { pattern: "F", stops: ["the headline", "the work on the roof", "the phone and the code"] }
  const proposed = validateDesignRationale(model)
  assert.equal(proposed.ok, true, proposed.ok ? "" : proposed.errors.join(" "))
  const onEnv = { REFERENCE_IMAGE_GROUNDING: "on" } as unknown as NodeJS.ProcessEnv
  const offEnv = {} as NodeJS.ProcessEnv
  const savedGrounding = process.env.REFERENCE_IMAGE_GROUNDING
  const savedPhoto = process.env.REFERENCE_PHOTO_REFERENCES
  delete process.env.REFERENCE_IMAGE_GROUNDING
  delete process.env.REFERENCE_PHOTO_REFERENCES
  let implicit: ReturnType<typeof directDesign>
  try {
    implicit = directDesign({ brief, selection, trim: "5x8", slot: 0, proposed: model })
  } finally {
    if (savedGrounding === undefined) delete process.env.REFERENCE_IMAGE_GROUNDING
    else process.env.REFERENCE_IMAGE_GROUNDING = savedGrounding
    if (savedPhoto === undefined) delete process.env.REFERENCE_PHOTO_REFERENCES
    else process.env.REFERENCE_PHOTO_REFERENCES = savedPhoto
  }
  const off = directDesign({ brief, selection, trim: "5x8", slot: 0, proposed: model, env: offEnv })
  assert.equal(JSON.stringify(implicit.rationale), JSON.stringify(off.rationale))
  assert.equal(implicit.source, off.source)
  const recipe = directionRecipe({ brief, selection, trim: "5x8" }, 0)
  assert.equal(off.source, "model")
  assert.equal(off.rationale.grid.name, recipe.grid)
  assert.equal(off.rationale.grid.intentional_break, recipe.mode)
  assert.equal(off.rationale.grid.alignment, recipe.alignment)
  assert.equal(off.rationale.scale_ratios.hero, recipe.hero)
  assert.equal(off.rationale.focal_element.kind, recipe.hero === "offer" ? "offer_numeral" : "headline")
  assert.equal(off.rationale.offer_treatment.kind, recipe.hero === "offer" ? "numeral_hero" : "headline_is_the_offer")
  const on = directDesign({ brief, selection, trim: "5x8", slot: 0, proposed: model, env: onEnv })
  assert.equal(on.source, "model")
  assert.equal(on.rationale.grid.name, "bands")
  assert.equal(on.rationale.grid.alignment, "center")
  assert.equal(on.rationale.grid.intentional_break, "type-led")
  assert.equal(on.rationale.scale_ratios.hero, "headline")
  assert.equal(on.rationale.scale_ratios.offer_to_headline_cap, 0.42)
  assert.equal(on.rationale.focal_element.kind, "headline")
  assert.equal(on.rationale.focal_element.lead_modality, "type")
  assert.equal(on.rationale.offer_treatment.kind, "headline_is_the_offer")
  assert.equal(on.rationale.offer_treatment.placement, model.offer_treatment.placement)
  assert.equal(on.rationale.eye_path.pattern, "F")
  assert.notEqual(JSON.stringify(on.rationale), JSON.stringify(off.rationale))
  const cardOn = composeGridCard({ rationale: on.rationale, spec, businessName: "Northline Roofing" })
  const cardOff = composeGridCard({ rationale: off.rationale, spec, businessName: "Northline Roofing" })
  assert.equal(cardOff.front.photos[0]?.treatment, "cutout")
  assert.equal(cardOn.front.photos[0]?.treatment, "cover")
  assert.equal(cardOn.front.shapes.some((shape) => shape.role === "band"), true)
  assert.equal(cardOff.front.shapes.some((shape) => shape.role === "band"), false)
  for (const slot of [1, 2]) {
    const kept = directDesign({ brief, selection, trim: "5x8", slot, proposed: model, env: onEnv })
    const rules = directDesign({ brief, selection, trim: "5x8", slot, env: onEnv })
    assert.equal(kept.source, "rules")
    assert.equal(kept.rationale.grid.name, rules.rationale.grid.name)
    assert.equal(kept.rationale.grid.intentional_break, rules.rationale.grid.intentional_break)
    assert.equal(kept.rationale.scale_ratios.hero, rules.rationale.scale_ratios.hero)
    assert.equal(kept.rationale.offer_treatment.kind, rules.rationale.offer_treatment.kind)
  }
  const unsupported = structuredClone(model) as DesignRationale
  unsupported.grid = { ...unsupported.grid, intentional_break: "none" }
  const fallen = directDesign({ brief, selection, trim: "5x8", slot: 0, proposed: unsupported, env: onEnv })
  assert.equal(fallen.rationale.grid.name, recipe.grid)
  assert.equal(fallen.rationale.grid.intentional_break, recipe.mode)
  assert.equal(fallen.rationale.scale_ratios.hero, recipe.hero)
  const sentence = structuredClone(model) as DesignRationale
  sentence.grid = { name: "bands", alignment: "center", intentional_break: "a solid dark panel cuts across the lower third" }
  sentence.density_targets = { ...sentence.density_targets, boxed_modules_max: 1 as 3, starbursts_max: 0 as 1 }
  assert.equal(validateDesignRationale(sentence).ok, false)
  const spoken = directDesign({ brief, selection, trim: "5x8", slot: 0, proposed: sentence, env: onEnv })
  assert.equal(spoken.source, "model")
  assert.equal(spoken.rationale.grid.intentional_break, "dark-offer-field")
  assert.equal(spoken.rationale.grid.name, "bands")
  assert.equal(spoken.rationale.density_targets.boxed_modules_max, 3)
  assert.equal(spoken.rationale.density_targets.starbursts_max, 1)
  assert.equal((coerceModelRationale(sentence) as DesignRationale).grid.intentional_break, "dark-offer-field")
})

test("a medicare model plan still leaves the card calm and readable", () => {
  const brief: CampaignBrief = {
    goal: "Book a Medicare plan review",
    offer: "Free plan review",
    audience: { description: "People who want a local explanation of their choices" },
  }
  const selection = selectReferences([], brief)
  const base = directDesign({ brief, selection, trim: "5x8", env: {} as NodeJS.ProcessEnv }).rationale
  const model = structuredClone(base) as DesignRationale
  model.palette = { ...model.palette, emotion: "urgency_real", accent_hex: "#F3F0E8" }
  model.offer_treatment = { ...model.offer_treatment, expiry: "Act now", kind: "numeral_hero" }
  model.scale_ratios = { ...model.scale_ratios, hero: "offer", offer_to_headline_cap: 1.8 }
  model.grid = { name: "thirds", alignment: "left", intentional_break: "type-led" }
  model.focal_element = { ...model.focal_element, kind: "offer_numeral", lead_modality: "offer_field" }
  const proposed = validateDesignRationale(model)
  assert.equal(proposed.ok, true, proposed.ok ? "" : proposed.errors.join(" "))
  const directed = directDesign({
    brief,
    selection,
    trim: "5x8",
    proposed: model,
    env: { REFERENCE_IMAGE_GROUNDING: "on" } as unknown as NodeJS.ProcessEnv,
  })
  assert.equal(directed.source, "model")
  assert.equal(directed.rationale.palette.emotion, "compliance_calm")
  assert.equal(directed.rationale.offer_treatment.expiry, "none")
  assert.equal(directed.rationale.offer_treatment.kind, "concrete_step_no_discount")
  assert.equal(directed.rationale.scale_ratios.hero, "headline")
  assert.ok(directed.rationale.scale_ratios.offer_to_headline_cap < 1)
  assert.ok(directed.rationale.palette.banned.some((item) => /eagle|notice/i.test(item)))
  assert.notEqual(directed.rationale.palette.accent_hex.toLowerCase(), "#f3f0e8")
  assert.equal(directed.rationale.grid.intentional_break, "type-led")
  assert.equal(directed.rationale.grid.name, "thirds")
})

test("the director prompt shows a format example and the validator's allowed values", () => {
  const brief: CampaignBrief = { goal: "Book roof inspections", offer: "Free inspection" }
  const selection = selectReferences([], brief)
  const example = schemaExample({ brief, selection, trim: "5x8" })
  const prompt = directorUser(brief, selection, "5x8")
  assert.ok(prompt.includes(example))
  assert.match(example, /FORMAT EXAMPLE ONLY \(do not copy its layout choices\)/)
  assert.match(example, new RegExp(`grid\\.intentional_break must be exactly one of ${COMPOSITION_BREAKS.join(", ")}`))
  assert.match(example, /offer_to_body must be at least 1\.5/)
  assert.match(example, new RegExp(`photo_brief\\.mode must be one of ${PHOTO_MODES.join(", ")}`))
  assert.match(example, /type_pairing\.family_count must be 1 or 2/)
  assert.match(example, new RegExp(`palette\\.emotion must be one of ${PALETTE_EMOTIONS.join(", ")}`))
  assert.match(example, /Do not use a plain white or cream ground/)
  assert.match(example, /boxed_modules_max must be 3 and starbursts_max must be 1/)
  assert.match(example, /When the headline is the hero the offer stays smaller than the headline/)
  assert.match(example, /eye_path needs a pattern and exactly three stops/)
  assert.match(example, new RegExp(`scale_ratios\\.hero must be one of ${HERO_SCALES.join(", ")}`))
  assert.match(example, new RegExp(`offer_treatment\\.kind must be one of ${OFFER_KINDS.join(", ")}`))
  const parsed = JSON.parse(example.slice(example.indexOf("{")))
  const validated = validateDesignRationale(parsed)
  assert.equal(validated.ok, true, validated.ok ? "" : validated.errors.join(" "))
})

test("a flat backdrop knocks out and a real scene stays", () => {
  const jpeg = plainBackdropJpeg(48, 32, { x: 16, y: 8, w: 16, h: 14 })
  const knocked = knockOutPlainBackground(jpeg)
  assert.equal(knocked.changed, true)
  const png = decodePng(knocked.bytes)
  assert.ok(png)
  assert.equal(png.rgba[3], 0)
  const subject = (10 * 48 + 24) * 4
  assert.equal(png.rgba[subject + 3], 255)
  const scene = Buffer.alloc(16 * 16 * 4, 255)
  const corner = (2 * 16 + 2) * 4
  scene[corner] = 10
  scene[corner + 1] = 20
  scene[corner + 2] = 30
  assert.equal(knockOutRgba(scene, 16, 16), null)
  const gradient = gentleGrayGradient(40, 28)
  const knockedGradient = knockOutRgba(gradient, 40, 28)
  assert.ok(knockedGradient)
  assert.equal(knockedGradient[3], 0)
  const figure = (14 * 40 + 20) * 4
  assert.equal(knockedGradient[figure], 12)
  assert.equal(knockedGradient[figure + 1], 90)
  assert.equal(knockedGradient[figure + 2], 200)
  assert.equal(knockedGradient[figure + 3], 255)
  assert.ok(transparentShare(knockedGradient) <= 0.7)
  const flat = Buffer.alloc(40 * 30 * 4, 255)
  for (let index = 0; index < flat.length; index += 4) {
    flat[index] = 214
    flat[index + 1] = 214
    flat[index + 2] = 214
  }
  for (let y = 4; y < 26; y += 1) {
    for (let x = 4; x < 36; x += 1) {
      const index = (y * 40 + x) * 4
      flat[index] = 20 + (x - 4)
      flat[index + 1] = 30
      flat[index + 2] = 40
    }
  }
  const legacy = legacyCornerKnockOut(flat, 40, 30)
  const current = knockOutRgba(flat, 40, 30)
  assert.ok(legacy && current)
  assert.ok(transparentShare(current) <= transparentShare(legacy) + 0.001)
  assert.ok(transparentShare(current) <= 0.7)
  const body = (15 * 40 + 20) * 4
  assert.equal(current[body + 3], 255)
  assert.equal(current[body], flat[body])
  const horizon = Buffer.alloc(24 * 16 * 4, 255)
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 24; x += 1) {
      const index = (y * 24 + x) * 4
      const sky = y < 8
      horizon[index] = sky ? 90 : 40
      horizon[index + 1] = sky ? 150 : 110
      horizon[index + 2] = sky ? 210 : 35
    }
  }
  assert.equal(knockOutRgba(horizon, 24, 16), null)
})

function gentleGrayGradient(width: number, height: number): Buffer {
  const rgba = Buffer.alloc(width * height * 4, 255)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const tx = x / (width - 1)
      const ty = y / (height - 1)
      const index = (y * width + x) * 4
      rgba[index] = Math.round(204 + (245 - 204) * tx * ty)
      rgba[index + 1] = Math.round(202 + (241 - 202) * tx * ty)
      rgba[index + 2] = Math.round(201 + (238 - 201) * tx * ty)
    }
  }
  for (let y = 4; y < height - 4; y += 1) {
    for (let x = 4; x < width - 4; x += 1) {
      const index = (y * width + x) * 4
      rgba[index] = 12
      rgba[index + 1] = 90
      rgba[index + 2] = 200
    }
  }
  return rgba
}

function transparentShare(rgba: Buffer): number {
  let clear = 0
  const pixels = rgba.length / 4
  for (let index = 3; index < rgba.length; index += 4) {
    if ((rgba[index] ?? 255) < 128) clear += 1
  }
  return clear / pixels
}

/** The previous corner matcher: one sample color, cleared only within 46. */
function legacyCornerKnockOut(rgba: Buffer, width: number, height: number): Buffer | null {
  const points = [
    [2, 2],
    [width - 3, 2],
    [2, height - 3],
    [width - 3, height - 3],
  ]
  const colors = points.map(([x, y]) => {
    const index = ((y ?? 0) * width + (x ?? 0)) * 4
    return [rgba[index] ?? 0, rgba[index + 1] ?? 0, rgba[index + 2] ?? 0]
  })
  const first = colors[0]
  if (!first) return null
  for (const color of colors) {
    if (Math.abs(color[0]! - first[0]!) + Math.abs(color[1]! - first[1]!) + Math.abs(color[2]! - first[2]!) > 36) return null
  }
  const sample = [0, 1, 2].map((channel) => Math.round(colors.reduce((sum, color) => sum + (color[channel] ?? 0), 0) / colors.length))
  const next = Buffer.from(rgba)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      const distance = Math.abs((next[index] ?? 0) - (sample[0] ?? 0)) + Math.abs((next[index + 1] ?? 0) - (sample[1] ?? 0)) + Math.abs((next[index + 2] ?? 0) - (sample[2] ?? 0))
      if (distance < 28) next[index + 3] = 0
      else if (distance < 46) next[index + 3] = Math.round((next[index + 3] ?? 255) * ((distance - 28) / 18))
    }
  }
  return next
}

test("each direction cites different mailers from the library", () => {
  const records = loadSeedAnalyses().map((analysis) => ({
    id: analysis.id,
    source: "seed" as const,
    analysis,
    images: [],
    vertical: analysis.vertical,
    grade: analysis.grade,
    needsAnalysis: false,
  }))
  const brief: CampaignBrief = { goal: "Book roof inspections", offer: "Free" }
  const selection = selectReferences(records, brief)
  const cited = [0, 1, 2].map((slot) =>
    citationsForDirection(records, brief, directionRecipe({ brief, selection, trim: "5x8" }, slot).mode)
  )
  const ids = cited.map((items) => items.map((item) => item.mmrId).join(","))
  assert.equal(new Set(ids).size, 3)
  assert.ok(cited[0]?.some((item) => item.mmrId === "PM-047"))
  assert.ok(cited[0]?.some((item) => item.mmrId === "PM-041"))
  assert.match(cited[0]?.find((item) => item.mmrId === "PM-047")?.whyItWorks ?? "", /1\.6/)
  assert.equal(cited[1]?.some((item) => item.mmrId === "PM-047"), false)
  assert.ok(cited[1]?.some((item) => item.mmrId === "PM-052"))
  assert.ok(cited[2]?.some((item) => item.mmrId === "PM-022"))
  assert.equal(
    cited.some((items) => ["PM-047", "PM-054", "PM-022"].every((id) => items.some((item) => item.mmrId === id))),
    false
  )
  for (const items of cited) {
    assert.ok(items.length >= 1)
    for (const item of items) {
      assert.match(item.whyItWorks, /[.!?]$/)
      assert.doesNotMatch(item.whyItWorks, /\bcopy\b/i)
      assert.equal(["MMR-513", "MMR-047", "MMR-047-2", "PM-011"].includes(item.mmrId), false)
      assert.equal(/private/i.test(item.mmrId), false)
    }
  }
})

test("dark type on the photograph hard-fails and scores well below an A", async () => {
  const brief: CampaignBrief = {
    goal: "Book roof replacement estimates",
    offer: "$500 off",
    phone: "(619) 555-0148",
    website: "northline.example/book",
  }
  const directed = await directOneCard({
    brief,
    spec: {
      headline: "See The Ceiling Stain",
      offer: "$500 off",
      phone: brief.phone,
      website: brief.website,
    },
    trim: "5x8",
    records: [],
    env: rulesEnv,
    cardId: "ceiling",
  })
  const trim = { x: 0, y: 0, w: 8, h: 5 }
  const covered = {
    ...directed.card,
    front: {
      ...directed.card.front,
      photos: [{ id: "photo", role: "photo" as const, rect: trim, bleed: true }],
      shapes: directed.card.front.shapes.filter((shape) => shape.role !== "type-panel"),
      texts: directed.card.front.texts.map((text) => ({ ...text, color: "#3a3a3a" })),
      lockup: directed.card.front.lockup
        ? {
            ...directed.card.front.lockup,
            phone: directed.card.front.lockup.phone
              ? { ...directed.card.front.lockup.phone, color: "#3a3a3a" }
              : undefined,
            website: directed.card.front.lockup.website
              ? { ...directed.card.front.lockup.website, color: "#3a3a3a" }
              : undefined,
          }
        : null,
    },
  }
  const critique = critiqueCard(covered, directed.rationale, "See The Ceiling Stain $500 off")
  assert.ok(critique.autoFails.includes("AF1"))
  assert.ok(critique.visionScore <= 40)
  assert.equal(critique.scoreKind, "machine estimate")
  assert.equal(critique.passed, false)
})

test("a copied benchmark phone is rejected", async () => {
  const brief: CampaignBrief = { goal: "Book roof inspections", offer: "$0 inspection" }
  const directed = await directOneCard({
    brief,
    spec: { headline: "Wind damage? Free roof check.", offer: "$0 inspection", phone: "858-358-6454", website: "example.com/book" },
    trim: "5x8",
    records: [],
    env: rulesEnv,
  })
  const similarity = checkSimilarity(directed.card, "Call 858-358-6454", brief)
  assert.equal(similarity.tooClose, true)
})

test("the real Mando index shape is read and private paths are dropped", async () => {
  const entries = entriesFromMandoIndex([
    { mmr_id: "MMR-019", vertical: "plumbing", path: "images/MMR-019.jpg", side: "front" },
    { mmr_id: "MMR-900", path: "private/MMR-900.jpg" },
  ])
  assert.equal(entries[0]?.id, "MMR-019")
  assert.equal(entries[0]?.imagePath, "images/MMR-019.jpg")
  assert.equal(entries[1]?.imagePath, undefined)
  assert.ok(entries[1]?.skippedPrivate.includes("private/MMR-900.jpg"))

  const manifest = entriesFromC3poManifest({
    source: "chat",
    files: [{ seq: 1, sha256: "abc", mime: "image/jpeg" }],
  })
  assert.equal(manifest.length, 0)

  const tree = await entriesFromPhysicalTree(
    {
      async getJson() { return null },
      async getBytes() { return null },
      async listDir(dir) {
        if (dir === "assets/physical") {
          return [
            { name: "PM-055", path: "assets/physical/PM-055", type: "dir" },
            { name: "private", path: "assets/physical/private", type: "dir" },
          ]
        }
        return [
          { name: "front-01.jpg", path: "assets/physical/PM-055/front-01.jpg", type: "file" },
          { name: "secret.jpg", path: "assets/physical/PM-055/private/secret.jpg", type: "file" },
        ]
      },
    },
    "cursor/visual-reference-corpus-3752"
  )
  const piece = tree.find((entry) => entry.id === "PM-055")
  assert.equal(piece?.imagePath, "assets/physical/PM-055/front-01.jpg")
  assert.ok(piece?.skippedPrivate.some((file) => file.includes("private")))
  assert.equal(tree.some((entry) => entry.id === "private"), false)

  const directory = await mkdtemp(path.join(os.tmpdir(), "design-library-"))
  const reader: GithubReader = {
    async getJson(file) {
      if (file === "images/index.json") {
        return [{ mmr_id: "MMR-777", vertical: "roofing", path: "images/MMR-777.jpg" }]
      }
      return { files: [] }
    },
    async getBytes() {
      return { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" }
    },
    async listDir() { return [] },
  }
  const report = await syncReferenceLibraries({
    env: { RESEARCH_GITHUB_TOKEN: "test" } as unknown as NodeJS.ProcessEnv,
    reader,
    store: createFileDocumentStore(directory),
    now: "2026-10-17T00:00:00.000Z",
  })
  assert.ok(report.added.includes("MMR-777"))
  await rm(directory, { recursive: true })
})

test("local discovery ignores private files and provenance notes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "reference-library-"))
  await mkdir(path.join(root, "mando", "images"), { recursive: true })
  await mkdir(path.join(root, "c3po", "assets", "physical", "PM-047"), { recursive: true })
  await mkdir(path.join(root, "c3po", "assets", "physical", "private"), { recursive: true })
  await writeFile(path.join(root, "mando", "images", "index.json"), JSON.stringify([
    { mmr_id: "MMR-019", path: "images/MMR-019.jpg", side: "front" },
    { mmr_id: "MMR-900", path: "private/MMR-900.jpg" },
  ]))
  await writeFile(path.join(root, "mando", "images", "MMR-019.jpg"), Buffer.from([0xff, 0xd8]))
  await writeFile(path.join(root, "c3po", "assets", "physical", "PM-047", "front-01.jpg"), Buffer.from([0xff, 0xd8]))
  await writeFile(path.join(root, "c3po", "assets", "physical", "PM-047", "front-01.provenance.json"), "{}")
  await writeFile(path.join(root, "c3po", "assets", "physical", "private", "secret.jpg"), Buffer.from([0xff, 0xd8]))
  const found = discoverLocalImages(root)
  assert.ok(found.get("MMR-019")?.some((image) => image.path.endsWith("MMR-019.jpg")))
  assert.equal(found.has("MMR-900"), false)
  assert.equal(found.has("private"), false)
  assert.ok(found.get("PM-047")?.every((image) => image.path.endsWith(".jpg")))
  assert.equal(localReferenceRoot({} as unknown as NodeJS.ProcessEnv).endsWith(`${path.sep}.data${path.sep}reference-library`), true)
  await rm(root, { recursive: true })
})

test("the benchmark set is the eight briefs and scores stay off the customer campaign", async () => {
  assert.equal(BENCHMARK_BRIEFS.length, 8)
  assert.deepEqual(
    BENCHMARK_BRIEFS.map((item) => item.id),
    ["roofing-storm", "roofing-replace", "roofing-repair", "plumbing", "hvac", "medicare", "real-estate", "general"]
  )
  const brief = BENCHMARK_BRIEFS[5]!
  const directed = await directOneCard({
    brief: brief.brief,
    spec: brief.spec,
    trim: brief.trim,
    businessName: brief.brief.businessInfo?.name,
    records: [],
    env: rulesEnv,
    cardId: brief.id,
  })
  assert.equal(directed.rationale.palette.emotion, "compliance_calm")
  assert.equal(directed.rounds <= 3, true)
  const campaign = {
    id: "c",
    ownerId: "o",
    status: "creative_ready",
    brief: brief.brief,
    creative: {
      directions: [
        {
          id: "d",
          name: "Local",
          rationale: "A calm review.",
          designedToDrive: "reviews",
          tags: [],
          spec: { ...brief.spec, designRationale: directed.rationale },
          research: {
            sources: [],
            layoutSummary: "One headline.",
            parameters: {
              headlineScale: 3,
              headlinePosition: "beside_photo",
              photoShare: 0.6,
              photoCrop: "open",
              offerBadge: "none",
              colorBlock: "field",
            },
            quality: directed.critique.visionScore
              ? {
                  score: directed.critique.visionScore / 10,
                  rubricPassed: 1,
                  rubricTotal: 1,
                  hierarchy: 1,
                  legibility: 1,
                  offerClarity: 1,
                  photoRelevance: 1,
                  craftResemblance: 1,
                  attempts: 1,
                  notes: ["Internal vision score"],
                }
              : undefined,
          },
          recommended: true,
          createdAt: "2026-10-17T00:00:00.000Z",
        },
      ],
      revisions: [],
    },
    transcript: [],
    readyForBriefReview: false,
    createdAt: "2026-10-17T00:00:00.000Z",
    updatedAt: "2026-10-17T00:00:00.000Z",
  } satisfies Campaign
  const customer = campaignForCustomer(campaign)
  assert.equal(customer.creative.directions[0]?.research?.quality, undefined)
  assert.ok(customer.creative.directions[0]?.spec.designRationale)
})

test("every composition keeps readable type, a real back, and response devices apart", () => {
  const roofing = structuredClone(roofingExample) as DesignRationale
  const spec: CreativeSpec = {
    headline: "The roof can wait one more storm.",
    subheadline: "A short visit tells you what the wind did.",
    offer: "Free inspection this month",
    phone: "(619) 555-0148",
    website: "https://northline.example/book",
    callToAction: "Call or scan",
    imageryRole: "neighborhood",
    leadJob: "offer",
    layoutVariant: "image_grounded",
    visualDirection: "A person on a coastal trail, smiling on a bright hike with the ocean behind them and no dental office in sight.",
  }
  const pale = { rgba: Buffer.alloc(32 * 20 * 4, 245), width: 32, height: 20 }
  const sizes = ["5x8", "6x9", "6x11"] as const
  for (const mode of COMPOSITION_BREAKS) {
    for (const trim of sizes) {
      const rationale = structuredClone(roofing)
      rationale.format = { trim, orientation: "landscape" }
      rationale.grid = { ...rationale.grid, intentional_break: mode }
      rationale.scale_ratios = { ...rationale.scale_ratios, hero: "headline", offer_to_headline_cap: 0.5 }
      const card = composeGridCard({ rationale, spec, businessName: "Northline Roofing" })
      const response = responseBoxes(card.front)
      for (let index = 0; index < response.length; index += 1) {
        for (let other = index + 1; other < response.length; other += 1) {
          assert.equal(
            rectsIntersect(response[index]!.rect, response[other]!.rect),
            false,
            `${mode} ${trim} ${response[index]!.role} overlaps ${response[other]!.role}`
          )
        }
      }
      assert.ok(card.back.texts.some((text) => text.text.trim().length > 0), `${mode} ${trim} back`)
      const paper = card.back.palette.paper
      for (const text of card.back.texts) {
        if (!text.text.trim()) continue
        assert.ok(contrastRatio(text.color, paper) >= 4.5, `${mode} ${trim} back ${text.role} ${text.color} on ${paper}`)
      }
      if (mode === "full-bleed" || mode === "panel") {
        const contrast = measureBackdropContrast(card, pale)
        assert.ok(contrast.worst >= 4.5, `${mode} ${trim} photo contrast ${contrast.worst}`)
        assert.equal(contrast.failing.length, 0)
      }
    }
  }
  const quote = "A written auto insurance quote"
  for (const trim of sizes) {
    const integrated = structuredClone(roofing)
    integrated.format = { trim, orientation: "landscape" }
    integrated.vertical = "general_local_service"
    integrated.grid = { ...integrated.grid, intentional_break: "integrated" }
    integrated.scale_ratios = { ...integrated.scale_ratios, hero: "offer", offer_to_headline_cap: 1.8 }
    const card = composeGridCard({
      rationale: rationaleForFailedCutout(integrated),
      spec: { ...spec, headline: "Your rate, in writing", offer: quote },
      businessName: "Northline Insurance",
    })
    assert.ok(card.front.shapes.some((shape) => shape.role === "band"), `${trim} failed cutout uses the band`)
    const devices = [
      ...responseBoxes(card.front),
      ...card.front.texts
        .filter((text) => (text.role === "offer" || text.role === "body") && text.text.trim())
        .map((text) => ({ role: text.role, rect: text.rect })),
    ]
    for (let index = 0; index < devices.length; index += 1) {
      for (let other = index + 1; other < devices.length; other += 1) {
        assert.equal(
          rectsIntersect(devices[index]!.rect, devices[other]!.rect),
          false,
          `${trim} fallback ${devices[index]!.role} overlaps ${devices[other]!.role}`
        )
      }
    }
    const band = card.front.shapes.find((shape) => shape.role === "band")
    assert.ok(band)
    for (const text of card.front.texts.filter((item) => item.role === "offer" && item.text.trim())) {
      assert.equal(text.overflows, false, `${trim} offer overflows`)
      assert.ok(text.rect.y + text.rect.h <= band.rect.y + band.rect.h + 0.02, `${trim} offer leaves the band`)
    }
    assert.match(card.front.texts.map((text) => text.text).join(" "), /written auto insurance quote/i)
  }
  const bare = structuredClone(roofing)
  bare.format = { trim: "5x8", orientation: "landscape" }
  bare.grid = { ...bare.grid, intentional_break: "full-bleed" }
  bare.scale_ratios = { ...bare.scale_ratios, hero: "headline", offer_to_headline_cap: 0.5 }
  const unbacked = composeGridCard({ rationale: bare, spec, businessName: "Northline Roofing" })
  unbacked.front = { ...unbacked.front, shapes: unbacked.front.shapes.filter((shape) => shape.role !== "local-scrim") }
  const missed = measureBackdropContrast(unbacked, pale)
  assert.ok(missed.worst < 4.5)
})

test("every mode's photo prompt names the brief subject, not a borrowed trail", () => {
  const roofing = structuredClone(roofingExample) as DesignRationale
  const campaign: CampaignBrief = {
    goal: "Book a dental cleaning",
    offer: "A new-patient cleaning",
    businessInfo: { name: "Elm Dental" },
    audience: { description: "Families" },
  }
  for (const mode of COMPOSITION_BREAKS) {
    const rationale = structuredClone(roofing)
    rationale.vertical = "general_local_service"
    rationale.grid = { ...rationale.grid, intentional_break: mode }
    const spec: CreativeSpec = {
      headline: "The visit you keep putting off",
      offer: "A new-patient cleaning",
      imageryRole: "neighborhood",
      leadJob: "offer",
      layoutVariant: "image_grounded",
      visualDirection: "A person on a coastal trail, smiling on a bright hike with the ocean behind them.",
      designRationale: rationale,
    }
    const brief = toImageBrief(spec, {
      campaign,
      variationKey: mode,
      researchPhotoNote: "A person on a coastal trail, bright hike, borrowed from another mailer.",
    })
    assert.ok(brief)
    const prompt = buildOpenAIImagePrompt(brief)
    assert.match(prompt, /A new-patient cleaning/)
    assert.match(prompt, /dental/i)
    assert.doesNotMatch(prompt, /coastal trail|bright hike/i)
  }
})

test("a design-slot note is not printed as the back copy", () => {
  const roofing = structuredClone(roofingExample) as DesignRationale
  roofing.format = { trim: "5x8", orientation: "landscape" }
  const notes = [
    "one before-and-after proof photo",
    "a short proof line about workmanship, no invented count or testimonial",
    "short list of coverage talking points",
    "required Medicare disclaimer and licensing language",
    "what the visit includes",
    "one job photo sequence",
  ]
  const offer = "A written auto insurance quote"
  for (const note of notes) {
    const rationale = structuredClone(roofing)
    rationale.trust = { ...rationale.trust, back_only: [note, "the same phone"] }
    const card = composeGridCard({
      rationale,
      spec: { headline: "Your rate, in writing", offer, phone: "(619) 555-0148", website: "northline.example" },
      businessName: "Northline Insurance",
      disclaimer: "Not connected with or endorsed by the U.S. government or the federal Medicare program.",
    })
    const spoken = card.back.texts.map((text) => text.text).join(" ")
    assert.equal(spoken.includes(note), false, note)
    assert.match(spoken, /written auto insurance quote/i, note)
    assert.match(spoken, /Not connected with or endorsed/)
  }
  const kept = structuredClone(roofing)
  kept.trust = { ...kept.trust, back_only: ["Family owned, and the crew lives in this county."] }
  const card = composeGridCard({
    rationale: kept,
    spec: { headline: "Your rate, in writing", offer, phone: "(619) 555-0148", website: "northline.example" },
    businessName: "Northline Insurance",
  })
  assert.match(card.back.texts.map((text) => text.text).join(" "), /Family owned, and the crew lives in this county/)
})

test("a failed cutout becomes a cover photograph instead of a gray plate in the subject hole", () => {
  const roofing = structuredClone(roofingExample) as DesignRationale
  roofing.format = { trim: "5x8", orientation: "landscape" }
  roofing.grid = { ...roofing.grid, intentional_break: "integrated" }
  const spec: CreativeSpec = {
    headline: "Wind damage? Free roof check.",
    offer: "Free inspection",
    phone: "(619) 555-0148",
    website: "northline.example/book",
  }
  const switched = rationaleForFailedCutout(roofing)
  assert.equal(switched.grid.intentional_break, "full-bleed")
  const card = composeGridCard({ rationale: switched, spec, businessName: "Northline Roofing", photoAsCover: true })
  assert.equal(card.front.photos.some((slot) => slot.treatment === "cutout"), false)
  assert.equal(card.front.photos.some((slot) => slot.treatment === "cover"), true)
  assert.ok(card.front.photos.some((slot) => slot.rect.w >= 7))
})

function responseBoxes(plan: Parameters<typeof paintedTextRects>[0]): Array<{ role: string; rect: { x: number; y: number; w: number; h: number } }> {
  const lock = plan.lockup
  const items: Array<{ role: string; rect: { x: number; y: number; w: number; h: number } }> = []
  if (lock && lock.qrRect.w > 0.05) items.push({ role: "qr", rect: lock.qrRect })
  if (lock?.phone?.text) items.push({ role: "phone", rect: lock.phone.rect })
  if (lock?.website?.text) items.push({ role: "url", rect: lock.website.rect })
  return items
}

function intersectingPairs(plan: Parameters<typeof paintedTextRects>[0]): string[] {
  const boxes = paintedTextRects(plan)
  const hits: string[] = []
  for (let index = 0; index < boxes.length; index += 1) {
    for (let other = index + 1; other < boxes.length; other += 1) {
      if (rectsIntersect(boxes[index]!.rect, boxes[other]!.rect)) {
        hits.push(`${boxes[index]!.role}+${boxes[other]!.role}`)
      }
    }
  }
  return hits
}
