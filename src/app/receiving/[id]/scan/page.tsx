"use client";

import { FormEvent, KeyboardEvent, PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Flag, Keyboard, RadioTower, ScanLine, Send, XCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { CameraScanner } from "@/components/CameraScanner";
import { StatusPill } from "@/components/StatusPill";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getSession, listConfirmedExpected, listScans, processScan } from "@/lib/supabase/data";
import { playScanFeedback } from "@/lib/feedback";
import { normalizeTrackingNumber } from "@/lib/tracking/normalize";
import { calculateReconciliation } from "@/lib/tracking/matching";
import { queuePendingScan, readPendingScans, removePendingScan } from "@/lib/offline/scan-queue";
import { readSettings } from "@/lib/settings";
import type { ExpectedTracking, MatchStatus, PhysicalScan, ReceivingSession, ScanMethod } from "@/types/database";

type LastResult = { status: MatchStatus; value: string };

export default function ScanPage() {
  const params = useParams<{ id: string }>();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [session, setSession] = useState<ReceivingSession | null>(null);
  const [expected, setExpected] = useState<ExpectedTracking[]>([]);
  const [scans, setScans] = useState<PhysicalScan[]>([]);
  const [scanValue, setScanValue] = useState("");
  const [lastResult, setLastResult] = useState<LastResult | null>(null);
  const [scanMethod, setScanMethod] = useState<ScanMethod>("BLUETOOTH_SCANNER");
  const [cameraActive, setCameraActive] = useState(false);
  const [error, setError] = useState("");
  const [pendingCount, setPendingCount] = useState(0);
  const lastSubmitRef = useRef<{ normalized: string; submittedAt: number }>({ normalized: "", submittedAt: 0 });
  const settings = useMemo(() => (typeof window === "undefined" ? null : readSettings()), []);

  const refresh = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    const [loadedSession, loadedExpected, loadedScans] = await Promise.all([
      getSession(supabase, params.id),
      listConfirmedExpected(supabase, params.id),
      listScans(supabase, params.id)
    ]);
    setSession(loadedSession);
    setExpected(loadedExpected);
    setScans(loadedScans);
    setPendingCount(readPendingScans().filter((scan) => scan.sessionId === params.id).length);
  }, [params.id]);

  useEffect(() => {
    refresh().catch((caught) => setError(caught.message));
    inputRef.current?.focus();
  }, [refresh]);

  const totals = calculateReconciliation(
    expected.map((item) => ({ id: item.id, tracking_number_normalized: item.tracking_number_normalized })),
    scans
  );

  async function submitScan(raw: string, method: ScanMethod, barcodeFormat: string | null = null) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setError("");
    const normalized = normalizeTrackingNumber(trimmed).normalized;
    const now = Date.now();
    if (normalized && normalized === lastSubmitRef.current.normalized && now - lastSubmitRef.current.submittedAt < 700) {
      setScanValue("");
      window.setTimeout(() => inputRef.current?.focus(), 20);
      return;
    }
    lastSubmitRef.current = { normalized, submittedAt: now };
    try {
      const supabase = createSupabaseBrowserClient();
      const scan = await processScan(supabase, params.id, trimmed, method, barcodeFormat);
      setScans((current) => [scan, ...current]);
      setLastResult({ status: scan.match_status, value: scan.tracking_number_normalized });
      if (settings) playScanFeedback(scan.match_status, settings);
      await refresh();
    } catch (caught) {
      queuePendingScan({ sessionId: params.id, raw: trimmed, normalized, scanMethod: method, barcodeFormat });
      setPendingCount((count) => count + 1);
      setLastResult({ status: "INVALID", value: normalized || trimmed });
      setError(caught instanceof Error ? `Network or Supabase issue. Scan queued locally. ${caught.message}` : "Scan queued locally.");
    } finally {
      setScanValue("");
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }

  async function submitQueued() {
    const pending = readPendingScans().filter((scan) => scan.sessionId === params.id);
    for (const scan of pending) {
      const supabase = createSupabaseBrowserClient();
      await processScan(supabase, params.id, scan.raw, scan.scanMethod, scan.barcodeFormat);
      removePendingScan(scan.id);
    }
    await refresh();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scanMethod === "MANUAL") {
      submitScan(scanValue, "MANUAL").catch((caught) => setError(caught.message));
    }
  }

  function handleScannerKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const method = scanMethod === "MANUAL" ? "MANUAL" : "BLUETOOTH_SCANNER";
    submitScan(scanValue, method).catch((caught) => setError(caught.message));
  }

  function recoverScannerFocus(event: PointerEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("button,a,input,textarea,select,summary,label,video")) return;
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }

  const missing = expected.filter(
    (item) => !scans.some((scan) => scan.expected_tracking_id === item.id && scan.match_status === "MATCHED")
  );

  return (
    <AppShell title="Scanning">
      <div className="space-y-4" onPointerDown={recoverScannerFocus}>
        <section className="rounded border border-line bg-white p-4">
          <p className="text-sm font-semibold uppercase text-zinc-600">{session?.session_number ?? "Receiving session"}</p>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <Metric label="Expected" value={totals.expectedCount} />
            <Metric label="Scanned Unique" value={totals.matchedUniqueCount} />
            <Metric label="Remaining" value={totals.remainingCount} />
          </div>
          <div className="mt-3 h-3 overflow-hidden rounded bg-zinc-200">
            <div className="h-full bg-brand" style={{ width: `${totals.progressPercent}%` }} />
          </div>
          <div className="mt-3 flex items-center justify-center gap-2 rounded border border-green-200 bg-green-50 px-3 py-2 text-sm font-black text-success">
            <ScanLine size={18} />
            SCANNER READY
          </div>
        </section>
        {lastResult ? <ResultBanner result={lastResult} /> : null}
        <form onSubmit={handleSubmit} className="rounded border border-line bg-white p-4">
          <label className="text-sm font-bold">
            Bluetooth scanner / manual input
            <input
              ref={inputRef}
              className="mt-2 h-14 w-full rounded border border-line px-3 font-mono text-lg"
              value={scanValue}
              onChange={(event) => setScanValue(event.target.value)}
              onKeyDown={handleScannerKeyDown}
              placeholder="Scan or type tracking number"
              autoComplete="off"
              inputMode={scanMethod === "MANUAL" ? "text" : "none"}
            />
          </label>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <MethodButton active={scanMethod === "BLUETOOTH_SCANNER"} onClick={() => setScanMethod("BLUETOOTH_SCANNER")} icon={<RadioTower />} label="HID" />
            <MethodButton active={scanMethod === "CAMERA"} onClick={() => setScanMethod("CAMERA")} icon={<CameraIcon />} label="Camera" />
            <MethodButton active={scanMethod === "MANUAL"} onClick={() => setScanMethod("MANUAL")} icon={<Keyboard />} label="Manual" />
          </div>
          {scanMethod === "MANUAL" ? (
            <button className="touch-target mt-3 flex w-full items-center justify-center gap-2 rounded bg-brand px-4 font-bold text-white">
              <Send size={20} />
              Submit Manual Entry
            </button>
          ) : (
            <p className="mt-3 rounded bg-surface p-3 text-center text-sm font-semibold text-zinc-700">
              Scan a barcode with Enter/Return suffix. No submit tap required.
            </p>
          )}
        </form>
        <button
          className="touch-target w-full rounded border border-line bg-white px-4 font-bold"
          onClick={() => setCameraActive((active) => !active)}
        >
          {cameraActive ? "Pause Camera" : "Use Camera Scanner"}
        </button>
        <CameraScanner active={cameraActive} onDetected={(value, format) => submitScan(value, "CAMERA", format).catch((caught) => setError(caught.message))} />
        {pendingCount ? (
          <button className="touch-target w-full rounded border border-amber-300 bg-amber-50 px-4 font-bold text-warning" onClick={submitQueued}>
            Sync {pendingCount} queued scan{pendingCount === 1 ? "" : "s"}
          </button>
        ) : null}
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        <section className="rounded border border-line bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-bold">Live reconciliation</h2>
          </div>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <Metric label="Unexpected" value={totals.unexpectedUniqueCount} />
            <Metric label="Duplicates" value={totals.duplicateScanCount} />
          </div>
          <details className="mt-4">
            <summary className="cursor-pointer font-bold">Remaining ({missing.length})</summary>
            <div className="mt-2 max-h-56 space-y-2 overflow-auto">
              {missing.map((item) => <p key={item.id} className="break-all rounded bg-surface p-2 font-mono text-sm">{item.tracking_number_normalized}</p>)}
            </div>
          </details>
          <details className="mt-4">
            <summary className="cursor-pointer font-bold">Recent scans</summary>
            <div className="mt-2 space-y-2">
              {scans.slice(0, 20).map((scan) => (
                <div key={scan.id} className="flex items-center justify-between gap-2 rounded bg-surface p-2">
                  <span className="min-w-0 break-all font-mono text-sm">{scan.tracking_number_normalized}</span>
                  <StatusPill status={scan.match_status} />
                </div>
              ))}
            </div>
          </details>
          <Link
            className="touch-target mt-5 flex w-full items-center justify-center gap-2 rounded bg-ink px-4 py-4 text-base font-black tracking-wide text-white shadow-soft"
            href={`/receiving/${params.id}/summary`}
          >
            <Flag size={22} />
            FINISH RECEIVING
          </Link>
        </section>
      </div>
    </AppShell>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-surface p-3">
      <p className="text-xs font-bold uppercase text-zinc-600">{label}</p>
      <p className="text-2xl font-black">{value}</p>
    </div>
  );
}

function ResultBanner({ result }: { result: LastResult }) {
  const config = {
    MATCHED: { icon: <CheckCircle2 size={42} />, title: "MATCH", classes: "border-green-200 bg-green-50 text-success" },
    UNEXPECTED: { icon: <XCircle size={42} />, title: "NOT IN LIST", classes: "border-red-200 bg-red-50 text-danger" },
    DUPLICATE: { icon: <AlertTriangle size={42} />, title: "ALREADY SCANNED", classes: "border-amber-200 bg-amber-50 text-warning" },
    INVALID: { icon: <XCircle size={42} />, title: "INVALID", classes: "border-zinc-300 bg-zinc-50 text-zinc-700" }
  } satisfies Record<MatchStatus, { icon: ReactNode; title: string; classes: string }>;
  const selected = config[result.status];
  return (
    <section className={`rounded border p-4 ${selected.classes}`}>
      <div className="flex items-center gap-3">
        {selected.icon}
        <div className="min-w-0">
          <p className="text-2xl font-black">{selected.title}</p>
          <p className="break-all font-mono text-sm">{result.value}</p>
        </div>
      </div>
    </section>
  );
}

function MethodButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`touch-target flex items-center justify-center gap-1 rounded border px-2 text-sm font-bold ${active ? "border-brand bg-teal-50 text-brand" : "border-line bg-white"}`}
    >
      {icon}
      {label}
    </button>
  );
}

function CameraIcon() {
  return <span aria-hidden="true">▣</span>;
}
