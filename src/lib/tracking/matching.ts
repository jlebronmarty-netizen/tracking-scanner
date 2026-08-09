import { isClearlyInvalidScan, normalizeTrackingNumber } from "./normalize";
import { areUspsTrackingEquivalent, getUspsTrackingEquivalence } from "./usps-equivalence";
import type { MatchStatus, ScanMethod } from "@/types/database";

export type ExpectedForMatch = {
  id: string;
  tracking_number_normalized: string;
};

export type ScanForMatch = {
  expected_tracking_id: string | null;
  tracking_number_normalized: string;
  match_status: MatchStatus;
};

export type LocalScanDecision = {
  raw: string;
  normalized: string;
  scanMethod: ScanMethod;
  matchStatus: MatchStatus;
  expectedTrackingId: string | null;
};

export type OcrMismatchSuggestion = {
  expectedTrackingId: string;
  expectedNormalized: string;
  scannedNormalized: string;
  differingDigits: number;
};

export function classifyPhysicalScan(
  raw: string,
  scanMethod: ScanMethod,
  expected: ExpectedForMatch[],
  existingScans: ScanForMatch[]
): LocalScanDecision {
  const normalized = normalizeTrackingNumber(raw).normalized;

  if (isClearlyInvalidScan(raw)) {
    return { raw, normalized, scanMethod, matchStatus: "INVALID", expectedTrackingId: null };
  }

  const expectedRow = expected.find((item) => item.tracking_number_normalized === normalized || areUspsTrackingEquivalent(item.tracking_number_normalized, normalized));
  if (!expectedRow) {
    return { raw, normalized, scanMethod, matchStatus: "UNEXPECTED", expectedTrackingId: null };
  }

  const alreadyMatched = existingScans.some(
    (scan) => scan.expected_tracking_id === expectedRow.id && scan.match_status === "MATCHED"
  );

  return {
    raw,
    normalized,
    scanMethod,
    matchStatus: alreadyMatched ? "DUPLICATE" : "MATCHED",
    expectedTrackingId: expectedRow.id
  };
}

export function calculateReconciliation(expected: ExpectedForMatch[], scans: ScanForMatch[]) {
  const matchedExpected = new Set(
    scans.filter((scan) => scan.match_status === "MATCHED" && scan.expected_tracking_id).map((scan) => scan.expected_tracking_id)
  );
  const unexpectedUnique = new Set(
    scans.filter((scan) => scan.match_status === "UNEXPECTED").map((scan) => scan.tracking_number_normalized)
  );
  const duplicateScanCount = scans.filter((scan) => scan.match_status === "DUPLICATE").length;

  return {
    expectedCount: expected.length,
    matchedUniqueCount: matchedExpected.size,
    remainingCount: Math.max(expected.length - matchedExpected.size, 0),
    unexpectedUniqueCount: unexpectedUnique.size,
    duplicateScanCount,
    progressPercent: expected.length === 0 ? 0 : Math.round((matchedExpected.size / expected.length) * 100)
  };
}

export function suggestOcrMismatchCorrection(
  scannedNormalized: string,
  expected: ExpectedForMatch[],
  existingScans: ScanForMatch[]
): OcrMismatchSuggestion | null {
  const scanned = getUspsTrackingEquivalence(scannedNormalized);
  if (!scanned) return null;
  const matchedIds = new Set(existingScans.filter((scan) => scan.match_status === "MATCHED" && scan.expected_tracking_id).map((scan) => scan.expected_tracking_id));
  const candidates = expected
    .filter((item) => !matchedIds.has(item.id))
    .map((item) => {
      const expectedEquivalence = getUspsTrackingEquivalence(item.tracking_number_normalized);
      if (!expectedEquivalence || expectedEquivalence.canonical.length !== scanned.canonical.length) return null;
      const differingDigits = hammingDistance(expectedEquivalence.canonical, scanned.canonical);
      return {
        expectedTrackingId: item.id,
        expectedNormalized: item.tracking_number_normalized,
        scannedNormalized,
        differingDigits
      };
    })
    .filter((item): item is OcrMismatchSuggestion => item !== null && item.differingDigits === 1);

  if (candidates.length !== 1) return null;
  return candidates[0];
}

function hammingDistance(a: string, b: string) {
  let distance = 0;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) distance += 1;
  }
  return distance;
}
