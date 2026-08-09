import { describe, expect, it } from "vitest";
import type { ReceivingSession } from "@/types/database";
import { filterSessionsByModeAndQuery, getDeleteConfirmationText } from "./session-controls";

function session(overrides: Partial<ReceivingSession>): ReceivingSession {
  return {
    id: overrides.id ?? "id",
    user_id: "user",
    session_number: overrides.session_number ?? "RCV-2026-000001",
    session_mode: overrides.session_mode ?? "TEST",
    status: overrides.status ?? "DRAFT",
    manifest_status: overrides.manifest_status ?? "NOT_UPLOADED",
    source_type: "MANUAL",
    original_filename: null,
    expected_count: 0,
    matched_count: 0,
    missing_count: 0,
    unexpected_count: 0,
    duplicate_count: 0,
    started_at: "2026-08-09T00:00:00.000Z",
    completed_at: null,
    created_at: "2026-08-09T00:00:00.000Z",
    updated_at: "2026-08-09T00:00:00.000Z",
    ...overrides
  };
}

describe("session controls", () => {
  it("requires a simple confirmation for test receiving deletion", () => {
    expect(getDeleteConfirmationText(session({ session_mode: "TEST", session_number: "RCV-2026-000012" }))).toBe("DELETE");
  });

  it("requires session-specific confirmation for production receiving deletion", () => {
    expect(getDeleteConfirmationText(session({ session_mode: "PRODUCTION", session_number: "RCV-2026-000012" }))).toBe("DELETE RCV-2026-000012");
  });

  it("filters history by all, production, and test modes", () => {
    const sessions = [
      session({ id: "test", session_mode: "TEST", session_number: "RCV-2026-000001" }),
      session({ id: "prod", session_mode: "PRODUCTION", session_number: "RCV-2026-000002" })
    ];

    expect(filterSessionsByModeAndQuery(sessions, "ALL", "").map((item) => item.id)).toEqual(["test", "prod"]);
    expect(filterSessionsByModeAndQuery(sessions, "TEST", "").map((item) => item.id)).toEqual(["test"]);
    expect(filterSessionsByModeAndQuery(sessions, "PRODUCTION", "").map((item) => item.id)).toEqual(["prod"]);
  });

  it("combines history mode filtering with search text", () => {
    const sessions = [
      session({ id: "draft", session_mode: "TEST", session_number: "RCV-2026-000003", status: "DRAFT" }),
      session({ id: "done", session_mode: "TEST", session_number: "RCV-2026-000004", status: "COMPLETED" })
    ];

    expect(filterSessionsByModeAndQuery(sessions, "TEST", "completed").map((item) => item.id)).toEqual(["done"]);
  });
});
