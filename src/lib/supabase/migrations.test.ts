import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const fieldReliabilitySql = readFileSync(join(process.cwd(), "supabase/migrations/0005_field_reliability_migration_repair.sql"), "utf8");
const testSessionSql = readFileSync(join(process.cwd(), "supabase/migrations/0006_test_session_management.sql"), "utf8");
const scanBeforeManifestSql = readFileSync(join(process.cwd(), "supabase/migrations/0007_scan_before_manifest.sql"), "utf8");
const manifestVerificationSql = readFileSync(join(process.cwd(), "supabase/migrations/0008_manifest_ocr_verification.sql"), "utf8");

describe("field reliability repair migration", () => {
  it("does not backfill completed or cancelled scan rows", () => {
    expect(fieldReliabilitySql).toContain("from public.receiving_sessions s");
    expect(fieldReliabilitySql).toContain("s.status not in ('COMPLETED', 'CANCELLED')");
    expect(fieldReliabilitySql).toContain("Completed historical scan rows may");
  });

  it("keeps new scans populated through the process scan RPC", () => {
    expect(fieldReliabilitySql).toContain("create or replace function public.process_physical_scan");
    expect(fieldReliabilitySql).toContain("raw_scanner_value");
    expect(fieldReliabilitySql).toContain("sanitized_scanner_value");
    expect(fieldReliabilitySql).toContain("public.usps_tracking_equivalent(tracking_number_normalized, normalized_value)");
  });

  it("installs override and correction RPCs with authenticated-only execute grants", () => {
    expect(fieldReliabilitySql).toContain("create or replace function public.record_manifest_override");
    expect(fieldReliabilitySql).toContain("create or replace function public.confirm_ocr_correction_and_process_scan");
    expect(fieldReliabilitySql).toContain("revoke execute on function public.record_manifest_override");
    expect(fieldReliabilitySql).toContain("grant execute on function public.record_manifest_override");
    expect(fieldReliabilitySql).toContain("grant execute on function public.confirm_ocr_correction_and_process_scan");
  });

  it("does not include test session management after 0005 was applied", () => {
    expect(fieldReliabilitySql).not.toContain("receiving_session_mode");
    expect(fieldReliabilitySql).not.toContain("delete_receiving_session");
    expect(fieldReliabilitySql).not.toContain("delete_all_test_receiving_sessions");
  });
});

describe("scan before manifest migration", () => {
  it("adds explicit manifest lifecycle and pending scan classification", () => {
    expect(scanBeforeManifestSql).toContain("create type public.manifest_status as enum");
    expect(scanBeforeManifestSql).toContain("'NOT_UPLOADED'");
    expect(scanBeforeManifestSql).toContain("'COMPLETED_WITHOUT_MANIFEST'");
    expect(scanBeforeManifestSql).toContain("alter type public.match_status add value if not exists 'PENDING_MANIFEST'");
  });

  it("processes scans before manifest as pending or duplicate, not unexpected", () => {
    expect(scanBeforeManifestSql).toContain("session_row.manifest_status not in ('CONFIRMED', 'CONFIRMED_WITH_WARNINGS')");
    expect(scanBeforeManifestSql).toContain("resolved_status := case when previous_physical_count > 0 then 'DUPLICATE' else 'PENDING_MANIFEST' end");
  });

  it("reconciles existing physical scans idempotently after manifest confirmation", () => {
    expect(scanBeforeManifestSql).toContain("create or replace function public.reconcile_session_after_manifest");
    expect(scanBeforeManifestSql).toContain("order by scanned_at, id");
    expect(scanBeforeManifestSql).toContain("if scan_row.match_status = 'INVALID' then");
    expect(scanBeforeManifestSql).toContain("set match_status = resolved_status");
    expect(scanBeforeManifestSql).toContain("expected_tracking_id = case when expected_row.id is null then null else expected_row.id end");
  });

  it("confirms manifest through an authoritative RPC and then reconciles", () => {
    expect(scanBeforeManifestSql).toContain("create or replace function public.confirm_manifest_for_session");
    expect(scanBeforeManifestSql).toContain("set review_status = 'CONFIRMED'");
    expect(scanBeforeManifestSql).toContain("perform public.reconcile_session_after_manifest(target_session_id)");
  });

  it("requires explicit completion without manifest and preserves pending scans", () => {
    expect(scanBeforeManifestSql).toContain("create or replace function public.complete_receiving_without_manifest");
    expect(scanBeforeManifestSql).toContain("confirmation_text <> 'COMPLETE WITHOUT MANIFEST'");
    expect(scanBeforeManifestSql).toContain("'COMPLETE_WITHOUT_MANIFEST'");
    expect(scanBeforeManifestSql).not.toContain("set match_status = 'UNEXPECTED'");
  });

  it("guards normal completion so no-manifest completion uses the explicit RPC", () => {
    expect(scanBeforeManifestSql).toContain("create or replace function public.complete_receiving_session");
    expect(scanBeforeManifestSql).toContain("Manifest must be confirmed before normal completion");
  });
});

describe("manifest OCR verification migration", () => {
  it("persists verification metadata on expected manifest rows", () => {
    expect(manifestVerificationSql).toContain("create type public.manifest_verification_status as enum");
    expect(manifestVerificationSql).toContain("create type public.manifest_verification_confidence as enum");
    expect(manifestVerificationSql).toContain("add column if not exists verification_status");
    expect(manifestVerificationSql).toContain("add column if not exists ocr_observations jsonb");
    expect(manifestVerificationSql).toContain("add column if not exists source_row_number");
  });

  it("keeps earlier migrations immutable for verification fields", () => {
    expect(fieldReliabilitySql).not.toContain("manifest_verification_status");
    expect(testSessionSql).not.toContain("manifest_verification_status");
    expect(scanBeforeManifestSql).not.toContain("manifest_verification_status");
  });
});

describe("test session management migration", () => {
  it("adds explicit test/production session mode without making future sessions test by default", () => {
    expect(testSessionSql).toContain("create type public.receiving_session_mode as enum ('TEST', 'PRODUCTION')");
    expect(testSessionSql).toContain("set session_mode = 'TEST'");
    expect(testSessionSql).toContain("alter column session_mode set default 'PRODUCTION'");
  });

  it("deletes completed sessions only through scoped authorized RPC state", () => {
    expect(testSessionSql).toContain("create or replace function public.prevent_completed_session_detail_changes()");
    expect(testSessionSql).toContain("current_setting('app.deleting_receiving_session_id', true)");
    expect(testSessionSql).toContain("create or replace function public.delete_receiving_session");
    expect(testSessionSql).toContain("and user_id = auth.uid()");
    expect(testSessionSql).toContain("confirmation_text <> ('DELETE ' || target_session.session_number)");
    expect(testSessionSql).toContain("confirmation_text <> 'DELETE'");
  });

  it("delete-all-test removes only authenticated user's test sessions", () => {
    expect(testSessionSql).toContain("create or replace function public.delete_all_test_receiving_sessions");
    expect(testSessionSql).toContain("confirmation_text <> 'DELETE TEST'");
    expect(testSessionSql).toContain("where user_id = auth.uid()");
    expect(testSessionSql).toContain("and session_mode = 'TEST'");
  });

  it("does not touch child rows while classifying current sessions as test", () => {
    const classificationSql = testSessionSql.slice(
      testSessionSql.indexOf("update public.receiving_sessions"),
      testSessionSql.indexOf("alter table public.receiving_sessions", testSessionSql.indexOf("update public.receiving_sessions"))
    );
    expect(classificationSql).toContain("update public.receiving_sessions");
    expect(classificationSql).not.toContain("expected_tracking_numbers");
    expect(classificationSql).not.toContain("physical_scans");
  });
});
