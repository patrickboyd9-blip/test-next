"use client"

import { useMemo, type CSSProperties, type ReactNode } from "react"

import { cn } from "@/lib/utils"
import type { CreativeSpec, LayoutVariant } from "@/lib/campaign-creator/types"
import {
  businessNameForCard,
  displayWebsite,
  type StudioContact,
} from "@/lib/campaign-creator/studio-contact"
import { paintQr } from "@/lib/campaign-creator/studio-qr"
import { STUDIO_DISPLAY_CSS, STUDIO_TEXT_CSS } from "@/lib/campaign-creator/studio-typeface"

import {
  LOCKUP_GAP_PT,
  photoScrimGradient,
  pointsToCqw,
  contrastRatio,
  fitTextLine,
  medicareDisclaimerBand,
  postcardBackRegions,
  resolvePostcardLayout,
  type NormRect,
  type PostcardLayoutPlan,
} from "./postcard-layout-qa"
import { designRuleFailures, designRuleWarnings } from "./design-rules"
import { rubricFailures } from "./postcard-rubric"
import {
  studioCompositionTreatment,
  studioPrintMarks,
  type CropPreset,
  type CtaMark,
} from "./studio-composition-treatment"
import { studioCompositionStructure } from "./studio-composition-structure"
import {
  studioCompositionDerivation,
  typeOnlyRealization,
} from "./studio-composition-derivation"
import { composeGridCard, rationaleForFailedCutout } from "@/lib/design-intelligence/grid-composer"
import type { PostcardFacePlan } from "@/lib/postcard-layouts/compose"
import { skyRail } from "@/lib/design-intelligence/refine-note"
import { isDesignRationale, type TypeSeat } from "@/lib/design-intelligence/rationale"
import { useTypeSeat } from "./use-type-seat"
import { PremiumPostcardFront } from "./PremiumPostcard"
import { isPostcardTemplate, isVerticalPalette } from "@/lib/postcard-layouts/ids"

const CROP_CLASS: Record<CropPreset, string> = {
  tight: "object-[68%_28%] scale-[1.12]",
  default: "object-[72%_40%]",
  open: "object-[50%_46%]",
}

function hintCrop(crop: string | undefined): CropPreset | undefined {
  if (crop === "tight" || crop === "open") return crop
  if (crop === "space_for_type") return "open"
  return undefined
}

const ROLE_LABELS: Record<string, string> = {
  return_address: "Return address",
  postage_indicia: "Postage indicia",
  delivery_address: "Delivery address",
  barcode_clear_zone: "Barcode clear zone",
}

export function PostcardFrontFace({
  spec,
  layout,
  compact,
  photoSrc,
  alternatePhotoSrc,
  cutoutSrc,
  cutoutAsCover,
  thumbnailSrc,
  showMonogram,
  contact,
  photoAlt,
  photoSeat,
  preparedFront,
}: {
  spec: CreativeSpec
  layout: LayoutVariant
  compact: boolean
  photoSrc: string | null
  alternatePhotoSrc?: string | null
  /** A generated subject with the background removed. A scene photo does not belong here. */
  cutoutSrc?: string | null
  /** Paint a failed cutout as a cover of the original photograph. */
  cutoutAsCover?: boolean
  /** One scene, repeated in the small boxed row. */
  thumbnailSrc?: string | null
  showMonogram: boolean
  contact: StudioContact
  photoAlt: string
  /** Measured on the generated photograph. The rationale seat wins when a refine set one. */
  photoSeat?: TypeSeat | null
  /** The same front plan the print file paints. */
  preparedFront?: PostcardFacePlan
}) {
  const measuredSeat = useTypeSeat(photoSrc)
  const templateId = spec.layoutHints?.templateId
  if (preparedFront || isDesignRationale(spec.designRationale)) {
    const measured = photoSeat ?? measuredSeat ?? null
    const stored = isDesignRationale(spec.designRationale) ? spec.designRationale : null
    const seat = stored?.refine?.skySide
      ? skyRail(measured ?? stored.type_seat)
      : stored?.type_seat ?? measured ?? undefined
    const seated = stored ? (seat ? { ...stored, type_seat: seat } : stored) : null
    const cardFront = preparedFront ?? (seated
      ? composeGridCard({
          rationale: cutoutAsCover ? rationaleForFailedCutout(seated) : seated,
          spec: {
            ...spec,
            phone: contact.phone ?? spec.phone,
            website: contact.website ?? spec.website,
          },
          businessName: contact.businessName,
        }).front
      : null)
    if (!cardFront) return null
    return (
      <PremiumPostcardFront
        templateId={cardFront.templateId}
        spec={spec}
        contact={contact}
        photoSrc={photoSrc}
        alternatePhotoSrc={alternatePhotoSrc}
        cutoutSrc={cutoutSrc}
        cutoutAsCover={cutoutAsCover}
        thumbnailSrc={thumbnailSrc}
        businessName={contact.businessName}
        compact={compact}
        plan={cardFront}
      />
    )
  }
  if (isPostcardTemplate(templateId)) {
    return (
      <PremiumPostcardFront
        templateId={templateId}
        spec={spec}
        contact={contact}
        photoSrc={photoSrc}
        alternatePhotoSrc={alternatePhotoSrc}
        businessName={contact.businessName}
        paletteId={isVerticalPalette(spec.layoutHints?.verticalPalette) ? spec.layoutHints.verticalPalette : undefined}
        compact={compact}
      />
    )
  }
  const wordmark = businessNameForCard(contact.businessName, spec.headline)
  const plan = resolvePostcardLayout({
    spec,
    compact,
    showWordmark: Boolean(wordmark) && !compact,
    contact,
  })
  const treatment = studioCompositionTreatment({
    leadJob: spec.leadJob,
    imageryRole: spec.imageryRole,
    layoutVariant: layout,
  })
  const derivation = studioCompositionDerivation({
    layoutVariant: layout,
    typeRole: spec.typeRole,
    imagePresence: spec.imagePresence,
  })
  const structure = studioCompositionStructure(layout)
  const realization = typeOnlyRealization(derivation, compact)
  const marks = studioPrintMarks(treatment, layout)
  const photoRegion = photoRegionName(layout)
  const typeRegion = typeRegionName(layout)
  const banded = layout === "banded_split"

  return (
    <div
      className="relative h-full"
      style={{
        backgroundColor: plan.family === "photo-dominant" ? "#1c1917" : plan.colors.field,
        fontFamily: STUDIO_TEXT_CSS,
        color: plan.colors.ink,
      }}
      data-composition={structure.layoutVariant}
      data-layout-family={plan.family}
      data-photo-share={plan.photoShare.toFixed(3)}
      data-headline-pt={plan.typePt.headline.toFixed(1)}
      data-headline-weight={plan.headlineWeight}
      data-layout-issues={plan.issues.map((issue) => issue.code).join(" ") || "none"}
      data-rubric-fails={rubricFailures(plan.rubric).map((check) => check.id).join(" ") || "none"}
      data-design-fails={designRuleFailures(plan.designRules).map((check) => check.id).join(" ") || "none"}
      data-design-warnings={designRuleWarnings(plan.designRules).map((check) => check.id).join(" ") || "none"}
      data-qr-in={plan.qrInches.toFixed(3)}
      data-contact-pt={plan.typePt.contact.toFixed(1)}
      data-website-pt={plan.typePt.website.toFixed(1)}
      data-qr-label={plan.qrLabel || undefined}
      data-type-presence={derivation.typePresence}
      data-image-plate={derivation.imagePlate}
      data-void={derivation.voidShape}
      data-safe-inset="0.25in"
      data-offer-badge={spec.layoutHints?.offerBadge || undefined}
      data-color-block={spec.layoutHints?.colorBlock || undefined}
      data-headline-position={spec.layoutHints?.headlinePosition || undefined}
      data-type-measure={realization.typeMeasure}
      data-marks-region={realization.marksRegion}
      data-figure-source={realization.figureSource ?? undefined}
    >
      {plan.photoRect && photoRegion ? (
        <div
          data-region={photoRegion}
          className="absolute overflow-hidden"
          style={rectStyle(plan.photoRect)}
        >
          <PhotoSlot
            src={photoSrc}
            alt={photoAlt}
            wordmark={showMonogram ? contact.businessName ?? null : null}
            monogram={showMonogram && !contact.businessName ? monogramLetter(plan.hero) : null}
            fallback={plan.colors.field}
            primary={plan.colors.ink}
            crop={hintCrop(spec.layoutHints?.photoCrop) ?? treatment.cropPreset}
            objectPosition={
              spec.layoutHints?.photoCrop === "space_for_type" ? "78% 42%" : undefined
            }
          />
        </div>
      ) : null}
      {plan.family === "photo-dominant" && plan.scrimRect ? (
        <div
          data-region="scrim"
          data-scrim="gradient"
          className="pointer-events-none absolute"
          style={{
            ...rectStyle(plan.scrimRect),
            background: photoScrimGradient(plan) ?? undefined,
          }}
        />
      ) : null}
      <div
        data-region={typeRegion}
        className="absolute flex flex-col overflow-hidden"
        style={{
          ...rectStyle(plan.textColumn),
          backgroundColor: plan.family === "photo-dominant" ? "transparent" : plan.colors.field,
          padding: "1.25% 1.5%",
        }}
      >
        <div data-region={banded ? "band" : undefined} className="min-w-0 shrink-0">
          {wordmark && !compact ? (
            <p
              className="mb-[0.35em] font-semibold uppercase tracking-[0.16em]"
              style={{
                color: plan.colors.ink,
                fontSize: pointsToCqw(plan.typePt.wordmark),
                opacity: 0.88,
              }}
            >
              {wordmark}
            </p>
          ) : null}
          <DisplayStack plan={plan} compact={compact} hints={spec.layoutHints} />
        </div>
        <div
          data-region={
            banded ? "supporting" : realization.mode === "object" ? "field" : undefined
          }
          className="mt-auto shrink-0 pt-[0.35em]"
        >
          <PrintMarks
            spec={spec}
            plan={plan}
            contact={contact}
            mark={marks.ctaMark}
          />
        </div>
      </div>
    </div>
  )
}

export function PostcardBackFace({
  primary,
  secondary,
  accent,
  reservedRoles,
  compact,
  disclaimer,
  children,
}: {
  primary: string
  secondary: string
  accent: string
  reservedRoles: readonly string[]
  compact: boolean
  disclaimer?: string | null
  children?: ReactNode
}) {
  const regions = postcardBackRegions()
  const has = (role: string) => reservedRoles.includes(role)
  const paper = accent || "#f7f6f2"
  const band = medicareDisclaimerBand()
  const fitted = disclaimer
    ? fitTextLine({
        text: disclaimer,
        widthIn: 3.7,
        heightIn: 1.08,
        minPt: 8,
        maxPt: compact ? 8 : 11,
        lineHeight: 1.2,
      })
    : null
  const ink = readableDisclaimerInk(primary, paper)

  return (
    <div className="relative h-full" style={{ backgroundColor: paper }} data-safe-inset="0.25in">
      {has("return_address") ? (
        <ReservedRegion
          label={ROLE_LABELS.return_address}
          compact={compact}
          border={secondary}
          rect={regions.returnAddress}
        />
      ) : null}
      {has("postage_indicia") ? (
        <ReservedRegion
          label={ROLE_LABELS.postage_indicia}
          compact={compact}
          border={secondary}
          rect={regions.indicia}
        />
      ) : null}
      {has("delivery_address") ? (
        <ReservedRegion
          label={ROLE_LABELS.delivery_address}
          compact={compact}
          border={primary}
          rect={regions.mailingPanel}
          emphasis
        />
      ) : null}
      {has("barcode_clear_zone") ? (
        <ReservedRegion
          label={ROLE_LABELS.barcode_clear_zone}
          compact={compact}
          border={secondary}
          rect={regions.barcodeStrip}
        />
      ) : null}
      {children}
      {fitted && disclaimer ? (
        <p
          data-medicare-disclaimer=""
          className="absolute m-0 overflow-hidden"
          style={{
            ...rectStyle(band),
            fontFamily: STUDIO_TEXT_CSS,
            fontSize: pointsToCqw(fitted.fontPt),
            lineHeight: 1.2,
            color: ink,
          }}
        >
          {disclaimer}
        </p>
      ) : null}
    </div>
  )
}

function readableDisclaimerInk(preferred: string, paper: string): string {
  if (contrastRatio(preferred, paper) >= 4.5) return preferred
  if (contrastRatio("#1c1917", paper) >= 4.5) return "#1c1917"
  return "#f7f6f2"
}

function DisplayStack({
  plan,
  compact,
  hints,
}: {
  plan: PostcardLayoutPlan
  compact: boolean
  hints?: CreativeSpec["layoutHints"]
}) {
  const scale =
    typeof hints?.headlineScale === "number"
      ? Math.min(1.08, Math.max(0.94, hints.headlineScale))
      : 1
  const colorBand = hints?.colorBlock === "band" || hints?.headlinePosition === "in_band"
  return (
    <div className="min-w-0">
      {plan.hero ? (
        <p
          className="font-extrabold"
          data-headline-weight={plan.headlineWeight}
          style={{
            fontFamily: STUDIO_DISPLAY_CSS,
            fontWeight: plan.headlineWeight,
            fontSize: pointsToCqw(plan.typePt.headline * scale),
            lineHeight: 1.02,
            letterSpacing: "-0.03em",
            color: colorBand ? plan.colors.ctaInk : plan.colors.headline,
            backgroundColor: colorBand ? plan.colors.ctaFill : undefined,
            display: colorBand ? "inline" : undefined,
            padding: colorBand ? "0.06em 0.28em" : undefined,
          }}
        >
          {plan.hero}
        </p>
      ) : null}
      {!compact && plan.subheadline ? (
        <p
          className="mt-[0.35em] font-semibold"
          style={{
            fontSize: pointsToCqw(plan.typePt.subhead),
            lineHeight: 1.18,
            color: plan.colors.ink,
          }}
        >
          {plan.subheadline}
        </p>
      ) : null}
      {!compact && plan.offerLine ? (
        <p
          className="mt-[0.3em] font-bold"
          data-offer-weight="700"
          style={{
            fontSize: pointsToCqw(plan.typePt.offer),
            fontWeight: 700,
            lineHeight: 1.15,
            color: hints?.offerBadge === "band" ? plan.colors.ctaInk : plan.colors.ink,
            backgroundColor: hints?.offerBadge === "band" ? plan.colors.ctaFill : undefined,
            display: hints?.offerBadge === "band" ? "inline-block" : undefined,
            padding: hints?.offerBadge === "band" ? "0.08em 0.32em" : undefined,
          }}
        >
          {plan.offerLine}
        </p>
      ) : null}
      {!compact && plan.body ? (
        <p
          className="mt-[0.35em]"
          style={{
            fontSize: pointsToCqw(plan.typePt.body),
            lineHeight: 1.25,
            color: plan.colors.ink,
          }}
        >
          {plan.body}
        </p>
      ) : null}
    </div>
  )
}

function PrintMarks({
  spec,
  plan,
  contact,
  mark,
}: {
  spec: CreativeSpec
  plan: PostcardLayoutPlan
  contact: StudioContact
  mark: CtaMark
}) {
  return (
    <div
      className="flex items-center"
      data-contact-lockup="response"
      style={{ gap: pointsToCqw(LOCKUP_GAP_PT), paddingTop: pointsToCqw(8) }}
    >
      <div className="min-w-0 flex-1" style={{ display: "flex", flexDirection: "column", gap: pointsToCqw(6) }}>
        {spec.callToAction ? (
          <PrintCta
            mark={mark}
            size={pointsToCqw(plan.typePt.cta)}
            color={plan.colors.ink}
            fill={plan.colors.ctaFill}
            ink={plan.colors.ctaInk}
          >
            {spec.callToAction}
          </PrintCta>
        ) : null}
        <ContactPrint
          contact={contact}
          color={plan.colors.ink}
          phoneSize={pointsToCqw(plan.typePt.contact)}
          websiteSize={pointsToCqw(plan.typePt.website)}
        />
      </div>
      {contact.qrPayload ? (
        <QrMark payload={contact.qrPayload} sizeIn={plan.qrInches} label={plan.qrLabel} />
      ) : null}
    </div>
  )
}

function PrintCta({
  children,
  color,
  fill,
  ink,
  size,
  mark,
}: {
  children: string
  color: string
  fill: string
  ink: string
  size: string
  mark: CtaMark
}) {
  if (mark === "reverse-slug") {
    return (
      <p
        className="inline-block max-w-[18ch] font-bold leading-[1.05] tracking-[-0.02em]"
        style={{
          backgroundColor: fill,
          color: ink,
          fontSize: size,
          padding: "0.22em 0.4em 0.16em",
        }}
      >
        {children}
      </p>
    )
  }

  return (
    <p
      className="max-w-[22ch] font-semibold leading-snug tracking-[-0.015em]"
      style={{ color, fontSize: size }}
    >
      {children}
    </p>
  )
}

function ContactPrint({
  contact,
  color,
  phoneSize,
  websiteSize,
}: {
  contact: StudioContact
  color: string
  phoneSize: string
  websiteSize: string
}) {
  if (!contact.phone && !contact.website) return null
  return (
    <div
      className="min-w-0"
      data-contact-lines="shown"
      style={{ display: "flex", flexDirection: "column", gap: pointsToCqw(4) }}
    >
      {contact.phone ? (
        <p
          className="font-semibold leading-none tabular-nums tracking-[-0.02em]"
          data-contact-phone={contact.phone}
          style={{ color, fontSize: phoneSize }}
        >
          {contact.phone}
        </p>
      ) : null}
      {contact.website ? (
        <p
          className="font-medium leading-none"
          data-contact-website={displayWebsite(contact.website)}
          style={{ color, fontSize: websiteSize }}
        >
          {displayWebsite(contact.website)}
        </p>
      ) : null}
    </div>
  )
}

function QrMark({ payload, sizeIn, label }: { payload: string; sizeIn: number; label: string }) {
  const painted = useMemo(() => paintQr(payload), [payload])
  if (!painted) return null
  const total = painted.modules + painted.quiet * 2
  const symbol = `${((sizeIn / 8) * 100).toFixed(3)}cqw`
  // The curve stays inside the quiet zone so it never clips a module.
  const radius = `${(((sizeIn * 1.6) / total / 8) * 100).toFixed(3)}cqw`
  return (
    <div className="shrink-0" data-qr-lockup="beside-cta">
      <div
        className="bg-white"
        data-qr-tile="rounded"
        data-qr-module-ink="#111111"
        data-qr-module-field="#ffffff"
        style={{ width: symbol, borderRadius: radius, overflow: "hidden" }}
      >
        <svg
          viewBox={`0 0 ${total} ${total}`}
          role="img"
          aria-label={`QR code for ${payload}`}
          data-qr-modules={painted.modules}
          data-qr-quiet-modules={painted.quiet}
          shapeRendering="crispEdges"
          style={{ display: "block", width: "100%", height: "auto" }}
        >
          <rect width={total} height={total} fill="#ffffff" />
          {painted.dark.map(([x, y]) => (
            <rect
              key={`${x}-${y}`}
              x={x + painted.quiet}
              y={y + painted.quiet}
              width={1}
              height={1}
              fill="#111111"
            />
          ))}
        </svg>
      </div>
      {label ? (
        <p
          data-qr-label={label}
          className="text-center font-semibold leading-none"
          style={{
            color: "#14120f",
            backgroundColor: "#ffffff",
            fontSize: pointsToCqw(8),
            marginTop: pointsToCqw(2.9),
            padding: "0.28em 0.2em",
          }}
        >
          {label}
        </p>
      ) : null}
    </div>
  )
}

function PhotoSlot({
  src,
  alt,
  wordmark,
  monogram,
  fallback,
  primary,
  crop = "default",
  objectPosition,
}: {
  src: string | null
  alt: string
  wordmark: string | null
  monogram: string | null
  fallback: string
  primary: string
  crop?: CropPreset
  objectPosition?: string
}) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        className={cn("h-full w-full object-cover", CROP_CLASS[crop])}
        style={objectPosition ? { objectPosition } : undefined}
        draggable={false}
      />
    )
  }

  if (wordmark) {
    return (
      <div
        className="flex h-full w-full items-center justify-center px-[12%]"
        style={{ backgroundColor: fallback }}
      >
        <p
          className="text-center font-semibold uppercase leading-tight tracking-[0.14em]"
          style={{ color: primary, fontSize: "clamp(11px, 4.2cqw, 18px)" }}
        >
          {wordmark}
        </p>
      </div>
    )
  }

  if (monogram) {
    return (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ backgroundColor: fallback }}
      >
        <span
          className="font-semibold uppercase tracking-[0.18em]"
          style={{ color: primary, fontSize: "clamp(18px, 8cqw, 36px)" }}
        >
          {monogram}
        </span>
      </div>
    )
  }

  return null
}

function ReservedRegion({
  label,
  compact,
  border,
  rect,
  emphasis = false,
}: {
  label: string
  compact: boolean
  border: string
  rect: NormRect
  emphasis?: boolean
}) {
  return (
    <div
      className={cn("absolute flex items-end", compact ? "px-1 py-0.5" : "px-2 py-1.5")}
      style={{
        ...rectStyle(rect),
        boxShadow: `inset 0 0 0 1px ${border}59`,
        backgroundColor: emphasis ? "#fff" : "transparent",
      }}
    >
      <span
        className={cn(
          "uppercase tracking-[0.12em]",
          compact ? "text-[5px]" : "text-[7px]",
          emphasis ? "font-medium" : "font-normal"
        )}
        style={{ color: border, opacity: 0.55 }}
      >
        {label}
      </span>
    </div>
  )
}

function photoRegionName(layout: LayoutVariant): string | null {
  if (layout === "peer_split") return "peer-image"
  if (layout === "type_primary_split") return "supporting-image"
  if (layout === "banded_split") return "image"
  if (layout === "image_grounded") return "image-ground"
  return null
}

function typeRegionName(layout: LayoutVariant): string {
  if (layout === "peer_split") return "peer-type"
  if (layout === "image_grounded") return "inscription"
  return "type"
}

function rectStyle(rect: NormRect): CSSProperties {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.w * 100}%`,
    height: `${rect.h * 100}%`,
  }
}

function monogramLetter(headline: string | undefined): string {
  const letter = headline?.trim().charAt(0)
  return letter ? letter.toUpperCase() : "M"
}
