export type Carrier = "UPS" | "USPS" | "FEDEX" | "DHL" | "UNKNOWN";

export type TrackingWarning =
  | "EMPTY"
  | "TOO_SHORT"
  | "TOO_LONG"
  | "SUSPICIOUS_OCR_CHARACTER"
  | "DUPLICATE";

export type NormalizedTracking = {
  raw: string;
  normalized: string;
  carrier: Carrier;
  warnings: TrackingWarning[];
};

const ambiguousOcrCharacters = /[OIL]/;

export function normalizeTrackingNumber(raw: string): NormalizedTracking {
  const normalized = raw.trim().replace(/[\s\r\n\t]+/g, "").toUpperCase();
  const warnings = new Set<TrackingWarning>();

  if (!normalized) warnings.add("EMPTY");
  if (normalized && normalized.length < 4) warnings.add("TOO_SHORT");
  if (normalized.length > 40) warnings.add("TOO_LONG");
  if (ambiguousOcrCharacters.test(normalized)) warnings.add("SUSPICIOUS_OCR_CHARACTER");

  return {
    raw,
    normalized,
    carrier: detectCarrier(normalized),
    warnings: [...warnings]
  };
}

export function detectCarrier(normalized: string): Carrier {
  if (/^1Z[0-9A-Z]{16}$/.test(normalized)) return "UPS";
  if (/^(94|93|92|95)[0-9]{20,24}$/.test(normalized) || /^[A-Z]{2}[0-9]{9}US$/.test(normalized)) return "USPS";
  if (/^[0-9]{12}$/.test(normalized) || /^[0-9]{15}$/.test(normalized) || /^[0-9]{20,22}$/.test(normalized)) return "FEDEX";
  if (/^JD[0-9A-Z]{18,22}$/.test(normalized) || /^[0-9]{10}$/.test(normalized)) return "DHL";
  return "UNKNOWN";
}

export function isClearlyInvalidScan(raw: string): boolean {
  const normalized = normalizeTrackingNumber(raw).normalized;
  return normalized.length < 4;
}
