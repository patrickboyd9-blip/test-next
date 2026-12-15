import type { CampaignBrief } from "@/lib/campaign-creator/types"

import { rulesRationale } from "./art-director"
import { readSeedText } from "./library"
import {
  BOXED_MODULES_MAX,
  COMPOSITION_BREAKS,
  EYE_PATHS,
  GRID_NAMES,
  HERO_SCALES,
  OFFER_KINDS,
  PALETTE_EMOTIONS,
  PHOTO_MODES,
  PHOTO_PLACEMENTS,
  SCRIPT_ROLES,
  STARBURSTS_MAX,
  type TrimSize,
} from "./rationale"
import type { ReferenceSelection } from "./select"

/**
 * Vision-model calls for the art director and the critic.
 * Tests never import a live call. A missing key or a bad response returns null
 * and the rules path continues.
 */

export interface ModelUsage {
  model: string
  inputTokens: number
  outputTokens: number
}

export interface ModelRationaleResult {
  rationale: unknown
  usage: ModelUsage | null
}

const MODEL = "claude-sonnet-5"

export const ART_DIRECTOR_MAX_TOKENS = 8000

export async function requestModelRationale(input: {
  brief: CampaignBrief
  selection: ReferenceSelection
  trim: TrimSize
  env: NodeJS.ProcessEnv
  /** Principles from the taste retrieval for this brief. Optional. */
  guidance?: string
}): Promise<ModelRationaleResult> {
  const apiKey = input.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) return { rationale: null, usage: null }
  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default
    const client = new Anthropic({ apiKey })
    const images = await imageBlocks(input.selection, input.env)
    const response = await client.messages.create({
      model: input.env.DESIGN_MODEL?.trim() || MODEL,
      // The full rationale runs past 3,500 tokens; a cut-off reply is not valid JSON
      // and was silently dropped for the rules fallback on every call.
      max_tokens: ART_DIRECTOR_MAX_TOKENS,
      system: directorSystem(),
      messages: [
        {
          role: "user",
          content: [
            ...images,
            {
              type: "text",
              text: directorUser(input.brief, input.selection, input.trim, input.guidance),
            },
          ],
        },
      ],
    })
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
    const rationale = parseJson(text)
    if (!rationale || response.stop_reason === "max_tokens") {
      console.info(
        `[design-intelligence] ${JSON.stringify({ step: "art-director", error: response.stop_reason === "max_tokens" ? "reply cut off at max_tokens" : "reply was not JSON", outputTokens: response.usage?.output_tokens ?? 0 })}`
      )
    }
    return {
      rationale,
      usage: {
        model: response.model,
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
      },
    }
  } catch (error) {
    console.info(
      `[design-intelligence] ${JSON.stringify({ step: "art-director", error: error instanceof Error ? error.message : "model failed" })}`
    )
    return { rationale: null, usage: null }
  }
}

export async function requestVisionCritique(input: {
  png: Buffer
  env: NodeJS.ProcessEnv
  vertical: string
  references?: { id: string; bytes?: Buffer; mediaType?: "image/jpeg" | "image/png" | "image/webp"; caption: string }[]
}): Promise<{ score: number; edit: string; usage: ModelUsage } | null> {
  const apiKey = input.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey || input.env.DESIGN_CRITIC === "machine") return null
  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default
    const client = new Anthropic({ apiKey })
    const response = await client.messages.create({
      model: input.env.DESIGN_MODEL?.trim() || MODEL,
      max_tokens: 400,
      system:
        "You score a postcard render against an A+ direct-mail rubric. Return JSON only: {\"score\": number 0-100, \"edit\": \"one structural edit\", \"copies\": boolean}. Do not suggest copying any reference brand, photo, or wording. Medicare must stay calm: no seal, no eagle, no fake deadline. If the card copies a shown reference, set copies true and score no higher than 40.",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: input.png.toString("base64") },
            },
            ...(input.references ?? []).flatMap((reference) => [
              ...(reference.bytes && reference.mediaType
                ? [
                    {
                      type: "image" as const,
                      source: { type: "base64" as const, media_type: reference.mediaType, data: reference.bytes.toString("base64") },
                    },
                  ]
                : []),
              { type: "text" as const, text: `Reference ${reference.id}. ${reference.caption}` },
            ]),
            {
              type: "text",
              text: `Vertical: ${input.vertical}. Score focal dominance, type scale, one response lockup, calm field, and whether this could be mistaken for a government notice. Does this copy any shown reference? Anchors are a finished-house card with one numeral (A), a product card with one discount (A-), and a photo with one percent on a white field (A-). Anti-examples wear an official-notice costume.`,
            },
          ],
        },
      ],
    })
    const parsed = parseJson(
      response.content.filter((block) => block.type === "text").map((block) => block.text).join("\n")
    ) as { score?: unknown; edit?: unknown } | null
    const copied = (parsed as { copies?: unknown } | null)?.copies === true
    const score = typeof parsed?.score === "number" ? Math.max(0, Math.min(copied ? 40 : 100, parsed.score)) : null
    if (score === null) return null
    return {
      score,
      edit: typeof parsed?.edit === "string" ? parsed.edit : "One structural edit.",
      usage: {
        model: response.model,
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
      },
    }
  } catch (error) {
    console.info(
      `[design-intelligence] ${JSON.stringify({ step: "critic", error: error instanceof Error ? error.message : "critic failed" })}`
    )
    return null
  }
}

function directorSystem(): string {
  let rules = ""
  try {
    rules = readSeedText("SUMMARY.md")
  } catch {
    rules = "One focal element. The headline carries the strategy. The offer is a smaller line unless the design says the offer leads. Three type sizes. One response. No government costume."
  }
  return [
    "You are the art director for a local-service postcard. Return one Design Rationale as JSON.",
    "Use transferable principles only. Never reproduce a reference layout, artwork, logo, phone number, or wording.",
    "Medicare and insurance stay compliance-calm: no eagle, no official notice, no fake deadline, and never the word free for a $0 premium.",
    "Record one primary emotion and one core need. Fear, joy, urgency, and relief are all valid, and the client chooses. When the client leaves the emotion open, recommend one and say so. Cold lists lead with the problem. Past customers lead with the offer. The three directions use three different psychologies, and the chosen angle is the headline on the card. Draw on vertical lessons as reasoning only: do not quote a campaign result or another brand's slogan, and do not invent an audience fact. Always keep a sell-the-outcome line as guidance, and record a second angle that pairs a threat with one easy action so the client can A/B test them. A threat needs one easy action. Do not invent a count, a deadline, a testimonial, or a scarcity claim. An attorney card says Advertisement, shows a calm consultation, and carries a warning to wait 30 days after an accident before mailing.",
    "The front has a phone, a website, and a QR labeled Scan to book.",
    "The card background is a deliberate brand color or a full-bleed photograph. Do not use a plain white, blank, or default cream field unless the brief explicitly asks for white.",
    rules.slice(0, 4000),
  ].join("\n\n")
}

export function directorUser(
  brief: CampaignBrief,
  selection: ReferenceSelection,
  trim: TrimSize,
  guidance?: string
): string {
  const lines = [
    `Trim: ${trim} landscape.`,
    `Vertical: ${selection.vertical}.`,
    `Business: ${brief.businessInfo?.name ?? "the business"}.`,
    `Offer: ${brief.offer ?? "none stated"}.`,
    `Goal: ${brief.goal ?? ""}.`,
    `Audience: ${brief.audience?.description ?? ""}.`,
    "Quality anchors:",
    ...selection.anchors.map((item) => `- ${item.id} (${item.grade ?? "anchor"}): ${item.principle} Do not copy: ${item.doNotCopy}`),
    "Peers:",
    ...selection.peers.map((item) => `- ${item.id} (${item.grade ?? "peer"}): ${item.principle}`),
    "Do not:",
    ...selection.donts.slice(0, 4).map((item) => `- ${item.id}: ${item.doNotCopy}`),
    "Return JSON matching the Design Rationale schema version 1.0.0.",
  ]
  if (guidance?.trim()) {
    lines.push("Retrieved principles for this brief. Reason from these. Do not cite anything that is not in this list.")
    lines.push(guidance.trim())
  }
  lines.push(schemaExample({ brief, selection, trim }))
  return lines.join("\n")
}

/**
 * The rules-path rationale, labeled so the model copies the shape and not the layout.
 * Allowed hero and offer values are the same lists the validator accepts.
 */
export function schemaExample(input: {
  brief: CampaignBrief
  selection: ReferenceSelection
  trim: TrimSize
}): string {
  const example = rulesRationale({ brief: input.brief, selection: input.selection, trim: input.trim })
  return [
    "FORMAT EXAMPLE ONLY (do not copy its layout choices).",
    `grid.intentional_break must be exactly one of ${COMPOSITION_BREAKS.join(", ")}. Do not describe the break in a sentence.`,
    `grid.name must be one of ${GRID_NAMES.join(", ")}. grid.alignment must be left or center.`,
    `palette.emotion must be one of ${PALETTE_EMOTIONS.join(", ")}.`,
    "palette neutrals are a brand ground and a darker field. Do not use a plain white or cream ground unless the brief explicitly asks for white, and then say white field in the focal description.",
    `density_targets.boxed_modules_max must be ${BOXED_MODULES_MAX} and starbursts_max must be ${STARBURSTS_MAX}.`,
    "When the headline is the hero the offer stays smaller than the headline.",
    "offer_to_body must be at least 1.5. headline_to_body_cap must be at least 2.5. When the offer is the hero, offer_to_headline_cap must be at least 1.6.",
    `eye_path needs a pattern and exactly three stops. pattern must be one of ${EYE_PATHS.join(", ")}.`,
    `scale_ratios.hero must be one of ${HERO_SCALES.join(", ")}.`,
    `offer_treatment.kind must be one of ${OFFER_KINDS.join(", ")}.`,
    `photo_brief.mode must be one of ${PHOTO_MODES.join(", ")}. photo_brief.placement must be one of ${PHOTO_PLACEMENTS.join(", ")}. subject, crop, gaze, and lighting are required strings.`,
    `type_pairing.family_count must be 1 or 2. display and body are required strings. script_role must be one of ${SCRIPT_ROLES.join(", ")}.`,
    JSON.stringify(example, null, 2),
  ].join("\n")
}

async function imageBlocks(selection: ReferenceSelection, env: NodeJS.ProcessEnv) {
  const blocks: Array<
    | { type: "image"; source: { type: "base64"; media_type: "image/jpeg" | "image/png" | "image/webp"; data: string } }
    | { type: "text"; text: string }
  > = []
  if (env.DESIGN_DIRECTOR_IMAGES === "off") return blocks
  const { loadLibraryImage } = await import("./images")
  const { referenceGroundingEnabled } = await import("./grounding/flag")
  const { directorReferenceBlocks, readGroundedImage } = await import("./grounding/images")
  const notes = new Map((selection.imageNotes ?? []).map((note) => [note.id, note.caption]))
  const grounded = referenceGroundingEnabled(env)
  return directorReferenceBlocks(selection.imageIds.slice(0, 4), notes, grounded, async (id) =>
    grounded ? ((await readGroundedImage(id, env)) ?? (await loadLibraryImage(id, env))) : await loadLibraryImage(id, env)
  )
}

export async function analyzeNewMailer(input: {
  id: string
  bytes: Buffer
  mediaType: "image/jpeg" | "image/png" | "image/webp"
  env: NodeJS.ProcessEnv
}): Promise<import("./library").MailerAnalysis | null> {
  const apiKey = input.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) return null
  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default
    const client = new Anthropic({ apiKey })
    const response = await client.messages.create({
      model: input.env.DESIGN_MODEL?.trim() || MODEL,
      max_tokens: 700,
      system:
        "You grade a reference mailer for Modern Mail. Return JSON only with keys id, vertical, grade, summary, emulate (array of one principle), do_not_copy (array), use_class. use_class is anti_example when the piece dresses up as a government notice or uses a fake deadline. Never transcribe phone numbers, urls, prices, or slogans.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: input.mediaType, data: input.bytes.toString("base64") } },
            { type: "text", text: `Id: ${input.id}. Vertical must be one of roofing, plumbing, hvac, medicare_insurance, real_estate, general_local_service.` },
          ],
        },
      ],
    })
    const parsed = parseJson(response.content.filter((block) => block.type === "text").map((block) => block.text).join("\n"))
    if (!parsed || typeof parsed !== "object") return null
    const row = parsed as Record<string, unknown>
    const summary = scrub(typeof row.summary === "string" ? row.summary : "")
    if (!summary) return null
    return {
      id: input.id,
      vertical: typeof row.vertical === "string" ? row.vertical : "general_local_service",
      grade: typeof row.grade === "string" ? row.grade : undefined,
      summary,
      emulate: Array.isArray(row.emulate) ? row.emulate.filter((item): item is string => typeof item === "string").map(scrub) : [],
      do_not_copy: ["Do not copy the mark, the amounts, the phone, the photos, or the wording."],
      use_class: row.use_class === "anti_example" ? "anti_example" : "research_reference",
    }
  } catch (error) {
    console.info(`[design-intelligence] ${JSON.stringify({ step: "analyze", error: error instanceof Error ? error.message : "analyze failed" })}`)
    return null
  }
}

function scrub(value: string): string {
  return value
    .replace(/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
}

function parseJson(text: string): unknown {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1)) as unknown
  } catch {
    return null
  }
}
