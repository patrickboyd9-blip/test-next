/**
 * Reference-image grounding is off unless REFERENCE_IMAGE_GROUNDING=on.
 * Production stays on the rules-and-text path until that switch is set.
 * Photo-model references need a second switch, REFERENCE_PHOTO_REFERENCES=on,
 * and still only accept the checked fronts in guards.ts.
 */

export function referenceGroundingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REFERENCE_IMAGE_GROUNDING?.trim().toLowerCase() === "on"
}

export function photoModelReferencesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return referenceGroundingEnabled(env) && env.REFERENCE_PHOTO_REFERENCES?.trim().toLowerCase() === "on"
}
