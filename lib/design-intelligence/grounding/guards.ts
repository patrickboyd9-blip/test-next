/**
 * Pieces that may be shown to Claude, and the smaller set that may be
 * sent to the photo model. Address sides of PM-066 to PM-070 are
 * privacy-redacted and are never loaded.
 */

export const NEVER_USE_IDS = ["NM-001", "PM-060", "PM-061", "PM-062", "PM-063"] as const

/** Shown to Claude only, with a redaction caption. PM-066 to PM-070 are in this list. */
export const PII_REFERENCE_IDS = [
  "PM-010",
  "PM-032",
  "PM-052",
  "PM-053",
  "PM-054",
  "PM-055",
  "PM-056",
  "PM-058",
  "PM-059",
  "PM-064",
  "PM-065",
  "PM-066",
  "PM-067",
  "PM-068",
  "PM-069",
  "PM-070",
] as const

/**
 * Fronts checked on Dec 15, 2026. No recipient address and no black redaction box.
 * PM-067 prints a person's name. PM-070 prints a person's name, a personal phone,
 * and a personal email. Those two stay with Claude.
 * Backs of all five are redacted and are not in this list.
 */
export const PHOTO_MODEL_FRONT_IDS = ["PM-066", "PM-068", "PM-069"] as const

export const PHOTO_MODEL_SKIPPED: Record<string, string> = {
  "PM-067": "The front prints a person's name.",
  "PM-070": "The front prints a person's name, a personal phone, and a personal email.",
}

const NEVER = new Set<string>(NEVER_USE_IDS)
const PII = new Set<string>(PII_REFERENCE_IDS)
const PHOTO = new Set<string>(PHOTO_MODEL_FRONT_IDS)

export function isNeverUseId(id: string): boolean {
  return NEVER.has(id)
}

export function isPiiReference(id: string): boolean {
  return PII.has(id)
}

/** True only for a checked front. Every other id, including other PII pieces, is refused. */
export function maySendToPhotoModel(id: string): boolean {
  return PHOTO.has(id)
}

export const PII_CAPTION = "Black boxes are privacy redactions, not design."
export const NATIONAL_CAPTION = "Inspiration only. Borrow the structure, never the logo, the slogan, the photograph, or the wording."
export const BORROW_CAPTION = "Borrow the structure. Never the wording, the logo, or the photographs."
