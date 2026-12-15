import sharp from "sharp"

/** Long edge before a reference is stored or sent. */
export const GROUNDING_LONG_EDGE = 1200

export async function downscaleReference(bytes: Buffer): Promise<{ bytes: Buffer; contentType: "image/jpeg"; width: number; height: number }> {
  const image = sharp(bytes, { failOn: "none" }).rotate()
  const meta = await image.metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  const long = Math.max(width, height)
  const fitted =
    long > GROUNDING_LONG_EDGE
      ? image.resize({
          width: width >= height ? GROUNDING_LONG_EDGE : undefined,
          height: height > width ? GROUNDING_LONG_EDGE : undefined,
          fit: "inside",
          withoutEnlargement: true,
        })
      : image
  const out = await fitted.jpeg({ quality: 80, mozjpeg: true }).toBuffer()
  const sized = await sharp(out).metadata()
  return { bytes: out, contentType: "image/jpeg", width: sized.width ?? width, height: sized.height ?? height }
}
