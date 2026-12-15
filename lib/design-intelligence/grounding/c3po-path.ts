import path from "node:path"

import { isForbiddenResearchPath } from "../forbidden-path"
import { isNeverUseId } from "./guards"

/**
 * The photographed mailers point at `../../_by_sha256/...` from
 * `assets/physical/<id>/`. Resolve that relative path, then keep it only
 * when the result stays under assets/ and out of private/ and _not_mailer/.
 * Never-use ids are refused before the path is trusted.
 */
export function c3poFrontTarget(id: string, target: string): string | null {
  if (isNeverUseId(id) || isForbiddenResearchPath(id)) return null
  const relative = target.replace(/\\/g, "/").trim()
  if (!relative || relative.includes("\0")) return null
  const resolved = path.posix.normalize(path.posix.join("assets/physical", id, relative))
  if (!resolved.startsWith("assets/") || resolved.split("/").includes("..")) return null
  if (isForbiddenResearchPath(resolved)) return null
  return resolved
}
