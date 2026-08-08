import { describe, expect, it } from "vitest";
import { chooseRecoveryConsensus, deriveTargetedRowCrop, rowsNeedingTargetedRecovery, type RecoveryVariantResult } from "./usps-row-recovery";
import type { RelativeBox, UspsRowDiagnostic } from "@/lib/tracking/extract";

const body: RelativeBox = { x: 0.05, y: 0.2, width: 0.5, height: 0.6 };

describe("USPS targeted row recovery", () => {
  it("derives an isolated missing row crop between two accepted rows", () => {
    const crop = deriveTargetedRowCrop({
      rowNumber: 2,
      column: "left",
      body,
      imageWidth: 1000,
      imageHeight: 1400,
      rows: [row(1, "left", 100), row(3, "left", 160)]
    });
    expect(crop?.region.y).toBeCloseTo(0.28, 2);
    expect(crop?.region.x).toBeGreaterThan(body.x);
  });

  it("derives an unresolved row near the top of a column", () => {
    const crop = deriveTargetedRowCrop({
      rowNumber: 1,
      column: "left",
      body,
      imageWidth: 1000,
      imageHeight: 1400,
      rows: [row(2, "left", 130), row(3, "left", 160)]
    });
    expect(crop).not.toBeNull();
    expect(crop?.region.y).toBeLessThan(0.3);
    expect(crop?.region.height).toBeGreaterThan(0.025);
  });

  it("derives an unresolved row near the bottom of a column", () => {
    const crop = deriveTargetedRowCrop({
      rowNumber: 25,
      column: "left",
      body,
      imageWidth: 1000,
      imageHeight: 1400,
      rows: [row(23, "left", 760), row(24, "left", 790)]
    });
    expect(crop).not.toBeNull();
    expect(crop?.region.y).toBeGreaterThan(0.55);
    expect(crop?.region.height).toBeGreaterThan(0.025);
  });

  it("derives a right-column unresolved row crop", () => {
    const crop = deriveTargetedRowCrop({
      rowNumber: 42,
      column: "right",
      body: { x: 0.56, y: 0.2, width: 0.39, height: 0.6 },
      imageWidth: 1000,
      imageHeight: 1400,
      rows: [row(41, "right", 550), row(43, "right", 610)]
    });
    expect(crop?.region.x).toBeGreaterThan(0.56);
    expect(crop?.column).toBe("right");
  });

  it("accepts recovery when two OCR variants agree", () => {
    const consensus = chooseRecoveryConsensus(2, "left", [
      variant("original", "9400111899223856928402", 91),
      variant("grayscale", "9400 1118 9922 3856 9284 02", 88),
      variant("threshold", "noise", 40)
    ]);
    expect(consensus?.diagnostic.result).toBe("RECOVERED");
    expect(consensus?.text).toBe("9400111899223856928402");
  });

  it("accepts observed longer known-form USPS numeric candidates in recovery", () => {
    const consensus = chooseRecoveryConsensus(24, "left", [
      variant("original", "4200072900133434650106151107800195", 80),
      variant("contrast", "4200072900133434650106151107800195", 76)
    ]);
    expect(consensus?.diagnostic.result).toBe("RECOVERED");
    expect(consensus?.text).toBe("4200072900133434650106151107800195");
  });

  it("represents zero OCR confidence consensus as unavailable", () => {
    const consensus = chooseRecoveryConsensus(2, "left", [
      variant("original", "9400111899223856928402", 0),
      variant("grayscale", "9400111899223856928402", 0)
    ]);
    expect(consensus?.diagnostic.result).toBe("RECOVERED");
    expect(consensus?.diagnostic.confidence).toBeNull();
  });

  it("keeps the row unresolved when OCR variants conflict", () => {
    const consensus = chooseRecoveryConsensus(2, "left", [
      variant("original", "9400111899223856928402", 91),
      variant("grayscale", "9400111899223856928403", 88)
    ]);
    expect(consensus?.diagnostic.result).toBe("MANUAL_REVIEW_REQUIRED");
    expect(consensus?.diagnostic.consensusNormalized).toBeNull();
  });

  it("does not queue rows that are already accepted for targeted recovery", () => {
    expect(rowsNeedingTargetedRecovery([1, 26], [row(1, "left", 100), row(26, "right", 100)])).toEqual([]);
    expect(rowsNeedingTargetedRecovery([1, 24], [row(24, "left", 760)])).toEqual([1]);
  });
});

function row(rowNumber: number, column: "left" | "right", centerY: number): UspsRowDiagnostic {
  return {
    rowNumber,
    column,
    slotIndex: column === "left" ? rowNumber : rowNumber - 25,
    rawText: `${rowNumber} 940011189922385692${String(8400 + rowNumber).padStart(4, "0")}`,
    candidateRaw: `940011189922385692${String(8400 + rowNumber).padStart(4, "0")}`,
    accepted: true,
    reason: null,
    rowLabelConfidence: "observed",
    source: "primary",
    observedRowNumber: rowNumber,
    bbox: { x0: 10, y0: centerY - 10, x1: 300, y1: centerY + 10 }
  };
}

function variant(variantName: RecoveryVariantResult["variant"], text: string, confidence: number): RecoveryVariantResult {
  return { variant: variantName, text, confidence };
}
