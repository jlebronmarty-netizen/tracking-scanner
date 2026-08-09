import { describe, expect, it } from "vitest";
import { applyManualUspsRowRepair, classifyDocument, extractTrackingCandidatesFromText, extractUspsFirmDeliveryReceiptCandidates } from "./extract";
import { aggregateManifestPages } from "./manifest";

const receiptText = `
Firm Delivery Receipt
9405503699300000000000
PO BOX 123
Article Number              Article Number
1  9400111899223856928499       26  9400111899223856928505
2  9400111899223856928500       27  9400111899223856928506
3  9400111899223856928501       28  9400111899223856928507
Date 08/08/2026 Time 13:14 ZIP 12345
PS Form 3665
`;

describe("USPS Firm Delivery Receipt extraction", () => {
  it("classifies a clean USPS page with scoring diagnostics", () => {
    const classification = classifyDocument({ text: buildReceipt(36) });
    expect(classification.documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
    expect(classification.signalsFound).toContain("Firm Delivery Receipt");
    expect(classification.signalsFound).toContain("two Article Number headers");
  });

  it("classifies USPS title with OCR typo", () => {
    const classification = classifyDocument({ text: buildReceipt(36).replace("Firm Delivery Receipt", "F1rm Deliverv Rece1pt") });
    expect(classification.documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
  });

  it("classifies when one Article Number header is partially misread", () => {
    const classification = classifyDocument({
      text: buildReceipt(36).replace("Article Number              Article Number", "ArticIe Numher              Article Number")
    });
    expect(classification.documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
    expect(classification.signalsFound).toContain("two Article Number headers");
  });

  it("classifies noisy USPS pages with handwritten marks and highlighted rows", () => {
    const noisy = `${buildReceiptBody(36)}
✓ ✓ handwritten checkmarks
*** HIGHLIGHTED ROW 12 ***
Corresponding PS Form 3849
PS Form 3883-A`;
    const classification = classifyDocument({ text: noisy });
    expect(classification.documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
    expect(classification.signalsFound).toContain("PS Form 3883-A");
  });

  it("uses PS Form and known structure when the title is imperfect", () => {
    const imperfect = buildReceipt(36)
      .replace("Firm Delivery Receipt", "F Delivery Recpt")
      .concat("\nPO BOX 123\nPS Form 3883-A");
    expect(classifyDocument({ text: imperfect }).documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
  });

  it("does not misclassify unrelated generic numeric documents as USPS", () => {
    const text = Array.from({ length: 50 }, (_, index) => `Invoice line ${index + 1}: 940011189922385692${String(8400 + index).padStart(4, "0")}`).join("\n");
    const result = extractTrackingCandidatesFromText(text, "OCR");
    expect(result.documentType).toBe("UNKNOWN");
    expect(result.diagnostics?.classification?.documentType).toBe("GENERIC");
    expect(result.diagnostics?.usps).toBeUndefined();
  });

  it("borderline possible USPS forms require review instead of broad generic extraction", () => {
    const text = `ArticIe Number
1  9400111899223856928401
2  9400111899223856928402
PS Form 3883-A`;
    const result = extractTrackingCandidatesFromText(text, "OCR");
    expect(result.documentType).toBe("UNKNOWN");
    expect(result.candidates).toHaveLength(0);
    expect(result.diagnostics?.classification?.documentType).toBe("POSSIBLE_USPS_FIRM_DELIVERY_RECEIPT");
  });

  it("classifies and extracts Article Number table candidates", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(receiptText);
    expect(result.documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
    expect(result.candidates.map((candidate) => candidate.normalized)).toEqual([
      "9400111899223856928499",
      "9400111899223856928500",
      "9400111899223856928501",
      "9400111899223856928505",
      "9400111899223856928506",
      "9400111899223856928507"
    ]);
  });

  it("excludes obvious header and footer numeric noise", () => {
    const result = extractTrackingCandidatesFromText(receiptText, "OCR");
    const values = result.candidates.map((candidate) => candidate.normalized);
    expect(values).not.toContain("9405503699300000000000");
    expect(values).not.toContain("12345");
    expect(values).not.toContain("3665");
  });

  it("falls back to generic extraction for unknown documents", () => {
    const result = extractTrackingCandidatesFromText("1Z999AA10123456784\nJD014600003828491234", "TEXT_PASTE");
    expect(result.documentType).toBe("UNKNOWN");
    expect(result.candidates).toHaveLength(2);
  });

  it("extracts all 46 rows from a two-column USPS manifest", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(buildReceipt(46));
    expect(result.candidates).toHaveLength(46);
    expect(result.diagnostics?.usps?.rowsDetected).toBe(46);
    expect(result.diagnostics?.usps?.expectedRows).toBe(46);
    expect(result.diagnostics?.usps?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 25 });
    expect(result.diagnostics?.usps?.rightColumn).toEqual({ expected: 21, rowsDetected: 21, accepted: 21 });
    expect(result.diagnostics?.usps?.missingRows).toEqual([]);
  });

  it("extracts a 36-item USPS page as 25 left and 11 right", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(buildReceipt(36));
    expect(result.documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
    expect(result.candidates).toHaveLength(36);
    expect(result.diagnostics?.classification?.documentType).toBe("USPS_FIRM_DELIVERY_RECEIPT");
    expect(result.diagnostics?.usps?.expectedRows).toBe(36);
    expect(result.diagnostics?.usps?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 25 });
    expect(result.diagnostics?.usps?.rightColumn).toEqual({ expected: 11, rowsDetected: 11, accepted: 11 });
  });

  it("does not invent rows on a sparse 5-item USPS page", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: `${buildColumnText(5, 1)}
16 unreadable noisy row-like text`,
        rightText: ""
      }
    });
    expect(result.candidates).toHaveLength(5);
    expect(result.diagnostics?.usps?.expectedRows).toBe(5);
    expect(result.diagnostics?.usps?.leftColumn).toEqual({ expected: 5, rowsDetected: 6, accepted: 5 });
    expect(result.diagnostics?.usps?.rightColumn).toEqual({ expected: 0, rowsDetected: 0, accepted: 0 });
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([]);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(0);
  });

  it("keeps a 50-item USPS page at 50", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(buildRegionInput(50));
    expect(result.candidates).toHaveLength(50);
    expect(result.diagnostics?.usps?.expectedRows).toBe(50);
  });

  it("supports a 49 of 50 readable page without making unresolved rows confirmed candidates", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1),
        rightText: buildColumnText(25, 26, new Set([50]))
      }
    });
    expect(result.candidates).toHaveLength(49);
    expect(result.diagnostics?.usps?.expectedRows).toBe(50);
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([50]);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(1);
  });

  it("accepts the observed longer USPS Article Number in a valid known-form row", () => {
    const observed = "4200072900133434650106151107800195";
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnTextWithOverrides(25, 1, new Map([[24, observed]])),
        rightText: buildColumnText(11, 26)
      }
    });
    expect(result.candidates.map((candidate) => candidate.normalized)).toContain(observed);
    expect(result.diagnostics?.usps?.rejectedRows.find((row) => row.rowNumber === 24)).toBeUndefined();
    expect(result.diagnostics?.usps?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 25 });
  });

  it("rejects the same longer numeric string outside a known USPS Article Number row", () => {
    const observed = "4200072900133434650106151107800195";
    const result = extractTrackingCandidatesFromText(`Invoice total ${observed}`, "OCR");
    expect(result.documentType).toBe("UNKNOWN");
    expect(result.candidates.map((candidate) => candidate.normalized)).not.toContain(observed);
  });

  it("preserves left and right column row ordering from each OCR line", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(buildReceipt(46));
    expect(result.diagnostics?.usps?.rowDiagnostics.slice(0, 4).map((row) => row.rowNumber)).toEqual([1, 2, 3, 4]);
    expect(result.diagnostics?.usps?.rowDiagnostics.filter((row) => row.column === "right").slice(0, 2).map((row) => row.rowNumber)).toEqual([26, 27]);
  });

  it("reconstructs tracking digits split across adjacent OCR tokens in one row", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(`
Firm Delivery Receipt
Article Number              Article Number
1  9400 1118 9922 3856 9284 99       26  9400-1118-9922-3856-9285-05
PS Form 3665
`);
    expect(result.candidates.map((candidate) => candidate.normalized)).toEqual([
      "9400111899223856928499",
      "9400111899223856928505"
    ]);
  });

  it("reports missing rows and rejected row reasons", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(`
Firm Delivery Receipt
Article Number              Article Number
1  9400111899223856928499       26  9400111899223856928505
2  unreadable text              27  9400111899223856928506
PS Form 3665
`);
    const diagnostics = result.diagnostics?.usps;
    expect(diagnostics?.missingRows).toContain(3);
    expect(diagnostics?.missingRows).toContain(25);
    expect(diagnostics?.rejectedRows).toEqual([
      expect.objectContaining({ rowNumber: 2, reason: "no_article_number_candidate" })
    ]);
    expect(diagnostics?.structuralWarnings).toContain("right_column_present_before_left_column_full");
    expect(diagnostics?.cause).toBe("STRUCTURAL_REVIEW");
  });

  it.each([
    [17, { left: 17, right: 0 }],
    [25, { left: 25, right: 0 }],
    [32, { left: 25, right: 7 }],
    [46, { left: 25, right: 21 }],
    [50, { left: 25, right: 25 }]
  ])("%s-item page follows USPS 25-left then right fill order", (count, expected) => {
    const result = extractUspsFirmDeliveryReceiptCandidates(buildRegionInput(count));
    expect(result.candidates).toHaveLength(count);
    expect(result.diagnostics?.usps?.leftColumn).toEqual({
      expected: expected.left,
      rowsDetected: expected.left,
      accepted: expected.left
    });
    expect(result.diagnostics?.usps?.rightColumn).toEqual({
      expected: expected.right,
      rowsDetected: expected.right,
      accepted: expected.right
    });
  });

  it("no column may infer more than 25 rows", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(30, 1),
        rightText: buildColumnText(30, 26)
      }
    });
    expect(result.diagnostics?.usps?.leftColumn.rowsDetected).toBe(25);
    expect(result.diagnostics?.usps?.rightColumn.rowsDetected).toBe(25);
    expect(result.diagnostics?.usps?.expectedRows).toBe(50);
  });

  it("does not infer more than 50 Article Number rows from OCR noise", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(`${buildReceiptBody(50)}
47  12345
57  header noise
88  9405503699300000000000
PS Form 3665
`);
    expect(result.diagnostics?.usps?.expectedRows).toBe(50);
    expect(result.diagnostics?.usps?.rowsDetected).toBe(50);
    expect(result.candidates).toHaveLength(50);
  });

  it("flags right column rows before the left column is full", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates(`
Firm Delivery Receipt
Article Number              Article Number
1  ${uspsValue(1)}       26  ${uspsValue(26)}
2  ${uspsValue(2)}
PS Form 3665
`);
    expect(result.diagnostics?.usps?.structuralWarnings).toContain("right_column_present_before_left_column_full");
    expect(result.diagnostics?.usps?.cause).toBe("STRUCTURAL_REVIEW");
    expect(result.diagnostics?.usps?.needsReviewCount).toBeGreaterThan(0);
  });

  it("46 expected with 41 accepted cannot produce Needs Review 0", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1),
        rightText: buildColumnText(21, 26, new Set([29, 34, 38, 42, 46]))
      }
    });
    expect(result.diagnostics?.usps?.expectedRows).toBe(46);
    expect(result.candidates).toHaveLength(41);
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([29, 34, 38, 42, 46]);
    expect(result.diagnostics?.usps?.needsReviewCount).toBeGreaterThanOrEqual(5);
  });

  it("successful targeted recovery updates 45 of 46 to 46 of 46 and clears the structural warning", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1, new Set([2])),
        rightText: buildColumnText(21, 26),
        recoveredRows: [{
          rowNumber: 2,
          column: "left",
          text: uspsValue(2),
          confidence: 91,
          diagnostic: {
            rowNumber: 2,
            column: "left",
            attempted: true,
            variants: ["original", "grayscale", "contrast"],
            result: "RECOVERED",
            consensusNormalized: uspsValue(2),
            consensusCount: 2,
            confidence: 91
          }
        }],
        recoveryDiagnostics: [{
          rowNumber: 2,
          column: "left",
          attempted: true,
          variants: ["original", "grayscale", "contrast"],
          result: "RECOVERED",
          consensusNormalized: uspsValue(2),
          consensusCount: 2,
          confidence: 91
        }]
      }
    });
    expect(result.candidates).toHaveLength(46);
    expect(result.diagnostics?.usps?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 25 });
    expect(result.diagnostics?.usps?.rightColumn).toEqual({ expected: 21, rowsDetected: 21, accepted: 21 });
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([]);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(0);
    expect(result.diagnostics?.usps?.structuralWarnings).not.toContain("right_column_present_before_left_column_full");
    expect(result.diagnostics?.usps?.trueManifestDuplicateCount).toBe(0);
  });

  it("25-left and 11-right page resolves to 36 with Row 24 observed value and Row 1 recovery", () => {
    const row1 = "4200072900133434650106151107800101";
    const row24 = "4200072900133434650106151107800195";
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnTextWithOverrides(25, 1, new Map([[1, "unreadable article"], [24, row24]])),
        rightText: buildColumnText(11, 26),
        recoveredRows: [{
          rowNumber: 1,
          column: "left",
          text: row1,
          confidence: null,
          diagnostic: {
            rowNumber: 1,
            column: "left",
            attempted: true,
            variants: ["original", "grayscale", "contrast", "threshold", "upscale"],
            result: "RECOVERED",
            consensusNormalized: row1,
            consensusCount: 2,
            confidence: null
          }
        }],
        recoveryDiagnostics: [{
          rowNumber: 1,
          column: "left",
          attempted: true,
          variants: ["original", "grayscale", "contrast", "threshold", "upscale"],
          result: "RECOVERED",
          consensusNormalized: row1,
          consensusCount: 2,
          confidence: null
        }]
      }
    });
    expect(result.candidates).toHaveLength(36);
    expect(result.diagnostics?.usps?.expectedRows).toBe(36);
    expect(result.diagnostics?.usps?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 25 });
    expect(result.diagnostics?.usps?.rightColumn).toEqual({ expected: 11, rowsDetected: 11, accepted: 11 });
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([]);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(0);
    expect(result.diagnostics?.usps?.trueManifestDuplicateCount).toBe(0);
  });

  it("omits resolved rows from final recovery diagnostics", () => {
    const row1 = "4200072900133434650106151107800101";
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnTextWithOverrides(25, 1, new Map([[1, "unreadable article"], [24, "4200072900133434650106151107800195"]])),
        rightText: buildColumnText(11, 26),
        recoveredRows: [{
          rowNumber: 26,
          column: "right",
          text: uspsValue(26),
          confidence: null,
          diagnostic: recoveredDiagnostic(26, "right", uspsValue(26))
        }],
        recoveryDiagnostics: [
          {
            rowNumber: 1,
            column: "left",
            attempted: true,
            variants: ["original", "grayscale", "contrast", "threshold", "upscale"],
            result: "MANUAL_REVIEW_REQUIRED",
            consensusNormalized: null,
            consensusCount: 0,
            confidence: null
          },
          recoveredDiagnostic(26, "right", uspsValue(26))
        ]
      }
    });
    expect(result.candidates.map((candidate) => candidate.normalized)).not.toContain(row1);
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([1]);
    expect(result.diagnostics?.usps?.recoveryDiagnostics.map((diagnostic) => diagnostic.rowNumber)).toEqual([1]);
    expect(result.diagnostics?.usps?.rightColumn).toEqual({ expected: 11, rowsDetected: 11, accepted: 11 });
  });

  it("manual repair of Row 1 clears Needs Review and structural warning on the 36-item page", () => {
    const row1 = "4200072900133434650106151107800101";
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnTextWithOverrides(25, 1, new Map([[1, "unreadable article"], [24, "4200072900133434650106151107800195"]])),
        rightText: buildColumnText(11, 26),
        recoveryDiagnostics: [{
          rowNumber: 1,
          column: "left",
          attempted: true,
          variants: ["original", "grayscale", "contrast", "threshold", "upscale"],
          result: "MANUAL_REVIEW_REQUIRED",
          consensusNormalized: null,
          consensusCount: 0,
          confidence: null
        }]
      }
    });
    expect(result.diagnostics?.usps?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 24 });
    expect(result.diagnostics?.usps?.rightColumn).toEqual({ expected: 11, rowsDetected: 11, accepted: 11 });
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([1]);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(1);

    const repaired = applyManualUspsRowRepair(result, 1, row1);
    expect(repaired.candidates).toHaveLength(36);
    expect(repaired.diagnostics?.usps?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 25 });
    expect(repaired.diagnostics?.usps?.rightColumn).toEqual({ expected: 11, rowsDetected: 11, accepted: 11 });
    expect(repaired.diagnostics?.usps?.unresolvedRows).toEqual([]);
    expect(repaired.diagnostics?.usps?.needsReviewCount).toBe(0);
    expect(repaired.diagnostics?.usps?.structuralWarnings).toEqual([]);
  });

  it("failed targeted recovery leaves one row in Needs Review", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1, new Set([2])),
        rightText: buildColumnText(21, 26),
        recoveryDiagnostics: [{
          rowNumber: 2,
          column: "left",
          attempted: true,
          variants: ["original", "grayscale", "contrast", "threshold", "upscale"],
          result: "MANUAL_REVIEW_REQUIRED",
          consensusNormalized: null,
          consensusCount: 0,
          confidence: null
        }]
      }
    });
    expect(result.candidates).toHaveLength(45);
    expect(result.diagnostics?.usps?.unresolvedRows).toEqual([2]);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(1);
    expect(result.diagnostics?.usps?.recoveryDiagnostics[0].result).toBe("MANUAL_REVIEW_REQUIRED");
  });

  it("manual USPS row repair clears Needs Review", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1, new Set([2])),
        rightText: buildColumnText(21, 26)
      }
    });
    const repaired = applyManualUspsRowRepair(result, 2, uspsValue(2));
    expect(repaired.candidates).toHaveLength(46);
    expect(repaired.diagnostics?.usps?.unresolvedRows).toEqual([]);
    expect(repaired.diagnostics?.usps?.needsReviewCount).toBe(0);
    expect(repaired.diagnostics?.usps?.trueManifestDuplicateCount).toBe(0);
  });

  it("preserves full USPS routing-prefixed manifest values through extraction", () => {
    const fullValue = "420007299261290367783449805649";
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: `1  ${fullValue}`,
        rightText: ""
      }
    });

    expect(result.candidates[0].rawText).toBe(fullValue);
    expect(result.candidates[0].normalized).toBe(fullValue);
    expect(result.candidates[0].verificationStatus).toBe("VERIFIED");
    expect(result.diagnostics?.usps?.verifiedCount).toBe(1);
  });

  it("does not mark noisy trailing handwritten artifacts as review when candidate is clean", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: [
          `1  ${uspsValue(1)} +`,
          `2  ${uspsValue(2)} ~ '"`,
          `3  ${uspsValue(3)} ✓`,
          `4  ${uspsValue(4).slice(0, 11)} ${uspsValue(4).slice(11)}`
        ].join("\n"),
        rightText: ""
      }
    });

    expect(result.candidates).toHaveLength(4);
    expect(result.diagnostics?.usps?.verifiedCount).toBe(4);
    expect(result.diagnostics?.usps?.reviewRequiredCount).toBe(0);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(0);
    expect(result.diagnostics?.usps?.rowDiagnostics[0].rawText).toContain("+");
    expect(result.diagnostics?.usps?.rowDiagnostics[0].ocrObservations?.[0].candidate).toBe(uspsValue(1));
    expect(result.diagnostics?.usps?.rowDiagnostics[0].candidateRaw).toBe(uspsValue(1));
    expect(result.candidates[0].rawText).toBe(uspsValue(1));
  });

  it("promotes verified normalized USPS candidates to clean chosen manifest values", () => {
    const spaced = "42000729926 1290367783449754879";
    const spacedClean = "420007299261290367783449754879";
    const quoted = "420007299205590368251108518703 Â«~~";
    const quotedClean = "420007299205590368251108518703";
    const prefixed = "Nn 420007209261290367783449928225";
    const prefixedClean = "420007209261290367783449928225";
    const plus = "420007299234690324992622346511 +";
    const plusClean = "420007299234690324992622346511";
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: [
          `1  ${spaced}`,
          `2  ${quoted}`,
          `3  ${prefixed}`,
          `4  ${plus}`
        ].join("\n"),
        rightText: ""
      }
    });

    expect(result.candidates.map((candidate) => candidate.rawText)).toEqual([
      spacedClean,
      quotedClean,
      prefixedClean,
      plusClean
    ]);
    expect(result.candidates.map((candidate) => candidate.normalized)).toEqual([
      spacedClean,
      quotedClean,
      prefixedClean,
      plusClean
    ]);
    expect(result.diagnostics?.usps?.rowDiagnostics.map((row) => row.candidateRaw)).toEqual([
      spacedClean,
      quotedClean,
      prefixedClean,
      plusClean
    ]);
    expect(result.diagnostics?.usps?.rowDiagnostics[1].rawText).toContain("Â«~~");
    expect(result.diagnostics?.usps?.rowDiagnostics[1].ocrObservations?.[0].rawText).toContain("Â«~~");
    expect(result.diagnostics?.usps?.rowDiagnostics[2].rawText).toContain("Nn");
    expect(result.diagnostics?.usps?.verifiedCount).toBe(4);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(0);
  });

  it("keeps review-required USPS rows flagged instead of marking them verified", () => {
    const baseOnly = "9261290367783449805649 +~";
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: "",
        rightText: "",
        leftLines: [ocrLine(`1  ${baseOnly}`, 110, 18)]
      }
    });

    expect(result.candidates[0].rawText).toBe("9261290367783449805649");
    expect(result.candidates[0].verificationStatus).toBe("REVIEW_REQUIRED");
    expect(result.diagnostics?.usps?.reviewRequiredCount).toBe(1);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(1);
    expect(result.diagnostics?.usps?.verifiedCount).toBe(0);
  });

  it("does not append isolated trailing OCR digits to USPS Article Numbers", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: `1  ${uspsValue(1)} 2`,
        rightText: ""
      }
    });

    expect(result.candidates[0].normalized).toBe(uspsValue(1));
    expect(result.diagnostics?.usps?.rowDiagnostics[0].ocrObservations?.[0].rawText).toContain(" 2");
  });

  it("marks manually repaired USPS rows as manually confirmed", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: "1 unreadable article",
        rightText: ""
      }
    });
    const repaired = applyManualUspsRowRepair(result, 1, "420007299261290367783449805649");

    expect(repaired.candidates[0].verificationStatus).toBe("MANUALLY_CONFIRMED");
    expect(repaired.diagnostics?.usps?.manualCorrectionCount).toBe(1);
  });

  it("accepts clear Article Number lines when OCR misses row labels", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1, new Set(), new Set([11, 24])),
        rightText: buildColumnText(21, 26, new Set(), new Set([42, 44]))
      }
    });
    const diagnostics = result.diagnostics?.usps;
    expect(result.candidates).toHaveLength(46);
    expect(diagnostics?.expectedRows).toBe(46);
    expect(diagnostics?.missingRows).toEqual([]);
    expect(diagnostics?.leftColumn).toEqual({ expected: 25, rowsDetected: 25, accepted: 25 });
    expect(diagnostics?.rightColumn).toEqual({ expected: 21, rowsDetected: 21, accepted: 21 });
    expect(diagnostics?.rowDiagnostics.filter((row) => row.rowLabelConfidence === "inferred").map((row) => row.rowNumber)).toEqual([
      11,
      24,
      42,
      44
    ]);
  });

  it("does not let duplicate recovery OCR inflate the current 46-row page to 47", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1),
        rightText: buildColumnText(21, 26),
        rightRecoveryText: `47  ${uspsValue(46)}`
      }
    });
    const diagnostics = result.diagnostics?.usps;
    expect(result.candidates).toHaveLength(46);
    expect(diagnostics?.expectedRows).toBe(46);
    expect(diagnostics?.rightColumn).toEqual({ expected: 21, rowsDetected: 21, accepted: 21 });
    expect(diagnostics?.trueManifestDuplicateCount).toBe(0);
    expect(diagnostics?.needsReviewCount).toBe(0);
  });

  it("merges overlapping left crop rows that leak into the right crop", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(25, 1),
        rightText: `${buildColumnText(21, 26)}\n24  ${uspsValue(24)}`
      }
    });
    const diagnostics = result.diagnostics?.usps;
    expect(result.candidates).toHaveLength(46);
    expect(diagnostics?.expectedRows).toBe(46);
    expect(diagnostics?.rightColumn).toEqual({ expected: 21, rowsDetected: 21, accepted: 21 });
    expect(diagnostics?.trueManifestDuplicateCount).toBe(0);
    expect(result.candidates.filter((candidate) => candidate.normalized === uspsValue(24))).toHaveLength(1);
  });

  it("keeps true manifest duplicates when the same Article Number appears on two primary rows", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: [`1  ${uspsValue(1)}`, `2  ${uspsValue(1)}`, `3  ${uspsValue(3)}`].join("\n"),
        rightText: ""
      }
    });
    expect(result.candidates).toHaveLength(3);
    expect(result.candidates[1].warnings).toContain("DUPLICATE");
    expect(result.diagnostics?.usps?.trueManifestDuplicateCount).toBe(1);
    expect(result.diagnostics?.usps?.needsReviewCount).toBe(1);
  });

  it("uses OCR line vertical order for inferred Article Number slots", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: "",
        rightText: "",
        leftLines: [
          ocrLine(uspsValue(3), 170),
          ocrLine(uspsValue(1), 110),
          ocrLine(uspsValue(2), 140)
        ]
      }
    });
    expect(result.candidates.map((candidate) => candidate.normalized)).toEqual([uspsValue(1), uspsValue(2), uspsValue(3)]);
    expect(result.diagnostics?.usps?.rowDiagnostics.map((row) => row.rowNumber)).toEqual([1, 2, 3]);
  });

  it("uses constrained full-page region recovery for a missed crop row", () => {
    const result = extractUspsFirmDeliveryReceiptCandidates({
      text: knownUspsHeader(),
      uspsRegions: {
        leftText: buildColumnText(24, 1),
        rightText: buildColumnText(21, 26),
        leftRecoveryText: `25  ${uspsValue(25)}`,
        rightRecoveryText: `57  ${uspsValue(57)}`
      }
    });
    expect(result.candidates.map((candidate) => candidate.normalized)).toContain(uspsValue(25));
    expect(result.candidates.map((candidate) => candidate.normalized)).not.toContain(uspsValue(57));
    expect(result.diagnostics?.usps?.leftColumn.accepted).toBe(25);
    expect(result.diagnostics?.usps?.rightColumn.accepted).toBe(21);
  });

  it("aggregates multi-page USPS manifests into one receiving manifest", () => {
    const pages = [50, 50, 17].map((count, index) => ({
      id: `page-${index + 1}`,
      name: `Page ${index + 1}`,
      sourceType: "TEXT_PASTE" as const,
      result: extractUspsFirmDeliveryReceiptCandidates(buildRegionInput(count, index * 50))
    }));
    const aggregate = aggregateManifestPages(pages);
    expect(aggregate.pagesProcessed).toBe(3);
    expect(aggregate.detectedCount).toBe(117);
    expect(aggregate.uniqueCount).toBe(117);
  });
});

function buildRegionInput(rows: number, offset = 0) {
  const leftRows = Math.min(rows, 25);
  const rightRows = Math.max(rows - 25, 0);
  return {
    text: knownUspsHeader(),
    uspsRegions: {
      leftText: buildColumnText(leftRows, offset + 1),
      rightText: buildColumnText(rightRows, offset + 26)
    }
  };
}

function knownUspsHeader() {
  return "Firm Delivery Receipt\nArticle Number              Article Number";
}

function buildColumnText(rows: number, startLabel: number, unresolvedLabels = new Set<number>(), missingRowLabels = new Set<number>()) {
  const lines: string[] = [];
  for (let index = 0; index < rows; index += 1) {
    const label = startLabel + index;
    const value = unresolvedLabels.has(label) ? "unreadable article" : uspsValue(label);
    lines.push(missingRowLabels.has(label) ? value : `${label}  ${value}`);
  }
  return lines.join("\n");
}

function buildColumnTextWithOverrides(rows: number, startLabel: number, overrides: Map<number, string>) {
  const lines: string[] = [];
  for (let index = 0; index < rows; index += 1) {
    const label = startLabel + index;
    lines.push(`${label}  ${overrides.get(label) ?? uspsValue(label)}`);
  }
  return lines.join("\n");
}

function recoveredDiagnostic(rowNumber: number, column: "left" | "right", value: string) {
  return {
    rowNumber,
    column,
    attempted: true,
    variants: ["original", "grayscale", "contrast"],
    result: "RECOVERED" as const,
    consensusNormalized: value,
    consensusCount: 2,
    confidence: null
  };
}

function buildReceipt(rows: number, offset = 0) {
  return `${buildReceiptBody(rows, offset)}
PS Form 3665`;
}

function buildReceiptBody(rows: number, offset = 0) {
  const leftRows = Math.min(rows, 25);
  const rightRows = Math.max(rows - 25, 0);
  const lines = ["Firm Delivery Receipt", "barcode 9405503699300000000000", "Article Number              Article Number"];

  for (let left = 1; left <= leftRows; left += 1) {
    const right = 25 + left;
    const leftLabel = offset + left;
    const rightLabel = offset + right;
    const leftValue = uspsValue(leftLabel);
    const rightPart = left <= rightRows ? `${rightLabel}  ${uspsValue(rightLabel)}` : "";
    lines.push(`${leftLabel}  ${leftValue}       ${rightPart}`.trimEnd());
  }
  return lines.join("\n");
}

function uspsValue(index: number) {
  return `940011189922385692${String(8400 + index).padStart(4, "0")}`;
}

function ocrLine(text: string, y: number, confidence = 92) {
  return {
    text,
    confidence,
    bbox: { x0: 10, y0: y, x1: 300, y1: y + 18 },
    words: [{ text, confidence, bbox: { x0: 10, y0: y, x1: 300, y1: y + 18 } }]
  };
}
