/**
 * Design Rationale, the art-director decision that layout is allowed to follow.
 * Shape matches schemas/design-rationale.schema.json. Principles and targets
 * only: no copied mailer wording and no reference artwork.
 */

export const DESIGN_RATIONALE_VERSION = "1.0.0" as const

export const DESIGN_VERTICALS = [
  "roofing",
  "plumbing",
  "hvac",
  "medicare_insurance",
  "real_estate",
  "general_local_service",
] as const
export type DesignVertical = (typeof DESIGN_VERTICALS)[number]

export const GRID_NAMES = [
  "thirds",
  "split-40-60",
  "bands",
  "full-bleed-plus-panel",
  "centered-stack",
] as const
export type GridName = (typeof GRID_NAMES)[number]

export const EYE_PATHS = ["Z", "F", "diagonal", "stacked-bands"] as const
export const HERO_SCALES = ["offer", "headline"] as const
export const OFFER_KINDS = ["numeral_hero", "concrete_step_no_discount", "headline_is_the_offer"] as const
export const PALETTE_EMOTIONS = ["trust", "urgency_real", "craft", "compliance_calm", "appetite"] as const
export const BOXED_MODULES_MAX = 3
export const STARBURSTS_MAX = 1
export const PHOTO_MODES = ["documentary_job", "result", "advisor_portrait", "none"] as const
export const PHOTO_PLACEMENTS = ["full_bleed", "panel_bleed_two_edges", "none"] as const
export const SCRIPT_ROLES = ["none", "logo_only"] as const
/** The breaks grid-composer can paint. Free-text descriptions are not a mode. */
export const COMPOSITION_BREAKS = [
  "integrated",
  "full-bleed",
  "panel",
  "dark-offer-field",
  "overlapping-card",
  "type-led",
  "calm-column",
] as const
export const TRIM_SIZES = ["5x8", "6x9", "6x11"] as const
export type TrimSize = (typeof TRIM_SIZES)[number]

export interface DesignRationale {
  version: typeof DESIGN_RATIONALE_VERSION
  vertical: DesignVertical
  format: { trim: TrimSize; orientation: "landscape" | "portrait" }
  audience_moment: string
  focal_element: {
    kind: "offer_numeral" | "headline" | "photograph_subject" | "face" | "product"
    description: string
    visual_weight_pct: number
    lead_modality: "image" | "type" | "offer_field"
    lead_modality_area_pct: number
  }
  eye_path: {
    pattern: (typeof EYE_PATHS)[number]
    stops: [string, string, string]
  }
  grid: {
    name: GridName
    alignment: "left" | "center"
    intentional_break: string
  }
  scale_ratios: {
    hero: "offer" | "headline"
    offer_to_headline_cap: number
    headline_to_body_cap: number
    offer_to_body: number
    front_type_size_count: 2 | 3
  }
  palette: {
    neutral_hex: string[]
    accent_hex: string
    second_accent_hex: string | null
    emotion: "trust" | "urgency_real" | "craft" | "compliance_calm" | "appetite"
    banned: string[]
  }
  type_pairing: {
    family_count: 1 | 2
    display: string
    body: string
    script_role: "none" | "logo_only"
  }
  /**
   * Licensed OFL face for this card. trade is Archivo, signal is Barlow
   * Condensed, letter is Fraunces. Absent means the painter picks from the vertical.
   */
  font_pairing?: "trade" | "signal" | "letter"
  photo_brief: {
    mode: "documentary_job" | "result" | "advisor_portrait" | "none"
    subject: string
    crop: string
    gaze: string
    lighting: string
    placement: "full_bleed" | "panel_bleed_two_edges" | "none"
  }
  offer_treatment: {
    kind: "numeral_hero" | "concrete_step_no_discount" | "headline_is_the_offer"
    placement: string
    qualifier: string
    expiry: string
  }
  density_targets: {
    calm_field_pct_min: number
    front_fact_budget: string[]
    boxed_modules_max: 3
    starbursts_max: 1
  }
  response: {
    primary: "phone" | "qr" | "mail_back"
    secondary: "phone" | "qr" | "none"
    lockup: string
  }
  trust: {
    front_line: string
    back_only: string[]
  }
  principles_invoked: string[]
  /**
   * Two or three persuasion principles for this campaign, in plain language.
   * Absent on older rationales written before the psychology layer.
   */
  persuasion?: {
    picks: Array<{ id: string; why: string }>
    line: string
    primaryEmotion: { id: string; label: string; source: "client" | "recommended" }
    coreNeed: { id: string; label: string }
    awareness: { id: string; label: string }
    outcomeGuidance: string
    /** outcome, threat, or trust. The three directions do not share one. */
    role?: "outcome" | "threat" | "trust"
    /** Client-safe research lesson. No slogans and no result figures. */
    lesson?: string
    /** Two copy angles for the same concept, labeled as an A/B test. */
    angles: Array<{ id: "A" | "B"; label: string; line: string; onCard?: boolean }>
    /** Shown to the client. These do not change the letter. */
    complianceWarnings: string[]
  }
  /**
   * Where type sits on a full-bleed photograph.
   * Measured from the real photo. Absent until a photograph has been read.
   */
  type_seat?: TypeSeat
  /** A customer note that has to change the rendered card, not only the ratios. */
  refine?: RefineAdjustments
}

/** Rendered targets from a refine note. The painter must honor these. */
export interface RefineAdjustments {
  minOfferPt?: number
  showAllCopy?: boolean
  skySide?: boolean
}

/** A calm patch of a photograph, in fractions of the frame. */
export interface TypeSeat {
  side: "left" | "right"
  ink: "light" | "dark"
  scrim: boolean
  shadow: boolean
  rect: { x: number; y: number; w: number; h: number }
}

const HEX = /^#[0-9A-Fa-f]{6}$/

export function isDesignRationale(value: unknown): value is DesignRationale {
  return validateDesignRationale(value).ok
}

export function validateDesignRationale(
  value: unknown
): { ok: true; rationale: DesignRationale } | { ok: false; errors: string[] } {
  const errors: string[] = []
  if (!value || typeof value !== "object") {
    return { ok: false, errors: ["Design Rationale must be an object."] }
  }
  const raw = value as Record<string, unknown>
  if (raw.version !== DESIGN_RATIONALE_VERSION) errors.push("version must be 1.0.0.")
  if (!includes(DESIGN_VERTICALS, raw.vertical)) errors.push("vertical is not a known trade.")
  const format = record(raw.format)
  if (!format || !includes(TRIM_SIZES, format.trim) || (format.orientation !== "landscape" && format.orientation !== "portrait")) {
    errors.push("format must be a 5x8 or 6x9 landscape or portrait card.")
  }
  if (typeof raw.audience_moment !== "string" || raw.audience_moment.trim().length < 8) {
    errors.push("audience_moment must name one situation.")
  }

  const focal = record(raw.focal_element)
  if (!focal) errors.push("focal_element is required.")
  else {
    if (!includes(["offer_numeral", "headline", "photograph_subject", "face", "product"], focal.kind)) {
      errors.push("focal_element.kind is invalid.")
    }
    if (typeof focal.description !== "string" || focal.description.trim().length < 8) {
      errors.push("focal_element.description is required.")
    }
    if (!inRange(focal.visual_weight_pct, 35, 50)) {
      errors.push("focal_element.visual_weight_pct must be 35–50.")
    }
    if (!includes(["image", "type", "offer_field"], focal.lead_modality)) {
      errors.push("focal_element.lead_modality is invalid.")
    }
    if (!inRange(focal.lead_modality_area_pct, 60, 80)) {
      errors.push("focal_element.lead_modality_area_pct must be 60–80.")
    }
  }

  const eye = record(raw.eye_path)
  if (!eye || !includes(EYE_PATHS, eye.pattern) || !isStringTrio(eye.stops)) {
    errors.push("eye_path needs a pattern and exactly three stops.")
  }

  const grid = record(raw.grid)
  if (!grid || !includes(GRID_NAMES, grid.name) || (grid.alignment !== "left" && grid.alignment !== "center")) {
    errors.push("grid name or alignment is invalid.")
  } else if (!includes(COMPOSITION_BREAKS, grid.intentional_break)) {
    errors.push("grid.intentional_break must be a composition mode.")
  }

  const scale = record(raw.scale_ratios)
  if (!scale) errors.push("scale_ratios is required.")
  else {
    if (!includes(HERO_SCALES, scale.hero)) errors.push("scale_ratios.hero is invalid.")
    if (typeof scale.offer_to_headline_cap !== "number" || scale.offer_to_headline_cap <= 0) {
      errors.push("offer_to_headline_cap must be a positive number.")
    } else if (scale.hero === "offer" && scale.offer_to_headline_cap < 1.6) {
      errors.push("When the offer is the hero it must be at least 1.6× the headline.")
    } else if (scale.hero === "headline" && scale.offer_to_headline_cap >= 1) {
      errors.push("When the headline is the hero the offer stays smaller than the headline.")
    }
    if (typeof scale.headline_to_body_cap !== "number" || scale.headline_to_body_cap < 2.5) {
      errors.push("headline_to_body_cap must be at least 2.5.")
    }
    if (typeof scale.offer_to_body !== "number" || scale.offer_to_body < 1.5) {
      errors.push("offer_to_body must be at least 1.5.")
    }
    if (scale.front_type_size_count !== 2 && scale.front_type_size_count !== 3) {
      errors.push("The front uses two or three type sizes.")
    }
  }

  const palette = record(raw.palette)
  if (!palette) errors.push("palette is required.")
  else {
    const neutrals = Array.isArray(palette.neutral_hex) ? palette.neutral_hex : []
    if (neutrals.length < 1 || neutrals.length > 2 || neutrals.some((hex) => typeof hex !== "string" || !HEX.test(hex))) {
      errors.push("palette.neutral_hex needs one or two hex colors.")
    }
    if (typeof palette.accent_hex !== "string" || !HEX.test(palette.accent_hex)) {
      errors.push("palette.accent_hex must be a hex color.")
    }
    if (palette.second_accent_hex !== null && (typeof palette.second_accent_hex !== "string" || !HEX.test(palette.second_accent_hex))) {
      errors.push("second_accent_hex must be null or a hex color.")
    }
    if (!includes(PALETTE_EMOTIONS, palette.emotion)) {
      errors.push("palette.emotion is invalid.")
    }
    if (!Array.isArray(palette.banned)) errors.push("palette.banned must be a list.")
  }

  const type = record(raw.type_pairing)
  if (!type || (type.family_count !== 1 && type.family_count !== 2)) {
    errors.push("type_pairing.family_count must be 1 or 2.")
  } else if (typeof type.display !== "string" || typeof type.body !== "string" || !includes(SCRIPT_ROLES, type.script_role)) {
    errors.push("type_pairing is incomplete.")
  }

  const photo = record(raw.photo_brief)
  if (!photo || !includes(PHOTO_MODES, photo.mode)) {
    errors.push("photo_brief.mode is invalid.")
  } else if (
    typeof photo.subject !== "string" ||
    typeof photo.crop !== "string" ||
    typeof photo.gaze !== "string" ||
    typeof photo.lighting !== "string" ||
    !includes(PHOTO_PLACEMENTS, photo.placement)
  ) {
    errors.push("photo_brief is incomplete.")
  }

  const offer = record(raw.offer_treatment)
  if (!offer || !includes(OFFER_KINDS, offer.kind)) {
    errors.push("offer_treatment.kind is invalid.")
  } else if (typeof offer.placement !== "string" || typeof offer.qualifier !== "string" || typeof offer.expiry !== "string") {
    errors.push("offer_treatment is incomplete.")
  }

  const density = record(raw.density_targets)
  if (!density) errors.push("density_targets is required.")
  else {
    if (!inRange(density.calm_field_pct_min, 25, 50)) errors.push("calm_field_pct_min must be 25–50.")
    const facts = Array.isArray(density.front_fact_budget) ? density.front_fact_budget : []
    if (facts.length < 3 || facts.length > 5 || facts.some((fact) => typeof fact !== "string")) {
      errors.push("front_fact_budget needs three to five facts.")
    }
    if (density.boxed_modules_max !== BOXED_MODULES_MAX) errors.push("boxed_modules_max is 3.")
    if (density.starbursts_max !== STARBURSTS_MAX) errors.push("starbursts_max is 1.")
  }

  const response = record(raw.response)
  if (!response || !includes(["phone", "qr", "mail_back"], response.primary) || !includes(["phone", "qr", "none"], response.secondary)) {
    errors.push("response devices are invalid.")
  } else if (typeof response.lockup !== "string" || !response.lockup.trim()) {
    errors.push("response.lockup is required.")
  }

  const trust = record(raw.trust)
  if (!trust || typeof trust.front_line !== "string" || !Array.isArray(trust.back_only)) {
    errors.push("trust is incomplete.")
  }

  if (!Array.isArray(raw.principles_invoked) || raw.principles_invoked.length < 3 || raw.principles_invoked.some((item) => typeof item !== "string")) {
    errors.push("principles_invoked needs at least three ids.")
  }
  if (raw.persuasion !== undefined) {
    const persuasion = record(raw.persuasion)
    const picks = Array.isArray(persuasion?.picks) ? persuasion.picks : null
    const line = persuasion?.line
    const picksOk = Boolean(
      picks &&
      picks.length >= 2 &&
      picks.length <= 3 &&
      picks.every((pick) => {
        if (!pick || typeof pick !== "object") return false
        const row = pick as { id?: unknown; why?: unknown }
        return typeof row.id === "string" && row.id.trim().length > 0 && typeof row.why === "string" && row.why.trim().length > 0
      })
    )
    const emotion = record(persuasion?.primaryEmotion)
    const need = record(persuasion?.coreNeed)
    const awareness = record(persuasion?.awareness)
    const guidance = persuasion?.outcomeGuidance
    const recordOk = Boolean(
      emotion &&
      typeof emotion.id === "string" &&
      emotion.id.trim() &&
      typeof emotion.label === "string" &&
      (emotion.source === "client" || emotion.source === "recommended") &&
      need &&
      typeof need.id === "string" &&
      typeof need.label === "string" &&
      awareness &&
      typeof awareness.id === "string" &&
      typeof awareness.label === "string" &&
      typeof guidance === "string" &&
      guidance.trim().length > 0
    )
    const role = persuasion?.role
    const lesson = persuasion?.lesson
    const roleOk = role === undefined || role === "outcome" || role === "threat" || role === "trust"
    const lessonOk = lesson === undefined || (typeof lesson === "string" && lesson.trim().length > 0 && !/\b(?:impressions?|views?|lift|roi)\b/i.test(lesson))
    const angles = Array.isArray(persuasion?.angles) ? persuasion.angles : null
    const anglesOk = Boolean(
      angles &&
      angles.length === 2 &&
      angles.every((angle, index) => {
        if (!angle || typeof angle !== "object") return false
        const row = angle as { id?: unknown; label?: unknown; line?: unknown; onCard?: unknown }
        return row.id === (index === 0 ? "A" : "B") &&
          typeof row.label === "string" &&
          row.label.trim().length > 0 &&
          typeof row.line === "string" &&
          row.line.trim().length > 0 &&
          (row.onCard === undefined || typeof row.onCard === "boolean")
      })
    )
    const warnings = persuasion?.complianceWarnings
    const warningsOk = Array.isArray(warnings) && warnings.every((warning) => typeof warning === "string")
    if (!picksOk || typeof line !== "string" || !line.startsWith("Uses:") || !recordOk || !roleOk || !lessonOk || !anglesOk || !warningsOk) {
      errors.push("persuasion needs two or three principles, a Uses line, one emotion, one need, an outcome version, and two A/B angles.")
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, rationale: value as DesignRationale }
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function includes<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value)
}

export function supportsCompositionBreak(mode: string): mode is (typeof COMPOSITION_BREAKS)[number] {
  return includes(COMPOSITION_BREAKS, mode)
}

function inRange(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
}

function isStringTrio(value: unknown): value is [string, string, string] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((item) => typeof item === "string" && item.trim().length >= 3)
  )
}
