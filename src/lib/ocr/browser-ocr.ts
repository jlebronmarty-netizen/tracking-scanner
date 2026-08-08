"use client";

import { classifyDocument, extractTrackingCandidatesFromText, type ExtractionInput, type ExtractionResult, type OcrLine, type OcrToken } from "@/lib/tracking/extract";
import { detectUspsArticleRegions, linesInsideRegion, toPixel, type RelativeBox } from "@/lib/ocr/usps-geometry";
import {
  chooseRecoveryConsensus,
  deriveTargetedRowCrop,
  rowsNeedingTargetedRecovery,
  type RecoveryVariantName,
  type RecoveryVariantResult
} from "@/lib/ocr/usps-row-recovery";

export async function extractFromImage(file: File): Promise<ExtractionResult> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
    const result = await worker.recognize(file);
    const fullText = result.data.text;
    const fullLines = mapTesseractLines(result.data.lines);
    const classification = classifyDocument({ text: fullText, lines: fullLines });
    if (classification.documentType === "USPS_FIRM_DELIVERY_RECEIPT") {
      const geometry = detectUspsArticleRegions(fullLines, image.width, image.height);
      if (!geometry) {
        image.close();
        return extractTrackingCandidatesFromText({ text: fullText, lines: fullLines }, "OCR");
      }
      const regions = await cropUspsArticleRegions(image, geometry.leftBody, geometry.rightBody);
      const [leftResult, rightResult] = await Promise.all([
        worker.recognize(regions.left),
        worker.recognize(regions.right)
      ]);
      const leftRecoveryLines = linesInsideRegion(fullLines, geometry.leftBody, image.width, image.height);
      const rightRecoveryLines = linesInsideRegion(fullLines, geometry.rightBody, image.width, image.height);
      const baseRegions = {
        leftText: leftResult.data.text,
        rightText: rightResult.data.text,
        leftLines: mapTesseractLines(leftResult.data.lines),
        rightLines: mapTesseractLines(rightResult.data.lines),
        leftRecoveryText: leftRecoveryLines.map((line) => line.text).join("\n"),
        rightRecoveryText: rightRecoveryLines.map((line) => line.text).join("\n"),
        overlay: geometry
      };
      const initialResult = extractTrackingCandidatesFromText({
        text: fullText,
        lines: fullLines,
        uspsRegions: baseRegions
      }, "OCR");
      const recovery = await recoverUnresolvedUspsRows(worker as TargetedOcrWorker, image, initialResult);
      image.close();
      if (recovery.recoveredRows.length === 0 && recovery.recoveryDiagnostics.length === 0) return initialResult;
      return extractTrackingCandidatesFromText({
        text: fullText,
        lines: fullLines,
        uspsRegions: {
          ...baseRegions,
          recoveredRows: recovery.recoveredRows,
          recoveryDiagnostics: recovery.recoveryDiagnostics
        }
      }, "OCR");
    }
    image.close();
    return extractTrackingCandidatesFromText({ text: fullText, lines: fullLines }, "OCR");
  } finally {
    await worker.terminate();
  }
}

type TesseractWord = {
  text: string;
  confidence: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
};

type TesseractLine = TesseractWord & {
  words?: TesseractWord[];
};

type TargetedOcrWorker = {
  recognize: (image: Blob | File) => Promise<{ data: { text: string; confidence: number } }>;
  setParameters?: (params: Record<string, string>) => Promise<unknown>;
};

function mapTesseractLines(lines: TesseractLine[] | undefined): OcrLine[] {
  return (lines ?? []).map((line) => ({
    text: line.text,
    confidence: Number.isFinite(line.confidence) ? line.confidence : null,
    bbox: line.bbox ?? null,
    words: (line.words ?? []).map(mapTesseractWord)
  }));
}

function mapTesseractWord(word: TesseractWord): OcrToken {
  return {
    text: word.text,
    confidence: Number.isFinite(word.confidence) ? word.confidence : null,
    bbox: word.bbox ?? null
  };
}

async function cropUspsArticleRegions(image: ImageBitmap, leftBody: RelativeBox, rightBody: RelativeBox) {
  return {
    left: await cropImageBitmap(image, leftBody),
    right: await cropImageBitmap(image, rightBody)
  };
}

async function recoverUnresolvedUspsRows(worker: TargetedOcrWorker, image: ImageBitmap, result: ExtractionResult) {
  const diagnostics = result.diagnostics?.usps;
  const overlay = diagnostics?.overlay;
  const recoveredRows: NonNullable<NonNullable<ExtractionInput["uspsRegions"]>["recoveredRows"]> = [];
  const recoveryDiagnostics: NonNullable<NonNullable<ExtractionInput["uspsRegions"]>["recoveryDiagnostics"]> = [];
  const recoveryQueue = diagnostics ? rowsNeedingTargetedRecovery(diagnostics.unresolvedRows, diagnostics.rowDiagnostics) : [];
  if (!diagnostics || !overlay || recoveryQueue.length === 0) {
    return { recoveredRows, recoveryDiagnostics };
  }

  await worker.setParameters?.({
    tessedit_char_whitelist: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    tessedit_pageseg_mode: "7"
  });

  for (const rowNumber of recoveryQueue.slice(0, 5)) {
    const column = columnFromRowNumber(rowNumber);
    if (!column) continue;
    const body = column === "left" ? overlay.leftBody : overlay.rightBody;
    const crop = deriveTargetedRowCrop({
      rowNumber,
      column,
      body,
      imageWidth: image.width,
      imageHeight: image.height,
      rows: diagnostics.rowDiagnostics
    });
    if (!crop) continue;

    const rowBlob = await cropImageBitmap(image, crop.region);
    const variants = await buildTargetedVariants(rowBlob);
    const variantResults: RecoveryVariantResult[] = [];
    for (const variant of variants) {
      const ocr = await worker.recognize(variant.blob);
      variantResults.push({
        variant: variant.name,
        text: ocr.data.text,
        confidence: Number.isFinite(ocr.data.confidence) ? ocr.data.confidence : null
      });
    }
    const consensus = chooseRecoveryConsensus(rowNumber, column, variantResults);
    if (!consensus) continue;
    recoveryDiagnostics.push(consensus.diagnostic);
    if (consensus.diagnostic.result === "RECOVERED") {
      recoveredRows.push({
        rowNumber,
        column,
        text: consensus.text,
        confidence: consensus.confidence,
        diagnostic: consensus.diagnostic
      });
    }
  }

  return { recoveredRows, recoveryDiagnostics };
}

async function buildTargetedVariants(blob: Blob): Promise<Array<{ name: RecoveryVariantName; blob: Blob }>> {
  return [
    { name: "original", blob },
    { name: "grayscale", blob: await transformImageBlob(blob, { grayscale: true }) },
    { name: "contrast", blob: await transformImageBlob(blob, { grayscale: true, contrast: 1.45 }) },
    { name: "threshold", blob: await transformImageBlob(blob, { grayscale: true, threshold: 148 }) },
    { name: "upscale", blob: await transformImageBlob(blob, { grayscale: true, contrast: 1.35, scale: 2 }) }
  ];
}

async function transformImageBlob(blob: Blob, options: { grayscale?: boolean; contrast?: number; threshold?: number; scale?: number }) {
  const bitmap = await createImageBitmap(blob);
  const scale = options.scale ?? 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Could not prepare targeted USPS OCR variant.");
  context.imageSmoothingEnabled = false;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  if (options.grayscale || options.contrast || options.threshold !== undefined) {
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    for (let index = 0; index < data.length; index += 4) {
      let value = 0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
      if (options.contrast) value = (value - 128) * options.contrast + 128;
      value = clamp(value, 0, 255);
      if (options.threshold !== undefined) value = value >= options.threshold ? 255 : 0;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
    }
    context.putImageData(imageData, 0, 0);
  }

  const transformed = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!transformed) throw new Error("Could not create targeted USPS OCR variant.");
  return transformed;
}

function columnFromRowNumber(rowNumber: number): "left" | "right" | null {
  const position = ((rowNumber - 1) % 50) + 1;
  if (position >= 1 && position <= 25) return "left";
  if (position >= 26 && position <= 50) return "right";
  return null;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

async function cropImageBitmap(
  image: ImageBitmap,
  region: RelativeBox
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  const pixel = toPixel(region, image.width, image.height);
  const sourceX = pixel.x0;
  const sourceY = pixel.y0;
  const sourceWidth = pixel.x1 - pixel.x0;
  const sourceHeight = pixel.y1 - pixel.y0;
  canvas.width = sourceWidth;
  canvas.height = sourceHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare USPS OCR crop.");
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not create USPS OCR crop.");
  return blob;
}

export async function extractFromPdf(file: File): Promise<ExtractionResult> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.mjs", import.meta.url).toString();
  const data = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pageTexts: string[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pageTexts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }

  return extractTrackingCandidatesFromText(pageTexts.join("\n"), "PDF_TEXT");
}
