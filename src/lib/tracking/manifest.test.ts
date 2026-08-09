import { describe, expect, it } from "vitest";
import { aggregateManifestPages } from "./manifest";
import { extractTrackingCandidatesFromText, extractUspsFirmDeliveryReceiptCandidates } from "./extract";

describe("multi-page manifest aggregation", () => {
  it("aggregates pages and detects duplicates across pages", () => {
    const pages = [
      {
        id: "one",
        name: "Page 1",
        sourceType: "TEXT_PASTE" as const,
        result: extractTrackingCandidatesFromText("1Z999AA10123456784\n9400111899223856928499")
      },
      {
        id: "two",
        name: "Page 2",
        sourceType: "TEXT_PASTE" as const,
        result: extractTrackingCandidatesFromText("9400111899223856928499\nJD014600003828491234")
      }
    ];

    const aggregate = aggregateManifestPages(pages);
    expect(aggregate.pagesProcessed).toBe(2);
    expect(aggregate.detectedCount).toBe(4);
    expect(aggregate.uniqueCount).toBe(3);
    expect(aggregate.duplicateCount).toBe(1);
    expect(aggregate.duplicateValues.has("9400111899223856928499")).toBe(true);
  });

  it("detects canonical USPS duplicates across manifest pages", () => {
    const pages = [
      {
        id: "one",
        name: "Page 1",
        sourceType: "TEXT_PASTE" as const,
        result: extractTrackingCandidatesFromText("420007299261290367783449805649")
      },
      {
        id: "two",
        name: "Page 2",
        sourceType: "TEXT_PASTE" as const,
        result: extractTrackingCandidatesFromText("9261290367783449805649")
      }
    ];

    const aggregate = aggregateManifestPages(pages);
    expect(aggregate.detectedCount).toBe(2);
    expect(aggregate.uniqueCount).toBe(1);
    expect(aggregate.duplicateCount).toBe(1);
    expect(aggregate.duplicateValues.has("9261290367783449805649")).toBe(true);
    expect(aggregate.candidates.map((candidate) => candidate.rawText)).toEqual([
      "420007299261290367783449805649",
      "9261290367783449805649"
    ]);
    expect(aggregate.candidates.every((candidate) => candidate.warnings.includes("DUPLICATE"))).toBe(true);
  });

  it("uses clean verified USPS values for duplicate detection", () => {
    const clean = "420007299205590368251108518703";
    const pages = [
      {
        id: "one",
        name: "Page 1",
        sourceType: "IMAGE" as const,
        result: extractUspsFirmDeliveryReceiptCandidates({
          text: knownUspsHeader(),
          uspsRegions: {
            leftText: `1  ${clean} Â«~~`,
            rightText: ""
          }
        })
      },
      {
        id: "two",
        name: "Page 2",
        sourceType: "IMAGE" as const,
        result: extractUspsFirmDeliveryReceiptCandidates({
          text: knownUspsHeader(),
          uspsRegions: {
            leftText: `1  ${clean}`,
            rightText: ""
          }
        })
      }
    ];

    const aggregate = aggregateManifestPages(pages);
    expect(aggregate.detectedCount).toBe(2);
    expect(aggregate.uniqueCount).toBe(1);
    expect(aggregate.duplicateCount).toBe(1);
    expect(aggregate.candidates.map((candidate) => candidate.rawText)).toEqual([clean, clean]);
  });

  it("aggregates a clean 82-row USPS import as 82 unique verified rows", () => {
    const pages = [
      {
        id: "one",
        name: "Page 1",
        sourceType: "IMAGE" as const,
        result: extractUspsFirmDeliveryReceiptCandidates(buildUspsRegionInput(50, 0))
      },
      {
        id: "two",
        name: "Page 2",
        sourceType: "IMAGE" as const,
        result: extractUspsFirmDeliveryReceiptCandidates(buildUspsRegionInput(32, 50))
      }
    ];

    const aggregate = aggregateManifestPages(pages);
    expect(aggregate.detectedCount).toBe(82);
    expect(aggregate.verifiedCount).toBe(82);
    expect(aggregate.needsReviewCount).toBe(0);
    expect(aggregate.uniqueCount).toBe(82);
    expect(aggregate.duplicateCount).toBe(0);
    expect(aggregate.candidates.every((candidate) => /^\d+$/.test(candidate.rawText))).toBe(true);
  });
});

function knownUspsHeader() {
  return "Firm Delivery Receipt\nArticle Number              Article Number";
}

function buildUspsRegionInput(rows: number, offset: number) {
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

function buildColumnText(rows: number, startLabel: number) {
  return Array.from({ length: rows }, (_, index) => {
    const label = startLabel + index;
    return `${label}  ${uspsValue(label)}`;
  }).join("\n");
}

function uspsValue(index: number) {
  return `940011189922385692${String(8400 + index).padStart(4, "0")}`;
}
