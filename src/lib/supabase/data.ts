"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeTrackingNumber } from "@/lib/tracking/normalize";
import { sanitizeScannedBarcode } from "@/lib/tracking/scan-sanitize";
import type { Database, ExpectedTracking, PhysicalScan, ReceivingSession, ReceivingSessionMode, ScanMethod } from "@/types/database";
import type { TrackingCandidate } from "@/lib/tracking/extract";

export type AppClient = SupabaseClient<Database>;

export async function getCurrentUserId(supabase: AppClient): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error(error?.message ?? "Not signed in");
  return data.user.id;
}

export async function createReceivingSession(supabase: AppClient, sessionMode: ReceivingSessionMode): Promise<ReceivingSession> {
  const userId = await getCurrentUserId(supabase);
  const { data, error } = await supabase
    .from("receiving_sessions")
    .insert({ user_id: userId, source_type: "MANUAL", session_mode: sessionMode, manifest_status: "NOT_UPLOADED" })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function getSession(supabase: AppClient, sessionId: string): Promise<ReceivingSession> {
  const { data, error } = await supabase.from("receiving_sessions").select("*").eq("id", sessionId).single();
  if (error) throw new Error(error.message);
  return data;
}

export async function listSessions(supabase: AppClient): Promise<ReceivingSession[]> {
  const { data, error } = await supabase.from("receiving_sessions").select("*").order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteReceivingSession(supabase: AppClient, sessionId: string, confirmationText: string): Promise<ReceivingSession> {
  const { data, error } = await supabase.rpc("delete_receiving_session", {
    target_session_id: sessionId,
    confirmation_text: confirmationText
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteAllTestReceivingSessions(supabase: AppClient, confirmationText: string): Promise<number> {
  const { data, error } = await supabase.rpc("delete_all_test_receiving_sessions", {
    confirmation_text: confirmationText
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function listExpected(supabase: AppClient, sessionId: string): Promise<ExpectedTracking[]> {
  const { data, error } = await supabase
    .from("expected_tracking_numbers")
    .select("*")
    .eq("session_id", sessionId)
    .neq("review_status", "DELETED")
    .order("sequence_number", { ascending: true });
  if (error) throw new Error(error.message);
  return data;
}

export async function listConfirmedExpected(supabase: AppClient, sessionId: string): Promise<ExpectedTracking[]> {
  const { data, error } = await supabase
    .from("expected_tracking_numbers")
    .select("*")
    .eq("session_id", sessionId)
    .eq("review_status", "CONFIRMED")
    .order("sequence_number", { ascending: true });
  if (error) throw new Error(error.message);
  return data;
}

export async function listScans(supabase: AppClient, sessionId: string): Promise<PhysicalScan[]> {
  const { data, error } = await supabase
    .from("physical_scans")
    .select("*")
    .eq("session_id", sessionId)
    .order("scanned_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data;
}

export async function replaceExpectedFromCandidates(
  supabase: AppClient,
  sessionId: string,
  candidates: TrackingCandidate[],
  sourceType: Database["public"]["Enums"]["source_type"],
  originalFilename?: string
) {
  await supabase.from("expected_tracking_numbers").delete().eq("session_id", sessionId);
  const rows = candidates.map((candidate, index) => ({
    session_id: sessionId,
    tracking_number_raw: candidate.rawText,
    tracking_number_normalized: candidate.normalized,
    carrier: candidate.carrier,
    extraction_method: candidate.extractionMethod,
    extraction_confidence: candidate.confidence,
    verification_status: candidate.verificationStatus ?? null,
    verification_confidence: candidate.verificationConfidence ?? null,
    verification_method: candidate.extractionMethod,
    verification_reason: candidate.verificationReason ?? null,
    ocr_observations: candidate.ocrObservations ?? [],
    source_page_name: candidate.sourcePageName ?? originalFilename ?? null,
    source_row_number: candidate.sourceRowNumber ?? null,
    review_status: "PENDING" as const,
    sequence_number: index + 1
  }));
  if (rows.length > 0) {
    const { error } = await supabase.from("expected_tracking_numbers").insert(rows);
    if (error) throw new Error(error.message);
  }
  const { error: updateError } = await supabase
    .from("receiving_sessions")
    .update({ source_type: sourceType, original_filename: originalFilename ?? null, manifest_status: "IN_REVIEW" })
    .eq("id", sessionId);
  if (updateError) throw new Error(updateError.message);
}

export async function upsertExpectedValue(supabase: AppClient, sessionId: string, id: string | null, raw: string) {
  const normalized = normalizeTrackingNumber(raw);
  const insertPayload = {
    session_id: sessionId,
    tracking_number_raw: raw,
    tracking_number_normalized: normalized.normalized,
    carrier: normalized.carrier === "UNKNOWN" ? null : normalized.carrier,
    extraction_method: "MANUAL",
    verification_status: "MANUALLY_CONFIRMED" as const,
    verification_confidence: "HIGH" as const,
    verification_method: "MANUAL",
    verification_reason: "operator entered manifest value",
    ocr_observations: [],
    manually_confirmed_at: new Date().toISOString(),
    review_status: "PENDING" as const
  };
  const updatePayload = {
    tracking_number_raw: raw,
    tracking_number_normalized: normalized.normalized,
    carrier: normalized.carrier === "UNKNOWN" ? null : normalized.carrier,
    extraction_method: "MANUAL",
    verification_status: "MANUALLY_CONFIRMED" as const,
    verification_confidence: "HIGH" as const,
    verification_method: "MANUAL",
    verification_reason: "operator manually confirmed manifest value",
    manually_confirmed_at: new Date().toISOString(),
    review_status: "PENDING" as const
  };
  const query = id
    ? supabase.from("expected_tracking_numbers").update(updatePayload).eq("id", id)
    : supabase.from("expected_tracking_numbers").insert(insertPayload);
  const { error } = await query;
  if (error) throw new Error(error.message);

  const { error: sessionError } = await supabase
    .from("receiving_sessions")
    .update({ manifest_status: "IN_REVIEW" })
    .eq("id", sessionId);
  if (sessionError) throw new Error(sessionError.message);
}

export async function deleteExpected(supabase: AppClient, id: string) {
  const { error } = await supabase.from("expected_tracking_numbers").update({ review_status: "DELETED" }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function confirmExpectedList(supabase: AppClient, sessionId: string) {
  const { error } = await supabase.rpc("confirm_manifest_for_session", { target_session_id: sessionId });
  if (error) throw new Error(error.message);
}

export async function processScan(
  supabase: AppClient,
  sessionId: string,
  raw: string,
  scanMethod: ScanMethod,
  barcodeFormat: string | null
): Promise<PhysicalScan> {
  const sanitized = sanitizeScannedBarcode(raw, barcodeFormat);
  const normalized = normalizeTrackingNumber(sanitized.sanitizedValue).normalized;
  const { data, error } = await supabase.rpc("process_physical_scan", {
    target_session_id: sessionId,
    raw_value: sanitized.rawScannerValue,
    normalized_value: normalized,
    method: scanMethod,
    barcode: barcodeFormat
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function recordManifestOverride(
  supabase: AppClient,
  sessionId: string,
  overrideType: "CONTINUE_WITH_UNRESOLVED" | "NO_PHYSICAL_ROW",
  pageName: string,
  rowNumber: number | null,
  priorOcrState: string,
  note?: string
) {
  const { error } = await supabase.rpc("record_manifest_override", {
    target_session_id: sessionId,
    override_type_value: overrideType,
    page_name_value: pageName,
    row_number_value: rowNumber,
    prior_ocr_state_value: priorOcrState,
    note_value: note ?? null
  });
  if (error) throw new Error(error.message);
}

export async function confirmOcrCorrectionAndProcessScan(
  supabase: AppClient,
  sessionId: string,
  expectedTrackingId: string,
  scanId: string,
  rawScanValue: string,
  scanMethod: ScanMethod,
  barcodeFormat: string | null
): Promise<PhysicalScan> {
  const sanitized = sanitizeScannedBarcode(rawScanValue, barcodeFormat);
  const normalized = normalizeTrackingNumber(sanitized.sanitizedValue).normalized;
  const { data, error } = await supabase.rpc("confirm_ocr_correction_and_process_scan", {
    target_session_id: sessionId,
    expected_tracking_id_value: expectedTrackingId,
    scan_id_value: scanId,
    raw_value: sanitized.rawScannerValue,
    normalized_value: normalized,
    method: scanMethod,
    barcode: barcodeFormat
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function completeSession(supabase: AppClient, sessionId: string): Promise<ReceivingSession> {
  const { data, error } = await supabase.rpc("complete_receiving_session", { target_session_id: sessionId });
  if (error) throw new Error(error.message);
  return data;
}

export async function completeReceivingWithoutManifest(
  supabase: AppClient,
  sessionId: string,
  confirmationText: string
): Promise<ReceivingSession> {
  const { data, error } = await supabase.rpc("complete_receiving_without_manifest", {
    target_session_id: sessionId,
    confirmation_text: confirmationText
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function searchTracking(supabase: AppClient, raw: string) {
  const normalized = normalizeTrackingNumber(raw).normalized;
  if (!normalized) return [];
  const { data, error } = await supabase.rpc("search_tracking_occurrences", { normalized_query: normalized });
  if (error) throw new Error(error.message);
  return data;
}
