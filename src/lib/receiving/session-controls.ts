import type { ReceivingSession, ReceivingSessionMode } from "@/types/database";

export type SessionModeFilter = "ALL" | ReceivingSessionMode;

export function getDeleteConfirmationText(session: Pick<ReceivingSession, "session_mode" | "session_number">) {
  return session.session_mode === "PRODUCTION" ? `DELETE ${session.session_number}` : "DELETE";
}

export function filterSessionsByModeAndQuery(
  sessions: ReceivingSession[],
  modeFilter: SessionModeFilter,
  query: string
) {
  const needle = query.trim().toUpperCase();
  return sessions.filter((session) => {
    const matchesMode = modeFilter === "ALL" || session.session_mode === modeFilter;
    const matchesQuery = !needle || session.session_number.toUpperCase().includes(needle) || session.status.includes(needle);
    return matchesMode && matchesQuery;
  });
}
