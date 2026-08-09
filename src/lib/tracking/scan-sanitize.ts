export type SanitizedScan = {
  rawScannerValue: string;
  sanitizedValue: string;
  barcodeFormat: string | null;
  changed: boolean;
};

const controlAndReplacement = /[\u0000-\u001F\u007F-\u009F\uFFFD]/g;
const framing = /^[\]\[(){}<>|]+|[\]\[(){}<>|]+$/g;

export function sanitizeScannedBarcode(rawValue: string, format: string | null = null): SanitizedScan {
  const normalizedWidth = rawValue.normalize("NFKC");
  let sanitized = normalizedWidth.replace(controlAndReplacement, "").trim().replace(framing, "").trim();
  const numeric = sanitized.replace(/\D/g, "");

  if (isNumericBarcodeFormat(format) || isSeparatedNumericPayload(sanitized, numeric)) {
    if (numeric.length >= 12) sanitized = numeric;
  }

  return {
    rawScannerValue: rawValue,
    sanitizedValue: sanitized,
    barcodeFormat: format,
    changed: sanitized !== rawValue
  };
}

function isNumericBarcodeFormat(format: string | null) {
  return /ITF|CODABAR|RSS|UPC|EAN/i.test(format ?? "");
}

function isSeparatedNumericPayload(value: string, numeric: string) {
  return numeric.length >= 20 && /^[\d\s-]+$/.test(value);
}
