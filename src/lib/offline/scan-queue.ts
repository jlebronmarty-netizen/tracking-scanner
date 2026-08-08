import type { ScanMethod } from "@/types/database";

export type PendingScan = {
  id: string;
  sessionId: string;
  raw: string;
  normalized: string;
  scanMethod: ScanMethod;
  barcodeFormat: string | null;
  queuedAt: string;
};

const queueKey = "tracking-scanner.pending-scans";

export function readPendingScans(): PendingScan[] {
  if (typeof window === "undefined") return [];
  const value = window.localStorage.getItem(queueKey);
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(isPendingScan) : [];
  } catch {
    return [];
  }
}

export function queuePendingScan(scan: Omit<PendingScan, "id" | "queuedAt">): PendingScan {
  const queued: PendingScan = {
    ...scan,
    id: crypto.randomUUID(),
    queuedAt: new Date().toISOString()
  };
  writePendingScans([...readPendingScans(), queued]);
  return queued;
}

export function removePendingScan(id: string) {
  writePendingScans(readPendingScans().filter((scan) => scan.id !== id));
}

function writePendingScans(scans: PendingScan[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(queueKey, JSON.stringify(scans));
}

function isPendingScan(value: unknown): value is PendingScan {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.sessionId === "string" &&
    typeof candidate.raw === "string" &&
    typeof candidate.normalized === "string" &&
    typeof candidate.scanMethod === "string" &&
    typeof candidate.queuedAt === "string"
  );
}
