import { describe, expect, it } from "vitest";
import { calculatePreManifestScanCounts, hasConfirmedManifest, manifestStatusLabel } from "./manifest-state";

describe("manifest state helpers", () => {
  it("identifies confirmed manifest states", () => {
    expect(hasConfirmedManifest({ manifest_status: "CONFIRMED" })).toBe(true);
    expect(hasConfirmedManifest({ manifest_status: "CONFIRMED_WITH_WARNINGS" })).toBe(true);
    expect(hasConfirmedManifest({ manifest_status: "NOT_UPLOADED" })).toBe(false);
    expect(hasConfirmedManifest({ manifest_status: "COMPLETED_WITHOUT_MANIFEST" })).toBe(false);
  });

  it("labels completed without manifest distinctly", () => {
    expect(manifestStatusLabel("COMPLETED_WITHOUT_MANIFEST")).toBe("Completed Without Manifest");
    expect(manifestStatusLabel("NOT_UPLOADED")).toBe("Manifest Pending");
  });

  it("counts unique physical scans and duplicates before manifest", () => {
    expect(calculatePreManifestScanCounts([
      { tracking_number_normalized: "9261290367783449805649", match_status: "PENDING_MANIFEST" },
      { tracking_number_normalized: "420007299261290367783449805649", match_status: "DUPLICATE" },
      { tracking_number_normalized: "1Z999AA10123456784", match_status: "PENDING_MANIFEST" },
      { tracking_number_normalized: "BAD", match_status: "INVALID" }
    ])).toEqual({
      scannedUniqueCount: 2,
      duplicateScanCount: 1,
      totalScanCount: 4
    });
  });
});
