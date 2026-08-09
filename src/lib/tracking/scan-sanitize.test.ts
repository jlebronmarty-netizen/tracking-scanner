import { describe, expect, it } from "vitest";
import { sanitizeScannedBarcode } from "./scan-sanitize";

describe("scan payload sanitization", () => {
  it("removes CR LF and trims whitespace", () => {
    expect(sanitizeScannedBarcode("  9261290367783449805649\r\n", null).sanitizedValue).toBe("9261290367783449805649");
  });

  it("removes null/control and replacement artifacts", () => {
    expect(sanitizeScannedBarcode("\u00009261290367783449805649\uFFFD", null).sanitizedValue).toBe("9261290367783449805649");
  });

  it("removes simple scanner framing characters", () => {
    expect(sanitizeScannedBarcode("]9261290367783449805649[", null).sanitizedValue).toBe("9261290367783449805649");
  });

  it("keeps only numeric payload for numeric barcode formats", () => {
    expect(sanitizeScannedBarcode("  92612-90367 783449805649\uFFFD", "ITF").sanitizedValue).toBe("9261290367783449805649");
  });

  it("cleans separator-only numeric USPS payloads without relying on format", () => {
    expect(sanitizeScannedBarcode("92612-90367 783449805649", null).sanitizedValue).toBe("9261290367783449805649");
  });

  it("does not destructively strip punctuation or letters for unknown carrier values", () => {
    expect(sanitizeScannedBarcode("1Z999-AA10123456784", null).sanitizedValue).toBe("1Z999-AA10123456784");
    expect(sanitizeScannedBarcode("JD014600003828491234", null).sanitizedValue).toBe("JD014600003828491234");
  });

  it("does not force alphanumeric 2D barcode payloads into numeric-only values", () => {
    expect(sanitizeScannedBarcode("1Z999AA10123456784", "QR_CODE").sanitizedValue).toBe("1Z999AA10123456784");
    expect(sanitizeScannedBarcode("JD014600003828491234", "PDF_417").sanitizedValue).toBe("JD014600003828491234");
    expect(sanitizeScannedBarcode("1Z999AA10123456784", "DATA_MATRIX").sanitizedValue).toBe("1Z999AA10123456784");
  });
});
