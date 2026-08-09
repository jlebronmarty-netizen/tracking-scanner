import type { TrackingCandidate, ExtractionResult } from "./extract";
import { trackingEquivalenceKey } from "./usps-equivalence";

export type ManifestPage = {
  id: string;
  name: string;
  sourceType: "PHOTO" | "IMAGE" | "PDF" | "TEXT_PASTE";
  result: ExtractionResult;
};

export type ManifestAggregate = {
  pagesProcessed: number;
  detectedCount: number;
  uniqueCount: number;
  duplicateCount: number;
  needsReviewCount: number;
  verifiedCount: number;
  manualCorrectionCount: number;
  candidates: TrackingCandidate[];
  duplicateValues: Set<string>;
};

export function aggregateManifestPages(pages: ManifestPage[]): ManifestAggregate {
  const counts = new Map<string, number>();
  const allCandidates = pages.flatMap((page) => page.result.candidates);

  for (const candidate of allCandidates) {
    const key = trackingEquivalenceKey(candidate.normalized);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const duplicateValues = new Set([...counts.entries()].filter(([, count]) => count > 1).map(([value]) => value));
  const candidates = allCandidates.map((candidate) => ({
    ...candidate,
    warnings: duplicateValues.has(trackingEquivalenceKey(candidate.normalized)) && !candidate.warnings.includes("DUPLICATE")
      ? [...candidate.warnings, "DUPLICATE" as const]
      : candidate.warnings
  }));

  return {
    pagesProcessed: pages.length,
    detectedCount: allCandidates.length,
    uniqueCount: counts.size,
    duplicateCount: [...counts.values()].filter((count) => count > 1).reduce((total, count) => total + count - 1, 0),
    needsReviewCount: candidates.filter((candidate) => candidate.warnings.length > 0).length +
      pages.reduce((total, page) => total + (page.result.diagnostics?.usps?.needsReviewCount ?? 0), 0),
    verifiedCount: pages.reduce((total, page) => total + (page.result.diagnostics?.usps?.verifiedCount ?? page.result.candidates.filter((candidate) => candidate.verificationStatus === "VERIFIED" || candidate.verificationStatus === "RECOVERED").length), 0),
    manualCorrectionCount: pages.reduce((total, page) => total + (page.result.diagnostics?.usps?.manualCorrectionCount ?? page.result.candidates.filter((candidate) => candidate.verificationStatus === "MANUALLY_CONFIRMED").length), 0),
    candidates,
    duplicateValues
  };
}
