import { uploadedLogo } from "./customer-logo"
import { offerPhotoSubject } from "./offer-photo-subject"
import { cutoutSubjectLine, cutoutSubjectRequested } from "@/lib/design-intelligence/cutout"
import { photoFits } from "@/lib/research-library/steer"

import { buildCampaignLookBlock } from "./campaign-look"
import { ROOF_DAMAGE_REFUSE, roofDamageInHeadline, roofDamagePhotoMismatch, roofDamageScene } from "./roof-damage-photo"
import { roofSlotForTemplate, ROOF_SLOT_BRIEFS, ROOF_SLOT_NEGATIVE_SPACE } from "./roof-photo-slots"
import {
  buildPhotographyArtDirection,
  type ImageBriefArtDirection,
  type PhotoOccupancy,
  type PhotoRole,
} from "./photography-art-direction"
import {
  LEAD_JOBS,
  normalizeLayoutVariant,
  type CampaignBrief,
  type CreativeSpec,
  type ImageryRole,
  type LeadJob,
} from "./types"

/**
 * Ephemeral execution request for a conceived photograph.
 * Derived from CreativeSpec. Not a CreativeSpec field. Not persisted.
 * The Creative Engine authors the situation. Art direction translates it
 * into subject, light, framing, and emotion, and replaces a thin label
 * with a trade-specific scene.
 */
export const IMAGE_BRIEF_OCCUPANCIES = [
  "field",
  "supporting",
  "witness",
] as const
export type ImageBriefOccupancy = (typeof IMAGE_BRIEF_OCCUPANCIES)[number]

export type ImageBriefRole = Exclude<ImageryRole, "none" | "logo">

const IMAGE_BRIEF_ROLES = [
  "consequence",
  "neighborhood",
  "crew",
] as const satisfies readonly ImageBriefRole[]

/**
 * Honesty bounds from existing Creative Intelligence imagery rules.
 * Not research dump. Not a taxonomy. Not role-assigned photographs.
 */
export const IMAGE_BRIEF_DO_NOT_INVENT = [
  "invented crew or personnel",
  "invented property damage",
  "invented recipient-specific property or conditions",
  "generic or interchangeable stock presented as proof of a specific customer situation",
] as const

export interface ImageBriefContext {
  campaign?: CampaignBrief
  /** Stable per direction so three directions do not share one scene. */
  variationKey?: string
  /** Before/after compositions ask for a second, different photograph. */
  photoSlot?: "primary" | "before" | "after"
  /** Text description from retrieved mailers. Not an image. */
  researchPhotoNote?: string
}

export interface ImageBrief {
  imageryRole: ImageBriefRole
  visualDirection: string
  occupancy: ImageBriefOccupancy
  leadJob: LeadJob
  tone?: string
  doNotInvent: readonly string[]
  artDirection: ImageBriefArtDirection
  /** Fixed for the campaign. Copied word for word into every direction prompt. */
  lookBlock: string
  /**
   * Extra refusal added when a previous photograph was the wrong industry.
   * Not part of the cache identity. Not shown to the customer.
   */
  correction?: string
  /** Damage the headline names; the photograph must show it. */
  damage?: import("./roof-damage-photo").RoofDamageKind
  /**
   * The customer uploaded a logo file. The photograph must not draw one.
   * Omitted from the photo cache key so attaching the file does not regenerate the picture.
   */
  customerLogo?: boolean
  /** Offer and goal from the campaign. Every layout's photograph has to depict this. */
  campaignSubject?: string
  /** The conceived direction was a before/after. The prompt asks for one frame. */
  comparison?: boolean
}

/** Null when the brief's photo matches its headline; otherwise the problem. */
export function imageBriefDamageMismatch(spec: Pick<CreativeSpec, "headline">, brief: ImageBrief | null): string | null {
  if (!brief || brief.artDirection.trade !== "roofing") return null
  return roofDamagePhotoMismatch(spec.headline, `${brief.artDirection.subject} ${brief.visualDirection}`)
}

/** The words the photograph has to include: what this campaign is selling. */
export function campaignSubjectLine(campaign: CampaignBrief | undefined): string {
  return [campaign?.offer, campaign?.goal]
    .map((value) => value?.replace(/\s+/g, " ").trim() ?? "")
    .filter((value, index, all) => value.length > 0 && all.indexOf(value) === index)
    .join(". ")
}

/** A reference caption may suggest craft. It may not swap in a hike, a trail, or another trade. */
function researchNoteServesBrief(note: string, subject: string, trade: string): boolean {
  const scenic = /\b(hike|hiking|trail|beach|boardwalk|coastal path)\b/i.test(note)
  if (scenic && !/\b(hike|hiking|trail|beach|boardwalk)\b/i.test(subject)) return false
  if (trade === "dental" && !/\b(dental|dentist|teeth|tooth|hygien|operatory|patient)\b/i.test(note) && scenic) return false
  return true
}

function isImageBriefRole(
  value: ImageryRole | undefined
): value is ImageBriefRole {
  return (
    value !== undefined &&
    (IMAGE_BRIEF_ROLES as readonly string[]).includes(value)
  )
}

function isImageBriefLeadJob(value: string | undefined): value is LeadJob {
  return value !== undefined && (LEAD_JOBS as readonly string[]).includes(value)
}

function occupancyFromSpec(spec: CreativeSpec): ImageBriefOccupancy | null {
  const layout = normalizeLayoutVariant(spec.layoutVariant)

  if (layout === "type_only") return null
  if (layout === "image_grounded") return "field"
  if (spec.imagePresence === "accent") return "witness"
  if (
    layout === "type_primary_split" ||
    layout === "peer_split" ||
    layout === "banded_split"
  ) {
    return "supporting"
  }

  return null
}

/**
 * Translates an already-conceived CreativeSpec into an executable image brief.
 * Returns null when the spec has no honest photographic job.
 */
export function toImageBrief(
  spec: CreativeSpec,
  context: ImageBriefContext = {}
): ImageBrief | null {
  if (!isImageBriefRole(spec.imageryRole)) return null
  if (!isImageBriefLeadJob(spec.leadJob)) return null

  const visualDirection = spec.visualDirection?.trim() ?? ""
  const comparison = /\b(before\s*(?:\/|&|and|-)\s*after|before-and-after|diptych|side[\s-]by[\s-]side)\b/i.test(visualDirection)
  if (!visualDirection) return null

  const occupancy = occupancyFromSpec(spec)
  if (!occupancy) return null

  const brief: ImageBrief = {
    imageryRole: spec.imageryRole,
    visualDirection,
    occupancy,
    leadJob: spec.leadJob,
    doNotInvent: IMAGE_BRIEF_DO_NOT_INVENT,
    artDirection: buildPhotographyArtDirection({
      imageryRole: spec.imageryRole as PhotoRole,
      leadJob: spec.leadJob,
      occupancy: occupancy as PhotoOccupancy,
      visualDirection,
      campaign: context.campaign,
      variationKey: context.variationKey,
      layoutVariant: normalizeLayoutVariant(spec.layoutVariant),
    }),
    lookBlock: buildCampaignLookBlock(context.campaign),
  }
  if (comparison) brief.comparison = true

  if (spec.tone?.trim()) {
    brief.tone = spec.tone
  }

  // Roof slot briefs are for roofing only. A dental or pest card on a fade template keeps its own trade photo.
  const roofSlot = brief.artDirection.trade === "roofing" ? roofSlotForTemplate(spec.layoutHints?.templateId, context.photoSlot) : null
  if (roofSlot) {
    const slot = ROOF_SLOT_BRIEFS[roofSlot]
    brief.artDirection = {
      ...brief.artDirection,
      subject: slot.subject,
      refuse: slot.refuseLine,
      negativeSpace: ROOF_SLOT_NEGATIVE_SPACE,
      craft: slot.craft,
    }
    brief.visualDirection = slot.subject
    if (roofSlot === "after") brief.imageryRole = "neighborhood"
    if (roofSlot === "before") {
      brief.doNotInvent = brief.doNotInvent.filter((item) => item !== "invented property damage")
    }
  }

  // A roofing headline that names damage gets a photo of that damage being fixed.
  // The before/after "after" frame stays a finished roof.
  const damage = brief.artDirection.trade === "roofing" && roofSlot !== "after" ? roofDamageInHeadline(spec.headline) : null
  if (damage) {
    const subject = roofDamageScene(damage)
    brief.artDirection = {
      ...brief.artDirection,
      subject,
      refuse: `${brief.artDirection.refuse} ${ROOF_DAMAGE_REFUSE}`,
    }
    brief.visualDirection = subject
    brief.doNotInvent = brief.doNotInvent.filter((item) => item !== "invented property damage")
    brief.damage = damage
  }

  // A metal-roof offer must show a metal roof. Shingle photos under "$750 off a new metal roof" sank every
  // Cascade Ridge card in Round 7. Damage shots keep the worn old roof but show the metal going on.
  const material = `${spec.offer ?? ""} ${spec.headline ?? ""} ${context.campaign?.offer ?? ""}`
  if (brief.artDirection.trade === "roofing" && /\bmetal\b|standing[- ]seam/i.test(material)) {
    const metal = brief.damage
      ? `${brief.artDirection.subject} New standing-seam metal panels are stacked by the ladder and the first metal panels are already fastened along the upper roof; the roofer is installing them.`
      : `${brief.artDirection.subject.replace(/(?:dark charcoal )?(?:architectural )?shingle roof/gi, "standing-seam metal roof").replace(/\bnew roof\b/gi, "new standing-seam metal roof")} The roof is standing-seam metal (long vertical charcoal metal panels with raised seams), not asphalt shingles. One roofer on the roof fastening a metal panel, face visible.`
    brief.artDirection = { ...brief.artDirection, subject: metal, refuse: `${brief.artDirection.refuse} No asphalt shingle roof on the finished house.` }
    brief.visualDirection = metal
  }

  // The offer decides the subject outside roofing (water heater, house exterior, operatory, ...).
  const offerSubject = brief.artDirection.trade !== "roofing" ? offerPhotoSubject(brief.artDirection.trade, material) : null
  if (offerSubject) {
    const nobody = /\bno people\b/i.test(offerSubject) ? " No people, no hands, no workers, no tools, no ladders, no drills in frame." : ""
    brief.artDirection = { ...brief.artDirection, subject: offerSubject, refuse: `${brief.artDirection.refuse}${nobody}` }
    brief.visualDirection = offerSubject
    if (nobody && typeof brief.lookBlock === "string") brief.lookBlock = brief.lookBlock.replace(/\s*Wardrobe:[^.]*\./, " No people in frame.")
  }

  const owned = campaignSubjectLine(context.campaign)
  if (owned) {
    brief.campaignSubject = owned
    if (!brief.artDirection.subject.toLowerCase().includes(owned.toLowerCase())) {
      brief.artDirection = { ...brief.artDirection, subject: `${owned}. ${brief.artDirection.subject}` }
    }
  }

  const researchNote = context.researchPhotoNote?.trim()
  if (
    researchNote &&
    (!context.campaign || photoFits(researchNote, context.campaign)) &&
    researchNoteServesBrief(researchNote, owned, brief.artDirection.trade)
  ) {
    brief.artDirection = {
      ...brief.artDirection,
      subject: `${brief.artDirection.subject} Photograph direction from researched mailers, as a description only: ${researchNote}`,
    }
  }

  // The flag is not part of the photograph cache key. The prompt reads it
  // when a new picture is made. Attaching a logo does not redraw an existing one.
  if (uploadedLogo(context.campaign)) brief.customerLogo = true

  if (cutoutSubjectRequested(spec)) {
    brief.artDirection = {
      ...brief.artDirection,
      subject: cutoutSubjectLine(brief.artDirection.subject),
      framing: "The subject sits alone on a flat light-gray background. No room, no sky, no frame.",
      negativeSpace: "Empty flat background around the subject so it can be cut out onto the card.",
    }
  }

  return brief
}
