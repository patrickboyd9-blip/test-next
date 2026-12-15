/**
 * Writes the committed reference folder the production loader reads.
 * Long edge 768, JPEG quality 75. Skips GROUNDING_EXCLUSIONS and anything
 * under private/ or assets/physical/_not_mailer.
 *
 *   RESEARCH_REPO=/path/to/modern-mail-research npx tsx scripts/bundle-grounding-references.ts
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

import sharp from "sharp"

import { isForbiddenResearchPath } from "@/lib/design-intelligence/forbidden-path"
import { c3poFrontTarget } from "@/lib/design-intelligence/grounding/c3po-path"
import { GROUNDING_EXCLUSIONS } from "@/lib/design-intelligence/grounding/exclusions"
import { isGroundingCandidate } from "@/lib/design-intelligence/grounding/pick"
import { groundingCatalog } from "@/lib/design-intelligence/grounding/pool"
import type { GroundingPiece } from "@/lib/design-intelligence/grounding/types"

const repo = process.env.RESEARCH_REPO?.trim() || path.resolve(process.cwd(), "../modern-mail-research")
const c3po = "origin/cursor/visual-reference-corpus-3752"
const outDir = path.join(process.cwd(), "lib", "design-intelligence", "grounding", "bundled")
const LONG_EDGE = 768

function gitShow(spec: string): Buffer {
  return execFileSync("git", ["-C", repo, "show", spec], { maxBuffer: 32 * 1024 * 1024 })
}

function tryShow(spec: string): Buffer | null {
  try {
    return gitShow(spec)
  } catch {
    return null
  }
}

function goldFront(id: string, industry: string): string | null {
  const rows = JSON.parse(gitShow(`origin/main:gold/${industry}.json`).toString("utf8")) as Array<{
    id?: string
    images?: { front?: string | null }
  }>
  const front = rows.find((item) => item.id === id)?.images?.front
  if (!front || isForbiddenResearchPath(front)) return null
  return front
}

function c3poBlob(id: string): string | null {
  if (isForbiddenResearchPath(id)) return null
  const names = [`assets/physical/${id}/front-01.jpg`, `assets/physical/${id}/unknown-01.jpg`]
  for (const pointer of names) {
    if (isForbiddenResearchPath(pointer)) continue
    const target = tryShow(`${c3po}:${pointer}`)
    if (!target) continue
    const blob = c3poFrontTarget(id, target.toString("utf8"))
    if (!blob || isForbiddenResearchPath(blob)) continue
    return blob
  }
  return null
}

function sourceSpec(piece: GroundingPiece): string | null {
  if (piece.source === "mando") {
    const front = goldFront(piece.id, piece.industry)
    return front ? `origin/main:${front}` : null
  }
  const blob = c3poBlob(piece.id)
  return blob ? `${c3po}:${blob}` : null
}

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  const excluded = Object.keys(GROUNDING_EXCLUSIONS)
  const wanted = groundingCatalog.filter((piece) => isGroundingCandidate(piece) && !GROUNDING_EXCLUSIONS[piece.id])
  const saved: string[] = []
  const failed: { id: string; error: string }[] = []
  let bytes = 0
  for (const piece of wanted) {
    try {
      const spec = sourceSpec(piece)
      if (!spec) throw new Error("no allowed front")
      const raw = gitShow(spec)
      const fitted = sharp(raw, { failOn: "none" }).rotate()
      const meta = await fitted.metadata()
      const long = Math.max(meta.width ?? 0, meta.height ?? 0)
      const resized =
        long > LONG_EDGE
          ? fitted.resize({
              width: (meta.width ?? 0) >= (meta.height ?? 0) ? LONG_EDGE : undefined,
              height: (meta.height ?? 0) > (meta.width ?? 0) ? LONG_EDGE : undefined,
              fit: "inside",
              withoutEnlargement: true,
            })
          : fitted
      const out = await resized.jpeg({ quality: 75, mozjpeg: true }).toBuffer()
      const sized = await sharp(out).metadata()
      if (Math.max(sized.width ?? 0, sized.height ?? 0) > LONG_EDGE) throw new Error("resize missed the long edge")
      writeFileSync(path.join(outDir, `${piece.id}.jpg`), out)
      saved.push(piece.id)
      bytes += out.length
      if (saved.length % 25 === 0) console.info(`[reference-grounding] ${JSON.stringify({ event: "bundle-progress", saved: saved.length })}`)
    } catch (error) {
      failed.push({ id: piece.id, error: error instanceof Error ? error.message : "bundle failed" })
    }
  }
  const summary = {
    saved: saved.length,
    excluded,
    failed,
    bytes,
    megabytes: Number((bytes / (1024 * 1024)).toFixed(2)),
  }
  console.log(JSON.stringify(summary, null, 2))
  if (failed.length > 0) process.exitCode = 1
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
