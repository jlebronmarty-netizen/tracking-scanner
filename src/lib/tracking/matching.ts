import { isClearlyInvalidScan, normalizeTrackingNumber } from "./normalize";
import { areUspsTrackingEquivalent } from "./usps-equivalence";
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
