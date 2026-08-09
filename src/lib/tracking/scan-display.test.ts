import { describe, expect, it } from "vitest";
import { getRawScannerValue, getSanitizedScannerValue } from "./scan-display";

describe("scan display fallbacks", () => {
  it("uses scanner-specific values when present", () => {
    expect(getRawScannerValue({ raw_scanner_value: "  ]C1123\r\n", tracking_number_raw: "C1123" })).toBe("]C1123");
    expect(getSanitizedScannerValue({ sanitized_scanner_value: "  420007299261290367783449805649  ", tracking_number_normalized: "9261290367783449805649" })).toBe(
      "420007299261290367783449805649"
    );
  });

  it("falls back to legacy tracking columns for completed historical rows", () => {
    expect(getRawScannerValue({ raw_scanner_value: null, tracking_number_raw: "9261290367783449805649" })).toBe("9261290367783449805649");
    expect(getSanitizedScannerValue({ sanitized_scanner_value: null, tracking_number_normalized: "9261290367783449805649" })).toBe(
      "9261290367783449805649"
    );
  });

  it("treats blank scanner-specific values as missing", () => {
    expect(getRawScannerValue({ raw_scanner_value: "   ", tracking_number_raw: "1Z999AA10123456784" })).toBe("1Z999AA10123456784");
    expect(getSanitizedScannerValue({ sanitized_scanner_value: "", tracking_number_normalized: "1Z999AA10123456784" })).toBe("1Z999AA10123456784");
  });
});
