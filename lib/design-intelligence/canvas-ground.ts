/**
 * The ungrounded art director used to leave the card on cream or white.
 * A plain white field is allowed only when the rationale asks for one.
 * Otherwise the ground is the trade's own color, and the accent has to read on it.
 */
import { contrastRatio, hexToRgb, relativeLuminance } from "./contrast"
import type { DesignVertical } from "./rationale"

export const BRAND_CANVAS: Record<DesignVertical, { paper: string; field: string; accent: string }> = {
  roofing: { paper: "#16324F", field: "#0E1C33", accent: "#F0B429" },
  plumbing: { paper: "#0F3D45", field: "#082830", accent: "#F5B942" },
  hvac: { paper: "#14324A", field: "#0C2540", accent: "#F0B429" },
  real_estate: { paper: "#1C2822", field: "#121815", accent: "#C9A45C" },
  general_local_service: { paper: "#1C2433", field: "#121820", accent: "#F0B429" },
  medicare_insurance: { paper: "#F3F0E8", field: "#1E2A3A", accent: "#3E6B8A" },
}

/** Cream, off-white, and pure white. A tint with a real hue is not this. */
export function isPlainWhite(hex: string): boolean {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) return false
  const [r, g, b] = hexToRgb(hex)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  return min >= 230 && max - min <= 20
}

/** The rationale named white as the ground, rather than inheriting a blank default. */
export function whiteGroundExplicit(text: string): boolean {
  return /\b(?:plain\s+white|white\s+(?:field|ground|background|paper|canvas|half)|on\s+(?:a\s+)?white)\b/i.test(text)
}

export function resolveCanvasColors(input: {
  vertical: DesignVertical
  neutrals: readonly string[]
  accent: string
  copy: string
}): { paper: string; field: string; accent: string } {
  const brand = BRAND_CANVAS[input.vertical]
  const hexes = input.neutrals.filter((hex) => /^#[0-9A-Fa-f]{6}$/.test(hex))
  const paper = [...hexes].sort((a, b) => relativeLuminance(b) - relativeLuminance(a))[0] ?? brand.paper
  const field = [...hexes].sort((a, b) => relativeLuminance(a) - relativeLuminance(b))[0] ?? brand.field
  const keepWhite = input.vertical === "medicare_insurance" || whiteGroundExplicit(input.copy)
  const nextPaper = !keepWhite && isPlainWhite(paper) ? brand.paper : paper
  const nextField = !keepWhite && isPlainWhite(field) ? brand.field : field
  const nextAccent =
    contrastRatio(input.accent, nextPaper) < 4.5 && contrastRatio(brand.accent, nextPaper) >= 4.5
      ? brand.accent
      : input.accent
  return { paper: nextPaper, field: nextField, accent: nextAccent }
}
