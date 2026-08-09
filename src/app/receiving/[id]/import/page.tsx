"use client";

import { ChangeEvent, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Camera, FileText, ImageIcon, Keyboard, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { recordManifestOverride, replaceExpectedFromCandidates } from "@/lib/supabase/data";
import { applyManualUspsRowRepair, extractTrackingCandidatesFromText, type TrackingCandidate } from "@/lib/tracking/extract";
import { normalizeTrackingNumber } from "@/lib/tracking/normalize";
import { extractFromImage, extractFromPdf } from "@/lib/ocr/browser-ocr";
import { aggregateManifestPages, type ManifestPage } from "@/lib/tracking/manifest";
import { trackingEquivalenceKey } from "@/lib/tracking/usps-equivalence";

type ImportPageItem = ManifestPage & {
  file?: File;
  imagePreviewUrl?: string;
};

export default function ImportPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [pasteText, setPasteText] = useState("");
  const [manualValue, setManualValue] = useState("");
  const [pages, setPages] = useState<ImportPageItem[]>([]);
  const [rowManualValues, setRowManualValues] = useState<Record<string, string>>({});
  const [ignoredRows, setIgnoredRows] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const aggregate = aggregateManifestPages(pages);

  async function saveCandidates(candidates: TrackingCandidate[], sourceType: "PHOTO" | "IMAGE" | "PDF" | "TEXT_PASTE", filename?: string) {
    setBusy("Saving detected tracking numbers...");
    const supabase = createSupabaseBrowserClient();
    await replaceExpectedFromCandidates(supabase, params.id, candidates, sourceType, filename);
    router.push(`/receiving/${params.id}/review`);
  }

  async function confirmManifest() {
    setError("");
    const uniqueCandidates = firstCandidatePerTracking(aggregate.candidates);
    if (uniqueCandidates.length === 0) {
      setError("Add at least one manifest page or tracking number before review.");
      return;
    }
    const unresolvedCount = effectiveUnresolvedRows().length;
    if (unresolvedCount > 0) {
      const confirmed = window.confirm(`${unresolvedCount} OCR row${unresolvedCount === 1 ? "" : "s"} remain unresolved. Continue with ${uniqueCandidates.length} confirmed tracking number${uniqueCandidates.length === 1 ? "" : "s"}?`);
      if (!confirmed) {
        setError("Fix unresolved rows or choose Continue With Confirmed Items.");
        return;
      }
    }
    const sourceType = pages.some((page) => page.sourceType === "PDF")
      ? "PDF"
      : pages.some((page) => page.sourceType === "IMAGE" || page.sourceType === "PHOTO")
        ? "IMAGE"
        : "TEXT_PASTE";
    await recordUnresolvedOverrides(unresolvedCount);
    await saveCandidates(uniqueCandidates, sourceType, `${pages.length} manifest page${pages.length === 1 ? "" : "s"}`);
  }

  async function handlePasteImport() {
    setError("");
    const result = extractTrackingCandidatesFromText(pasteText, "TEXT_PASTE");
    if (result.candidates.length === 0) {
      setError("No tracking-number candidates were found.");
      return;
    }
    addPage({
      id: crypto.randomUUID(),
      name: `Pasted text ${pages.length + 1}`,
      sourceType: "TEXT_PASTE",
      result
    });
    setPasteText("");
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    if (files.length === 0) return;
    setError("");
    for (const file of files) {
      setBusy(file.type.includes("pdf") ? `Extracting ${file.name}...` : `Running OCR for ${file.name}...`);
      try {
        const result = file.type.includes("pdf") ? await extractFromPdf(file) : await extractFromImage(file);
        if (result.candidates.length === 0) {
          setError(`No candidates were found in ${file.name}. Try reprocessing or manual entry.`);
        }
        addPage({
          id: crypto.randomUUID(),
          name: file.name,
          sourceType: file.type.includes("pdf") ? "PDF" : "IMAGE",
          result,
          file,
          imagePreviewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined
        });
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Extraction failed.");
      }
    }
    setBusy("");
    event.target.value = "";
  }

  async function addManual() {
    setError("");
    const normalized = normalizeTrackingNumber(manualValue);
    if (!normalized.normalized) {
      setError("Enter a tracking number first.");
      return;
    }
    addPage({
      id: crypto.randomUUID(),
      name: `Manual entry ${pages.length + 1}`,
      sourceType: "TEXT_PASTE",
      result: {
        candidates: [{
          rawText: manualValue,
          normalized: normalized.normalized,
          carrier: normalized.carrier === "UNKNOWN" ? null : normalized.carrier,
          confidence: null,
          warnings: normalized.warnings,
          extractionMethod: "MANUAL"
        }],
        rejectedText: [],
        sourceText: manualValue,
        documentType: "UNKNOWN"
      }
    });
    setManualValue("");
  }

  function addPage(page: ImportPageItem) {
    setPages((current) => [...current, page]);
  }

  async function reprocessPage(page: ImportPageItem) {
    if (!page.file) {
      setError("Only uploaded files can be reprocessed. Remove this page and add it again if needed.");
      return;
    }
    setBusy(`Reprocessing ${page.name}...`);
    const result = page.file.type.includes("pdf") ? await extractFromPdf(page.file) : await extractFromImage(page.file);
    setPages((current) => current.map((item) => (item.id === page.id ? { ...item, result } : item)));
    setBusy("");
  }

  function removePage(id: string) {
    setPages((current) => current.filter((page) => page.id !== id));
  }

  function repairUspsRow(pageId: string, rowNumber: number) {
    const key = `${pageId}:${rowNumber}`;
    const value = rowManualValues[key] ?? "";
    setPages((current) => current.map((page) => (
      page.id === pageId ? { ...page, result: applyManualUspsRowRepair(page.result, rowNumber, value) } : page
    )));
    setRowManualValues((current) => ({ ...current, [key]: "" }));
  }

  function markNoPhysicalRow(pageId: string, rowNumber: number) {
    setIgnoredRows((current) => ({ ...current, [`${pageId}:${rowNumber}`]: true }));
  }

  function effectiveUnresolvedRows() {
    return pages.flatMap((page) => (page.result.diagnostics?.usps?.unresolvedRows ?? [])
      .filter((rowNumber) => !ignoredRows[`${page.id}:${rowNumber}`])
      .map((rowNumber) => ({ page, rowNumber })));
  }

  async function recordUnresolvedOverrides(unresolvedCount: number) {
    const supabase = createSupabaseBrowserClient();
    for (const page of pages) {
      const diagnostics = page.result.diagnostics?.usps;
      if (!diagnostics) continue;
      for (const rowNumber of diagnostics.unresolvedRows) {
        const key = `${page.id}:${rowNumber}`;
        if (ignoredRows[key]) {
          await recordManifestOverride(supabase, params.id, "NO_PHYSICAL_ROW", page.name, rowNumber, `Row ${rowNumber} unresolved by OCR`, "Operator marked no package on paper.");
        }
      }
    }
    if (unresolvedCount > 0) {
      await recordManifestOverride(supabase, params.id, "CONTINUE_WITH_UNRESOLVED", "combined manifest", null, `${unresolvedCount} unresolved OCR row(s)`, `Operator continued with ${aggregate.uniqueCount} confirmed items.`);
    }
  }

  return (
    <AppShell title="Import Expected">
      <div className="space-y-5">
        <section className="rounded border border-line bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <Keyboard className="text-brand" />
            <h1 className="text-xl font-bold">Paste tracking list</h1>
          </div>
          <textarea
            className="min-h-44 w-full rounded border border-line p-3"
            value={pasteText}
            onChange={(event) => setPasteText(event.target.value)}
            placeholder="Paste tracking numbers here"
            aria-label="Paste tracking numbers"
          />
          <button className="touch-target mt-3 w-full rounded bg-brand px-4 font-bold text-white" onClick={handlePasteImport}>
            Add Pasted Page
          </button>
        </section>
        <section className="grid gap-3 sm:grid-cols-2">
          <label className="touch-target flex cursor-pointer items-center justify-center gap-2 rounded border border-line bg-white p-4 font-bold">
            <Camera size={22} />
            Take Photo
            <input className="sr-only" type="file" accept="image/*" capture="environment" onChange={handleFile} />
          </label>
          <label className="touch-target flex cursor-pointer items-center justify-center gap-2 rounded border border-line bg-white p-4 font-bold">
            <ImageIcon size={22} />
            Choose Images
            <input className="sr-only" type="file" accept="image/*" multiple onChange={handleFile} />
          </label>
          <label className="touch-target flex cursor-pointer items-center justify-center gap-2 rounded border border-line bg-white p-4 font-bold sm:col-span-2">
            <FileText size={22} />
            Upload PDFs
            <input className="sr-only" type="file" accept="application/pdf" multiple onChange={handleFile} />
          </label>
        </section>
        <section className="rounded border border-line bg-white p-4">
          <h2 className="mb-3 text-lg font-bold">Manifest pages</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Metric label="Pages" value={aggregate.pagesProcessed} />
            <Metric label="Detected" value={aggregate.detectedCount} />
            <Metric label="Verified" value={aggregate.verifiedCount} />
            <Metric label="Unique" value={aggregate.uniqueCount} />
            <Metric label="Needs Review" value={aggregate.needsReviewCount} />
            <Metric label="Duplicates" value={aggregate.duplicateCount} />
          </div>
          <div className="mt-4 space-y-2">
            {pages.map((page, index) => (
              <article key={page.id} className="rounded border border-line p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold">Page {index + 1}: {page.name}</p>
                    <p className="text-sm text-zinc-600">
                      {page.result.candidates.length} detected · {page.result.documentType === "USPS_FIRM_DELIVERY_RECEIPT" ? "USPS Firm Delivery Receipt" : "Generic extraction"}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button className="grid h-10 w-10 place-items-center rounded border border-line" onClick={() => reprocessPage(page)} aria-label="Reprocess page">
                      <RefreshCw size={16} />
                    </button>
                    <button className="grid h-10 w-10 place-items-center rounded border border-line text-danger" onClick={() => removePage(page.id)} aria-label="Remove page">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                {page.result.diagnostics?.classification ? <ClassificationDiagnostics result={page.result} /> : null}
                {page.result.diagnostics?.usps ? (
                  <UspsDiagnostics
                    pageId={page.id}
                    result={page.result}
                    imagePreviewUrl={page.imagePreviewUrl}
                    rowManualValues={rowManualValues}
                    onManualValueChange={(rowNumber, value) => setRowManualValues((current) => ({ ...current, [`${page.id}:${rowNumber}`]: value }))}
                    onManualRepair={(rowNumber) => repairUspsRow(page.id, rowNumber)}
                    ignoredRows={ignoredRows}
                    onNoPhysicalRow={(rowNumber) => markNoPhysicalRow(page.id, rowNumber)}
                  />
                ) : null}
              </article>
            ))}
            {pages.length === 0 ? <p className="text-sm text-zinc-600">Add all manifest pages before moving to review.</p> : null}
          </div>
          <button className="touch-target mt-4 w-full rounded bg-brand px-4 py-4 text-lg font-black text-white" onClick={confirmManifest}>
            {effectiveUnresolvedRows().length ? "Continue With Confirmed Items" : "Review Combined Manifest"}
          </button>
        </section>
        <section className="rounded border border-line bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <Plus className="text-brand" />
            <h2 className="text-lg font-bold">Manual expected entry</h2>
          </div>
          <input
            className="h-12 w-full rounded border border-line px-3"
            value={manualValue}
            onChange={(event) => setManualValue(event.target.value)}
            placeholder="Tracking number"
            aria-label="Manual expected tracking number"
          />
          <button className="touch-target mt-3 w-full rounded border border-brand px-4 font-bold text-brand" onClick={addManual}>
            Add And Review
          </button>
        </section>
        {busy ? <p className="rounded border border-line bg-white p-3 text-sm font-semibold">{busy}</p> : null}
        {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
      </div>
    </AppShell>
  );
}

function firstCandidatePerTracking(candidates: TrackingCandidate[]) {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = trackingEquivalenceKey(candidate.normalized);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function VerificationBadge({ status }: { status?: TrackingCandidate["verificationStatus"] | null }) {
  const label = status ?? "REVIEW_REQUIRED";
  const classes = {
    VERIFIED: "border-green-200 bg-green-50 text-success",
    RECOVERED: "border-green-200 bg-green-50 text-success",
    REVIEW_REQUIRED: "border-amber-300 bg-amber-50 text-warning",
    MANUALLY_CONFIRMED: "border-blue-200 bg-blue-50 text-blue-700"
  }[label];
  return <span className={`inline-flex rounded border px-2 py-1 text-xs font-black ${classes}`}>{label.replace("_", " ")}</span>;
}

function ClassificationDiagnostics({ result }: { result: ImportPageItem["result"] }) {
  const classification = result.diagnostics?.classification;
  if (!classification) return null;
  return (
    <section className="mt-3 rounded border border-line bg-surface p-3 text-sm">
      <h3 className="font-black">Document classification</h3>
      <p className="mt-1">
        {classification.documentType === "USPS_FIRM_DELIVERY_RECEIPT"
          ? "USPS Firm Delivery Receipt"
          : classification.documentType === "POSSIBLE_USPS_FIRM_DELIVERY_RECEIPT"
            ? "POSSIBLE USPS FORM - REVIEW REQUIRED"
            : "Generic"} · Score {classification.score} · Confidence {classification.confidence}
      </p>
      <p className="mt-1">Signals found: {classification.signalsFound.length ? classification.signalsFound.join(", ") : "none"}</p>
      {classification.signalsMissing.length ? <p className="mt-1">Signals missing: {classification.signalsMissing.join(", ")}</p> : null}
    </section>
  );
}

function UspsDiagnostics({
  pageId,
  result,
  imagePreviewUrl,
  rowManualValues,
  onManualValueChange,
  onManualRepair,
  ignoredRows,
  onNoPhysicalRow
}: {
  pageId: string;
  result: ImportPageItem["result"];
  imagePreviewUrl?: string;
  rowManualValues: Record<string, string>;
  onManualValueChange: (rowNumber: number, value: string) => void;
  onManualRepair: (rowNumber: number) => void;
  ignoredRows: Record<string, true>;
  onNoPhysicalRow: (rowNumber: number) => void;
}) {
  const diagnostics = result.diagnostics?.usps;
  if (!diagnostics) return null;

  return (
    <section className="mt-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <h3 className="font-black">USPS Extraction Diagnostics</h3>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SmallMetric label="OCR lines" value={diagnostics.totalOcrLines} />
        <SmallMetric label="Expected" value={diagnostics.expectedRows} />
        <SmallMetric label="Rows detected" value={diagnostics.rowsDetected} />
        <SmallMetric label="Accepted" value={diagnostics.articleNumbersAccepted} />
        <SmallMetric label="Verified" value={diagnostics.verifiedCount} />
        <SmallMetric label="Needs Review" value={diagnostics.needsReviewCount} />
      </div>
      <p className="mt-2 font-bold">
        Page: Expected {diagnostics.expectedRows} · Accepted {diagnostics.articleNumbersAccepted} · Unresolved {diagnostics.unresolvedArticleRows} · True duplicates {diagnostics.trueManifestDuplicateCount} · Structural warnings {diagnostics.structuralWarningCount}
      </p>
      <p className="mt-2">Structure status: {diagnostics.structuralReviewRequired ? "STRUCTURAL REVIEW REQUIRED" : "OK"} · Cause: {diagnostics.cause}</p>
      <p className="mt-1">Unresolved row numbers: {diagnostics.unresolvedRows.length ? diagnostics.unresolvedRows.join(", ") : "none"}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded bg-white/70 p-2">
          <p className="font-bold">Left column</p>
          <p>{diagnostics.leftColumn.accepted}/{diagnostics.leftColumn.expected} accepted · {diagnostics.leftColumn.rowsDetected} rows detected</p>
        </div>
        <div className="rounded bg-white/70 p-2">
          <p className="font-bold">Right column</p>
          <p>{diagnostics.rightColumn.accepted}/{diagnostics.rightColumn.expected} accepted · {diagnostics.rightColumn.rowsDetected} rows detected</p>
        </div>
      </div>
      {diagnostics.structuralWarnings.length ? (
        <p className="mt-2 font-bold">Structural review: {diagnostics.structuralWarnings.join(", ")}</p>
      ) : null}
      <details className="mt-3">
        <summary className="cursor-pointer font-bold">OCR verification ({diagnostics.verifiedCount} verified, {diagnostics.reviewRequiredCount} review)</summary>
        <div className="mt-2 max-h-72 space-y-2 overflow-auto">
          {diagnostics.rowDiagnostics.filter((row) => row.accepted).map((row) => (
            <div key={`${row.rowNumber}-${row.source}-${row.candidateRaw}`} className="rounded bg-white/80 p-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold">Row {row.rowNumber}</p>
                <VerificationBadge status={row.verificationStatus} />
              </div>
              <p className="mt-1 break-all font-mono text-xs">Chosen: {row.candidateRaw}</p>
              <p className="mt-1 text-xs">Reason: {row.verificationReason ?? "n/a"}</p>
              {row.ocrObservations?.length ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-bold">Observations</summary>
                  <div className="mt-1 space-y-1">
                    {row.ocrObservations.map((observation) => (
                      <div key={`${row.rowNumber}-${observation.source}-${observation.rawText}`} className="space-y-0.5 break-all font-mono text-xs">
                        <p>{observation.source}</p>
                        <p>Raw OCR: {observation.rawText}</p>
                        <p>Candidate: {observation.candidate ?? "none"}</p>
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          ))}
        </div>
      </details>
      {diagnostics.recoveryDiagnostics.length ? (
        <div className="mt-3 rounded bg-white/75 p-2">
          <p className="font-bold">Targeted row recovery</p>
          <div className="mt-2 space-y-2">
            {diagnostics.recoveryDiagnostics.map((recovery) => (
              <div key={`${recovery.rowNumber}-${recovery.column}`} className="rounded border border-amber-200 bg-white p-2">
                <p className="font-bold">Row {recovery.rowNumber} · Recovery attempted: YES</p>
                <p>Variants: {recovery.variants.join(", ")}</p>
                <p>
                  Result: {recovery.result}
                  {recovery.consensusNormalized ? ` · ${recovery.consensusNormalized} · ${recovery.consensusCount} variants · ${recovery.confidence === null ? "confidence unavailable" : `confidence ${recovery.confidence}`}` : ""}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {diagnostics.unresolvedRows.length ? (
        <div className="mt-3 rounded border border-red-200 bg-red-50 p-3 text-red-950">
          <p className="font-black">UNRESOLVED ARTICLE NUMBER</p>
          <div className="mt-2 space-y-2">
            {diagnostics.unresolvedRows.map((rowNumber) => ignoredRows[`${pageId}:${rowNumber}`] ? (
              <div key={rowNumber} className="rounded bg-white/80 p-2 font-bold text-zinc-700">
                Row {rowNumber} marked: No package on paper
              </div>
            ) : (
              <div key={rowNumber} className="grid gap-2 sm:grid-cols-[auto_1fr_auto] sm:items-center">
                <label className="font-bold" htmlFor={`${pageId}-${rowNumber}`}>Row {rowNumber}</label>
                <input
                  id={`${pageId}-${rowNumber}`}
                  className="h-11 rounded border border-red-200 px-3 text-zinc-950"
                  value={rowManualValues[`${pageId}:${rowNumber}`] ?? ""}
                  onChange={(event) => onManualValueChange(rowNumber, event.target.value)}
                  placeholder="Enter Article Number"
                />
                <button className="touch-target rounded bg-danger px-4 font-bold text-white" onClick={() => onManualRepair(rowNumber)}>
                  Apply
                </button>
                <button className="touch-target rounded border border-red-200 bg-white px-4 font-bold" onClick={() => onNoPhysicalRow(rowNumber)}>
                  No Package On Paper
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {imagePreviewUrl && diagnostics.overlay ? <UspsOverlay imageUrl={imagePreviewUrl} overlay={diagnostics.overlay} /> : null}
      {diagnostics.rejectedRows.length ? (
        <details className="mt-3">
          <summary className="cursor-pointer font-bold">Rejected rows and raw OCR text ({diagnostics.rejectedRows.length})</summary>
          <div className="mt-2 max-h-56 space-y-2 overflow-auto">
            {diagnostics.rejectedRows.map((row) => (
              <div key={`${row.rowNumber}-${row.rawText}`} className="rounded bg-white/80 p-2">
                <p className="font-bold">Row {row.rowNumber} · {row.column} · {row.reason}</p>
                <p className="break-all font-mono text-xs">{row.rawText}</p>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function UspsOverlay({
  imageUrl,
  overlay
}: {
  imageUrl: string;
  overlay: NonNullable<NonNullable<ImportPageItem["result"]["diagnostics"]>["usps"]>["overlay"];
}) {
  if (!overlay) return null;
  return (
    <details className="mt-3">
      <summary className="cursor-pointer font-bold">USPS crop overlay</summary>
      <div className="relative mt-2 overflow-hidden rounded border border-amber-300 bg-white">
        {/* eslint-disable-next-line @next/next/no-img-element -- Local diagnostic preview uses an object URL with overlay coordinates. */}
        <img src={imageUrl} alt="USPS diagnostic crop overlay" className="block w-full" />
        <OverlayBox box={overlay.leftHeader} label="Left header" className="border-blue-600 bg-blue-600/15 text-blue-950" />
        <OverlayBox box={overlay.rightHeader} label="Right header" className="border-blue-600 bg-blue-600/15 text-blue-950" />
        <OverlayBox box={overlay.leftBody} label="Left body" className="border-green-600 bg-green-600/10 text-green-950" />
        <OverlayBox box={overlay.rightBody} label="Right body" className="border-green-600 bg-green-600/10 text-green-950" />
        <div
          className="absolute left-0 right-0 border-t-2 border-red-600"
          style={{ top: `${overlay.footerBoundaryY * 100}%` }}
          aria-label="Footer boundary"
        />
      </div>
    </details>
  );
}

function OverlayBox({
  box,
  label,
  className
}: {
  box: { x: number; y: number; width: number; height: number };
  label: string;
  className: string;
}) {
  return (
    <div
      className={`absolute border-2 text-[10px] font-black ${className}`}
      style={{
        left: `${box.x * 100}%`,
        top: `${box.y * 100}%`,
        width: `${box.width * 100}%`,
        height: `${box.height * 100}%`
      }}
    >
      <span className="bg-white/85 px-1">{label}</span>
    </div>
  );
}

function SmallMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-white/70 p-2 text-center">
      <p className="text-xs font-bold uppercase">{label}</p>
      <p className="text-xl font-black">{value}</p>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-surface p-3 text-center">
      <p className="text-xs font-bold uppercase text-zinc-600">{label}</p>
      <p className="text-2xl font-black">{value}</p>
    </div>
  );
}
