/**
 * Builds the curated reference catalog from the research repo.
 * Images stay out of git. This writes metadata only.
 *
 *   npx tsx scripts/build-grounding-catalog.ts
 *
 * RESEARCH_REPO defaults to the sibling modern-mail-research checkout.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { isForbiddenResearchPath } from "@/lib/design-intelligence/forbidden-path"
import { isNeverUseId, isPiiReference, BORROW_CAPTION, NATIONAL_CAPTION, PII_CAPTION } from "@/lib/design-intelligence/grounding/guards"
import type { GroundingLayout, GroundingPiece } from "@/lib/design-intelligence/grounding/types"
import { resolveIndustry } from "@/lib/research-library/industry"

const repo = process.env.RESEARCH_REPO?.trim() || path.resolve(process.cwd(), "../modern-mail-research")
const weeklyPath = path.join(repo, "gold/weekly/2026-12-14-top10.json")
const outPath = path.join(process.cwd(), "lib/design-intelligence/grounding/catalog.json")

const NATIONAL = /\b(state farm|allstate|geico|progressive|nationwide|liberty mutual|usaa|farmers insurance|aarp|unitedhealth|cigna|humana|kaiser|cvs|walgreens|walmart|costco|amazon|home depot|lowe'?s|dairy queen|mcdonald|starbucks|subway|domino'?s|pizza hut|great clips|supercuts|jiffy lube|meineke|midas|valvoline|firestone|andersen|leaf\s*filter|generac|wayfair|ikea|sephora|ulta|pair eyewear|dr\.?\s*squatch|wondercide|at&t|verizon|t-mobile)\b/i

function scrub(value: string): string {
  return value
    .replace(/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bcopy\b/gi, "borrow")
    .replace(/\s+/g, " ")
    .trim()
}

function clip(value: string): string {
  const text = scrub(value)
  return text.length > 180 ? `${text.slice(0, 177)}...` : text
}

function layoutOf(record: Record<string, unknown>): GroundingLayout {
  const share = typeof record.photo_share_pct_est === "number" ? record.photo_share_pct_est : 50
  const style = `${record.photo_style ?? ""} ${record.whitespace ?? ""} ${record.size ?? ""}`.toLowerCase()
  if (share >= 65 || /full[- ]bleed/.test(style)) return "full-bleed"
  if (share <= 30) return "type-led"
  if (/split|half/.test(style)) return "split"
  return "panel"
}

function shortSide(value: unknown): number {
  if (!Array.isArray(value)) return 0
  const nums = value.map((item) => Number(item)).filter((item) => Number.isFinite(item) && item > 0)
  return nums.length ? Math.min(...nums) : 0
}

function complianceText(record: Record<string, unknown>): string {
  const flags = Array.isArray(record.quality_flags) ? record.quality_flags.join(" ") : ""
  const why = typeof record.why_it_works === "string" ? record.why_it_works : ""
  return `${why} ${flags}`
}

function captionFor(why: string, pii: boolean, national: boolean): string {
  const lead = why ? clip(why) : "One subject, one offer, and one next step."
  const parts = [lead.endsWith(".") ? lead : `${lead}.`, BORROW_CAPTION]
  if (national) parts.push(NATIONAL_CAPTION)
  if (pii) parts.push(PII_CAPTION)
  return parts.join(" ")
}

function loadGoldRecords(): Map<string, Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>()
  const goldDir = path.join(repo, "gold")
  for (const name of readdirSync(goldDir)) {
    if (!name.endsWith(".json")) continue
    const raw = JSON.parse(readFileSync(path.join(goldDir, name), "utf8")) as unknown
    if (!Array.isArray(raw)) continue
    for (const row of raw) {
      if (!row || typeof row !== "object") continue
      const record = row as Record<string, unknown>
      if (typeof record.id === "string") byId.set(record.id, record)
    }
  }
  return byId
}

function c3poPieces(): GroundingPiece[] {
  const temp = mkdtempSync(path.join(tmpdir(), "c3po-meta-"))
  try {
    const archive = execFileSync("git", ["-C", repo, "archive", "origin/cursor/visual-reference-corpus-3752", "assets/physical"], { maxBuffer: 64 * 1024 * 1024 })
    execFileSync("tar", ["-x", "-C", temp, "--exclude=assets/physical/_not_mailer", "--exclude=assets/physical/private"], { input: archive })
    const physical = path.join(temp, "assets/physical")
    const pieces: GroundingPiece[] = []
    for (const dir of readdirSync(physical)) {
      if (isForbiddenResearchPath(dir) || isNeverUseId(dir) || dir === "_not_mailer" || dir === "private") continue
      if (!/^PM-\d+$/.test(dir)) continue
      const folder = path.join(physical, dir)
      const names = readdirSync(folder)
      const provName = names.find((file) => file === "front-01.provenance.json")
        ?? names.find((file) => file.endsWith(".provenance.json") && !/back/i.test(file))
      if (!provName || isForbiddenResearchPath(provName)) continue
      const hasFront = names.some((file) => /\.(jpe?g|png|webp)$/i.test(file) && !/back/i.test(file) && !isForbiddenResearchPath(file))
      const provPath = path.join(folder, provName)
      if (isForbiddenResearchPath(provPath)) continue
      const data = JSON.parse(readFileSync(provPath, "utf8")) as Record<string, unknown>
      const tags = Array.isArray(data.vertical_tags) ? data.vertical_tags.filter((tag): tag is string => typeof tag === "string") : []
      const notes = typeof data.notes === "string" ? data.notes : ""
      const explicit = typeof data.vertical === "string" ? data.vertical : tags[0]
      const industry = resolveIndustry({ explicit, notes: `${explicit ?? ""} ${tags.join(" ")} ${notes}` })
      const tier = data.brand_tier === "patrick_favorite" || data.brand_tier === "national_brand" || data.brand_tier === "local" ? data.brand_tier : "local"
      const pii = isPiiReference(dir) || data.contains_recipient_pii === true || data.privacy_redacted === true
      const national = tier === "national_brand"
      const mailer = data.counts_as_physical_mailer !== false
      pieces.push({
        id: dir,
        source: "c3po",
        industry,
        brandTier: tier,
        sourceType: "physical",
        shortSide: Math.min(Number(data.width) || 0, Number(data.height) || 0),
        layout: "photographed",
        why: captionFor(notes.split(/(?<=\.)\s/)[0] ?? "", pii, national),
        pii,
        complianceNegative: false,
        mailer,
        patrickOwn: data.authored_by_patrick === true,
        hasFront,
        rank: 0,
      })
    }
    return pieces.sort((a, b) => a.id.localeCompare(b.id))
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

function mandoPieces(records: Map<string, Record<string, unknown>>): { pieces: GroundingPiece[]; blocked: string[] } {
  const weekly = JSON.parse(readFileSync(weeklyPath, "utf8")) as { industries: Record<string, { top10: Array<Record<string, unknown>> }> }
  const pieces: GroundingPiece[] = []
  const blocked: string[] = []
  for (const [industry, block] of Object.entries(weekly.industries)) {
    for (const item of block.top10) {
      const id = String(item.id ?? "")
      if (!id.startsWith("GOLD-") || isNeverUseId(id)) continue
      const record = records.get(id) ?? {}
      const text = complianceText(record)
      if (/official notice|COMPLIANCE FLAG|negative reference/i.test(text)) {
        blocked.push(id)
        continue
      }
      const business = typeof item.business === "string" ? item.business : ""
      const national = NATIONAL.test(business)
      const why = typeof record.why_it_works === "string" ? record.why_it_works : typeof item.why_selected === "string" ? item.why_selected : ""
      const sourceType = item.source_type === "real_campaign" ? "real_campaign" : "vendor_sample"
      pieces.push({
        id,
        source: "mando",
        industry,
        brandTier: national ? "national_brand" : "local",
        sourceType,
        shortSide: shortSide(item.image_px),
        layout: layoutOf(record),
        why: captionFor(why, false, national),
        pii: false,
        complianceNegative: false,
        mailer: true,
        patrickOwn: false,
        hasFront: true,
        rank: typeof item.rank === "number" ? item.rank : 10,
      })
    }
  }
  return { pieces, blocked }
}

function main(): void {
  const records = loadGoldRecords()
  const mando = mandoPieces(records)
  const c3po = c3poPieces()
  const pieces = [...c3po, ...mando.pieces].sort((a, b) => a.id.localeCompare(b.id))
  const leaked = pieces.filter((piece) => isNeverUseId(piece.id) || isForbiddenResearchPath(piece.id))
  if (leaked.length > 0) throw new Error(`Catalog included a blocked id: ${leaked.map((piece) => piece.id).join(", ")}`)
  mkdirSync(path.dirname(outPath), { recursive: true })
  writeFileSync(outPath, `${JSON.stringify(pieces, null, 2)}\n`)
  const bySource = { c3po: c3po.length, mando: mando.pieces.length }
  console.log(JSON.stringify({ pieces: pieces.length, ...bySource, blocked: mando.blocked, out: outPath }, null, 2))
}

main()
