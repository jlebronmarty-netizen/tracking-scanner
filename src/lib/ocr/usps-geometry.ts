import type { OcrBox, OcrLine } from "@/lib/tracking/extract";

export type RelativeBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type UspsRegionGeometry = {
  imageWidth: number;
  imageHeight: number;
  leftHeader: RelativeBox;
  rightHeader: RelativeBox;
  leftBody: RelativeBox;
  rightBody: RelativeBox;
  footerBoundaryY: number;
};

type PixelBox = OcrBox;

const footerPattern = /Corresponding\s+PS\s+Form|PS\s*Form\s*3883|PS\s*Form|Date|Time|Postmark|Postal|Total Pieces/i;

export function detectUspsArticleRegions(lines: OcrLine[], imageWidth: number, imageHeight: number): UspsRegionGeometry | null {
  const headers = findArticleNumberHeaders(lines).sort((a, b) => centerX(a) - centerX(b));
  if (headers.length < 2) return null;

  const [leftHeader, rightHeader] = headers;
  const midpoint = (centerX(leftHeader) + centerX(rightHeader)) / 2;
  const startY = Math.min(imageHeight * 0.92, Math.max(leftHeader.y1, rightHeader.y1) + imageHeight * 0.004);
  const footerY = findFooterBoundary(lines, startY, imageHeight);
  const leftMargin = Math.max(0, leftHeader.x0 - imageWidth * 0.12);
  const rightMargin = Math.min(imageWidth, rightHeader.x1 + imageWidth * 0.22);
  const endY = Math.max(startY + imageHeight * 0.2, footerY - imageHeight * 0.012);
  const horizontal = deriveBodyHorizontalBounds(lines, midpoint, startY, endY, imageWidth);

  return {
    imageWidth,
    imageHeight,
    leftHeader: toRelative(leftHeader, imageWidth, imageHeight),
    rightHeader: toRelative(rightHeader, imageWidth, imageHeight),
    leftBody: toRelative({ x0: leftMargin, y0: startY, x1: Math.min(rightMargin, horizontal.leftX1), y1: endY }, imageWidth, imageHeight),
    rightBody: toRelative({ x0: Math.max(leftMargin, horizontal.rightX0), y0: startY, x1: rightMargin, y1: endY }, imageWidth, imageHeight),
    footerBoundaryY: clamp(footerY / imageHeight, 0, 1)
  };
}

export function linesInsideRegion(lines: OcrLine[], region: RelativeBox, imageWidth: number, imageHeight: number) {
  const box = toPixel(region, imageWidth, imageHeight);
  return lines.filter((line) => {
    if (!line.bbox) return false;
    const x = centerX(line.bbox);
    const y = centerY(line.bbox);
    return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
  });
}

export function toPixel(box: RelativeBox, imageWidth: number, imageHeight: number): PixelBox {
  return {
    x0: Math.round(box.x * imageWidth),
    y0: Math.round(box.y * imageHeight),
    x1: Math.round((box.x + box.width) * imageWidth),
    y1: Math.round((box.y + box.height) * imageHeight)
  };
}

function findArticleNumberHeaders(lines: OcrLine[]): PixelBox[] {
  const headers: PixelBox[] = [];
  for (const line of lines) {
    const words = line.words.filter((word) => word.bbox);
    for (let index = 0; index < words.length - 1; index += 1) {
      const first = clean(words[index].text);
      const second = clean(words[index + 1].text);
      const firstBox = words[index].bbox;
      const secondBox = words[index + 1].bbox;
      if (isArticleLike(first) && isNumberLike(second) && firstBox && secondBox) {
        headers.push(unionBoxes([firstBox, secondBox]));
      }
    }
  }

  return mergeNearbyHeaders(headers);
}

function findFooterBoundary(lines: OcrLine[], startY: number, imageHeight: number) {
  const footer = lines
    .filter((line) => line.bbox && line.bbox.y0 > startY && footerPattern.test(line.text))
    .sort((a, b) => (a.bbox?.y0 ?? 0) - (b.bbox?.y0 ?? 0))[0];
  return footer?.bbox?.y0 ?? imageHeight * 0.86;
}

function deriveBodyHorizontalBounds(lines: OcrLine[], midpoint: number, startY: number, endY: number, imageWidth: number) {
  const safetyMargin = imageWidth * 0.018;
  const gutter = imageWidth * 0.004;
  const rowLabelMargin = imageWidth * 0.014;
  const minimumRowLabelMargin = imageWidth * 0.004;
  const articleWords = articleWordBoxes(lines)
    .filter((box) => centerY(box) >= startY && centerY(box) <= endY);
  const leftArticleRightEdge = Math.max(midpoint, ...articleWords.filter((box) => centerX(box) < midpoint).map((box) => box.x1)) + safetyMargin;
  const leftX1 = clamp(leftArticleRightEdge, midpoint, midpoint + imageWidth * 0.14);
  const rightLabelStart = minOrNull(rowLabelBoxes(lines, "right")
    .filter((box) => centerY(box) >= startY && centerY(box) <= endY)
    .map((box) => box.x0));

  let rightX0 = leftX1 + gutter;
  if (rightLabelStart !== null) {
    const preferredBeforeLabel = rightLabelStart - rowLabelMargin;
    const latestBeforeLabel = rightLabelStart - minimumRowLabelMargin;
    rightX0 = Math.min(Math.max(rightX0, preferredBeforeLabel), latestBeforeLabel);
  }

  return {
    leftX1,
    rightX0: clamp(rightX0, midpoint, midpoint + imageWidth * 0.18)
  };
}

function articleWordBoxes(lines: OcrLine[]) {
  const boxes: PixelBox[] = [];
  for (const line of lines) {
    const wordMatches = line.words
      .filter((word) => word.bbox && isLongNumericWord(word.text))
      .map((word) => word.bbox as PixelBox);
    if (wordMatches.length > 0) {
      boxes.push(...wordMatches);
      continue;
    }
    if (line.bbox && isArticleNumberLine(line.text)) {
      boxes.push(line.bbox);
    }
  }
  return boxes;
}

function rowLabelBoxes(lines: OcrLine[], column: "left" | "right") {
  const boxes: PixelBox[] = [];
  for (const line of lines) {
    for (const word of line.words) {
      if (!word.bbox) continue;
      const digits = word.text.replace(/\D/g, "");
      if (!/^\d{1,3}$/.test(digits)) continue;
      const value = Number(digits);
      if (!Number.isInteger(value)) continue;
      const position = ((value - 1) % 50) + 1;
      if (column === "left" && position >= 1 && position <= 25) boxes.push(word.bbox);
      if (column === "right" && position >= 26 && position <= 50) boxes.push(word.bbox);
    }
  }
  return boxes;
}

function mergeNearbyHeaders(headers: PixelBox[]) {
  const merged: PixelBox[] = [];
  for (const header of headers.sort((a, b) => centerX(a) - centerX(b))) {
    const existing = merged.find((item) => Math.abs(centerX(item) - centerX(header)) < 20 && Math.abs(centerY(item) - centerY(header)) < 20);
    if (existing) {
      const next = unionBoxes([existing, header]);
      existing.x0 = next.x0;
      existing.y0 = next.y0;
      existing.x1 = next.x1;
      existing.y1 = next.y1;
    } else {
      merged.push({ ...header });
    }
  }
  return merged;
}

function unionBoxes(boxes: PixelBox[]): PixelBox {
  return {
    x0: Math.min(...boxes.map((box) => box.x0)),
    y0: Math.min(...boxes.map((box) => box.y0)),
    x1: Math.max(...boxes.map((box) => box.x1)),
    y1: Math.max(...boxes.map((box) => box.y1))
  };
}

function toRelative(box: PixelBox, imageWidth: number, imageHeight: number): RelativeBox {
  return {
    x: clamp(box.x0 / imageWidth, 0, 1),
    y: clamp(box.y0 / imageHeight, 0, 1),
    width: clamp((box.x1 - box.x0) / imageWidth, 0, 1),
    height: clamp((box.y1 - box.y0) / imageHeight, 0, 1)
  };
}

function clean(value: string) {
  return value.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function isArticleLike(value: string) {
  return value === "article" || value === "artide" || value === "articlenumber";
}

function isNumberLike(value: string) {
  return value === "number" || value === "numher" || value === "no";
}

function isLongNumericWord(value: string) {
  return value.replace(/\D/g, "").length >= 12;
}

function isArticleNumberLine(value: string) {
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /(?:9[12345][0-9]{15,32}|[A-Z]{2}[0-9]{9}US)/.test(compact);
}

function centerX(box: PixelBox) {
  return (box.x0 + box.x1) / 2;
}

function centerY(box: PixelBox) {
  return (box.y0 + box.y1) / 2;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function minOrNull(values: number[]) {
  return values.length ? Math.min(...values) : null;
}
