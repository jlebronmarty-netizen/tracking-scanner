import type { PhysicalScan } from "@/types/database";

export function getRawScannerValue(scan: Pick<PhysicalScan, "raw_scanner_value" | "tracking_number_raw">) {
  return scan.raw_scanner_value?.trim() || scan.tracking_number_raw;
}

export function getSanitizedScannerValue(scan: Pick<PhysicalScan, "sanitized_scanner_value" | "tracking_number_normalized">) {
  return scan.sanitized_scanner_value?.trim() || scan.tracking_number_normalized;
}
