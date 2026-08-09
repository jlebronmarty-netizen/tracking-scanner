"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { SessionModeBadge } from "@/components/SessionModeBadge";
import { hasConfirmedManifest, manifestStatusLabel } from "@/lib/receiving/manifest-state";
import { filterSessionsByModeAndQuery, type SessionModeFilter } from "@/lib/receiving/session-controls";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { deleteAllTestReceivingSessions, listSessions } from "@/lib/supabase/data";
import type { ReceivingSession } from "@/types/database";

export default function HistoryPage() {
  const [sessions, setSessions] = useState<ReceivingSession[]>([]);
  const [query, setQuery] = useState("");
  const [modeFilter, setModeFilter] = useState<SessionModeFilter>("ALL");
  const [deleteAllConfirmation, setDeleteAllConfirmation] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSessions = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    setSessions(await listSessions(supabase));
  }, []);

  useEffect(() => {
    loadSessions().catch((caught) => setError(caught.message));
  }, [loadSessions]);

  async function deleteAllTestSessions() {
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const deletedCount = await deleteAllTestReceivingSessions(supabase, deleteAllConfirmation);
      setDeleteAllConfirmation("");
      setNotice(`Deleted ${deletedCount} test receiving${deletedCount === 1 ? "" : "s"}.`);
      await loadSessions();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete test receivings.");
    }
  }

  const filtered = useMemo(() => {
    return filterSessionsByModeAndQuery(sessions, modeFilter, query);
  }, [sessions, query, modeFilter]);

  return (
    <AppShell title="History">
      <div className="space-y-4">
        <input
          className="h-12 w-full rounded border border-line bg-white px-3"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search sessions"
          aria-label="Search sessions"
        />
        <div className="grid grid-cols-3 gap-2">
          {(["ALL", "PRODUCTION", "TEST"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setModeFilter(mode)}
              className={`touch-target rounded border px-3 text-sm font-bold ${modeFilter === mode ? "border-brand bg-teal-50 text-brand" : "border-line bg-white"}`}
            >
              {mode === "ALL" ? "All" : mode === "PRODUCTION" ? "Production" : "Test"}
            </button>
          ))}
        </div>
        <section className="rounded border border-amber-300 bg-amber-50 p-4">
          <p className="font-black text-amber-950">DELETE ALL TEST RECEIVINGS</p>
          <p className="mt-1 text-sm text-amber-900">Deletes only your sessions marked TEST. Production receiving history is not eligible.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
            <input
              className="h-12 rounded border border-amber-300 bg-white px-3 font-mono"
              value={deleteAllConfirmation}
              onChange={(event) => setDeleteAllConfirmation(event.target.value)}
              placeholder="Type DELETE TEST"
              aria-label="Confirm delete all test receivings"
            />
            <button
              type="button"
              disabled={deleteAllConfirmation !== "DELETE TEST"}
              onClick={deleteAllTestSessions}
              className="touch-target rounded bg-danger px-4 font-black text-white disabled:cursor-not-allowed disabled:bg-zinc-300"
            >
              DELETE ALL TEST DATA
            </button>
          </div>
        </section>
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        {notice ? <p className="rounded border border-green-200 bg-green-50 p-3 text-sm text-success">{notice}</p> : null}
        <div className="space-y-2">
          {filtered.map((session) => (
            <article key={session.id} className="rounded border border-line bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Link href={`/history/${session.id}`} className="font-bold">{session.session_number}</Link>
                  <p className="text-sm text-zinc-600">{new Date(session.created_at).toLocaleString()}</p>
                  <p className="mt-1 text-sm font-bold text-zinc-700">{manifestStatusLabel(session.manifest_status)}</p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <SessionModeBadge mode={session.session_mode} />
                  <p className="text-xs font-bold text-zinc-600">{session.status}</p>
                </div>
              </div>
              <p className="mt-2 text-sm text-zinc-700">
                {hasConfirmedManifest(session)
                  ? `Expected ${session.expected_count} · Matched ${session.matched_count} · Missing ${session.missing_count} · Unexpected ${session.unexpected_count}`
                  : `${session.matched_count} scanned · Manifest pending · Duplicates ${session.duplicate_count}`}
              </p>
              {session.status !== "COMPLETED" ? (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <Link className="touch-target flex items-center justify-center rounded bg-brand px-3 font-bold text-white" href={`/receiving/${session.id}/scan`}>
                    Continue Scanning
                  </Link>
                  <Link className="touch-target flex items-center justify-center rounded border border-line px-3 font-bold" href={`/receiving/${session.id}/import`}>
                    Add Manifest
                  </Link>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
