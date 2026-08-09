import { normalizeTrackingNumber, type TrackingWarning } from "./normalize";
import { getUspsTrackingEquivalence } from "./usps-equivalence";
import { buildUspsObservation, normalizeUspsOcrObservation, verifyUspsArticleObservations, type UspsOcrObservation, type UspsVerificationConfidence, type UspsVerificationStatus } from "./usps-verification";

export type ExtractionMethod = "TEXT_PASTE" | "MANUAL" | "OCR" | "PDF_TEXT" | "USPS_FIRM_RECEIPT";

export type TrackingCandidate = {
  rawText: string;
  normalized: string;
  carrier: string | null;
  confidence: number | null;
  warnings: TrackingWarning[];
  extractionMethod: ExtractionMethod;
  verificationStatus?: UspsVerificationStatus;
  verificationConfidence?: UspsVerificationConfidence;
  verificationReason?: string | null;
  ocrObservations?: UspsOcrObservation[];
  sourcePageName?: string | null;
  sourceRowNumber?: number | null;
};

export type OcrBox = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

export type OcrToken = {
  text: string;
  confidence: number | null;
  bbox: OcrBox | null;
};

export type OcrLine = OcrToken & {
  words: OcrToken[];
};

export type RelativeBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type UspsRowDiagnostic = {
  rowNumber: number;
  column: "left" | "right" | "unknown";
  slotIndex: number;
  rawText: string;
  candidateRaw: string | null;
  accepted: boolean;
  reason: string | null;
  rowLabelConfidence: "observed" | "inferred";
  source: "primary" | "recovery" | "targeted";
  observedRowNumber: number | null;
  bbox?: OcrBox | null;
  verificationStatus?: UspsVerificationStatus;
  verificationConfidence?: UspsVerificationConfidence;
  verificationReason?: string | null;
  ocrObservations?: UspsOcrObservation[];
  rowImagePreviewUrl?: string | null;
};

export type UspsRowRecoveryDiagnostic = {
  rowNumber: number;
  column: "left" | "right";
  attempted: boolean;
  variants: string[];
  result: "RECOVERED" | "MANUAL_REVIEW_REQUIRED";
  consensusNormalized: string | null;
  consensusCount: number;
  confidence: number | null;
};

export type DocumentClassificationDiagnostics = {
  documentType: "USPS_FIRM_DELIVERY_RECEIPT" | "POSSIBLE_USPS_FIRM_DELIVERY_RECEIPT" | "GENERIC";
  score: number;
  confidence: "high" | "borderline" | "low";
  signalsFound: string[];
  signalsMissing: string[];
};

export type UspsExtractionDiagnostics = {
  totalOcrLines: number;
  totalOcrTextBlocks: number;
  expectedRows: number;
  needsReviewCount: number;
  structuralReviewRequired: boolean;
  detectedRowNumbers: number[];
  detectedRowRange: { min: number; max: number } | null;
  rowsDetected: number;
  articleNumbersAccepted: number;
  missingRows: number[];
  unresolvedRows: number[];
  rowsWithNoArticleNumberCandidate: number[];
  rejectedRows: UspsRowDiagnostic[];
  rowsWhereOcrTextExistsButFailsExtraction: UspsRowDiagnostic[];
  leftColumn: { expected: number; rowsDetected: number; accepted: number };
  rightColumn: { expected: number; rowsDetected: number; accepted: number };
  trueManifestDuplicateCount: number;
  rowDiagnostics: UspsRowDiagnostic[];
  verifiedCount: number;
  reviewRequiredCount: number;
  manualCorrectionCount: number;
  structuralWarnings: string[];
  recoveryDiagnostics: UspsRowRecoveryDiagnostic[];
  unresolvedArticleRows: number;
  structuralWarningCount: number;
  overlay?: {
    imageWidth: number;
    imageHeight: number;
    leftHeader: RelativeBox;
    rightHeader: RelativeBox;
    leftBody: RelativeBox;
    rightBody: RelativeBox;
    footerBoundaryY: number;
  };
  cause: "OCR_ROW_MISSING" | "ROW_ASSOCIATION_FAILED" | "TRACKING_EXTRACTION_REJECTED" | "COLUMN_SEGMENTATION" | "STRUCTURAL_REVIEW" | "NONE";
};

export type ExtractionResult = {
  candidates: TrackingCandidate[];
  rejectedText: string[];
  sourceText: string;
  documentType: "USPS_FIRM_DELIVERY_RECEIPT" | "UNKNOWN";
  diagnostics?: {
    classification?: DocumentClassificationDiagnostics;
    usps?: UspsExtractionDiagnostics;
  };
};

export type ExtractionInput = {
  text: string;
  lines?: OcrLine[];
  uspsRegions?: {
    leftText: string;
    rightText: string;
    leftLines?: OcrLine[];
    rightLines?: OcrLine[];
    leftRecoveryText?: string;
    rightRecoveryText?: string;
    recoveredRows?: Array<{
      rowNumber: number;
      column: "left" | "right";
      text: string;
      confidence: number | null;
      diagnostic: UspsRowRecoveryDiagnostic;
    }>;
    recoveryDiagnostics?: UspsRowRecoveryDiagnostic[];
    overlay?: UspsExtractionDiagnostics["overlay"];
  };
};

const likelyTrackingToken = /[A-Z0-9][A-Z0-9 -]{3,42}[A-Z0-9]/gi;
const uspsArticleNumber = /(?:9[12345][0-9]{15,32}|[A-Z]{2}[0-9]{9}US)/g;
const knownFormUspsNumericArticle = /[0-9]{20,34}/g;
const uspsFooterOrNoise = /PS\s*Form|Corresponding|Postmark|Firm Mailing Book|Page\s+\d+|ZIP|Post Office|Total Pieces/i;
const uspsClassifyThreshold = 7;
const possibleUspsThreshold = 5;

export function extractTrackingCandidatesFromText(
  input: string | ExtractionInput,
  extractionMethod: ExtractionMethod = "TEXT_PASTE"
): ExtractionResult {
  const text = typeof input === "string" ? input : input.text;
  const lines = typeof input === "string" ? undefined : input.lines;
  const usps = extractUspsFirmDeliveryReceiptCandidates(typeof input === "string" ? { text, lines } : input);
  if (usps.documentType === "USPS_FIRM_DELIVERY_RECEIPT") {
    return usps;
  }
  if (usps.diagnostics?.classification?.documentType === "POSSIBLE_USPS_FIRM_DELIVERY_RECEIPT") {
    return usps;
  }

  const candidates: TrackingCandidate[] = [];
  const rejectedText: string[] = [];
  const seen = new Map<string, number>();
  const matches = text.match(likelyTrackingToken) ?? [];

  for (const match of matches.flatMap(splitCompositeToken)) {
    const normalized = normalizeTrackingNumber(match);
    if (!normalized.normalized || normalized.warnings.includes("TOO_SHORT")) {
      rejectedText.push(match);
      continue;
    }
    if (isUnknownLongNumericGenericCandidate(normalized.normalized)) {
      rejectedText.push(match);
      continue;
    }

    const duplicateCount = seen.get(normalized.normalized) ?? 0;
    seen.set(normalized.normalized, duplicateCount + 1);

    candidates.push({
      rawText: match,
      normalized: normalized.normalized,
      carrier: normalized.carrier === "UNKNOWN" ? null : normalized.carrier,
      confidence: null,
      warnings: duplicateCount > 0 ? [...normalized.warnings, "DUPLICATE"] : normalized.warnings,
      extractionMethod
    });
  }

  return {
    candidates,
    rejectedText,
    sourceText: text,
    documentType: "UNKNOWN",
    diagnostics: { classification: classifyDocument({ text, lines }) }
  };
}

export function extractUspsFirmDeliveryReceiptCandidates(input: string | ExtractionInput): ExtractionResult {
  const text = typeof input === "string" ? input : input.text;
  const layoutLines = typeof input === "string" ? undefined : input.lines;
  const classification = classifyDocument({ text, lines: layoutLines });
  if (classification.documentType === "GENERIC") {
    return { candidates: [], rejectedText: [], sourceText: text, documentType: "UNKNOWN", diagnostics: { classification } };
  }
  if (classification.documentType === "POSSIBLE_USPS_FIRM_DELIVERY_RECEIPT") {
    return { candidates: [], rejectedText: [text], sourceText: text, documentType: "UNKNOWN", diagnostics: { classification } };
  }

  const rows = typeof input !== "string" && input.uspsRegions
    ? rowsFromUspsRegions(input.uspsRegions)
    : rowsFromUspsTextRegions(text);
  const candidates: TrackingCandidate[] = [];
  const rejectedText: string[] = [];
  const seen = new Map<string, number>();
  const rowDiagnostics: UspsRowDiagnostic[] = [];

  for (const row of rows) {
    const extraction = extractArticleNumberFromRow(row.rawText);
    if (!extraction.value) {
      rejectedText.push(row.rawText);
      rowDiagnostics.push({
        rowNumber: row.rowNumber,
        column: row.column,
        slotIndex: row.slotIndex,
        rawText: row.rawText,
        candidateRaw: extraction.rawCandidate,
        accepted: false,
        reason: extraction.reason,
        rowLabelConfidence: row.rowLabelConfidence,
        source: row.source,
        observedRowNumber: row.observedRowNumber,
        bbox: row.bbox
      });
      continue;
    }

    const verification = verifyUspsArticleObservations([
      buildUspsObservation(row.source, row.rawText, extraction.value, row.confidence)
    ]);
    const confirmedValue = verification.confirmedValue ?? extraction.value;
    const normalized = normalizeTrackingNumber(confirmedValue);
    const duplicateCount = seen.get(normalized.normalized) ?? 0;
    seen.set(normalized.normalized, duplicateCount + 1);
    candidates.push({
      rawText: confirmedValue,
      normalized: normalized.normalized,
      carrier: normalized.carrier === "UNKNOWN" ? "USPS" : normalized.carrier,
      confidence: row.confidence,
      warnings: duplicateCount > 0 ? [...normalized.warnings, "DUPLICATE"] : normalized.warnings,
      extractionMethod: "USPS_FIRM_RECEIPT",
      verificationStatus: verification.status,
      verificationConfidence: verification.confidence,
      verificationReason: verification.reason,
      ocrObservations: verification.observations,
      sourceRowNumber: row.rowNumber
    });
    rowDiagnostics.push({
      rowNumber: row.rowNumber,
      column: row.column,
      slotIndex: row.slotIndex,
      rawText: row.rawText,
      candidateRaw: confirmedValue,
      accepted: true,
      reason: null,
      rowLabelConfidence: row.rowLabelConfidence,
      source: row.source,
      observedRowNumber: row.observedRowNumber,
      bbox: row.bbox,
      verificationStatus: verification.status,
      verificationConfidence: verification.confidence,
      verificationReason: verification.reason,
      ocrObservations: verification.observations
    });
  }

  return {
    candidates,
    rejectedText,
    sourceText: text,
    documentType: "USPS_FIRM_DELIVERY_RECEIPT",
    diagnostics: {
      classification,
      usps: buildUspsDiagnostics({
        text,
        layoutLineCount: layoutLines?.length ?? null,
        rows: rowDiagnostics,
        acceptedCount: candidates.length,
        recoveryDiagnostics: typeof input !== "string" ? input.uspsRegions?.recoveryDiagnostics ?? [] : [],
        overlay: typeof input !== "string" ? input.uspsRegions?.overlay : undefined
      })
    }
  };
}

export function applyManualUspsRowRepair(result: ExtractionResult, rowNumber: number, rawValue: string): ExtractionResult {
  const diagnostics = result.diagnostics?.usps;
  if (!diagnostics || result.documentType !== "USPS_FIRM_DELIVERY_RECEIPT") return result;
  const normalized = normalizeTrackingNumber(rawValue);
  if (!normalized.normalized || normalized.warnings.includes("TOO_SHORT")) return result;
  const column = columnFromRowNumber(rowNumber);
  if (!column) return result;
  const slotIndex = slotFromRowNumber(rowNumber, column);
  if (!slotIndex) return result;
  const duplicateCount = result.candidates.filter((candidate) => candidate.normalized === normalized.normalized).length;
  const candidate: TrackingCandidate = {
    rawText: rawValue,
    normalized: normalized.normalized,
    carrier: normalized.carrier === "UNKNOWN" ? "USPS" : normalized.carrier,
    confidence: null,
    warnings: duplicateCount > 0 ? [...normalized.warnings, "DUPLICATE"] : normalized.warnings,
    extractionMethod: "MANUAL",
    verificationStatus: "MANUALLY_CONFIRMED",
    verificationConfidence: "HIGH",
    verificationReason: "operator manually confirmed row value",
    ocrObservations: [buildUspsObservation("manual", rawValue, rawValue, null)],
    sourceRowNumber: rowNumber
  };
  const repairedRow: UspsRowDiagnostic = {
    rowNumber,
    column,
    slotIndex,
    rawText: `${rowNumber} ${rawValue}`,
    candidateRaw: rawValue,
    accepted: true,
    reason: null,
    rowLabelConfidence: "observed",
    source: "targeted",
    observedRowNumber: rowNumber,
    bbox: null,
    verificationStatus: "MANUALLY_CONFIRMED",
    verificationConfidence: "HIGH",
    verificationReason: "operator manually confirmed row value",
    ocrObservations: [buildUspsObservation("manual", rawValue, rawValue, null)]
  };
  const rows = [...diagnostics.rowDiagnostics.filter((row) => row.rowNumber !== rowNumber), repairedRow];
  const candidates = [...result.candidates, candidate];

  return {
    ...result,
    candidates,
    diagnostics: {
      classification: result.diagnostics?.classification,
      usps: buildUspsDiagnostics({
        text: result.sourceText,
        layoutLineCount: diagnostics.totalOcrLines,
        rows,
        acceptedCount: candidates.length,
        recoveryDiagnostics: diagnostics.recoveryDiagnostics,
        overlay: diagnostics.overlay
      })
    }
  };
}

export function classifyDocument({ text, lines }: { text: string; lines?: OcrLine[] }): DocumentClassificationDiagnostics {
  const normalizedText = normalizeForClassification(text);
  const textLines = (lines?.length ? lines.map((line) => line.text) : text.split(/\r?\n/)).filter((line) => line.trim());
  const lineText = textLines.join("\n");
  const found: string[] = [];
  const missing: string[] = [];
  let score = 0;

  if (hasFirmDeliveryReceiptSignal(normalizedText)) {
    score += 4;
    found.push("Firm Delivery Receipt");
  } else {
    missing.push("Firm Delivery Receipt");
  }

  const articleHeaderCount = countArticleNumberHeaders(textLines);
  if (articleHeaderCount >= 2) {
    score += 4;
    found.push("two Article Number headers");
  } else if (articleHeaderCount === 1) {
    score += 2;
    found.push("one Article Number header");
  } else {
    missing.push("Article Number headers");
  }

  if (/P\s*O\s*BOX|POBOX/i.test(lineText)) {
    score += 1;
    found.push("PO BOX");
  } else {
    missing.push("PO BOX");
  }

  if (/PS\s*Form\s*3883[-\s]*A?|3883[-\s]*A/i.test(lineText)) {
    score += 3;
    found.push("PS Form 3883-A");
  } else if (/PS\s*Form|3849/i.test(lineText)) {
    score += 2;
    found.push("PS Form identifier");
  } else {
    missing.push("PS Form identifier");
  }

  const structure = detectUspsRowStructure(textLines);
  if (structure.twoColumn) {
    score += 3;
    found.push("two-column row structure");
  } else {
    missing.push("two-column row structure");
  }
  if (structure.leftSequence >= 8 || structure.rightSequence >= 5) {
    score += 2;
    found.push("row-number sequences");
  } else {
    missing.push("row-number sequences");
  }

  const articleCandidateCount = extractKnownFormArticleNumbers(lineText).length;
  if (articleCandidateCount >= 8) {
    score += 2;
    found.push("USPS-style Article Numbers");
  } else {
    missing.push("USPS-style Article Numbers");
  }

  const classificationType = score >= uspsClassifyThreshold
    ? "USPS_FIRM_DELIVERY_RECEIPT"
    : score >= possibleUspsThreshold
      ? "POSSIBLE_USPS_FIRM_DELIVERY_RECEIPT"
      : "GENERIC";

  return {
    documentType: classificationType,
    score,
    confidence: classificationType === "USPS_FIRM_DELIVERY_RECEIPT" ? "high" : classificationType === "POSSIBLE_USPS_FIRM_DELIVERY_RECEIPT" ? "borderline" : "low",
    signalsFound: found,
    signalsMissing: missing
  };
}

type UspsParsedRow = {
  rowNumber: number;
  column: "left" | "right" | "unknown";
  slotIndex: number;
  rawText: string;
  confidence: number | null;
  rowLabelConfidence: "observed" | "inferred";
  source: "primary" | "recovery" | "targeted";
  observedRowNumber: number | null;
  bbox?: OcrBox | null;
};

type UspsRegionInput = NonNullable<ExtractionInput["uspsRegions"]>;

function rowsFromUspsRegions(regions: UspsRegionInput): UspsParsedRow[] {
  const rows = [
    ...rowsFromColumnSources(regions.leftText, regions.leftRecoveryText, "left", regions.leftLines),
    ...rowsFromColumnSources(regions.rightText, regions.rightRecoveryText, "right", regions.rightLines),
    ...(regions.recoveredRows ?? []).map((row): UspsParsedRow => ({
      rowNumber: row.rowNumber,
      slotIndex: slotFromRowNumber(row.rowNumber, row.column) ?? (row.column === "left" ? row.rowNumber : row.rowNumber - 25),
      column: row.column,
      rawText: `${row.rowNumber} ${row.text}`,
      confidence: row.confidence,
      rowLabelConfidence: "observed",
      source: "targeted",
      observedRowNumber: row.rowNumber,
      bbox: null
    }))
  ];
  return collapseCrossColumnOverlapDuplicates([
    ...applyColumnStructure(rows.filter((row) => row.column === "left"), "left"),
    ...applyColumnStructure(rows.filter((row) => row.column === "right"), "right")
  ]);
}

function rowsFromColumnSources(primaryText: string, recoveryText: string | undefined, column: "left" | "right", lines?: OcrLine[]) {
  return applyColumnStructure([
    ...rowsFromColumnText(primaryText, column, lines, "primary"),
    ...rowsFromColumnText(recoveryText ?? "", column, undefined, "recovery")
  ], column);
}

function rowsFromUspsTextRegions(text: string): UspsParsedRow[] {
  const lines = text.split(/\r?\n/);
  const tableStart = lines.findIndex((line) => /Article\s+Number/i.test(line));
  const bodyLines = lines.slice(Math.max(tableStart + 1, 0));
  const leftParts: string[] = [];
  const rightParts: string[] = [];

  for (const line of bodyLines) {
    if (uspsFooterOrNoise.test(line)) break;
    const [left, right] = splitPlainTextColumns(line);
    if (left) leftParts.push(left);
    if (right) rightParts.push(right);
  }

  return applyPlainTextPageStructure([
    ...rowsFromColumnText(leftParts.join("\n"), "left"),
    ...rowsFromColumnText(rightParts.join("\n"), "right")
  ]);
}

function splitPlainTextColumns(line: string) {
  const parts = line.split(/\s{5,}/);
  if (parts.length >= 2) {
    return [parts[0], parts.slice(1).join(" ")] as const;
  }
  const starts = findRowStarts(line);
  if (starts.length >= 2) {
    return [line.slice(starts[0].index, starts[1].index).trim(), line.slice(starts[1].index).trim()] as const;
  }
  return [line.trim(), ""] as const;
}

function normalizeForClassification(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function hasFirmDeliveryReceiptSignal(value: string) {
  if (/firm\s+delivery\s+receipt/.test(value)) return true;
  const words = value.split(/\s+/);
  return hasNearWord(words, "firm", 1) && hasNearWord(words, "delivery", 2) && hasNearWord(words, "receipt", 2);
}

function countArticleNumberHeaders(lines: string[]) {
  let count = 0;
  for (const line of lines) {
    const words = normalizeForClassification(line).split(/\s+/);
    for (let index = 0; index < words.length; index += 1) {
      if (isNear(words[index], "article", 2) && isNear(words[index + 1] ?? "", "number", 2)) count += 1;
      if (isNear(words[index], "articlenumber", 3)) count += 1;
    }
  }
  return Math.min(count, 2);
}

function detectUspsRowStructure(lines: string[]) {
  const left = new Set<number>();
  const right = new Set<number>();
  for (const line of lines) {
    const rowLabels = [...line.matchAll(/(?:^|\s)(\d{1,2})(?=\s+(?:[0-9][0-9\s-]{18,}|[A-Z]{2}\s*\d))/gi)]
      .map((match) => Number(match[1]))
      .filter((value) => Number.isInteger(value) && value >= 1 && value <= 50);
    for (const value of rowLabels) {
      if (value <= 25) left.add(value);
      else right.add(value);
    }
  }
  return {
    leftSequence: longestConsecutive(left),
    rightSequence: longestConsecutive(right),
    twoColumn: left.size >= 5 && right.size >= 3
  };
}

function hasNearWord(words: string[], expected: string, maxDistance: number) {
  return words.some((word) => isNear(word, expected, maxDistance));
}

function isNear(actual: string, expected: string, maxDistance: number) {
  if (!actual) return false;
  if (actual === expected) return true;
  return levenshtein(actual, expected) <= maxDistance;
}

function levenshtein(a: string, b: string) {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let last = i - 1;
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const old = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        last + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      last = old;
    }
  }
  return previous[b.length];
}

function longestConsecutive(values: Set<number>) {
  let best = 0;
  for (const value of values) {
    if (values.has(value - 1)) continue;
    let current = value;
    while (values.has(current)) current += 1;
    best = Math.max(best, current - value);
  }
  return best;
}

function rowsFromColumnText(text: string, column: "left" | "right", lines?: OcrLine[], source: "primary" | "recovery" | "targeted" = "primary"): UspsParsedRow[] {
  if (lines?.length) {
    return rowsFromColumnLayout(lines, column, source);
  }

  const rows: UspsParsedRow[] = [];
  let nextSlot = 1;
  for (const line of text.split(/\r?\n/)) {
    const parsed = parseColumnLine(line, column, nextSlot, rows, source, source === "recovery" ? 65 : null);
    if (parsed === "footer") break;
    if (!parsed) continue;
    rows.push(parsed.row);
    nextSlot = parsed.nextSlot;
  }
  return rows;
}

function rowsFromColumnLayout(lines: OcrLine[], column: "left" | "right", source: "primary" | "recovery" | "targeted"): UspsParsedRow[] {
  const rows: UspsParsedRow[] = [];
  let nextSlot = 1;
  const sortedLines = [...lines].sort((a, b) => {
    const ay = a.bbox ? (a.bbox.y0 + a.bbox.y1) / 2 : 0;
    const by = b.bbox ? (b.bbox.y0 + b.bbox.y1) / 2 : 0;
    return ay - by;
  });

  for (const line of sortedLines) {
    const parsed = parseColumnLine(line.text, column, nextSlot, rows, source, line.confidence, line.bbox);
    if (parsed === "footer") break;
    if (!parsed) continue;
    rows.push(parsed.row);
    nextSlot = parsed.nextSlot;
  }
  return rows;
}

function parseColumnLine(
  line: string,
  column: "left" | "right",
  nextSlot: number,
  existingRows: UspsParsedRow[],
  source: "primary" | "recovery" | "targeted",
  confidence: number | null,
  bbox: OcrBox | null = null
): { row: UspsParsedRow; nextSlot: number } | "footer" | null {
  if (uspsFooterOrNoise.test(line)) return "footer";
  const article = extractArticleNumberFromRow(line);
  const match = line.match(/^\s*(\d{1,3})\s+(.+)$/i);
  const observedRowNumber = match ? Number(match[1]) : null;
  const observedSlot = observedRowNumber !== null && Number.isInteger(observedRowNumber) ? slotFromRowNumber(observedRowNumber, column) : null;
  if (!article.value && observedSlot === null) return null;
  const slotIndex = observedSlot ?? nextSlot;
  if (slotIndex < 1 || slotIndex > 25) return null;
  const rowNumber = observedSlot !== null && observedRowNumber !== null ? observedRowNumber : inferRowNumberFromSlot(column, slotIndex, existingRows);

  return {
    row: {
      rowNumber,
      slotIndex,
      column,
      rawText: line.trim(),
      confidence,
      rowLabelConfidence: observedSlot === null ? "inferred" : "observed",
      source,
      observedRowNumber,
      bbox
    },
    nextSlot: Math.max(nextSlot, slotIndex + 1)
  };
}

function applyColumnStructure(rows: UspsParsedRow[], column: "left" | "right") {
  return collapseOcrSourceDuplicates(preferBestRowPerSlot(dedupeRows(rows)))
    .filter((row) => isValidLabelForColumn(row.rowNumber, column))
    .sort((a, b) => a.slotIndex - b.slotIndex)
    .slice(0, 25)
    .map((row) => ({ ...row, column }));
}

function applyPlainTextPageStructure(rows: UspsParsedRow[]) {
  const byPage = new Map<number, UspsParsedRow[]>();
  for (const row of rows) {
    const pageBase = Math.floor((row.rowNumber - 1) / 50) * 50;
    byPage.set(pageBase, [...(byPage.get(pageBase) ?? []), row]);
  }
  const bestPage = [...byPage.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  return bestPage.slice(0, 50);
}

function isValidLabelForColumn(rowNumber: number, column: "left" | "right") {
  const position = ((rowNumber - 1) % 50) + 1;
  return column === "left" ? position >= 1 && position <= 25 : position >= 26 && position <= 50;
}

function extractArticleNumberFromRow(rawText: string): { value: string | null; rawCandidate: string | null; reason: string } {
  const withoutLeadingRow = rawText.replace(/^\s*\d{1,3}\s+/, "");
  const normalizedObservation = normalizeUspsOcrObservation(withoutLeadingRow);
  if (normalizedObservation.normalizedCandidate) {
    return { value: normalizedObservation.normalizedCandidate, rawCandidate: normalizedObservation.normalizedCandidate, reason: "accepted" };
  }

  const compact = withoutLeadingRow.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const hasLongNumericFragment = /\d{8,}/.test(compact);
  if (hasLongNumericFragment) {
    return { value: null, rawCandidate: withoutLeadingRow, reason: "ocr_text_failed_usps_article_pattern" };
  }

  return { value: null, rawCandidate: withoutLeadingRow || null, reason: "no_article_number_candidate" };
}

function buildUspsDiagnostics({
  text,
  layoutLineCount,
  rows,
  acceptedCount,
  recoveryDiagnostics,
  overlay
}: {
  text: string;
  layoutLineCount: number | null;
  rows: UspsRowDiagnostic[];
  acceptedCount: number;
  recoveryDiagnostics: UspsRowRecoveryDiagnostic[];
  overlay?: UspsExtractionDiagnostics["overlay"];
}): UspsExtractionDiagnostics {
  const sortedRows = [...rows].sort((a, b) => a.rowNumber - b.rowNumber);
  const rowNumbers = [...new Set(sortedRows.map((row) => row.rowNumber))].sort((a, b) => a - b);
  const expectedRowNumbers = buildExpectedUspsRowNumbers(rows);
  const missingRows = expectedRowNumbers.filter((row) => !rowNumbers.includes(row));
  const rejectedRows = rows.filter((row) => !row.accepted);
  const failedExtraction = rejectedRows.filter((row) => row.reason === "ocr_text_failed_usps_article_pattern");
  const noCandidate = rejectedRows.filter((row) => row.reason === "no_article_number_candidate").map((row) => row.rowNumber);
  const leftRows = rows.filter((row) => row.column === "left");
  const rightRows = rows.filter((row) => row.column === "right");
  const expectedLeft = Math.min(expectedRowNumbers.length, 25);
  const expectedRight = Math.max(expectedRowNumbers.length - 25, 0);
  const trueManifestDuplicateCount = countTrueManifestDuplicates(rows);
  const structuralWarnings = buildStructuralWarnings({ leftRows, rightRows, expectedRight });
  const expectedSet = new Set(expectedRowNumbers);
  const unresolvedRows = [...new Set([...missingRows, ...rejectedRows.filter((row) => expectedSet.has(row.rowNumber)).map((row) => row.rowNumber)])].sort((a, b) => a - b);
  const finalRecoveryDiagnostics = filterRecoveryDiagnosticsForFinalState(recoveryDiagnostics, rows, unresolvedRows);
  const unresolvedArticleRows = unresolvedRows.length;
  const structuralWarningCount = structuralWarnings.length;
  const reviewRequiredRows = rows.filter((row) => row.verificationStatus === "REVIEW_REQUIRED");
  const verifiedCount = rows.filter((row) => row.verificationStatus === "VERIFIED" || row.verificationStatus === "RECOVERED").length;
  const manualCorrectionCount = rows.filter((row) => row.verificationStatus === "MANUALLY_CONFIRMED").length;
  const reviewRequiredCount = reviewRequiredRows.length;
  const needsReviewCount = unresolvedArticleRows + trueManifestDuplicateCount + reviewRequiredCount;

  return {
    totalOcrLines: layoutLineCount ?? text.split(/\r?\n/).filter((line) => line.trim()).length,
    totalOcrTextBlocks: text.split(/\r?\n/).filter((line) => line.trim()).length,
    expectedRows: expectedRowNumbers.length,
    needsReviewCount,
    structuralReviewRequired: structuralWarnings.length > 0,
    detectedRowNumbers: rowNumbers,
    detectedRowRange: rowNumbers.length ? { min: rowNumbers[0], max: rowNumbers[rowNumbers.length - 1] } : null,
    rowsDetected: rowNumbers.length,
    articleNumbersAccepted: acceptedCount,
    missingRows,
    unresolvedRows,
    rowsWithNoArticleNumberCandidate: noCandidate,
    rejectedRows,
    rowsWhereOcrTextExistsButFailsExtraction: failedExtraction,
    trueManifestDuplicateCount,
    leftColumn: {
      expected: expectedLeft,
      rowsDetected: leftRows.length,
      accepted: leftRows.filter((row) => row.accepted).length
    },
    rightColumn: {
      expected: expectedRight,
      rowsDetected: rightRows.length,
      accepted: rightRows.filter((row) => row.accepted).length
    },
    rowDiagnostics: rows,
    verifiedCount,
    reviewRequiredCount,
    manualCorrectionCount,
    structuralWarnings,
    recoveryDiagnostics: finalRecoveryDiagnostics,
    unresolvedArticleRows,
    structuralWarningCount,
    overlay,
    cause: determineCause({ missingRows, failedExtraction, rejectedRows, rows, structuralWarnings })
  };
}

function determineCause({
  missingRows,
  failedExtraction,
  rejectedRows,
  rows,
  structuralWarnings
}: {
  missingRows: number[];
  failedExtraction: UspsRowDiagnostic[];
  rejectedRows: UspsRowDiagnostic[];
  rows: UspsRowDiagnostic[];
  structuralWarnings: string[];
}): UspsExtractionDiagnostics["cause"] {
  if (structuralWarnings.length > 0) return "STRUCTURAL_REVIEW";
  if (missingRows.length > 0) return "OCR_ROW_MISSING";
  if (failedExtraction.length > 0) return "TRACKING_EXTRACTION_REJECTED";
  if (rejectedRows.length > 0) return "ROW_ASSOCIATION_FAILED";
  const left = rows.filter((row) => row.column === "left").length;
  const right = rows.filter((row) => row.column === "right").length;
  if (Math.abs(left - right) > 3) return "COLUMN_SEGMENTATION";
  return "NONE";
}

function findRowStarts(line: string) {
  return [...line.matchAll(/(^|\s{3,})(\d{1,3})(?=\s+[A-Z0-9])/gi)]
    .map((match) => ({ rowNumber: Number(match[2]), index: (match.index ?? 0) + match[1].length }))
    .filter((match) => Number.isInteger(match.rowNumber) && match.rowNumber >= 1 && match.rowNumber <= 999);
}

function buildExpectedUspsRowNumbers(rows: UspsRowDiagnostic[]) {
  if (rows.length === 0) return [];
  const rowNumbers = rows.map((row) => row.rowNumber);
  const base = Math.floor((Math.min(...rowNumbers) - 1) / 50) * 50;
  const leftRows = rows.filter((row) => row.column === "left");
  const rightRows = rows.filter((row) => row.column === "right");
  const rightAcceptedSlots = rightRows.filter((row) => row.accepted).map((row) => row.slotIndex);
  const leftAcceptedSlots = leftRows.filter((row) => row.accepted).map((row) => row.slotIndex);
  const rightRejectedSlots = rightRows.filter((row) => !row.accepted).map((row) => row.slotIndex);
  const expectedLeft = rightAcceptedSlots.length > 0 ? 25 : Math.min(maxOrZero(leftAcceptedSlots), 25);
  const expectedRight = Math.min(Math.max(maxOrZero(rightAcceptedSlots), boundedRejectedSlot(rightAcceptedSlots, rightRejectedSlots)), 25);
  const total = Math.min(expectedLeft + expectedRight, 50);
  return Array.from({ length: total }, (_, index) => base + index + 1);
}

function maxOrZero(values: number[]) {
  return values.length ? Math.max(...values) : 0;
}

function boundedRejectedSlot(acceptedSlots: number[], rejectedSlots: number[]) {
  const maxAccepted = maxOrZero(acceptedSlots);
  return maxOrZero(rejectedSlots.filter((slot) => slot <= maxAccepted + 1));
}

function preferBestRowPerSlot(rows: UspsParsedRow[]) {
  const bySlot = new Map<string, UspsParsedRow>();
  for (const row of rows) {
    const key = `${row.column}:${row.slotIndex}`;
    const existing = bySlot.get(key);
    if (!existing) {
      bySlot.set(key, row);
      continue;
    }
    const existingAccepted = Boolean(extractArticleNumberFromRow(existing.rawText).value);
    const nextAccepted = Boolean(extractArticleNumberFromRow(row.rawText).value);
    if (
      (nextAccepted && !existingAccepted) ||
      (nextAccepted === existingAccepted && sourcePriority(row.source) > sourcePriority(existing.source)) ||
      (nextAccepted === existingAccepted && sourcePriority(row.source) === sourcePriority(existing.source) && row.rowLabelConfidence === "observed")
    ) {
      bySlot.set(key, row);
    }
  }
  return [...bySlot.values()];
}

function filterRecoveryDiagnosticsForFinalState(
  recoveryDiagnostics: UspsRowRecoveryDiagnostic[],
  rows: UspsRowDiagnostic[],
  unresolvedRows: number[]
) {
  const unresolved = new Set(unresolvedRows);
  const finalRows = new Map(rows.map((row) => [row.rowNumber, row]));
  const seen = new Set<number>();
  return recoveryDiagnostics.filter((diagnostic) => {
    if (seen.has(diagnostic.rowNumber)) return false;
    seen.add(diagnostic.rowNumber);
    const row = finalRows.get(diagnostic.rowNumber);
    return unresolved.has(diagnostic.rowNumber) || (diagnostic.result === "RECOVERED" && row?.accepted && row.source === "targeted");
  });
}

function sourcePriority(source: UspsParsedRow["source"]) {
  if (source === "primary") return 3;
  if (source === "recovery") return 2;
  return 1;
}

function collapseOcrSourceDuplicates(rows: UspsParsedRow[]) {
  const kept: UspsParsedRow[] = [];
  for (const row of rows.sort((a, b) => a.slotIndex - b.slotIndex)) {
    const key = articleKey(row.rawText);
    if (!key) {
      kept.push(row);
      continue;
    }
    const duplicateIndex = kept.findIndex((existing) => articleKey(existing.rawText) === key);
    if (duplicateIndex < 0) {
      kept.push(row);
      continue;
    }
    const existing = kept[duplicateIndex];
    if (row.source === "recovery" || existing.source === "recovery") {
      kept[duplicateIndex] = preferPrimaryObservation(existing, row);
      continue;
    }
    kept.push(row);
  }
  return kept;
}

function collapseCrossColumnOverlapDuplicates(rows: UspsParsedRow[]) {
  const kept: UspsParsedRow[] = [];
  for (const row of rows.sort((a, b) => columnSort(a.column) - columnSort(b.column) || a.slotIndex - b.slotIndex)) {
    const key = articleKey(row.rawText);
    if (!key) {
      kept.push(row);
      continue;
    }
    const duplicateIndex = kept.findIndex((existing) => articleKey(existing.rawText) === key && isLikelyOverlapDuplicate(existing, row));
    if (duplicateIndex < 0) {
      kept.push(row);
      continue;
    }
    kept[duplicateIndex] = preferColumnConsistentObservation(kept[duplicateIndex], row);
  }
  return kept.sort((a, b) => columnSort(a.column) - columnSort(b.column) || a.slotIndex - b.slotIndex);
}

function isLikelyOverlapDuplicate(a: UspsParsedRow, b: UspsParsedRow) {
  if (a.column === b.column) return false;
  return !hasValidObservedLabel(a) || !hasValidObservedLabel(b) || a.source === "recovery" || b.source === "recovery";
}

function preferColumnConsistentObservation(a: UspsParsedRow, b: UspsParsedRow) {
  const aValid = hasValidObservedLabel(a);
  const bValid = hasValidObservedLabel(b);
  if (aValid !== bValid) return aValid ? a : b;
  if (a.source !== b.source) return a.source === "primary" ? a : b;
  return columnSort(a.column) <= columnSort(b.column) ? a : b;
}

function hasValidObservedLabel(row: UspsParsedRow) {
  if (row.column === "unknown") return false;
  return row.observedRowNumber !== null && slotFromRowNumber(row.observedRowNumber, row.column) === row.slotIndex;
}

function columnSort(column: UspsParsedRow["column"]) {
  if (column === "left") return 0;
  if (column === "right") return 1;
  return 2;
}

function preferPrimaryObservation(a: UspsParsedRow, b: UspsParsedRow) {
  if (a.source !== b.source) return a.source === "primary" ? a : b;
  if (a.rowLabelConfidence !== b.rowLabelConfidence) return a.rowLabelConfidence === "observed" ? a : b;
  return a.slotIndex <= b.slotIndex ? a : b;
}

function buildStructuralWarnings({
  leftRows,
  rightRows,
  expectedRight
}: {
  leftRows: UspsRowDiagnostic[];
  rightRows: UspsRowDiagnostic[];
  expectedRight: number;
}) {
  const warnings: string[] = [];
  if (leftRows.length > 25) warnings.push("left_column_over_25_rows");
  if (rightRows.length > 25) warnings.push("right_column_over_25_rows");
  if (rightRows.length > 0 && leftRows.length < 25) warnings.push("right_column_present_before_left_column_full");
  if (expectedRight === 0 && rightRows.length > 0) warnings.push("unexpected_right_column_rows");
  return warnings;
}

function dedupeRows(rows: UspsParsedRow[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.rowNumber}:${row.rawText}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function inferRowNumberFromSlot(column: "left" | "right", slotIndex: number, existingRows: UspsParsedRow[]) {
  const observed = existingRows.map((row) => row.rowNumber);
  const base = observed.length ? Math.floor((Math.min(...observed) - 1) / 50) * 50 : 0;
  return base + (column === "left" ? slotIndex : 25 + slotIndex);
}

function slotFromRowNumber(rowNumber: number, column: "left" | "right") {
  const position = ((rowNumber - 1) % 50) + 1;
  if (column === "left" && position >= 1 && position <= 25) return position;
  if (column === "right" && position >= 26 && position <= 50) return position - 25;
  return null;
}

function columnFromRowNumber(rowNumber: number): "left" | "right" | null {
  const position = ((rowNumber - 1) % 50) + 1;
  if (position >= 1 && position <= 25) return "left";
  if (position >= 26 && position <= 50) return "right";
  return null;
}

function countTrueManifestDuplicates(rows: UspsRowDiagnostic[]) {
  const byValue = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.accepted || !row.candidateRaw) continue;
    const normalized = articleKey(row.candidateRaw);
    if (!normalized) continue;
    const slots = byValue.get(normalized) ?? new Set<string>();
    slots.add(`${row.column}:${row.slotIndex}`);
    byValue.set(normalized, slots);
  }
  return [...byValue.values()].filter((slots) => slots.size > 1).reduce((total, slots) => total + slots.size - 1, 0);
}

function articleKey(rawText: string) {
  const extraction = extractArticleNumberFromRow(rawText);
  if (!extraction.value) return null;
  return normalizeTrackingNumber(extraction.value).normalized;
}

function extractKnownFormArticleNumbers(value: string) {
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return [...new Set([
    ...(compact.match(uspsArticleNumber) ?? []),
    ...(compact.match(knownFormUspsNumericArticle) ?? [])
  ])].sort((a, b) => b.length - a.length);
}

function splitCompositeToken(token: string): string[] {
  return token
    .split(/[,;|]+/)
    .flatMap((part) => part.split(/\s{2,}/))
    .map((part) => part.trim())
    .filter(Boolean);
}

function isUnknownLongNumericGenericCandidate(value: string) {
  return /^[0-9]{30,40}$/.test(value) && normalizeTrackingNumber(value).carrier === "UNKNOWN" && !getUspsTrackingEquivalence(value);
}
