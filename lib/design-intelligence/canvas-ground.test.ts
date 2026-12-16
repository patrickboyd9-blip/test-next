import assert from "node:assert/strict"
import test from "node:test"

import type { CampaignBrief } from "@/lib/campaign-creator/types"

import { directDesign } from "./art-director"
import { BRAND_CANVAS, isPlainWhite, resolveCanvasColors, whiteGroundExplicit } from "./canvas-ground"
import { contrastRatio } from "./contrast"
import { composeGridCard, paletteFromRationale } from "./grid-composer"
import { DESIGN_VERTICALS } from "./rationale"
import { selectReferences } from "./select"

test("plain white is the blank default, not a tinted brand color", () => {
  assert.equal(isPlainWhite("#FFFFFF"), true)
  assert.equal(isPlainWhite("#F7F4EE"), true)
  assert.equal(isPlainWhite("#F4F1EA"), true)
  assert.equal(isPlainWhite("#F6F3EC"), true)
  assert.equal(isPlainWhite(BRAND_CANVAS.plumbing.paper), false)
  assert.equal(isPlainWhite(BRAND_CANVAS.roofing.accent), false)
})

test("every trade ground keeps its accent readable, and Medicare keeps warm paper", () => {
  for (const vertical of DESIGN_VERTICALS) {
    const canvas = BRAND_CANVAS[vertical]
    assert.ok(contrastRatio(canvas.accent, canvas.paper) >= 4.5, vertical)
    if (vertical === "medicare_insurance") assert.equal(isPlainWhite(canvas.paper), true)
    else assert.equal(isPlainWhite(canvas.paper), false, vertical)
  }
})

test("an unchosen white ground becomes the trade color, and a named white field stays", () => {
  const replaced = resolveCanvasColors({
    vertical: "plumbing",
    neutrals: ["#F7F4EE", "#1C1C1C"],
    accent: "#0E6B6B",
    copy: "One price figure on a flat panel beside the work.",
  })
  assert.equal(replaced.paper, BRAND_CANVAS.plumbing.paper)
  assert.equal(isPlainWhite(replaced.paper), false)
  assert.ok(contrastRatio(replaced.accent, replaced.paper) >= 4.5)

  assert.equal(whiteGroundExplicit("One price on a white field beside the work."), true)
  const kept = resolveCanvasColors({
    vertical: "plumbing",
    neutrals: ["#FFFFFF", "#1C1C1C"],
    accent: "#0E6B6B",
    copy: "One price on a white field beside the work.",
  })
  assert.equal(kept.paper.toLowerCase(), "#ffffff")
  assert.equal(kept.accent.toLowerCase(), "#0e6b6b")
})

test("a plumbing card from the rules path is not a plain white postcard", () => {
  const brief: CampaignBrief = {
    goal: "Clear clogged drains",
    offer: "$75 off a drain cleaning",
    phone: "(512) 555-0199",
    website: "oakstreet.example",
    businessInfo: { name: "Oak Street Plumbing" },
  }
  const selection = selectReferences([], brief)
  assert.equal(selection.vertical, "plumbing")
  const directed = directDesign({ brief, selection, trim: "5x8", slot: 0, env: {} as NodeJS.ProcessEnv })
  assert.equal(isPlainWhite(directed.rationale.palette.neutral_hex[0] ?? ""), false)
  const card = composeGridCard({
    rationale: directed.rationale,
    spec: {
      headline: "The drain can wait",
      offer: "$75 off a drain cleaning",
      phone: brief.phone,
      website: brief.website,
    },
    businessName: "Oak Street Plumbing",
  })
  const paper = card.front.shapes.find((shape) => shape.role === "paper")
  assert.ok(paper)
  assert.equal(isPlainWhite(paper.fill), false)
  assert.equal(paper.fill.toLowerCase(), BRAND_CANVAS.plumbing.paper.toLowerCase())
  for (const text of card.front.texts) {
    if (!text.text.trim()) continue
    assert.ok(contrastRatio(text.color, paper.fill) >= 4.5, `${text.role} ${text.color} on ${paper.fill}`)
  }
})

test("a general card that arrives with cream neutrals still paints a brand ground", () => {
  const brief: CampaignBrief = {
    goal: "Book roof inspections",
    offer: "Free inspection",
    businessInfo: { name: "Northline Roofing" },
  }
  const selection = selectReferences([], brief)
  const rationale = directDesign({ brief, selection, trim: "5x8", slot: 0, env: {} as NodeJS.ProcessEnv }).rationale
  rationale.vertical = "general_local_service"
  rationale.palette = {
    ...rationale.palette,
    neutral_hex: ["#F7F4EE", "#1A1A1A"],
    accent_hex: "#C4371C",
  }
  const palette = paletteFromRationale(rationale)
  assert.equal(palette.paper.toLowerCase(), BRAND_CANVAS.general_local_service.paper.toLowerCase())
  assert.equal(isPlainWhite(palette.paper), false)
  assert.ok(contrastRatio(palette.accent, palette.paper) >= 4.5)
})
