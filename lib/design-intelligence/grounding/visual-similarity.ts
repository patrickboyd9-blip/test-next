import sharp from "sharp"

/** Mean absolute difference on a 32×32 gray thumbnail. 0 is the same picture. */
export const VISUAL_COPY_DISTANCE = 0.08

export async function visualDistance(left: Buffer, right: Buffer): Promise<number> {
  const [a, b] = await Promise.all([thumbnail(left), thumbnail(right)])
  const length = Math.min(a.length, b.length)
  if (length === 0) return 1
  let sum = 0
  for (let i = 0; i < length; i++) sum += Math.abs(a[i]! - b[i]!)
  return sum / (length * 255)
}

export async function copiesAnyReference(render: Buffer, references: readonly Buffer[]): Promise<{ tooClose: boolean; nearest: number }> {
  let nearest = 1
  for (const reference of references) {
    const distance = await visualDistance(render, reference)
    if (distance < nearest) nearest = distance
  }
  return { tooClose: nearest < VISUAL_COPY_DISTANCE, nearest }
}

async function thumbnail(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes, { failOn: "none" }).rotate().resize(32, 32, { fit: "fill" }).removeAlpha().greyscale().raw().toBuffer()
}
