/**
 * Research files the product must never open.
 * `private/` and `_not_mailer/` (NM-001, PM-060 to PM-063) are blocked
 * by path, not by a prompt.
 */

const NEVER_IDS = new Set(["NM-001", "PM-060", "PM-061", "PM-062", "PM-063"])

export function isForbiddenResearchPath(filePath: string): boolean {
  const parts = filePath.replace(/\\/g, "/").split("/").filter((part) => part.length > 0)
  return parts.some((part) => {
    const lower = part.toLowerCase()
    if (lower === "private" || lower === "_not_mailer" || part.startsWith("..")) return true
    const stem = part.replace(/\.[a-z0-9]+$/i, "")
    return NEVER_IDS.has(part) || NEVER_IDS.has(stem)
  })
}
