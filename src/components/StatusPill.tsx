import { AlertTriangle, CheckCircle2, Circle, XCircle } from "lucide-react";
import type { MatchStatus } from "@/types/database";

const styles: Record<MatchStatus, string> = {
  MATCHED: "border-green-200 bg-green-50 text-success",
  UNEXPECTED: "border-red-200 bg-red-50 text-danger",
  DUPLICATE: "border-amber-200 bg-amber-50 text-warning",
  INVALID: "border-zinc-200 bg-zinc-50 text-zinc-700"
};

export function StatusPill({ status }: { status: MatchStatus }) {
  const Icon = status === "MATCHED" ? CheckCircle2 : status === "DUPLICATE" ? AlertTriangle : status === "INVALID" ? Circle : XCircle;
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-bold ${styles[status]}`}>
      <Icon size={14} />
      {status.replace("_", " ")}
    </span>
  );
}
