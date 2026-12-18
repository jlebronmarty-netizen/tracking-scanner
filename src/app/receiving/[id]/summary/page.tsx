"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useRouter } from "next/navigation";
import { CheckCircle2, Copy, Flag, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SessionModeBadge } from "@/components/SessionModeBadge";
import { StatusPill } from "@/components/StatusPill";
import { calculatePreManifestScanCounts, hasConfirmedManifest, manifestStatusLabel } from "@/lib/receiving/manifest-state";
import { getDeleteConfirmationText } from "@/lib/receiving/session-controls";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { completeReceivingWithoutManifest, completeSession, deleteReceivingSession, getSession, listConfirmedExpected, listScans } from "@/lib/supabase/data";
import { getSanitizedScannerValue } from "@/lib/tracking/scan-display";
import type { ExpectedTracking, PhysicalScan, ReceivingSession } from "@/types/database";

export default function SummaryPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [session, setSession] = useState<ReceivingSession | null>(null);
  const [expected, setExpected] = useState<ExpectedTracking[]>([]);
  const [scans, setScans] = useState<PhysicalScan[]>([]);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [completeWithoutManifestConfirmation, setCompleteWithoutManifestConfirmation] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    const [loadedSession, loadedExpected, loadedScans] = await Promise.all([
      getSession(supabase, params.id),
      listConfirmedExpected(supabase, params.id),
      listScans(supabase, params.id)
    ]);
    setSession(loadedSession);
    setExpected(loadedExpected);
    setScans(loadedScans);
  }, [params.id]);

  useEffect(() => {
    load().catch((caught) => setError(caught.message));
  }, [load]);

  function exportInventoryCsv() {
    if (!session || session.session_mode !== "PRODUCTION" || session.status !== "COMPLETED" || !hasConfirmedManifest(session)) return;
    const ids = new Set(scans.filter(s => s.match_status === "MATCHED").map(s => s.expected_tracking_id));
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Puerto_Rico", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(session.completed_at ?? session.created_at));
    const part = (type: string) => today.find(p => p.type === type)?.value ?? "";
    const date = [part("year"), part("month"), part("day")].join("-");
    const escapeCsv = (value: string) => '"' + value.replace(/"/g, '""') + '"';
    const rows = expected.filter(p => ids.has(p.id)).map(p => [p.tracking_number_normalized, "", "", "", date, session.id].map(escapeCsv).join(","));
    const blob = new Blob([["tracking_number,name,pmb,package_type,receipt_date,receiving_session_id", ...rows].join("\r\n")], {type:"text/csv;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download="pmb-receiving-"+session.session_number+".csv";a.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  async function finish() {
    if (!session || !hasConfirmedManifest(session)) return;
    const supabase = createSupabaseBrowserClient();
    const completed = await completeSession(supabase, params.id);
    setSession(completed);
    await load();
  }

  async function completeWithoutManifest() {
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const completed = await completeReceivingWithoutManifest(supabase, params.id, completeWithoutManifestConfirmation);
      setSession(completed);
      setCompleteWithoutManifestConfirmation("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not complete without manifest.");
    }
  }

  async function deleteSession() {
    if (!session) return;
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      await deleteReceivingSession(supabase, session.id, deleteConfirmation);
      router.push("/history");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete receiving.");
    }
  }

  const sections = useMemo(() => buildReportSections(expected, scans), [expected, scans]);
  const duration = session ? formatDuration(session.started_at, session.completed_at) : "";
  const requiredDeleteConfirmation = session ? getDeleteConfirmationText(session) : "";
  const manifestConfirmed = hasConfirmedManifest(session);
  const preManifestCounts = calculatePreManifestScanCounts(scans);

  return (
    <AppShell title="Reconciliation">
      <div className="space-y-4">
        <section className="rounded border border-line bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold uppercase text-zinc-600">Final report</p>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-black">{session?.session_number ?? "Receiving"}</h1>
                {session ? <SessionModeBadge mode={session.session_mode} /> : null}
              </div>
              <p className="text-sm text-zinc-600">
                {session?.status} {session ? `· ${manifestStatusLabel(session.manifest_status)}` : ""} {duration ? `· ${duration}` : ""}
              </p>
            </div>
            {session?.status === "COMPLETED" ? <CheckCircle2 className="text-success" size={34} /> : <Flag className="text-warning" size={34} />}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {manifestConfirmed ? (
              <>
                <Metric label="Expected" value={session?.expected_count ?? expected.length} />
                <Metric label="Matched" value={session?.matched_count ?? sections.matched.length} />
                <Metric label="Missing" value={session?.missing_count ?? sections.missing.length} />
                <Metric label="Unexpected" value={session?.unexpected_count ?? sections.unexpected.length} />
              </>
            ) : (
              <>
                <Metric label="Scanned Unique" value={preManifestCounts.scannedUniqueCount} />
                <Metric label="Total Scans" value={preManifestCounts.totalScanCount} />
              </>
            )}
            <Metric label="Duplicates" value={session?.duplicate_count ?? sections.duplicates.length} />
          </div>
          {session?.status !== "COMPLETED" && manifestConfirmed ? (
            <button className="touch-target mt-4 w-full rounded bg-brand px-4 font-bold text-white" onClick={finish}>
              Finish Receiving
            </button>
          ) : null}
        </section>
        {session?.session_mode === "PRODUCTION" && session.status === "COMPLETED" && manifestConfirmed && sections.matched.length > 0 ? (
          <section className="rounded border border-line bg-white p-4">
            <h2 className="font-bold">Transfer matched packages to PMB inventory</h2>
            <p className="mt-1 text-sm text-zinc-600">Export only physically matched packages. Complete customer name, PMB and package type before importing. No inventory records are created by export.</p>
            <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={exportInventoryCsv} className="touch-target rounded bg-brand px-4 font-bold text-white">Download inventory CSV ({sections.matched.length})</button><Link className="touch-target flex items-center rounded border border-line px-3 font-bold" href="/inventory">Open inventory</Link></div>
          </section>
        ) : null}
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        {!manifestConfirmed && session?.status !== "COMPLETED" ? (
          <section className="rounded border border-amber-300 bg-amber-50 p-4 text-amber-950">
            <p className="font-black">MANIFEST NOT UPLOADED</p>
            <p className="mt-1 text-sm font-semibold">This receiving cannot produce Missing or Unexpected reconciliation without an expected manifest.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <Link className="touch-target flex items-center justify-center rounded bg-brand px-4 font-black text-white" href={`/receiving/${params.id}/import`}>
                ADD MANIFEST
              </Link>
              <div className="grid gap-2">
                <input
                  className="h-12 rounded border border-amber-300 bg-white px-3 font-mono"
                  value={completeWithoutManifestConfirmation}
                  onChange={(event) => setCompleteWithoutManifestConfirmation(event.target.value)}
                  placeholder="COMPLETE WITHOUT MANIFEST"
                  aria-label="Confirm complete without manifest"
                />
                <button
                  type="button"
                  disabled={completeWithoutManifestConfirmation !== "COMPLETE WITHOUT MANIFEST"}
                  onClick={completeWithoutManifest}
                  className="touch-target rounded bg-danger px-4 font-black text-white disabled:cursor-not-allowed disabled:bg-zinc-300"
                >
                  COMPLETE WITHOUT MANIFEST
                </button>
              </div>
            </div>
          </section>
        ) : null}
        {session?.manifest_status === "COMPLETED_WITHOUT_MANIFEST" ? (
          <section className="rounded border border-amber-300 bg-amber-50 p-4 text-amber-950">
            <p className="font-black">COMPLETED WITHOUT MANIFEST</p>
            <p className="mt-1 text-sm font-semibold">Physical scans are preserved. Missing and Unexpected reconciliation were not calculated because no manifest was uploaded.</p>
          </section>
        ) : null}
        {manifestConfirmed ? (
          <>
            <ReportSection title="Matched" rows={sections.matched} />
            <ReportSection title="Missing" rows={sections.missing} />
            <ReportSection title="Unexpected" rows={sections.unexpected} scans />
          </>
        ) : (
          <ReportSection title="Physical Scans" rows={scans.filter((scan) => scan.match_status !== "DUPLICATE")} scans />
        )}
        <ReportSection title="Duplicates" rows={sections.duplicates} scans />
        {session ? (
          <section className="rounded border border-red-200 bg-red-50 p-4">
            <div className="flex items-start gap-3">
              <Trash2 className="mt-1 shrink-0 text-danger" size={22} />
              <div className="min-w-0 flex-1">
                <p className="font-black text-danger">DELETE RECEIVING</p>
                <p className="mt-1 text-sm text-red-900">
                  Delete {session.session_number}? This permanently deletes the receiving session, expected manifest, physical scans, OCR corrections, manifest overrides, and related audit records for this receiving.
                </p>
                {session.session_mode === "PRODUCTION" ? (
                  <p className="mt-2 rounded border border-red-300 bg-white p-2 text-sm font-bold text-danger">
                    Production deletion removes audit history. Type {requiredDeleteConfirmation}.
                  </p>
                ) : (
                  <p className="mt-2 text-sm font-bold text-red-900">Type DELETE to confirm.</p>
                )}
                <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
                  <input
                    className="h-12 rounded border border-red-300 bg-white px-3 font-mono"
                    value={deleteConfirmation}
                    onChange={(event) => setDeleteConfirmation(event.target.value)}
                    placeholder={requiredDeleteConfirmation}
                    aria-label="Confirm delete receiving"
                  />
                  <button
                    type="button"
                    disabled={deleteConfirmation !== requiredDeleteConfirmation}
                    onClick={deleteSession}
                    className="touch-target rounded bg-danger px-4 font-black text-white disabled:cursor-not-allowed disabled:bg-zinc-300"
                  >
                    DELETE RECEIVING
                  </button>
                </div>
              </div>
            </div>
          </section>
        ) : null}
        <Link href="/history" className="touch-target flex items-center justify-center rounded border border-line bg-white px-4 font-bold">
          Receiving History
        </Link>
      </div>
    </AppShell>
  );
}

function buildReportSections(expected: ExpectedTracking[], scans: PhysicalScan[]) {
  const matchedIds = new Set(scans.filter((scan) => scan.match_status === "MATCHED").map((scan) => scan.expected_tracking_id));
  return {
    matched: expected.filter((item) => matchedIds.has(item.id)),
    missing: expected.filter((item) => !matchedIds.has(item.id)),
    unexpected: scans.filter((scan) => scan.match_status === "UNEXPECTED"),
    duplicates: scans.filter((scan) => scan.match_status === "DUPLICATE")
  };
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-surface p-3">
      <p className="text-xs font-bold uppercase text-zinc-600">{label}</p>
      <p className="text-2xl font-black">{value}</p>
    </div>
  );
}

function ReportSection({
  title,
  rows,
  scans = false
}: {
  title: string;
  rows: Array<ExpectedTracking | PhysicalScan>;
  scans?: boolean;
}) {
  return (
    <section className="rounded border border-line bg-white p-4">
      <h2 className="mb-3 text-lg font-bold">{title} ({rows.length})</h2>
      <div className="space-y-2">
        {rows.map((row) => {
          const value = scans ? getSanitizedScannerValue(row as PhysicalScan) : (row as ExpectedTracking).tracking_number_normalized;
          return (
            <div key={row.id} className="flex items-center justify-between gap-2 rounded bg-surface p-2">
              <span className="min-w-0 break-all font-mono text-sm">{value}</span>
              <button className="grid h-10 w-10 place-items-center rounded border border-line bg-white" onClick={() => navigator.clipboard.writeText(value)} aria-label="Copy tracking number">
                <Copy size={16} />
              </button>
              {"match_status" in row ? <StatusPill status={row.match_status} /> : null}
            </div>
          );
        })}
        {rows.length === 0 ? <p className="text-sm text-zinc-600">No records.</p> : null}
      </div>
    </section>
  );
}

function formatDuration(start: string, end: string | null) {
  if (!end) return "";
  const minutes = Math.max(Math.round((Date.parse(end) - Date.parse(start)) / 60000), 0);
  return `${minutes} min`;
}
