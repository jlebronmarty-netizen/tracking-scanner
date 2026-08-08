"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { listSessions } from "@/lib/supabase/data";
import type { ReceivingSession } from "@/types/database";

export default function HistoryPage() {
  const [sessions, setSessions] = useState<ReceivingSession[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    listSessions(supabase).then(setSessions).catch((caught) => setError(caught.message));
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toUpperCase();
    if (!needle) return sessions;
    return sessions.filter((session) => session.session_number.toUpperCase().includes(needle) || session.status.includes(needle));
  }, [sessions, query]);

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
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        <div className="space-y-2">
          {filtered.map((session) => (
            <Link key={session.id} href={`/history/${session.id}`} className="block rounded border border-line bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold">{session.session_number}</p>
                  <p className="text-sm text-zinc-600">{new Date(session.created_at).toLocaleString()}</p>
                </div>
                <p className="text-xs font-bold text-zinc-600">{session.status}</p>
              </div>
              <p className="mt-2 text-sm text-zinc-700">
                Expected {session.expected_count} · Matched {session.matched_count} · Missing {session.missing_count} · Unexpected {session.unexpected_count}
              </p>
            </Link>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
