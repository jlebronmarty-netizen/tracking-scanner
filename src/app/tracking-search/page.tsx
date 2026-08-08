"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { searchTracking } from "@/lib/supabase/data";
import { normalizeTrackingNumber } from "@/lib/tracking/normalize";
type SearchRow = {
  session_id: string;
  session_number: string;
  session_status: string;
  expected: boolean;
  physically_scanned: boolean;
  match_status: string | null;
  scanned_at: string | null;
};

export default function TrackingSearchPage() {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<SearchRow[]>([]);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      setRows((await searchTracking(supabase, query)) as SearchRow[]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Search failed.");
    }
  }

  const normalized = normalizeTrackingNumber(query).normalized;

  return (
    <AppShell title="Tracking Search">
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-sm font-bold">
          Tracking number
          <div className="mt-2 flex gap-2">
            <input className="h-12 min-w-0 flex-1 rounded border border-line bg-white px-3 font-mono" value={query} onChange={(event) => setQuery(event.target.value)} />
            <button className="grid h-12 w-12 place-items-center rounded bg-brand text-white" aria-label="Search">
              <Search />
            </button>
          </div>
        </label>
        {normalized ? <p className="text-sm text-zinc-600">Normalized: <span className="font-mono">{normalized}</span></p> : null}
      </form>
      {error ? <p className="mt-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
      <section className="mt-5 space-y-2">
        {rows.map((row) => (
          <Link key={`${row.session_id}-${row.scanned_at ?? "expected"}`} href={`/history/${row.session_id}`} className="block rounded border border-line bg-white p-4">
            <p className="break-all font-mono font-bold">{normalized}</p>
            <p className="mt-2 text-sm text-zinc-700">
              {row.session_number} · Expected: {row.expected ? "YES" : "NO"} · Physically scanned: {row.physically_scanned ? "YES" : "NO"} · Status: {row.match_status ?? row.session_status}
            </p>
            {row.scanned_at ? <p className="mt-1 text-xs text-zinc-600">Scanned {new Date(row.scanned_at).toLocaleString()}</p> : null}
          </Link>
        ))}
        {rows.length === 0 && normalized ? <p className="rounded border border-line bg-white p-4 text-sm text-zinc-600">No matching sessions yet.</p> : null}
      </section>
    </AppShell>
  );
}
