import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"

import sharp from "sharp"

import type { CampaignBrief } from "@/lib/campaign-creator/types"
import { createFileDocumentStore } from "@/lib/storage/document-store"

import { isForbiddenResearchPath } from "../forbidden-path"
import { c3poFrontTarget } from "./c3po-path"
import { citationsForDirection } from "../select"
import { entriesFromMandoIndex, entriesFromPhysicalTree, syncReferenceLibraries } from "../sync"
import { photoModelInput } from "@/lib/campaign-creator/replicate-image-generation"
import { maySendToPhotoModel, PHOTO_MODEL_FRONT_IDS, PII_REFERENCE_IDS, isPiiReference } from "./guards"
import { GROUNDING_EXCLUSIONS } from "./exclusions"
import { bundledGroundingDirectory, countGroundingImages, directorReferenceBlocks, groundingImageDirectory, groundingPreface, readGroundedImage } from "./images"
import { isGroundingCandidate, pickGroundedReferences, photoReferencesForIndustry } from "./pick"
import { assertCatalogSafe, groundingCatalog, isCuratedGoldId } from "./pool"
import { hasFlatBlackRedaction } from "./redaction"
import { GROUNDING_LONG_EDGE, downscaleReference } from "./resize"
import { visualDistance } from "./visual-similarity"

const briefs: Record<string, CampaignBrief> = {
  roofing: { goal: "Book roof inspections", offer: "A free roof inspection", businessInfo: { name: "Northline Roofing" } },
  plumbing: { goal: "Clear clogged drains", offer: "A plumbing repair visit", businessInfo: { name: "Oak Street Plumbing" } },
  auto: { goal: "Ask for an auto insurance quote", offer: "A written auto insurance quote", businessInfo: { name: "Harbor Auto Insurance" } },
  medicare: { goal: "Review Medicare plan options", offer: "A calm Medicare review", businessInfo: { name: "Mesquite Medicare Advocates" } },
  spa: { goal: "Book a med spa visit", offer: "A consultation", businessInfo: { name: "Lumen Med Spa" } },
  dental: { goal: "Book a dental cleaning", offer: "A new-patient cleaning", businessInfo: { name: "Elm Dental" } },
}

test("c3poFront accepts ../ pointers inside assets and rejects private and _not_mailer escapes", () => {
  assert.equal(c3poFrontTarget("PM-047", "../../_by_sha256/abc.jpg"), "assets/_by_sha256/abc.jpg")
  assert.equal(c3poFrontTarget("PM-012", "../PM-066/front-01.jpg"), "assets/physical/PM-066/front-01.jpg")
  assert.equal(c3poFrontTarget("PM-060", "../../_by_sha256/abc.jpg"), null)
  assert.equal(c3poFrontTarget("NM-001", "../../_by_sha256/abc.jpg"), null)
  assert.equal(c3poFrontTarget("PM-047", "../../private/secret.jpg"), null)
  assert.equal(c3poFrontTarget("PM-047", "../../_not_mailer/x.jpg"), null)
  assert.equal(c3poFrontTarget("PM-047", "../../../../../../etc/passwd"), null)
  assert.equal(c3poFrontTarget("../private", "../../_by_sha256/abc.jpg"), null)
})

test("private folders, not-mailers, and their ids are blocked in the loader", () => {
  assert.equal(isForbiddenResearchPath("private/PM-001/front.jpg"), true)
  assert.equal(isForbiddenResearchPath("assets/physical/_not_mailer/PM-060/unknown-01.jpg"), true)
  assert.equal(isForbiddenResearchPath("assets/physical/NM-001/unknown-01.jpg"), true)
  assert.equal(isForbiddenResearchPath("assets/physical/PM-061/front.jpg"), true)
  assert.equal(isForbiddenResearchPath("assets/physical/PM-047/front-01.jpg"), false)
  const gold = entriesFromMandoIndex([
    { gold_id: "GOLD-roofing-001", vertical: "roofing", path: "images/gold/roofing/GOLD-roofing-001-front.jpg", side: "front" },
    { mmr_id: "MMR-900", path: "private/MMR-900.jpg" },
    { gold_id: "GOLD-hidden", path: "images/gold/_not_mailer/GOLD-hidden-front.jpg" },
    { mmr_id: "MMR-513", path: "images/MMR-513.jpg", notes: "COMPLIANCE FLAG: official notice — negative reference" },
  ])
  assert.equal(gold[0]?.id, "GOLD-roofing-001")
  assert.equal(gold[0]?.imagePath, "images/gold/roofing/GOLD-roofing-001-front.jpg")
  assert.equal(gold[1]?.imagePath, undefined)
  assert.equal(gold[2]?.imagePath, undefined)
  assert.equal(gold[3]?.imagePath, undefined)
  assert.ok(gold[3]?.blocked?.length)
})

test("the physical tree does not open _not_mailer", async () => {
  const tree = await entriesFromPhysicalTree(
    {
      async getJson() { return null },
      async getBytes() { return null },
      async listDir(dir) {
        if (dir === "assets/physical") {
          return [
            { name: "PM-047", path: "assets/physical/PM-047", type: "dir" },
            { name: "_not_mailer", path: "assets/physical/_not_mailer", type: "dir" },
            { name: "PM-060", path: "assets/physical/PM-060", type: "dir" },
          ]
        }
        return [{ name: "front-01.jpg", path: `${dir}/front-01.jpg`, type: "file" }]
      },
    },
    "cursor/visual-reference-corpus-3752"
  )
  assert.deepEqual(tree.map((entry) => entry.id), ["PM-047"])
  assert.equal(tree[0]?.imagePath, "assets/physical/PM-047/front-01.jpg")
})

test("gold rows stay out of the library until grounding is on, and only the curated pool is stored", async () => {
  const curated = groundingCatalog.find((piece) => piece.source === "mando" && piece.industry === "roofing")
  assert.ok(curated)
  assert.equal(isCuratedGoldId(curated.id), true)
  assert.equal(isCuratedGoldId("GOLD-not-in-the-top-10"), false)
  const jpeg = await sharp({ create: { width: 40, height: 24, channels: 3, background: { r: 20, g: 80, b: 140 } } }).jpeg().toBuffer()
  const reader = {
    async getJson(file: string) {
      if (file === "images/index.json") {
        return [
          { gold_id: curated.id, vertical: "roofing", path: `images/gold/roofing/${curated.id}-front.jpg` },
          { gold_id: "GOLD-not-in-the-top-10", vertical: "roofing", path: "images/gold/roofing/GOLD-not-in-the-top-10-front.jpg" },
          { mmr_id: "MMR-777", vertical: "roofing", path: "images/MMR-777.jpg" },
        ]
      }
      return { files: [] }
    },
    async getBytes() {
      return { bytes: jpeg, contentType: "image/jpeg" }
    },
    async listDir() { return [] },
  }
  const offDir = await mkdtemp(path.join(os.tmpdir(), "ground-off-"))
  const off = await syncReferenceLibraries({
    env: { RESEARCH_GITHUB_TOKEN: "test" } as unknown as NodeJS.ProcessEnv,
    reader,
    store: createFileDocumentStore(offDir),
    now: "2026-12-15T00:00:00.000Z",
  })
  assert.equal(off.added.includes(curated.id), false)
  assert.ok(off.added.includes("MMR-777"))
  const onDir = await mkdtemp(path.join(os.tmpdir(), "ground-on-"))
  const on = await syncReferenceLibraries({
    env: { RESEARCH_GITHUB_TOKEN: "test", REFERENCE_IMAGE_GROUNDING: "on" } as unknown as NodeJS.ProcessEnv,
    reader,
    store: createFileDocumentStore(onDir),
    now: "2026-12-15T00:00:00.000Z",
  })
  assert.ok(on.added.includes(curated.id))
  assert.equal(on.added.includes("GOLD-not-in-the-top-10"), false)
  await rm(offDir, { recursive: true })
  await rm(onDir, { recursive: true })
})

test("the curated catalog is the top-10 pool plus the 85 photographed pieces, and blocked ids are absent", () => {
  assertCatalogSafe()
  assert.equal(groundingCatalog.length, 475)
  assert.equal(groundingCatalog.filter((piece) => piece.source === "c3po").length, 85)
  assert.equal(groundingCatalog.filter((piece) => piece.source === "mando").length, 390)
  for (const id of ["NM-001", "PM-060", "PM-061", "PM-062", "PM-063"]) {
    assert.equal(groundingCatalog.some((piece) => piece.id === id), false)
  }
})

test("a plumber and a dentist do not share the hard-coded pair, and each set has one national brand at most", () => {
  const roofing = pickGroundedReferences(briefs.roofing!)
  const plumbing = pickGroundedReferences(briefs.plumbing!)
  const dental = pickGroundedReferences(briefs.dental!)
  const auto = pickGroundedReferences(briefs.auto!)
  const medicare = pickGroundedReferences(briefs.medicare!)
  const spa = pickGroundedReferences(briefs.spa!)
  for (const pick of [roofing, plumbing, dental, auto, medicare, spa]) {
    assert.ok(pick.imageIds.length >= 3 && pick.imageIds.length <= 4)
    assert.ok(pick.references.filter((item) => item.national).length <= 1)
    assert.equal(pick.imageIds.some((id) => isForbiddenResearchPath(id)), false)
    assert.equal(new Set(pick.directionPairs.map((pair) => pair.join(","))).size, 3)
  }
  assert.notDeepEqual(plumbing.imageIds, dental.imageIds)
  assert.equal(plumbing.imageIds.includes("PM-041") && plumbing.imageIds.includes("PM-047") && dental.imageIds.includes("PM-041"), false)
  assert.ok(auto.imageIds.includes("PM-066"))
  assert.ok(medicare.imageIds.includes("PM-069"))
  assert.equal(roofing.industry, "roofing")
  assert.equal(dental.industry, "dental")
  assert.equal(medicare.references.find((item) => item.id === "PM-069")?.caption.includes("privacy redactions"), true)
})

test("grounding citations follow the brief only when the flag is on", () => {
  const brief: CampaignBrief = { goal: "Clear clogged drains", offer: "A plumbing repair visit" }
  const off = citationsForDirection([], brief, "integrated")
  assert.equal(off.length, 0)
  const on = citationsForDirection([], brief, "integrated", { REFERENCE_IMAGE_GROUNDING: "on" } as unknown as NodeJS.ProcessEnv, 0)
  assert.equal(on.some((item) => item.mmrId === "PM-041"), false)
  assert.ok(on.some((item) => item.mmrId.startsWith("GOLD-") || item.mmrId.startsWith("PM-")))
})

test("the photo model refuses every piece except the checked fronts", () => {
  const env = { REFERENCE_IMAGE_GROUNDING: "on", REFERENCE_PHOTO_REFERENCES: "on" } as unknown as NodeJS.ProcessEnv
  const plain = photoModelInput("A roof", "3:2", [], env)
  assert.equal("image_input" in plain, false)
  assert.throws(() => photoModelInput("A roof", "3:2", [{ id: "PM-067", bytes: Buffer.from("no") }], env), /Refusing to send PM-067/)
  assert.throws(() => photoModelInput("A roof", "3:2", [{ id: "PM-060", bytes: Buffer.from("no") }], env), /Refusing to send PM-060/)
  const allowed = photoModelInput("A roof", "3:2", [{ id: "PM-066", bytes: Buffer.from("ok") }], env)
  assert.equal(Array.isArray(allowed.image_input), true)
  const held = photoModelInput("A roof", "3:2", [{ id: "PM-066", bytes: Buffer.from("ok") }], {} as unknown as NodeJS.ProcessEnv)
  assert.equal("image_input" in held, false)
})

test("photo-model references are only the checked fronts", () => {
  for (const id of PII_REFERENCE_IDS) {
    if ((PHOTO_MODEL_FRONT_IDS as readonly string[]).includes(id)) assert.equal(maySendToPhotoModel(id), true)
    else assert.equal(maySendToPhotoModel(id), false)
  }
  assert.equal(maySendToPhotoModel("PM-067"), false)
  assert.equal(maySendToPhotoModel("PM-070"), false)
  assert.equal(maySendToPhotoModel("GOLD-roofing-001"), false)
  assert.deepEqual(photoReferencesForIndustry("roofing"), [])
  assert.deepEqual(photoReferencesForIndustry("medicare"), ["PM-069"])
  assert.ok(photoReferencesForIndustry("auto-insurance").every((id) => maySendToPhotoModel(id)))
  assert.equal(isPiiReference("PM-066"), true)
})

test("references are resized to a 1200 pixel long edge", async () => {
  const big = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 180, g: 40, b: 40 } } }).jpeg().toBuffer()
  const scaled = await downscaleReference(big)
  assert.ok(Math.max(scaled.width, scaled.height) <= GROUNDING_LONG_EDGE)
  assert.equal(scaled.contentType, "image/jpeg")
})

test("a flat black rectangle is rejected and an ordinary photograph is not", async () => {
  const box = await sharp({ create: { width: 200, height: 140, channels: 3, background: { r: 230, g: 220, b: 210 } } })
    .composite([{ input: await sharp({ create: { width: 70, height: 36, channels: 3, background: { r: 0, g: 0, b: 0 } } }).png().toBuffer(), left: 30, top: 40 }])
    .jpeg()
    .toBuffer()
  assert.equal(await hasFlatBlackRedaction(box), true)
  const photo = await sharp({ create: { width: 80, height: 60, channels: 3, background: { r: 90, g: 110, b: 70 } } })
    .jpeg()
    .toBuffer()
  assert.equal(await hasFlatBlackRedaction(photo), false)
})

test("the loader reads the committed folder unless REFERENCE_GROUNDING_DIR is set", async () => {
  const previous = process.env.REFERENCE_GROUNDING_DIR
  delete process.env.REFERENCE_GROUNDING_DIR
  try {
    assert.equal(groundingImageDirectory(), bundledGroundingDirectory())
    assert.equal(bundledGroundingDirectory().endsWith(`${path.sep}lib${path.sep}design-intelligence${path.sep}grounding${path.sep}bundled`), true)
    const candidates = groundingCatalog.filter((piece) => isGroundingCandidate(piece))
    const expected = candidates.filter((piece) => !GROUNDING_EXCLUSIONS[piece.id]).map((piece) => `${piece.id}.jpg`).sort()
    const files = readdirSync(bundledGroundingDirectory()).filter((name) => name.endsWith(".jpg")).sort()
    assert.deepEqual(files, expected)
    assert.equal(countGroundingImages(), expected.length)
    const sample = await readGroundedImage("PM-047")
    assert.equal(sample?.mediaType, "image/jpeg")
    assert.ok(sample && sample.bytes.length > 0)
    assert.equal(await readGroundedImage("PM-010"), null)
    for (const id of Object.keys(GROUNDING_EXCLUSIONS)) {
      assert.equal(files.includes(`${id}.jpg`), false)
      assert.equal(candidates.some((piece) => piece.id === id), true)
    }
  } finally {
    if (previous === undefined) delete process.env.REFERENCE_GROUNDING_DIR
    else process.env.REFERENCE_GROUNDING_DIR = previous
  }
  const custom = path.join(os.tmpdir(), "grounding-override")
  assert.equal(groundingImageDirectory({ REFERENCE_GROUNDING_DIR: custom } as unknown as NodeJS.ProcessEnv), custom)
})

test("a missing reference image still sends its caption while grounding is on", async () => {
  const notes = new Map([["PM-010", "Borrow the gutter-card structure."]])
  const missing = async () => null
  const grounded = await directorReferenceBlocks(["PM-010"], notes, true, missing)
  assert.deepEqual(grounded, [{ type: "text", text: "Borrow the gutter-card structure." }])
  const off = await directorReferenceBlocks(["PM-010"], notes, false, missing)
  assert.deepEqual(off, [])
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer()
  const present = await directorReferenceBlocks(["PM-047"], new Map([["PM-047", "Borrow the window offer."]]), true, async () => ({
    bytes: jpeg,
    mediaType: "image/jpeg",
  }))
  assert.equal(present[0]?.type, "text")
  assert.equal(present[1]?.type, "image")
  const preface = groundingPreface([], briefs.roofing!)
  const roofing = pickGroundedReferences(briefs.roofing!)
  for (const reference of roofing.references) {
    assert.ok(preface.includes(`${reference.id}: ${reference.caption}`))
  }
})

test("a picture that matches a reference is too close, and a different picture is not", async () => {
  const left = await sharp({ create: { width: 64, height: 40, channels: 3, background: { r: 10, g: 20, b: 200 } } }).jpeg().toBuffer()
  const right = await sharp({ create: { width: 64, height: 40, channels: 3, background: { r: 200, g: 180, b: 20 } } }).jpeg().toBuffer()
  assert.ok(await visualDistance(left, left) < 0.02)
  assert.ok(await visualDistance(left, right) > 0.2)
})
