import { readFile } from "node:fs/promises"
import path from "node:path"

import type { ReferenceMailerImage } from "@/lib/reference-corpus/mailer-images"

import { isForbiddenResearchPath } from "../forbidden-path"
import type { LoadedImage } from "../images"
import { isNeverUseId, isPiiReference } from "./guards"
import { pickGroundedReferences } from "./pick"
import type { CampaignBrief } from "@/lib/campaign-creator/types"

export function groundingImageDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.REFERENCE_GROUNDING_DIR?.trim()
  if (configured) return configured
  return path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "reference-grounding", "images")
}

/** A resized reference for Claude. PII pieces are allowed here. The photo model uses a separate check. */
export async function readGroundedImage(id: string, env: NodeJS.ProcessEnv = process.env): Promise<LoadedImage | null> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || isNeverUseId(id) || isForbiddenResearchPath(id)) return null
  const full = path.resolve(/*turbopackIgnore: true*/ groundingImageDirectory(env), `${id}.jpg`)
  const root = path.resolve(/*turbopackIgnore: true*/ groundingImageDirectory(env))
  if (!full.startsWith(root + path.sep)) return null
  try {
    return { bytes: await readFile(/*turbopackIgnore: true*/ full), mediaType: "image/jpeg" }
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT"
    console.info(
      `[reference-grounding] ${JSON.stringify({ event: missing ? "image-missing" : "image-unreadable", id })}`
    )
    return null
  }
}

export async function loadGroundedMailerImages(
  brief: CampaignBrief,
  env: NodeJS.ProcessEnv = process.env
): Promise<ReferenceMailerImage[]> {
  const pick = pickGroundedReferences(brief)
  const images: ReferenceMailerImage[] = []
  for (const reference of pick.references) {
    const image = await readGroundedImage(reference.id, env)
    if (!image) continue
    images.push({
      mmrId: reference.id,
      mediaType: image.mediaType,
      bytes: image.bytes,
      caption: reference.caption,
      pii: reference.pii || isPiiReference(reference.id),
    })
  }
  if (images.length === 0) {
    console.info(
      `[reference-grounding] ${JSON.stringify({ event: "images-missing", industry: pick.industry, ids: pick.imageIds })}`
    )
  }
  return images
}

export function groundingPreface(images: readonly ReferenceMailerImage[], brief: CampaignBrief): string {
  const pick = pickGroundedReferences(brief)
  const lines = [
    "The images are internal research references. Borrow structure, hierarchy, and where the offer sits.",
    "Do not copy wording, logos, photographs, phone numbers, or brands.",
    "Black boxes, if any, are privacy redactions, not design.",
    "The three directions must not all lean on the same pair.",
    ...pick.directionPairs.map((pair, index) => `Direction ${index + 1} may lean on ${pair.join(" and ") || "the written rules"}.`),
    ...images.map((image) => `${image.mmrId}: ${image.caption ?? "Borrow the structure."}`),
  ]
  return lines.join("\n")
}
