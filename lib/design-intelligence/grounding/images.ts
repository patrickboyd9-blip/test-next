import { readdirSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"

import type { ReferenceMailerImage } from "@/lib/reference-corpus/mailer-images"

import { isForbiddenResearchPath } from "../forbidden-path"
import type { LoadedImage } from "../images"
import { isNeverUseId, isPiiReference } from "./guards"
import { pickGroundedReferences } from "./pick"
import type { CampaignBrief } from "@/lib/campaign-creator/types"

/**
 * Committed, downsized fronts. Used when REFERENCE_GROUNDING_DIR is unset.
 * The path is a static join, same as the seed library, so the production
 * file trace follows it into the serverless function. Do not mark it
 * turbopackIgnore: that drops the JPEGs from the campaign page.
 */
export function bundledGroundingDirectory(): string {
  return path.join(process.cwd(), "lib", "design-intelligence", "grounding", "bundled")
}

export function groundingImageDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.REFERENCE_GROUNDING_DIR?.trim()
  if (configured) return configured
  return bundledGroundingDirectory()
}

const IMAGE_FILE = /^[A-Za-z0-9_-]{1,80}\.jpg$/

function jpegNamesIn(directory: string): string[] {
  return readdirSync(directory).filter((name) => IMAGE_FILE.test(name))
}

/** Names in the committed folder. Traced on its own so a directory override cannot hide it. */
export function bundledGroundingImageNames(): string[] {
  try {
    return jpegNamesIn(bundledGroundingDirectory())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
}

/** How many reference JPEGs the loader can see. Missing directory counts as zero. */
export function countGroundingImages(env: NodeJS.ProcessEnv = process.env): number {
  const configured = env.REFERENCE_GROUNDING_DIR?.trim()
  if (!configured) return bundledGroundingImageNames().length
  try {
    return jpegNamesIn(/*turbopackIgnore: true*/ configured).length
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0
    throw error
  }
}

let libraryLogged = false

/** One line per process, so a deployment log shows whether the folder arrived. */
export function logGroundingLibrary(env: NodeJS.ProcessEnv = process.env): number {
  const found = countGroundingImages(env)
  if (!libraryLogged) {
    libraryLogged = true
    console.info(`[reference-grounding] ${JSON.stringify({ event: "library", found })}`)
  }
  return found
}

logGroundingLibrary()

export type DirectorReferenceBlock =
  | { type: "text"; text: string }
  | {
      type: "image"
      source: { type: "base64"; media_type: LoadedImage["mediaType"]; data: string }
    }

/**
 * Caption text is sent even when the file is missing, but only while grounding
 * is on. With grounding off, a missing file still contributes nothing.
 */
export async function directorReferenceBlocks(
  ids: readonly string[],
  notes: ReadonlyMap<string, string>,
  grounded: boolean,
  loadImage: (id: string) => Promise<LoadedImage | null>
): Promise<DirectorReferenceBlock[]> {
  const blocks: DirectorReferenceBlock[] = []
  for (const id of ids) {
    const image = await loadImage(id)
    const caption = notes.get(id)
    if (!image) {
      if (grounded && caption) blocks.push({ type: "text", text: caption })
      continue
    }
    if (caption) blocks.push({ type: "text", text: caption })
    blocks.push({
      type: "image",
      source: { type: "base64", media_type: image.mediaType, data: image.bytes.toString("base64") },
    })
  }
  return blocks
}

/** A resized reference for Claude. PII pieces are allowed here. The photo model uses a separate check. */
export async function readGroundedImage(id: string, env: NodeJS.ProcessEnv = process.env): Promise<LoadedImage | null> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || isNeverUseId(id) || isForbiddenResearchPath(id)) return null
  const configured = env.REFERENCE_GROUNDING_DIR?.trim()
  const root = configured
    ? path.resolve(/*turbopackIgnore: true*/ configured)
    : path.resolve(bundledGroundingDirectory())
  const full = path.join(root, `${id}.jpg`)
  if (!full.startsWith(root + path.sep)) return null
  try {
    const bytes = configured ? await readFile(/*turbopackIgnore: true*/ full) : await readFile(full)
    return { bytes, mediaType: "image/jpeg" }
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

export function groundingPreface(_images: readonly ReferenceMailerImage[], brief: CampaignBrief): string {
  const pick = pickGroundedReferences(brief)
  const lines = [
    "The images are internal research references. Borrow structure, hierarchy, and where the offer sits.",
    "Do not copy wording, logos, photographs, phone numbers, or brands.",
    "Black boxes, if any, are privacy redactions, not design.",
    "The three directions must not all lean on the same pair.",
    ...pick.directionPairs.map((pair, index) => `Direction ${index + 1} may lean on ${pair.join(" and ") || "the written rules"}.`),
    ...pick.references.map((reference) => `${reference.id}: ${reference.caption ?? "Borrow the structure."}`),
  ]
  return lines.join("\n")
}
