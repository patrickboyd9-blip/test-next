export type GroundingLayout = "full-bleed" | "type-led" | "split" | "panel" | "photographed"

export interface GroundingPiece {
  id: string
  source: "mando" | "c3po"
  industry: string
  brandTier: "patrick_favorite" | "national_brand" | "local"
  sourceType: "real_campaign" | "vendor_sample" | "physical"
  shortSide: number
  layout: GroundingLayout
  why: string
  pii: boolean
  complianceNegative: boolean
  mailer: boolean
  patrickOwn: boolean
  hasFront: boolean
  /** Weekly top-10 rank. C-3PO pieces use 0. */
  rank: number
}

export interface GroundedReference {
  id: string
  slot: 1 | 2 | 3 | 4
  industry: string
  caption: string
  pii: boolean
  national: boolean
  source: GroundingPiece["source"]
}

export interface GroundedPick {
  industry: string
  references: GroundedReference[]
  imageIds: string[]
  /** Three pairs drawn from the same four, so the directions do not all match. */
  directionPairs: string[][]
  /** Thank-you cards only. Not an image. */
  styleNote?: { id: string; caption: string }
}
