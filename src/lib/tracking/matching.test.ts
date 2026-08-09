import { describe, expect, it } from "vitest";
import { calculateReconciliation, classifyPhysicalScan, suggestOcrMismatchCorrection } from "./matching";

const expected = [
  { id: "a", tracking_number_normalized: "1Z999AA10123456784" },
  { id: "b", tracking_number_normalized: "9400111899223856928499" },
  { id: "c", tracking_number_normalized: "420007299261290367783449805649" }
];

describe("scan matching", () => {
  it("matches only confirmed expected numbers", () => {
    const scan = classifyPhysicalScan("1z999aa10123456784", "MANUAL", expected, []);
    expect(scan.matchStatus).toBe("MATCHED");
    expect(scan.expectedTrackingId).toBe("a");
  });

  it("marks not-in-list scans as unexpected", () => {
    expect(classifyPhysicalScan("JD014600003828491234", "CAMERA", expected, []).matchStatus).toBe("UNEXPECTED");
  });

  it("marks a second expected scan as duplicate", () => {
    const scan = classifyPhysicalScan("1Z999AA10123456784", "BLUETOOTH_SCANNER", expected, [
      { expected_tracking_id: "a", tracking_number_normalized: "1Z999AA10123456784", match_status: "MATCHED" }
    ]);
    expect(scan.matchStatus).toBe("DUPLICATE");
  });

  it("matches prefixed expected to prefixed scan", () => {
    const scan = classifyPhysicalScan("420007299261290367783449805649", "MANUAL", expected, []);
    expect(scan.matchStatus).toBe("MATCHED");
    expect(scan.expectedTrackingId).toBe("c");
    expect(scan.raw).toBe("420007299261290367783449805649");
    expect(scan.normalized).toBe("420007299261290367783449805649");
  });

  it("matches prefixed expected to unprefixed scan", () => {
    const scan = classifyPhysicalScan("9261290367783449805649", "MANUAL", expected, []);
    expect(scan.matchStatus).toBe("MATCHED");
    expect(scan.expectedTrackingId).toBe("c");
  });

  it("matches unprefixed expected to prefixed scan", () => {
    const scan = classifyPhysicalScan(
      "420007299261290367783449805649",
      "MANUAL",
      [{ id: "base", tracking_number_normalized: "9261290367783449805649" }],
      []
    );
    expect(scan.matchStatus).toBe("MATCHED");
    expect(scan.expectedTrackingId).toBe("base");
  });

  it("matches unprefixed expected to unprefixed scan", () => {
    const scan = classifyPhysicalScan(
      "9261290367783449805649",
      "MANUAL",
      [{ id: "base", tracking_number_normalized: "9261290367783449805649" }],
      []
    );
    expect(scan.matchStatus).toBe("MATCHED");
    expect(scan.expectedTrackingId).toBe("base");
  });

  it("marks prefixed then unprefixed equivalent scan as duplicate", () => {
    const scan = classifyPhysicalScan("9261290367783449805649", "BLUETOOTH_SCANNER", expected, [
      { expected_tracking_id: "c", tracking_number_normalized: "420007299261290367783449805649", match_status: "MATCHED" }
    ]);
    expect(scan.matchStatus).toBe("DUPLICATE");
    expect(scan.expectedTrackingId).toBe("c");
  });

  it("marks unprefixed then prefixed equivalent scan as duplicate", () => {
    const scan = classifyPhysicalScan("420007299261290367783449805649", "BLUETOOTH_SCANNER", expected, [
      { expected_tracking_id: "c", tracking_number_normalized: "9261290367783449805649", match_status: "MATCHED" }
    ]);
    expect(scan.matchStatus).toBe("DUPLICATE");
    expect(scan.expectedTrackingId).toBe("c");
  });

  it("marks unrelated USPS base as unexpected", () => {
    expect(classifyPhysicalScan("9261290367783449805650", "CAMERA", expected, []).matchStatus).toBe("UNEXPECTED");
  });

  it("suggests a single one-digit USPS OCR mismatch without matching automatically", () => {
    const suggestion = suggestOcrMismatchCorrection(
      "420007299261290367783449805640",
      [{ id: "ocr", tracking_number_normalized: "420007299261290367783449805649" }],
      []
    );
    expect(suggestion).toMatchObject({
      expectedTrackingId: "ocr",
      differingDigits: 1
    });
  });

  it("does not suggest when two candidates are equally close", () => {
    const suggestion = suggestOcrMismatchCorrection(
      "420007299261290367783449805640",
      [
        { id: "a", tracking_number_normalized: "420007299261290367783449805649" },
        { id: "b", tracking_number_normalized: "420007299261290367783449805641" }
      ],
      []
    );
    expect(suggestion).toBeNull();
  });

  it("does not suggest for large differences or already matched expected packages", () => {
    expect(suggestOcrMismatchCorrection(
      "420007299261290367783449800000",
      [{ id: "ocr", tracking_number_normalized: "420007299261290367783449805649" }],
      []
    )).toBeNull();
    expect(suggestOcrMismatchCorrection(
      "420007299261290367783449805640",
      [{ id: "ocr", tracking_number_normalized: "420007299261290367783449805649" }],
      [{ expected_tracking_id: "ocr", tracking_number_normalized: "420007299261290367783449805649", match_status: "MATCHED" }]
    )).toBeNull();
  });

  it("calculates remaining and final totals", () => {
    const totals = calculateReconciliation(expected.slice(0, 2), [
      { expected_tracking_id: "a", tracking_number_normalized: "1Z999AA10123456784", match_status: "MATCHED" },
      { expected_tracking_id: "a", tracking_number_normalized: "1Z999AA10123456784", match_status: "DUPLICATE" },
      { expected_tracking_id: null, tracking_number_normalized: "EXTRA12345", match_status: "UNEXPECTED" }
    ]);
    expect(totals).toMatchObject({
      expectedCount: 2,
      matchedUniqueCount: 1,
      remainingCount: 1,
      unexpectedUniqueCount: 1,
      duplicateScanCount: 1,
      progressPercent: 50
    });
  });
});
