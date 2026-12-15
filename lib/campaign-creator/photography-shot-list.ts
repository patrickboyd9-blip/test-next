import type { ImageBrief, ImageBriefRole } from "./image-brief"

/**
 * Photographer's shot list sent as the Images API prompt.
 * The campaign look block is copied word for word so three directions
 * share one light, grade, region, and wardrobe.
 */
export const OPENAI_IMAGE_ALWAYS_EXCLUSIONS =
  "No text, letters, signage, logos, watermarks, QR codes, or overlays. Plain unbranded uniforms and vehicles. A single photograph, not an ad layout. Avoid plastic skin, CGI gloss, symmetrical faces, and warped tools or ladders."

const ROLE_SHOT: Record<ImageBriefRole, string> = {
  consequence:
    "Show the cost of waiting as one calm, specific situation. Not gore and not a spectacle.",
  crew: "Show the work itself. Not a posed greeting and not a named crew.",
  neighborhood:
    "Show the ordinary place. Not one address treated as the recipient's home.",
}

const COMPARISON_PHOTOGRAPH =
  /\b(before\s*(?:\/|&|and|-)\s*after|before-and-after|transformation|diptych|side[\s-]by[\s-]side|two\s+(?:photos|pictures|images|halves)|left\s+half|right\s+half|split\s+(?:photo|image|frame|screen)|stitched)\b/i

/** A before/after or transformation idea, which the image model will otherwise stitch into two halves. */
export function isComparisonPhotograph(value: string): boolean {
  return COMPARISON_PHOTOGRAPH.test(value)
}

/**
 * One frame of the finished moment. The conceived situation stays;
 * the split, diptych, and stitched-half language does not.
 */
export function cohesivePhotograph(subject: string): string {
  const situation = subject
    .replace(
      /\b(before\s*(?:\/|&|and|-)\s*after|before-and-after|diptych|side[\s-]by[\s-]side|two\s+(?:photos|pictures|images|halves)|left\s+half|right\s+half|split\s+(?:photo|image|frame|screen)|stitched(?:\s+together)?)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim()
  const lead =
    "One cohesive photograph of a single moment in one continuous frame. Show the finished work in its place, not both states. Do not divide the frame into a before half and an after half, and do not stitch two photos together."
  return situation ? `${lead} ${situation}` : lead
}

export function buildOpenAIImagePrompt(brief: ImageBrief): string {
  const art = brief.artDirection
  const tone = brief.tone?.trim()
  const comparison = brief.comparison === true || isComparisonPhotograph(`${art.subject} ${brief.visualDirection}`)
  const subject = comparison ? cohesivePhotograph(art.subject) : art.subject
  const invented = brief.doNotInvent
    .map((item) => `Do not invent ${item}.`)
    .join(" ")

  const owned = brief.campaignSubject
    ? `Brief subject: ${brief.campaignSubject}. Vertical: ${art.trade}. The photograph must show this subject for this ${art.trade} business. Do not replace it with a hike, a trail, a beach, or another industry.`
    : `Vertical: ${art.trade}. The photograph must show this ${art.trade} business.`
  return [
    shotLine(brief),
    serviceFrame(brief),
    owned,
    [
      `Subject and action: ${subject}`,
      art.craft ? `Craft to imitate, not a picture to copy: ${art.craft}` : null,
      "Hands that appear have a clear job with a tool or material. Do not pose empty hands toward the camera. Trade-specific details stay visible.",
    ]
      .filter((line): line is string => Boolean(line))
      .join(" "),
    [
      "Setting and region: Lived-in local homes and ordinary work places.",
      ROLE_SHOT[brief.imageryRole],
      "This is communication, not evidence. It is not documentation of this recipient's home, property, actual crew, or damage.",
      tone ? `Tone of the situation: ${tone}.` : null,
    ]
      .filter((line): line is string => Boolean(line))
      .join(" "),
    brief.customerLogo
      ? "Customer logo: a real logo file is placed on the card after this photograph, upper-left, with clear space. Do not draw a logo, wordmark, badge, or sign."
      : null,
    art.trade === "roofing" ? `Light: ${art.lighting}` : `Light: ${brief.lookBlock}`,
    `Camera and lens: ${cameraLine(brief)}`,
    "Imperfections: Ordinary wear only: a wrinkle, a scuff, dust in the light, uneven paint or a tired edge. Skin is not retouched. The place looks used.",
    `Negative space: ${art.negativeSpace}`,
    [
      "Exclusions:",
      invented,
      "Do not invent campaign-specific proof. When NOT: cheap fear or gore escalation.",
      comparison
        ? "No before-and-after diptych and no two photos stitched side by side."
        : null,
      art.refuse,
      brief.correction,
      OPENAI_IMAGE_ALWAYS_EXCLUSIONS,
    ]
      .filter((line): line is string => Boolean(line))
      .join(" "),
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n")
}

const SERVICE_CLEAR =
  "What this business does must be unmistakable at postcard size, not generic handiwork and not a stock pose."
const HEAD_CLEAR =
  "If a person is in the frame, their entire head, hair, and chin sit fully inside the picture with open space above the hair. The face does not touch the top, side, or bottom edge. The person and the work sit in the central half of the frame so a wide strip or a tall column still keeps the head and the action."

/** Lines the image prompt must carry so a crop cannot invent a service or cut a face. */
export function servicePhotoPromptFailures(prompt: string): string[] {
  const failures: string[] = []
  if (!/unmistakable at postcard size/i.test(prompt)) failures.push("missing unmistakable-service requirement")
  if (!/not a stock pose/i.test(prompt)) failures.push("missing stock-pose refusal")
  if (!/\bno people\b/i.test(prompt) && !/entire head/i.test(prompt)) failures.push("missing headroom requirement")
  return failures
}

function serviceFrame(brief: ImageBrief): string {
  if (/\bno people\b/i.test(brief.artDirection.subject)) return `${SERVICE_CLEAR} No people in the frame.`
  return `${SERVICE_CLEAR} ${HEAD_CLEAR}`
}

function shotLine(brief: ImageBrief): string {
  const trade = brief.artDirection.trade
  if (trade.startsWith("medicare")) {
    if (/headshot|uploaded agent/i.test(brief.artDirection.subject)) {
      return "Shot: One honest headshot of the agent, looking at the camera, friendly and capable. Natural skin, daylight or soft window light. Not a stock model and not a government portrait."
    }
    return "Shot: One documentary photograph of an active, capable couple in their sixties or seventies doing something they enjoy. They look well and independent. Natural skin, contemporary color, not sepia. Not a construction site and not a hospital."
  }
  if (trade === "final_expense") {
    return "Shot: One photograph of a living family together, well and connected. Natural skin, contemporary color. No casket, funeral, cemetery, or grief."
  }
  return `Shot: One documentary photograph, taken mid-task. Nobody is looking at the camera. If a person is in frame, they are an ordinary adult about 30 to 55, with natural skin. Not a stock photograph and not a centered catalog pose. ${ROLE_SHOT[brief.imageryRole]}`
}

function cameraLine(brief: ImageBrief): string {
  const grade = "Fine grain, true-to-life color, no HDR."
  if (brief.imageryRole === "neighborhood") {
    return `Full-frame, 24mm, eye level, verticals corrected. ${grade}`
  }
  if (brief.imageryRole === "crew") {
    return `Full-frame, 50mm, eye level. ${grade}`
  }
  return `Full-frame, 35mm at f/4, eye level, slightly off-axis. No catalog lighting. ${grade}`
}
