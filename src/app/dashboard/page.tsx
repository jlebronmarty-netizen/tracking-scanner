"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ClipboardList, History, Plus, Search } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createReceivingSession, listSessions } from "@/lib/supabase/data";
import type { ReceivingSession } from "@/types/database";
import { registerServiceWorker } from "@/lib/pwa";

export default function DashboardPage() {
  const router = useRouter();
  const [sessions, setSessions] = useState<ReceivingSession[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    registerServiceWorker();
    const supabase = createSupabaseBrowserClient();
    listSessions(supabase).then(setSessions).catch((caught) => setError(caught.message));
  }, []);

  async function newReceiving() {
    setCreating(true);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const session = await createReceivingSession(supabase);
      router.push(`/receiving/${session.id}/import`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create session.");
      setCreating(false);
    }
  }

  const active = sessions.find((session) => session.status === "READY" || session.status === "SCANNING" || session.status === "DRAFT");

  return (
    <AppShell title="Dashboard">
      <div className="space-y-5">
        <button
          type="button"
          onClick={newReceiving}
          disabled={creating}
          className="touch-target flex w-full items-center justify-center gap-2 rounded bg-brand px-5 py-4 text-lg font-bold text-white"
        >
          <Plus size={24} />
          {creating ? "Creating..." : "New Receiving"}
        </button>
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        <div className="grid gap-3 sm:grid-cols-3">
          {active ? (
            <Link href={`/receiving/${active.id}/${active.status === "DRAFT" ? "import" : "scan"}`} className="rounded border border-line bg-white p-4">
              <ClipboardList className="mb-2 text-brand" />
              <p className="font-bold">Continue active</p>
              <p className="text-sm text-zinc-600">{active.session_number}</p>
            </Link>
          ) : null}
          <Link href="/history" className="rounded border border-line bg-white p-4">
            <History className="mb-2 text-brand" />
            <p className="font-bold">Receiving History</p>
            <p className="text-sm text-zinc-600">Review completed sessions</p>
          </Link>
          <Link href="/tracking-search" className="rounded border border-line bg-white p-4">
            <Search className="mb-2 text-brand" />
            <p className="font-bold">Search Tracking</p>
            <p className="text-sm text-zinc-600">Find a tracking number</p>
          </Link>
        </div>
        <section>
          <h2 className="mb-3 text-lg font-bold">Recent activity</h2>
          <div className="space-y-2">
            {sessions.slice(0, 5).map((session) => (
              <Link key={session.id} href={`/history/${session.id}`} className="block rounded border border-line bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-bold">{session.session_number}</p>
                  <p className="text-xs font-semibold text-zinc-600">{session.status}</p>
                </div>
                <p className="mt-1 text-sm text-zinc-600">
                  {session.matched_count}/{session.expected_count} matched · {session.missing_count} missing · {session.unexpected_count} unexpected
                </p>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
