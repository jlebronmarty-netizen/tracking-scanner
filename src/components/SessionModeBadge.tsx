import type { ReceivingSessionMode } from "@/types/database";

export function SessionModeBadge({ mode }: { mode: ReceivingSessionMode }) {
  const isTest = mode === "TEST";
  return (
    <span className={`inline-flex items-center rounded border px-2 py-1 text-xs font-black ${isTest ? "border-amber-300 bg-amber-50 text-amber-800" : "border-green-300 bg-green-50 text-green-800"}`}>
      {isTest ? "TEST" : "PRODUCTION"}
    </span>
  );
}
