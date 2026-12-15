/**
 * Curated pieces kept out of the committed reference folder.
 * The art director still receives their written notes when grounding is on.
 * Nothing here is a recipient address, a personal contact, or a health detail
 * that we are willing to publish.
 */
export const GROUNDING_EXCLUSIONS: Readonly<Record<string, string>> = {
  "PM-010":
    "Manifest says the source photograph showed a recipient name and street address. The stored file is a redacted derivative and is still marked recipient PII visible.",
  "PM-032":
    "Manifest says the source showed a recipient name, a street address, and an or-current-resident line. The photograph still has an address block and a barcode.",
  "PM-059":
    "Manifest says the source showed a ZIP and carrier route under the EDDM box and a street name in the letter.",
  "PM-070":
    "The front prints a person's name, a personal cell phone, and a personal email address.",
  "PM-085":
    "The front is covered with handwritten names of real people on a cancer-research card.",
}
