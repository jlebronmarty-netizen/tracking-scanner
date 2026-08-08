import { describe, expect, it } from "vitest";
import { aggregateManifestPages } from "./manifest";
import { extractTrackingCandidatesFromText } from "./extract";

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
});
