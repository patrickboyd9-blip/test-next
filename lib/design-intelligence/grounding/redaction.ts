import sharp from "sharp"

/**
 * Looks for a large flat-black rectangle, the shape of a privacy redaction.
 * A dark photograph is not flat, and a full-bleed black field is not a box,
 * so those stay.
 */
export async function hasFlatBlackRedaction(bytes: Buffer): Promise<boolean> {
  const size = 96
  const { data, info } = await sharp(bytes, { failOn: "none" })
    .rotate()
    .resize(size, size, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const width = info.width
  const height = info.height
  const total = width * height
  const dark = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    const offset = i * 3
    if (data[offset]! < 18 && data[offset + 1]! < 18 && data[offset + 2]! < 18) dark[i] = 1
  }
  const seen = new Uint8Array(total)
  for (let start = 0; start < total; start++) {
    if (!dark[start] || seen[start]) continue
    const stack = [start]
    seen[start] = 1
    let count = 0
    let minX = width
    let minY = height
    let maxX = 0
    let maxY = 0
    let vary = 0
    while (stack.length > 0) {
      const index = stack.pop()!
      count += 1
      const x = index % width
      const y = Math.floor(index / width)
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      const pixel = index * 3
      vary = Math.max(vary, Math.abs(data[pixel]! - data[pixel + 1]!) + Math.abs(data[pixel + 1]! - data[pixel + 2]!))
      for (const next of [index - 1, index + 1, index - width, index + width]) {
        if (next < 0 || next >= total || seen[next] || !dark[next]) continue
        if (next === index - 1 && x === 0) continue
        if (next === index + 1 && x === width - 1) continue
        seen[next] = 1
        stack.push(next)
      }
    }
    const box = (maxX - minX + 1) * (maxY - minY + 1)
    const fill = count / box
    const share = count / total
    if (share >= 0.04 && share <= 0.32 && fill >= 0.9 && vary < 12) return true
  }
  return false
}
