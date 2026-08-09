import type { ManifestStatus, PhysicalScan, ReceivingSession } from "@/types/database";
import { trackingEquivalenceKey } from "@/lib/tracking/usps-equivalence";

export function hasConfirmedManifest(session: Pick<ReceivingSession, "manifest_status"> | null) {
  return session?.manifest_status === "CONFIRMED" || session?.manifest_status === "CONFIRMED_WITH_WARNINGS";
}

export function manifestStatusLabel(status: ManifestStatus) {
  const labels: Record<ManifestStatus, string> = {
    NOT_UPLOADED: "Manifest Pending",
    IN_REVIEW: "Manifest In Review",
    CONFIRMED: "Reconciled",
    CONFIRMED_WITH_WARNINGS: "Reconciled With Warnings",
    COMPLETED_WITHOUT_MANIFEST: "Completed Without Manifest"
  };
  return labels[status];
}

export function calculatePreManifestScanCounts(scans: Pick<PhysicalScan, "tracking_number_normalized" | "match_status">[]) {
  const unique = new Set(
    scans
      .filter((scan) => scan.match_status !== "DUPLICATE" && scan.match_status !== "INVALID")
      .map((scan) => trackingEquivalenceKey(scan.tracking_number_normalized))
  );
  return {
    scannedUniqueCount: unique.size,
    duplicateScanCount: scans.filter((scan) => scan.match_status === "DUPLICATE").length,
    totalScanCount: scans.length
  };
}
