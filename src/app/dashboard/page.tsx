"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, ClipboardList, History, Package, Plus, Search } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SessionModeBadge } from "@/components/SessionModeBadge";
import { hasConfirmedManifest, manifestStatusLabel } from "@/lib/receiving/manifest-state";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createReceivingSession, listSessions } from "@/lib/supabase/data";
import type { ReceivingSession, ReceivingSessionMode } from "@/types/database";
import { registerServiceWorker } from "@/lib/pwa";

export default function DashboardPage() {
  const router = useRouter();
  const [sessions, setSessions] = useState<ReceivingSession[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState<ReceivingSessionMode | null>(null);

  useEffect(() => {
    registerServiceWorker();
    const supabase = createSupabaseBrowserClient();
    listSessions(supabase).then(setSessions).catch((caught) => setError(caught.message));
  }, []);

  async function newReceiving(sessionMode: ReceivingSessionMode, startPath: "import" | "scan") {
    setCreating(sessionMode);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const session = await createReceivingSession(supabase, sessionMode);
      router.push(`/receiving/${session.id}/${startPath}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create session.");
      setCreating(null);
    }
  }

  const active = sessions.find((session) => session.status === "READY" || session.status === "SCANNING" || session.status === "DRAFT");

  return (
    <AppShell title="Dashboard">
      <div className="space-y-5">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Package operations</h1>
        <Link href="/inventory" className="group flex min-w-0 items-center gap-4 rounded-2xl bg-gradient-to-br from-blue-700 to-blue-900 p-5 text-white shadow-sm hover:brightness-105 sm:p-6">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-white/15"><Package size={28}/></span>
          <div className="min-w-0 flex-1"><p className="text-xl font-extrabold">PMB Package Manager</p><p className="mt-1 text-sm">Inventory, CSV import and Scan &amp; Dispatch</p></div>
          <ArrowRight className="shrink-0" size={24}/>
        </Link>
        <h2 className="text-xl font-bold">Tracking Scanner · Receiving</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <NewReceivingPanel
            title="New Test Receiving"
            testMode
            disabled={creating !== null}
            creating={creating === "TEST"}
            primaryLabel="START SCANNING NOW"
            secondaryLabel="IMPORT MANIFEST FIRST"
            onPrimary={() => newReceiving("TEST", "scan")}
            onSecondary={() => newReceiving("TEST", "import")}
          />
          <NewReceivingPanel
            title="New Production Receiving"
            disabled={creating !== null}
            creating={creating === "PRODUCTION"}
            primaryLabel="START SCANNING NOW"
            secondaryLabel="IMPORT MANIFEST FIRST"
            onPrimary={() => newReceiving("PRODUCTION", "scan")}
            onSecondary={() => newReceiving("PRODUCTION", "import")}
          />
        </div>
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        <div className="grid gap-3 sm:grid-cols-3">
          {active ? (
            <div className="pmb-panel p-4">
              <ClipboardList className="mb-2 text-brand" />
              <p className="font-bold">Continue active</p>
              <div className="mt-1 flex items-center gap-2">
                <p className="text-sm text-zinc-600">{active.session_number}</p>
                <SessionModeBadge mode={active.session_mode} />
              </div>
              <p className="mt-1 text-sm font-bold text-zinc-700">{manifestStatusLabel(active.manifest_status)}</p>
              <div className="mt-3 grid gap-2">
                <Link className="touch-target flex items-center justify-center rounded bg-brand px-3 font-bold text-white" href={`/receiving/${active.id}/scan`}>
                  Continue Scanning
                </Link>
                <Link className="touch-target flex items-center justify-center rounded border border-line px-3 font-bold" href={`/receiving/${active.id}/import`}>
                  Add Manifest
                </Link>
              </div>
            </div>
          ) : null}
          <Link href="/history" className="pmb-panel p-4">
            <History className="mb-2 text-brand" />
            <p className="font-bold">Receiving History</p>
            <p className="text-sm text-zinc-600">Review completed sessions</p>
          </Link>
          <Link href="/tracking-search" className="pmb-panel p-4">
            <Search className="mb-2 text-brand" />
            <p className="font-bold">Search Tracking</p>
            <p className="text-sm text-zinc-600">Find a tracking number</p>
          </Link>
        </div>
        <section>
          <h2 className="mb-3 text-lg font-bold">Recent activity</h2>
          <div className="space-y-2">
            {sessions.slice(0, 5).map((session) => (
              <Link key={session.id} href={`/history/${session.id}`} className="block pmb-panel p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">{session.session_number}</p>
                  <div className="flex items-center gap-2">
                    <SessionModeBadge mode={session.session_mode} />
                    <p className="text-xs font-semibold text-zinc-600">{session.status}</p>
                  </div>
                </div>
                <p className="mt-1 text-sm text-zinc-600">
                  {hasConfirmedManifest(session)
                    ? `${manifestStatusLabel(session.manifest_status)} · ${session.matched_count}/${session.expected_count} matched · ${session.missing_count} missing · ${session.unexpected_count} unexpected`
                    : `${manifestStatusLabel(session.manifest_status)} · ${session.matched_count} scanned · ${session.duplicate_count} duplicates`}
                </p>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}

function NewReceivingPanel({
  title,
  testMode = false,
  disabled,
  creating,
  primaryLabel,
  secondaryLabel,
  onPrimary,
  onSecondary
}: {
  title: string;
  testMode?: boolean;
  disabled: boolean;
  creating: boolean;
  primaryLabel: string;
  secondaryLabel: string;
  onPrimary: () => void;
  onSecondary: () => void;
}) {
  return (
    <section className="pmb-panel overflow-hidden">
      <div className={`border-b border-line px-4 py-3 ${testMode?"bg-amber-50 text-amber-900":"bg-green-50 text-green-900"}`}>
        <p className="font-bold">{title}</p>
        <p className="mt-1 text-xs font-medium">{testMode?"Practice without adding to the PMB inventory":"Receive actual packages"}</p>
      </div>
      <div className="grid gap-2 p-4">
        <button
          type="button"
          onClick={onPrimary}
          disabled={disabled}
          className="touch-target flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 py-4 text-sm font-bold text-white"
        >
          <Plus size={22} />
          {creating ? "Creating..." : primaryLabel}
        </button>
        <button
          type="button"
          onClick={onSecondary}
          disabled={disabled}
          className="touch-target rounded border border-line bg-white px-4 font-bold"
        >
          {secondaryLabel}
        </button>
      </div>
    </section>
  );
}
