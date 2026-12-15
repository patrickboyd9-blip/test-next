/**
 * One-time load of the curated reference pool into private local storage.
 * About 475 pieces: C-3PO's photographed mailers plus Mando's weekly top 10.
 * Images are resized to a 1200 pixel long edge and written under
 * .data/reference-grounding, which is gitignored. Nothing is copied into
 * client creative and nothing is placed on a public URL.
 *
 *   RESEARCH_REPO=/path/to/modern-mail-research npx tsx scripts/load-curated-references.ts
 *
 * Refuses private/ and assets/physical/_not_mailer (NM-001, PM-060 to PM-063).
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

import { isForbiddenResearchPath } from "@/lib/design-intelligence/forbidden-path"
import { isNeverUseId } from "@/lib/design-intelligence/grounding/guards"
import { groundingCatalog } from "@/lib/design-intelligence/grounding/pool"
import { downscaleReference } from "@/lib/design-intelligence/grounding/resize"

const repo = process.env.RESEARCH_REPO?.trim() || path.resolve(process.cwd(), "../modern-mail-research")
const outDir = path.join(process.cwd(), ".data", "reference-grounding", "images")

function goldFront(id: string, industry: string): string | null {
  const file = path.join(repo, "gold", `${industry}.json`)
  const rows = JSON.parse(readFileSync(file, "utf8")) as Array<{ id?: string; images?: { front?: string | null } }>
  const row = rows.find((item) => item.id === id)
  const front = row?.images?.front
  if (!front || isForbiddenResearchPath(front)) return null
  return front
}

function c3poFront(id: string): Buffer | null {
  if (isNeverUseId(id) || isForbiddenResearchPath(id)) return null
  const pointer = `assets/physical/${id}/front-01.jpg`
  if (isForbiddenResearchPath(pointer)) return null
  let target = ""
  try {
    target = execFileSync("git", ["-C", repo, "show", `origin/cursor/visual-reference-corpus-3752:${pointer}`], { encoding: "utf8" }).trim()
  } catch {
    const unknown = `assets/physical/${id}/unknown-01.jpg`
    if (isForbiddenResearchPath(unknown)) return null
    target = execFileSync("git", ["-C", repo, "show", `origin/cursor/visual-reference-corpus-3752:${unknown}`], { encoding: "utf8" }).trim()
  }
  if (target.includes("private/") || target.includes("_not_mailer") || target.includes("..")) return null
  const blobPath = path.posix.normalize(path.posix.join(`assets/physical/${id}`, target))
  if (isForbiddenResearchPath(blobPath)) return null
  return execFileSync("git", ["-C", repo, "cat-file", "blob", `origin/cursor/visual-reference-corpus-3752:${blobPath}`], { maxBuffer: 32 * 1024 * 1024 })
}

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  const saved: string[] = []
  const skipped: string[] = []
  for (const piece of groundingCatalog) {
    if (!piece.hasFront || !piece.mailer || isNeverUseId(piece.id)) {
      skipped.push(piece.id)
      continue
    }
    try {
      const bytes = piece.source === "mando"
        ? readFileSync(path.join(repo, goldFront(piece.id, piece.industry) || "missing"))
        : c3poFront(piece.id)
      if (!bytes) {
        skipped.push(piece.id)
        continue
      }
      const scaled = await downscaleReference(bytes)
      if (Math.max(scaled.width, scaled.height) > 1200) throw new Error("resize missed the long edge")
      writeFileSync(path.join(outDir, `${piece.id}.jpg`), scaled.bytes)
      saved.push(piece.id)
    } catch (error) {
      skipped.push(piece.id)
      console.info(`[reference-grounding] ${JSON.stringify({ event: "load-skipped", id: piece.id, error: error instanceof Error ? error.message : "load failed" })}`)
    }
  }
  const manifest = { saved: saved.length, skipped, dir: outDir }
  writeFileSync(path.join(outDir, "..", "manifest.json"), `${JSON.stringify({ saved: saved.length, skippedCount: skipped.length }, null, 2)}\n`)
  console.log(JSON.stringify(manifest, null, 2))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
