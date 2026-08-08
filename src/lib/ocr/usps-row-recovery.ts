import type { RelativeBox, UspsRowDiagnostic, UspsRowRecoveryDiagnostic } from "@/lib/tracking/extract";
import { normalizeTrackingNumber } from "@/lib/tracking/normalize";

export type RecoveryVariantName = "original" | "grayscale" | "contrast" | "threshold" | "upscale";

export type RecoveryVariantResult = {
  variant: RecoveryVariantName;
  text: string;
  confidence: number | null;
};

export type TargetedRowCropInput = {
  rowNumber: number;
  column: "left" | "right";
  body: RelativeBox;
  imageWidth: number;
  imageHeight: number;
  rows: UspsRowDiagnostic[];
};

export type TargetedRowCrop = {
  rowNumber: number;
  column: "left" | "right";
  region: RelativeBox;
};

const uspsArticleNumber = /(?:9[12345][0-9]{15,32}|[A-Z]{2}[0-9]{9}US)/g;
const knownFormUspsNumericArticle = /[0-9]{20,34}/g;

export function deriveTargetedRowCrop(input: TargetedRowCropInput): TargetedRowCrop | null {
  const bodyPixel = {
    x0: input.body.x * input.imageWidth,
    y0: input.body.y * input.imageHeight,
    x1: (input.body.x + input.body.width) * input.imageWidth,
    y1: (input.body.y + input.body.height) * input.imageHeight
  };
  const bodyWidth = bodyPixel.x1 - bodyPixel.x0;
  const bodyHeight = bodyPixel.y1 - bodyPixel.y0;
  const targetSlot = slotFromRowNumber(input.rowNumber, input.column);
  if (!targetSlot || bodyWidth <= 0 || bodyHeight <= 0) return null;

  const references = input.rows
    .filter((row) => row.column === input.column && row.accepted && row.bbox && row.source === "primary")
    .map((row) => ({
      slot: row.slotIndex,
      centerY: ((row.bbox?.y0 ?? 0) + (row.bbox?.y1 ?? 0)) / 2,
      height: Math.max((row.bbox?.y1 ?? 0) - (row.bbox?.y0 ?? 0), 1)
    }))
    .sort((a, b) => a.slot - b.slot);
  if (references.length === 0) return null;

  const spacing = medianSpacing(references) ?? bodyHeight / 25;
  const previous = [...references].reverse().find((row) => row.slot < targetSlot);
  const next = references.find((row) => row.slot > targetSlot);
  const nearest = references
    .map((row) => ({ row, distance: Math.abs(row.slot - targetSlot) }))
    .sort((a, b) => a.distance - b.distance)[0]?.row;
  if (!nearest) return null;

  const centerY = previous && next
    ? previous.centerY + ((next.centerY - previous.centerY) * (targetSlot - previous.slot)) / (next.slot - previous.slot)
    : nearest.centerY + (targetSlot - nearest.slot) * spacing;
  const averageHeight = references.reduce((total, row) => total + row.height, 0) / references.length;
  const rowHeight = clamp(Math.max(spacing * 0.9, averageHeight * 1.8), 18, bodyHeight / 12);
  const edgePadding = targetSlot < references[0].slot || targetSlot > references[references.length - 1].slot ? spacing * 0.35 : 0;

  const x0 = bodyPixel.x0 + bodyWidth * 0.12;
  const x1 = bodyPixel.x1 - bodyWidth * 0.015;
  const y0 = bodyPixel.y0 + clamp(centerY - rowHeight / 2 - (targetSlot < references[0].slot ? edgePadding : 0), 0, bodyHeight - rowHeight);
  const y1 = bodyPixel.y0 + clamp(centerY + rowHeight / 2 + (targetSlot > references[references.length - 1].slot ? edgePadding : 0), rowHeight, bodyHeight);

  return {
    rowNumber: input.rowNumber,
    column: input.column,
    region: {
      x: clamp(x0 / input.imageWidth, 0, 1),
      y: clamp(y0 / input.imageHeight, 0, 1),
      width: clamp((x1 - x0) / input.imageWidth, 0, 1),
      height: clamp((y1 - y0) / input.imageHeight, 0, 1)
    }
  };
}

export function chooseRecoveryConsensus(
  rowNumber: number,
  column: "left" | "right",
  variants: RecoveryVariantResult[]
): { text: string; confidence: number | null; diagnostic: UspsRowRecoveryDiagnostic } | null {
  const byCandidate = new Map<string, RecoveryVariantResult[]>();
  for (const variant of variants) {
    const candidate = extractUspsCandidate(variant.text);
    if (!candidate) continue;
    const normalized = normalizeTrackingNumber(candidate).normalized;
    if (!normalized) continue;
    byCandidate.set(normalized, [...(byCandidate.get(normalized) ?? []), variant]);
  }

  const ranked = [...byCandidate.entries()].sort((a, b) => b[1].length - a[1].length);
  const [winner, matches] = ranked[0] ?? [null, []];
  const tied = ranked.length > 1 && ranked[1][1].length === matches.length;
  const accepted = Boolean(winner && matches.length >= 2 && !tied);
  const availableConfidences = matches.map((match) => match.confidence).filter((confidence): confidence is number => typeof confidence === "number" && confidence > 0);
  const confidence = availableConfidences.length
    ? Math.round(availableConfidences.reduce((total, value) => total + value, 0) / availableConfidences.length)
    : null;
  const diagnostic: UspsRowRecoveryDiagnostic = {
    rowNumber,
    column,
    attempted: true,
    variants: variants.map((variant) => variant.variant),
    result: accepted ? "RECOVERED" : "MANUAL_REVIEW_REQUIRED",
    consensusNormalized: accepted ? winner : null,
    consensusCount: accepted ? matches.length : 0,
    confidence: accepted ? confidence : null
  };

  return accepted && winner ? { text: winner, confidence, diagnostic } : { text: "", confidence: null, diagnostic };
}

export function rowsNeedingTargetedRecovery(unresolvedRows: number[], rows: UspsRowDiagnostic[]) {
  const acceptedRows = new Set(rows.filter((row) => row.accepted).map((row) => row.rowNumber));
  return unresolvedRows.filter((rowNumber) => !acceptedRows.has(rowNumber));
}

function extractUspsCandidate(text: string) {
  const compact = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return compact.match(uspsArticleNumber)?.[0] ?? compact.match(knownFormUspsNumericArticle)?.[0] ?? null;
}

function medianSpacing(rows: Array<{ slot: number; centerY: number }>) {
  const spacings: number[] = [];
  for (let index = 1; index < rows.length; index += 1) {
    const slotDelta = rows[index].slot - rows[index - 1].slot;
    if (slotDelta > 0) spacings.push((rows[index].centerY - rows[index - 1].centerY) / slotDelta);
  }
  if (spacings.length === 0) return null;
  const sorted = spacings.sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function slotFromRowNumber(rowNumber: number, column: "left" | "right") {
  const position = ((rowNumber - 1) % 50) + 1;
  if (column === "left" && position >= 1 && position <= 25) return position;
  if (column === "right" && position >= 26 && position <= 50) return position - 25;
  return null;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
