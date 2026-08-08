"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CheckCircle2, Copy, Flag } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { StatusPill } from "@/components/StatusPill";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { completeSession, getSession, listConfirmedExpected, listScans } from "@/lib/supabase/data";
import type { ExpectedTracking, PhysicalScan, ReceivingSession } from "@/types/database";

export default function SummaryPage() {
  const params = useParams<{ id: string }>();
  const [session, setSession] = useState<ReceivingSession | null>(null);
  const [expected, setExpected] = useState<ExpectedTracking[]>([]);
  const [scans, setScans] = useState<PhysicalScan[]>([]);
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

  async function finish() {
    const supabase = createSupabaseBrowserClient();
    const completed = await completeSession(supabase, params.id);
    setSession(completed);
    await load();
  }

  const sections = useMemo(() => buildReportSections(expected, scans), [expected, scans]);
  const duration = session ? formatDuration(session.started_at, session.completed_at) : "";

  return (
    <AppShell title="Reconciliation">
      <div className="space-y-4">
        <section className="rounded border border-line bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold uppercase text-zinc-600">Final report</p>
              <h1 className="text-2xl font-black">{session?.session_number ?? "Receiving"}</h1>
              <p className="text-sm text-zinc-600">{session?.status} {duration ? `· ${duration}` : ""}</p>
            </div>
            {session?.status === "COMPLETED" ? <CheckCircle2 className="text-success" size={34} /> : <Flag className="text-warning" size={34} />}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Metric label="Expected" value={session?.expected_count ?? expected.length} />
            <Metric label="Matched" value={session?.matched_count ?? sections.matched.length} />
            <Metric label="Missing" value={session?.missing_count ?? sections.missing.length} />
            <Metric label="Unexpected" value={session?.unexpected_count ?? sections.unexpected.length} />
            <Metric label="Duplicates" value={session?.duplicate_count ?? sections.duplicates.length} />
          </div>
          {session?.status !== "COMPLETED" ? (
            <button className="touch-target mt-4 w-full rounded bg-brand px-4 font-bold text-white" onClick={finish}>
              Finish Receiving
            </button>
          ) : null}
        </section>
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        <ReportSection title="Matched" rows={sections.matched} />
        <ReportSection title="Missing" rows={sections.missing} />
        <ReportSection title="Unexpected" rows={sections.unexpected} scans />
        <ReportSection title="Duplicates" rows={sections.duplicates} scans />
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
          const value = scans ? (row as PhysicalScan).tracking_number_normalized : (row as ExpectedTracking).tracking_number_normalized;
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
