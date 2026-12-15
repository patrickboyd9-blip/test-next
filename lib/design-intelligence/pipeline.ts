import type { CampaignBrief, CreativeDirection, ResearchQuality } from "@/lib/campaign-creator/types"
import { withRequiredDisclosures } from "@/lib/research-library/auto-disclosures"
import type { GenerateDirectionsResult } from "@/lib/campaign-creator/creative-engine"
import { MEDICARE_AGENT_DISCLAIMER, isMedicareAgentBrief } from "@/lib/campaign-creator/medicare-compliance"
import { withBriefContact } from "@/lib/campaign-creator/studio-contact"
import type { CreativeCanvas } from "@/lib/campaign-creator/creative-canvas"

import { directDesign, directionRecipe } from "./art-director"
import { emptyCost, estimateUsd, logTokenCost, type TokenCost } from "./cost"
import {
  CRITIC_ROUND_CAP,
  VISION_PASS,
  applyStructuralEdit,
  critiqueCard,
  type Critique,
} from "./critic"
import { composeGridCard, type GridCard } from "./grid-composer"
import { loadLibrary, type LibraryRecord } from "./library"
import type { DesignRationale, TrimSize } from "./rationale"
import { referenceGroundingEnabled } from "./grounding/flag"
import { readGroundedImage } from "./grounding/images"
import { copiesAnyReference } from "./grounding/visual-similarity"
import { citationsForDirection, groundedImageIds, groundedSelectionNotes, selectReferences, type DirectionCitation, type ReferenceSelection } from "./select"
import { checkSimilarity, type SimilarityResult } from "./similarity"
import { requestModelRationale, requestVisionCritique, type ModelUsage } from "./model"
import { attorneyAdMark } from "./attorney-compliance"
import { compliantSpec, compliantSpecForIndustry, hasBlockedClaim } from "@/lib/research-library/compliance"
import { industryForBrief } from "@/lib/research-library/industry"
import { polishTradeCopy } from "./trade-subline"
import { tradeHeadlineFallback } from "./persuasion"
import { alignStormHeadlines } from "./persuasion"
import { normalizeQuestion } from "@/lib/research-library/compliance"
import { applyOutcomeHeadline, clientFactText, distinctRoofingHeadlines, persuasionVertical } from "./persuasion"
import { renderStudioCardPng } from "./studio-render"
import { viewSelection, type ImageView } from "./view-images"
import { formatArtDirectorEvidence, goldExpectationFromHits, layoutTuneFromHits } from "@/lib/research-library/evidence"
import { researchHitsForBrief } from "@/lib/research-library"
import { applySteeredCopy, applySteeredRationale, steerSpecFromResearch, type EvidenceTrace } from "@/lib/research-library/steer"

export interface DirectedCard {
  rationale: DesignRationale
  card: GridCard
  critique: Critique
  similarity: SimilarityResult
  rounds: number
  edits: string[]
  costs: TokenCost[]
  shown: boolean
  viewed: ImageView[]
  evidenceTrace?: EvidenceTrace
  /** Headline, offer, and layout after research steering. */
  resolvedSpec: CreativeDirection["spec"]
}

export async function directOneCard(input: {
  brief: CampaignBrief
  spec: CreativeDirection["spec"]
  businessName?: string
  trim?: TrimSize
  records?: LibraryRecord[]
  env?: NodeJS.ProcessEnv
  cardId?: string
  researchHits?: import("@/lib/research-library/types").RetrievalHit[]
}): Promise<DirectedCard> {
  const env = input.env ?? process.env
  const records = input.records ?? (await loadLibrary())
  const selection = selectReferences(records, input.brief)
  const trim = input.trim ?? "5x8"
  const cardId = input.cardId ?? "card"
  const hits = input.researchHits ?? []
  const tune = layoutTuneFromHits(hits)
  const cited = citationsForDirection(records, input.brief, directionRecipe({ brief: input.brief, selection, trim, layoutTune: tune ?? undefined }, 0).mode, env, 0)
  const costs: TokenCost[] = []
  let proposed: unknown
  let modelNote: TokenCost | null = null
  if (directorMode(env) === "model") {
    const model = await requestModelRationale({
      brief: input.brief,
      selection: shownSelection(selection, input.brief, cited, env),
      trim,
      env,
      guidance: formatArtDirectorEvidence(hits),
    })
    proposed = model.rationale
    modelNote = usageCost(cardId, "art-director", model.usage, env)
    costs.push(modelNote)
    logTokenCost(modelNote)
  } else {
    const rules = emptyCost(cardId, "art-director")
    costs.push(rules)
    logTokenCost(rules)
  }
  const viewed = await viewSelection(records, shownSelection(selection, input.brief, cited, env), env)
  const directed = directDesign({ brief: input.brief, selection, trim, proposed, slot: 0, layoutTune: tune ?? undefined, env })
  const repaired = repairCard({
    brief: input.brief,
    spec: input.spec,
    businessName: input.businessName,
    rationale: directed.rationale,
    costs,
    env,
    cardId,
    gold: goldExpectationFromHits(hits),
    hits,
  })
  return noteViews(repaired, viewed)
}

export function repairCard(input: {
  brief: CampaignBrief
  spec: CreativeDirection["spec"]
  businessName?: string
  rationale: DesignRationale
  costs?: TokenCost[]
  env?: NodeJS.ProcessEnv
  cardId?: string
  gold?: import("@/lib/research-library/types").GoldExpectation | null
  hits?: import("@/lib/research-library/types").RetrievalHit[]
}): DirectedCard {
  const env = input.env ?? process.env
  const cap = criticCap(env)
  let rationale = input.rationale
  let evidenceTrace: EvidenceTrace | undefined
  let spec = { ...input.spec }
  if (input.hits && input.hits.length > 0) {
    const steered = steerSpecFromResearch({
      headline: input.spec.headline ?? "",
      offer: input.spec.offer ?? input.brief.offer ?? "",
      brief: input.brief,
      hits: input.hits,
      vertical: input.rationale.vertical,
    })
    spec = applySteeredCopy(spec, steered)
    rationale = applySteeredRationale(rationale, steered, input.brief)
    evidenceTrace = steered.trace
  } else {
    spec = {
      ...spec,
      headline: applyOutcomeHeadline({
        headline: input.spec.headline ?? "",
        offer: input.spec.offer ?? input.brief.offer ?? "",
        brief: input.brief,
        vertical: input.rationale.vertical,
      }),
    }
  }
  spec = compliantSpec(spec, `${input.brief.offer ?? ""} ${input.brief.goal ?? ""}`)
  {
    // Playbook compliance: drop blocked claims for this trade; replace a blocked headline or a filler subline.
    const trade = industryForBrief(input.brief)
    const headlineBlocked = hasBlockedClaim(spec.headline ?? "", trade)
    spec = compliantSpecForIndustry(spec, trade)
    if (headlineBlocked) {
      spec = { ...spec, headline: tradeHeadlineFallback(input.brief, spec.offer ?? input.brief.offer ?? "") }
    }
    spec = polishTradeCopy({ brief: input.brief, spec, fallbackHeadline: () => tradeHeadlineFallback(input.brief, spec.offer ?? input.brief.offer ?? "") })
  }
  const edits: string[] = []
  let best: DirectedCard | null = null
  const rounds = Math.max(1, cap)
  for (let round = 1; round <= rounds; round += 1) {
    const facts = clientFactText(input.brief, spec.offer)
    spec = withBriefContact(spec, input.brief)
    const card = composeGridCard({
      rationale,
      spec,
      businessName: input.businessName,
      ...withRequiredDisclosures({
        brief: input.brief,
        printedText: [spec.headline, spec.subheadline, spec.body, spec.offer, input.businessName].filter(Boolean).join(" "),
        disclaimer: isMedicareAgentBrief(input.brief) ? MEDICARE_AGENT_DISCLAIMER : null,
        complianceMark: attorneyAdMark(facts),
      }),
    })
    const copy = cardCopy(spec, input.businessName, attorneyAdMark(facts))
    const critique = critiqueCard(card, rationale, copy, undefined, clientFactText(input.brief, spec.offer), input.gold)
    const similarity = checkSimilarity(card, copy, input.brief)
    const passed = critiquePasses(critique, similarity)
    const attempt: DirectedCard = {
      rationale,
      card,
      critique: passed ? critique : { ...critique, passed: false, edit: critique.edit ?? similarity.reason },
      similarity,
      rounds: round,
      edits: [...edits],
      costs: input.costs ?? [],
      shown: passed,
      viewed: [],
      evidenceTrace,
      resolvedSpec: spec,
    }
    if (preferAttempt(attempt, best)) best = attempt
    if (passed || round === rounds) break
    if (similarity.tooClose) {
      edits.push(similarity.reason ?? "Shift the panel away from the reference.")
      rationale = applyStructuralEdit(rationale, "similarity")
      continue
    }
    if (critique.autoFails.includes("AF3")) {
      spec = { ...spec, headline: shortenHeadline(spec.headline) }
      edits.push("Shorten the headline to six words or fewer.")
      continue
    }
    edits.push(critique.edit ?? "One structural edit.")
    rationale = applyStructuralEdit(rationale, critique.brokenRule)
  }
  if (!best) throw new Error("Critic produced no attempt.")
  if (!best.shown) {
    best = { ...best, edits: [...best.edits, "Shown as the best attempt. The score stays internal."] }
  }
  return best
}

function preferAttempt(next: DirectedCard, current: DirectedCard | null): boolean {
  if (!current) return true
  if (next.shown !== current.shown) return next.shown
  if (next.critique.autoFails.length !== current.critique.autoFails.length) {
    return next.critique.autoFails.length < current.critique.autoFails.length
  }
  return next.critique.visionScore > current.critique.visionScore
}

export async function applyDesignIntelligence(
  brief: CampaignBrief,
  result: GenerateDirectionsResult,
  canvas?: CreativeCanvas,
  env: NodeJS.ProcessEnv = process.env
): Promise<GenerateDirectionsResult> {
  if (env.DESIGN_INTELLIGENCE === "off") return result
  let records: LibraryRecord[] = []
  try {
    records = await loadLibrary()
  } catch {
    records = []
  }
  const selection = records.length > 0 ? selectReferences(records, brief) : null
  const hits = await researchHitsForBrief(brief)
  const tune = layoutTuneFromHits(hits)
  const libraryGuidance = formatArtDirectorEvidence(hits)
  const trim = trimFromCanvas(canvas)
  const leadIndex = Math.max(0, result.directions.findIndex((direction) => direction.recommended))
  let leadRationale: DesignRationale | null = null
  const costs: TokenCost[] = []
  if (selection && directorMode(env) === "model") {
    const leadCited = citationsForDirection(records, brief, directionRecipe({ brief, selection, trim }, 0).mode, env, 0)
    const model = await requestModelRationale({
      brief,
      selection: shownSelection(selection, brief, leadCited, env),
      trim,
      env,
      guidance: libraryGuidance,
    })
    const cost = usageCost("generation", "art-director", model.usage, env)
    costs.push(cost)
    logTokenCost(cost)
    leadRationale = directDesign({ brief, selection, trim, proposed: model.rationale, layoutTune: tune ?? undefined, env }).rationale
  }

  const directions: GenerateDirectionsResult["directions"] = []
  for (const [index, direction] of result.directions.entries()) {
    const slot = directionSlot(index, leadIndex, result.directions.length)
    const selectionForSlot = selection ?? selectReferences(records, brief)
    const cited = mergeLibraryCitations(hits, citationsForDirection(
      records,
      brief,
      directionRecipe({ brief, selection: selectionForSlot, trim, layoutTune: tune ?? undefined }, slot).mode,
      env,
      slot
    ))
    const viewed = await viewSelection(records, shownSelection(selectionForSlot, brief, cited, env), env)
    const rationale = directDesign({
      brief,
      selection: selectionForSlot,
      trim,
      proposed: index === leadIndex ? leadRationale ?? undefined : undefined,
      slot,
      layoutTune: tune ?? undefined,
      env,
    }).rationale
    let directed = repairCard({
      brief,
      spec: direction.spec,
      businessName: brief.businessInfo?.name,
      rationale,
      costs: index === leadIndex ? costs : [emptyCost(direction.id, "art-director")],
      env,
      cardId: direction.id,
      gold: goldExpectationFromHits(hits),
      hits: index === leadIndex ? hits : [],
    })
    if (index === leadIndex && criticUsesVision(env)) {
      directed = await applyVisionRound(directed, brief, direction.spec, env, hits)
    } else {
      logTokenCost(emptyCost(direction.id, "critic"))
    }
    directions.push(attachDirection(direction, noteViews(directed, viewed), cited))
  }

  // Last check for roofing: every printed headline passes the guard and is distinct.
  const roofish = /\broof|\bshingle|\bstorm (?:damage|restoration)|\bhail\b/i.test(`${brief.offer ?? ""} ${brief.goal ?? ""} ${brief.businessInfo?.name ?? ""}`)
  if (persuasionVertical(brief) === "roofing" || roofish) {
    const lines = distinctRoofingHeadlines({
      headlines: directions.map((d: { spec?: { headline?: string } }) => d.spec?.headline ?? ""),
      offer: brief.offer ?? "",
      city: brief.businessInfo?.city,
      goal: brief.goal,
      businessName: brief.businessInfo?.name,
    })
    directions.forEach((d: { spec?: { headline?: string } }, i: number) => { if (d.spec) d.spec = { ...d.spec, headline: normalizeQuestion(lines[i] ?? "") } })
    // Storm lines only over a storm-damage photo; otherwise a non-storm angle.
    const views = directions.map((d: { spec?: { headline?: string; visualDirection?: string; designRationale?: { persuasion?: { role?: string } } } }) => ({ spec: d.spec, role: d.spec?.designRationale?.persuasion?.role }))
    alignStormHeadlines(views)
    directions.forEach((d: { spec?: unknown }, i: number) => { if (d.spec) d.spec = views[i]!.spec })
  }
  return { ...result, directions }
}

function mergeLibraryCitations(
  hits: Awaited<ReturnType<typeof researchHitsForBrief>>,
  cited: DirectionCitation[]
): DirectionCitation[] {
  const fromLibrary = hits.slice(0, 4).map((hit) => ({
    mmrId: hit.entry.id,
    title: hit.entry.gold ? "Gold recipe" : "Research library",
    whyItWorks: hit.entry.whyItWorks || hit.entry.structures[0] || "Retrieved from the research library.",
  }))
  const rest = cited.filter((item) => !fromLibrary.some((hit) => hit.mmrId === item.mmrId))
  return [...fromLibrary, ...rest].slice(0, 6)
}

function noteViews(directed: DirectedCard, viewed: ImageView[]): DirectedCard {
  if (viewed.length === 0) return { ...directed, viewed }
  const line = `Viewed ${viewed.map((view) => view.id).join(", ")}.`
  return {
    ...directed,
    viewed,
    edits: directed.edits.includes(line) ? directed.edits : [...directed.edits, line],
  }
}

function directionSlot(index: number, leadIndex: number, count: number): number {
  if (index === leadIndex) return 0
  let slot = 1
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (cursor === leadIndex) continue
    slot += 1
  }
  return Math.min(slot, Math.max(0, count - 1))
}

function attachDirection(
  direction: CreativeDirection,
  directed: DirectedCard,
  citations: DirectionCitation[]
): CreativeDirection {
  const quality = qualityFrom(directed)
  const sources = citations.map((citation) => ({
    mmrId: citation.mmrId,
    title: citation.title,
    whyItWorks: citation.whyItWorks,
  }))
  return {
    ...direction,
    spec: {
      ...direction.spec,
      headline: directed.resolvedSpec.headline ?? direction.spec.headline,
      offer: directed.resolvedSpec.offer ?? direction.spec.offer,
      visualDirection: directed.resolvedSpec.visualDirection ?? direction.spec.visualDirection,
      leadJob: directed.resolvedSpec.leadJob ?? direction.spec.leadJob,
      layoutHints: directed.resolvedSpec.layoutHints ?? direction.spec.layoutHints,
      designRationale: directed.rationale,
      palette: [
        directed.rationale.palette.neutral_hex[0] ?? "#F4F1EA",
        directed.rationale.palette.neutral_hex[1] ?? directed.rationale.palette.neutral_hex[0] ?? "#1A1A1A",
        directed.rationale.palette.accent_hex,
      ],
    },
    research: {
      sources: sources.length > 0 ? sources : direction.research?.sources ?? [],
      layoutSummary: [layoutSentence(directed.rationale), directed.rationale.persuasion?.line].filter(Boolean).join(" "),
      parameters: direction.research?.parameters ?? {
        headlineScale: directed.rationale.scale_ratios.headline_to_body_cap,
        headlinePosition: "on_color_field",
        photoShare: directed.card.photoAreaPct / 100,
        photoCrop: "open",
        offerBadge: "none",
        colorBlock: "field",
      },
      quality,
      influencedBy: traceIds(directed.evidenceTrace),
      evidenceTrace: directed.evidenceTrace,
    },
  }
}

function traceIds(trace: EvidenceTrace | undefined): string[] | undefined {
  if (!trace) return undefined
  const ids = [trace.headlineId, trace.offerId, trace.layoutId, trace.photoId].filter((id): id is string => Boolean(id))
  return ids.length > 0 ? ids : undefined
}

export function qualityFrom(directed: DirectedCard): ResearchQuality {
  return {
    score: Math.round((directed.critique.visionScore / 10) * 10) / 10,
    rubricPassed: directed.critique.passed && !directed.similarity.tooClose ? 10 : directed.critique.autoFails.length === 0 ? 6 : 3,
    rubricTotal: 10,
    hierarchy: directed.critique.dimensions.D1 / 5,
    legibility: directed.critique.dimensions.D4 / 5,
    offerClarity: directed.critique.dimensions.D6 / 5,
    photoRelevance: directed.critique.dimensions.D3 / 5,
    craftResemblance: directed.similarity.tooClose ? 0 : 2,
    attempts: directed.rounds,
    notes: [
      `Internal vision score ${directed.critique.visionScore}. Weighted ${directed.critique.weighted}.`,
      directed.shown ? "Cleared the ship gate." : "Best attempt. Score stays off the card.",
      ...directed.edits,
      ...directed.costs.map((cost) => `Cost ${cost.step} ${cost.model}: ${cost.inputTokens}+${cost.outputTokens} tokens, about $${cost.estimatedUsd.toFixed(4)}.`),
    ],
  }
}

export function layoutSentence(rationale: DesignRationale): string {
  if (rationale.grid.intentional_break === "integrated") {
    return "Type sits on the open canvas in two colors. The subject is cut out, and the offer floats with no tile."
  }
  if (rationale.grid.intentional_break === "full-bleed") {
    return "The photograph runs to the edge. Type sits on the picture, not in a panel."
  }
  if (rationale.grid.intentional_break === "panel") {
    return "One text panel holds the type. The other directions do not use a panel."
  }
  if (rationale.grid.intentional_break === "dark-offer-field") {
    return "The offer is the largest type, on a dark field beside the photograph."
  }
  if (rationale.grid.intentional_break === "overlapping-card") {
    return "A full-bleed photograph carries an overlapping card. The offer is type on that card, with no tile."
  }
  if (rationale.grid.intentional_break === "type-led") {
    return "The headline leads on a wide type field, with the photograph in a band above it."
  }
  if (rationale.grid.intentional_break === "calm-column") {
    return "A quiet column of type sits beside one photograph."
  }
  const hero = rationale.scale_ratios.hero === "offer" ? "One figure leads." : "One short headline leads."
  return `${hero} The photograph and the response sit on a ${rationale.grid.name.replaceAll("-", " ")} grid.`
}

export function trimFromCanvas(canvas?: CreativeCanvas): TrimSize {
  if (!canvas) return "5x8"
  const { shortInches, longInches } = canvas.trimSizeInches
  if (shortInches >= 6 && longInches >= 9) return "6x9"
  return "5x8"
}

export function directorMode(env: NodeJS.ProcessEnv): "rules" | "model" {
  if (env.DESIGN_DIRECTOR === "rules") return "rules"
  if (env.ANTHROPIC_API_KEY?.trim()) return "model"
  return "rules"
}

export function criticUsesVision(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.ANTHROPIC_API_KEY?.trim()) && env.DESIGN_CRITIC !== "machine"
}

export function criticCap(env: NodeJS.ProcessEnv): number {
  const parsed = Number(env.DESIGN_CRITIC_ROUNDS ?? CRITIC_ROUND_CAP)
  if (!Number.isFinite(parsed)) return CRITIC_ROUND_CAP
  return Math.max(1, Math.min(CRITIC_ROUND_CAP, Math.round(parsed)))
}

function usageCost(cardId: string, step: TokenCost["step"], usage: ModelUsage | null, env: NodeJS.ProcessEnv): TokenCost {
  const inputTokens = usage?.inputTokens ?? 0
  const outputTokens = usage?.outputTokens ?? 0
  return {
    cardId,
    step,
    model: usage?.model ?? "rules",
    inputTokens,
    outputTokens,
    estimatedUsd: estimateUsd(inputTokens, outputTokens, env),
  }
}

function shownSelection(
  selection: ReferenceSelection,
  brief: CampaignBrief,
  cited: DirectionCitation[],
  env: NodeJS.ProcessEnv
): ReferenceSelection {
  if (!referenceGroundingEnabled(env)) return { ...selection, imageIds: cited.map((item) => item.mmrId) }
  return { ...selection, imageIds: groundedImageIds(brief), imageNotes: groundedSelectionNotes(brief) }
}

async function criticReferences(brief: CampaignBrief, env: NodeJS.ProcessEnv) {
  if (!referenceGroundingEnabled(env)) return []
  const notes = groundedSelectionNotes(brief) ?? []
  const references: { id: string; caption: string; bytes?: Buffer; mediaType?: "image/jpeg" | "image/png" | "image/webp" }[] = []
  for (const note of notes) {
    const image = await readGroundedImage(note.id, env)
    if (!image) {
      references.push({ id: note.id, caption: note.caption })
      continue
    }
    references.push({ id: note.id, bytes: image.bytes, mediaType: image.mediaType, caption: note.caption })
  }
  return references
}

function cardCopy(spec: CreativeDirection["spec"], businessName?: string, complianceMark?: string | null): string {
  return [spec.headline, spec.offer, spec.body, spec.phone, spec.website, businessName, complianceMark].filter(Boolean).join(" ")
}

function shortenHeadline(headline: string | undefined): string {
  const words = (headline ?? "").split(/\s+/).filter(Boolean)
  if (words.length <= 6) return headline ?? ""
  return words.slice(0, 6).join(" ")
}

function critiquePasses(critique: Critique, similarity: SimilarityResult): boolean {
  return critique.passed && !similarity.tooClose
}

async function applyVisionRound(
  directed: DirectedCard,
  brief: CampaignBrief,
  spec: CreativeDirection["spec"],
  env: NodeJS.ProcessEnv,
  hits?: import("@/lib/research-library/types").RetrievalHit[]
): Promise<DirectedCard> {
  let png: Buffer
  try {
    png = await renderStudioCardPng(directed.card.front, spec.qrDestination ?? spec.website ?? spec.phone ?? "https://example.com/book")
  } catch (error) {
    console.info(
      `[design-intelligence] ${JSON.stringify({ step: "critic", error: error instanceof Error ? error.message : "render failed" })}`
    )
    return directed
  }
  const references = await criticReferences(brief, env)
  const pictured = references.flatMap((item) => (item.bytes ? [item.bytes] : []))
  const copied = pictured.length > 0 ? await copiesAnyReference(png, pictured) : { tooClose: false, nearest: 1 }
  if (copied.tooClose) {
    console.info(`[reference-grounding] ${JSON.stringify({ event: "copy-hit", nearest: Number(copied.nearest.toFixed(3)) })}`)
    return {
      ...directed,
      shown: false,
      similarity: { ...directed.similarity, tooClose: true, reason: "The card is too close to a shown reference." },
      critique: { ...directed.critique, passed: false, edit: "Move the layout. It copies a shown reference." },
    }
  }
  const vision = await requestVisionCritique({
    png,
    env,
    vertical: directed.rationale.vertical,
    references,
  })
  if (!vision) return directed
  const cost = usageCost(directed.costs[0]?.cardId ?? "card", "critic", vision.usage, env)
  logTokenCost(cost)
  const visionScore = Math.min(directed.critique.visionScore, vision.score)
  const passed = directed.critique.autoFails.length === 0 && directed.critique.weighted >= 8 && visionScore >= VISION_PASS && !directed.similarity.tooClose
  if (passed) {
    return {
      ...directed,
      shown: true,
      costs: [...directed.costs, cost],
      critique: { ...directed.critique, visionScore, passed: true, edit: null, scoreKind: "vision" },
    }
  }
  const shifted = repairCard({
    brief,
    spec,
    businessName: brief.businessInfo?.name,
    rationale: applyStructuralEdit(directed.rationale, "V4"),
    costs: [...directed.costs, cost],
    env,
    cardId: directed.costs[0]?.cardId,
    hits,
  })
  return {
    ...shifted,
    shown: shifted.shown && vision.score >= VISION_PASS,
    edits: [...directed.edits, vision.edit, ...shifted.edits],
    costs: [...shifted.costs, cost],
    critique: { ...shifted.critique, scoreKind: "vision" },
  }
}
