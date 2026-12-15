import { isForbiddenResearchPath } from "@/lib/design-intelligence/forbidden-path"

import catalog from "./catalog.json"
import { isNeverUseId } from "./guards"
import type { GroundingPiece } from "./types"

export const groundingCatalog = catalog as GroundingPiece[]

const curatedGold = new Set(
  groundingCatalog.filter((piece) => piece.source === "mando" && piece.id.startsWith("GOLD-") && !piece.complianceNegative).map((piece) => piece.id)
)

export function isCuratedGoldId(id: string): boolean {
  return curatedGold.has(id)
}

export function assertCatalogSafe(pieces: readonly GroundingPiece[] = groundingCatalog): void {
  for (const piece of pieces) {
    if (isNeverUseId(piece.id) || isForbiddenResearchPath(piece.id)) {
      throw new Error(`Blocked reference ${piece.id} is in the catalog.`)
    }
  }
}
