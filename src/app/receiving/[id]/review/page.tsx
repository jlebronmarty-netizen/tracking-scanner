"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, Check, Pencil, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { confirmExpectedList, deleteExpected, getSession, listExpected, upsertExpectedValue } from "@/lib/supabase/data";
import { normalizeTrackingNumber } from "@/lib/tracking/normalize";
import { trackingEquivalenceKey } from "@/lib/tracking/usps-equivalence";
import type { ExpectedTracking, ReceivingSession } from "@/types/database";

export default function ReviewPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [items, setItems] = useState<ExpectedTracking[]>([]);
  const [session, setSession] = useState<ReceivingSession | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [newValue, setNewValue] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    const [loadedSession, loadedItems] = await Promise.all([getSession(supabase, params.id), listExpected(supabase, params.id)]);
    setSession(loadedSession);
    setItems(loadedItems);
  }, [params.id]);

  useEffect(() => {
    load().catch((caught) => setError(caught.message));
  }, [load]);

  const duplicateValues = useMemo(() => {
    const counts = new Map<string, number>();
    items.forEach((item) => {
      const key = trackingEquivalenceKey(item.tracking_number_normalized);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([value]) => value));
  }, [items]);

  const needsReviewCount = useMemo(
    () => items.filter((item) => normalizeTrackingNumber(item.tracking_number_raw).warnings.length > 0 || duplicateValues.has(trackingEquivalenceKey(item.tracking_number_normalized))).length,
    [duplicateValues, items]
  );

  async function saveEdit(id: string) {
    const supabase = createSupabaseBrowserClient();
    await upsertExpectedValue(supabase, params.id, id, draft);
    setEditing(null);
    await load();
  }

  async function addItem() {
    if (!newValue.trim()) return;
    const supabase = createSupabaseBrowserClient();
    await upsertExpectedValue(supabase, params.id, null, newValue);
    setNewValue("");
    await load();
  }

  async function removeItem(id: string) {
    const supabase = createSupabaseBrowserClient();
    await deleteExpected(supabase, id);
    await load();
  }

  async function confirm() {
    if (items.length === 0) {
      setError("Add at least one expected tracking number before scanning.");
      return;
    }
    if (duplicateValues.size > 0) {
      setError("Resolve duplicate expected tracking numbers before confirming.");
      return;
    }
    const supabase = createSupabaseBrowserClient();
    await confirmExpectedList(supabase, params.id);
    router.push(`/receiving/${params.id}/scan`);
  }

  return (
    <AppShell title="Review Expected">
      <div className="space-y-4">
        <div className="rounded border border-line bg-white p-4">
          <p className="text-sm font-semibold uppercase text-zinc-600">Expected tracking numbers</p>
          <h1 className="text-3xl font-bold">Manifest Review</h1>
          <p className="mt-1 text-sm text-zinc-600">OCR and imports stay provisional until you confirm this list.</p>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Metric label="Pages" value={parseImportedPageCount(session?.original_filename)} />
            <Metric label="Detected" value={items.length} />
            <Metric label="Verified" value={items.filter((item) => item.verification_status === "VERIFIED" || item.verification_status === "RECOVERED").length} />
            <Metric label="Needs Review" value={needsReviewCount} />
            <Metric label="Duplicates" value={duplicateValues.size} />
          </div>
        </div>
        <div className="rounded border border-line bg-white p-4">
          <label className="text-sm font-bold">
            Add tracking
            <div className="mt-2 flex gap-2">
              <input className="h-12 min-w-0 flex-1 rounded border border-line px-3" value={newValue} onChange={(event) => setNewValue(event.target.value)} />
              <button className="grid h-12 w-12 place-items-center rounded bg-brand text-white" onClick={addItem} aria-label="Add tracking number">
                <Plus />
              </button>
            </div>
          </label>
        </div>
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
        <div className="space-y-2">
          {items.map((item) => {
            const normalized = normalizeTrackingNumber(item.tracking_number_raw);
            const warnings = new Set(normalized.warnings);
            if (duplicateValues.has(trackingEquivalenceKey(item.tracking_number_normalized))) warnings.add("DUPLICATE");
            const hasWarnings = warnings.size > 0;
            return (
              <article key={item.id} className="rounded border border-line bg-white p-3">
                {editing === item.id ? (
                  <div className="space-y-2">
                    <input className="h-12 w-full rounded border border-line px-3" value={draft} onChange={(event) => setDraft(event.target.value)} />
                    <button className="touch-target w-full rounded bg-brand px-4 font-bold text-white" onClick={() => saveEdit(item.id)}>
                      Save
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-all font-mono text-base font-bold">{item.tracking_number_normalized}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <p className="text-xs text-zinc-600">{item.carrier ?? "Unknown carrier"} · {item.extraction_method}</p>
                        <VerificationBadge status={item.verification_status} />
                      </div>
                      {item.verification_reason ? <p className="mt-1 text-xs text-zinc-600">{item.verification_reason}</p> : null}
                      {Array.isArray(item.ocr_observations) && item.ocr_observations.length ? (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs font-bold text-zinc-700">OCR observations</summary>
                          <div className="mt-1 space-y-1">
                            {item.ocr_observations.map((observation, index) => (
                              <p key={`${item.id}-${index}`} className="break-all font-mono text-xs text-zinc-700">
                                {typeof observation === "object" && observation && "source" in observation ? String(observation.source) : "ocr"}: {typeof observation === "object" && observation && "candidate" in observation ? String(observation.candidate ?? "") : JSON.stringify(observation)}
                              </p>
                            ))}
                          </div>
                        </details>
                      ) : null}
                      {hasWarnings ? (
                        <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-warning">
                          <AlertTriangle size={14} />
                          {[...warnings].join(", ")}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button
                        className="grid h-11 w-11 place-items-center rounded border border-line"
                        onClick={() => {
                          setEditing(item.id);
                          setDraft(item.tracking_number_raw);
                        }}
                        aria-label="Edit tracking number"
                      >
                        <Pencil size={18} />
                      </button>
                      <button className="grid h-11 w-11 place-items-center rounded border border-line text-danger" onClick={() => removeItem(item.id)} aria-label="Delete tracking number">
                        <Trash2 size={18} />
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
        <button className="touch-target w-full rounded bg-brand px-4 py-4 text-lg font-bold text-white" onClick={confirm}>
          <span className="inline-flex items-center gap-2">
            <Check />
            Confirm Manifest And Start Scanning
          </span>
        </button>
      </div>
    </AppShell>
  );
}

function VerificationBadge({ status }: { status: ExpectedTracking["verification_status"] }) {
  if (!status) return null;
  const classes = {
    VERIFIED: "border-green-200 bg-green-50 text-success",
    RECOVERED: "border-green-200 bg-green-50 text-success",
    REVIEW_REQUIRED: "border-amber-300 bg-amber-50 text-warning",
    MANUALLY_CONFIRMED: "border-blue-200 bg-blue-50 text-blue-700"
  }[status];
  return <span className={`inline-flex rounded border px-2 py-1 text-xs font-black ${classes}`}>{status.replace("_", " ")}</span>;
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-surface p-3 text-center">
      <p className="text-xs font-bold uppercase text-zinc-600">{label}</p>
      <p className="text-2xl font-black">{value}</p>
    </div>
  );
}

function parseImportedPageCount(value: string | null | undefined) {
  const match = value?.match(/^(\d+)\s+manifest page/);
  return match ? Number(match[1]) : 1;
}
