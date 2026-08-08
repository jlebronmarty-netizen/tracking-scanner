import { describe, expect, it } from "vitest";
import { detectCarrier, normalizeTrackingNumber } from "./normalize";

describe("tracking normalization", () => {
  it("trims, removes whitespace, and uppercases without OCR substitutions", () => {
    expect(normalizeTrackingNumber(" 1z 999 aa10\n123456784 ").normalized).toBe("1Z999AA10123456784");
  });

  it("flags ambiguous OCR characters instead of transforming them", () => {
    const result = normalizeTrackingNumber("OIL12345");
    expect(result.normalized).toBe("OIL12345");
    expect(result.warnings).toContain("SUSPICIOUS_OCR_CHARACTER");
  });

  it("detects common carriers best-effort", () => {
    expect(detectCarrier("1Z999AA10123456784")).toBe("UPS");
    expect(detectCarrier("9400111899223856928499")).toBe("USPS");
    expect(detectCarrier("123456789012")).toBe("FEDEX");
  });
});
