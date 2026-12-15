import type { CampaignBrief } from "@/lib/campaign-creator/types"

import { isForbiddenResearchPath } from "@/lib/design-intelligence/forbidden-path"
import { industriesAdjacent, industryForBrief } from "@/lib/research-library/industry"

import { isNeverUseId } from "./guards"
import { groundingCatalog } from "./pool"
import type { GroundedPick, GroundedReference, GroundingPiece } from "./types"

const FAVORITES = ["PM-047", "PM-054", "PM-022", "PM-056", "PM-057", "PM-085", "PM-087", "PM-088", "PM-089"]

const OWN_BY_INDUSTRY: Record<string, readonly string[]> = {
  "home-insurance": ["PM-068", "PM-066", "PM-067"],
  "auto-insurance": ["PM-066", "PM-067", "PM-068"],
  "life-insurance": ["PM-066", "PM-067", "PM-068"],
  medicare: ["PM-069"],
  "restaurants-food": ["PM-070"],
  bakery: ["PM-070"],
  "private-chef": ["PM-070"],
}

/**
 * Four references for one brief.
 * Slot 1 is Patrick's own piece or a favorite when the industry fits.
 * Slot 2 is the best same-industry photographed piece, local before national.
 * Slots 3 and 4 come from the weekly top 10: real campaigns, a short side of
 * at least 800 pixels, and a layout that is not already in the set.
 * At most one national-brand piece.
 */
export function pickGroundedReferences(
  brief: CampaignBrief,
  pieces: readonly GroundingPiece[] = groundingCatalog,
  options?: { industry?: string }
): GroundedPick {
  const industry = options?.industry && options.industry !== "none" ? options.industry : industryForBrief(brief)
  const byId = new Map(pieces.map((piece) => [piece.id, piece]))
  const chosen: GroundingPiece[] = []
  const used = new Set<string>()
  let nationals = 0

  const take = (piece: GroundingPiece | undefined): boolean => {
    if (!piece || used.has(piece.id) || !usable(piece)) return false
    const national = piece.brandTier === "national_brand"
    if (national && nationals >= 1) return false
    chosen.push(piece)
    used.add(piece.id)
    if (national) nationals += 1
    return true
  }

  const own = (OWN_BY_INDUSTRY[industry] ?? []).map((id) => byId.get(id)).filter((piece): piece is GroundingPiece => Boolean(piece))
  takeFirst(own, take)
  if (chosen.length === 0) {
    const favorites = FAVORITES.map((id) => byId.get(id)).filter((piece): piece is GroundingPiece => Boolean(piece))
    const same = favorites.find((piece) => piece.industry === industry)
    const near = favorites.find((piece) => industriesAdjacent(industry, piece.industry))
    take(same ?? near)
  }

  const c3po = pieces.filter((piece) => piece.source === "c3po" && !used.has(piece.id))
  if (!takeFirst(bestC3po(c3po, industry, true), take)) takeFirst(bestC3po(c3po, industry, false), take)

  fillMando(pieces, industry, used, take)
  while (chosen.length < 4) {
    const more = pieces
      .filter((piece) => piece.source === "mando" && !used.has(piece.id) && (piece.industry === industry || industriesAdjacent(industry, piece.industry)))
      .sort(byRank)
    if (!take(more[0])) break
  }

  const references: GroundedReference[] = chosen.slice(0, 4).map((piece, index) => ({
    id: piece.id,
    slot: (index + 1) as GroundedReference["slot"],
    industry: piece.industry,
    caption: piece.why,
    pii: piece.pii,
    national: piece.brandTier === "national_brand",
    source: piece.source,
  }))
  const imageIds = references.map((item) => item.id)
  const styleNote = thankYouNote(brief, byId.get("PM-086"))
  return { industry, references, imageIds, directionPairs: pairsForDirections(imageIds), styleNote }
}

export function pairsForDirections(ids: readonly string[]): string[][] {
  const list = ids.slice(0, 4)
  if (list.length === 0) return [[], [], []]
  if (list.length === 1) return [[list[0]!], [list[0]!], [list[0]!]]
  const third = list[2] ?? list[0]!
  const fourth = list[3] ?? list[1]!
  return [
    [list[0]!, list[1]!],
    [list[0]!, third],
    [list[1]!, fourth],
  ]
}

export function photoReferencesForIndustry(industry: string): string[] {
  if (industry === "medicare") return ["PM-069"]
  if (industry === "auto-insurance") return ["PM-066"]
  if (industry === "home-insurance") return ["PM-068", "PM-066"]
  if (industry === "life-insurance") return ["PM-066"]
  return []
}

/** A catalog row the picker can show. Blocked ids and non-mailers are not candidates. */
export function isGroundingCandidate(piece: GroundingPiece): boolean {
  if (!piece.mailer || !piece.hasFront || piece.complianceNegative) return false
  if (isNeverUseId(piece.id) || isForbiddenResearchPath(piece.id)) return false
  if (/official notice|negative reference|COMPLIANCE FLAG/i.test(piece.why)) return false
  return true
}

function usable(piece: GroundingPiece): boolean {
  return isGroundingCandidate(piece)
}

function takeFirst(candidates: readonly GroundingPiece[], take: (piece: GroundingPiece | undefined) => boolean): boolean {
  for (const piece of candidates) {
    if (take(piece)) return true
  }
  return false
}

function bestC3po(pieces: readonly GroundingPiece[], industry: string, same: boolean): GroundingPiece[] {
  const pool = pieces.filter((piece) => (same ? piece.industry === industry : industriesAdjacent(industry, piece.industry)))
  return [...pool].sort((a, b) => tierRank(a) - tierRank(b) || a.id.localeCompare(b.id))
}

function tierRank(piece: GroundingPiece): number {
  if (piece.brandTier === "local") return 0
  if (piece.brandTier === "patrick_favorite") return 1
  return 2
}

function fillMando(
  pieces: readonly GroundingPiece[],
  industry: string,
  used: Set<string>,
  take: (piece: GroundingPiece | undefined) => boolean
): void {
  const layouts = () => new Set([...used].map((id) => pieces.find((piece) => piece.id === id)?.layout).filter(Boolean))
  const passes: Array<(piece: GroundingPiece) => boolean> = [
    (piece) => piece.industry === industry && piece.sourceType === "real_campaign" && piece.shortSide >= 800 && !layouts().has(piece.layout),
    (piece) => piece.industry === industry && piece.sourceType === "real_campaign" && piece.shortSide >= 800,
    (piece) => piece.industry === industry && piece.shortSide >= 800,
    (piece) => piece.industry === industry,
    (piece) => industriesAdjacent(industry, piece.industry) && piece.sourceType === "real_campaign" && piece.shortSide >= 800,
    (piece) => industriesAdjacent(industry, piece.industry),
  ]
  const mando = pieces.filter((piece) => piece.source === "mando").sort(byRank)
  for (const pass of passes) {
    if ([...used].filter((id) => pieces.find((piece) => piece.id === id)?.source === "mando").length >= 2) return
    for (const piece of mando) {
      if (used.has(piece.id) || !pass(piece)) continue
      take(piece)
      if ([...used].filter((id) => pieces.find((piece) => piece.id === id)?.source === "mando").length >= 2) return
    }
  }
}

function byRank(a: GroundingPiece, b: GroundingPiece): number {
  return a.rank - b.rank || b.shortSide - a.shortSide || a.id.localeCompare(b.id)
}

function thankYouNote(brief: CampaignBrief, piece: GroundingPiece | undefined): GroundedPick["styleNote"] {
  const text = `${brief.goal ?? ""} ${brief.offer ?? ""} ${brief.desiredRecipientAction ?? ""}`.toLowerCase()
  if (!piece || !/\bthank/.test(text)) return undefined
  return { id: piece.id, caption: "Style note for a thank-you card. Borrow the warmth. Never the wording or the mark. This is not a customer-acquisition mailer." }
}
